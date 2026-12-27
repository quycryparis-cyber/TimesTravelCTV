'use strict';

/**
 * Times Travel CTV v6.11.10 — Comprehensive Test Suite for T28-M01 (Đợt 3 #1):
 *   1. Unified Empyrean White-Background A4 Unicode Template (Preview, /q/<token>, Vector Unicode PDF)
 *      - Case: The Empyrean Nha Trang 08–15/01/2027 (7 nights), Deluxe City 1.350.000đ × 7 = 9.450.000đ
 *      - Multi-rate stay splits into grouped night ranges cleanly
 *      - Separate "Lựa chọn nâng hạng" block below Total: Deluxe Ocean · Giường King 1.450.000đ × 7 = 10.150.000đ (+100.000đ/đêm), main Total remains 9.450.000đ; hidden when empty
 *      - Selectable Unicode PDF (window.print vector mode, rasterized: false), canonical https://ctv.timestravel.vn/q/<token> (0 github.io)
 *   2. [1.1] Conditional VAT line: hidden when vatIncluded !== true, displayed ONLY when vatIncluded === true
 *   3. Price completeness blocking (QUOTE_PRICE_INCOMPLETE): missing / null / NaN / <= 0đ blocked on /api/quote-share (400) AND UI PDF export
 *   4. Zero internal leakage: 0 NET, 0 CTV price, 0 profit/markup, 0 internal programs (COMMITMENT, QUỸ ÔM, CTKM)
 *   5. [1.2] CTV Custom Brand 100% UID isolation (CTV A vs CTV B in localStorage + Firestore portal_ctv_profiles + /q/<token>, 0 Times Travel / timestravel.vn, hide empty fields)
 *   6. [1.3] Company Brand Logo in Cài đặt hệ thống (ops-config RBAC Founder/Admin OK vs Sales/Product/Persona 403, format & <=250KB validation, OpsClient helpers, OpsGoLiveSettingsView UI, sync to Preview/PDF and /q/<token>)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const SAMPLE_LOGO_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=';
const SAMPLE_LOGO_SVG_B64 =
  'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="32"><rect width="120" height="32" fill="#133C31"/></svg>').toString('base64');
const SAMPLE_CTV_LOGO_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACCKAoEZzQ2AAAAAAElFTkSuQmCC';

const SHARED_RSA = (() => {
  const kid = 'kid-v61110-t28-m01';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'ctv', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;
  const setDoc = (p, d) => docs.set(p, structuredClone(d));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-27T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61110-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-27T10:00:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const [rawRelPath] = url.slice(prefix.length).split('?');
      const relPath = decodeURIComponent(rawRelPath);
      const segs = relPath.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        if (docs.has(relPath)) return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED ${method} ${url}` }), { status: 500 });
  }

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    PUBLIC_ORIGIN: 'https://ctv.timestravel.vn'
  };

  setDoc('ops_system_config/default', { activeDataEnv: 'pilot', allowLiveQuoteShare: true });
  setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder Linh' });
  setDoc('portal_admins/admin1@timestravel.vn', { active: true, staffRole: 'admin', isAdmin: true, name: 'Admin Minh' });
  setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales An' });
  setDoc('portal_admins/product1@timestravel.vn', { active: true, staffRole: 'product', name: 'Product Hoa' });
  setDoc('portal_users/uid-ctv-a', { uid: 'uid-ctv-a', email: 'ctv-a@example.com', approved: true, ctvApproved: true, approvalStatus: 'APPROVED' });
  setDoc('portal_users/uid-ctv-b', { uid: 'uid-ctv-b', email: 'ctv-b@example.com', approved: true, ctvApproved: true, approvalStatus: 'APPROVED' });

  return { docs, setDoc, getDoc, fetcher, env };
}

function makeDomEnv(url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
      win.close();
    }
  };
}

function makeEmpyreanVm(overrides = {}) {
  return {
    hotelName: 'The Empyrean Nha Trang',
    stars: 5,
    province: 'Nha Trang',
    address: '02 Nguyễn Thị Minh Khai, Lộc Thọ',
    roomName: 'Deluxe City',
    fromDate: '2027-01-08',
    toDate: '2027-01-15',
    nights: 7,
    rooms: 1,
    adults: 2,
    declaredChildren: 0,
    childAges: [],
    unit: 'phòng/đêm',
    unitNoun: 'phòng',
    rateStatus: 'EXACT',
    showRoomTotal: true,
    roomTotal: 9450000,
    baseRoomOnlyTotal: 9450000,
    roomPerNight: 1350000,
    childSurchargeStatus: 'NONE',
    showGrandTotal: true,
    grandTotal: 9450000,
    nightBreakdown: Array.from({ length: 7 }, (_, i) => ({
      from: `2027-01-${String(8 + i).padStart(2, '0')}`,
      to: `2027-01-${String(8 + i).padStart(2, '0')}`,
      nights: 1,
      sellingPerNight: 1350000,
      label: 'COMMITMENT 2027 - QUỸ ÔM NỘI BỘ'
    })),
    ...overrides
  };
}

test('v6.11.10 T28-M01 [TC01]: Empyrean 08-15/01/2027 (7 nights) — White #FFFFFF A4 Unicode template, #133C31 emerald title & total bar, separate Upgrade section (+100.000đ/đêm, main stays 9.450.000đ), hidden when empty & vector Unicode print', async () => {
  const pdfMod = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const env = makeDomEnv();
  try {
    pdfMod.setCompanyBrandLogoCache('');
    const vm = makeEmpyreanVm({
      upgradeOptions: [
        {
          roomName: 'Deluxe Ocean · Giường King',
          unitPricePerNight: 1450000,
          totalPrice: 10150000
        }
      ]
    });
    const docNode = pdfMod.buildStayQuotePdfDocument({
      vm,
      policies: {
        includes: ['Bữa sáng buffet hằng ngày cho 2 khách', 'COMMITMENT nội bộ cần lọc bỏ', 'CTKM nội bộ giá NET'],
        childrenAndSurcharges: [],
        conditions: []
      },
      createdAt: new Date('2026-12-27T09:00:00+07:00'),
      doc: env.doc
    });

    const cssText = docNode.querySelector('.tt-pdf-scoped-css')?.textContent || '';
    assert.match(cssText, /\.tt-pdf-hero\s*\{[^}]*background:\s*#FFFFFF/i, 'Hero block must use clean white #FFFFFF background');
    assert.match(cssText, /\.tt-pdf-hero-title\s*\{[^}]*color:\s*#133C31/i, 'Hotel title must use high-contrast #133C31 emerald');
    assert.match(cssText, /\.tt-pdf-total-box\s*\{[^}]*background:\s*#133C31/i, 'Total bar must use #133C31 emerald with white text');

    const text = docNode.textContent || '';
    assert.match(text, /TIMES TRAVEL/);
    assert.match(text, /BÁO GIÁ NGHỈ DƯỠNG/);
    assert.match(text, /Ngày báo giá 27\/12\/2026/);
    assert.match(text, /KHÁCH SẠN 5 SAO/);
    assert.match(text, /The Empyrean Nha Trang/);
    // 2-row stay info grid
    assert.match(text, /NHẬN PHÒNG08\/01\/2027/);
    assert.match(text, /TRẢ PHÒNG15\/01\/2027/);
    assert.match(text, /THỜI GIAN7 đêm/);
    assert.match(text, /HẠNG PHÒNGDeluxe City/);
    assert.match(text, /SỐ PHÒNG1 phòng/);
    assert.match(text, /SỐ KHÁCH2 người lớn/);
    // Cost table: 7 uniform nights collapsed to 1 clean row
    const costTrs = docNode.querySelectorAll('.tt-pdf-cost-table:not(.is-upgrade) tbody tr');
    assert.equal(costTrs.length, 1, '7 uniform nights must collapse to 1 grouped row');
    assert.match(costTrs[0].textContent, /Deluxe City/);
    assert.match(costTrs[0].textContent, /1 phòng × 7 đêm/);
    assert.match(costTrs[0].textContent, /1\.350\.000đ/);
    assert.match(costTrs[0].textContent, /9\.450\.000đ/);
    // Main total stays strictly 9.450.000đ (NEVER adds upgrade!)
    const grandVal = docNode.querySelector('[data-quote-grand-total-val="1"]');
    assert.equal(grandVal?.textContent.trim(), '9.450.000đ');
    // Separate Lựa chọn nâng hạng block
    const upgradeSec = docNode.querySelector('[data-quote-upgrade-section="1"]');
    assert.ok(upgradeSec, 'Upgrade section must render when upgradeOptions provided');
    assert.match(upgradeSec.textContent, /Lựa chọn nâng hạng/);
    assert.match(upgradeSec.textContent, /Thêm \+100\.000đ\/đêm/);
    assert.match(upgradeSec.textContent, /Deluxe Ocean · Giường King/);
    assert.match(upgradeSec.textContent, /1\.450\.000đ/);
    assert.match(upgradeSec.textContent, /10\.150\.000đ/);
    assert.match(upgradeSec.textContent, /TỔNG 7 ĐÊM/i);
    // Footer
    assert.match(text, /Times Travel trân trọng cảm ơn Quý khách\./);
    assert.match(text, /timestravel\.vn/);
    // Zero internal program / NET / profit leakage
    assert.doesNotMatch(text, /COMMITMENT|QUỸ ÔM|CTKM|giá NET|tiền lãi|markup/i);

    // Without upgrades -> Upgrade block MUST be completely hidden
    const noUpgradeNode = pdfMod.buildStayQuotePdfDocument({
      vm: makeEmpyreanVm(),
      policies: { includes: [], childrenAndSurcharges: [], conditions: [] },
      doc: env.doc
    });
    assert.equal(noUpgradeNode.querySelector('[data-quote-upgrade-section="1"]'), null, 'Upgrade section must hide completely when empty');
    assert.doesNotMatch(noUpgradeNode.textContent, /Lựa chọn nâng hạng/);

    // Multi-rate nights split cleanly into consecutive price groups
    const multiRateVm = makeEmpyreanVm({
      roomTotal: 10050000,
      baseRoomOnlyTotal: 10050000,
      grandTotal: 10050000,
      nightBreakdown: [
        { from: '2027-01-08', to: '2027-01-08', nights: 1, sellingPerNight: 1350000, label: 'COMMITMENT' },
        { from: '2027-01-09', to: '2027-01-09', nights: 1, sellingPerNight: 1350000, label: 'COMMITMENT' },
        { from: '2027-01-10', to: '2027-01-10', nights: 1, sellingPerNight: 1350000, label: 'COMMITMENT' },
        { from: '2027-01-11', to: '2027-01-11', nights: 1, sellingPerNight: 1350000, label: 'COMMITMENT' },
        { from: '2027-01-12', to: '2027-01-12', nights: 1, sellingPerNight: 1350000, label: 'COMMITMENT' },
        { from: '2027-01-13', to: '2027-01-13', nights: 1, sellingPerNight: 1650000, label: 'QUỸ ÔM' },
        { from: '2027-01-14', to: '2027-01-14', nights: 1, sellingPerNight: 1650000, label: 'QUỸ ÔM' }
      ]
    });
    const multiNode = pdfMod.buildStayQuotePdfDocument({ vm: multiRateVm, doc: env.doc });
    const multiTrs = multiNode.querySelectorAll('.tt-pdf-cost-table:not(.is-upgrade) tbody tr');
    assert.equal(multiTrs.length, 2, '5 nights @ 1.35M + 2 nights @ 1.65M must group into 2 rows');
    assert.match(multiTrs[0].textContent, /1 phòng × 5 đêm.*1\.350\.000đ.*6\.750\.000đ/);
    assert.match(multiTrs[1].textContent, /1 phòng × 2 đêm.*1\.650\.000đ.*3\.300\.000đ/);
    assert.doesNotMatch(multiNode.textContent, /COMMITMENT|QUỸ ÔM/i);

    // Vector Unicode print path (NO rasterization when window.print exists!)
    let printCalled = 0;
    env.win.print = () => { printCalled += 1; };
    const printRes = await pdfMod.exportStayQuotePdf({
      vm,
      createdAt: new Date('2026-12-27T09:00:00+07:00'),
      doc: env.doc
    });
    assert.equal(printRes.ok, true);
    assert.equal(printRes.mode, 'unicode-print');
    assert.equal(printRes.unicodeSelectable, true);
    assert.equal(printRes.rasterized, false);
    assert.equal(printCalled, 1);
  } finally {
    env.cleanup();
  }
});

test('v6.11.10 T28-M01 [TC02] [1.1]: Conditional VAT line — HIDDEN when vatIncluded is unconfirmed/false, DISPLAYED ONLY when vatIncluded === true (Preview, PDF & /q/<token>)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const quoteApi = await importEsm('functions', 'api', 'quote-share.js');
  const viewerMod = await importEsm('functions', 'q', '[[token]].js');
  const pdfMod = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const plat = makeMockPlatform(edgeAuth);
  const envDom = makeDomEnv();

  try {
    // 1. Preview/PDF without vatIncluded -> MUST HIDE VAT line
    const nodeNoVat = pdfMod.buildStayQuotePdfDocument({ vm: makeEmpyreanVm(), doc: envDom.doc });
    assert.equal(nodeNoVat.querySelector('[data-quote-vat-line="1"]'), null, 'VAT line must be hidden when vatIncluded is omitted');
    assert.doesNotMatch(nodeNoVat.textContent, /Đã bao gồm thuế VAT và phí dịch vụ/);

    const nodeFalseVat = pdfMod.buildStayQuotePdfDocument({ vm: makeEmpyreanVm({ vatIncluded: false }), doc: envDom.doc });
    assert.equal(nodeFalseVat.querySelector('[data-quote-vat-line="1"]'), null, 'VAT line must be hidden when vatIncluded === false');

    // 2. Preview/PDF WITH vatIncluded === true -> MUST DISPLAY exact VAT line
    const nodeWithVat = pdfMod.buildStayQuotePdfDocument({ vm: makeEmpyreanVm({ vatIncluded: true }), doc: envDom.doc });
    const vatEl = nodeWithVat.querySelector('[data-quote-vat-line="1"]');
    assert.ok(vatEl, 'VAT line must show when vatIncluded === true');
    assert.equal(vatEl.textContent.trim(), 'Đã bao gồm thuế VAT và phí dịch vụ theo tiêu chuẩn chương trình.');

    // 3. Link /q/<token> without vs with vatIncluded === true
    const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-a', email: 'ctv-a@example.com', role: 'ctv' });
    const postShare = (payload) => quoteApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/quote-share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctvJwt}` },
        body: JSON.stringify(payload)
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });

    const baseSnap = {
      quoteType: 'hotel',
      hotelName: 'The Empyrean Nha Trang',
      stars: 5,
      fromDate: '2027-01-08',
      toDate: '2027-01-15',
      nights: 7,
      roomName: 'Deluxe City',
      roomsCount: 1,
      paxSummary: '2 người lớn',
      costRows: [{ item: 'Deluxe City', qty: '1 phòng × 7 đêm', unitPrice: 1350000, lineTotal: 9450000 }],
      upgradeOptions: [{ roomName: 'Deluxe Ocean · Giường King', unitPricePerNight: 1450000, totalPrice: 10150000, diffPerNight: 100000, nights: 7 }],
      grandTotal: 9450000,
      displayGrandTotal: '9.450.000đ'
    };

    const resNoVat = await (await postShare({ action: 'create_or_publish', snapshot: baseSnap })).json();
    assert.equal(resNoVat.ok, true);
    assert.equal(resNoVat.snapshot.vatIncluded, false);
    const htmlNoVat = await (await viewerMod.onRequestGet({
      request: new Request(`https://ctv.timestravel.vn/q/${resNoVat.shareToken}`),
      params: { token: [resNoVat.shareToken] },
      env: plat.env,
      fetcher: plat.fetcher
    })).text();
    assert.doesNotMatch(htmlNoVat, /data-quote-vat-line="1"|Đã bao gồm thuế VAT và phí dịch vụ/);
    assert.match(htmlNoVat, /The Empyrean Nha Trang/);
    assert.match(htmlNoVat, /9\.450\.000đ/);
    assert.match(htmlNoVat, /Lựa chọn nâng hạng/);
    assert.match(htmlNoVat, /Thêm \+100\.000đ\/đêm/);
    assert.match(htmlNoVat, /10\.150\.000đ/);

    const resWithVat = await (await postShare({ action: 'create_or_publish', snapshot: { ...baseSnap, vatIncluded: true } })).json();
    assert.equal(resWithVat.ok, true);
    assert.equal(resWithVat.snapshot.vatIncluded, true);
    const htmlWithVat = await (await viewerMod.onRequestGet({
      request: new Request(`https://ctv.timestravel.vn/q/${resWithVat.shareToken}`),
      params: { token: [resWithVat.shareToken] },
      env: plat.env,
      fetcher: plat.fetcher
    })).text();
    assert.match(htmlWithVat, /data-quote-vat-line="1"/);
    assert.match(htmlWithVat, /Đã bao gồm thuế VAT và phí dịch vụ theo tiêu chuẩn chương trình\./);
  } finally {
    envDom.cleanup();
  }
});

test('v6.11.10 T28-M01 [TC03]: Blocks link creation (400 QUOTE_PRICE_INCOMPLETE) and UI PDF export when price is missing / null / NaN / 0đ; enforces ctv.timestravel.vn (0 github.io)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const quoteApi = await importEsm('functions', 'api', 'quote-share.js');
  const pdfMod = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const plat = makeMockPlatform(edgeAuth);
  const envDom = makeDomEnv();

  try {
    const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-a', email: 'ctv-a@example.com', role: 'ctv' });
    const postShare = (payload, customEnv = plat.env) => quoteApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/quote-share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctvJwt}` },
        body: JSON.stringify(payload)
      }),
      env: customEnv,
      fetcher: plat.fetcher
    });

    // Server blocks missing, null, NaN, 0, negative prices with 400 QUOTE_PRICE_INCOMPLETE
    for (const badSnap of [
      { quoteType: 'hotel', hotelName: 'Empyrean', grandTotal: 0, displayGrandTotal: '0đ' },
      { quoteType: 'hotel', hotelName: 'Empyrean', grandTotal: null, quoteText: 'Chưa có giá' },
      { quoteType: 'hotel', hotelName: 'Empyrean', grandTotal: -500000 },
      { quoteType: 'hotel', hotelName: 'Empyrean', grandTotal: 'NaN', costRows: [{ item: 'Deluxe City', unitPrice: 0, lineTotal: 0 }] }
    ]) {
      const r = await postShare({ action: 'create_or_publish', snapshot: badSnap });
      assert.equal(r.status, 400, `Expected 400 for ${JSON.stringify(badSnap)}`);
      const j = await r.json();
      assert.equal(j.error, 'QUOTE_PRICE_INCOMPLETE');
    }

    // Even if PUBLIC_ORIGIN accidentally contained github.io, shareUrl MUST use https://ctv.timestravel.vn/q/<token>
    const okRes = await postShare(
      { action: 'create_or_publish', snapshot: { quoteType: 'hotel', hotelName: 'Empyrean', grandTotal: 9450000, displayGrandTotal: '9.450.000đ' } },
      { ...plat.env, PUBLIC_ORIGIN: 'https://quycryparis-cyber.github.io/TimesTravelCTV' }
    );
    assert.equal(okRes.status, 201);
    const okJson = await okRes.json();
    assert.match(okJson.shareUrl, /^https:\/\/ctv\.timestravel\.vn\/q\//);
    assert.equal(okJson.shareUrl.includes('github.io'), false);

    // UI PDF export blocks missing / 0đ / NaN prices
    const blocked1 = await pdfMod.exportStayQuotePdf({
      vm: makeEmpyreanVm({ roomTotal: 0, baseRoomOnlyTotal: 0, grandTotal: 0, roomPerNight: 0 }),
      doc: envDom.doc
    });
    assert.equal(blocked1.ok, false);
    assert.equal(blocked1.blocked, true);
    assert.equal(blocked1.error, 'QUOTE_PRICE_INCOMPLETE');

    const blocked2 = await pdfMod.exportStayQuotePdf({
      vm: makeEmpyreanVm({ showRoomTotal: false, roomTotal: null, grandTotal: null }),
      doc: envDom.doc
    });
    assert.equal(blocked2.ok, false);
    assert.equal(blocked2.error, 'QUOTE_PRICE_INCOMPLETE');

    // Modal disables export button when price is incomplete
    const modalCtrl = pdfMod.openPdfBrandPreviewModal({
      doc: envDom.doc,
      buildDocumentFn: (branding, d) => pdfMod.buildStayQuotePdfDocument({
        vm: makeEmpyreanVm({ showRoomTotal: false, roomTotal: 0, grandTotal: 0 }),
        branding,
        doc: d
      })
    });
    assert.equal(envDom.doc.querySelector('[data-pdf-brand-export="1"]').disabled, true);
    const modalRes = await modalCtrl.triggerExport();
    assert.equal(modalRes.blocked, true);
    assert.equal(modalRes.error, 'QUOTE_PRICE_INCOMPLETE');
    modalCtrl.close();
  } finally {
    envDom.cleanup();
  }
});

test('v6.11.10 T28-M01 [TC04] [1.2]: CTV A vs CTV B custom brand 100% UID isolation (localStorage + Firestore + /q/<token> + PDF), 0 Times Travel traces & empty contact fields hidden', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const quoteApi = await importEsm('functions', 'api', 'quote-share.js');
  const viewerMod = await importEsm('functions', 'q', '[[token]].js');
  const pdfMod = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const plat = makeMockPlatform(edgeAuth);
  const envDom = makeDomEnv();

  try {
    // 1. Client localStorage UID isolation: CTV A writes custom brand -> CTV B reads clean default Times Travel
    envDom.win.__ttCurrentAuthUser = { uid: 'uid-ctv-a' };
    pdfMod.writeLocalPdfBranding({
      mode: 'custom',
      brandName: 'Biển Xanh Travel',
      logoDataUrl: SAMPLE_CTV_LOGO_PNG,
      phone: '0905 111 222',
      website: 'bienxanhtravel.vn',
      zalo: '',
      email: ''
    });

    assert.equal(pdfMod.readLocalPdfBranding('uid-ctv-a').brandName, 'Biển Xanh Travel');
    assert.equal(pdfMod.readLocalPdfBranding('uid-ctv-b').mode, 'times', 'CTV B must NEVER see CTV A local branding');
    assert.equal(pdfMod.readLocalPdfBranding('uid-ctv-b').brandName, '');

    envDom.win.__ttCurrentAuthUser = { uid: 'uid-ctv-b' };
    assert.equal(pdfMod.readLocalPdfBranding().mode, 'times', 'Switching active auth UID must isolate immediately');

    // 2. Render CTV A PDF: shows brand name, logo, non-empty Phone & Website, HIDES empty Zalo & Email, 0 Times Travel
    const ctvAPdf = pdfMod.buildStayQuotePdfDocument({
      vm: makeEmpyreanVm(),
      branding: pdfMod.readLocalPdfBranding('uid-ctv-a'),
      companyLogoDataUrl: SAMPLE_LOGO_PNG, // Even if company logo exists, custom CTV brand MUST NOT show it!
      doc: envDom.doc
    });
    const ctvAText = ctvAPdf.textContent || '';
    const ctvAHtml = ctvAPdf.innerHTML || '';
    assert.match(ctvAText, /Biển Xanh Travel/);
    assert.match(ctvAText, /Biển Xanh Travel trân trọng cảm ơn Quý khách\./);
    assert.match(ctvAText, /SĐT: 0905 111 222/);
    assert.match(ctvAText, /bienxanhtravel\.vn/);
    assert.doesNotMatch(ctvAText, /Zalo:|Email:/, 'Empty Zalo & Email fields must be completely hidden');
    assert.doesNotMatch(ctvAText + ctvAHtml, /times\s*travel|timestravel\.vn/i, 'Custom CTV PDF must have ZERO Times Travel traces');
    assert.equal(ctvAPdf.querySelector('[data-tt-company-brand-logo="1"]'), null, 'Custom CTV PDF must not display company logo');

    // 3. Server-side UID isolation via /api/quote-share (save_my_branding / get_my_branding / create_or_publish)
    const jwtA = await mintJwt(edgeAuth, { uid: 'uid-ctv-a', email: 'ctv-a@example.com', role: 'ctv' });
    const jwtB = await mintJwt(edgeAuth, { uid: 'uid-ctv-b', email: 'ctv-b@example.com', role: 'ctv' });
    const callShare = (jwt, payload) => quoteApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/quote-share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(payload)
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });

    const saveARes = await callShare(jwtA, {
      action: 'save_my_branding',
      branding: {
        mode: 'custom',
        brandName: 'Biển Xanh Travel',
        logoDataUrl: SAMPLE_CTV_LOGO_PNG,
        phone: '0905 111 222',
        website: 'bienxanhtravel.vn',
        zalo: '',
        email: ''
      }
    });
    assert.equal(saveARes.status, 200);

    // CTV B tries to read CTV A's branding -> 403 BRAND_OWNER_MISMATCH
    const hijackRead = await callShare(jwtB, { action: 'get_my_branding', ctvUid: 'uid-ctv-a' });
    assert.equal(hijackRead.status, 403);
    assert.equal((await hijackRead.json()).error, 'BRAND_OWNER_MISMATCH');

    // CTV B tries to publish using CTV A's brandOwnerUid -> 403 BRAND_OWNER_MISMATCH
    const hijackPublish = await callShare(jwtB, {
      action: 'create_or_publish',
      brandOwnerUid: 'uid-ctv-a',
      snapshot: { quoteType: 'hotel', hotelName: 'Empyrean', grandTotal: 9450000 }
    });
    assert.equal(hijackPublish.status, 403);
    assert.equal((await hijackPublish.json()).error, 'BRAND_OWNER_MISMATCH');

    // CTV B's own branding is clean default times
    const getB = await (await callShare(jwtB, { action: 'get_my_branding' })).json();
    assert.equal(getB.ok, true);
    assert.equal(getB.branding.mode, 'times');
    assert.equal(getB.branding.brandName, '');

    // CTV A publishes custom-branded link -> /q/<token> has 0 Times Travel / timestravel.vn & hides empty fields
    const pubA = await (await callShare(jwtA, {
      action: 'create_or_publish',
      snapshot: {
        quoteType: 'hotel',
        brandMode: 'custom',
        brandName: 'Biển Xanh Travel',
        brandLogoDataUrl: SAMPLE_CTV_LOGO_PNG,
        brandContacts: { phone: '0905 111 222', website: 'bienxanhtravel.vn', zalo: '', email: '' },
        hotelName: 'The Empyrean Nha Trang',
        stars: 5,
        fromDate: '2027-01-08',
        toDate: '2027-01-15',
        nights: 7,
        roomName: 'Deluxe City',
        roomsCount: 1,
        paxSummary: '2 người lớn',
        costRows: [{ item: 'Deluxe City', qty: '1 phòng × 7 đêm', unitPrice: 1350000, lineTotal: 9450000 }],
        grandTotal: 9450000,
        displayGrandTotal: '9.450.000đ'
      }
    })).json();
    assert.equal(pubA.ok, true);

    const htmlA = await (await viewerMod.onRequestGet({
      request: new Request(`https://ctv.timestravel.vn/q/${pubA.shareToken}`),
      params: { token: [pubA.shareToken] },
      env: plat.env,
      fetcher: plat.fetcher
    })).text();
    assert.match(htmlA, /Biển Xanh Travel/);
    assert.match(htmlA, /Biển Xanh Travel trân trọng cảm ơn Quý khách\./);
    assert.match(htmlA, /data-q-custom-brand-logo="1"/);
    assert.match(htmlA, /SĐT: 0905 111 222/);
    assert.match(htmlA, /bienxanhtravel\.vn/);
    assert.doesNotMatch(htmlA, /Zalo:|Email:/);
    assert.doesNotMatch(htmlA, /times\s*travel|timestravel\.vn/i, 'Custom CTV /q/<token> must have ZERO Times Travel or timestravel.vn');
  } finally {
    envDom.cleanup();
  }
});

test('v6.11.10 T28-M01 [TC05] [1.3]: Company Brand Logo RBAC (Founder/Admin OK, Sales/Product/Persona 403), validation (<=250KB, SVG XSS guard), OpsClient helpers, OpsGoLiveSettingsView UI & sync to /q/<token> + PDF', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsConfig = await importEsm('functions', 'api', 'ops-config.js');
  const quoteApi = await importEsm('functions', 'api', 'quote-share.js');
  const viewerMod = await importEsm('functions', 'q', '[[token]].js');
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');
  const { renderOpsGoLiveSettingsView } = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');
  const pdfMod = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const plat = makeMockPlatform(edgeAuth);
  const envDom = makeDomEnv();

  try {
    const founderJwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'admin', isSuperAdmin: true });
    const adminJwt = await mintJwt(edgeAuth, { uid: 'u-admin', email: 'admin1@timestravel.vn', role: 'admin' });
    const salesJwt = await mintJwt(edgeAuth, { uid: 'u-sales', email: 'sales1@timestravel.vn', role: 'sales' });
    const productJwt = await mintJwt(edgeAuth, { uid: 'u-prod', email: 'product1@timestravel.vn', role: 'product' });

    const postCfg = (jwt, body, extraHeaders = {}) => opsConfig.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, ...extraHeaders },
        body: JSON.stringify(body)
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });

    // 1. RBAC: Sales, Product & Pilot Persona MUST get 403
    const salesRes = await postCfg(salesJwt, { action: 'save_company_brand_logo', logoDataUrl: SAMPLE_LOGO_PNG });
    assert.equal(salesRes.status, 403);
    assert.equal((await salesRes.json()).error, 'BRAND_LOGO_FORBIDDEN');

    const prodRes = await postCfg(productJwt, { action: 'save_company_brand_logo', logoDataUrl: SAMPLE_LOGO_PNG });
    assert.equal(prodRes.status, 403);
    assert.equal((await prodRes.json()).error, 'BRAND_LOGO_FORBIDDEN');

    const personaRes = await postCfg(founderJwt, { action: 'save_company_brand_logo', logoDataUrl: SAMPLE_LOGO_PNG }, { 'X-TT-Pilot-Persona': 'sales' });
    assert.equal(personaRes.status, 403);

    // 2. Validation: XSS SVG & >250KB rejected with 400
    const xssSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const xssRes = await postCfg(founderJwt, { action: 'save_company_brand_logo', logoDataUrl: xssSvg });
    assert.equal(xssRes.status, 400);

    const hugePng = 'data:image/png;base64,' + 'A'.repeat(350000);
    const hugeRes = await postCfg(founderJwt, { action: 'save_company_brand_logo', logoDataUrl: hugePng });
    assert.equal(hugeRes.status, 400);
    assert.equal((await hugeRes.json()).error, 'BRAND_LOGO_TOO_LARGE');

    // 3. Admin & Founder can save valid PNG / SVG into ops_system_config/default (0 new collections!)
    const adminSave = await postCfg(adminJwt, { action: 'save_company_brand_logo', logoDataUrl: SAMPLE_LOGO_SVG_B64 });
    assert.equal(adminSave.status, 200);
    const adminJson = await adminSave.json();
    assert.equal(adminJson.ok, true);
    assert.equal(adminJson.companyBrandLogoDataUrl, SAMPLE_LOGO_SVG_B64);

    const founderSave = await postCfg(founderJwt, { action: 'save_company_brand_logo', logoDataUrl: SAMPLE_LOGO_PNG });
    assert.equal(founderSave.status, 200);
    assert.equal(plat.getDoc('ops_system_config/default').companyBrandLogoDataUrl, SAMPLE_LOGO_PNG);

    // Public GET endpoint returns saved logo cleanly without auth
    const pubLogoRes = await opsConfig.onRequestGet({
      request: new Request('https://ctv.timestravel.vn/api/ops-config?action=get_public_brand_logo', { method: 'GET' }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(pubLogoRes.status, 200);
    const pubLogoJson = await pubLogoRes.json();
    assert.equal(pubLogoJson.companyBrandLogoDataUrl, SAMPLE_LOGO_PNG);

    // 4. Sync to default Times Travel quote link /q/<token> AND QuotePdfBuilder Preview/PDF
    const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid-ctv-a', email: 'ctv-a@example.com', role: 'ctv' });
    const pubTimes = await (await quoteApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/quote-share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctvJwt}` },
        body: JSON.stringify({
          action: 'create_or_publish',
          snapshot: {
            quoteType: 'hotel',
            brandMode: 'times',
            hotelName: 'The Empyrean Nha Trang',
            stars: 5,
            fromDate: '2027-01-08',
            toDate: '2027-01-15',
            nights: 7,
            roomName: 'Deluxe City',
            roomsCount: 1,
            paxSummary: '2 người lớn',
            costRows: [{ item: 'Deluxe City', qty: '1 phòng × 7 đêm', unitPrice: 1350000, lineTotal: 9450000 }],
            grandTotal: 9450000,
            displayGrandTotal: '9.450.000đ'
          }
        })
      }),
      env: plat.env,
      fetcher: plat.fetcher
    })).json();
    assert.equal(pubTimes.ok, true);

    const htmlTimes = await (await viewerMod.onRequestGet({
      request: new Request(`https://ctv.timestravel.vn/q/${pubTimes.shareToken}`),
      params: { token: [pubTimes.shareToken] },
      env: plat.env,
      fetcher: plat.fetcher
    })).text();
    assert.match(htmlTimes, /data-q-company-brand-logo="1"/);
    assert.ok(htmlTimes.includes(SAMPLE_LOGO_PNG), '/q/<token> must render saved Times Travel company logo');

    // QuotePdfBuilder uses fetched/cached company logo
    pdfMod.setCompanyBrandLogoCache(SAMPLE_LOGO_PNG);
    const syncedPdf = pdfMod.buildStayQuotePdfDocument({ vm: makeEmpyreanVm(), branding: { mode: 'times' }, doc: envDom.doc });
    const compImg = syncedPdf.querySelector('[data-tt-company-brand-logo="1"]');
    assert.ok(compImg && compImg.getAttribute('src') === SAMPLE_LOGO_PNG, 'Preview/PDF must render synced company brand logo');

    // 5. OpsClient thin helpers saveCompanyBrandLogo & getPublicBrandLogo
    const calls = [];
    const client = new OpsClient({
      getToken: async () => 'tok-test',
      transport: async (url, init) => {
        calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
        return new Response(JSON.stringify({ ok: true, companyBrandLogoDataUrl: SAMPLE_LOGO_PNG }), { status: 200 });
      }
    });
    const cSave = await client.saveCompanyBrandLogo({ logoDataUrl: SAMPLE_LOGO_PNG });
    assert.equal(cSave.ok, true);
    assert.equal(calls[0].body.action, 'save_company_brand_logo');
    const cGet = await client.getPublicBrandLogo();
    assert.equal(cGet.companyBrandLogoDataUrl, SAMPLE_LOGO_PNG);
    assert.match(calls[1].url, /\/api\/ops-config\?action=get_public_brand_logo/);

    // 6. OpsGoLiveSettingsView UI: Founder sees upload/Save/Reset; Sales sees read-only preview with 0 write controls
    let savedLogoPayload = null;
    const mockOpsClient = {
      getGoLiveStatus: async () => ({ ok: true, gates: [], totalGates: 7, passedCount: 0, config: { activeDataEnv: 'pilot', companyBrandLogoDataUrl: SAMPLE_LOGO_PNG } }),
      getBootstrap: async () => ({ ok: true, config: { activeDataEnv: 'pilot', companyBrandLogoDataUrl: SAMPLE_LOGO_PNG } }),
      saveCompanyBrandLogo: async (p) => { savedLogoPayload = p; return { ok: true, companyBrandLogoDataUrl: p.reset ? '' : p.logoDataUrl }; }
    };

    const hostFounder = envDom.doc.createElement('div');
    envDom.doc.body.appendChild(hostFounder);
    const destroyFounder = await renderOpsGoLiveSettingsView(hostFounder, {
      doc: envDom.doc,
      actor: { isSuperAdmin: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' },
      client: mockOpsClient
    });
    const brandSection = hostFounder.querySelector('[data-section="company-brand-logo"]');
    assert.ok(brandSection, 'OpsGoLiveSettingsView must render company-brand-logo section');
    assert.match(brandSection.textContent, /Logo thương hiệu Times Travel \(Báo giá gửi khách\)/);
    assert.ok(brandSection.querySelector('[data-company-brand-logo-img="1"]'), 'Must preview saved logo on white background');
    assert.ok(brandSection.querySelector('[data-field="company-brand-logo-file"]'), 'Founder must have file upload input');
    const resetBtn = brandSection.querySelector('[data-action="reset-company-brand-logo"]');
    assert.ok(resetBtn && !resetBtn.disabled, 'Founder must have active Reset default button');
    resetBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(savedLogoPayload?.reset, true);
    destroyFounder();

    const hostSales = envDom.doc.createElement('div');
    envDom.doc.body.appendChild(hostSales);
    const destroySales = await renderOpsGoLiveSettingsView(hostSales, {
      doc: envDom.doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
      client: mockOpsClient
    });
    const salesBrandSec = hostSales.querySelector('[data-section="company-brand-logo"]');
    assert.ok(salesBrandSec);
    assert.equal(salesBrandSec.querySelector('[data-field="company-brand-logo-file"]'), null, 'Sales must NOT see logo upload input');
    assert.equal(salesBrandSec.querySelector('[data-action="save-company-brand-logo"]'), null, 'Sales must NOT see Save Logo button');
    assert.equal(salesBrandSec.querySelector('[data-action="reset-company-brand-logo"]'), null, 'Sales must NOT see Reset Logo button');
    destroySales();
  } finally {
    pdfMod.setCompanyBrandLogoCache('');
    envDom.cleanup();
  }
});

test('v6.11.10 T28-M01 [TC06] Hygiene: Zero Emoji Unicode & Zero External CDN across all owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'src/views/QuotePdfBuilder.js',
    'functions/api/quote-share.js',
    'functions/q/[[token]].js',
    'src/views/ops/OpsGoLiveSettingsView.js',
    'functions/api/ops-config.js',
    'src/utils/OpsClient.js',
    'tests/v61110_t28_m01_quote.test.cjs'
  ]) {
    const content = read(rel);
    assert.equal(strictEmojiRe.test(content), false, `Disallowed Emoji found in ${rel}`);
    assert.equal(cdnRe.test(content), false, `Disallowed CDN found in ${rel}`);
  }
});
