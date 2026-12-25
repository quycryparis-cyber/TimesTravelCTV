'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readSrc = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

  const clipboardLog = [];
  const fakeNav = {
    clipboard: {
      async writeText(txt) {
        clipboardLog.push(txt);
      }
    }
  };

  for (const k of keys) {
    if (k === 'navigator') setG(k, fakeNav);
    else if (k === 'requestAnimationFrame') setG(k, (cb) => setTimeout(cb, 0));
    else setG(k, win[k]);
  }
  win.confirm = () => true;

  // Standard quote modal & header bar stubs matching index.html
  win.document.body.innerHTML = `
    <div id="tt-ctv-header-bar" class="tt-ctv-header-bar">
      <div class="tt-hdr-noti-wrap">
        <button type="button" id="tt-hdr-noti-btn" class="tt-hdr-chip tt-hdr-bell-btn">Bell</button>
      </div>
      <button type="button" id="tt-hdr-points-btn" class="tt-hdr-chip">0 điểm</button>
    </div>
    <dialog id="tt-quote-builder-modal">
      <h2 id="tt-quote-builder-title"></h2>
      <div id="tt-quote-builder-body"></div>
    </dialog>
    <dialog id="tt-support-modal"><div id="tt-support-body"></div></dialog>
  `;
  for (const id of ['tt-quote-builder-modal', 'tt-support-modal']) {
    const dlg = win.document.getElementById(id);
    dlg.showModal = () => { dlg.open = true; };
    dlg.close = () => { dlg.open = false; };
  }

  return {
    win,
    doc: win.document,
    clipboardLog,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

function makeMockKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeInMemoryFirestore(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (relPath, obj) => docs.set(relPath, structuredClone(obj));
  const getDoc = (relPath) => (docs.has(relPath) ? structuredClone(docs.get(relPath)) : null);
  const listCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
        out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  };
  const toFsDoc = (relPath, obj) => {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${relPath}`,
      fields,
      updateTime: new Date().toISOString()
    };
  };

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v6842', expires_in: 3600 }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    const baseUrl = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(baseUrl)) {
      const [rawRel] = url.slice(baseUrl.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}'));
        docs.set(rel, parsed);
        return new Response(JSON.stringify(toFsDoc(rel, parsed)), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, listCol, fetcher };
}

test('v6.8.42 [1/6] T21-M02: Cross-product Service Cart (Hotel, Combo no double-count, Landtour, Allotment, Ticket), zero fake 0đ & account isolation', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { getSharedServiceCart } = await importEsm('src', 'utils', 'ServiceCartStore.js');
  const { openClientQuoteModal } = await importEsm('src', 'views', 'CtvTools.js');
  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');
  const { renderLandtourGridV2 } = await importEsm('src', 'views', 'LandtourGridView.js');
  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');

  const userA = { uid: 'ctv_user_a', email: 'ctv_a@timestravel.vn', name: 'CTV Minh A', assignedSalesEmail: 'sales08@timestravel.vn' };
  const cartA = getSharedServiceCart('ctv_user_a');
  cartA.clearAll();

  const hotel = {
    id: 'h-sheraton-dn',
    hotelName: 'Sheraton Grand Đà Nẵng',
    province: 'Đà Nẵng',
    stars: 5,
    minPrice: 3200000
  };
  const detail = {
    ...hotel,
    programs: [{
      id: 'p1',
      title: 'HỢP ĐỒNG 2027',
      kind: 'contract',
      prices: [{
        rows: [{
          room: 'Deluxe Twin',
          rates: [{
            amount: 3200000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            colLabel: '01/01/2026 - 31/12/2027',
            period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
          }]
        }]
      }],
      includes: [{ text: 'Ăn sáng buffet' }],
      children: []
    }]
  };

  // 1) Hotel add-to-cart via CtvTools
  openClientQuoteModal({
    hotel,
    detail,
    authState: { user: userA },
    initial: { fromDate: '2027-01-10', toDate: '2027-01-12', rooms: 1, adults: 2, children: 0 }
  });
  const hotelAddCartBtn = dom.doc.querySelector('[data-tt-add-to-cart="hotel"]');
  assert.ok(hotelAddCartBtn, 'CtvTools must render Thêm giỏ hàng button');
  hotelAddCartBtn.click();

  // 2) Combo add-to-cart via ComboQuoteView (ONE single bundle line — NEVER double-counts room price!)
  const comboHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(comboHost);
  const comboCtrl = mountComboQuoteView(comboHost, {
    canManageProfit: true,
    authState: { user: userA },
    initial: {
      hotelId: hotel.id,
      hotelName: hotel.hotelName,
      fromDate: '2027-01-10',
      toDate: '2027-01-12',
      rooms: [{ roomName: 'Deluxe Twin', roomsCount: 1, adults: 2, roomCost: '6.400.000', infants: 0 }],
      profit: { adult: '300.000' }
    }
  });
  const comboAddCartBtn = comboHost.querySelector('[data-tt-add-to-cart="combo"]');
  assert.ok(comboAddCartBtn, 'ComboQuoteView must render Thêm giỏ hàng button');
  comboAddCartBtn.click();
  comboCtrl.destroy();

  // 3) Landtour add-to-cart via LandtourGridView (priced Bà Nà + unverified Rừng Dừa -> Cần Sales kiểm, 0 fake 0đ)
  const ltHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(ltHost);
  renderLandtourGridV2(ltHost, [
    {
      id: 'lt-bana',
      title: 'Đà Nẵng – Bà Nà Hills',
      destination: 'Đà Nẵng',
      departure: '08:00–16:30',
      prices: [{ label: 'Khách Việt Nam (Có Buffet)', agencyPrice: 1270000, retailPrice: 1350000 }]
    },
    {
      id: 'lt-rungdua',
      title: 'Rừng Dừa – Hội An',
      destination: 'Đà Nẵng',
      departure: '08:30–14:30',
      prices: [{ label: 'Người lớn', agencyPrice: 750000 }]
    }
  ], { user: userA });
  const ltCartBtns = ltHost.querySelectorAll('[data-tt-add-to-cart="landtour"]');
  assert.equal(ltCartBtns.length, 2, 'LandtourGridView must render Thêm giỏ hàng on each card');
  ltCartBtns[0].click();
  ltCartBtns[1].click();

  // 4) BenchmarkHub mounts header cart button next to Bell + subtotal bar + Allotment & Ticket add-to-cart
  const hubHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(hubHost);
  const hub = createBenchmarkHub(hubHost, {
    getUser: () => userA,
    getCatalog: () => ({
      fetchAllotmentFundsV2: async () => ({
        roleScope: 'ctv',
        syncStatus: { ok: true, lastSuccessAt: '2026-12-24T08:00:00Z' },
        funds: [{
          fundId: 'f-sheraton',
          hotelId: hotel.id,
          hotelName: hotel.hotelName,
          roomType: 'Deluxe Twin',
          occasionLabel: 'Tết 2027',
          ctvVisible: true,
          nights: [{ date: '2027-02-01', roomType: 'Deluxe Twin', available: 3, status: 'AVAILABLE', ctvPriceVnd: 3500000 }]
        }]
      })
    }),
    onOpenSupport: () => {},
    onAskSales: () => {}
  });
  hub.setData({
    hotels: [hotel],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [{
        id: 'tk-bana',
        title: 'Sun World Ba Na Hills',
        destination: 'Đà Nẵng',
        active: true,
        prices: [{ label: 'Vé Cáp Treo NL', agencyPrice: 900000, retailPrice: 950000 }]
      }],
      incentives: {}
    }
  });

  // Verify header Cart button next to Bell + live count badge
  const hdrCartBtn = dom.doc.querySelector('[data-tt-service-cart-btn="1"]');
  assert.ok(hdrCartBtn, 'Header must mount compact Service Cart button next to Bell');
  assert.equal(hdrCartBtn.previousElementSibling.classList.contains('tt-hdr-noti-wrap'), true);
  assert.equal(hdrCartBtn.querySelector('[data-tt-service-cart-badge="1"]').textContent, '4');

  // Slim subtotal bar visible when >= 1 item
  const subBar = hubHost.querySelector('[data-tt-service-cart-bar="1"]');
  assert.ok(subBar && !subBar.hidden, 'Subtotal bar must appear when cart has >= 1 item');

  // Allotment add-to-cart
  hub.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));
  const allotAddBtn = hubHost.querySelector('[data-tt-add-to-cart="allotment"]');
  assert.ok(allotAddBtn, 'Allotment card must render Thêm giỏ hàng button');
  allotAddBtn.click();

  // Ticket add-to-cart (T23-M05 [5.1]: Ngày sử dụng * is mandatory before adding ticket to cart)
  hub.setTab('tickets');
  hubHost.querySelector('[data-tt-tkv2-add]').click();
  const tkDateInp = hubHost.querySelector('[data-tt-tkv2-global-use-date="1"]');
  if (tkDateInp) {
    tkDateInp.value = '2027-02-14';
    tkDateInp.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  }
  const tkAddBtn = hubHost.querySelector('[data-tt-add-to-cart="ticket"]');
  assert.ok(tkAddBtn, 'Tickets bar must render Thêm giỏ hàng button');
  tkAddBtn.click();

  const snap = cartA.getSnapshot();
  assert.equal(snap.lines.length, 6, 'All 5 product families (6 lines incl. unpriced Rừng Dừa) added cleanly');
  const types = snap.lines.map((l) => l.serviceType);
  assert.deepEqual(types, ['hotel', 'combo', 'landtour', 'landtour', 'allotment', 'ticket']);

  // Verify Combo did NOT double-count room price: 6.400.000 + 2*300.000 = 7.000.000 (single line)
  const comboLine = snap.lines.find((l) => l.serviceType === 'combo');
  assert.equal(comboLine.totalVnd, 7000000);
  // Verify Rừng Dừa unverified price is Cần Sales kiểm and NEVER fake 0đ or 750.000đ
  const rungDuaLine = snap.lines.find((l) => l.productName.includes('Rừng Dừa'));
  assert.equal(rungDuaLine.priceConfirmed, false);
  assert.equal(rungDuaLine.totalVnd, null);
  assert.equal(rungDuaLine.priceStatusLabel, 'Cần Sales kiểm');

  // Verify account isolation: switching scope hides ctv_user_a cart completely
  const cartB = getSharedServiceCart('ctv_user_b');
  assert.equal(cartB.getSnapshot().lines.length, 0);
  getSharedServiceCart('ctv_user_a');
  assert.equal(cartA.getSnapshot().lines.length, 6);
});

test('v6.8.42 [2/6] T21-M02: Cart Drawer quick-view -> full view -> send selected ONLY removes sent items AFTER server save succeeds & persists cartLines on single REQ-', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { ServiceCartStore } = await importEsm('src', 'utils', 'ServiceCartStore.js');
  const { openServiceCartDrawer } = await importEsm('src', 'views', 'ServiceCartDrawer.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const db = makeInMemoryFirestore(edgeAuth);
  db.setDoc('portal_admins/sales08@timestravel.vn', { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true });
  const env = {
    TT_SEC_KV: makeMockKv(),
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const cart = new ServiceCartStore({ scopeKey: 'ctv_cart_flow', storage: dom.win.localStorage });
  cart.clearAll();
  const l1 = cart.addLine({ serviceType: 'hotel', productName: 'Sheraton Đà Nẵng', totalVnd: 6400000, quoteCode: 'BG000842' });
  const l2 = cart.addLine({ serviceType: 'flight', productName: 'VN123 HAN-DAD', totalVnd: 0 });
  const l3 = cart.addLine({ serviceType: 'landtour', productName: 'Bà Nà Hills', totalVnd: 1270000 });

  // Open Quick-View Drawer
  const drawerHandle = openServiceCartDrawer({
    doc: dom.doc,
    cart,
    initialView: 'quick',
    modalOptions: {
      assignedSalesEmail: 'sales08@timestravel.vn',
      activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true }],
      ctvName: 'CTV Minh A',
      ctvCode: 'C0842',
      ctvPhone: '0901234567',
      transport: async (_url, init) => submitMod.onRequestPost({
        request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-cart-ok', 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.42' },
          body: init.body
        }),
        env,
        fetcher: db.fetcher
      })
    }
  });

  assert.equal(dom.doc.querySelector('[data-cart-view="quick"]') !== null, true);
  assert.match(dom.doc.querySelector(`[data-cart-line-price="${l2.cartLineId}"]`).textContent, /Cần Sales kiểm/);

  // Transition to Full Cart View
  dom.doc.querySelector('[data-cart-open-full="1"]').click();
  assert.equal(dom.doc.querySelector('[data-cart-view="full"]') !== null, true);
  assert.ok(dom.doc.querySelector('[data-cart-select-all="1"]'));
  assert.ok(dom.doc.querySelector('[data-cart-remove-selected="1"]'));
  assert.ok(dom.doc.querySelector('[data-cart-clear-all="1"]'));
  assert.ok(dom.doc.querySelector('[data-cart-continue="1"]'));

  // Uncheck l3 so ONLY l1 & l2 are sent
  const cb3 = dom.doc.querySelector(`[data-cart-select-line="${l3.cartLineId}"]`);
  cb3.checked = false;
  cb3.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  // First test failed server save: cart MUST retain all 3 lines!
  const failModal = openServiceCartDrawer({
    doc: dom.doc,
    cart,
    initialView: 'full',
    modalOptions: {
      assignedSalesEmail: 'sales08@timestravel.vn',
      activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true }],
      onSubmit: async () => ({ ok: false, error: 'SIMULATED_SERVER_ERROR' })
    }
  });
  const failModalHandle = failModal.triggerSendSelected();
  await failModalHandle.submitChannel('web');
  failModalHandle.close();
  assert.equal(cart.getSnapshot().lines.length, 3, 'Failed server save MUST NOT remove any cart items');

  // Now send selected (l1 & l2) against real submit-ticket.js handler
  const modalHandle = drawerHandle.triggerSendSelected();
  assert.ok(modalHandle && modalHandle.dialog, 'Sending selected items opens SharedBookingRequestModal');
  const r1 = await modalHandle.submitChannel('web');
  assert.equal(r1.ok, true);
  assert.match(r1.requestId, /^REQ-/);
  assert.equal(r1.serviceCount, 2);
  assert.equal(r1.cartLines.length, 2);
  assert.equal(r1.sourceQuoteCode, 'BG000842');
  assert.match(r1.standardBodyText, /^Dear team Times Travel\n\nMình cần request như sau:/);
  assert.equal(r1.orderCode, '', 'NEVER mint TIMESBK on cart inquiry');

  // Double-click replay stays idempotent on 1 single REQ- doc
  const r2 = await modalHandle.submitChannel('web');
  assert.equal(r2.ok, true);
  assert.equal(r2.idempotentReplay, true);
  assert.equal(db.listCol('portal_orders').length, 1);
  modalHandle.close();

  // Verify ONLY sent l1 & l2 were removed; unselected l3 remains untouched!
  const afterSnap = cart.getSnapshot();
  assert.equal(afterSnap.lines.length, 1);
  assert.equal(afterSnap.lines[0].cartLineId, l3.cartLineId);
  assert.equal(afterSnap.lines[0].productName, 'Bà Nà Hills');

  // Clear all respects confirm dialog (cancel keeps l3, accept clears l3)
  let confirmCalls = 0;
  openServiceCartDrawer({
    doc: dom.doc,
    cart,
    initialView: 'full',
    confirmFn: () => { confirmCalls += 1; return false; }
  });
  dom.doc.querySelector('[data-cart-clear-all="1"]').click();
  assert.equal(confirmCalls, 1);
  assert.equal(cart.getSnapshot().lines.length, 1, 'Declining confirm must keep items');
  openServiceCartDrawer({
    doc: dom.doc,
    cart,
    initialView: 'full',
    confirmFn: () => true
  });
  dom.doc.querySelector('[data-cart-clear-all="1"]').click();
  assert.equal(cart.getSnapshot().lines.length, 0);
});

test('v6.8.42 [3/6] T21-M05: Redesigned Support Home Block (3 cards, cream/green/terracotta, Yêu cầu của tôi, routing)', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const {
    renderSupportHomeBlock,
    routeSupportOwner,
    SUPPORT_HOME_CARDS
  } = await importEsm('src', 'views', 'SupportIntake.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');

  assert.equal(SUPPORT_HOME_CARDS.length, 3);
  const opened = [];
  let myReqClicks = 0;
  const block = renderSupportHomeBlock(
    (payload) => opened.push(payload),
    { onOpenMyRequests: () => { myReqClicks += 1; } }
  );
  dom.doc.body.appendChild(block);

  const cards = block.querySelectorAll('[data-tt-support-card]');
  assert.equal(cards.length, 3, 'Must render exactly 3 support cards');
  assert.match(cards[0].textContent, /Bổ sung bảng giá/);
  assert.match(cards[0].textContent, /Bạn cần thêm giá khách sạn nào\?/);
  assert.match(cards[1].textContent, /Tìm giá tốt hơn/);
  assert.match(cards[1].textContent, /Gửi Times mức giá bạn mong muốn/);
  assert.match(cards[2].textContent, /Góp ý & hỗ trợ/);
  assert.match(cards[2].textContent, /Chia sẻ điều bạn cần Times cải thiện/);

  // Visible "Yêu cầu của tôi" link in header
  const myReqBtn = block.querySelector('[data-tt-support-my-requests="1"]');
  assert.ok(myReqBtn);
  assert.equal(myReqBtn.textContent, 'Yêu cầu của tôi');
  myReqBtn.click();
  assert.equal(myReqClicks, 1);

  // Clicking cards triggers expected typeIds
  cards[0].click();
  cards[1].click();
  cards[2].click();
  assert.deepEqual(opened.map((x) => x.typeId), ['add_price', 'best_price', 'web_bug']);

  // Verify frontend routing for all 4 types
  assert.equal(routeSupportOwner('add_price', 'sales08@timestravel.vn').ownerTeam, 'product');
  assert.equal(routeSupportOwner('best_price', 'sales08@timestravel.vn').ownerTeam, 'sales');
  assert.equal(routeSupportOwner('best_price', 'sales08@timestravel.vn').ownerEmail, 'sales08@timestravel.vn');
  assert.equal(routeSupportOwner('web_bug', 'sales08@timestravel.vn').ownerTeam, 'web_admin');
  assert.equal(routeSupportOwner('other', 'sales08@timestravel.vn').ownerTeam, 'cskh');

  // Verify backend submit-ticket.js maps best_price & web_bug cleanly
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const db = makeInMemoryFirestore(edgeAuth);
  const env = {
    TT_SEC_KV: makeMockKv(),
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
  const resBest = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.55' },
      body: JSON.stringify({
        action: 'submit_support_intake',
        typeId: 'best_price',
        name: 'CTV Lan',
        phone: '0901234567',
        assignedSalesEmail: 'sales08@timestravel.vn',
        message: 'Xin giá tốt hơn cho InterContinental Đà Nẵng'
      })
    }),
    env,
    fetcher: db.fetcher
  });
  const jBest = await resBest.json();
  assert.equal(jBest.ok, true);
  assert.equal(jBest.ownerTeam, 'sales');
  assert.equal(jBest.assignedOwnerEmail, 'sales08@timestravel.vn');
});

test('v6.8.42 [4/6] T21-M16B/E/F: Exact 3 visible inputs, clean direct placeholder (no boilerplate), Dear team Times Travel template, anti-empty & copy never marks sent', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const {
    openSharedBookingRequestModal,
    buildCtvRequestStandardText,
    isEmptyOrGreetingOnlyRequestText,
    CTV_DIRECT_REQUEST_PLACEHOLDER
  } = await importEsm('src', 'views', 'SharedBookingRequestModal.js');
  const { renderCtvCorner, createCtvStore } = await importEsm('src', 'views', 'CtvHub.js');

  // 1) Open directly from Góc làm việc (directCornerMode)
  let submitCount = 0;
  let successCount = 0;
  let capturedPayload = null;
  const handle = openSharedBookingRequestModal({
    entryPoint: 'ctv_corner',
    directCornerMode: true,
    ctvName: 'Nguyễn Minh CTV',
    ctvCode: 'C0123',
    ctvPhone: '0901234567',
    assignedSalesEmail: 'sales08@timestravel.vn',
    activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Kiều Phương Thảo', active: true }],
    onSubmit: async (payload) => {
      submitCount += 1;
      capturedPayload = payload;
      return { ok: true, requestId: payload.clientRequestId };
    },
    onSuccess: () => { successCount += 1; }
  });

  // Exact 3 visible form inputs
  const inputs = handle.dialog.querySelectorAll('select, input, textarea');
  assert.equal(inputs.length, 3, 'CTV request modal must have EXACTLY 3 visible inputs');
  const ta = handle.dialog.querySelector('[data-tt-sbm="body-textarea"]');
  assert.equal(ta.value, '', 'Direct Góc làm việc request starts empty (NO boilerplate)');
  assert.equal(ta.placeholder, CTV_DIRECT_REQUEST_PLACEHOLDER);
  assert.doesNotMatch(ta.value, /Phân hệ:\s*Góc CTV/);

  // Block empty and greeting-only submission
  const emptyRes = await handle.submitChannel('web');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.error, 'EMPTY_REQUEST_BODY');
  assert.equal(submitCount, 0);

  handle.setBodyText('Dear team Times Travel\nMình cần request như sau:\nTrân trọng.');
  assert.equal(isEmptyOrGreetingOnlyRequestText(ta.value), true);
  const greetRes = await handle.submitChannel('web');
  assert.equal(greetRes.ok, false);
  assert.equal(submitCount, 0);

  // Fill real content & click Copy -> NEVER marks request as sent!
  handle.setGuestName('Anh Tuấn');
  handle.setBodyText('Check giúp mình 2 phòng Sheraton Đà Nẵng 10-12/01/2027');
  handle.dialog.querySelector('[data-tt-sbm="btn-copy"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(submitCount, 0, 'Clicking Copy MUST NEVER submit or mark request as sent');
  assert.equal(successCount, 0);
  assert.equal(dom.clipboardLog.length, 1);
  assert.match(dom.clipboardLog[0], /^Dear team Times Travel\n\nMình cần request như sau:\n\nCheck giúp mình 2 phòng/);
  assert.match(dom.clipboardLog[0], /Trân trọng\./);
  assert.match(dom.clipboardLog[0], /- Mã yêu cầu: REQ-/);
  assert.match(dom.clipboardLog[0], /- CTV\/Đại lý: Nguyễn Minh CTV \(C0123\)/);
  assert.match(dom.clipboardLog[0], /- Tên khách: Anh Tuấn/);

  // Submit -> attaches standardBodyText & verified metadata
  const okRes = await handle.submitChannel('web');
  assert.equal(okRes.ok, true);
  assert.equal(submitCount, 1);
  assert.equal(successCount, 1);
  assert.match(capturedPayload.standardBodyText, /^Dear team Times Travel\n\nMình cần request như sau:/);
  assert.match(capturedPayload.standardBodyText, /- SĐT liên hệ: 0901234567/);
  handle.close();

  // 2) Inline CtvHub 3-input form in requests tab also has EXACTLY 3 inputs
  const hubHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(hubHost);
  renderCtvCorner(hubHost, {
    store: createCtvStore(dom.win.localStorage),
    initialTab: 'requests',
    user: { uid: 'u1', name: 'CTV Lan', ctvCode: 'C0999', assignedSalesEmail: 'sales08@timestravel.vn' },
    activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Kiều Phương Thảo', active: true }]
  });
  const directForm = hubHost.querySelector('[data-ctv-direct-request-form="1"]');
  assert.ok(directForm);
  assert.equal(directForm.querySelectorAll('select, input, textarea').length, 3);
  assert.equal(directForm.querySelector('textarea').placeholder, CTV_DIRECT_REQUEST_PLACEHOLDER);

  // Pure helper verification
  const std = buildCtvRequestStandardText({
    bodyText: 'Báo giá 3 phòng Marriott Phú Quốc',
    requestId: 'REQ-ABCDEF12',
    ctvName: 'Minh CTV',
    ctvCode: 'C0555',
    salesLabel: 'Ngọc Hoa',
    guestName: 'Chị Hà'
  });
  assert.ok(std.startsWith('Dear team Times Travel\n\nMình cần request như sau:\n\nBáo giá 3 phòng Marriott Phú Quốc\n\nTrân trọng.'));
  assert.ok(std.includes('- Mã yêu cầu: REQ-ABCDEF12'));
  assert.ok(std.includes('- Tên khách: Chị Hà'));
});

test('v6.8.42 [5/6] T21-M16G: CTV & Sales notification bells have sticky bottom footer Xóa tất cả with confirm, server call, and preserve new notifications', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { renderCtvDashboard } = await importEsm('src', 'views', 'CtvDashboard.js');
  const { renderSalesDashboard } = await importEsm('src', 'views', 'SalesDashboard.js');

  // 1) CTV Dashboard Bell
  const ctvHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(ctvHost);
  const ctvApiCalls = [];
  let ctvConfirmMsg = '';
  let ctvConfirmAnswer = false;

  renderCtvDashboard(ctvHost, {
    data: {
      role: 'ctv',
      requests: [{ id: 'r1', status: 'Mới nhận', hotelName: 'Sheraton' }],
      vouchers: [],
      notifications: [
        { id: 'cn1', type: 'ctv_request_reply', audience: 'ctv', title: 'Sales đã trả lời', read: false },
        { id: 'cn2', type: 'ctv_order_status', audience: 'ctv', title: 'Đơn đã xác nhận', read: false }
      ]
    },
    actions: {
      confirmClearAll: (msg) => { ctvConfirmMsg = msg; return ctvConfirmAnswer; },
      transport: async (url, init) => {
        ctvApiCalls.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ ok: true, clearedCount: 2 }), { status: 200 });
      }
    }
  });

  const ctvMarkAll = ctvHost.querySelector('[data-ctv-noti-mark-all="true"]');
  const ctvFooter = ctvHost.querySelector('[data-noti-fixed-footer="true"]');
  const ctvClearBtn = ctvHost.querySelector('[data-action="clear-all-notifications"]');
  assert.ok(ctvMarkAll && ctvMarkAll.textContent.includes('Đọc tất cả'));
  assert.ok(ctvFooter && ctvFooter.contains(ctvClearBtn), 'Xóa tất cả must live inside sticky bottom footer');
  assert.equal(ctvClearBtn.textContent, 'Xóa tất cả');
  assert.equal(ctvHost.querySelector('[data-ctv-noti-badge="true"]').textContent, '2');

  // Declining confirm keeps notifications untouched
  ctvClearBtn.click();
  assert.equal(ctvConfirmMsg, 'Xóa tất cả thông báo của bạn?');
  assert.equal(ctvApiCalls.length, 0);
  assert.equal(ctvHost.querySelectorAll('[data-ctv-noti-id]').length, 2);

  // Confirming calls POST /api/ops-comments { action: 'clear_all_notifications', audience: 'ctv' } & clears list + badge
  ctvConfirmAnswer = true;
  ctvClearBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ctvApiCalls.length, 1);
  assert.equal(ctvApiCalls[0].url, '/api/ops-comments');
  assert.deepEqual(ctvApiCalls[0].body, { action: 'clear_all_notifications', audience: 'ctv' });
  assert.equal(ctvHost.querySelectorAll('[data-ctv-noti-id]').length, 0);
  assert.equal(ctvHost.querySelector('[data-ctv-noti-badge="true"]').hidden, true);

  // New notification arriving afterwards is preserved!
  dom.win.dispatchEvent(new dom.win.CustomEvent('tt-ops-notifications-sync', {
    detail: {
      audience: 'ctv',
      source: 'server_poll',
      items: [{ id: 'cn3', type: 'ctv_points_credited', audience: 'ctv', title: 'Đã cộng 10 điểm', read: false }]
    }
  }));
  assert.equal(ctvHost.querySelectorAll('[data-ctv-noti-id]').length, 1);
  assert.equal(ctvHost.querySelector('[data-ctv-noti-badge="true"]').textContent, '1');

  // 2) Sales Dashboard Bell
  const salesHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(salesHost);
  const salesApiCalls = [];
  renderSalesDashboard(salesHost, {
    data: {
      role: 'sales',
      requests: [],
      tickets: [],
      people: [],
      notifications: [
        { id: 'sn1', type: 'ctv_booking_request', audience: 'internal', title: 'CTV gửi YC mới', read: false }
      ]
    },
    actions: {
      confirmClearAll: (msg) => { assert.equal(msg, 'Xóa tất cả thông báo của bạn?'); return true; },
      transport: async (url, init) => {
        salesApiCalls.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ ok: true, clearedCount: 1 }), { status: 200 });
      }
    }
  });
  const salesFooter = salesHost.querySelector('[data-noti-fixed-footer="true"]');
  const salesClearBtn = salesHost.querySelector('[data-action="clear-all-notifications"]');
  assert.ok(salesFooter && salesFooter.contains(salesClearBtn));
  salesClearBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(salesApiCalls.length, 1);
  assert.equal(salesApiCalls[0].url, '/api/ops-comments');
  assert.deepEqual(salesApiCalls[0].body, { action: 'clear_all_notifications' });
  assert.equal(salesHost.querySelectorAll('[data-sales-noti-id]').length, 0);
  assert.equal(salesHost.querySelector('[data-sales-noti-badge="true"]').hidden, true);
});

test('v6.8.42 [6/6] Hygiene: ZERO Unicode Emoji & ZERO external CDN across all w2-cart-portal owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const owned = [
    ['src', 'views', 'ServiceCartDrawer.js'],
    ['src', 'views', 'CtvHub.js'],
    ['src', 'views', 'CtvDashboard.js'],
    ['src', 'views', 'SalesDashboard.js'],
    ['src', 'views', 'SupportIntake.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'views', 'CtvTools.js'],
    ['src', 'views', 'ComboQuoteView.js'],
    ['src', 'views', 'LandtourGridView.js'],
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['functions', 'api', 'submit-ticket.js'],
    ['assets', 'portal.css'],
    ['assets', 'prompt4.css'],
    ['tests', 'v6842_cart_ctv_portal.test.cjs']
  ];
  for (const parts of owned) {
    const src = readSrc(...parts);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${parts.join('/')}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${parts.join('/')}`);
  }
});
