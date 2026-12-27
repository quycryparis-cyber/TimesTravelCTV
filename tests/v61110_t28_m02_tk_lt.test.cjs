'use strict';

/**
 * TimesTravelCTV v6.11.10 (The 28 Batch 3 — T28-M02):
 * Vé vui chơi & Landtour Mobile gọn 2 dòng cộng lãi, đọc động liên hệ phụ trách từ Danh bạ,
 * siết quyền công tắc Vé hết hạn UI + API & mở sẵn 100% chi tiết Landtour.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', width = 390, height = 844 } = {}) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'KeyboardEvent', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  for (const k of keys) {
    if (k === 'requestAnimationFrame') setG(k, (cb) => setTimeout(cb, 0));
    else if (k === 'window') setG(k, win);
    else setG(k, win[k]);
  }
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.happyDOM?.close?.(); } catch (_) {}
      try { win.close?.(); } catch (_) {}
    }
  };
}

function makeFsField(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(makeFsField) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = makeFsField(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function makeFsDoc(name, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) fields[k] = makeFsField(v);
  return { name, fields };
}

async function makeSignedEdgeCookie(env, payload) {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const secret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  const nowSec = Math.floor(Date.now() / 1000);
  const token = await edgeAuth.signHmacToken({ epoch: 1, iat: nowSec, exp: nowSec + 3600, ...payload }, secret);
  return `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

const SAMPLE_TICKETS = [
  {
    id: 'tk-fansipan',
    title: 'Sun World Fansipan Legend',
    destination: 'Sa Pa',
    active: true,
    cardFromPrice: 500000,
    prices: [
      {
        label: 'Cáp treo Q1 (Hết hạn)',
        agencyPrice: 500000,
        retailPrice: 550000,
        validTo: '2026-03-31'
      },
      {
        label: 'Cáp treo khứ hồi Người lớn',
        agencyPrice: 800000,
        retailPrice: 850000,
        validFrom: '2026-04-01',
        validTo: '2027-12-31'
      }
    ]
  },
  {
    id: 'tk-old-promo',
    title: 'Sun World Promo Hết Hạn',
    destination: 'Đà Nẵng',
    active: true,
    cardFromPrice: 450000,
    prices: [
      {
        label: 'Vé Promo Q1 đã hết hạn',
        agencyPrice: 450000,
        retailPrice: 500000,
        validTo: '2026-03-01',
        isExpiredSource: true
      }
    ]
  }
];

const SAMPLE_LANDTOURS = [
  {
    id: 'lt-bana-full',
    kind: 'landtour',
    tourKey: 'dn-ba-na-hills',
    title: 'Đà Nẵng – Bà Nà Hills',
    destination: 'Đà Nẵng',
    departure: '07:30–17:00',
    validFrom: '2026-01-01',
    validTo: '2027-12-31',
    validPeriod: '01/01/2026 – 31/12/2027',
    scheduleImageUrl: 'assets/landtour-itineraries/dn-ba-na-hills.webp',
    prices: [
      { label: 'Người lớn Việt Nam (Có Buffet)', condition: 'Trên 1m4', retailPrice: 1320000, agencyPrice: 1270000, unit: 'khách' },
      { label: 'Trẻ em Việt Nam (Có Buffet)', condition: '1m – 1m4', retailPrice: 1050000, agencyPrice: 1000000, unit: 'khách' },
      { label: 'Người lớn Quốc tế (Có Buffet)', condition: 'Trên 1m4', retailPrice: 1450000, agencyPrice: 1400000, unit: 'khách' },
      { label: 'Trẻ em Quốc tế (Có Buffet)', condition: '1m – 1m4', retailPrice: 1150000, agencyPrice: 1100000, unit: 'khách' },
      { label: 'Em bé dưới 1m', condition: 'Dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true, unit: 'khách' }
    ],
    includes: 'Xe du lịch đời mới đón trả tận nơi\nVé cáp treo khứ hồi và ăn trưa buffet',
    excludes: 'Chi phí cá nhân ngoài chương trình\nThuế VAT 8%',
    childPolicy: 'Trẻ em dưới 1m miễn phí\nTrẻ em từ 1m đến 1m4 tính giá trẻ em',
    surcharges: 'Phụ thu đón ngoài trung tâm: 100.000đ/khách',
    notes: 'Lịch trình có thể thay đổi linh hoạt theo thời tiết'
  },
  {
    id: 'lt-hue-expired',
    kind: 'landtour',
    tourKey: 'dn-hue',
    title: 'Đà Nẵng – Cố Đô Huế',
    destination: 'Huế',
    departure: '07:30–18:30',
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    validPeriod: '01/01/2025 – 31/12/2025',
    prices: [
      { label: 'Người lớn', retailPrice: 800000, agencyPrice: 750000, unit: 'khách' }
    ]
  }
];

test('v6.11.10 T28-M02 [1/5]: Vé vui chơi — 1 hàng Search+Date (SVG + dd/mm/yyyy + caret, 44-48px), 2 dòng Cộng lãi/vé 5 mức thay thế không cộng dồn, liên hệ phụ trách đọc động từ Danh bạ (0 hardcode)', async (t) => {
  const dom = mountDom({ width: 390, height: 844 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { resolveDynamicTicketContact } = await importEsm('src', 'views', 'TicketsViewV25.js');

  // 1) Pure helper resolveDynamicTicketContact: dynamic read & empty/missing-phone handling
  assert.equal(resolveDynamicTicketContact(null), null, 'Null directory must return null (no hardcoded fallback)');
  assert.equal(resolveDynamicTicketContact({ staff: [] }), null, 'Empty directory must return null');
  const customContact = resolveDynamicTicketContact({
    staff: [
      { staffId: 'NV099', name: 'Trần Minh Khôi', role: 'Phụ trách vé vui chơi', phone: '0912345678', active: true }
    ]
  });
  assert.equal(customContact.name, 'Trần Minh Khôi');
  assert.equal(customContact.phone, '0912.345.678');
  assert.equal(customContact.zaloUrl, 'https://zalo.me/0912345678');
  assert.equal(customContact.telHref, 'tel:0912345678');
  assert.equal(customContact.canCall, true);
  assert.equal(customContact.canZalo, true);

  // Contact without phone -> canCall & canZalo are false (buttons hidden)
  const noPhoneContact = resolveDynamicTicketContact({
    staff: [
      { staffId: 'NV100', name: 'Lê Hoàng Nam', role: 'Phụ trách vé vui chơi', phone: '', active: true }
    ]
  });
  assert.equal(noPhoneContact.name, 'Lê Hoàng Nam');
  assert.equal(noPhoneContact.canCall, false);
  assert.equal(noPhoneContact.canZalo, false);

  // 2) Render Tickets on Mobile with dynamic directory contact
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {
    isMobileViewport: () => true,
    getUser: () => ({ uid: 'u-ctv', role: 'ctv' }),
    todayIso: '2026-05-01'
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: SAMPLE_TICKETS,
      incentives: {},
      directory: {
        staff: [
          { staffId: 'NV099', name: 'Trần Minh Khôi', role: 'Phụ trách vé vui chơi', phone: '0912345678', active: true }
        ]
      }
    }
  });
  hub.setTab('tickets');

  // Search + Date row on 1 single nowrap row, 44-48px, calendar SVG + dd/mm/yyyy + caret, NO stacked label or '*'
  const topRow = host.querySelector('[data-tt-tkv2-search-date-row="1"]');
  assert.ok(topRow);
  assert.equal(topRow.style.flexWrap, 'nowrap');
  const searchIn = topRow.querySelector('.tt-tkv25-search');
  assert.equal(searchIn.placeholder, 'Tìm khu vui chơi...');
  const dateBox = topRow.querySelector('[data-tt-tkv25-date-box="1"]');
  assert.ok(dateBox);
  assert.equal(dateBox.style.height, '46px');
  assert.ok(dateBox.querySelector('[data-tt-tkv25-cal-svg="1"]'), 'Date box must include inline calendar SVG icon');
  assert.equal(dateBox.querySelector('[data-tt-tkv25-date-display="1"]').textContent.trim(), 'dd/mm/yyyy');
  assert.equal(dateBox.querySelector('.tt-req-star'), null, 'Date box must NOT split * or stacked label onto another line');

  // 2-row Cộng lãi/vé block: Row 1 = Cộng lãi/vé + stepper (- | 0đ | +); Row 2 = 5 chips on 1 row, direct replace (NO accumulate)
  const mkBar = host.querySelector('[data-tt-tkv25-markup-bar="1"]');
  const mkRow1 = mkBar.querySelector('[data-tt-tkv25-markup-row="1"]');
  const mkRow2 = mkBar.querySelector('[data-tt-tkv25-markup-row="2"]');
  assert.ok(mkRow1 && mkRow2, 'Markup bar must have exactly 2 rows');
  assert.equal(mkRow1.querySelector('[data-tt-ticket-markup-label="1"]').textContent.trim(), 'Cộng lãi/vé');
  assert.ok(mkRow1.querySelector('[data-tt-tk-markup-dec="1"]'));
  assert.ok(mkRow1.querySelector('[data-tt-tk-markup-inc="1"]'));
  const chips = [...mkRow2.querySelectorAll('[data-cmi-chip]')];
  assert.deepEqual(
    chips.map((b) => b.textContent.trim()),
    ['0đ', '+20k', '+50k', '+100k', '+200k']
  );

  // Clicking +50k then +100k MUST replace (100.000đ, NOT accumulate to 150.000đ)
  const mkInput = mkRow1.querySelector('.tt-cmi-input');
  chips[2].click(); // +50k
  assert.equal(mkInput.value, '50.000đ');
  assert.match(host.querySelector('[data-tt-tkv2-park="tk-fansipan"]').textContent, /850\.000đ/);
  chips[3].click(); // +100k -> replaces 50k with 100k (800k + 100k = 900k, NOT 950k!)
  assert.equal(mkInput.value, '100.000đ');
  assert.match(host.querySelector('[data-tt-tkv2-park="tk-fansipan"]').textContent, /900\.000đ/);
  chips[0].click(); // 0đ
  assert.equal(mkInput.value, '0đ');

  // [2.2] Dynamic Contact Bar renders Trần Minh Khôi + 0912.345.678 + Zalo & Gọi
  const cBar = host.querySelector('[data-tt-tkv25-contact-bar="1"]');
  assert.ok(cBar);
  assert.match(cBar.textContent, /Trần Minh Khôi/);
  assert.match(cBar.textContent, /0912\.345\.678/);
  assert.equal(cBar.querySelector('[data-tt-tkv25-contact-zalo="1"]').getAttribute('href'), 'https://zalo.me/0912345678');
  assert.equal(cBar.querySelector('[data-tt-tkv25-contact-call="1"]').getAttribute('href'), 'tel:0912345678');

  // When directory has contact WITHOUT phone -> hide Zalo & Gọi buttons
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: SAMPLE_TICKETS,
      incentives: {},
      directory: {
        staff: [
          { staffId: 'NV100', name: 'Lê Hoàng Nam', role: 'Phụ trách vé vui chơi', phone: '', active: true }
        ]
      }
    }
  });
  const cBarNoPhone = host.querySelector('[data-tt-tkv25-contact-bar="1"]');
  assert.ok(cBarNoPhone);
  assert.match(cBarNoPhone.textContent, /Lê Hoàng Nam/);
  assert.equal(cBarNoPhone.querySelector('[data-tt-tkv25-contact-zalo="1"]'), null);
  assert.equal(cBarNoPhone.querySelector('[data-tt-tkv25-contact-call="1"]'), null);

  // When directory has NO verified ticket contact -> hide entire contact row (0-DOM)
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: SAMPLE_TICKETS,
      incentives: {},
      directory: { staff: [] }
    }
  });
  assert.equal(host.querySelector('[data-tt-tkv25-contact-bar="1"]'), null, 'Missing verified ticket contact must hide entire contact bar');
});

test('v6.11.10 T28-M02 [2/5]: RBAC Hiện vé hết hạn UI — CTV & Sales 0-DOM toggle; Founder/Quản lý/Phòng SP mặc định TẮT, bật ON khóa cứng nút bán/giỏ/báo giá', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { canViewExpiredTicketsInternal, TICKET_V25_EXPIRED_TOGGLE_LABEL } = await importEsm('src', 'views', 'TicketsViewV25.js');
  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');

  assert.equal(TICKET_V25_EXPIRED_TOGGLE_LABEL, 'Hiện vé hết hạn');

  // Allowed roles -> TRUE
  for (const role of ['founder', 'admin', 'superadmin', 'super_admin', 'manager', 'agm', 'director', 'product', 'product_staff', 'ops_product']) {
    assert.equal(canViewExpiredTicketsInternal({ user: { staffRole: role } }), true, `Role ${role} must be allowed`);
  }
  // Blocked roles -> FALSE HARD (even if isStaff=true or canWriteContent=true)
  for (const role of ['ctv', 'ctv_pilot', 'sales', 'sales_staff', 'sales_executive', 'accountant', 'ke_toan', 'ops', 'operator', 'dieu_hanh', 'readonly', 'viewer', 'guest']) {
    assert.equal(canViewExpiredTicketsInternal({ user: { staffRole: role, isStaff: true }, canWriteContent: () => true }), false, `Role ${role} MUST be blocked`);
  }
  // Persona impersonation overrides Founder
  for (const persona of ['ctv', 'sales', 'readonly', 'accountant', 'operator']) {
    assert.equal(
      canViewExpiredTicketsInternal({ pilotPersona: persona, user: { isSuperAdmin: true, staffRole: 'founder' } }),
      false,
      `Persona ${persona} MUST override Founder`
    );
  }

  // UI check: CTV & Sales MUST get === null toggle & 0-DOM expired parks/rows
  for (const role of ['ctv', 'sales', 'accountant', 'operator']) {
    const h = dom.doc.createElement('div');
    dom.doc.body.appendChild(h);
    const hub = createBenchmarkHub(h, {
      getUser: () => ({ uid: `u-${role}`, staffRole: role, isStaff: role !== 'ctv' }),
      todayIso: '2026-05-01'
    });
    hub.setData({
      hotels: [],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: SAMPLE_TICKETS, incentives: {} }
    });
    hub.setTab('tickets');
    assert.equal(h.querySelector('[data-tt-tkv25-expired-toggle="1"]'), null, `${role}: toggle MUST be null in DOM`);
    assert.equal(h.textContent.includes('Hiện vé hết hạn để cập nhật giá'), false, `${role}: old toggle text must not appear`);
    assert.equal(h.querySelector('[data-tt-tkv2-park="tk-old-promo"]'), null, `${role}: 100%-expired park must be hidden`);
    assert.equal(h.querySelectorAll('[data-tt-tkv2-row]').length, 1, `${role}: only active Fansipan row visible`);
    h.remove();
  }

  // UI check: Manager / Product / Founder sees compact toggle "Hiện vé hết hạn" (default OFF); ON locks buy/cart/quote actions
  for (const role of ['founder', 'manager', 'product']) {
    const h = dom.doc.createElement('div');
    dom.doc.body.appendChild(h);
    const copied = [];
    const asked = [];
    const hub = createBenchmarkHub(h, {
      getUser: () => ({ uid: `u-${role}`, staffRole: role }),
      onCopy: (txt) => copied.push(txt),
      onAskSales: (p) => asked.push(p),
      todayIso: '2026-05-01'
    });
    hub.setData({
      hotels: [],
      siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: SAMPLE_TICKETS, incentives: {} }
    });
    hub.setTab('tickets');

    const toggle = h.querySelector('[data-tt-tkv25-expired-toggle="1"]');
    assert.ok(toggle, `${role}: MUST see internal toggle`);
    assert.equal(toggle.checked, false, `${role}: toggle MUST default OFF`);
    assert.equal(h.querySelector('[data-tt-tkv25-expired-toggle-wrap="1"]').textContent.trim(), 'Hiện vé hết hạn');

    // Turn ON -> 100%-expired park appears; selecting it shows expired row with locked +/- and locked quote/PDF/ask-sales buttons
    toggle.checked = true;
    toggle.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
    const expParkCard = h.querySelector('[data-tt-tkv2-park="tk-old-promo"] .tt-tkv2-park-trigger');
    assert.ok(expParkCard, `${role}: 100%-expired park visible when toggle ON`);
    expParkCard.click();

    const expRow = h.querySelector('[data-tt-tkv25-row-expired="1"]');
    assert.ok(expRow);
    const [minusBtn, plusBtn] = [...expRow.querySelectorAll('.tt-tkv2-qty-btn')];
    assert.equal(minusBtn.disabled, true);
    assert.equal(plusBtn.disabled, true);
    plusBtn.click();
    assert.equal(h.querySelector('[data-ticket-sticky-bar="1"]'), null, 'Expired ticket must NEVER enter cart');

    // Park-level quote/PDF/Ask Sales buttons locked on 100%-expired park
    const copyBtn = h.querySelector('.tt-tkv25-act-copy');
    const pdfBtn = h.querySelector('.tt-tkv25-act-pdf');
    const askBtn = h.querySelector('.tt-tkv25-act-sales');
    assert.equal(copyBtn.disabled, true, 'Copy quote must be locked on expired park');
    assert.equal(pdfBtn.disabled, true, 'Export PDF must be locked on expired park');
    assert.equal(askBtn.disabled, true, 'Ask Sales must be locked on expired park');
    copyBtn.click();
    askBtn.click();
    assert.equal(copied.length, 0);
    assert.equal(asked.length, 0);
    h.remove();
  }
});

test('v6.11.10 T28-M02 [3/5]: API catalog-edge.js — CTV/Sales/Public bị lọc sạch vé hết hạn kể cả ?includeExpired=1; Founder/Manager/Product có includeExpired=1 mới nhận vé hết hạn với {expired:true, sellable:false}', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    CTV_VAULT_KEY: 'vault-v61110',
    SESSION_HMAC_SECRET: 'test-edge-secret-v61110-32bytes-min!',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const catalogEdge = await importEsm('functions', 'api', 'catalog-edge.js');
  catalogEdge.clearCatalogEdgeCacheForTest();

  // Direct pure helper check
  assert.equal(catalogEdge.canViewExpiredTicketsInternal({ ok: true, group: 'super_admin' }), true);
  assert.equal(catalogEdge.canViewExpiredTicketsInternal({ ok: true, group: 'manager' }), true);
  assert.equal(catalogEdge.canViewExpiredTicketsInternal({ ok: true, group: 'product_staff' }), true);
  assert.equal(catalogEdge.canViewExpiredTicketsInternal({ ok: true, group: 'sales' }), false);
  assert.equal(catalogEdge.canViewExpiredTicketsInternal({ ok: true, group: 'ctv' }), false);
  assert.equal(catalogEdge.canViewExpiredTicketsInternal({ ok: false, group: 'super_admin' }), false);

  const mockFetcher = async (url) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-tok', expires_in: 3600 }), { status: 200 });
    }
    if (s.includes('portal_public/tickets_index')) {
      return new Response(JSON.stringify(makeFsDoc('tickets_index', { json: JSON.stringify(SAMPLE_TICKETS) })), { status: 200 });
    }
    if (s.includes('portal_public/') || s.includes('portal_private/')) {
      return new Response(JSON.stringify(makeFsDoc('doc', { json: '[]' })), { status: 200 });
    }
    if (s.includes('portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  // 1) Founder WITH includeExpired=1 -> gets BOTH parks, expired rows & expired park tagged { expired: true, sellable: false }
  const founderCookie = await makeSignedEdgeCookie(env, { uid: 'u-founder', group: 'super_admin' });
  const rFounderExp = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle&includeExpired=1', {
      headers: { Cookie: founderCookie }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(rFounderExp.status, 200);
  const jFounderExp = await rFounderExp.json();
  assert.equal(jFounderExp.tickets.length, 2, 'Founder + includeExpired=1 receives both active and expired parks');
  const fFan = jFounderExp.tickets.find((x) => x.id === 'tk-fansipan');
  assert.equal(fFan.prices.length, 2);
  const fFanExpRow = fFan.prices.find((p) => p.validTo === '2026-03-31');
  assert.equal(fFanExpRow.expired, true);
  assert.equal(fFanExpRow.sellable, false);
  const fOldPark = jFounderExp.tickets.find((x) => x.id === 'tk-old-promo');
  assert.equal(fOldPark.expired, true);
  assert.equal(fOldPark.sellable, false);

  // 2) Founder WITHOUT includeExpired=1 -> defaults to active tickets only
  const rFounderDef = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle', {
      headers: { Cookie: founderCookie }
    }),
    env,
    fetcher: mockFetcher
  });
  const jFounderDef = await rFounderDef.json();
  assert.deepEqual(jFounderDef.tickets.map((x) => x.id), ['tk-fansipan']);
  assert.equal(jFounderDef.tickets[0].prices.length, 1);

  // 3) Founder impersonating Sales via X-TT-Pilot-Persona: sales + includeExpired=1 -> STRIPPED!
  const rFounderAsSales = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle&includeExpired=1', {
      headers: { Cookie: founderCookie, 'X-TT-Pilot-Persona': 'sales' }
    }),
    env,
    fetcher: mockFetcher
  });
  const jFounderAsSales = await rFounderAsSales.json();
  assert.deepEqual(jFounderAsSales.tickets.map((x) => x.id), ['tk-fansipan']);
  assert.equal(jFounderAsSales.tickets[0].prices.length, 1);

  // 4) Public (no auth), CTV, Sales, Accountant, Operator WITH ?includeExpired=1 -> ALL stripped cleanly (even after Founder warmed exp1 cache!)
  const blockedCallers = [
    { label: 'public', headers: {} },
    { label: 'ctv', headers: { Cookie: await makeSignedEdgeCookie(env, { uid: 'u-ctv', group: 'ctv' }) } },
    { label: 'sales', headers: { Cookie: await makeSignedEdgeCookie(env, { uid: 'u-sales', group: 'sales' }) } },
    { label: 'accountant', headers: { Cookie: await makeSignedEdgeCookie(env, { uid: 'u-acc', group: 'accountant' }) } },
    { label: 'operator', headers: { Cookie: await makeSignedEdgeCookie(env, { uid: 'u-op', group: 'operator' }) } }
  ];
  for (const caller of blockedCallers) {
    for (const qType of ['public_bundle', 'tickets']) {
      const resp = await catalogEdge.onRequestGet({
        request: new Request(`https://ctv.timestravel.vn/api/catalog-edge?type=${qType}&includeExpired=1`, {
          headers: caller.headers
        }),
        env,
        fetcher: mockFetcher
      });
      assert.equal(resp.status, 200);
      const body = await resp.json();
      assert.deepEqual(body.tickets.map((x) => x.id), ['tk-fansipan'], `${caller.label} (${qType}): 100%-expired park must be stripped`);
      assert.equal(body.tickets[0].prices.length, 1, `${caller.label} (${qType}): expired row must be stripped`);
      assert.equal(body.tickets[0].cardFromPrice, 800000, `${caller.label} (${qType}): stale expired cardFromPrice must not leak`);
    }
  }

  // 5) Product & Manager WITH ?includeExpired=1 on type=tickets -> allowed with expired:true, sellable:false
  for (const role of ['manager', 'product_staff']) {
    const cookie = await makeSignedEdgeCookie(env, { uid: `u-${role}`, group: role });
    const resp = await catalogEdge.onRequestGet({
      request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=tickets&includeExpired=1', {
        headers: { Cookie: cookie }
      }),
      env,
      fetcher: mockFetcher
    });
    assert.equal(resp.status, 200);
    const body = await resp.json();
    assert.equal(body.includeExpired, true);
    assert.equal(body.tickets.length, 2);
    assert.equal(body.tickets[1].expired, true);
    assert.equal(body.tickets[1].sellable, false);
  }
});

test('v6.11.10 T28-M02 [4/5]: Landtour — 1 hàng Search ("Tìm tour...") + Điểm đến ("Tất cả (N)"), 2 dòng Cộng lãi/khách 6 mức (0 lặp /khách), nút "Hỏi Sales / Đặt tour", và MỞ SẴN 100% bảng giá + Lịch trình + chính sách', async (t) => {
  const dom = mountDom({ width: 390, height: 844 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { renderLandtourGridV2 } = await importEsm('src', 'views', 'LandtourGridView.js');
  const { clearLandtourBookingDraftsForTest } = await importEsm('src', 'views', 'LandtourDocViewer.js');
  clearLandtourBookingDraftsForTest();
  t.after(clearLandtourBookingDraftsForTest);

  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {
    isMobileViewport: () => true,
    landtourGridView: { renderLandtourGridV2 },
    todayIso: '2026-05-01'
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: SAMPLE_LANDTOURS,
      tickets: [],
      incentives: {}
    }
  });
  hub.setTab('landtours');

  // 1) Search ("Tìm tour...") + Điểm đến ("Tất cả (2)") on 1 single row, height 44-48px
  const ltBar = host.querySelector('[data-tt-lt-searchbar="1"]');
  assert.ok(ltBar, 'Landtour tab must mark searchbar with data-tt-lt-searchbar="1"');
  assert.equal(ltBar.style.display, 'flex');
  assert.equal(ltBar.style.flexWrap, 'nowrap');
  const searchIn = ltBar.querySelector('.tt-bm-search');
  const provSel = ltBar.querySelector('.tt-bm-prov');
  assert.equal(searchIn.placeholder, 'Tìm tour...');
  assert.equal(searchIn.style.height, '46px');
  assert.equal(provSel.style.height, '46px');
  assert.equal(provSel.getAttribute('aria-label'), 'Điểm đến');
  assert.equal(provSel.options[0].textContent.trim(), 'Tất cả (2)');

  // Grid CTA button labels: active tour = "Hỏi Sales / Đặt tour", expired tour = "Hỏi Sales kiểm tra giá mới"
  const gridBookBtns = [...host.querySelectorAll('[data-tt-landtour-book]')];
  assert.equal(gridBookBtns.length, 2);
  assert.equal(gridBookBtns[0].textContent.trim(), 'Hỏi Sales / Đặt tour');
  assert.equal(gridBookBtns[1].textContent.trim(), 'Hỏi Sales kiểm tra giá mới');

  // Open Bà Nà detail
  host.querySelector('[data-tt-entity-id="lt-bana-full"]').click();

  // 2) Detail CTA button = "Hỏi Sales / Đặt tour" (both top quick-action CTA & doc viewer booking bar CTA)
  const detailCta = host.querySelector('.tt-quick-actions [data-tt-booking-entry="landtour"]');
  assert.equal(detailCta.textContent.trim(), 'Hỏi Sales / Đặt tour');
  const docBookCta = host.querySelector('[data-tt-lt-book-cta="1"]');
  assert.ok(docBookCta);
  assert.equal(docBookCta.textContent.trim(), 'Hỏi Sales / Đặt tour');

  // 3) 2-row Cộng lãi/khách: Row 1 = "Cộng lãi/khách" + stepper - | 0đ | +; Row 2 = 6 chips 0đ..+500k; NO repeated "/khách"
  const ltMkBar = host.querySelector('[data-tt-lt-markup-bar="1"]');
  assert.ok(ltMkBar);
  const ltRow1 = ltMkBar.querySelector('[data-tt-lt-markup-row="1"]');
  const ltRow2 = ltMkBar.querySelector('[data-tt-lt-markup-row="2"]');
  assert.ok(ltRow1 && ltRow2);
  assert.equal(ltRow1.querySelector('[data-tt-lt-markup-label="1"]').textContent.trim(), 'Cộng lãi/khách');
  assert.equal((ltMkBar.textContent.match(/\/khách/gi) || []).length, 1, 'Must NOT repeat "/khách" in title or unit');
  assert.ok(ltRow1.querySelector('[data-tt-lt-markup-dec="1"]'));
  assert.ok(ltRow1.querySelector('[data-tt-lt-markup-inc="1"]'));
  const ltChips = [...ltRow2.querySelectorAll('[data-cmi-chip]')];
  assert.deepEqual(
    ltChips.map((b) => b.textContent.trim()),
    ['0đ', '+50k', '+100k', '+200k', '+300k', '+500k']
  );

  // Clicking +100k then +200k replaces directly (1.320k + 200k = 1.520.000, NOT 1.620.000!)
  ltChips[2].click(); // +100k -> re-renders detail
  const ltChips2 = [...host.querySelectorAll('[data-tt-lt-markup-row="2"] [data-cmi-chip]')];
  ltChips2[3].click(); // +200k -> replaces 100k with 200k
  const firstRetailCell = host.querySelector('.tt-lt-price-table tbody tr td.tt-lt-retail-cell');
  assert.equal(firstRetailCell.getAttribute('data-tt-lt-retail-price'), '1520000');
  assert.match(firstRetailCell.textContent.trim(), /^1\.520\.000/);

  // 4) Below price table 100% OPEN by default:
  //    - ALL 5 guest/age rows visible in price table (no "Xem tất cả các loại khách và điều kiện")
  const priceRows = [...host.querySelectorAll('.tt-lt-price-table tbody tr')];
  assert.equal(priceRows.length, 5, 'All 5 guest/age rows must be rendered open by default');
  assert.equal(host.textContent.includes('Xem tất cả các loại khách và điều kiện'), false);
  assert.equal(host.querySelectorAll('details:not([open])').length, 0, 'ZERO closed <details> accordions allowed');

  //    - Lịch trình tour + itinerary image open by default
  const itinSection = host.querySelector('[data-tt-lt-itinerary-open="1"]');
  assert.ok(itinSection, 'Lịch trình tour section must be mounted open by default');
  assert.match(itinSection.textContent, /Lịch trình tour/);
  const itinImg = itinSection.querySelector('img.tt-lt-itinerary-img');
  assert.ok(itinImg && itinImg.getAttribute('src').includes('dn-ba-na-hills.webp'));

  //    - Giá bao gồm, Không bao gồm, Chính sách trẻ em, Phụ thu, Ghi chú ALL open by default
  const polWrap = host.querySelector('[data-tt-lt-policies-open="1"]');
  assert.ok(polWrap);
  for (const key of ['includes', 'excludes', 'childPolicy', 'surcharges', 'notes']) {
    const blk = polWrap.querySelector(`[data-tt-lt-policy-block="${key}"]`);
    const lst = polWrap.querySelector(`[data-tt-lt-policy-list="${key}"]`);
    assert.ok(blk && lst && !lst.hidden, `Policy block "${key}" must be open & visible by default`);
  }
  assert.match(polWrap.textContent, /Xe du lịch đời mới/);
  assert.match(polWrap.textContent, /Thuế VAT 8%/);
  assert.match(polWrap.textContent, /Trẻ em dưới 1m miễn phí/);
  assert.match(polWrap.textContent, /Phụ thu đón ngoài trung tâm/);
  assert.match(polWrap.textContent, /linh hoạt theo thời tiết/);

  // 5) Expired Landtour detail keeps "Hỏi Sales kiểm tra giá mới"
  hub.setTab('landtours');
  host.querySelector('[data-tt-entity-id="lt-hue-expired"]').click();
  assert.equal(host.querySelector('.tt-quick-actions [data-tt-booking-entry="landtour"]').textContent.trim(), 'Hỏi Sales kiểm tra giá mới');
});

test('v6.11.10 T28-M02 [5/5]: Static Hygiene — 0 hardcoded ticket contact name/phone in TicketsViewV25.js, 0 Unicode Emoji, 0 External CDN', () => {
  const tkSrc = readText('src', 'views', 'TicketsViewV25.js');
  assert.equal(/Phùng\s+Đức\s+Toàn/i.test(tkSrc), false, 'TicketsViewV25.js MUST NOT hardcode contact name');
  assert.equal(/0348[.\s-]?191[.\s-]?188/.test(tkSrc), false, 'TicketsViewV25.js MUST NOT hardcode contact phone');

  const emojiRx = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
  for (const rel of [
    ['src', 'views', 'TicketsViewV25.js'],
    ['src', 'views', 'LandtourGridView.js'],
    ['src', 'views', 'LandtourDocViewer.js'],
    ['assets', 't27-compact.css'],
    ['functions', 'api', 'catalog-edge.js']
  ]) {
    const src = readText(...rel);
    assert.equal(emojiRx.test(src), false, `Zero Unicode Emoji required in ${rel.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Zero External CDN required in ${rel.join('/')}`);
  }
});

test('v6.11.10 T28-M02 [6/6] Security & Wiring Regression: X-TT-Pilot-Persona NEVER escalates CTV/Sales & toggle ON lazy-fetches includeExpired=1', async () => {
  const edgeMod = await importEsm('functions', 'api', 'catalog-edge.js');
  const tkMod = await importEsm('src', 'views', 'TicketsViewV25.js');

  // 1) Anti-escalation guard: CTV/Sales spoofing pilotPersona='founder' or 'product' MUST return false on BOTH API & UI
  const ctvSpoof = { ok: true, group: 'ctv', role: 'ctv', uid: 'ctv_1', pilotPersona: 'founder' };
  const salesSpoof = { ok: true, group: 'sales', role: 'sales', uid: 'sales_1', pilotPersona: 'product' };
  assert.equal(edgeMod.canViewExpiredTicketsInternal(ctvSpoof), false, 'Edge RBAC MUST reject CTV spoofing founder persona');
  assert.equal(edgeMod.canViewExpiredTicketsInternal(salesSpoof), false, 'Edge RBAC MUST reject Sales spoofing product persona');
  assert.equal(tkMod.canViewExpiredTicketsInternal(ctvSpoof), false, 'UI RBAC MUST reject CTV spoofing founder persona');
  assert.equal(tkMod.canViewExpiredTicketsInternal(salesSpoof), false, 'UI RBAC MUST reject Sales spoofing product persona');

  // Filtering payload for spoofed actors MUST strip all expired tickets even with includeExpired=true
  const sampleParks = [
    {
      id: 'pk-active',
      title: 'Active Park',
      validTo: '2028-12-31',
      rows: [{ id: 'r1', label: 'NL', ctvPrice: 500000, validTo: '2028-12-31' }]
    },
    {
      id: 'pk-exp',
      title: 'Expired Park',
      validTo: '2025-01-01',
      expired: true,
      rows: [{ id: 'r2', label: 'NL Old', ctvPrice: 400000, validTo: '2025-01-01', expired: true }]
    }
  ];
  assert.equal(edgeMod.filterTicketsPayloadForActor(sampleParks, ctvSpoof, { includeExpired: true, todayIso: '2026-12-27' }).length, 1);
  assert.equal(edgeMod.filterTicketsPayloadForActor(sampleParks, salesSpoof, { includeExpired: true, todayIso: '2026-12-27' }).length, 1);

  // Downward narrowing for real Founder impersonating Sales MUST still return false
  const founderAsSales = { ok: true, isSuperAdmin: true, group: 'super_admin', pilotPersona: 'sales' };
  assert.equal(edgeMod.canViewExpiredTicketsInternal(founderAsSales), false, 'Founder impersonating Sales narrows down to false');
  assert.equal(tkMod.canViewExpiredTicketsInternal(founderAsSales), false, 'UI Founder impersonating Sales narrows down to false');

  // 2) Lazy-fetch wiring: Founder starts with active-only bundle (0 expired parks), toggles ON -> calls /api/catalog-edge?type=tickets&includeExpired=1&fresh=1 and renders expired park locked!
  const fetchCalls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetchCalls.push(String(url));
    return {
      ok: true,
      json: async () => ({
        ok: true,
        tickets: SAMPLE_TICKETS
      })
    };
  };
  try {
    const win = new Window({ url: 'https://ctv.timestravel.vn/' });
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = win.document;
    globalThis.window = win;
    try {
      const host = win.document.createElement('div');
      win.document.body.appendChild(host);
      const hubMod = await importEsm('src', 'views', 'BenchmarkHub.js');
      const hub = hubMod.createBenchmarkHub(host, {
        getUser: () => ({ role: 'founder', isSuperAdmin: true, email: 'founder@timestravel.vn' }),
        todayIso: '2026-05-01'
      });
      hub.setData({
        hotels: [],
        siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [SAMPLE_TICKETS[0]], incentives: {} }
      });
      hub.setTab('tickets');
      assert.equal(host.textContent.includes('Sun World Promo Hết Hạn'), false, 'Initially 0 expired parks before toggle ON');

      const toggle = host.querySelector('[data-tt-tkv25-expired-toggle="1"]');
      assert.ok(toggle, 'Founder sees Hiện vé hết hạn toggle');
      toggle.checked = true;
      await toggle.onchange();
      assert.equal(fetchCalls.length, 1, 'Toggling ON MUST lazy-fetch /api/catalog-edge?type=tickets&includeExpired=1');
      assert.match(fetchCalls[0], /\/api\/catalog-edge\?type=tickets&includeExpired=1/);
      assert.equal(host.textContent.includes('Sun World Promo Hết Hạn'), true, 'Expired Park appears after lazy-fetch');

      // Toggle OFF hides expired park again
      toggle.checked = false;
      await toggle.onchange();
      assert.equal(host.textContent.includes('Sun World Promo Hết Hạn'), false, 'Expired Park hides again when toggled OFF');
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      win.close();
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
});
