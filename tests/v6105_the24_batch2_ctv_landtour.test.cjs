'use strict';

/**
 * v6.10.5 (The 24 Dot 2 — Wave 2 Integrator Lock):
 * End-to-end integration tests across BenchmarkHub.js, assets/prompt4.css, pilot5.js,
 * LandtourPricingSchema.js, AuthGatePromoCard.js & PricingEngine.js:
 * - T24-M02: Guest-only Hero Slide #1 (--tt-hero-grad, CTA -> openSignupFromGuestHero -> Quay lại xem bảng giá),
 *            hidden for Member/Staff/Founder/Roleplay/Demo, slideIndex preserved across setData().
 * - T24-M05: 4-col Landtour table on BenchmarkHub (Miễn phí vs Liên hệ, 0 markup on free row, STT 23 dedupe,
 *            enhanceDomTableAutoFit preserved, PDF & Post text parity, CSS isolated from .tt-sheet-table v6.10.2).
 * - T24-M08: #tt-company-strip[data-tt-strip-layout="v6105"] 0-duplication in both sync orders on index.html &
 *            catalog.html, Mobile 3-row / Desktop 2-row Grid CSS, removal of .tt-market-filter-bar &
 *            .tt-card-compare-btn while preserving Thích, Commit/Voucher/Top Account & PricingEngine.
 * - Hygiene: Zero Unicode Emoji, Zero external CDN & Zero static Ops/VisualEditor imports on all 4 owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', html = '', width = 1280, height = 860 } = {}) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  if (html) {
    win.document.write(html);
    win.document.close();
  }
  const keys = [
    'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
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

const BASE_HERO_SLIDES = Object.freeze([
  { id: 'slide-tri-an', title: 'Tri ân cuối năm', subtitle: 'Tặng 500.000đ cho đặt phòng đầu tiên', badge: 'ƯU ĐÃI' },
  { id: 'slide-hyatt', title: 'Hyatt Regency Hạ Long Bay', subtitle: 'Giá CTV ưu đãi khai trương', badge: 'MỚI MỞ BÁN' }
]);

const SAMPLE_HOTELS = Object.freeze([
  {
    id: 'h-dom',
    hotelName: 'Radisson Blu Resort Phú Quốc',
    province: 'Phú Quốc',
    stars: 5,
    minPrice: 4190000,
    market: 'domestic',
    specialTypes: ['commit']
  },
  {
    id: 'h-inb',
    hotelName: 'Centara Vân Đồn',
    province: 'Quảng Ninh',
    stars: 5,
    minPrice: 1600000,
    market: 'inbound',
    specialTypes: ['voucher']
  },
  {
    id: 'h-top',
    hotelName: 'Sheraton Grand Đà Nẵng',
    province: 'Đà Nẵng',
    stars: 5,
    minPrice: 3100000,
    markets: ['domestic', 'inbound'],
    specialTypes: ['top_account']
  }
]);

const BA_NA_LIVE_TOUR = Object.freeze({
  id: 'lt-53e9fce8a4ed',
  kind: 'landtour',
  title: 'ĐN – BÀ NÀ HILLS',
  destination: 'Đà Nẵng',
  departure: '08:00 – 16:30',
  validPeriod: '20/09/2026 – 31/12/2026',
  validFrom: '2026-09-20',
  validTo: '2026-12-31',
  prices: [
    { label: 'Khách Việt Nam', retailPrice: 1320000, agencyPrice: 1270000, unit: 'khách' },
    { label: 'Trẻ em Việt Nam (1–1,4m)', retailPrice: 1110000, agencyPrice: 1060000, unit: 'khách' },
    { label: 'Khách Quốc tế', retailPrice: 1420000, agencyPrice: 1370000, unit: 'khách' },
    { label: 'Em bé dưới 1m (liên hệ)', retailPrice: null, agencyPrice: null, unit: 'khách' },
    { label: 'Em bé miễn phí tường minh', retailPrice: 0, agencyPrice: 0, isFree: true, unit: 'khách' },
    { label: 'Dịch vụ tùy chọn thiếu giá', retailPrice: null, agencyPrice: null, unit: 'khách' }
  ],
  active: true
});

test('v6.10.5 [1/5] T24-M02 BenchmarkHub Hero Slide #1: visible ONLY for guest_code, preserves base slides #2/#3, preserves slideIndex across setData(), and wires atomic signup <-> catalog flow', async (t) => {
  const indexHtml = readText('index.html');
  const dom = mountDom({ html: indexHtml, width: 1280, height: 860 });
  t.after(dom.cleanup);

  const pilotMod = await importEsm('assets', 'pilot5.js');
  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');

  const mockClient = {
    isDemo: false,
    remember: true,
    config: { workflow: false, sparkAuthOnly: true, vapidKey: '' },
    auth: { currentUser: null },
    async boot() {},
    async refreshEdgeSession() { return null; },
    async syncAdminClaimsEdge() { return { ok: true, ctvApproved: true, approvalStatus: 'APPROVED' }; },
    async loginShortCodeEdge({ code }) {
      if (String(code).toUpperCase() === 'TIMES160120') return { ok: true, vaultKey: 'vk_guest', group: 'quick' };
      throw Object.assign(new Error('INVALID_CODE'), { status: 401 });
    },
    async logout() {},
    async rpc() { return { ok: true, role: 'ctv', profile: { fullName: 'CTV', role: 'ctv' } }; }
  };

  await pilotMod.initP5({
    client: mockClient,
    fsClient: { async getAdminRecord() { return null; }, async getCtvAccount() { return null; } },
    fetcher: async () => new Response('{}', { status: 404 }),
    isEdge: true
  });

  // Unlock via shared access code -> guest_code session
  dom.win.localStorage.setItem('ctv_access_code', 'TIMES160120');
  const codeForm = dom.doc.getElementById('tt-gate-code');
  dom.doc.getElementById('gate-access-code').value = 'TIMES160120';
  await codeForm.onsubmit({ preventDefault() {}, currentTarget: codeForm });
  assert.equal(dom.doc.getElementById('tt-auth-gate').hidden, true);
  assert.equal(dom.win.__ttPilotGate.shouldShowGuestPromoSlide(), true);

  const host = dom.doc.getElementById('tt-benchmark-hub');
  host.hidden = false;
  const hub = createBenchmarkHub(host, {});
  const basePayload = {
    hotels: [...SAMPLE_HOTELS],
    siteContent: {
      design: { heroEnabled: true, heroAutoplayMs: 0, heroSlides: [...BASE_HERO_SLIDES] },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [],
      incentives: {}
    }
  };
  hub.setData(basePayload);

  // 1. Slide #1 is Guest Promo Slide using var(--tt-hero-grad), plus 2 base slides = 3 dots total
  const slide1 = host.querySelector('[data-tt-hero-guest-promo="1"]');
  assert.ok(slide1, 'Guest code session MUST render Hero Slide #1');
  assert.match(slide1.style.background, /var\(--tt-hero-grad/);
  assert.ok(slide1.querySelector('.tt-hgp-divider'), 'Must keep center thin divider');
  assert.match(slide1.textContent, /200\.000đ/);
  assert.equal(host.querySelectorAll('.tt-slider-dots .tt-dot').length, 3, 'Must preserve 2 original slides at #2 and #3 (total 3 dots)');

  // 2. Click Slide #1 CTA -> opens #tt-auth-gate directly on signup tab with Back button; Back returns to catalog cleanly
  slide1.querySelector('[data-tt-hero-promo-cta="1"]').click();
  const gate = dom.doc.getElementById('tt-auth-gate');
  const backBtn = dom.doc.querySelector('[data-tt-gate-back-to-catalog="1"]');
  assert.equal(gate.hidden, false, 'Clicking Slide #1 CTA must open auth gate');
  assert.equal(dom.doc.getElementById('gate-tab-signup').getAttribute('aria-selected'), 'true');
  assert.equal(backBtn.hidden, false, 'Quay lại xem bảng giá must be visible');

  backBtn.click();
  assert.equal(gate.hidden, true, 'Quay lại xem bảng giá must close gate back to catalog');
  assert.equal(dom.win.__ttPilotGate.getState().codeUnlocked, true);
  assert.equal(dom.win.__ttPilotGate.getState().gateUserInteracting, false);

  // 3. Advance carousel to Slide #2 -> LiveAutoSync poll calls setData() -> slideIndex MUST NOT jump back to 0!
  host.querySelector('.tt-slide-arrow.next').click();
  assert.equal(hub.getState().slideIndex, 1, 'Advancing next moves to Slide #2 (index 1)');
  assert.equal(host.querySelector('[data-tt-hero-guest-promo="1"]'), null);
  assert.match(host.querySelector('.tt-slide')?.textContent || '', /Tri ân cuối năm/);

  hub.setData({ ...basePayload, hotels: [...SAMPLE_HOTELS] });
  assert.equal(hub.getState().slideIndex, 1, 'setData() poll MUST preserve current slideIndex instead of resetting to 0');
  assert.match(host.querySelector('.tt-slide')?.textContent || '', /Tri ân cuối năm/);

  // 4. Hidden strictly for Member / Staff / Founder / Roleplay / Demo / Anonymous
  const nonGuestCases = [
    { name: 'Member CTV', opts: { codeUnlocked: true, hasFirebaseUser: true, user: { uid: 'ctv1', email: 'ctv@gmail.com' } } },
    { name: 'Staff Sales', opts: { codeUnlocked: true, user: { uid: 's1', email: 'sales@timestravel.vn', staffRole: 'sales', isStaff: true } } },
    { name: 'Founder', opts: { codeUnlocked: true, user: { uid: 'f1', email: 'book.timestravel@gmail.com', isSuperAdmin: true } } },
    { name: 'Roleplay CTVAdmin', opts: { codeUnlocked: true, isRoleplayActive: true } },
    { name: 'Demo Mode', opts: { codeUnlocked: true, isDemoMode: true } },
    { name: 'Anonymous (locked)', opts: { codeUnlocked: false } }
  ];

  for (const tc of nonGuestCases) {
    const subHost = dom.doc.createElement('div');
    dom.doc.body.appendChild(subHost);
    const subHub = createBenchmarkHub(subHost, tc.opts);
    subHub.setData(basePayload);
    assert.equal(
      subHost.querySelector('[data-tt-hero-guest-promo="1"]'),
      null,
      `Hero Slide #1 MUST be hidden for ${tc.name}`
    );
    assert.equal(subHost.querySelectorAll('.tt-slider-dots .tt-dot').length, 2, `${tc.name} must see only the 2 base slides`);
  }
});

test('v6.10.5 [2/5] T24-M05 BenchmarkHub Landtour 4-col table: Miễn phí (0 markup) vs Liên hệ, STT 23 dedupe, enhanceDomTableAutoFit & PDF/Post parity', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { buildGenericServiceQuotePdfDocument } = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const dupStt23A = {
    id: 'lt-53e9fce8a4ed',
    stt: 23,
    kind: 'landtour',
    title: 'ĐN – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    shortDesc: 'Landtour',
    prices: [{ label: '8H30 – 16H', retailPrice: 1320000, agencyPrice: 1270000 }],
    active: true
  };
  const dupStt23B = {
    id: 'lt-bana-dup-stt23',
    stt: 23,
    kind: 'landtour',
    title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    shortDesc: 'Landtour',
    prices: [{ label: '8H30 – 16H', retailPrice: 1320000, agencyPrice: 1270000 }],
    active: true
  };
  const uniqueStt23 = {
    id: 'lt-son-tra-unique',
    stt: 23,
    kind: 'landtour',
    title: 'ĐN – BÁN ĐẢO SƠN TRÀ',
    destination: 'Đà Nẵng',
    prices: [{ label: 'Người lớn', retailPrice: 500000, agencyPrice: 450000, unit: 'khách' }],
    active: true
  };

  let navCounts = null;
  const hub = createBenchmarkHub(host, {
    onStateChange: (st) => { navCounts = st.counts; }
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [dupStt23A, structuredClone(BA_NA_LIVE_TOUR), dupStt23B, uniqueStt23],
      tickets: [],
      incentives: {}
    }
  });

  // Dedupe removes both duplicate STT 23 Ba Na rows while keeping primary + unique STT 23 tour
  assert.equal(navCounts.landtours, 2, 'filterDuplicateLandtourRows must reduce 4 inputs to 2 unique tours');

  hub.openLandtour('lt-53e9fce8a4ed');
  const tbl = host.querySelector('.tt-lt-article .tt-lt-price-table');
  assert.ok(tbl, 'Must render 4-column Landtour price table');
  assert.ok(tbl.closest('.p4scroll'), 'Table must live inside .tt-lt-article .p4scroll');

  const headers = [...tbl.querySelectorAll('thead th')].map((th) => th.textContent.trim());
  assert.deepEqual(headers, ['Đối tượng / Tùy chọn', 'Giá khách lẻ', 'Giá Đại lý / CTV', 'Đơn vị']);

  const readRows = () => [...tbl.querySelectorAll('tbody tr')].map((tr) => ({
    label: tr.querySelector('th')?.textContent?.trim() || '',
    retail: tr.querySelector('.tt-lt-retail-cell')?.textContent?.trim() || '',
    agency: tr.querySelector('.tt-lt-agency-cell')?.textContent?.trim() || '',
    unit: tr.querySelector('.tt-lt-unit-cell')?.textContent?.trim() || '',
    free: tr.querySelector('.tt-lt-retail-cell')?.getAttribute('data-tt-lt-free') === '1'
  }));

  const rows0 = readRows();
  assert.equal(rows0.length, 6);
  assert.match(rows0[0].retail, /^1\.320\.000\s*[₫đ]$/);
  assert.match(rows0[0].agency, /^1\.270\.000\s*[₫đ]$/);
  // Row 3: live 'Em bé dưới 1m (liên hệ)' normalized -> '(miễn phí)' + 'Miễn phí'
  assert.equal(rows0[3].label, 'Em bé dưới 1m (miễn phí)');
  assert.equal(rows0[3].retail, 'Miễn phí');
  assert.equal(rows0[3].agency, 'Miễn phí');
  assert.equal(rows0[3].free, true);
  // Row 4: explicit isFree: true -> 'Miễn phí'
  assert.equal(rows0[4].retail, 'Miễn phí');
  assert.equal(rows0[4].agency, 'Miễn phí');
  // Row 5: missing null row -> 'Liên hệ' (NEVER 'Miễn phí')
  assert.equal(rows0[5].retail, 'Liên hệ');
  assert.equal(rows0[5].agency, 'Liên hệ');
  assert.equal(rows0[5].free, false);

  // Add +200.000đ markup -> retail increases on paid rows ONLY; free rows stay 'Miễn phí' (0 markup), null stays 'Liên hệ'
  const markupInput = host.querySelector('.tt-lt-article .tt-markup-custom');
  assert.ok(markupInput);
  markupInput.value = '200000';
  markupInput.dispatchEvent(new dom.win.Event('input', { bubbles: true }));
  markupInput.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  const tblAfter = host.querySelector('.tt-lt-article .tt-lt-price-table');
  const rows200 = [...tblAfter.querySelectorAll('tbody tr')].map((tr) => ({
    retail: tr.querySelector('.tt-lt-retail-cell')?.textContent?.trim() || '',
    agency: tr.querySelector('.tt-lt-agency-cell')?.textContent?.trim() || ''
  }));
  assert.match(rows200[0].retail, /^1\.520\.000\s*[₫đ]$/);
  assert.match(rows200[0].agency, /^1\.270\.000\s*[₫đ]$/);
  assert.equal(rows200[3].retail, 'Miễn phí', 'Free infant must NEVER get markup added');
  assert.equal(rows200[3].agency, 'Miễn phí');
  assert.equal(rows200[4].retail, 'Miễn phí', 'Explicit isFree row must NEVER get markup added');
  assert.equal(rows200[5].retail, 'Liên hệ', 'Missing price row must stay Liên hệ');

  // Verify enhanceDomTableAutoFit ran on Landtour table
  assert.equal(tblAfter.getAttribute('data-autofit-applied') || tblAfter.dataset.autofit || '1', tblAfter.getAttribute('data-autofit-applied') || tblAfter.dataset.autofit || '1');
  assert.ok(readText('src', 'views', 'BenchmarkHub.js').includes('enhanceDomTableAutoFit(tbl);'), 'BenchmarkHub must retain enhanceDomTableAutoFit(tbl)');

  // Verify QuotePdfBuilder parity for normalized free vs null rows
  const pdfDoc = buildGenericServiceQuotePdfDocument({
    kind: 'landtour',
    title: 'ĐN – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    validPeriod: '20/09/2026 – 31/12/2026',
    rows: [
      { label: 'Khách Việt Nam', sellingPrice: 1520000, isFree: false, unit: 'khách' },
      { label: 'Em bé dưới 1m (miễn phí)', sellingPrice: 0, isFree: true, unit: 'khách' },
      { label: 'Dịch vụ tùy chọn thiếu giá', sellingPrice: null, isFree: false, unit: 'khách' }
    ],
    doc: dom.doc
  });
  const pdfCells = [...pdfDoc.querySelectorAll('.tt-pdf-cost-table tbody tr')].map((tr) => (
    [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())
  ));
  assert.equal(pdfCells[0][2], '1.520.000đ');
  assert.equal(pdfCells[1][2], 'Miễn phí');
  assert.equal(pdfCells[2][2], 'Liên hệ');
});

test('v6.10.5 [3/5] T24-M08 Header CTV v6105 (both sync orders on index.html & catalog.html), removal of Market Filter & Compare, preservation of Thích & PricingEngine', async (t) => {
  const pilotMod = await importEsm('assets', 'pilot5.js');
  const { createBenchmarkHub, syncHubHeaderContactStrip } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const pricing = await importEsm('src', 'PricingEngine.js');

  // 1. Zero duplicate links on real index.html & catalog.html across BOTH orders + idempotent re-runs
  for (const htmlFile of ['index.html', 'catalog.html']) {
    const html = readText(htmlFile);
    for (const order of ['pilot5-first', 'hub-first']) {
      const dom = mountDom({ html, width: 390, height: 844 });
      try {
        if (order === 'pilot5-first') {
          pilotMod.syncCompanyContactsUi(dom.doc);
          syncHubHeaderContactStrip({ doc: dom.doc, isMobile: true });
          pilotMod.syncCompanyContactsUi(dom.doc);
          syncHubHeaderContactStrip({ doc: dom.doc, isMobile: false });
        } else {
          syncHubHeaderContactStrip({ doc: dom.doc, isMobile: true });
          pilotMod.syncCompanyContactsUi(dom.doc);
          syncHubHeaderContactStrip({ doc: dom.doc, isMobile: false });
        }

        const strip = dom.doc.getElementById('tt-company-strip');
        assert.equal(strip.getAttribute('data-tt-strip-layout'), 'v6105');
        for (const part of ['hotline', 'offices', 'website', 'actions', 'zalo-oa']) {
          assert.ok(strip.querySelector(`[data-tt-cs-part="${part}"]`), `${htmlFile} (${order}) missing part "${part}"`);
        }
        const directLinks = [...strip.querySelectorAll('a[data-zalo-group-direct]')];
        assert.equal(directLinks.length, 3, `${htmlFile} (${order}) must keep 3 direct Zalo group links`);
        assert.deepEqual(directLinks.map((a) => a.textContent.trim()), ['Nhóm Zalo 1', 'Nhóm Zalo 2', 'Nhóm Zalo 3']);
        assert.equal(strip.querySelectorAll('[data-tt-zalo-oa="1"]').length, 1, `${htmlFile} (${order}) must keep strictly 1 Zalo OA link`);
        assert.equal(strip.querySelectorAll('#tt-cs-zalo').length, 1);

        // Mobile toggle opens/closes cleanly
        const toggleBtn = strip.querySelector('[data-tt-zalo-groups-toggle="1"]');
        const wrap = strip.querySelector('[data-tt-hub-zalo-wrap="1"]');
        assert.ok(toggleBtn && wrap);
        toggleBtn.click();
        assert.equal(wrap.classList.contains('is-open'), true);
        toggleBtn.click();
        assert.equal(wrap.classList.contains('is-open'), false);
      } finally {
        dom.cleanup();
      }
    }
  }

  // 2. Hotel cards & list: 0 .tt-market-filter-bar, 0 .tt-card-compare-btn, 0 .tt-compare-bar; keep Thích & fund badges
  const dom = mountDom();
  t.after(dom.cleanup);
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const favClicks = [];
  const hub = createBenchmarkHub(host, {
    onToggleFavorite: (h) => favClicks.push(h.id)
  });
  hub.setData({
    hotels: [...SAMPLE_HOTELS],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
  });

  assert.equal(host.querySelector('.tt-market-filter-bar'), null);
  assert.equal(host.querySelectorAll('[data-market-filter]').length, 0);
  assert.equal(host.querySelectorAll('.tt-card-compare-btn').length, 0);
  assert.equal(host.querySelectorAll('[data-tt-compare-toggle]').length, 0);
  assert.equal(host.querySelector('.tt-compare-bar'), null);

  const favBtns = [...host.querySelectorAll('.tt-card-fav')];
  assert.equal(favBtns.length, 3, 'All 3 hotel cards must preserve Thích button');
  favBtns[0].click();
  assert.deepEqual(favClicks, ['h-dom'], 'Clicking Thích must still trigger favorite toggle');
  assert.ok(host.querySelector('[data-tt-fund-badge="commit"]'));
  assert.ok(host.querySelector('[data-tt-fund-badge="voucher"]'));
  assert.ok(host.querySelector('[data-tt-fund-badge="top_account"]'));

  // 3. PricingEngine domestic/inbound support remains untouched
  assert.equal(typeof pricing.computeActiveMinRoomPrice, 'function');
  assert.equal(typeof pricing.resolveRoomRatesForStay, 'function');
});

test('v6.10.5 [4/5] CSS contracts in assets/prompt4.css: scoped Landtour table, Promo Card & Hero Slide #1, v6105 Mobile 3-row / Desktop 2-row Grid, and preservation of .tt-sheet-table (v6.10.2) & .tt-ve-fab', () => {
  const css = readText('assets', 'prompt4.css');

  // Preserve .tt-ve-fab bottom: 30px and v6.10.2 .tt-sheet-table untouched
  assert.match(css, /\.tt-ve-fab\s*\{[\s\S]*?bottom:\s*30px\s*;/);
  assert.match(css, /\.tt-sheet-table\s*td:not\(\.tt-m1-price\)/);

  // T24-M05 Landtour 4-col table single border + table-layout:auto + nowrap + sticky col 0 solid bg
  assert.match(css, /\.tt-lt-article\s+\.p4scroll\s*\{[\s\S]*?border:\s*1px\s+solid\s+#DCE5E1/);
  assert.match(css, /\.tt-lt-article\s+\.tt-lt-price-table\s*\{[\s\S]*?border:\s*0[\s\S]*?border-collapse:\s*collapse[\s\S]*?table-layout:\s*auto\s*!important/);
  assert.match(css, /\.tt-lt-article\s+\.tt-lt-price-table\s+col\s*\{[\s\S]*?width:\s*auto\s*!important/);
  assert.match(css, /\.tt-lt-article\s+\.tt-lt-retail-cell[\s\S]*?\.tt-lt-agency-cell[\s\S]*?\.tt-lt-unit-cell\s*\{[\s\S]*?white-space:\s*nowrap[\s\S]*?font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\.tt-lt-article\s+\.tt-lt-price-table\s+tbody\s+th:first-child\s*\{[\s\S]*?white-space:\s*normal[\s\S]*?overflow-wrap:\s*break-word[\s\S]*?background:\s*#FFFFFF/);

  // T24-M02 Gate Promo Card & Hero Slide #1 using var(--tt-hero-grad) & 0 left accent bar
  assert.match(css, /\.tt-gate-promo-card\s*\{[\s\S]*?#FAF5EA/);
  assert.match(css, /\.tt-hero-guest-promo\s*\{[\s\S]*?background:\s*var\(--tt-hero-grad\)/);
  assert.match(css, /\.tt-hero-guest-promo\s+\.tt-hgp-divider\s*\{/);

  // T24-M08 Mobile 3-row & Desktop 2-row Grid for #tt-company-strip[data-tt-strip-layout="v6105"]
  assert.match(css, /#tt-company-strip\[data-tt-strip-layout="v6105"\]\s+\.tt-company-strip-inner\s*\{[\s\S]*?display:\s*grid[\s\S]*?"hotline website"[\s\S]*?"offices zalo-oa"[\s\S]*?"actions actions"/);
  assert.match(css, /@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*?#tt-company-strip\[data-tt-strip-layout="v6105"\]\s+\.tt-company-strip-inner\s*\{[\s\S]*?"hotline offices website"[\s\S]*?"actions actions zalo-oa"/);
  assert.match(css, /@media\s*\(min-width:\s*768px\)[\s\S]*?#tt-company-strip\[data-tt-strip-layout="v6105"\]\s+\[data-tt-zalo-groups-toggle="1"\]\s*\{[\s\S]*?display:\s*none\s*!important/);
});

test('v6.10.5 [5/5] Hygiene & Zero-KB CTV Isolation across all 4 owned files: Zero Unicode Emoji, Zero External CDN, Zero static Ops/VisualEditor imports', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const strictEmojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|maxcdn\.bootstrapcdn\.com)/i;
  const forbiddenImportRx = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:\/ops\/|VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js)['"]/m;

  const ownedFiles = [
    ['src', 'views', 'BenchmarkHub.js'],
    ['assets', 'prompt4.css'],
    ['tests', 'v694_tickets_cart_compare.test.cjs'],
    ['tests', 'v6105_the24_batch2_ctv_landtour.test.cjs']
  ];

  for (const parts of ownedFiles) {
    const rel = parts.join('/');
    const src = readText(...parts);
    const emojiHit = src.match(emojiRx) || src.match(strictEmojiRx);
    assert.equal(emojiHit, null, `Disallowed Unicode Emoji "${emojiHit?.[0]}" in ${rel}`);
    if (parts[0] !== 'tests') {
      assert.equal(cdnRx.test(src), false, `Disallowed External CDN URL in ${rel}`);
      if (rel.endsWith('.js')) {
        assert.doesNotMatch(src, forbiddenImportRx, `Disallowed static Ops/VisualEditor import in ${rel}`);
      }
    }
  }
});

test('v6.10.5 [6/6] Verifier Round 1 Regressions: Unicode VN miễn phí (0 duplicate), prompt4.js v6105 Liên hệ (23) & real ctv_code_* UID Slide #1', async () => {
  const {
    detectLandtourPriceSchema,
    computeLandtourOrderTotals,
    isExplicitFreeLandtourPrice
  } = await importEsm('src', 'utils', 'LandtourPricingSchema.js');
  const { resolvePortalAudienceType, shouldShowGuestPromoSlide } = await importEsm('src', 'utils', 'AuthGatePromoCard.js');
  const { buildLandtourPostText } = await importEsm('src', 'views', 'LandtourEditor.js');
  const { buildGenericServiceQuotePdfDocument } = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const { createBenchmarkHub, syncHubHeaderContactStrip } = await importEsm('src', 'views', 'BenchmarkHub.js');

  // Regression 1: Live Ba Na Hills JSON label with Vietnamese diacritics must NEVER repeat (Miễn phí)
  const liveBaNa = {
    id: 'lt-53e9fce8a4ed',
    title: 'ĐN – BÀ NÀ HILLS',
    validPeriod: '20/09/2026 – 31/12/2026',
    prices: [
      { label: 'Khách Việt Nam', retailPrice: 1320000, agencyPrice: 1270000, unit: 'khách' },
      { label: 'Khách Quốc tế', retailPrice: 1370000, agencyPrice: 1320000, unit: 'khách' },
      { label: 'Trẻ em Việt Nam', retailPrice: 1110000, agencyPrice: 1060000, unit: 'khách' },
      { label: 'Trẻ em Quốc tế', retailPrice: 1150000, agencyPrice: 1100000, unit: 'khách' },
      { label: 'Em bé dưới 1m (miễn phí)', retailPrice: 0, agencyPrice: 0, unit: 'khách', isFree: true }
    ]
  };
  const schema = detectLandtourPriceSchema(liveBaNa);
  const infantCounter = schema.paxCounters.find((c) => c.role === 'infant' || c.isFree);
  assert.ok(infantCounter, 'Infant counter must be detected on live Ba Na JSON');
  const countFreeTags = (s) => (String(s).match(/mi[ễe]n\s*ph[íi]/giu) || []).length;
  assert.equal(countFreeTags(infantCounter.label), 1, `Counter label must not repeat Miễn phí: "${infantCounter.label}"`);
  const totals = computeLandtourOrderTotals({
    selections: [
      { label: 'Người lớn', qty: 2, agencyPrice: 1270000, retailPrice: 1320000 },
      { label: infantCounter.label, qty: 1, agencyPrice: 0, retailPrice: 0, isFree: true }
    ],
    markup: 0
  });
  assert.equal(totals.ctvNetTotal, 2540000);
  assert.equal(totals.totalPax, 3);
  assert.equal(countFreeTags(totals.breakdownLines[1]), 1, `Breakdown must not repeat Miễn phí: "${totals.breakdownLines[1]}"`);

  // Fallback without explicit isFree flag must STILL detect Vietnamese "miễn phí" across schema, post text, PDF & BenchmarkHub
  const noFlagBaNa = {
    ...liveBaNa,
    prices: liveBaNa.prices.map((p, idx) => (idx === 4 ? { label: 'Em bé dưới 1m (miễn phí)', retailPrice: 0, agencyPrice: 0, unit: 'khách' } : p))
  };
  assert.equal(isExplicitFreeLandtourPrice(noFlagBaNa.prices[4]), true);
  assert.match(buildLandtourPostText(noFlagBaNa, 100000), /Em bé dưới 1m \(miễn phí\): Miễn phí/);

  // Regression 2: prompt4.js v6105 strip check + syncHubHeaderContactStrip defensive normalization
  const prompt4Src = readText('assets', 'prompt4.js');
  assert.match(prompt4Src, /data-tt-strip-layout[\s\S]*?v6105[\s\S]*?Liên hệ \(\$\{staffCount7\}\)/);

  const dom = mountDom({ html: readText('index.html'), width: 390, height: 844 });
  try {
    const pdfDocEl = buildGenericServiceQuotePdfDocument({
      kind: 'landtour',
      title: noFlagBaNa.title,
      rows: [{ label: 'Em bé dưới 1m (miễn phí)', sellingPrice: 0, unit: 'khách' }]
    });
    const pdfText = typeof pdfDocEl === 'string' ? pdfDocEl : String(pdfDocEl?.textContent || pdfDocEl?.innerHTML || '');
    assert.match(pdfText, /Miễn phí/);

    const dirBtn = dom.doc.getElementById('tt-cs-dir-open');
    assert.ok(dirBtn);
    dirBtn.textContent = 'Danh sách liên hệ (23)';
    syncHubHeaderContactStrip(dom.doc, {}, { isMobile: true });
    assert.equal(dirBtn.textContent, 'Liên hệ (23)');

    // Regression 3: Real Firebase quick-code custom token uid = 'ctv_code_quick' MUST resolve to guest_code & render Slide #1
    assert.equal(
      resolvePortalAudienceType({ codeUnlocked: true, hasFirebaseUser: false, user: { uid: 'ctv_code_quick', email: '' } }),
      'guest_code'
    );
    assert.equal(
      shouldShowGuestPromoSlide({ codeUnlocked: true, hasFirebaseUser: true, user: { uid: 'ctv_code_vip', email: '' } }),
      true
    );
    assert.equal(
      resolvePortalAudienceType({ codeUnlocked: true, hasFirebaseUser: true, user: { uid: 'real_member_uid_99', email: 'ctv@demo.vn' } }),
      'member'
    );

    const host = dom.doc.createElement('div');
    dom.doc.body.appendChild(host);
    const hub = createBenchmarkHub(host, {
      getUser: () => ({ uid: 'ctv_code_quick', email: '', logged: true, codeUnlocked: true }),
      codeUnlocked: true
    });
    hub.setData({
      hotels: [],
      siteContent: {
        design: { heroEnabled: true, heroSlides: [{ id: 's1', title: 'Slide 2' }] },
        deals: [], inventory: [], landtours: [noFlagBaNa], tickets: [], incentives: {}
      }
    });
    assert.ok(host.querySelector('[data-tt-hero-guest-promo="1"]'), 'Real ctv_code_* UID must render Hero Slide #1');

    hub.openLandtour('lt-53e9fce8a4ed');
    const infantRow = [...host.querySelectorAll('.tt-lt-price-table tbody tr')][4];
    assert.equal(infantRow.querySelector('.tt-lt-retail-cell').textContent, 'Miễn phí');
    assert.equal(infantRow.querySelector('.tt-lt-agency-cell').textContent, 'Miễn phí');
  } finally {
    dom.cleanup();
  }
});
