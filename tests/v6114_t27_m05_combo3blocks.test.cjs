'use strict';

/**
 * v6.11.4 (T27-M05 — w1-combo-ui):
 * 1. Sample calculation 2 NL + 1 TE 8t + 1 EB 1t (4.800k + 3.600k + 900k + 680k = 9.980.000đ + 200.000đ profit = 10.180.000đ = 6.850k + 3.030k + 300k) + validateComboAllocationBalance parity & Sửa phân bổ lock.
 * 2. 3 compact blocks matching IMG_07 (iPhone) & IMG_08 (Desktop):
 *    - Block 1 (1 Kỳ nghỉ): no duplicate "Thời gian lưu trú: X đêm", 4 compact pax boxes + inline child ages.
 *    - Block 2 (2 Dịch vụ đã chọn): 1 compact row per service (0 expanded forms by default), inline Sửa/Lưu/Hủy & × delete, 4 add buttons with + Dịch vụ opening 6 presets.
 *    - Block 3 (3 Cộng lãi): always open, focus-only toggle title, 3 side-by-side inputs + 1 shared strip of 6 presets, 0 long helper sentence, 0 "Mẫu minh họa".
 * 3. Desktop 4 role-aware buttons (CTV = Chốt & gửi Sales [STATE 3] / Sales = Gửi báo giá cho khách [STATE 1]), Mobile 1 fixed bottom bar + tt-has-bottom-bar on body, single Xem trước báo giá <dialog> (IMG_09 [5.1 A]) with brand switcher & consolidated secondary actions.
 * 4. Remove hard-coded 'Deluxe' & filter fake cached 'Deluxe' for Villa-only resort (Banyan Tree Lăng Cô).
 * 5. 100% clean output across Preview, Copy, Share & Combo PDF (0 NET/CTV/profit/hotline/giờ địa phương/Tư vấn và đặt dịch vụ/Mẫu minh họa) + Static Hygiene.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();

const FORBIDDEN_LEAK_RE = /Mẫu minh họa|Tư vấn và đặt dịch vụ|Liên hệ tư vấn:|giờ địa phương|zalo\.me\/|Zalo\s*OA|Nhóm\s*Zalo|0969[\s.\-]*024[\s.\-]*222|Giá CTV|Giá NET|Cộng lãi/i;

function makeDomEnv(url = 'https://ctv.timestravel.vn/', width = 1280, height = 900) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'localStorage', 'sessionStorage',
    'CustomEvent', 'Event', 'HTMLElement', 'Node'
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
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

function makeSampleComboInput() {
  return {
    hotelName: 'Banyan Tree Lăng Cô',
    fromDate: '2026-12-20',
    toDate: '2026-12-22',
    rooms: [{
      roomName: 'Lagoon Pool Villa',
      roomsCount: 1,
      adults: 2,
      roomCost: '3.600.000',
      manualRoomCost: true,
      children: [{ age: 8, roomSurcharge: '1.200.000', manualSurcharge: true }],
      childAgesRaw: '8',
      infants: 1
    }],
    flight: {
      enabled: true,
      tripType: 'roundtrip',
      airline: 'Vietnam Airlines',
      route: 'HAN - DAD',
      adultFare: '975.000',
      childFare: '1.350.000',
      infantFare: '300.000'
    },
    transfer: {
      enabled: true,
      direction: 'roundtrip',
      route: 'Sân bay DAD - Lăng Cô',
      totalAmount: '900.000',
      bearerMode: 'adults_children'
    },
    services: [{
      preset: 'ticket',
      name: 'Vé tham quan Bà Nà Hills',
      enabled: true,
      quantity: 1,
      pricingMode: 'per_person',
      applyAdults: true,
      adultPrice: '250.000',
      applyChildren: true,
      childPrice: '180.000',
      applyInfants: false
    }],
    profit: { adult: '100.000', child: '0', infant: '0' }
  };
}

test('v6.11.4 [1/5] Sample combo 2 NL + 1 TE 8t + 1 EB 1t: 4.800k + 3.600k + 900k + 680k = 9.980k + 200k = 10.180k = 6.850k + 3.030k + 300k & allocation balance guard', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { validateComboAllocationBalance } = await import(repoFileUrl('src', 'ComboEngine.js'));

  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  const combo = mountComboQuoteView(host, {
    canManageProfit: true,
    initial: makeSampleComboInput()
  });
  t.after(() => combo.destroy());

  const res = combo.getComboResult();
  assert.equal(res.componentTotals.room, 4800000, 'Room + child surcharge = 4.800.000đ');
  assert.equal(res.componentTotals.flight, 3600000, 'Flight = 3.600.000đ');
  assert.equal(res.componentTotals.transfer, 900000, 'Transfer = 900.000đ');
  assert.equal(res.componentTotals.services, 680000, 'Extra service = 680.000đ');
  assert.equal(res.componentTotals.baseTotal, 9980000, 'Service total = 9.980.000đ');
  assert.equal(res.componentTotals.profitTotal, 200000, 'Profit = 200.000đ');
  assert.equal(res.grandTotal, 10180000, 'Grand total = 10.180.000đ');

  assert.equal(res.groupSummary.adult.sellTotal, 6850000, '2 NL = 6.850.000đ');
  assert.equal(res.groupSummary.child.sellTotal, 3030000, '1 TE 8t = 3.030.000đ');
  assert.equal(res.groupSummary.infant.sellTotal, 300000, '1 EB 1t = 300.000đ');

  const bal = validateComboAllocationBalance(res);
  assert.equal(bal.balanced, true);
  assert.equal(bal.serviceTotal, 9980000);
  assert.equal(bal.allocatedServiceTotal, 9980000);
  assert.equal(bal.groupTotal, 10180000);
  assert.equal(bal.grandTotal, 10180000);
  assert.equal(bal.delta, 0);

  // Summary panel displays all component subtotals + grand total
  const breakdownTxt = host.querySelector('[data-combo-service-breakdown="1"]').textContent;
  assert.match(breakdownTxt, /4\.800\.000đ/);
  assert.match(breakdownTxt, /3\.600\.000đ/);
  assert.match(breakdownTxt, /900\.000đ/);
  assert.match(breakdownTxt, /680\.000đ/);
  assert.match(breakdownTxt, /9\.980\.000đ/);
  assert.match(breakdownTxt, /200\.000đ/);
  assert.match(host.querySelector('[data-combo-grand-total="1"]').textContent, /10\.180\.000đ/);

  // Sửa phân bổ locks when drifted and allows exact total-preserving adjustment
  host.querySelector('[data-combo-edit-allocation="1"]').onclick();
  const adultInp = host.querySelector('[data-combo-alloc-input="0"]');
  const childInp = host.querySelector('[data-combo-alloc-input="1"]');
  const saveBtn = host.querySelector('[data-combo-alloc-save="1"]');
  adultInp.value = '3.525.000';
  adultInp.oninput();
  assert.equal(saveBtn.disabled, true, 'Drifted allocation (+200k) must lock Save');
  childInp.value = '2.830.000';
  childInp.oninput();
  assert.equal(saveBtn.disabled, false, 'Balanced allocation (2*3.525k + 2.830k + 300k = 10.180k) must unlock Save');
  saveBtn.onclick();
  assert.equal(combo.getComboResult().grandTotal, 10180000);
});

test('v6.11.4 [2/5] 3 compact blocks (IMG_07/IMG_08): no duplicate night line, 0 expanded service forms by default, inline Sửa/Lưu/Hủy & × delete, open Cộng lãi with 1 shared 6-chip strip', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);

  const combo = mountComboQuoteView(host, {
    canManageProfit: true,
    initial: makeSampleComboInput()
  });
  t.after(() => combo.destroy());

  // 3 numbered blocks
  assert.ok(host.querySelector('[data-combo-block="1"]'), 'Must render Block 1 (1 Kỳ nghỉ)');
  assert.ok(host.querySelector('[data-combo-block="2"]'), 'Must render Block 2 (2 Dịch vụ đã chọn)');
  assert.ok(host.querySelector('[data-combo-block="3"]'), 'Must render Block 3 (3 Cộng lãi)');

  // Block 1: no duplicate "Thời gian lưu trú: X đêm" text when dates are valid
  const nightNote = host.querySelector('[data-combo-night-note="1"]');
  assert.equal(nightNote.hidden, true, 'Must hide separate Thời gian lưu trú line when dates valid');
  assert.doesNotMatch(host.querySelector('[data-combo-block="1"]').textContent, /Thời gian lưu trú:/);

  // Block 2: 4 compact 1-line service rows, ALL inline editors collapsed by default
  const rows = host.querySelectorAll('[data-combo-service-row]');
  assert.equal(rows.length, 4, 'Should render 4 compact service rows (KS, MB, XE, VÉ)');
  const editors = [...host.querySelectorAll('[data-combo-editor-key]')];
  assert.equal(editors.length, 4);
  assert.ok(editors.every((ed) => ed.hidden === true), 'NO service form should be expanded by default');

  // 4 compact add buttons (+ Khách sạn, + Vé máy bay, + Xe, + Dịch vụ)
  const addBtns = [...host.querySelectorAll('[data-combo-add-bar="1"] > button')].map((b) => b.textContent.trim());
  assert.deepEqual(addBtns, ['+ Khách sạn', '+ Vé máy bay', '+ Xe', '+ Dịch vụ']);

  // Click Sửa on transfer -> opens inline editor -> edit -> Hủy restores prior value
  host.querySelector('[data-combo-svc-edit="transfer"]').onclick();
  assert.equal(host.querySelector('[data-combo-editor-key="transfer"]').hidden, false, 'Clicking Sửa opens inline editor');
  const trAmtInp = host.querySelector('[data-combo-transfer-amount="1"]');
  trAmtInp.value = '1.500.000';
  trAmtInp.oninput();
  assert.equal(combo.getComboResult().componentTotals.transfer, 1500000);
  host.querySelector('[data-combo-editor-key="transfer"] [data-combo-editor-cancel="1"]').onclick();
  assert.equal(combo.getComboResult().componentTotals.transfer, 900000, 'Clicking Hủy must restore original 900.000đ');
  assert.equal(host.querySelector('[data-combo-editor-key="transfer"]').hidden, true, 'Editor closes after Hủy');

  // Click × on transfer -> deletes transfer & recalculates total (10.180k - 900k = 9.280k)
  host.querySelector('[data-combo-svc-delete="transfer"]').onclick();
  assert.equal(host.querySelector('[data-combo-service-row="transfer"]'), null);
  assert.equal(combo.getComboResult().grandTotal, 9280000);

  // Block 3: open by default, focus-only toggle, 1 shared 6-chip strip targeting focused group, no long helper text or Mẫu minh họa
  const block3Txt = host.querySelector('[data-combo-block="3"]').textContent;
  assert.doesNotMatch(block3Txt, /Bấm "Cộng lãi" để nhập|Mẫu minh họa/i);
  const toggleBtn = host.querySelector('[data-combo-profit-toggle="1"]');
  toggleBtn.onclick();
  assert.ok(host.querySelector('[data-combo-profit-panel="1"]'), 'Clicking Block 3 title is focus-only and never collapses');

  const presetChips = [...host.querySelectorAll('[data-combo-profit-presets="1"] > button')];
  assert.deepEqual(presetChips.map((b) => b.textContent.trim()), ['0đ', '+50k', '+100k', '+200k', '+300k', '+500k']);
  // Switch focus to TE group and click +100k -> updates child profit to 100.000đ (+100k to grand total)
  host.querySelector('[data-combo-profit-group="child"]').click();
  host.querySelector('[data-combo-profit-preset="100000"]').onclick();
  assert.equal(combo.getComboResult().groupSummary.child.profitPerPax, 100000);
  assert.equal(combo.getComboResult().grandTotal, 9380000);
});

test('v6.11.4 [3/5] Role-aware 4 buttons (CTV vs Sales), Mobile 1 fixed bottom bar + tt-has-bottom-bar, and single Xem trước báo giá <dialog> (IMG_09 [5.1 A])', async (t) => {
  const env = makeDomEnv('https://ctv.timestravel.vn/', 390, 844);
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { createCtvStore } = await import(repoFileUrl('src', 'views', 'CtvHub.js'));

  // A. CTV role
  const ctvHost = env.doc.createElement('div');
  env.doc.body.appendChild(ctvHost);
  const ctvCombo = mountComboQuoteView(ctvHost, {
    viewerRole: 'ctv',
    canManageProfit: true,
    initial: makeSampleComboInput()
  });

  assert.equal(env.doc.body.classList.contains('tt-has-bottom-bar'), true, 'Must attach tt-has-bottom-bar on body');
  const ctvBtns = [...ctvHost.querySelectorAll('[data-combo-actions-row="1"] > button')].map((b) => b.textContent.trim());
  assert.deepEqual(ctvBtns, ['Xem trước báo giá', 'Sao chép báo giá', 'Lưu báo giá', 'Chốt & gửi Sales']);

  const mobBar = ctvHost.querySelector('[data-combo-mobile-bar="1"]');
  assert.ok(mobBar, 'Must render single mobile fixed bottom bar');
  assert.match(mobBar.textContent, /TỔNG BÁO GIÁ/);
  assert.match(mobBar.textContent, /10\.180\.000đ/);
  assert.match(mobBar.textContent, /4 khách · 2 đêm/);
  assert.equal(ctvHost.querySelector('[data-combo-mobile-preview="1"]').textContent.trim(), 'Xem trước');
  assert.equal(ctvHost.querySelector('[data-combo-mobile-primary="1"]').textContent.trim(), 'Chốt & gửi Sales');

  // Open single Xem trước báo giá <dialog> -> toggle brand Times Travel <-> Thương hiệu của tôi
  ctvHost.querySelector('[data-combo-open-preview="1"]').onclick();
  const previewDlg = ctvHost.querySelector('[data-combo-preview-modal="1"]');
  assert.equal(previewDlg.tagName.toLowerCase(), 'dialog');
  assert.equal(previewDlg.hasAttribute('open'), true, 'Preview dialog must open on Xem trước báo giá click');
  assert.match(previewDlg.querySelector('[data-combo-preview-brand-banner="1"]').textContent, /TIMES TRAVEL/);

  previewDlg.querySelector('[data-combo-brand-mode="custom"]').onclick();
  const brandNameInp = previewDlg.querySelector('[data-combo-brand-name="1"]');
  brandNameInp.value = 'Lăng Cô Luxury Travel';
  brandNameInp.oninput();
  assert.match(previewDlg.querySelector('[data-combo-preview-brand-banner="1"]').textContent, /Lăng Cô Luxury Travel/);
  assert.doesNotMatch(previewDlg.querySelector('[data-combo-preview-brand-banner="1"]').textContent, /TIMES TRAVEL/i);
  assert.ok(previewDlg.querySelector('[data-combo-export-pdf="1"]'), 'Xuất PDF inside preview modal');
  assert.ok(previewDlg.querySelector('[data-combo-share-link="1"]'), 'Gửi link báo giá inside preview modal');
  assert.ok(previewDlg.querySelector('[data-tt-add-to-cart="combo"]'), 'Thêm giỏ hàng inside preview modal');
  assert.ok(previewDlg.querySelector('[data-combo-ask-sales="1"]'), 'Hỏi Sales inside preview modal');

  ctvCombo.destroy();
  assert.equal(env.doc.body.classList.contains('tt-has-bottom-bar'), false, 'destroy() must remove tt-has-bottom-bar when last combo unmounts');

  // B. Sales role -> Button 4 is "Gửi báo giá cho khách" (STATE 1 — opens Share Sheet, 0 savedQuotes, 0 Sales requests)
  const salesHost = env.doc.createElement('div');
  env.doc.body.appendChild(salesHost);
  const salesCombo = mountComboQuoteView(salesHost, {
    viewerRole: 'sales',
    canManageProfit: true,
    initial: makeSampleComboInput()
  });
  t.after(() => salesCombo.destroy());

  const salesBtns = [...salesHost.querySelectorAll('[data-combo-actions-row="1"] > button')].map((b) => b.textContent.trim());
  assert.deepEqual(salesBtns, ['Xem trước báo giá', 'Sao chép báo giá', 'Lưu báo giá', 'Gửi báo giá cho khách']);
  assert.equal(salesHost.querySelector('[data-combo-ask-sales="1"]').hidden, true, 'Sales role hides CTV-only Hỏi Sales button');

  salesHost.querySelector('[data-combo-sales-send="1"]').onclick();
  assert.ok(env.doc.querySelector('[data-quote-share-sheet="1"]'), 'Sales button 4 must open Share Sheet (STATE 1)');
  assert.equal(createCtvStore(env.win.localStorage).getState().savedQuotes.length, 0);
  assert.equal(createCtvStore(env.win.localStorage).getState().supportRequests.length, 0);
  env.doc.getElementById('tt-quote-share-sheet-backdrop')?.remove();
});

test('v6.11.4 [4/5] Removes hard-coded "Deluxe" & filters stale cached "Deluxe" for Villa-only resort (Banyan Tree Lăng Cô)', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView, COMBO_HANDOFF_STORAGE_KEY } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));

  const banyanDetail = {
    id: 'h-banyan-langco',
    hotelName: 'Banyan Tree Lăng Cô',
    province: 'Huế',
    stars: 5,
    programs: [{
      id: 'p-bt-2026',
      title: 'Villa Retreat 2026',
      kind: 'promo',
      prices: [{
        rows: [
          {
            room: 'Lagoon Pool Villa',
            rates: [{
              amount: 9500000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2026 - 31/12/2027',
              period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          },
          {
            room: 'Beach Pool Villa',
            rates: [{
              amount: 12500000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/01/2026 - 31/12/2027',
              period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };

  // Case A: Empty initial without catalog -> NEVER defaults to 'Deluxe'
  const hostEmpty = env.doc.createElement('div');
  env.doc.body.appendChild(hostEmpty);
  const comboEmpty = mountComboQuoteView(hostEmpty, { ignoreStoredHandoff: true });
  assert.equal(comboEmpty.getState().rooms[0].roomName, '', 'Empty combo MUST NOT hard-code Deluxe');
  assert.doesNotMatch(hostEmpty.textContent, /\bDeluxe\b/);
  comboEmpty.destroy();

  // Case B: Stale sessionStorage handoff carries fake 'Deluxe' for Banyan Tree Lăng Cô -> replaced by 'Lagoon Pool Villa'
  env.win.sessionStorage.setItem(COMBO_HANDOFF_STORAGE_KEY, JSON.stringify({
    hotelId: 'h-banyan-langco',
    hotelName: 'Banyan Tree Lăng Cô',
    fromDate: '2026-12-20',
    toDate: '2026-12-22',
    roomName: 'Deluxe',
    adults: 2,
    ts: Date.now()
  }));

  const hostBanyan = env.doc.createElement('div');
  env.doc.body.appendChild(hostBanyan);
  const comboBanyan = mountComboQuoteView(hostBanyan, {
    hotel: { id: 'h-banyan-langco', hotelName: 'Banyan Tree Lăng Cô' },
    detail: banyanDetail,
    useStoredHandoff: true
  });
  t.after(() => comboBanyan.destroy());

  assert.equal(comboBanyan.getState().rooms[0].roomName, 'Lagoon Pool Villa');
  assert.doesNotMatch(hostBanyan.textContent, /\bDeluxe\b/, 'Fake cached Deluxe must never appear for Villa-only Banyan Tree');
  assert.equal(comboBanyan.getComboResult().componentTotals.room, 19000000);
});

test('v6.11.4 [5/5] Zero internal/forbidden leakage across Preview, Copy, Share & Combo PDF + Static Hygiene (0 Emoji, 0 CDN, 0 static Ops/VE/QuotePdfBuilder)', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { buildComboQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));

  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  let copiedText = '';
  const combo = mountComboQuoteView(host, {
    canManageProfit: true,
    initial: makeSampleComboInput(),
    onCopy: async (txt) => { copiedText = txt; }
  });
  t.after(() => combo.destroy());

  // Inject forbidden strings into textarea to verify sanitizer strips 100%
  const ta = host.querySelector('[data-combo-zalo-preview="1"]');
  ta.value += '\nMẫu minh họa không dùng cho khách\nTư vấn và đặt dịch vụ: 0969 024 222\nChiều đi (20/12): 08:00 → 09:20 (giờ địa phương)';
  ta.oninput();
  await host.querySelector('[data-combo-copy-quote="1"]').onclick();

  const pdfTimes = buildComboQuotePdfDocument({
    sanitizedPayload: {
      ...combo.getSanitizedPayload(),
      extraServiceLabels: ['Mẫu minh họa', 'Vé tham quan Bà Nà Hills']
    },
    branding: { mode: 'times' },
    doc: env.doc
  });
  const pdfCustom = buildComboQuotePdfDocument({
    sanitizedPayload: combo.getSanitizedPayload(),
    branding: { mode: 'custom', brandName: 'Lăng Cô Luxury', contactFooter: 'langcoluxury.vn' },
    doc: env.doc
  });

  const surfaces = [
    ['PreviewCard', host.querySelector('[data-combo-preview-card="1"]').textContent],
    ['Copy', copiedText],
    ['PDF-Times', pdfTimes.textContent],
    ['PDF-Custom', pdfCustom.textContent]
  ];
  for (const [lbl, txt] of surfaces) {
    assert.doesNotMatch(txt, FORBIDDEN_LEAK_RE, `${lbl} leaked forbidden text:\n${txt}`);
    assert.doesNotMatch(txt, /9\.980\.000|3\.600\.000|4\.800\.000|200\.000/, `${lbl} leaked internal base cost/profit:\n${txt}`);
    assert.match(txt, /10\.180\.000đ/, `${lbl} must show grand total 10.180.000đ`);
    assert.match(txt, /3\.425\.000đ/, `${lbl} must show adult selling price`);
    assert.match(txt, /3\.030\.000đ/, `${lbl} must show child selling price`);
  }
  assert.doesNotMatch(pdfCustom.textContent + pdfCustom.innerHTML, /times\s*travel|timestravel\.vn/i);

  // Static Hygiene across owned files
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const forbiddenImportRx = /^\s*import\s+[\s\S]*?from\s+['"][^'"]*(?:views\/ops\/|VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js|QuotePdfBuilder\.js)['"]/m;
  for (const rel of ['src/views/ComboQuoteView.js', 'src/views/QuotePdfBuilder.js', 'tests/v6114_t27_m05_combo3blocks.test.cjs']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRx.test(src), false, `Zero-CDN violation in ${rel}`);
    if (rel === 'src/views/ComboQuoteView.js') {
      assert.equal(forbiddenImportRx.test(src), false, `Forbidden static import in ${rel}`);
    }
  }
});
