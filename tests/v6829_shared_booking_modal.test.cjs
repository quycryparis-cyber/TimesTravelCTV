'use strict';

const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');

const { Window } = __pHappyDom();
const readText = (...parts) => fs.readFileSync(__pRepo(...parts), 'utf8');
const importEsm = (...parts) => import(__pUrl(...parts));

function makeMockKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeTestRsaKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid-v6829', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk };
}

function createInMemoryFirestore({ edgeAuth }) {
  const docs = new Map();
  let txSeq = 1;

  function setDoc(relPath, obj) {
    docs.set(relPath, structuredClone(obj));
  }
  function getDoc(relPath) {
    return docs.has(relPath) ? structuredClone(docs.get(relPath)) : null;
  }
  function listCol(col) {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
        out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  }
  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${relPath}`,
      fields,
      updateTime: new Date().toISOString()
    };
  }

  const webhookCalls = [];

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v6829', expires_in: 3600 }), { status: 200 });
    }
    if (url.startsWith('https://webhook.test/')) {
      const payload = JSON.parse(init.body || '{}');
      webhookCalls.push({ url, payload });
      if (url.includes('/fail')) return new Response('ERR', { status: 503 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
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
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(
        JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: new Date().toISOString() })) }),
        { status: 200 }
      );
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
        const qs = new URL(url).searchParams.getAll('updateMask.fieldPaths');
        if (qs.length && docs.has(rel)) {
          const merged = { ...docs.get(rel) };
          for (const fp of qs) merged[fp] = parsed[fp];
          docs.set(rel, merged);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, listCol, webhookCalls, fetcher };
}

function setupHappyDom(t) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub' });
  win.document.write('<!doctype html><html><head></head><body></body></html>');
  win.document.close();

  const keys = ['window', 'document', 'navigator', 'Event', 'HTMLElement', 'Node'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setGlobal = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

  const clipboardLog = [];
  const fakeNav = {
    clipboard: {
      async writeText(txt) {
        clipboardLog.push(txt);
      }
    }
  };

  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', fakeNav);
  setGlobal('Event', win.Event);
  setGlobal('HTMLElement', win.HTMLElement);
  setGlobal('Node', win.Node);

  t.after(() => {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  });

  return { win, doc: win.document, clipboardLog };
}

test('v6.8.29 [1/9]: All 8 entry points draft cleanly via SharedBookingRequestModal (line 1 BG code, no fake 0đ, NFC)', async () => {
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');
  assert.deepEqual([...mod.SHARED_BOOKING_ENTRY_POINTS], [
    'hotel',
    'combo',
    'allotment',
    'commit_voucher',
    'landtour',
    'ticket',
    'flight',
    'ctv_corner'
  ]);
  assert.deepEqual([...mod.SHARED_BOOKING_CHANNELS], ['web', 'email', 'zalo']);

  // NFD decomposed Vietnamese text ("Bliss Hội An") must normalize to NFC
  const nfdTitle = 'Bliss Ho\u0302\u0323i An Resort'.normalize('NFD');
  for (const ep of mod.SHARED_BOOKING_ENTRY_POINTS) {
    const withPrice = mod.buildSharedBookingRequestDraft({
      entryPoint: ep,
      quoteCode: 'BG000128',
      productTitle: nfdTitle,
      stayDates: ep === 'ticket' ? '' : '22/12/2026 - 24/12/2026',
      useDate: ep === 'ticket' ? '23/12/2026' : '',
      paxSummary: '2 người lớn, 1 trẻ em',
      totalVnd: 7800000,
      hourBucket: '2026-12-23T09'
    });
    assert.equal(withPrice.entryPoint, ep);
    assert.equal(withPrice.bodyText.split('\n')[0], 'MÃ BÁO GIÁ: BG000128', `Line 1 must be quote code for ${ep}`);
    assert.equal(withPrice.productTitle, nfdTitle.normalize('NFC'));
    assert.match(withPrice.bodyText, /Tổng tiền dự kiến: 7\.800\.000đ/);
    assert.match(withPrice.requestId, /^REQ-[0-9A-F]{8}$/);

    // Missing / 0 totalVnd MUST output 'Nhờ Sales xác nhận' and NEVER fake '0đ'
    const noPrice = mod.buildSharedBookingRequestDraft({
      entryPoint: ep,
      productTitle: `Sản phẩm ${ep}`,
      totalVnd: 0
    });
    assert.equal(noPrice.totalVnd, null);
    assert.equal(noPrice.priceText, 'Nhờ Sales xác nhận');
    assert.match(noPrice.bodyText, /Tổng tiền dự kiến: Nhờ Sales xác nhận/);
    assert.doesNotMatch(noPrice.bodyText, /Tổng tiền dự kiến:\s*0\s*đ/i);
  }
});

test('v6.8.29 [2/9]: Strict NET price firewall strips all NET/NCC lines & inline NET clauses while keeping safe text', async () => {
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');
  const dirty = [
    'Phòng Deluxe Ocean View (Internet miễn phí)',
    'Giá bán CTV: 4.500.000đ (Giá NET: 3.800.000đ)',
    'Giá NET: 3.800.000đ',
    'unitNet: 1900000',
    'itemNetTotal: 3800000',
    'NET NCC: 3.800.000đ',
    'Giá nhập NCC: 3.700.000đ',
    'Chi phí NCC: 3.800.000đ',
    'Ghi chú: Đón sân bay Đà Nẵng'
  ].join('\n');

  const clean = mod.stripNetPriceLinesFromBookingText(dirty);
  assert.match(clean, /Internet miễn phí/);
  assert.match(clean, /Giá bán CTV: 4\.500\.000đ/);
  assert.match(clean, /Đón sân bay Đà Nẵng/);
  assert.doesNotMatch(clean, /giá\s*net|unitnet|itemnettotal|net\s*ncc|giá\s*nhập|chi\s*phí\s*ncc|3\.800\.000|3\.700\.000|1900000/i);

  const sanitizedSnap = mod.sanitizeBookingSnapshotNoNet({
    hotelName: 'Shilla Monogram',
    totalVnd: 7800000,
    unitNet: 6100000,
    itemNetTotal: 6100000,
    profit: 1700000,
    nested: { netPrice: 5000000, roomName: 'Superior Twin' }
  });
  assert.equal(sanitizedSnap.hotelName, 'Shilla Monogram');
  assert.equal(sanitizedSnap.totalVnd, 7800000);
  assert.equal('unitNet' in sanitizedSnap, false);
  assert.equal('itemNetTotal' in sanitizedSnap, false);
  assert.equal('profit' in sanitizedSnap, false);
  assert.equal('netPrice' in sanitizedSnap.nested, false);
  assert.equal(sanitizedSnap.nested.roomName, 'Superior Twin');
});

test('v6.8.29 [3/9]: Modal UI renders Sales selector, Guest Name live sync, and manual edit mismatch warning', async (t) => {
  const { doc } = setupHappyDom(t);
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const handle = mod.openSharedBookingRequestModal({
    entryPoint: 'combo',
    quoteCode: 'BG000456',
    productTitle: 'Shilla Monogram Đà Nẵng',
    stayDates: '22/12/2026 - 24/12/2026',
    paxSummary: '2 người lớn',
    totalVnd: 8500000,
    assignedSalesEmail: 'sales08@timestravel.vn',
    activeSalesList: [
      { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', zaloPhone: '0969024222', active: true },
      { email: 'sales09@timestravel.vn', name: 'Minh Thư', zaloPhone: '0988111222', active: true },
      { email: 'old.sales@timestravel.vn', name: 'Đã nghỉ việc', active: false, departed: true }
    ]
  });

  // Sales selector pre-selects assigned active Sales and excludes inactive Sales
  const salesSelect = doc.querySelector('[data-tt-sbm="sales-select"]');
  assert.ok(salesSelect);
  assert.equal(salesSelect.value, 'sales08@timestravel.vn');
  const optValues = Array.from(salesSelect.options).map((o) => o.value);
  assert.equal(optValues.includes('sales09@timestravel.vn'), true);
  assert.equal(optValues.includes('__ADMIN_QUEUE__'), true);
  assert.equal(optValues.includes('old.sales@timestravel.vn'), false, 'Departed Sales must not appear');

  // Switch Sales works
  handle.selectSales('sales09@timestravel.vn');
  assert.equal(handle.getState().selectedSales.email, 'sales09@timestravel.vn');

  // Guest name live sync updates textarea WITHOUT triggering mismatch warning
  const warnBox = doc.querySelector('[data-tt-sbm="mismatch-warning"]');
  const textarea = doc.querySelector('[data-tt-sbm="body-textarea"]');
  assert.equal(warnBox.hidden, true);
  handle.setGuestName('Anh Nguyễn Minh Quân');
  assert.match(textarea.value, /Tên khách: Anh Nguyễn Minh Quân/);
  assert.equal(warnBox.hidden, true, 'Adding optional guest name must not trigger mismatch warning');

  // Updating guest name replaces line in-place (no duplicate Tên khách lines)
  handle.setGuestName('Chị Trần Thảo Vy');
  assert.equal((textarea.value.match(/Tên khách:/g) || []).length, 1);
  assert.match(textarea.value, /Tên khách: Chị Trần Thảo Vy/);

  // Manually changing total price triggers non-blocking amber mismatch warning
  handle.setBodyText(textarea.value.replace('8.500.000đ', '6.200.000đ'));
  assert.equal(warnBox.hidden, false, 'Manual price divergence must show amber warning');
  assert.match(warnBox.textContent, /Nội dung chỉnh tay khác dữ liệu báo giá gốc — Sales sẽ kiểm tra lại trước khi chốt/);
  assert.equal(handle.getState().manualEditDiverged, true);

  handle.close();
  assert.equal(doc.getElementById('tt-shared-booking-request-modal'), null);
});

test('v6.8.29 [4/9]: Modal with no assigned Sales lets CTV choose active Sales or Admin queue', async (t) => {
  const { doc } = setupHappyDom(t);
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const handle = mod.openSharedBookingRequestModal({
    entryPoint: 'ctv_corner',
    productTitle: 'Yêu cầu báo giá đoàn 20 khách',
    assignedSalesEmail: '',
    activeSalesList: [
      { email: 'sales01@timestravel.vn', name: 'Thanh Hằng', active: true }
    ]
  });

  const salesSelect = doc.querySelector('[data-tt-sbm="sales-select"]');
  assert.equal(salesSelect.options.length, 2);
  handle.selectSales('__ADMIN_QUEUE__');
  assert.equal(handle.getState().selectedSales.isAdminQueue, true);
  assert.equal(handle.getState().selectedSales.email, '');
  handle.close();
});

test('v6.8.29 [5/9]: 3 channels (web/email/zalo) share 1 single Request ID & Zalo never fakes sent_verified', async (t) => {
  const { doc, clipboardLog } = setupHappyDom(t);
  const mod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const submittedPayloads = [];
  const openedUrls = [];

  const handle = mod.openSharedBookingRequestModal({
    entryPoint: 'hotel',
    quoteCode: 'BG000777',
    productTitle: 'InterContinental Đà Nẵng',
    stayDates: '10/01/2027 - 12/01/2027',
    totalVnd: 12000000,
    assignedSalesEmail: 'sales08@timestravel.vn',
    activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', zaloPhone: '0969024222', active: true }],
    openUrl: (u) => openedUrls.push(u),
    onSubmit: async (payload) => {
      submittedPayloads.push(payload);
      return {
        ok: true,
        requestId: payload.clientRequestId,
        bellNotified: true,
        emailDelivery: payload.channel === 'email'
          ? { sent: true, reason: '' }
          : { sent: false, reason: 'NOT_EMAIL' },
        zaloDeliveryStatus: payload.channel === 'zalo' ? 'opened_client_handoff' : ''
      };
    }
  });

  await handle.submitChannel('web');
  await handle.submitChannel('email');
  const zaloRes = await handle.submitChannel('zalo');

  assert.equal(submittedPayloads.length, 3);
  const [pWeb, pEmail, pZalo] = submittedPayloads;
  assert.equal(pWeb.channel, 'web');
  assert.equal(pEmail.channel, 'email');
  assert.equal(pZalo.channel, 'zalo');
  // All 3 channels MUST share 1 single deterministic Request ID
  assert.equal(pWeb.clientRequestId, pEmail.clientRequestId);
  assert.equal(pEmail.clientRequestId, pZalo.clientRequestId);
  assert.equal(pWeb.idempotencyKey, pZalo.idempotencyKey);

  // Zalo opens deep-link, copies text, and displays HONEST status (never sent_verified!)
  assert.equal(openedUrls.length, 1);
  assert.equal(openedUrls[0], 'https://zalo.me/0969024222');
  assert.equal(clipboardLog.length, 1);
  assert.match(clipboardLog[0], /MÃ BÁO GIÁ: BG000777/);
  assert.equal(zaloRes.zaloDeliveryStatus, 'opened_client_handoff');
  assert.notEqual(zaloRes.zaloDeliveryStatus, 'sent_verified');
  const statusText = doc.querySelector('[data-tt-sbm="status-box"]').textContent;
  assert.match(statusText, /Đã tạo mã yêu cầu trên Web & mở Zalo — vui lòng bấm Gửi trong Zalo/);
  assert.doesNotMatch(statusText, /Zalo đã gửi thành công/i);

  handle.close();
});

test('v6.8.29 [6/9]: submit-ticket.js enforces 1 Request ID idempotency across Web/Email/Zalo & creates 1 deterministic Sales Bell notification', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem } = makeTestRsaKeyPair();
  const db = createInMemoryFirestore({ edgeAuth });
  db.setDoc('portal_admins/sales08@timestravel.vn', {
    email: 'sales08@timestravel.vn',
    name: 'Ngọc Hoa',
    branchCode: 'VPĐN',
    active: true
  });

  const env = {
    TT_SEC_KV: makeMockKv(),
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    OPS_BOOKING_ALERT_WEBHOOK_URL: 'https://webhook.test/email'
  };

  const sharedReqId = 'REQ-99AABBCC';
  const baseBody = {
    entryPoint: 'landtour',
    clientRequestId: sharedReqId,
    quoteCode: 'BG000901',
    productTitle: 'Landtour Sa Pa 3N2Đ'.normalize('NFD'),
    stayDates: '15/01/2027 - 17/01/2027',
    guestName: 'Nguyễn Minh Quân',
    ctvUid: 'uid_ctv_100',
    ctvEmail: 'ctv100@gmail.com',
    ctvName: 'CTV Minh Anh',
    phone: '0969024222',
    assignedSalesEmail: 'sales08@timestravel.vn',
    totalVnd: null,
    manualEditDiverged: true,
    structuredSnapshot: {
      entryPoint: 'landtour',
      productTitle: 'Landtour Sa Pa 3N2Đ',
      unitNet: 2100000,
      itemNetTotal: 4200000
    },
    bodyText: 'MÃ BÁO GIÁ: BG000901\nGiá NET: 2.100.000đ\nLandtour Sa Pa 3N2Đ\nTổng tiền dự kiến: Nhờ Sales xác nhận'
  };

  const post = (channel) => submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-v6829', 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.10' },
      body: JSON.stringify({ ...baseBody, channel })
    }),
    env,
    fetcher: db.fetcher
  });

  // 1) Web
  const r1 = await post('web');
  assert.equal(r1.status, 201);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.requestId, sharedReqId);
  assert.equal(j1.idempotentReplay, false);
  assert.equal(j1.bellNotified, true);
  assert.equal(j1.priceDisplay, 'Nhờ Sales xác nhận');
  assert.equal(j1.totalVnd, null);
  assert.deepEqual(j1.channelsUsed, ['web']);

  // 2) Email (same Request ID -> HTTP 200 replay, dispatches email, merges channelsUsed, 0 duplicate docs/notifs)
  const r2 = await post('email');
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.requestId, sharedReqId);
  assert.equal(j2.idempotentReplay, true);
  assert.deepEqual(j2.channelsUsed, ['web', 'email']);
  assert.equal(j2.emailDelivery.sent, true);
  assert.equal(db.webhookCalls.length, 1);
  assert.equal(db.webhookCalls[0].payload.to, 'sales08@timestravel.vn');

  // 3) Zalo (same Request ID -> HTTP 200 replay, updates channelsUsed, honest zaloDeliveryStatus)
  const r3 = await post('zalo');
  assert.equal(r3.status, 200);
  const j3 = await r3.json();
  assert.equal(j3.requestId, sharedReqId);
  assert.equal(j3.idempotentReplay, true);
  assert.deepEqual(j3.channelsUsed, ['web', 'email', 'zalo']);
  assert.equal(j3.zaloDeliveryStatus, 'opened_client_handoff');
  assert.notEqual(j3.zaloDeliveryStatus, 'sent_verified');
  assert.equal(j3.notificationId, j1.notificationId);

  // Verify EXACTLY 1 portal_orders doc & EXACTLY 1 deterministic ops_notifications doc!
  const orders = db.listCol('portal_orders');
  assert.equal(orders.length, 1, 'Must create exactly 1 portal_orders doc across Web/Email/Zalo');
  const orderDoc = orders[0].data;
  assert.equal(orderDoc.orderId, sharedReqId);
  assert.equal(orderDoc.entryPoint, 'landtour');
  assert.equal(orderDoc.manualEditDiverged, true);
  assert.equal(orderDoc.priceDisplay, 'Nhờ Sales xác nhận');
  assert.equal(orderDoc.productTitle, 'Landtour Sa Pa 3N2Đ'.normalize('NFC'));
  assert.doesNotMatch(orderDoc.summary, /giá\s*net|2\.100\.000/i, 'NET lines must be stripped on backend');
  assert.equal('unitNet' in orderDoc.structuredSnapshot, false, 'NET keys must be stripped from structuredSnapshot');

  const notifs = db.listCol('ops_notifications');
  assert.equal(notifs.length, 1, 'Must create exactly 1 deterministic Bell notification (zero duplicates)');
  const expectedNotifId = opsSchema.buildDeterministicNotificationId(sharedReqId, 'sales08@timestravel.vn', 'ctv_booking_request');
  assert.equal(notifs[0].id, expectedNotifId);
  assert.equal(notifs[0].data.type, 'ctv_booking_request');
  assert.equal(notifs[0].data.audience, 'internal');
  assert.equal(notifs[0].data.internalOnly, true);
  assert.equal(opsSchema.isNotificationVisibleToCtv(notifs[0].data), false, 'Sales Bell notif must never leak to CTV');
  assert.equal(notifs[0].data.targetEmail, 'sales08@timestravel.vn');
  assert.equal(notifs[0].data.entryPoint, 'landtour');
  assert.equal(notifs[0].data.quoteCode, 'BG000901');
  assert.equal(notifs[0].data.ctvId, 'uid_ctv_100');
  assert.equal(notifs[0].data.linkUrl, `/KLV?tab=ctv_requests&requestId=${sharedReqId}`);
  assert.deepEqual(notifs[0].data.channelsUsed, ['web', 'email', 'zalo']);
});

test('v6.8.29 [7/9]: submit-ticket.js ALWAYS writes Sales Bell for standalone Web, Email (no fake success), and Zalo + departed Sales fallback', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem } = makeTestRsaKeyPair();
  const db = createInMemoryFirestore({ edgeAuth });
  db.setDoc('portal_admins/sales02@timestravel.vn', { email: 'sales02@timestravel.vn', name: 'Hoàng Nam', active: true });
  db.setDoc('portal_admins/departed@timestravel.vn', { email: 'departed@timestravel.vn', name: 'Old Sales', active: false, departed: true });

  // No webhook URL configured -> emailDelivery MUST honestly report { sent: false, reason: 'EMAIL_NOT_CONFIGURED' }
  const env = {
    TT_SEC_KV: makeMockKv(),
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  for (const [idx, ch] of ['web', 'email', 'zalo'].entries()) {
    const reqId = `REQ-SOLO-${ch.toUpperCase()}-0${idx}`;
    const res = await submitMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-solo', 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.20' },
        body: JSON.stringify({
          entryPoint: ch === 'zalo' ? 'ticket' : 'flight',
          channel: ch,
          clientRequestId: reqId,
          productTitle: `Sản phẩm ${ch}`,
          ctvUid: 'uid_ctv_solo',
          assignedSalesEmail: ch === 'email' ? 'departed@timestravel.vn' : 'sales02@timestravel.vn',
          totalVnd: 1500000
        })
      }),
      env,
      fetcher: db.fetcher
    });
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.bellNotified, true);
    const notif = db.getDoc(`ops_notifications/${json.notificationId}`);
    assert.ok(notif, `Bell notification MUST exist for standalone channel=${ch}`);
    assert.equal(notif.channel, ch);
    assert.equal(notif.requestId, reqId);
    if (ch === 'email') {
      assert.equal(json.emailDelivery.sent, false, 'Must NEVER fake email success when webhook missing');
      assert.equal(json.emailDelivery.reason, 'EMAIL_NOT_CONFIGURED');
      assert.equal(json.assignmentStatus, 'UNASSIGNED', 'Departed Sales must reroute to Admin queue');
      assert.equal(notif.targetRole, 'admin');
    }
    if (ch === 'zalo') {
      assert.equal(json.zaloDeliveryStatus, 'opened_client_handoff');
      assert.notEqual(json.zaloDeliveryStatus, 'sent_verified');
    }
  }
});

test('v6.8.29 [8/9]: RequestClient forwards 5 booking fields & RequestDetailActions renders entryPoint/channel/quoteCode/deep-link', async (t) => {
  const { doc } = setupHappyDom(t);
  const { RequestClient } = await importEsm('src', 'RequestClient.js');
  const { renderRequestDetailActions, buildRequestDeepLink } = await importEsm('src', 'views', 'RequestDetailActions.js');

  const captured = [];
  const rc = new RequestClient(
    {
      app: { projectId: 'timestravelctv', authDomain: 'ctv.timestravel.vn', apiKey: 'k', appId: 'a', messagingSenderId: '123456' },
      url: 'https://asia-southeast1-timestravelctv.cloudfunctions.net/requestApi'
    },
    () => 'PRICE2026',
    async (url, init) => {
      captured.push({ url: String(url), body: JSON.parse(init.body || '{}') });
      return new Response(JSON.stringify({ ok: true, requestId: 'REQ-11223344' }), { status: 200 });
    }
  );

  await rc.create({
    hotelName: 'Shilla Monogram',
    entryPoint: 'combo',
    channel: 'email',
    clientRequestId: 'REQ-11223344',
    manualEditDiverged: true,
    quoteCode: 'bg000321'
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0].body.idempotencyKey, 'REQ-11223344');
  assert.equal(captured[0].body.entryPoint, 'combo');
  assert.equal(captured[0].body.channel, 'email');
  assert.equal(captured[0].body.clientRequestId, 'REQ-11223344');
  assert.equal(captured[0].body.manualEditDiverged, true);
  assert.equal(captured[0].body.quoteCode, 'BG000321');

  await rc.submitBookingRequest({
    entryPoint: 'allotment',
    channel: 'zalo',
    clientRequestId: 'REQ-11223344',
    manualEditDiverged: false,
    quoteCode: 'BG000321',
    hotelName: 'Shilla Monogram'
  });
  assert.equal(captured.length, 2);
  assert.equal(captured[1].url, '/api/submit-ticket');
  assert.equal(captured[1].body.entryPoint, 'allotment');
  assert.equal(captured[1].body.channel, 'zalo');
  assert.equal(captured[1].body.clientRequestId, 'REQ-11223344');
  assert.equal(captured[1].body.idempotencyKey, 'REQ-11223344');
  assert.equal(captured[1].body.quoteCode, 'BG000321');

  // RequestDetailActions renders entryPoint, channelsUsed, quoteCode, diverged warning & canonical deep-link
  const host = doc.createElement('div');
  const row = {
    requestId: 'REQ-11223344',
    status: 'Mới nhận',
    entryPoint: 'commit_voucher',
    channelsUsed: ['web', 'zalo'],
    quoteCode: 'BG000321',
    manualEditDiverged: true
  };
  renderRequestDetailActions(host, row, { role: 'sales' });

  const metaLine = host.querySelector('[data-tt-req-meta="summary"]');
  assert.ok(metaLine);
  assert.match(metaLine.textContent, /Commit \/ Voucher/);
  assert.match(metaLine.textContent, /Web \+ Zalo/);
  assert.match(metaLine.textContent, /BG000321/);

  const warnEl = host.querySelector('[data-tt-req-meta="diverged"]');
  assert.ok(warnEl);
  assert.match(warnEl.textContent, /chỉnh tay/);

  const linkEl = host.querySelector('.tt-req-deeplink');
  assert.ok(linkEl);
  assert.equal(linkEl.href, 'https://ctv.timestravel.vn/KLV?tab=ctv_requests&requestId=REQ-11223344');
  assert.equal(buildRequestDeepLink(row, 'ctv'), 'https://ctv.timestravel.vn/?view=request&id=REQ-11223344');
  assert.doesNotMatch(linkEl.href, /github\.io/i);
});

test('v6.8.29 [9/9]: Zero Unicode Emoji & Zero legacy github.io domain hygiene across all owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/u;
  const owned = [
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['src', 'RequestClient.js'],
    ['src', 'views', 'RequestDetailActions.js'],
    ['functions', 'api', 'submit-ticket.js'],
    ['tests', 'v6829_shared_booking_modal.test.cjs']
  ];
  for (const rel of owned) {
    const src = readText(...rel);
    assert.equal(emojiRe.test(src), false, `Disallowed Unicode emoji found in ${rel.join('/')}`);
    if (rel[0] !== 'tests') {
      assert.equal(/github\.io/i.test(src), false, `Legacy github.io domain must not appear in ${rel.join('/')}`);
    }
  }
});
