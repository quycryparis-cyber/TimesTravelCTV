'use strict';

/**
 * Times Travel CTV v6.11.48 (Thẻ 32 — Fix F4 NET-05 Desktop & Chờ NET + F5 QR PNG Single OrderCode)
 * Verification suite:
 *   TC01: Hygiene (0 Unicode Emoji, 0 External CDN) & CSS NET-05 contract
 *         (position: absolute, min-width >= 540px, 3-col grid, 3-row max-height, Mobile .is-mobile intact)
 *   TC02: normalizeOrderHotelPricingResponse & reconcileLineNetWithMaster:
 *         - Reads ctvUnitVnd / netUnitVnd in nightlyBreakdown (supplierNetV4Engine parity)
 *         - Prioritizes perRoomCtvTotalVnd / perRoomNetTotalVnd over totalCtvVnd / totalNetVnd when roomsCount > 1
 *         - Treats 0 / <=0 as null (Chờ NET), NEVER 0đ
 *   TC03: F4 Quick Order Desktop (1366px) & Mobile (390px) E2E (Happy DOM):
 *         - Floating Desktop 3-col dropdown with long hotel/room names (ALBA WELLNESS VALLEY BY FUSION)
 *         - Missing / 0 NET shows "Chờ NET" (amber .tt-net-inline-dd-pending) & keeps NET input empty (never "0")
 *         - Selecting room fills exact per-night & stay totals without double-multiplication when qty > 1
 *         - Mobile 390px .is-mobile compact 2-col layout preserved 100%
 *   TC04: F5 -> v6.11.53 M07.5 OpsVietQr PNG Copy & Download:
 *         - buildQrFooterLines & renderOrderQrPngCanvas draw strictly 2 centered lines (line3 === ''):
 *           1) Số tiền: ... | Nội dung CK: ...
 *           2) Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.
 *         - Copy QR sends dual-MIME ClipboardItem({ 'image/png', 'text/plain': pure current orderCode }) with single-MIME image/png fallback
 *         - Order A -> Order B isolation + text/plain always sends open order's internal orderCode (ignores decorated res.memo, 0 "Tham chiếu")
 *         - Preserves EMVCo QR payload (amount + memo + CRC) & buildTransferCopyText intact
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

function patchCanvasForHappyDom(doc, drawnCalls = []) {
  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tagName) => {
    const el = origCreateEl(tagName);
    if (String(tagName).toLowerCase() === 'canvas') {
      el.getContext = () => ({
        fillStyle: '',
        font: '',
        textAlign: '',
        fillRect: () => {},
        fillText: (txt, x, y) => {
          drawnCalls.push({ text: String(txt), x, y });
        }
      });
      el.toBlob = (cb, type) => {
        cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: type || 'image/png' }));
      };
      el.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
    }
    return el;
  };
}

const SUP_ALBA = {
  supplierCode: 'KS_ALBA_HUE',
  name: 'ALBA WELLNESS VALLEY BY FUSION',
  supplierName: 'ALBA WELLNESS VALLEY BY FUSION',
  serviceType: 'hotel',
  region: 'Huế',
  bookingEmail: 'booking@alba.invalid',
  emailVerified: true,
  catalogProducts: []
};

function makeServerStyleAlbaHotelResponse({ roomsCount = 1 } = {}) {
  return {
    ok: true,
    nights: 2,
    roomsCount,
    rooms: [
      {
        roomKey: 'alba_dlx_dbl',
        productId: 'p_alba_1',
        roomName: 'Deluxe Double Garden View (ALBA WELLNESS VALLEY)',
        programName: 'HĐ 2027',
        standardGuests: 2,
        nights: 2,
        roomsCount,
        perRoomCtvTotalVnd: 4900000,
        perRoomNetTotalVnd: 4250000,
        totalCtvVnd: 4900000 * roomsCount,
        totalNetVnd: 4250000 * roomsCount,
        waitingCtv: false,
        waitingNet: false,
        nightlyBreakdown: [
          { date: '2027-02-19', dayType: 'weekday', dayTypeLabel: 'Ngày thường', ctvUnitVnd: 2200000, netUnitVnd: 1850000 },
          { date: '2027-02-20', dayType: 'weekend', dayTypeLabel: 'Cuối tuần', ctvUnitVnd: 2700000, netUnitVnd: 2400000 }
        ]
      },
      {
        roomKey: 'alba_bungalow_1br',
        productId: 'p_alba_2',
        roomName: 'Bungalow 1 Bedroom Hot Spring Villa',
        programName: 'HĐ 2027',
        standardGuests: 2,
        nights: 2,
        roomsCount,
        perRoomCtvTotalVnd: 8600000,
        perRoomNetTotalVnd: 0,
        totalCtvVnd: 8600000 * roomsCount,
        totalNetVnd: 0,
        waitingCtv: false,
        waitingNet: false,
        nightlyBreakdown: [
          { date: '2027-02-19', dayType: 'weekday', dayTypeLabel: 'Ngày thường', ctvUnitVnd: 4300000, netUnitVnd: 0 },
          { date: '2027-02-20', dayType: 'weekend', dayTypeLabel: 'Cuối tuần', ctvUnitVnd: 4300000, netUnitVnd: null }
        ]
      },
      {
        roomKey: 'alba_bungalow_2br',
        productId: 'p_alba_3',
        roomName: 'Bungalow 2 Bedroom Family Suite',
        programName: 'HĐ 2027',
        standardGuests: 4,
        nights: 2,
        roomsCount,
        perRoomCtvTotalVnd: 11200000,
        perRoomNetTotalVnd: 9600000,
        totalCtvVnd: 11200000 * roomsCount,
        totalNetVnd: 9600000 * roomsCount,
        nightlyBreakdown: [
          { date: '2027-02-19', dayType: 'weekday', dayTypeLabel: 'Ngày thường', ctvUnitVnd: 5600000, netUnitVnd: 4800000 },
          { date: '2027-02-20', dayType: 'weekend', dayTypeLabel: 'Cuối tuần', ctvUnitVnd: 5600000, netUnitVnd: 4800000 }
        ]
      },
      {
        roomKey: 'alba_presidential',
        productId: 'p_alba_4',
        roomName: 'Presidential Wellness Villa',
        programName: 'HĐ 2027',
        standardGuests: 4,
        nights: 2,
        roomsCount,
        perRoomCtvTotalVnd: 18000000,
        perRoomNetTotalVnd: 15500000,
        totalCtvVnd: 18000000 * roomsCount,
        totalNetVnd: 15500000 * roomsCount,
        nightlyBreakdown: [
          { date: '2027-02-19', dayType: 'weekday', dayTypeLabel: 'Ngày thường', ctvUnitVnd: 9000000, netUnitVnd: 7750000 },
          { date: '2027-02-20', dayType: 'weekend', dayTypeLabel: 'Cuối tuần', ctvUnitVnd: 9000000, netUnitVnd: 7750000 }
        ]
      }
    ]
  };
}

// ============================================================================
// TC01: Hygiene + CSS NET-05 Floating Desktop & Intact Mobile .is-mobile
// ============================================================================
test('v6.11.48 [F4/F5 TC01] Hygiene (0 Emoji, 0 CDN) & CSS NET-05 Desktop floating 3-col / 3-row max-height / Mobile .is-mobile intact', () => {
  const ownedFiles = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'assets/ops-workspace.css',
    'src/utils/OpsVietQr.js',
    'tests/v61148_t32_fix_f4_f5_net05_qr.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const css = read('assets/ops-workspace.css');

  // Desktop floating dropdown rule (:not(.is-mobile))
  const deskDdMatch = css.match(/#tt-ops-root\s+\.tt-net-inline-dd:not\(\.is-mobile\)\s*\{([^}]+)\}/);
  assert.ok(deskDdMatch, 'Desktop #tt-ops-root .tt-net-inline-dd:not(.is-mobile) block must exist');
  const deskDdBody = deskDdMatch[1];
  assert.match(deskDdBody, /position:\s*absolute;/, 'Desktop dropdown must float with position: absolute');
  assert.match(deskDdBody, /left:\s*0;/, 'Desktop dropdown must align left: 0 under room input');
  assert.match(deskDdBody, /top:\s*calc\(100%\s*\+\s*4px\);/, 'Desktop dropdown must anchor directly below input');
  assert.match(deskDdBody, /z-index:\s*60;/, 'Desktop dropdown must have z-index: 60');
  const minW = deskDdBody.match(/min-width:\s*(\d+)px;/);
  assert.ok(minW && Number(minW[1]) >= 540, `Desktop dropdown min-width must be >= 540px (got ${minW?.[1]})`);
  assert.match(deskDdBody, /width:\s*max\(100%,\s*580px\);/);
  assert.match(deskDdBody, /max-width:\s*min\(660px,\s*calc\(100vw\s*-\s*48px\)\);/);

  // 3-col header (#EBF5F0) & item grid + 3-row scrollable max-height
  const headMatch = css.match(/#tt-ops-root\s+\.tt-net-inline-dd-head\s*\{([^}]+)\}/);
  assert.ok(headMatch);
  assert.match(headMatch[1], /background:\s*#EBF5F0;/i);
  assert.match(headMatch[1], /grid-template-columns:\s*minmax\(240px,\s*1\.8fr\)\s+minmax\(120px,\s*1fr\)\s+minmax\(115px,\s*1fr\)\s+18px;/);

  const itemMatch = css.match(/#tt-ops-root\s+\.tt-net-inline-dd-item\s*\{([^}]+)\}/);
  assert.ok(itemMatch);
  assert.match(itemMatch[1], /grid-template-columns:\s*minmax\(240px,\s*1\.8fr\)\s+minmax\(120px,\s*1fr\)\s+minmax\(115px,\s*1fr\)\s+18px;/);

  const listMatch = css.match(/#tt-ops-root\s+\.tt-net-inline-dd-list\s*\{([^}]+)\}/);
  assert.ok(listMatch);
  const maxH = listMatch[1].match(/max-height:\s*(\d+)px;/);
  assert.ok(maxH && Number(maxH[1]) >= 180 && Number(maxH[1]) <= 200, `3-row list max-height should be 180..200px (got ${maxH?.[1]})`);
  assert.match(listMatch[1], /overflow-y:\s*auto;/);

  // Parent containers must NOT clip floating dropdown
  assert.match(css, /:where\(#tt-ops-root\)\s+\.ops-qv10-card[\s\S]*?overflow:\s*visible;/);

  // Mobile .is-mobile layout remains intact
  assert.match(css, /#tt-ops-root\s+\.tt-net-inline-dd\.is-mobile\s+\.tt-net-inline-dd-head\s*\{\s*display:\s*none;/);
  assert.match(css, /#tt-ops-root\s+\.tt-net-inline-dd\.is-mobile\s+\.tt-net-inline-dd-item\s*\{[\s\S]*?display:\s*flex;/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?#tt-ops-root\s+\.tt-net-inline-dd:not\(\.is-mobile\)\s*\{[\s\S]*?position:\s*relative;/);
});

// ============================================================================
// TC02: normalizeOrderHotelPricingResponse & reconcileLineNetWithMaster
// ============================================================================
test('v6.11.48 [F4 TC02] normalizeOrderHotelPricingResponse parses ctvUnitVnd/netUnitVnd, prioritizes perRoom totals (no roomsCount double-multiply), and converts 0 -> null (Chờ NET)', async () => {
  const { normalizeOrderHotelPricingResponse, reconcileLineNetWithMaster } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // 1) Server payload with ctvUnitVnd/netUnitVnd & roomsCount = 3 (totalCtvVnd = 3 * perRoomCtvTotalVnd)
  const norm = normalizeOrderHotelPricingResponse(makeServerStyleAlbaHotelResponse({ roomsCount: 3 }), { nights: 2 });
  assert.equal(norm.ok, true);
  assert.equal(norm.nights, 2);
  assert.equal(norm.rooms.length, 4);

  const dlx = norm.rooms.find((r) => r.roomId === 'alba_dlx_dbl');
  assert.ok(dlx);
  assert.equal(dlx.totalCtvVnd, 4900000, 'Must use per-room 2-night CTV total (4.900.000), NOT multiplied by 3 rooms');
  assert.equal(dlx.totalNetVnd, 4250000, 'Must use per-room 2-night NET total (4.250.000), NOT multiplied by 3 rooms');
  assert.equal(dlx.unitCtvPerNight, 2450000);
  assert.equal(dlx.unitNetPerNight, 2125000);
  assert.equal(dlx.waitingNet, false);
  assert.equal(dlx.nightlyBreakdown.length, 2);
  assert.equal(dlx.nightlyBreakdown[0].ctvVnd, 2200000);
  assert.equal(dlx.nightlyBreakdown[0].netVnd, 1850000);
  assert.equal(dlx.nightlyBreakdown[1].ctvVnd, 2700000);
  assert.equal(dlx.nightlyBreakdown[1].netVnd, 2400000);

  // 2) Room with netUnitVnd: 0 & perRoomNetTotalVnd: 0 MUST normalize to null (Chờ NET), NEVER 0!
  const bung = norm.rooms.find((r) => r.roomId === 'alba_bungalow_1br');
  assert.ok(bung);
  assert.equal(bung.totalCtvVnd, 8600000);
  assert.equal(bung.totalNetVnd, null, '0 NET must normalize to null (Chờ NET), NEVER 0');
  assert.equal(bung.unitNetPerNight, null, '0 unit NET must normalize to null');
  assert.equal(bung.waitingNet, true);
  assert.equal(bung.nightlyBreakdown[0].netVnd, null, '0 nightly netUnitVnd must normalize to null');

  // 3) Without nightlyBreakdown, prioritize perRoomCtvTotalVnd / perRoomNetTotalVnd over totalCtvVnd / totalNetVnd
  const normNoBd = normalizeOrderHotelPricingResponse({
    nights: 2,
    roomsCount: 4,
    rooms: [
      {
        roomKey: 'r_no_bd',
        roomName: 'Ocean Suite',
        perRoomCtvTotalVnd: 5000000,
        perRoomNetTotalVnd: 4000000,
        totalCtvVnd: 20000000,
        totalNetVnd: 16000000
      },
      {
        roomKey: 'r_zero_net',
        roomName: 'Zero Net Room',
        perRoomCtvTotalVnd: 5000000,
        perRoomNetTotalVnd: 0,
        totalCtvVnd: 20000000,
        totalNetVnd: 0
      }
    ]
  }, { nights: 2 });
  assert.equal(normNoBd.rooms[0].totalCtvVnd, 5000000);
  assert.equal(normNoBd.rooms[0].totalNetVnd, 4000000);
  assert.equal(normNoBd.rooms[1].totalNetVnd, null);
  assert.equal(normNoBd.rooms[1].waitingNet, true);

  // 4) reconcileLineNetWithMaster treats masterNetVnd = 0 as null (Chờ NET)
  const line = { unitNet: null, netManualOverride: false, netScopeKey: 'KS_ALBA_HUE|room1' };
  reconcileLineNetWithMaster(line, 0, 'KS_ALBA_HUE|room1', { isOrderLocked: false });
  assert.equal(line.masterNetVnd, null, '0 master NET must become null');
  assert.equal(line.unitNet, null, '0 master NET must NOT fill 0 into unitNet');
});

// ============================================================================
// TC03: F4 Quick Order Desktop (1366px) & Mobile (390px) E2E
// ============================================================================
test('v6.11.48 [F4 TC03] Quick Order Desktop 1366px: NET-05 dropdown, Chờ NET (never 0đ), exact multi-room math, Mobile 390px intact', async () => {
  // Part A: Desktop 1366px
  await withDom(1366, 860, async (win, doc) => {
    const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
    const host = doc.createElement('div');
    host.id = 'tt-ops-root';
    doc.body.appendChild(host);

    const dispose = renderOpsQuickOrderView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
      state: { suppliersCache: [SUP_ALBA] },
      client: {
        listSuppliers: async () => ({ suppliers: [SUP_ALBA] }),
        lookupOrderHotelPricingNet: async (params) => makeServerStyleAlbaHotelResponse({ roomsCount: params.roomsCount || 1 })
      },
      getHotelRoomTypes: async () => ({
        options: ['Deluxe Double Garden View (ALBA WELLNESS VALLEY)', 'Bungalow 1 Bedroom Hot Spring Villa'],
        hasCatalogRooms: true,
        loadError: false
      }),
      onToast() {}
    }, {
      orderType: 'BOOKING',
      supplier: SUP_ALBA,
      supplierCode: SUP_ALBA.supplierCode,
      supplierName: SUP_ALBA.name,
      checkIn: '2027-02-19',
      checkOut: '2027-02-21',
      roomLines: [{ roomName: '', qty: 2 }]
    });

    try {
      await tick(60);
      const roomInp = host.querySelector('[data-field="roomTypeSelect"]');
      assert.ok(roomInp, 'Room search input must exist');
      roomInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);

      const dd = host.querySelector('[data-net-inline-dd="hotel"]');
      assert.ok(dd && !dd.hidden, 'Desktop hotel NET dropdown must open');
      assert.equal(dd.classList.contains('is-mobile'), false, 'Desktop dropdown must NOT have .is-mobile');
      assert.ok(dd.closest('.tt-net-inline-dd-anchor'), 'Dropdown must sit inside .tt-net-inline-dd-anchor');

      const head = dd.querySelector('[data-net-dd-header="hotel"]');
      assert.ok(head.textContent.includes('Hạng phòng'));
      assert.ok(head.textContent.includes('Giá CTV / 2 đêm'));
      assert.ok(head.textContent.includes('NET / 2 đêm'));

      // Room with 0 NET shows "Chờ NET" in amber pending class, NEVER "0" or "0đ"
      const bungOpt = dd.querySelector('[data-net-dd-option="Bungalow 1 Bedroom Hot Spring Villa"]');
      assert.ok(bungOpt);
      const bungNetBtn = bungOpt.querySelector('.tt-net-inline-dd-net');
      assert.equal(bungNetBtn.textContent.trim(), 'Chờ NET');
      assert.equal(bungNetBtn.classList.contains('tt-net-inline-dd-pending'), true);
      assert.equal(/\b0đ\b/.test(bungOpt.textContent), false, 'Dropdown option must NEVER render 0đ');

      // Select room with Chờ NET -> unitNet input stays EMPTY ("") with placeholder "Chờ NET", never "0"
      bungOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(25);
      const netInputAfterPending = host.querySelector('[data-field="unitNet"]');
      assert.equal(netInputAfterPending.value, '', 'unitNet input must remain empty when NET is missing/0');
      assert.equal(netInputAfterPending.placeholder, 'Chờ NET');
      assert.equal(host.querySelector('[data-summary-payable-total]').textContent.trim(), 'Chờ NET');

      // Re-open dropdown and select Deluxe Double (2 rooms x 4.900.000 = 9.800.000 CTV, 2 x 4.250.000 = 8.500.000 NET)
      const roomInp2 = host.querySelector('[data-field="roomTypeSelect"]');
      roomInp2.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);
      const dlxOpt = host.querySelector('[data-net-dd-option="Deluxe Double Garden View (ALBA WELLNESS VALLEY)"]');
      assert.ok(dlxOpt);
      assert.equal(dlxOpt.querySelector('.tt-net-inline-dd-ctv').textContent.trim(), '4.900.000');
      assert.equal(dlxOpt.querySelector('.tt-net-inline-dd-net').textContent.trim(), '4.250.000');
      dlxOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(25);

      assert.equal(host.querySelector('[data-field="unitSell"]').value, '2.450.000');
      assert.equal(host.querySelector('[data-field="unitNet"]').value, '2.125.000');
      assert.equal(host.querySelector('[data-receivable-value]').textContent.trim(), '9.800.000đ');
      assert.equal(host.querySelector('[data-summary-payable-total]').textContent.trim(), '8.500.000đ');
      assert.equal(host.querySelector('[data-summary-profit-value]').textContent.trim(), 'Lợi nhuận 1.300.000đ');

      // Single-row Desktop controls remain intact
      const roomBox = host.querySelector('.ops-qv10-room-box.is-single-bed-row');
      assert.ok(roomBox, 'Desktop single-bed room row must remain intact');
      assert.ok(roomBox.querySelector('[data-field="roomQty"]'));
      assert.ok(roomBox.querySelector('[data-field="bedType"]'));
      assert.ok(roomBox.querySelector('[data-field="hasExtraBed"]'));
    } finally {
      dispose();
    }
  })();

  // Part B: Mobile 390px (.is-mobile intact)
  await withDom(390, 844, async (win, doc) => {
    const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
    const host = doc.createElement('div');
    host.id = 'tt-ops-root';
    doc.body.appendChild(host);

    const dispose = renderOpsQuickOrderView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
      state: { suppliersCache: [SUP_ALBA] },
      client: {
        listSuppliers: async () => ({ suppliers: [SUP_ALBA] }),
        lookupOrderHotelPricingNet: async () => makeServerStyleAlbaHotelResponse({ roomsCount: 1 })
      },
      getHotelRoomTypes: async () => ({ options: ['Bungalow 1 Bedroom Hot Spring Villa'], hasCatalogRooms: true, loadError: false }),
      onToast() {}
    }, {
      orderType: 'BOOKING',
      supplier: SUP_ALBA,
      supplierCode: SUP_ALBA.supplierCode,
      supplierName: SUP_ALBA.name,
      checkIn: '2027-02-19',
      checkOut: '2027-02-21',
      roomLines: [{ roomName: '', qty: 1 }]
    });

    try {
      await tick(60);
      host.querySelector('[data-field="roomTypeSelect"]').dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);
      const mobDd = host.querySelector('[data-net-inline-dd="hotel"]');
      assert.ok(mobDd && mobDd.classList.contains('is-mobile'), 'Mobile dropdown must keep .is-mobile');
      assert.equal(mobDd.querySelector('[data-net-dd-header]'), null, 'Mobile dropdown keeps 0 header');
      const bungMob = mobDd.querySelector('[data-net-dd-option="Bungalow 1 Bedroom Hot Spring Villa"]');
      assert.equal(bungMob.querySelector('[data-mobile-price="ctv"]').textContent.trim(), '8.600.000');
      assert.equal(bungMob.querySelector('[data-mobile-price="net"]').textContent.trim(), 'Chờ NET');
    } finally {
      dispose();
    }
  })();
});

// ============================================================================
// TC04: F5 -> v6.11.53 M07.5 OpsVietQr PNG 2-Line Footer + Dual-MIME text/plain=orderCode + Zero Cache Leakage
// ============================================================================
test('v6.11.48 [F5 TC04] OpsVietQr PNG Copy & Download draws strictly 2-line footer + Copy sends dual-MIME text/plain=open orderCode (0 "Tham chiếu", 0 stale cache)', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');

  // 1) buildQrFooterLines unit contract (strictly 2 lines in PNG, line3 === '')
  const footer = qrMod.buildQrFooterLines({ amount: 4900000, orderCode: ' timesbk2326 ' });
  assert.equal(footer.line1, 'Số tiền: 4.900.000đ | Nội dung CK: TIMESBK2326');
  assert.equal(footer.line2, 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.');
  assert.equal(footer.line3, '');

  // 2) Direct renderOrderQrPngCanvas check (non-pilot)
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const drawnCalls = [];
  patchCanvasForHappyDom(doc, drawnCalls);

  const builtPayload = qrMod.buildVietQrPayload({
    dataEnv: 'live',
    bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
    amount: 4900000,
    orderCode: 'TIMESBK2326',
    allowOverRemaining: true
  });
  assert.equal(builtPayload.ok, true);
  assert.equal(builtPayload.memo, 'TIMESBK2326');

  const directCanvas = qrMod.renderOrderQrPngCanvas({
    qrPayload: builtPayload.qrPayload,
    amount: 4900000,
    orderCode: 'TIMESBK2326',
    isPilotMock: false,
    doc
  });
  assert.ok(directCanvas);
  assert.deepEqual(drawnCalls.map((d) => d.text), [
    'Số tiền: 4.900.000đ | Nội dung CK: TIMESBK2326',
    'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
  ], 'PNG canvas MUST draw strictly 2-line footer (NO 3rd line)');
  assert.equal(drawnCalls.some((d) => /tham\s*chiếu/i.test(d.text)), false);

  // 3) Modal Order A -> Order B switch + Tingee returns different res.memo -> PNG keeps 2 lines and dual-MIME text/plain uses open orderCode ONLY!
  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const clipWrites = [];
  const clipTextWrites = [];
  class MockClipboardItem {
    constructor(items) {
      this.items = items;
    }
  }
  globalThis.ClipboardItem = MockClipboardItem;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        write: async (arr) => {
          const parsed = [];
          for (const item of arr) {
            assert.deepEqual(Object.keys(item.items).sort(), ['image/png', 'text/plain']);
            const blob = await item.items['image/png'];
            assert.equal(blob.type, 'image/png');
            const textBlob = await item.items['text/plain'];
            assert.equal(textBlob.type, 'text/plain');
            parsed.push({ text: await textBlob.text() });
          }
          clipWrites.push(parsed);
        },
        writeText: async (txt) => { clipTextWrites.push(txt); }
      }
    }
  });

  try {
    const mockOpsClient = {
      createTingeeDynamicQr: async (args) => {
        const built = qrMod.buildVietQrPayload({
          dataEnv: 'live',
          bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
          amount: args.amount,
          orderCode: args.orderCode,
          allowOverRemaining: true
        });
        return {
          ok: true,
          paymentIntentId: `int_${args.orderCode}`,
          billId: `QRD_${args.orderCode}`,
          amount: args.amount,
          // Simulate Tingee returning a decorated memo string distinct from internal orderCode
          memo: `TT-${args.orderCode}-EXTRA`,
          qrCode: built.qrPayload,
          qrCodeImage: '',
          tingeeEnv: 'uat',
          simulatedUat: true,
          status: 'PENDING_PAYMENT',
          companyAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT
        };
      }
    };

    // Open Order A (TIMESBK1111), generate & copy QR
    const modalA = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK1111', totalReceivable: 2000000, actualReceived: 0, remainingReceivable: 2000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);
    drawnCalls.length = 0;
    doc.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.deepEqual(drawnCalls.map((d) => d.text), [
      'Số tiền: 2.000.000đ | Nội dung CK: TT-TIMESBK1111-EXTRA',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ], 'Order A PNG must draw strictly 2 lines');
    assert.deepEqual(clipWrites[0], [{ text: 'TIMESBK1111' }], 'Order A text/plain must be pure TIMESBK1111');

    // Open Order B (TIMESBK2326) -> replaces Order A modal; copy & download MUST keep 2 PNG lines and text/plain = TIMESBK2326 (no Order A cache, no res.memo)
    const modalB = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK2326', totalReceivable: 3500000, actualReceived: 0, remainingReceivable: 3500000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);

    // Copy PNG check
    drawnCalls.length = 0;
    doc.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.equal(clipWrites.length, 2);
    assert.deepEqual(drawnCalls.map((d) => d.text), [
      'Số tiền: 3.500.000đ | Nội dung CK: TT-TIMESBK2326-EXTRA',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ], 'Order B Copy PNG must draw strictly 2 lines');
    assert.equal(drawnCalls.some((d) => d.text.includes('TIMESBK1111')), false, 'Zero stale Order A code');
    assert.deepEqual(clipWrites[1], [{ text: 'TIMESBK2326' }], 'text/plain must be strictly open orderCode, NOT decorated res.memo');
    assert.equal(drawnCalls.some((d) => /tham\s*chiếu/i.test(d.text)), false);

    // Download PNG check
    drawnCalls.length = 0;
    doc.querySelector('[data-qr-download-png="1"]').click();
    await tick(25);
    assert.deepEqual(drawnCalls.map((d) => d.text), [
      'Số tiền: 3.500.000đ | Nội dung CK: TT-TIMESBK2326-EXTRA',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ], 'Order B Download PNG must draw strictly 2 lines');

    // Copy transfer text button STILL intact with exact amount + orderCode
    doc.querySelector('[data-qr-copy-memo="1"]').click();
    await tick(30);
    assert.equal(clipTextWrites.length, 1);
    assert.ok(clipTextWrites[0].includes('Số tiền: 3.500.000đ'));
    assert.ok(clipTextWrites[0].includes('Nội dung CK: TIMESBK2326'));
    assert.ok(clipTextWrites[0].includes('Số tài khoản: 9991995119999'));

    modalA.close();
    modalB.close();
  } finally {
    if (origClipboardItem === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
});
