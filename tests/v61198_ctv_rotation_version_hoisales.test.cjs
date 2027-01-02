'use strict';

/**
 * Times Travel CTV v6.11.98 — Verification Suite for Items #16, #17, #18 & #12:
 *  - Item #16: Daily VN-time rotated 5 hotels on CTV Home (selectDailyRotatedHomeHotels,
 *              active-price & visibility filtering, Tier 1 Commit/Voucher/Top Account priority +
 *              Tier 2 backfill, FNV-1a 32-bit determinism & 00:00 VN rotation, region/province diversity)
 *  - Item #17: App version moved from floating bottom-left pill into Menu drawer account card
 *              (#tt-drawer-version / [data-app-version-slot], 0 floating #tt-app-version-badge)
 *  - Item #18: "Hỏi Sales · Tư vấn và đặt phòng" default dialog title in index.html, catalog.html & prompt4.js
 *  - Item #12: prompt4.js parseKlvQueryTarget / saveKlvPendingTarget / readKlvPendingTarget / runKlvEntryFlow
 *              forward `tab` & `requestId` + auto-clear stale Pilot CTV persona on direct /KLV deep-links
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function loadKlvHelpersFromPrompt4(win) {
  const src = readRepo('assets', 'prompt4.js');
  const startIdx = src.indexOf("const KLV_PENDING_TARGET_KEY='tt_klv_pending_target_v1';");
  const endIdx = src.indexOf("const RUNTIME_ERR_KEY='tt-runtime-errors-v1';", startIdx);
  assert.ok(startIdx > 0 && endIdx > startIdx, 'KLV helper block must exist in assets/prompt4.js');
  const block = src
    .slice(startIdx, endIdx)
    .replace(/\bloadPwaDraftBridge\(\);/g, '')
    .replace(/\bexport\s+function\s+/g, 'function ');

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    Number,
    String,
    Boolean,
    JSON,
    document: win.document,
    location: win.location,
    history: win.history,
    sessionStorage: win.sessionStorage,
    localStorage: win.localStorage,
    globalThis: null
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `${block}\nthis.__exports = { parseKlvQueryTarget, isKlvEntryMode, saveKlvPendingTarget, readKlvPendingTarget, clearKlvPendingTarget };`,
    sandbox
  );
  return sandbox.__exports;
}

function loadRunKlvEntryFlow(win, overrides = {}) {
  const src = readRepo('assets', 'prompt4.js');
  const fnStart = src.indexOf('async function runKlvEntryFlow(userState){');
  const fnEnd = src.indexOf("if($('tt-hdr-workspace-btn'))", fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'runKlvEntryFlow must exist in assets/prompt4.js');
  const fnSrc = src.slice(fnStart, fnEnd);

  const sandbox = {
    URL,
    URLSearchParams,
    CustomEvent: win.CustomEvent,
    window: win,
    document: win.document,
    sessionStorage: win.sessionStorage,
    klvFlowSeq: 0,
    fbUserState: { authBootDone: true, logged: true, email: 'book.timestravel@gmail.com', getToken: async () => 'tok-book' },
    isKlvEntryMode: () => true,
    parseKlvQueryTarget: () => ({ path: '/KLV', order: '', comment: '', tab: '', requestId: '' }),
    readKlvPendingTarget: () => null,
    saveKlvPendingTarget: () => {},
    clearKlvPendingTarget: () => {},
    setLoading: () => {},
    showKlvDeniedScreen: () => {},
    recordRuntimeError: () => {},
    $: () => null,
    openLazyOpsWorkspace: async () => {},
    fetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    ...overrides
  };
  vm.createContext(sandbox);
  vm.runInContext(`${fnSrc}\nthis.runKlvEntryFlow = runKlvEntryFlow;`, sandbox);
  return sandbox;
}

function buildRichCatalog() {
  return [
    // Tier 1: Miền Bắc (3 provinces)
    { id: 't1-hn-1', hotelName: 'Melia Ha Noi', area: 'Miền Bắc', province: 'Hà Nội', specialTypes: ['commit'], minPrice: 2600000 },
    { id: 't1-sp-1', hotelName: 'Silk Path Grand Sapa', area: 'Miền Bắc', province: 'Sa Pa', specialTypes: ['commit'], minPrice: 2100000 },
    { id: 't1-hl-1', hotelName: 'Hyatt Ha Long', area: 'Miền Bắc', province: 'Quảng Ninh', specialTypes: ['top_account'], minPrice: 2900000 },
    // Tier 1: Miền Trung (4 provinces)
    { id: 't1-dn-1', hotelName: 'Shilla Monogram Da Nang', area: 'Miền Trung', province: 'Đà Nẵng', specialTypes: ['top_account'], minPrice: 3100000 },
    { id: 't1-ha-1', hotelName: 'Bliss Hoi An', area: 'Miền Trung', province: 'Quảng Nam', specialTypes: ['voucher'], minPrice: 2530000 },
    { id: 't1-nt-1', hotelName: 'Radisson Blu Cam Ranh', area: 'Miền Trung', province: 'Khánh Hòa', specialTypes: ['commit'], minPrice: 2750000 },
    { id: 't1-qn-1', hotelName: 'Anantara Quy Nhon', area: 'Miền Trung', province: 'Bình Định', specialTypes: ['voucher'], minPrice: 4500000 },
    // Tier 1: Miền Nam (4 provinces)
    { id: 't1-pq-1', hotelName: 'Radisson Blu Phu Quoc', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], minPrice: 2430000 },
    { id: 't1-pq-2', hotelName: 'Wyndham Grand Phu Quoc', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], minPrice: 1850000 },
    { id: 't1-vt-1', hotelName: 'Melia Ho Tram', area: 'Miền Nam', province: 'Bà Rịa - Vũng Tàu', specialTypes: ['voucher'], minPrice: 3400000 },
    { id: 't1-dl-1', hotelName: 'Ana Mandara Da Lat', area: 'Miền Nam', province: 'Lâm Đồng', specialTypes: ['top_account'], minPrice: 2250000 },
    // Tier 2: Regular active-priced hotels
    { id: 't2-nb-1', hotelName: 'Emeralda Ninh Binh', area: 'Miền Bắc', province: 'Ninh Bình', minPrice: 1650000 },
    { id: 't2-hu-1', hotelName: 'Azerai La Residence Hue', area: 'Miền Trung', province: 'Thừa Thiên Huế', minPrice: 3800000 },
    { id: 't2-sg-1', hotelName: 'Park Hyatt Saigon', area: 'Miền Nam', province: 'TP.HCM', minPrice: 5200000 },
    // Invalid / Excluded hotels (MUST NEVER appear in daily rotation)
    { id: 'bad-hidden-ctv', hotelName: 'Hidden CTV Hotel', area: 'Miền Bắc', province: 'Hà Nội', specialTypes: ['commit'], ctvVisible: false, minPrice: 2000000 },
    { id: 'bad-inactive', hotelName: 'Inactive Hotel', area: 'Miền Trung', province: 'Đà Nẵng', specialTypes: ['voucher'], active: false, minPrice: 2000000 },
    { id: 'bad-hidden-flag', hotelName: 'Hidden Flag Hotel', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], hidden: true, minPrice: 2000000 },
    { id: 'bad-expired-flag', hotelName: 'Expired Flag Hotel', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], expired: true, minPrice: 2000000 },
    { id: 'bad-paused', hotelName: 'Paused Error Hotel', area: 'Miền Bắc', province: 'Sa Pa', specialTypes: ['commit'], status: 'PAUSED_ERROR', minPrice: 2000000 },
    { id: 'bad-contact-status', hotelName: 'Contact Sales Status', area: 'Miền Trung', province: 'Đà Nẵng', specialTypes: ['voucher'], pricingStatus: 'CONTACT_SALES', minPrice: 2000000 },
    { id: 'bad-expired-pw', hotelName: 'Expired Window Hotel', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], pw: [{ p: 1850000, f: '2025-01-01', t: '2025-12-31' }] },
    { id: 'bad-zero-price', hotelName: 'Zero Price Hotel', area: 'Miền Bắc', province: 'Hà Nội', specialTypes: ['commit'], minPrice: 0 },
    { id: 'bad-no-price', hotelName: 'No Price Hotel', area: 'Miền Trung', province: 'Đà Nẵng', specialTypes: ['voucher'], minPrice: null },
    { id: 'bad-expires-at', hotelName: 'Past ExpiresAt Hotel', area: 'Miền Nam', province: 'Cần Thơ', specialTypes: ['top_account'], expiresAt: '2026-01-01', minPrice: 2100000 }
  ];
}

test('Item #16 [1/4]: selectDailyRotatedHomeHotels filters inactive/expired/contact/zero-price hotels, prioritizes Tier 1, is 100% deterministic within VN day & rotates across days', async () => {
  const { selectDailyRotatedHomeHotels, matchMobileVoucherPinIndex } = await importEsm('src', 'views', 'BenchmarkHub.js');

  assert.equal(matchMobileVoucherPinIndex({ gid: '1112921349', hotelName: 'Bliss Hội An' }), -1, 'Hardcoded 5 static pins must be retired');

  const catalog = buildRichCatalog();
  const day1 = selectDailyRotatedHomeHotels(catalog, { todayIso: '2026-12-20', limit: 5 });
  const day1Again = selectDailyRotatedHomeHotels([...catalog].reverse(), { todayIso: '2026-12-20', limit: 5 });

  assert.equal(day1.length, 5);
  assert.deepEqual(
    day1.map((h) => h.id),
    day1Again.map((h) => h.id),
    'Daily selection must be 100% deterministic within the same VN day regardless of input order'
  );

  // Every selected hotel must come from Tier 1 active-priced hotels, never bad-* or Tier 2 when Tier 1 >= 5
  for (const h of day1) {
    assert.ok(h.id.startsWith('t1-'), `Expected Tier 1 active-priced hotel, got ${h.id}`);
  }

  // Region & province diversity: all 3 regions represented and 5 distinct provinces
  const areasDay1 = new Set(day1.map((h) => h.area));
  const provsDay1 = new Set(day1.map((h) => h.province));
  assert.equal(areasDay1.size, 3, 'Must cover Miền Bắc, Miền Trung, and Miền Nam');
  assert.equal(provsDay1.size, 5, 'Must prefer 5 distinct provinces when available');

  // Across consecutive VN days, selection rotates automatically at 00:00 VN
  const daySignatures = new Set();
  for (let d = 20; d <= 26; d += 1) {
    const picked = selectDailyRotatedHomeHotels(catalog, { todayIso: `2026-12-${d}`, limit: 5 });
    assert.equal(picked.length, 5);
    daySignatures.add(picked.map((h) => h.id).join(','));
  }
  assert.ok(daySignatures.size >= 4, `Expected daily rotation across 7 days, got only ${daySignatures.size} distinct sets`);
});

test('Item #16 [2/4]: selectDailyRotatedHomeHotels backfills from Tier 2 ONLY when Tier 1 active-priced < limit, and computeVisibleHotels lifts cap on filters/desktop', async () => {
  const { selectDailyRotatedHomeHotels, computeVisibleHotels } = await importEsm('src', 'views', 'BenchmarkHub.js');

  const mixed = [
    { id: 't1-a', hotelName: 'Commit A', area: 'Miền Bắc', province: 'Hà Nội', specialTypes: ['commit'], minPrice: 2500000 },
    { id: 't1-b', hotelName: 'Voucher B', area: 'Miền Trung', province: 'Đà Nẵng', specialTypes: ['voucher'], minPrice: 2300000 },
    { id: 't1-expired', hotelName: 'Commit Expired', area: 'Miền Nam', province: 'Phú Quốc', specialTypes: ['commit'], expired: true, minPrice: 1900000 },
    { id: 't2-1', hotelName: 'Regular 1', area: 'Miền Nam', province: 'Phú Quốc', minPrice: 1800000 },
    { id: 't2-2', hotelName: 'Regular 2', area: 'Miền Trung', province: 'Huế', minPrice: 2100000 },
    { id: 't2-3', hotelName: 'Regular 3', area: 'Miền Bắc', province: 'Sa Pa', minPrice: 1700000 },
    { id: 't2-noprice', hotelName: 'Regular No Price', area: 'Miền Nam', province: 'Cần Thơ', minPrice: 0 }
  ];

  const picked = selectDailyRotatedHomeHotels(mixed, {
    voucherCatalogHotels: mixed.filter((h) => Array.isArray(h.specialTypes)),
    todayIso: '2026-12-20',
    limit: 5
  });
  assert.equal(picked.length, 5);
  const pickedIds = picked.map((h) => h.id);
  assert.ok(pickedIds.includes('t1-a') && pickedIds.includes('t1-b'), 'Both active Tier 1 hotels must be included first');
  assert.equal(pickedIds.includes('t1-expired'), false, 'Expired Tier 1 hotel must be excluded');
  assert.equal(pickedIds.includes('t2-noprice'), false, 'Zero-price Tier 2 hotel must be excluded');
  assert.equal(pickedIds.filter((id) => id.startsWith('t2-')).length, 3, 'Must backfill exact remaining 3 slots from Tier 2');

  // computeVisibleHotels: capped on mobile home, uncapped on search/showAll/desktop
  const mobCap = computeVisibleHotels(mixed, { isMobile: true, showAll: false, tab: 'hotels', q: '', province: '', todayIso: '2026-12-20' });
  assert.equal(mobCap.capped, true);
  assert.equal(mobCap.visible.length, 5);
  assert.equal(mobCap.total, mixed.length);

  const mobShowAll = computeVisibleHotels(mixed, { isMobile: true, showAll: true, tab: 'hotels', q: '', province: '', todayIso: '2026-12-20' });
  assert.equal(mobShowAll.capped, false);
  assert.equal(mobShowAll.visible.length, mixed.length);

  const desktop = computeVisibleHotels(mixed, { isMobile: false, showAll: false, tab: 'hotels', q: '', province: '', todayIso: '2026-12-20' });
  assert.equal(desktop.capped, false);
  assert.equal(desktop.visible.length, mixed.length);
});

test('Item #17 [3/4]: Version displays inside Menu drawer account card (#tt-drawer-version) with ZERO floating #tt-app-version-badge', async () => {
  const indexHtml = readRepo('index.html');
  const pwaJs = readRepo('assets', 'pwa.js');
  const pwaCss = readRepo('assets', 'pwa.css');
  const p4Css = readRepo('assets', 'prompt4.css');
  const ver = JSON.parse(readRepo('version.json')).version;

  // 1. HTML placement directly inside .tt-drawer-profile-meta underneath #tt-drawer-role-badge
  assert.match(
    indexHtml,
    /<span class="tt-drawer-profile-meta">\s*<strong id="tt-drawer-user-label">[^<]*<\/strong>\s*<small id="tt-drawer-role-badge">[^<]*<\/small>\s*<span class="tt-drawer-version" id="tt-drawer-version" data-app-version-slot="1">Phiên bản v[\d.]+<\/span>\s*<\/span>/
  );

  // 2. CSS styling & defensive hiding of retired floating badge
  assert.match(pwaCss, /\.tt-drawer-version\s*\{[^}]*font-size:\s*11px[^}]*color:\s*#5b6762[^}]*margin-top:\s*2px[^}]*font-weight:\s*400[^}]*line-height:\s*1\.2/is);
  assert.match(pwaCss, /\.tt-app-version-badge\s*\{\s*display:\s*none\s*!important\s*\}/i);
  assert.match(p4Css, /\.tt-drawer-profile-meta\s+\.tt-drawer-version\s*\{[^}]*font-size:\s*11px[^}]*color:\s*#5b6762/is);
  assert.equal(p4Css.includes('#tt-app-version-badge'), false, 'Retired floating badge lift rules must be removed from assets/prompt4.css');

  // 3. Runtime DOM behavior via assets/pwa.js renderVersionBadge()
  assert.equal(pwaJs.includes('document.body.append(badge)'), false, 'assets/pwa.js must NEVER append floating badge to document.body');

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  win.document.write(indexHtml);
  win.document.close();

  // Inject a stale floating badge to prove renderVersionBadge() removes it
  const stale = win.document.createElement('div');
  stale.id = 'tt-app-version-badge';
  stale.textContent = 'v6.11.00';
  win.document.body.appendChild(stale);

  // Also add an extra [data-app-version-slot] element to verify multi-slot population
  const extraSlot = win.document.createElement('span');
  extraSlot.setAttribute('data-app-version-slot', '1');
  win.document.body.appendChild(extraSlot);

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNav = globalThis.navigator;
  const prevLoc = globalThis.location;
  const prevLs = globalThis.localStorage;
  globalThis.window = win;
  globalThis.document = win.document;
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
  globalThis.location = win.location;
  globalThis.localStorage = win.localStorage;

  try {
    const pwaMod = await import(`${repoFileUrl('assets', 'pwa.js')}?v61198=1`);
    pwaMod.renderVersionBadge();

    assert.equal(win.document.getElementById('tt-app-version-badge'), null, 'Stale floating #tt-app-version-badge must be removed from DOM');
    const drawerVer = win.document.getElementById('tt-drawer-version');
    assert.ok(drawerVer);
    assert.equal(drawerVer.textContent, `Phiên bản v${ver}`);
    assert.equal(drawerVer.getAttribute('data-app-version'), ver);
    assert.equal(extraSlot.textContent, `Phiên bản v${ver}`);
    assert.equal(extraSlot.getAttribute('data-app-version'), ver);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true, writable: true });
    globalThis.location = prevLoc;
    globalThis.localStorage = prevLs;
    try { await win.happyDOM.close(); } catch (_) {}
  }
});

test('Item #18 & Item #12 [4/4]: "Hỏi Sales · Tư vấn và đặt phòng" title + prompt4.js KLV tab/requestId forwarding & Pilot CTV stale persona auto-clear + Hygiene Gate', async () => {
  const indexHtml = readRepo('index.html');
  const catalogHtml = readRepo('catalog.html');
  const prompt4Js = readRepo('assets', 'prompt4.js');

  // Item #18 exact title in index.html, catalog.html, and prompt4.js default branch
  assert.ok(indexHtml.includes('<h2 id="tt-contact-title">Hỏi Sales · Tư vấn và đặt phòng</h2>'));
  assert.ok(catalogHtml.includes('<h2 id="tt-contact-title">Hỏi Sales · Tư vấn và đặt phòng</h2>'));
  assert.ok(
    prompt4Js.includes("ctx&&ctx.hotelName?'Hỏi phòng với Sale · '+ctx.hotelName:'Hỏi Sales · Tư vấn và đặt phòng'"),
    'prompt4.js default branch must render "Hỏi Sales · Tư vấn và đặt phòng" while keeping hotel-specific title intact'
  );

  // Item #12A: parseKlvQueryTarget / isKlvEntryMode / saveKlvPendingTarget / readKlvPendingTarget forward tab & requestId
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV?tab=ctv_requests&requestId=TT-REQ-901' });
  try {
    const klv = loadKlvHelpersFromPrompt4(win);
    const parsedReq = klv.parseKlvQueryTarget('https://ctv.timestravel.vn/KLV?tab=ctv_requests&requestId=TT-REQ-901');
    assert.equal(parsedReq.tab, 'ctv_requests');
    assert.equal(parsedReq.requestId, 'TT-REQ-901');
    assert.equal(parsedReq.order, '');
    assert.equal(klv.isKlvEntryMode('https://ctv.timestravel.vn/?tab=ctv_requests&requestId=TT-REQ-901', win.document), true);

    const parsedFull = klv.parseKlvQueryTarget('https://ctv.timestravel.vn/KLV?order=timesbk0227&comment=cmt_88&tab=orders&requestId=req_77');
    assert.equal(parsedFull.order, 'TIMESBK0227');
    assert.equal(parsedFull.comment, 'cmt_88');
    assert.equal(parsedFull.tab, 'orders');
    assert.equal(parsedFull.requestId, 'req_77');

    klv.saveKlvPendingTarget(parsedReq, 'uid-book');
    const restored = klv.readKlvPendingTarget('uid-book');
    assert.equal(restored.tab, 'ctv_requests');
    assert.equal(restored.requestId, 'TT-REQ-901');

    // Item #12B: runKlvEntryFlow forwards tab & requestId to openLazyOpsWorkspace('orders', ...)
    let openedReq = null;
    const sbReq = loadRunKlvEntryFlow(win, {
      parseKlvQueryTarget: () => ({ path: '/KLV', order: '', comment: '', tab: 'ctv_requests', requestId: 'TT-REQ-901' }),
      fetch: async () => new Response(JSON.stringify({ ok: true, actor: { email: 'book.timestravel@gmail.com' } }), { status: 200 }),
      openLazyOpsWorkspace: async (route, params, opts) => { openedReq = { route, params, opts }; }
    });
    await sbReq.runKlvEntryFlow(sbReq.fbUserState);
    assert.equal(openedReq.route, 'orders');
    assert.equal(openedReq.params.tab, 'ctv_requests');
    assert.equal(openedReq.params.orderType, 'CTV_REQUESTS');
    assert.equal(openedReq.params.requestId, 'TT-REQ-901');
    assert.equal(openedReq.params.openCtvRequestId, 'TT-REQ-901');

    // Item #12C: Pilot mode + stale tt_ops_pilot_persona === 'ctv' on direct /KLV?order=... auto-clears & retries ONCE for Book
    win.sessionStorage.setItem('tt_ops_pilot_persona', 'ctv');
    win.sessionStorage.setItem('tt_ops_pilot_test_mode', 'interactive');
    const pilotBookHeaders = [];
    let openedPilotOrder = null;
    const sbPilotBook = loadRunKlvEntryFlow(win, {
      parseKlvQueryTarget: () => ({ path: '/KLV', order: 'TIMESBK0227', comment: 'cmt_1', tab: '', requestId: '' }),
      fetch: async (_url, init) => {
        pilotBookHeaders.push({ ...(init?.headers || {}) });
        if (init?.headers?.['X-TT-Pilot-Persona'] === 'ctv') {
          return new Response(JSON.stringify({ ok: false, error: 'OPS_FORBIDDEN', activeDataEnv: 'pilot', pilotPersonaActive: 'ctv' }), { status: 403 });
        }
        return new Response(JSON.stringify({ ok: true, actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin' }, config: { activeDataEnv: 'pilot' } }), { status: 200 });
      },
      showKlvDeniedScreen: () => { throw new Error('Real Ops user (Book) must NOT be locked out on Pilot /KLV?order=...'); },
      openLazyOpsWorkspace: async (route, params, opts) => { openedPilotOrder = { route, params, opts }; }
    });
    await sbPilotBook.runKlvEntryFlow(sbPilotBook.fbUserState);
    assert.equal(pilotBookHeaders.length, 2, 'Must retry bootstrap exactly once after clearing stale Pilot CTV persona');
    assert.equal(pilotBookHeaders[0]['X-TT-Pilot-Persona'], 'ctv');
    assert.equal(pilotBookHeaders[1]['X-TT-Pilot-Persona'], undefined);
    assert.equal(win.sessionStorage.getItem('tt_ops_pilot_persona'), null);
    assert.equal(win.sessionStorage.getItem('tt_ops_pilot_test_mode'), null);
    assert.equal(openedPilotOrder.route, 'order-detail');
    assert.equal(openedPilotOrder.params.orderCode, 'TIMESBK0227');
    assert.equal(openedPilotOrder.params.commentId, 'cmt_1');

    // Item #12D: Real CTV on Pilot /KLV?order=... with stale ctv persona still gets 403 on retry -> denied screen (0 bypass)
    win.sessionStorage.setItem('tt_ops_pilot_persona', 'ctv');
    let realCtvDenied = null;
    const sbRealCtv = loadRunKlvEntryFlow(win, {
      fbUserState: { authBootDone: true, logged: true, email: 'real.ctv@gmail.com', getToken: async () => 'tok-ctv' },
      parseKlvQueryTarget: () => ({ path: '/KLV', order: 'TIMESBK0227', comment: '', tab: '', requestId: '' }),
      fetch: async () => new Response(JSON.stringify({ ok: false, error: 'OPS_FORBIDDEN', activeDataEnv: 'pilot' }), { status: 403 }),
      showKlvDeniedScreen: (info) => { realCtvDenied = info; },
      openLazyOpsWorkspace: async () => { throw new Error('Real CTV must NEVER enter OpsWorkspace'); }
    });
    await sbRealCtv.runKlvEntryFlow(sbRealCtv.fbUserState);
    assert.ok(realCtvDenied, 'Real CTV must still land on denied screen');
    assert.equal(realCtvDenied.isCtvPersona, false);

    // Item #12E: Intentional Pilot CTV persona on plain /KLV (no deep-link query params) shows CTV persona notice without auto-clearing
    win.sessionStorage.setItem('tt_ops_pilot_persona', 'ctv');
    let plainKlvCalls = 0;
    let plainKlvDenied = null;
    const sbPlainPilot = loadRunKlvEntryFlow(win, {
      parseKlvQueryTarget: () => ({ path: '/KLV', order: '', comment: '', tab: '', requestId: '' }),
      fetch: async () => {
        plainKlvCalls += 1;
        return new Response(JSON.stringify({ ok: false, error: 'OPS_FORBIDDEN', activeDataEnv: 'pilot', pilotPersonaActive: 'ctv' }), { status: 403 });
      },
      showKlvDeniedScreen: (info) => { plainKlvDenied = info; }
    });
    await sbPlainPilot.runKlvEntryFlow(sbPlainPilot.fbUserState);
    assert.equal(plainKlvCalls, 1, 'Plain /KLV without deep-link must keep intentional Pilot CTV simulation notice');
    assert.equal(plainKlvDenied?.isCtvPersona, true);
  } finally {
    try { await win.happyDOM.close(); } catch (_) {}
  }

  // Hygiene Gate: Zero Unicode Emoji & Zero External CDN across owned files
  for (const rel of [
    ['assets', 'pwa.js'],
    ['assets', 'pwa.css'],
    ['assets', 'prompt4.css'],
    ['assets', 'prompt4.js'],
    ['index.html'],
    ['catalog.html'],
    ['tests', 'v61198_ctv_rotation_version_hoisales.test.cjs']
  ]) {
    const content = readRepo(...rel);
    const label = rel.join('/');
    const emoji = content.match(STRICT_EMOJI_RE);
    assert.equal(emoji, null, `Unicode Emoji "${emoji?.[0]}" forbidden in ${label}`);
    if (label !== 'tests/v61198_ctv_rotation_version_hoisales.test.cjs') {
      const cdn = content.match(EXTERNAL_CDN_RE);
      assert.equal(cdn, null, `External CDN "${cdn?.[0]}" forbidden in ${label}`);
    }
  }
});
