'use strict';

/**
 * v6.11.34 (Thẻ 31 — Batch 1/2 w1-ctv-loyalty-combo):
 * - M04: Cổng CTV 2 nút chính (Góc làm việc & Đơn hàng), thanh 5 mục ngang có icon riêng,
 *   1 danh sách gộp Yêu cầu + Đơn hàng (4 tab lọc, placeholder GIA/HT/BS, accordion tại chỗ,
 *   cập nhật TIMESBK ngay trên dòng GIA gốc 0 nhân đôi, ẩn mã kỹ thuật ORD_/TT-, cô lập CTV).
 * - M05: Điểm & Hạng 3 tầng + bảng Đặc quyền thành viên 2027 trực tiếp trên trang
 *   (0/200/1.000, 5/6/7đ, 50k/100k/200k, Platinum 1 lần "Sắp ra mắt", ghi chú 01/01/2027,
 *   giữ outside_web Loyalty, sửa 50.000/100.000/150.000/200.000đ, grid responsive).
 * - M06: Tính combo Safari iPhone (0 <label> bọc ô tiền, font-size >= 16px mobile,
 *   0 double-blur, giữ activeElement + scrollY khi gõ/xóa liên tục trên mọi ô tiền,
 *   chặn .tt-combo-k3-title-btn tự focus xuống Cộng lãi/NL).
 * - Hygiene: 0 Unicode Emoji, 0 CDN, 0 static import ops/VisualEditor/LoyaltyAdminPanel.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readSrc = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

async function withDom(url = 'https://ctv.timestravel.vn/#hub', width = 390, height = 844, fn) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  let curScrollY = 240;
  let curScrollX = 0;
  Object.defineProperty(win, 'scrollY', { get: () => curScrollY, configurable: true });
  Object.defineProperty(win, 'scrollX', { get: () => curScrollX, configurable: true });
  win.scrollTo = (x, y) => {
    curScrollX = Number(x) || 0;
    curScrollY = Number(y) || 0;
  };

  const keys = [
    'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  for (const k of keys) {
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : win[k],
      configurable: true,
      writable: true
    });
  }

  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    return await fn({
      win,
      doc: win.document,
      host,
      getScrollY: () => curScrollY,
      setScrollY: (v) => { curScrollY = v; }
    });
  } finally {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  }
}

test('T31-M04 [1/5] CTV Header 2 buttons (Góc làm việc + Đơn hàng) & 5 horizontal icon tabs (0 sidebar, 0 6th Yêu cầu tab)', async () => {
  const html = readSrc('index.html');
  const css = readSrc('assets', 'prompt4.css');
  const p4 = readSrc('assets', 'prompt4.js');

  assert.match(html, /id="tt-hdr-workspace-btn"[^>]*>Góc làm việc<\/button>/);
  assert.match(html, /id="tt-hdr-orders-btn"[^>]*>Đơn hàng<\/button>/);
  assert.match(p4, /tt-hdr-workspace-btn/);
  assert.match(p4, /syncCtvHeaderActive/);
  assert.match(css, /#tt-hdr-workspace-btn[\s\S]{0,80}#tt-hdr-orders-btn[\s\S]{0,40}display:\s*none/i, 'Mobile header hides Góc làm việc & Đơn hàng so brand wordmark & slogan stay on 1 line; both remain in Menu drawer & Desktop header');

  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  await withDom('https://ctv.timestravel.vn/#hub', 1280, 900, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'orders',
      bookings: [],
      remoteRequests: []
    });

    const navBtns = [...host.querySelectorAll('[data-ctv-hub-shortcuts="1"] [data-ctv-hub-tab]')];
    assert.equal(navBtns.length, 5, 'M04 MUST have exactly 5 horizontal tabs');
    assert.deepEqual(
      navBtns.map((b) => b.getAttribute('data-ctv-hub-tab')),
      ['orders', 'quotes', 'rewards', 'favorites', 'matched']
    );
    assert.deepEqual(
      navBtns.map((b) => b.querySelector('.tt-hub-shortcut-lbl').textContent.trim()),
      ['Đơn hàng', 'Báo giá đã lưu', 'Điểm & Hạng', 'KS yêu thích', 'Sản phẩm phù hợp']
    );
    for (const b of navBtns) {
      assert.ok(b.querySelector('svg'), 'Each of the 5 horizontal tabs must have its own SVG icon');
    }
    assert.ok(host.querySelector('[data-ctv-send-request-btn="1"]'), 'Prominent Gửi yêu cầu CTA must exist');
  });
});

test('T31-M04 [2/5] Unified Orders+Requests list: 4 filter tabs, GIA/HT/BS search placeholder, 0 duplicate row on GIA->TIMESBK, hidden ORD_/TT-, inline accordion & CTV isolation', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');

  await withDom('https://ctv.timestravel.vn/#hub', 390, 844, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'orders',
      user: { uid: 'ctv-me', email: 'me@ctv.vn' },
      bookings: [
        {
          orderId: 'ORD_99887766-1111-2222-3333-444455556666',
          orderCode: 'TIMESBK0127',
          sourceRequestCode: 'GIA0001',
          sourceRequestId: 'req-gia-1',
          hotelName: 'Shilla Monogram Đà Nẵng',
          stayDates: '29 – 31/12/2026',
          rooms: 2,
          nights: 2,
          totalReceivable: 15800000,
          assignedSalesName: 'Mai Anh',
          status: 'Đã tạo đơn',
          ctvUid: 'ctv-me',
          ctvEmail: 'me@ctv.vn',
          createdAt: '2026-12-26T09:00:00Z'
        },
        {
          orderId: 'ord-other-ctv',
          orderCode: 'TIMESBK9999',
          hotelName: 'Other CTV Secret Hotel',
          ctvUid: 'ctv-other',
          ctvEmail: 'other@ctv.vn',
          createdAt: '2026-12-27T09:00:00Z'
        }
      ],
      remoteRequests: [
        {
          id: 'req-gia-1',
          requestId: 'ORD_99887766-1111-2222-3333-444455556666',
          shortCode: 'GIA0001',
          linkedOrderCode: 'TIMESBK0127',
          hotelName: 'Shilla Monogram Đà Nẵng',
          status: 'Đã tạo đơn',
          ctvUid: 'ctv-me',
          ctvEmail: 'me@ctv.vn',
          createdAt: '2026-12-26T08:00:00Z'
        },
        {
          id: 'req-gia-2',
          requestId: 'ORD_0B483B49-B913-486F-AE27-DB0F005C4F69',
          shortCode: 'GIA0002',
          hotelName: 'Vé cáp treo Fansipan',
          subtitle: 'Sun World Fansipan Legend · 2 vé',
          estimatedTotal: 1328000,
          status: 'Mới nhận',
          ctvUid: 'ctv-me',
          ctvEmail: 'me@ctv.vn',
          items: [
            { name: 'Cáp treo khứ hồi · Người lớn', qtyLabel: '1 vé', amount: 802000 },
            { name: 'Cáp treo khứ hồi · Trẻ em', qtyLabel: '1 vé', amount: 526000 }
          ],
          createdAt: '2026-12-25T10:00:00Z'
        },
        {
          id: 'req-ht-1',
          legacyRequestId: 'TT-07B387',
          shortCode: 'HT0001',
          hotelName: 'Hỗ trợ mở album ảnh',
          status: 'Đã hủy',
          ctvUid: 'ctv-me',
          ctvEmail: 'me@ctv.vn',
          createdAt: '2026-12-24T10:00:00Z'
        }
      ]
    });

    // 4 filter pills
    const pills = [...host.querySelectorAll('[data-ctv-orders-filters="1"] button')];
    assert.deepEqual(pills.map((b) => b.textContent.trim()), ['Tất cả', 'Yêu cầu', 'Đã tạo đơn', 'Đã hủy']);

    // Search placeholder exact GIA/HT/BS (0 REQ)
    const searchInp = host.querySelector('[data-ctv-orders-search="1"]');
    assert.equal(searchInp.placeholder, 'Tìm mã đơn, mã GIA/HT/BS, dịch vụ');
    assert.doesNotMatch(searchInp.placeholder, /\bREQ\b/);

    // Total visible rows = 3 (GIA0001+TIMESBK0127 merged into 1 row, GIA0002, HT0001; other CTV filtered out!)
    const rows = [...host.querySelectorAll('[data-ctv-order-row="1"]')];
    assert.equal(rows.length, 3, 'GIA0001 + TIMESBK0127 MUST merge into 1 row and exclude other CTV orders');
    assert.doesNotMatch(host.textContent, /Other CTV Secret Hotel/);
    assert.doesNotMatch(host.textContent, /ORD_0B483B49|TT-07B387/, 'Hidden technical IDs ORD_/TT- must NOT leak into visible row');

    // Merged row shows TIMESBK0127 as primary and keeps GIA0001 reference
    const mergedRow = rows.find((r) => r.getAttribute('data-order-code') === 'TIMESBK0127');
    assert.ok(mergedRow);
    assert.equal(mergedRow.querySelector('[data-ctv-primary-code]').textContent.trim(), 'TIMESBK0127');
    assert.match(mergedRow.querySelector('[data-ctv-ref-request-code]').textContent, /GIA0001/);

    // Searching by GIA0001 still finds the TIMESBK0127 row!
    searchInp.value = 'GIA0001';
    searchInp.oninput();
    const foundByGia = [...host.querySelectorAll('[data-ctv-order-row="1"]')];
    assert.equal(foundByGia.length, 1);
    assert.equal(foundByGia[0].getAttribute('data-order-code'), 'TIMESBK0127');

    // Clear search -> filter tabs work cleanly
    searchInp.value = '';
    searchInp.oninput();
    host.querySelector('[data-ctv-orders-filter="request"]').click();
    assert.equal(host.querySelectorAll('[data-ctv-order-row="1"]').length, 1);
    assert.equal(host.querySelector('[data-ctv-order-row="1"]').getAttribute('data-request-code'), 'GIA0002');

    // Accordion expands inline right under the row (no page navigation)
    const reqRow = host.querySelector('[data-ctv-order-row="1"]');
    const detailEl = reqRow.querySelector('[data-ctv-order-detail="1"]');
    const toggleBtn = reqRow.querySelector('[data-ctv-order-toggle="1"]');
    assert.equal(detailEl.hidden, true);
    assert.match(toggleBtn.textContent, /Chi tiết/);
    toggleBtn.click();
    assert.equal(detailEl.hidden, false);
    assert.match(toggleBtn.textContent, /Thu gọn/);
    assert.match(detailEl.textContent, /802\.000đ/);

    host.querySelector('[data-ctv-orders-filter="created"]').click();
    assert.equal(host.querySelectorAll('[data-ctv-order-row="1"]').length, 1);
    host.querySelector('[data-ctv-orders-filter="cancelled"]').click();
    assert.equal(host.querySelectorAll('[data-ctv-order-row="1"]').length, 1);
    assert.equal(host.querySelector('[data-ctv-order-row="1"]').getAttribute('data-request-code'), 'HT0001');
  });
});

test('T31-M05 [3/5] Điểm & Hạng: direct 2027 Đặc quyền thành viên table + 01/01/2027 note, 50.000/100.000/150.000/200.000đ fix, 0 duplicate "Sắp ra mắt", responsive grid & outside_web preserved', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const hubSrc = readSrc('src', 'views', 'CtvHub.js');
  const css = readSrc('assets', 'prompt4.css');

  // Static guards: 0 old 50/100/150/200đ typo, 0 inline repeat(4,minmax(0,1fr)), responsive CSS present
  assert.doesNotMatch(hubSrc, /50\/100\/150\/200đ/, 'Must fix 50/100/150/200đ to 50.000/100.000/150.000/200.000đ');
  assert.match(hubSrc, /50\.000\/100\.000\/150\.000\/200\.000đ/);
  assert.doesNotMatch(hubSrc, /repeat\(4,\s*minmax\(0,\s*1fr\)\)/, 'Must remove inline 4-col grid style breaking mobile 375px');
  assert.match(css, /\.tt-loyalty-tier-grid-compact/);
  assert.match(css, /@media \(max-width:\s*479px\)[\s\S]*\.tt-loyalty-tier-grid-compact[\s\S]*grid-template-columns:\s*1fr/);

  // Live DOM check on 28/12/2026 (pre-2027) — 2027 Đặc quyền thành viên table MUST be directly visible!
  const dec28Ms = Date.parse('2026-12-28T06:00:00Z');
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: dec28Ms,
      loyaltyDetail: {
        summary: { tierKey: 'SILVER', tierPoints: 40, usablePoints: 40, pendingPoints: 10, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });

    // Uses 5-tab horizontal nav bar (0 vertical sidebar)
    assert.equal(host.querySelectorAll('[data-ctv-hub-tab]').length, 5);

    const priv2027 = host.querySelector('[data-ctv-privileges-2027="1"]');
    assert.ok(priv2027, 'Must render 2027 Đặc quyền thành viên table directly on page');
    assert.match(priv2027.textContent, /Đặc quyền thành viên/);
    assert.match(priv2027.textContent, /Bạc[\s\S]*0 điểm[\s\S]*5 điểm\/đêm[\s\S]*50\.000đ/);
    assert.match(priv2027.textContent, /Vàng[\s\S]*200 điểm[\s\S]*6 điểm\/đêm[\s\S]*100\.000đ/);
    assert.match(priv2027.textContent, /Kim cương[\s\S]*1\.000 điểm[\s\S]*7 điểm\/đêm[\s\S]*200\.000đ/);
    assert.match(priv2027.textContent, /1 điểm = 1\.000đ · Voucher sinh nhật 1 lần\/năm/);
    assert.match(priv2027.textContent, /Đặt ngoài Web: 1 điểm\/đêm phòng, áp dụng cho mọi hạng\./);
    assert.equal(
      priv2027.querySelector('[data-ctv-loyalty-2027-note="1"]').textContent.trim(),
      'Áp dụng từ 01/01/2027, không thay đổi hồi tố điểm 2026.'
    );

    // Zero duplicate "Sắp ra mắt" inside ANY Platinum block!
    for (const platEl of host.querySelectorAll('[data-tier-col="PLATINUM"]')) {
      const matches = platEl.textContent.match(/Sắp ra mắt/g) || [];
      assert.equal(matches.length, 1, 'Platinum card MUST display "Sắp ra mắt" exactly ONCE (0 duplication)');
    }

    // Denomination fixed in rendered DOM
    assert.doesNotMatch(host.textContent, /50\/100\/150\/200đ/);
    assert.match(host.textContent, /50\.000\/100\.000\/150\.000\/200\.000đ/);

    // `?` help button opens rules popover
    const helpBtn = host.querySelector('[data-ctv-loyalty-help-btn="1"]');
    const helpPop = host.querySelector('[data-ctv-loyalty-help-popover="1"]');
    assert.equal(helpPop.hidden, true);
    helpBtn.click();
    assert.equal(helpPop.hidden, false);
  });

  // Verify outside_web loyalty rate (1 điểm/đêm) still works on Orders tab
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'orders',
      bookings: [
        { orderCode: 'TIMESBK2705', hotelName: 'Furama Resort', quotedRoomNights: 4, sourceChannel: 'outside_web', bookingDate: '2027-01-10' }
      ]
    });
    assert.match(host.textContent, /Dự kiến \+4 điểm \(1 điểm\/đêm\)/, 'outside_web loyalty flag must remain intact');
  });
});

test('T31-M06 [4/5] ComboQuoteView Safari iPhone: 0 <label> wrapping money inputs, mobile font-size >= 16px, 0 double-blur, no k3-title focus hijack, preserves activeElement & scrollY', async () => {
  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');
  const { bindVndMoneyInput } = await importEsm('src', 'utils', 'CurrencyMarkupInput.js');

  await withDom('https://ctv.timestravel.vn/#stay', 390, 844, async ({ win, doc, host, getScrollY, setScrollY }) => {
    const combo = mountComboQuoteView(host, {
      ignoreStoredHandoff: true,
      canManageProfit: true,
      initial: {
        hotelName: 'Shilla Monogram 5*',
        fromDate: '2026-12-27',
        toDate: '2026-12-28',
        rooms: [{
          roomName: 'Superior Ocean View',
          roomsCount: 1,
          adults: 2,
          children: [{ age: 7, roomSurcharge: '300.000' }],
          roomCost: '3.700.000',
          manualRoomCost: true
        }],
        flight: { enabled: true, tripType: 'roundtrip', adultFare: '1.200.000' },
        transfer: { enabled: true, totalAmount: '1.200.000' },
        services: [{ name: 'Vé VinWonders', enabled: true, pricingMode: 'package', quantity: 1, packageAmount: '1.500.000', included: false }],
        profit: { adult: '50.000', child: '0', infant: '0' }
      }
    });

    // 1. ZERO <label> wrapping ANY money input in ComboQuoteView!
    const moneySelectors = [
      '[data-combo-room-nightly-rate="1"]',
      '[data-combo-child-surcharge="1"]',
      '[data-combo-flight-adult="1"]',
      '[data-combo-transfer-amount="1"]',
      '[data-combo-srv-package="1"]',
      '[data-combo-profit-adult="1"]',
      '[data-combo-profit-child="1"]',
      '[data-combo-profit-infant="1"]'
    ];
    for (const sel of moneySelectors) {
      const inp = host.querySelector(sel);
      assert.ok(inp, `Expected money input ${sel}`);
      assert.equal(inp.closest('label'), null, `Money input ${sel} MUST NOT be wrapped inside <label>`);
    }

    // 2. Mobile @media (max-width: 959px) CSS enforces font-size: 16px on all combo inputs
    const styleTxt = doc.getElementById('tt-combo-view-styles')?.textContent || '';
    const mobileBlock = styleTxt.slice(styleTxt.indexOf('@media (max-width: 959px)'));
    assert.match(mobileBlock, /\.tt-combo-wrap input[\s\S]*font-size:\s*16px\s*!important/);

    // 3. Zero double-blur when attachBlurListener: false is used
    let blurCalls = 0;
    const testInp = doc.createElement('input');
    testInp.value = '1500000';
    const ctrl = bindVndMoneyInput(testInp, {
      allowEmpty: true,
      attachInputListener: false,
      attachBlurListener: false,
      onValidChange: () => { blurCalls += 1; }
    });
    testInp.onblur = () => { ctrl.handleBlur(); };
    testInp.dispatchEvent(new win.Event('blur'));
    assert.equal(blurCalls, 1, 'Blur MUST fire exactly once (0 double-blur)');
    ctrl.destroy();

    // 4. Clicking .tt-combo-k3-title-btn MUST NOT hijack focus onto Cộng lãi/NL
    const transferInp = host.querySelector('[data-combo-transfer-amount="1"]');
    transferInp.focus();
    assert.equal(doc.activeElement, transferInp);
    host.querySelector('.tt-combo-k3-title-btn').click();
    assert.equal(doc.activeElement, transferInp, 'Tapping .tt-combo-k3-title-btn must NOT focus Cộng lãi/NL');

    // 5. Continuous typing & deleting on ALL money inputs preserves activeElement AND scrollY across recalculate()
    const inputsToStress = [
      host.querySelector('[data-combo-transfer-amount="1"]'),
      host.querySelector('[data-combo-flight-adult="1"]'),
      host.querySelector('[data-combo-srv-package="1"]'),
      host.querySelector('[data-combo-profit-adult="1"]'),
      host.querySelector('[data-combo-profit-child="1"]'),
      host.querySelector('[data-combo-profit-infant="1"]')
    ];
    for (const inp of inputsToStress) {
      setScrollY(310);
      inp.focus();
      for (const nextVal of ['120000', '12000', '120', '', '500000']) {
        inp.value = nextVal;
        inp.oninput(new win.Event('input', { bubbles: true }));
        assert.equal(doc.activeElement, inp, `activeElement lost while editing ${inp.getAttribute('aria-label') || inp.className}`);
        assert.equal(getScrollY(), 310, `scrollY jumped while editing ${inp.getAttribute('aria-label') || inp.className}`);
      }
    }

    combo.destroy();
  });
});

test('T31-B1 [5/5] Hygiene & Zero-KB CTV Isolation across all 8 owned files: 0 Emoji, 0 CDN, 0 static ops/VE/LoyaltyAdmin imports', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const forbiddenImportRx = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:VisualEditor\.js|LoyaltyAdminPanel\.js|\/ops\/)['"]/m;

  const ownedFiles = [
    ['src', 'views', 'CtvHub.js'],
    ['src', 'views', 'CtvDashboard.js'],
    ['assets', 'prompt4.js'],
    ['assets', 'prompt4.css'],
    ['index.html'],
    ['src', 'views', 'ComboQuoteView.js'],
    ['src', 'utils', 'CurrencyMarkupInput.js'],
    ['tests', 'v61134_t31_b1_ctv_loyalty_combo.test.cjs']
  ];

  for (const parts of ownedFiles) {
    const rel = parts.join('/');
    const src = readSrc(...parts);
    const em = src.match(emojiRx);
    assert.equal(em, null, `Unicode Emoji "${em?.[0]}" forbidden in ${rel}`);
    assert.equal(cdnRx.test(src), false, `External CDN forbidden in ${rel}`);
    if (rel.endsWith('.js')) {
      assert.equal(forbiddenImportRx.test(src), false, `Forbidden static import in ${rel}`);
    }
  }
});
