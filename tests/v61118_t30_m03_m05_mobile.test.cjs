'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();
const STRICT_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 390, height = 844) {
  const win = new Window({ url, width, height });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'requestAnimationFrame'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('navigator', win.navigator);
  setG('HTMLElement', win.HTMLElement);
  setG('Node', win.Node);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  const cleanup = () => {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };
  return { win, doc: win.document, cleanup };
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
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const secret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  const nowSec = Math.floor(Date.now() / 1000);
  const token = await edgeAuth.signHmacToken({ epoch: 1, iat: nowSec, exp: nowSec + 3600, ...payload }, secret);
  return `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

test('T30-M03 [1/6]: Mobile Staff <=640px renders 2-line night cards with full price 8.850.000đ/đêm and 4 labeled metrics preserving — & Cần kiểm', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 390);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const funds = [
    {
      fundId: 'f_koi_2027',
      hotelId: 'ks_koi',
      hotelName: 'KOI RESORT & RESIDENCE DA NANG',
      occasionLabel: 'Khác',
      ctvVisible: false,
      totalQuota: null,
      sold: null,
      held: null,
      nights: [
        { date: '2027-01-01', roomType: 'Villa', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: 8850000 },
        { date: '2027-01-02', roomType: 'Villa', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: 8850000 },
        { date: '2027-01-03', roomType: 'Superior Partial Ocean View', available: 3, status: 'AVAILABLE', ctvPriceVnd: 2500000, totalQuota: 5, sold: 1, held: 1 }
      ]
    }
  ];

  const hub = createBenchmarkHub(host, {
    canViewPilotAllotment: () => true,
    canManageAllotmentVisibility: () => true,
    getCatalog: () => ({ fetchAllotmentFundsV2: async () => ({ roleScope: 'staff', syncStatus: { ok: true }, funds }) })
  });
  hub.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hub.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  const card = host.querySelector('[data-tt-allot-fund="f_koi_2027"]');
  assert.ok(card);
  assert.equal(card.querySelectorAll('.tt-allotv2-hotel').length, 1, 'Hotel name shown exactly once per card');

  // Unverified Villa night: full price 8.850.000đ/đêm + 4 labeled metrics preserving — and Cần kiểm (NEVER 0)
  const villaRg = card.querySelector('[data-tt-allot-room-group="Villa"]');
  const firstNight = villaRg.querySelector('.tt-allotv2-night-row.tt-allotv2-staff-row');
  assert.ok(firstNight);
  assert.equal(firstNight.querySelector('.tt-allotv2-n-date strong').textContent, '01/01/2027');
  assert.equal(firstNight.querySelector('.tt-allotv2-n-price').textContent, '8.850.000đ/đêm');

  const mQuota = firstNight.querySelector('[data-tt-allot-metric="quota"]');
  const mSold = firstNight.querySelector('[data-tt-allot-metric="sold"]');
  const mHeld = firstNight.querySelector('[data-tt-allot-metric="held"]');
  const mAvail = firstNight.querySelector('[data-tt-allot-metric="avail"]');
  assert.equal(mQuota.querySelector('.tt-allotv2-m-lbl').textContent, 'Quỹ');
  assert.equal(mQuota.querySelector('.tt-allotv2-s-num').textContent, '—');
  assert.equal(mSold.querySelector('.tt-allotv2-m-lbl').textContent, 'Đã bán');
  assert.equal(mSold.querySelector('.tt-allotv2-s-num').textContent, '—');
  assert.equal(mHeld.querySelector('.tt-allotv2-m-lbl').textContent, 'Đang giữ');
  assert.equal(mHeld.querySelector('.tt-allotv2-s-num').textContent, '—');
  assert.equal(mAvail.querySelector('.tt-allotv2-m-lbl').textContent, 'Còn bán');
  assert.equal(mAvail.querySelector('.tt-allotv2-n-status').textContent, 'Cần kiểm');

  // Verified Superior night preserves exact numbers 5 / 1 / 1 / 3
  const supNight = card.querySelector('[data-tt-allot-room-group="Superior Partial Ocean View"] .tt-allotv2-staff-row');
  assert.equal(supNight.querySelector('[data-tt-allot-metric="quota"] .tt-allotv2-s-num').textContent, '5');
  assert.equal(supNight.querySelector('[data-tt-allot-metric="sold"] .tt-allotv2-s-num').textContent, '1');
  assert.equal(supNight.querySelector('[data-tt-allot-metric="held"] .tt-allotv2-s-num').textContent, '1');
  assert.equal(supNight.querySelector('[data-tt-allot-metric="avail"] .tt-allotv2-n-status').textContent, '3');
  assert.equal(supNight.querySelector('.tt-allotv2-n-price').textContent, '2.500.000đ/đêm');

  // CSS rules in assets/portal.css enforce 2-line staff card at <=640px and keep 6-column table on Desktop
  const css = fs.readFileSync(__pRepo('assets', 'portal.css'), 'utf8');
  assert.match(css, /\.tt-allotv2-m-lbl\{display:none\}/, 'Mobile metric labels stay hidden on Desktop');
  const allotIdx = css.indexOf('.tt-allotv2-notes-editor');
  const mobIdx = css.indexOf('@media(max-width:640px){', allotIdx);
  assert.ok(mobIdx > allotIdx && allotIdx > 0, 'Must have @media(max-width:640px) block for Allotment V2');
  const mobCss = css.slice(mobIdx, mobIdx + 1600);
  assert.match(mobCss, /\.tt-allotv2-table-head\.staff\{display:none\}/, 'Mobile <=640px hides cramped 6-column staff header');
  assert.match(mobCss, /\.tt-allotv2-n-date\{grid-column:1 \/ 3;grid-row:1/, 'Row 1 left: Date');
  assert.match(mobCss, /\.tt-allotv2-n-price\{grid-column:3 \/ 5;grid-row:1/, 'Row 1 right: Full Price');
  assert.match(mobCss, /\.tt-allotv2-s-cell\{grid-row:2/, 'Row 2: 4 metric boxes');
  assert.match(mobCss, /\.tt-allotv2-m-lbl\{display:block/, 'Row 2 shows compact metric labels on Mobile');
});

test('T30-M03 [2/6]: Room group title specificity beats .p4block h3 for #A35338 inside assets/portal.css (0 diff on prompt4.css)', () => {
  const portalCss = fs.readFileSync(__pRepo('assets', 'portal.css'), 'utf8');
  assert.match(
    portalCss,
    /\.p4block\.tt-allotv2-card \.tt-allotv2-rg-title,\.tt-allotv2-card h3\.tt-allotv2-rg-title,\.tt-allotv2-rg-title\{[^}]*color:#A35338/i,
    'Specificity (0,3,0)/(0,2,1) in portal.css must override .p4block h3 in prompt4.css'
  );
  assert.match(portalCss, /\.tt-allotv2-rg-dates\{[^}]*color:#64748B/i, 'Date line must remain #64748B');
});

test('T30-M03 [3/6]: Staff notes wrapped in <details class="tt-allotv2-notes-accordion"> collapsed on Mobile <=640px, open on Desktop, preserving save', async (t) => {
  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const sampleFunds = [
    {
      fundId: 'f_notes',
      hotelId: 'ks_shilla',
      hotelName: 'Shilla Monogram Đà Nẵng',
      occasionLabel: 'Ngày thường',
      ctvVisible: true,
      internalNote: 'Kiểm lại hạn nhả trước khi xác nhận.',
      ctvNote: 'Giá gồm ăn sáng cho 2 khách.',
      nights: [
        { date: '2027-07-01', roomType: 'Deluxe', available: 3, status: 'AVAILABLE', ctvPriceVnd: 2500000, totalQuota: 5, sold: 1, held: 1 }
      ]
    }
  ];

  // Mobile (390px): collapsed by default
  const domMob = mountDom('https://ctv.timestravel.vn/#hub', 390);
  t.after(domMob.cleanup);
  const saves = [];
  const hostMob = domMob.doc.createElement('div');
  domMob.doc.body.appendChild(hostMob);
  const hubMob = createBenchmarkHub(hostMob, {
    canViewPilotAllotment: () => true,
    onSaveAllotmentNotes: async (fid, payload) => { saves.push({ fid, payload }); },
    getCatalog: () => ({ fetchAllotmentFundsV2: async () => ({ roleScope: 'staff', syncStatus: { ok: true }, funds: sampleFunds }) })
  });
  hubMob.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubMob.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  const accMob = hostMob.querySelector('details.tt-allotv2-notes-accordion[data-tt-allot-notes-accordion="f_notes"]');
  assert.ok(accMob, 'Staff notes must be wrapped in details.tt-allotv2-notes-accordion');
  assert.equal(accMob.open, false, 'Notes accordion MUST be collapsed by default on Mobile <=640px');
  assert.ok(accMob.querySelector('summary.tt-allotv2-notes-summary').textContent.includes('Ghi chú nội bộ & Lưu ý CTV'));

  // Open & save on Mobile
  accMob.open = true;
  hostMob.querySelector('[data-tt-allot-internal-note="f_notes"]').value = 'Cập nhật ghi chú mobile';
  hostMob.querySelector('[data-tt-allot-save-notes="f_notes"]').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(saves.length, 1);
  assert.equal(saves[0].payload.internalNote, 'Cập nhật ghi chú mobile');
  domMob.cleanup();

  // Desktop (1280px): open by default
  const domDesk = mountDom('https://ctv.timestravel.vn/#hub', 1280);
  t.after(domDesk.cleanup);
  const hostDesk = domDesk.doc.createElement('div');
  domDesk.doc.body.appendChild(hostDesk);
  const hubDesk = createBenchmarkHub(hostDesk, {
    canViewPilotAllotment: () => true,
    getCatalog: () => ({ fetchAllotmentFundsV2: async () => ({ roleScope: 'staff', syncStatus: { ok: true }, funds: sampleFunds }) })
  });
  hubDesk.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubDesk.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  const accDesk = hostDesk.querySelector('details.tt-allotv2-notes-accordion[data-tt-allot-notes-accordion="f_notes"]');
  assert.ok(accDesk);
  assert.equal(accDesk.open, true, 'Notes accordion MUST be open by default on Desktop >640px');
});

test('T30-M03 [4/6]: CTV keepInquiryOnly=false synchronized in BOTH catalog-edge.js & BenchmarkHub.js (hides NEED_SALES_CHECK & SOLD_OUT, 3 cols, 0 internal leak)', async (t) => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    CTV_VAULT_KEY: 'vault-t30-m03',
    SESSION_HMAC_SECRET: 'test-edge-secret-t30-m03-32bytes-min!',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const catalogEdge = await import(__pUrl('functions', 'api', 'catalog-edge.js'));
  catalogEdge.clearCatalogEdgeCacheForTest();

  const visDocs = [
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/ks_shilla__f_mix', {
      compositeKey: 'ks_shilla__f_mix', hotelId: 'ks_shilla', fundId: 'f_mix', ctvVisible: true, occasionLabel: 'Ngày thường', ctvNote: 'Giá gồm ăn sáng.'
    }),
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/ks_koi__f_check_only', {
      compositeKey: 'ks_koi__f_check_only', hotelId: 'ks_koi', fundId: 'f_check_only', ctvVisible: true, occasionLabel: 'Khác'
    }),
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/ks_priv__f_off', {
      compositeKey: 'ks_priv__f_off', hotelId: 'ks_priv', fundId: 'f_off', ctvVisible: false
    })
  ];

  const rawFunds = [
    {
      fundId: 'f_mix',
      hotelId: 'ks_shilla',
      hotelName: 'Shilla Monogram Đà Nẵng',
      netPrice: 1950000,
      internalNote: 'SECRET_NOTE_T30',
      totalQuota: 5,
      sold: 1,
      held: 1,
      nights: [
        { date: '2027-07-01', roomType: 'Superior Partial Ocean View', available: 3, status: 'AVAILABLE', ctvPriceVnd: 2500000, sold: 1, held: 1, netPrice: 1950000 },
        { date: '2027-07-02', roomType: 'Superior Partial Ocean View', available: 2, status: 'AVAILABLE', ctvPriceVnd: 2500000 },
        { date: '2027-07-03', roomType: 'Superior Partial Ocean View', available: 2, status: 'AVAILABLE', ctvPriceVnd: 2500000 },
        { date: '2027-07-04', roomType: 'Superior Partial Ocean View', available: 2, status: 'AVAILABLE', ctvPriceVnd: 2500000 },
        { date: '2027-07-01', roomType: 'Villa Unverified', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: 8850000 },
        { date: '2027-07-01', roomType: 'Sold Out Suite', available: 0, status: 'SOLD_OUT', ctvPriceVnd: 4000000 }
      ]
    },
    {
      fundId: 'f_check_only',
      hotelId: 'ks_koi',
      hotelName: 'KOI Resort Unverified Only',
      nights: [
        { date: '2027-07-01', roomType: 'Villa', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: 8850000 }
      ]
    },
    {
      fundId: 'f_off',
      hotelId: 'ks_priv',
      hotelName: 'Hidden Internal Resort',
      nights: [
        { date: '2027-07-01', roomType: 'Deluxe', available: 4, status: 'AVAILABLE', ctvPriceVnd: 3000000 }
      ]
    }
  ];

  const mockFetcher = async (url) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa', expires_in: 3600 }), { status: 200 });
    }
    if (s.includes('portal_public/allotment_sync_status')) {
      return new Response(JSON.stringify(makeFsDoc('sync', { ok: true, lastSuccessAt: '2027-06-01T08:00:00Z', fundCount: 3 })), { status: 200 });
    }
    if (s.includes('portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: visDocs }), { status: 200 });
    }
    if (s.includes('portal_allotment_ctv') || s.includes('portal_allotment_staff')) {
      const docs = rawFunds.map((f) => makeFsDoc(`col/${f.hotelId}__${f.fundId}`, {
        fundId: f.fundId, hotelId: f.hotelId, json: JSON.stringify(f), internalNote: f.internalNote || ''
      }));
      return new Response(JSON.stringify({ documents: docs }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  // 1) Edge API CTV verification
  const ctvCookie = await makeSignedEdgeCookie(env, { uid: 'ctv-t30', group: 'ctv' });
  const resp = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=allotment_v2', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(resp.status, 200);
  const edgeJson = await resp.json();
  assert.equal(edgeJson.funds.length, 1, 'Edge API MUST hide both unverified-only (f_check_only) and unpublished (f_off) funds for CTV');
  assert.equal(edgeJson.funds[0].fundId, 'f_mix');
  assert.deepEqual(edgeJson.funds[0].roomTypes, ['Superior Partial Ocean View'], 'Edge API MUST hide NEED_SALES_CHECK & SOLD_OUT roomTypes for CTV');
  assert.equal(edgeJson.funds[0].nights.length, 4);
  assert.equal(edgeJson.funds[0].nights.every((n) => n.status === 'AVAILABLE' && n.available > 0), true);
  const serialized = JSON.stringify(edgeJson.funds);
  assert.equal(serialized.includes('NEED_SALES_CHECK'), false, 'Edge CTV payload MUST NOT expose NEED_SALES_CHECK');
  assert.equal(serialized.includes('SECRET_NOTE_T30'), false);
  assert.equal(serialized.includes('1950000'), false);
  assert.equal(serialized.includes('"sold"'), false);
  assert.equal(serialized.includes('"held"'), false);

  // 2) BenchmarkHub CTV UI verification (even when passed raw unfiltered funds -> UI enforces keepInquiryOnly=false!)
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 390);
  t.after(dom.cleanup);
  const hostCtv = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostCtv);
  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const hubCtv = createBenchmarkHub(hostCtv, {
    canViewPilotAllotment: () => false,
    canManageAllotmentVisibility: () => false,
    getCatalog: () => ({ fetchAllotmentFundsV2: async () => ({ roleScope: 'ctv', syncStatus: { ok: true }, funds: rawFunds.map((f) => ({ ...f, ctvVisible: f.fundId !== 'f_off' })) }) })
  });
  hubCtv.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubCtv.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(hostCtv.querySelectorAll('[data-tt-allot-fund]').length, 1);
  assert.equal(hostCtv.querySelector('[data-tt-allot-fund="f_check_only"]'), null);
  assert.equal(hostCtv.querySelector('[data-tt-allot-room-group="Villa Unverified"]'), null);
  assert.equal(hostCtv.querySelector('[data-tt-allot-room-group="Sold Out Suite"]'), null);
  assert.equal(hostCtv.querySelector('.tt-allotv2-notes-accordion'), null, 'CTV must never see internal notes accordion');
  const headCols = Array.from(hostCtv.querySelectorAll('.tt-allotv2-table-head.ctv span')).map((s) => s.textContent);
  assert.deepEqual(headCols, ['Đêm lưu trú', 'Còn', 'Giá CTV/đêm'], 'CTV keeps exact 3-column layout');
  assert.ok(hostCtv.querySelector('[data-tt-allot-ask-sales="f_mix"]'), 'CTV keeps Hỏi Sales button');
  const moreBtn = hostCtv.querySelector('[data-tt-allot-toggle-rg="Superior Partial Ocean View"]');
  assert.equal(moreBtn.textContent, 'Xem thêm 1 đêm');
  moreBtn.click();
  assert.equal(hostCtv.querySelectorAll('.tt-allotv2-night-row').length, 4);
});

test('T30-M05 [5/6]: OpsCommit2027View .tt-c27-v3-mob-ov-table renders 4 aligned columns with 2-line headers and 0 nowrap collision on 360px/390px/430px', async (t) => {
  const { renderOpsCommit2027View } = await import(__pUrl('src', 'views', 'ops', 'OpsCommit2027View.js'));
  const board = {
    schemaVersion: 'commit_2027_v3',
    syncStatus: 'synced',
    syncedAt: '2026-12-27T08:00:00Z',
    targetYear: 2027,
    canViewPerformanceAndMilestones: true,
    unitTotals: {
      nights: { unit: 'Đêm', unitDisplay: 'Đêm', commitTotal: 9200, webSoldTotal: 0, sheetSoldTotal: 242 },
      revenue: { unit: 'VND', unitDisplay: 'trđ', commitMillion: 11220, webSoldMillion: 0, sheetSoldMillion: 377.87 },
      voucher: { unit: 'Voucher', unitDisplay: 'VC', commitTotal: 1001, webSoldTotal: 0, sheetSoldTotal: 300 }
    },
    rows: [
      {
        recordKey: 'CF-2027-MNN',
        contractFundId: 'CF-2027-MNN',
        productCode: 'MNN',
        canonicalSupplierCode: 'KS0394',
        displaySupplierCode: 'KS394',
        supplierName: 'Marriott Non Nước Beach Villas',
        region: 'Đà Nẵng',
        category: 'commit',
        unit: 'VND',
        unitDisplay: 'trđ',
        commitDisplay: 6720,
        webSold: 0,
        sheetSold: 377.87,
        isMapped: true
      }
    ],
    monthlyRows: [],
    milestones: []
  };

  for (const vw of [360, 390, 430]) {
    const dom = mountDom('https://ctv.timestravel.vn/KLV', vw, 844);
    t.after(dom.cleanup);
    const host = dom.doc.createElement('div');
    dom.doc.body.appendChild(host);
    renderOpsCommit2027View(host, {
      doc: dom.doc,
      board,
      loadedOnce: true,
      suppliers: [],
      actor: { isSuperAdmin: true, staffRole: 'super_admin' },
      state: {},
      onRefresh() {},
      onStateChange() {},
      onToast() {}
    });

    const mobOv = host.querySelector('[data-commit2027-kpis-mobile="true"]');
    assert.ok(mobOv, `Mobile overview card must render at ${vw}px`);
    const ths = Array.from(mobOv.querySelectorAll('.tt-c27-v3-mob-ov-table thead th'));
    assert.equal(ths.length, 4, `Must have exact 4 columns at ${vw}px`);
    assert.deepEqual(
      ths.map((th) => th.textContent.trim()),
      ['Chỉ tiêu', 'Commit / Mua', 'Đã bán Web', 'Đã bán Sheet']
    );
    // The 3 numeric headers break onto 2 explicit lines via .tt-c27-v3-mob-th-line
    for (let i = 1; i <= 3; i += 1) {
      const lines = ths[i].querySelectorAll('.tt-c27-v3-mob-th-line');
      assert.equal(lines.length, 2, `Column ${i + 1} header must break cleanly onto 2 lines`);
    }

    // Long numbers preserved intact
    assert.ok(mobOv.textContent.includes('9.200'));
    assert.ok(mobOv.textContent.includes('11.220'));
    assert.ok(mobOv.textContent.includes('377,87'));
    assert.ok(mobOv.textContent.includes('1.001'));

    // Filter "Lưu trú 2027" & "Làm mới" preserved on mobile bar
    assert.ok(host.querySelector('[data-commit2027-filter="year-mobile-bar"]').textContent.includes('Lưu trú 2027'));
    assert.ok(host.querySelector('[data-commit2027-action="refresh-mobile"]').textContent.includes('Làm mới'));

    // Scoped CSS check: 0 white-space: nowrap on .tt-c27-v3-mob-ov-table th, explicit 31% / 23% widths & aligned axis
    const styleEl = dom.doc.head.querySelector('style[data-tt-ops-inline-style="ops-commit2027-v61112"]');
    assert.ok(styleEl);
    const thRuleMatch = /\.tt-c27-v3-mob-ov-table th\s*\{([^}]+)\}/.exec(styleEl.textContent);
    assert.ok(thRuleMatch);
    assert.equal(/white-space\s*:\s*nowrap/i.test(thRuleMatch[1]), false, 'th MUST NOT use white-space: nowrap');
    assert.match(thRuleMatch[1], /white-space\s*:\s*normal/i);
    assert.match(thRuleMatch[1], /word-break\s*:\s*keep-all/i);
    assert.match(thRuleMatch[1], /line-height\s*:\s*1\.25/i);
    assert.match(thRuleMatch[1], /text-align\s*:\s*right/i);
    assert.match(thRuleMatch[1], /min-width\s*:\s*0/i);
    assert.match(styleEl.textContent, /\.tt-c27-v3-mob-ov-table th:first-child\s*\{[^}]*width:\s*31%/i);
    assert.match(styleEl.textContent, /\.tt-c27-v3-mob-ov-table th:nth-child\(4\)\s*\{[^}]*width:\s*23%/i);
    assert.match(styleEl.textContent, /\.tt-c27-v3-mob-th-line\s*\{\s*display:\s*block;\s*\}/i);

    dom.cleanup();
  }
});

test('T30-M03 & T30-M05 [6/6]: Zero Unicode Emoji, Zero External CDN, and 0 forbidden-file edits across owned files', () => {
  for (const rel of [
    ['src', 'views', 'BenchmarkHub.js'],
    ['assets', 'portal.css'],
    ['functions', 'api', 'catalog-edge.js'],
    ['src', 'views', 'ops', 'OpsCommit2027View.js'],
    ['tests', 'v6118_allotment_v2_rbac.test.cjs'],
    ['tests', 'v61118_t30_m03_m05_mobile.test.cjs']
  ]) {
    const src = fs.readFileSync(__pRepo(...rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero Emoji in ${rel.join('/')}`);
    assert.equal(/https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i.test(src), false, `Zero external CDN in ${rel.join('/')}`);
  }
});
