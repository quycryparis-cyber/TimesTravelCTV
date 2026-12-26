'use strict';

/**
 * v6.9.4 (Wave 1 Batch 2 — T23-M14 + [14.1], T23-M11.04, T23-M11.06, T23-M11.10):
 * 1. Auto-inheritance from Stay search -> Combo (hotel, dates, rooms, NL/TE/EB + child ages) via tt_combo_handoff_v694, stayContext, initialState & CtvTools modal switch.
 * 2. Independent 3-group profit inputs (Người lớn / khách, Trẻ em / khách, Em bé / khách; infant defaults 0đ, editable to 50.000đ) + 6 presets + transparent "Tổng cộng lãi theo nhóm".
 * 3. [14.1] "Giá theo đối tượng" table + "Sửa phân bổ": exact total-preserving manual edit allowed; mismatching total blocked with exact drift display & disabled save button.
 * 4. Desktop button exact label "Sao chép báo giá" (data-combo-copy-quote="1"); Shilla Monogram template across Preview + Copy + PDF: 0 "Tư vấn và đặt dịch vụ", 0 phone, 0 "giờ địa phương", hidden flight times when omitted, 0 NET/CTV/profit, 0 Zalo OA/group links; M11.06 clean quote/FB formatting.
 * 5. M11.10 1-1 BG000xxx traceability banner across ComboQuoteView, CtvTools, QuoteShareClient, and PDF + Zero-Emoji / Zero-CDN / Zero-Ops-static-import hygiene.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();

const FORBIDDEN_CLIENT_RE = /Tư vấn và đặt dịch vụ|Liên hệ tư vấn:|giờ địa phương|zalo\.me\/|Zalo\s*OA|Nhóm\s*Zalo|0969[\s.\-]*024[\s.\-]*222|0912[\s.\-]*888[\s.\-]*999|\+84[\s.\-]*912/i;

function makeDomEnv(url = 'https://ctv.timestravel.vn/', width = 1280, height = 900) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'document', 'window', 'localStorage', 'sessionStorage',
    'CustomEvent', 'Event', 'HTMLElement', 'Node'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('localStorage', win.localStorage);
  setG('sessionStorage', win.sessionStorage);
  setG('CustomEvent', win.CustomEvent);
  setG('Event', win.Event);
  setG('HTMLElement', win.HTMLElement);
  setG('Node', win.Node);

  win.document.body.innerHTML =
    '<dialog id="tt-quote-builder-modal"><h2 id="tt-quote-builder-title"></h2><div id="tt-quote-builder-body"></div></dialog>';
  const dlg = win.document.getElementById('tt-quote-builder-modal');
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { dlg.open = false; };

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

function makeSampleHotelDetail() {
  const hotel = {
    id: 'h-shilla-v694',
    hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
    province: 'Quảng Nam',
    stars: 5,
    minPrice: 2800000
  };
  const detail = {
    ...hotel,
    programs: [{
      id: 'p-shilla-2026',
      title: 'Promotion Đông 2026',
      kind: 'promo',
      includes: [{ text: 'Bữa sáng buffet hằng ngày cho 2 khách' }],
      children: [{ text: 'Trẻ dưới 6 tuổi miễn phí ăn sáng' }],
      prices: [{
        rows: [
          {
            room: 'Deluxe Ocean View',
            rates: [{
              amount: 2800000,
              unit: 'VND/room/night',
              cellStatus: 'PRICE',
              colLabel: '01/12/2026 - 31/12/2026',
              period: { periods: [{ from: '2026-12-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] }
            }]
          }
        ]
      }]
    }]
  };
  return { hotel, detail };
}

test('v6.9.4 [1/5] T23-M11.04: Auto-inherits hotel, dates, room & NL/TE/EB + child ages via sessionStorage tt_combo_handoff_v694, stayContext, initialState & CtvTools switch', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const {
    mountComboQuoteView,
    COMBO_HANDOFF_STORAGE_KEY
  } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));

  assert.equal(COMBO_HANDOFF_STORAGE_KEY, 'tt_combo_handoff_v694');

  // A. Inherit from sessionStorage key tt_combo_handoff_v694 (written by BenchmarkHub / Stay search)
  env.win.sessionStorage.setItem(COMBO_HANDOFF_STORAGE_KEY, JSON.stringify({
    hotelId: 'h-shilla-v694',
    hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
    fromDate: '2026-12-20',
    toDate: '2026-12-23',
    rooms: 2,
    roomName: 'Deluxe Ocean View',
    adults: 4,
    children: 2,
    infants: 1,
    childAges: '5, 9',
    ts: Date.now()
  }));

  const hostA = env.doc.createElement('div');
  env.doc.body.appendChild(hostA);
  const comboA = mountComboQuoteView(hostA, { canManageProfit: true });
  t.after(() => comboA.destroy());

  const stA = comboA.getState();
  assert.equal(stA.hotelId, 'h-shilla-v694');
  assert.equal(stA.hotelName, 'Shilla Monogram Quảng Nam Đà Nẵng');
  assert.equal(stA.fromDate, '2026-12-20');
  assert.equal(stA.toDate, '2026-12-23');
  assert.equal(stA.rooms[0].roomName, 'Deluxe Ocean View');
  assert.equal(stA.rooms[0].roomsCount, 2);
  assert.equal(stA.rooms[0].adults, 4);
  assert.equal(stA.rooms[0].children.length, 2);
  assert.deepEqual(stA.rooms[0].children.map((c) => c.age), [5, 9]);
  assert.equal(stA.rooms[0].childAgesRaw, '5, 9');
  assert.equal(stA.rooms[0].infants, 1);
  assert.ok(hostA.querySelector('[data-combo-inherited-badge="1"]'), 'Must display inherited badge');
  assert.equal(hostA.querySelector('[data-combo-hotel-name="1"]').value, 'Shilla Monogram Quảng Nam Đà Nẵng');
  assert.equal(hostA.querySelector('[data-combo-room-adults="1"]').value, '4');
  assert.equal(hostA.querySelector('[data-combo-room-infants="1"]').value, '1');
  assert.equal(hostA.querySelector('[data-combo-child-ages-shared="1"]').value, '5, 9');

  env.win.sessionStorage.removeItem(COMBO_HANDOFF_STORAGE_KEY);

  // B. Inherit directly via stayContext & initialState (including checkIn/checkOut aliases)
  const hostB = env.doc.createElement('div');
  env.doc.body.appendChild(hostB);
  const comboB = mountComboQuoteView(hostB, {
    canManageProfit: true,
    stayContext: {
      hotelId: 'h-furama',
      hotelName: 'Furama Resort Đà Nẵng',
      checkIn: '2026-12-24',
      checkOut: '2026-12-26',
      roomName: 'Garden Deluxe',
      rooms: 1,
      adults: 2,
      children: 1,
      infants: 2,
      childAges: [7]
    }
  });
  t.after(() => comboB.destroy());
  const stB = comboB.getState();
  assert.equal(stB.hotelName, 'Furama Resort Đà Nẵng');
  assert.equal(stB.fromDate, '2026-12-24');
  assert.equal(stB.toDate, '2026-12-26');
  assert.equal(stB.rooms[0].roomName, 'Garden Deluxe');
  assert.equal(stB.rooms[0].adults, 2);
  assert.equal(stB.rooms[0].children.length, 1);
  assert.equal(stB.rooms[0].children[0].age, 7);
  assert.equal(stB.rooms[0].infants, 2);

  // C. Switching from CtvTools Tra kỳ nghỉ -> Tính Combo persists tt_combo_handoff_v694 & carries all fields
  const { hotel, detail } = makeSampleHotelDetail();
  openClientQuoteModal({
    hotel,
    detail,
    initial: {
      fromDate: '2026-12-21',
      toDate: '2026-12-23',
      rooms: 1,
      adults: 2,
      children: 1,
      infants: 1,
      childAges: '8',
      roomName: 'Deluxe Ocean View'
    }
  });
  env.doc.querySelector('[data-tt-switch-to-combo="1"]').onclick();

  const storedAfterSwitch = JSON.parse(env.win.sessionStorage.getItem(COMBO_HANDOFF_STORAGE_KEY));
  assert.equal(storedAfterSwitch.hotelId, 'h-shilla-v694');
  assert.equal(storedAfterSwitch.fromDate, '2026-12-21');
  assert.equal(storedAfterSwitch.toDate, '2026-12-23');
  assert.equal(storedAfterSwitch.adults, 2);
  assert.equal(storedAfterSwitch.children, 1);
  assert.equal(storedAfterSwitch.infants, 1);
  assert.equal(storedAfterSwitch.childAges, '8');

  const comboPane = env.doc.querySelector('.tt-qb-combo-pane');
  assert.equal(comboPane.querySelector('[data-combo-room-adults="1"]').value, '2');
  assert.equal(comboPane.querySelector('[data-combo-room-infants="1"]').value, '1');
  assert.equal(comboPane.querySelector('[data-combo-child-ages-shared="1"]').value, '8');
});

test('v6.9.4 [2/5] T23-M14: Independent 3-group profit (NL/TE/EB) with 6 presets, infant default 0đ editable to 50.000đ & live "Tổng cộng lãi theo nhóm" + "Giá theo đối tượng"', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);

  const combo = mountComboQuoteView(host, {
    canManageProfit: true,
    initial: {
      hotelName: 'Bliss Hội An Beach Resort & Wellness',
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      profitOpen: true,
      rooms: [{
        roomName: 'Deluxe',
        adults: 2,
        roomCost: '4.400.000',
        children: [{ age: 7, roomSurcharge: '500.000' }],
        infants: 1
      }],
      transfer: {
        enabled: true,
        direction: 'roundtrip',
        route: 'Sân bay DAD - Bliss Hội An',
        totalAmount: '600.000'
      },
      profit: { adult: '300.000', child: '100.000' }
    }
  });
  t.after(() => combo.destroy());

  // Superseded by T27-M05: Khối 3 Cộng lãi renders 3 compact side-by-side inputs (NL/TE/EB) + 1 shared strip of 6 presets targeting focused group
  const adultGroup = host.querySelector('[data-combo-profit-group="adult"]');
  const childGroup = host.querySelector('[data-combo-profit-group="child"]');
  const infantGroup = host.querySelector('[data-combo-profit-group="infant"]');
  assert.ok(adultGroup && /NL \/ khách|Người lớn \/ khách/.test(adultGroup.textContent));
  assert.ok(childGroup && /TE \/ khách|Trẻ em \/ khách/.test(childGroup.textContent));
  assert.ok(infantGroup && /EB \/ khách|Em bé \/ khách/.test(infantGroup.textContent));

  const sharedPresetStrip = host.querySelector('[data-combo-profit-presets="1"]');
  assert.ok(sharedPresetStrip, 'Must render 1 shared strip of 6 quick presets');
  const presetVals = [...sharedPresetStrip.querySelectorAll('[data-cmi-chip]')].map((b) => Number(b.getAttribute('data-cmi-chip')));
  assert.deepEqual(presetVals, [0, 50000, 100000, 200000, 300000, 500000], 'Shared strip must show 6 quick presets');

  // 2. Base cost = 4.4M + 500k + 600k = 5.500.000đ (untouched); Profit = 2*300k + 1*100k + 1*0 = 700.000đ; Grand = 6.200.000đ
  const resBefore = combo.getComboResult();
  assert.equal(resBefore.componentTotals.baseTotal, 5500000, 'Actual service base cost must never be inflated');
  assert.equal(resBefore.componentTotals.profitTotal, 700000);
  assert.equal(resBefore.groupSummary.infant.profitPerPax, 0, 'Infant profit defaults to 0đ');
  assert.equal(resBefore.grandTotal, 6200000);

  const summaryBefore = host.querySelector('[data-combo-profit-summary="1"]').textContent;
  assert.match(summaryBefore, /Tổng cộng lãi theo nhóm/);
  assert.match(summaryBefore, /700\.000đ/);
  assert.match(summaryBefore, /Em bé:\s*1 × 0đ = 0đ/);

  // Infant = 0đ renders "Miễn phí" in "Giá theo đối tượng" table, child displays age (7 tuổi)
  const tableBefore = host.querySelector('[data-combo-allocation-table="1"]');
  assert.ok(tableBefore);
  const headers = [...tableBefore.querySelectorAll('thead th')].map((th) => th.textContent.trim());
  assert.deepEqual(headers, ['Nhóm khách', 'SL × giá/người', 'Thành tiền']);
  const infantRowBefore = tableBefore.querySelector('tr[data-alloc-group="infant"]');
  const childRowBefore = tableBefore.querySelector('tr[data-alloc-group="child"]');
  assert.match(childRowBefore.textContent, /Trẻ em \(7 tuổi\)/);
  assert.match(infantRowBefore.textContent, /Miễn phí/);
  assert.equal(tableBefore.querySelector('[data-combo-alloc-total="1"]').textContent.trim(), '6.200.000đ');

  // Superseded by T27-M05: Focus Em bé group then click +50k on the shared 6-preset strip -> updates total profit to 750.000đ, infant row to 50.000đ, grandTotal to 6.250.000đ
  infantGroup.click();
  const infant50kChip = sharedPresetStrip.querySelector('[data-cmi-chip="50000"]');
  assert.ok(infant50kChip, 'Shared preset strip must have +50k quick preset');
  infant50kChip.click();

  const resAfter = combo.getComboResult();
  assert.equal(resAfter.componentTotals.baseTotal, 5500000, 'Base cost remains untouched');
  assert.equal(resAfter.groupSummary.infant.profitPerPax, 50000);
  assert.equal(resAfter.groupSummary.infant.profitTotal, 50000);
  assert.equal(resAfter.componentTotals.profitTotal, 750000);
  assert.equal(resAfter.grandTotal, 6250000);

  const summaryAfter = host.querySelector('[data-combo-profit-summary="1"]').textContent;
  assert.match(summaryAfter, /750\.000đ/);
  assert.match(summaryAfter, /Em bé:\s*1 × 50\.000đ = 50\.000đ/);

  const tableAfter = host.querySelector('[data-combo-allocation-table="1"]');
  const infantRowAfter = tableAfter.querySelector('tr[data-alloc-group="infant"]');
  assert.match(infantRowAfter.textContent, /1 × 50\.000đ/);
  assert.match(infantRowAfter.textContent, /50\.000đ/);
  assert.equal(tableAfter.querySelector('[data-combo-alloc-total="1"]').textContent.trim(), '6.250.000đ');
});

test('v6.9.4 [3/5] T23-M14 [14.1]: "Sửa phân bổ" blocks mismatched total with clear drift & locks save; exact match saves & preserves grandTotal across table, preview, copy & PDF', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { buildComboQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);

  let copiedText = '';
  const combo = mountComboQuoteView(host, {
    canManageProfit: true,
    initial: {
      hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      rooms: [{
        roomName: 'Deluxe Ocean View',
        adults: 2,
        roomCost: '4.400.000',
        children: [{ age: 7, roomSurcharge: '500.000' }],
        infants: 1
      }],
      flight: {
        enabled: true,
        tripType: 'roundtrip',
        route: 'HAN - DAD',
        adultFare: '1.800.000',
        childFare: '1.500.000',
        infantFare: '200.000'
      },
      profit: { adult: '300.000', child: '100.000', infant: '0' }
    },
    onCopy: async (txt) => { copiedText = txt; }
  });
  t.after(() => combo.destroy());

  // Initial: Adult 2 x 4.300.000 (8.6M), Child 1 x 2.100.000 (2.1M), Infant 1 x 200.000 (200k) -> Grand = 10.900.000đ
  assert.equal(combo.getComboResult().grandTotal, 10900000);

  // Open "Sửa phân bổ"
  const editBtn = host.querySelector('[data-combo-edit-allocation="1"]');
  assert.ok(editBtn && editBtn.disabled === false);
  editBtn.onclick();

  const editor = host.querySelector('[data-combo-alloc-editor="1"]');
  assert.ok(editor, 'Allocation editor must open');

  const adultInp = editor.querySelector('[data-combo-alloc-input="0"]');
  const childInp = editor.querySelector('[data-combo-alloc-input="1"]');
  const diffBox = editor.querySelector('[data-combo-alloc-diff="1"]');
  const saveBtn = editor.querySelector('[data-combo-alloc-save="1"]');

  assert.equal(saveBtn.disabled, false, 'Initially exact total allows saving');
  assert.equal(diffBox.getAttribute('data-alloc-valid'), '1');

  // Case 1: Mismatched total (+200.000/adult -> +400.000 total drift) -> blocked!
  adultInp.value = '4.500.000';
  adultInp.oninput();
  assert.equal(diffBox.getAttribute('data-alloc-valid'), '0');
  assert.match(diffBox.textContent, /vượt \+400\.000đ/i);
  assert.equal(saveBtn.disabled, true, 'Save button MUST be locked when total drifts');

  // Force-clicking save while mismatched must do nothing and keep grandTotal unchanged
  saveBtn.onclick();
  assert.equal(combo.getComboResult().grandTotal, 10900000);
  assert.equal(combo.getComboResult().allocationReport.manualOverrideApplied, false);

  // Case 2: Offset Child by -400.000 (2.1M -> 1.7M): 2*4.5M + 1*1.7M + 1*200k = 10.900.000đ -> exact match!
  childInp.value = '1.700.000';
  childInp.oninput();
  assert.equal(diffBox.getAttribute('data-alloc-valid'), '1');
  assert.match(diffBox.textContent, /Khớp tuyệt đối 100%/i);
  assert.match(diffBox.textContent, /Độ lệch:\s*0đ/i);
  assert.equal(saveBtn.disabled, false, 'Save button unlocks once exact total matches');

  saveBtn.onclick();
  assert.equal(host.querySelector('[data-combo-alloc-editor="1"]'), null, 'Editor closes after saving');
  assert.ok(host.querySelector('[data-combo-manual-alloc-badge="1"]'), 'Manual override badge displayed');

  const resManual = combo.getComboResult();
  assert.equal(resManual.grandTotal, 10900000, 'grandTotal MUST remain 100% invariant');
  assert.equal(resManual.allocationReport.manualOverrideApplied, true);
  assert.equal(resManual.allocationReport.sumMatchesTotal, true);
  assert.equal(resManual.perPersonLines[0].unitPrice, 4500000);
  assert.equal(resManual.perPersonLines[1].unitPrice, 1700000);
  assert.equal(resManual.perPersonLines[2].unitPrice, 200000);

  // Verify synced across Table, PreviewCard, Copy & Combo PDF
  const tableTxt = host.querySelector('[data-combo-allocation-table="1"]').textContent;
  assert.match(tableTxt, /2 × 4\.500\.000đ/);
  assert.match(tableTxt, /1 × 1\.700\.000đ/);
  assert.match(tableTxt, /10\.900\.000đ/);

  await host.querySelector('[data-combo-copy-quote="1"]').onclick();
  const pdfNode = buildComboQuotePdfDocument({
    sanitizedPayload: combo.getSanitizedPayload(),
    doc: env.doc
  });
  const pdfTxt = pdfNode.textContent || '';

  for (const [label, txt] of [
    ['PreviewCard', host.querySelector('[data-combo-preview-card="1"]').textContent],
    ['Copy', copiedText],
    ['PDF', pdfTxt]
  ]) {
    assert.match(txt, /Người lớn \(2\):\s*4\.500\.000đ\/người/, `${label} must reflect manual adult price`);
    assert.match(txt, /Trẻ em:\s*1\.700\.000đ\/trẻ/, `${label} must reflect manual child price`);
    assert.match(txt, /10\.900\.000đ/, `${label} must preserve grandTotal`);
  }

  // Reset restores automatic allocation (4.3M / 2.1M / 200k)
  host.querySelector('[data-combo-reset-allocation="1"]').onclick();
  assert.equal(combo.getComboResult().allocationReport.manualOverrideApplied, false);
  assert.equal(combo.getComboResult().perPersonLines[0].unitPrice, 4300000);
  assert.equal(combo.getComboResult().perPersonLines[1].unitPrice, 2100000);
  assert.equal(combo.getComboResult().grandTotal, 10900000);
});

test('v6.9.4 [4/5] T23-M14 & M11.06: Desktop button is exact "Sao chép báo giá", Shilla Monogram template hides missing flight times, 0 phone / 0 "Tư vấn và đặt dịch vụ" / 0 "giờ địa phương" / 0 NET / 0 Zalo OA across Copy, Preview, PDF & FB post', async (t) => {
  const env = makeDomEnv('https://ctv.timestravel.vn/', 1280, 900);
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { buildComboQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));
  const { buildFbPostText, FB_TEMPLATES } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));

  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  let copiedNoTimes = '';

  const combo = mountComboQuoteView(host, {
    canManageProfit: true,
    initial: {
      hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      rooms: [{ roomName: 'Deluxe Ocean View', adults: 2, roomCost: '5.600.000', children: [], infants: 0 }],
      flight: {
        enabled: true,
        tripType: 'roundtrip',
        airline: 'Vietnam Airlines',
        route: 'HAN - DAD',
        outboundDepTime: '',
        outboundArrTime: '',
        returnDepTime: '',
        returnArrTime: '',
        adultFare: '1.800.000'
      },
      profit: { adult: '250.000' },
      senderName: 'Linh 0969 024 222',
      senderPhone: '0969 024 222'
    },
    onCopy: async (txt) => { copiedNoTimes = txt; }
  });
  t.after(() => combo.destroy());

  // 1. Desktop copy button exact label & attribute
  const copyBtn = host.querySelector('[data-combo-copy-quote="1"]');
  assert.ok(copyBtn, 'Desktop copy button must carry data-combo-copy-quote="1"');
  assert.equal(copyBtn.textContent.trim(), 'Sao chép báo giá');
  assert.equal(copyBtn.getAttribute('data-combo-copy-zalo'), '1', 'Must keep legacy selector data-combo-copy-zalo="1"');

  // 2. Missing flight times -> hides "Chiều đi" / "Chiều về" lines completely
  const previewTa = host.querySelector('[data-combo-zalo-preview="1"]');
  assert.match(previewTa.value, /^BÁO GIÁ COMBO NGHỈ DƯỠNG/);
  assert.match(previewTa.value, /SHILLA MONOGRAM QUẢNG NAM ĐÀ NẴNG \| 20–22\/12/);
  assert.doesNotMatch(previewTa.value, /Chiều đi|Chiều về/, 'Must hide flight time lines when times are omitted');

  // 3. Inject forbidden lines (Tư vấn và đặt dịch vụ, phone, giờ địa phương, Zalo OA, Nhóm Zalo) into textarea -> Copy strips 100%
  previewTa.value += [
    '',
    'Chiều đi (20/12): 08:00 → 09:20 (giờ địa phương)',
    'Tư vấn và đặt dịch vụ: Times Travel - 0969 024 222',
    'Zalo OA: https://zalo.me/1876348467505639140?src=qr',
    'Nhóm Zalo 1: https://zalo.me/g/abcxyz123'
  ].join('\n');
  previewTa.oninput();

  await copyBtn.onclick();
  assert.doesNotMatch(copiedNoTimes, FORBIDDEN_CLIENT_RE, `Copied text leaked forbidden info:\n${copiedNoTimes}`);
  assert.doesNotMatch(copiedNoTimes, /5\.600\.000|250\.000|NET|CTV|Cộng lãi/i, 'Must not leak base cost, profit, NET, or CTV');
  assert.match(copiedNoTimes, /9\.700\.000đ/, 'Must preserve exact selling grandTotal');
  assert.match(copiedNoTimes, /Chiều đi \(20\/12\):\s*08:00 → 09:20/, 'Must keep clean flight time while stripping (giờ địa phương)');

  // 4. Combo PDF also obeys 0 phone / 0 advisory / 0 giờ địa phương / 0 Zalo OA / 0 NET
  const pdfWithTimes = buildComboQuotePdfDocument({
    sanitizedPayload: {
      ...combo.getSanitizedPayload(),
      flightLegLines: ['Chiều đi (20/12): 08:00 → 09:20 (giờ địa phương)', 'Chiều về (22/12): 14:00 → 15:20 (giờ địa phương)'],
      extraServiceLabels: ['Zalo OA: https://zalo.me/1876348467505639140?src=qr', 'Đón tiễn sân bay']
    },
    doc: env.doc
  });
  const pdfTxt = pdfWithTimes.textContent || '';
  assert.doesNotMatch(pdfTxt, FORBIDDEN_CLIENT_RE);
  assert.doesNotMatch(pdfTxt, /5\.600\.000|250\.000|NET|Cộng lãi/i);
  assert.match(pdfTxt, /Chiều đi \(20\/12\):\s*08:00 → 09:20/);
  assert.match(pdfTxt, /Đón tiễn sân bay/);

  // 5. M11.06: Facebook post templates stay clean (0 markdown ** spam, 0 phone/Zalo OA injection, 0 giờ địa phương)
  const { hotel, detail } = makeSampleHotelDetail();
  for (const tpl of FB_TEMPLATES) {
    const post = buildFbPostText({ hotel, detail, templateId: tpl.id, markup: 200000 });
    assert.ok(!post.includes('**'), `FB template ${tpl.id} must not overuse markdown bold **`);
    assert.doesNotMatch(post, FORBIDDEN_CLIENT_RE, `FB template ${tpl.id} must not contain phone/Zalo OA/local tz`);
    assert.match(post, /3\.000\.000đ/);
  }
});

test('v6.9.4 [5/5] T23-M11.10 & Hygiene: 1-1 BG000xxx traceability across Combo, Stay, ShareSheet & PDF + 0 Emoji / 0 CDN / 0 static Ops or VisualEditor imports', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { openQuoteShareSheet, BG_CODE_TRACEABILITY_NOTE } = await import(repoFileUrl('src', 'utils', 'QuoteShareClient.js'));
  const { buildComboQuotePdfDocument, buildStayQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));

  assert.equal(BG_CODE_TRACEABILITY_NOTE, 'Mã báo giá này gắn trực tiếp khi tạo đơn để đối chiếu 1-1');

  env.win.__ttHasEdgeSession = true;
  env.win.__ttSessionRole = 'quick_code';
  let seq = 940;
  const mockTransport = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    const code = body.existingQuoteCode || `BG000${++seq}`;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        quoteCode: code,
        shareToken: `tok_${code}`,
        shareUrl: `https://ctv.timestravel.vn/q/tok_${code}`,
        status: 'active',
        version: 1,
        quoteVersion: 1,
        expiresAt: '2026-12-31T00:00:00Z'
      })
    };
  };

  // 1. ComboQuoteView shows BG000xxx + 1-1 note on preview card & confirmation panel
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  const combo = mountComboQuoteView(host, {
    canManageProfit: true,
    initial: {
      hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      rooms: [{ roomName: 'Deluxe Ocean View', adults: 2, roomCost: '5.600.000', children: [], infants: 0 }],
      profit: { adult: '200.000' }
    },
    quoteShareOptions: { transport: mockTransport }
  });
  t.after(() => combo.destroy());
  await new Promise((r) => setTimeout(r, 25));

  const comboCodeEl = host.querySelector('[data-combo-preview-code="1"]');
  const comboNoteEl = host.querySelector('[data-combo-preview-code-note="1"]');
  assert.match(comboCodeEl.textContent, /^Mã báo giá:\s*BG000941$/);
  assert.equal(comboNoteEl.hidden, false);
  assert.equal(comboNoteEl.textContent.trim(), BG_CODE_TRACEABILITY_NOTE);

  // 2. QuoteShareClient sheet displays BG000xxx + 1-1 traceability note
  const shareSheet = openQuoteShareSheet({
    doc: env.doc,
    getSnapshot: () => ({ hotelName: 'Shilla Monogram', quoteText: 'Tổng: 6.000.000đ', grandTotal: 6000000, displayGrandTotal: '6.000.000đ' }),
    stateRef: { quoteCode: 'BG000941', shareToken: 'tok_BG000941', shareUrl: 'https://ctv.timestravel.vn/q/tok_BG000941', status: 'active', version: 1 },
    transport: mockTransport,
    getToken: async () => 'tok'
  });
  const shareBgCode = env.doc.querySelector('[data-share-bg-code="1"]');
  const shareBgNote = env.doc.querySelector('[data-share-bg-note="1"]');
  assert.match(shareBgCode.textContent, /BG000941/);
  assert.equal(shareBgNote.textContent.trim(), BG_CODE_TRACEABILITY_NOTE);
  shareSheet.close();

  // 3. CtvTools stay modal displays BG000xxx + 1-1 traceability note after issuing code
  const { hotel, detail } = makeSampleHotelDetail();
  openClientQuoteModal({
    hotel,
    detail,
    initial: { fromDate: '2026-12-20', toDate: '2026-12-22', rooms: 1, adults: 2 },
    onCopy: async () => {},
    quoteShareOptions: { transport: mockTransport }
  });
  await env.doc.querySelector('[data-tt-copy-quote-zalo="1"]').onclick();
  const stayBgBanner = env.doc.querySelector('[data-tt-stay-bg-code-banner="1"]');
  assert.equal(stayBgBanner.hidden, false);
  assert.match(env.doc.querySelector('[data-tt-stay-bg-code="1"]').textContent, /^Mã báo giá:\s*BG\d{6,}$/);
  assert.equal(env.doc.querySelector('[data-tt-stay-bg-note="1"]').textContent.trim(), BG_CODE_TRACEABILITY_NOTE);

  // 4. Both Combo PDF & Stay PDF render valid BG000xxx code cleanly when provided
  const comboPdf = buildComboQuotePdfDocument({
    sanitizedPayload: { ...combo.getSanitizedPayload(), quoteCode: 'BG000941' },
    doc: env.doc
  });
  assert.match(comboPdf.querySelector('[data-tt-pdf-quote-code="1"]')?.textContent || '', /Mã báo giá:\s*BG000941/);

  const stayPdf = buildStayQuotePdfDocument({
    vm: {
      hotelName: hotel.hotelName,
      stars: 5,
      province: 'Quảng Nam',
      roomName: 'Deluxe Ocean View',
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      nights: 2,
      rooms: 1,
      adults: 2,
      declaredChildren: 0,
      childAges: [],
      unit: 'phòng/đêm',
      unitNoun: 'phòng',
      rateStatus: 'EXACT',
      showRoomTotal: true,
      roomTotal: 5600000,
      baseRoomOnlyTotal: 5600000,
      roomPerNight: 2800000,
      childSurchargeStatus: 'NONE',
      showGrandTotal: true,
      grandTotal: 5600000
    },
    quoteCode: 'BG000942',
    doc: env.doc
  });
  assert.match(stayPdf.querySelector('[data-tt-pdf-quote-code="1"]')?.textContent || '', /Mã báo giá:\s*BG000942/);

  // 5. Static Hygiene across all 5 owned files: 0 Emoji, 0 CDN, 0 static Ops / VisualEditor imports
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /https?:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;
  const forbiddenImportRx = /^\s*import\s+[\s\S]*?from\s+['"][^'"]*(?:views\/ops\/|VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js)['"]/m;
  const ownedFiles = [
    'src/views/ComboQuoteView.js',
    'src/views/QuotePdfBuilder.js',
    'src/utils/QuoteShareClient.js',
    'src/views/CtvTools.js',
    'tests/v694_combo_quote_allocation.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed Unicode Emoji in ${rel}`);
    assert.equal(cdnRx.test(src), false, `Disallowed External CDN in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(forbiddenImportRx.test(src), false, `Forbidden static import in ${rel}`);
    }
  }
});

test('v6.9.4 [6/6] Verifier QA Regression: BenchmarkHub "Tính Combo" handoff via prompt4.js -> CtvTools.openClientQuoteModal opens directly on "Tính combo" tab & inherits hotel/dates/pax/childAges', async (t) => {
  const env = makeDomEnv();
  t.after(env.cleanup);

  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { buildComboHandoffPayload } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));
  const { hotel, detail } = makeSampleHotelDetail();

  // 1. Verify assets/prompt4.js forwards initialMode, initialTab, stayContext & initial into openClientQuoteModal
  const prompt4Src = fs.readFileSync(path.join(ROOT, 'assets', 'prompt4.js'), 'utf8');
  assert.match(prompt4Src, /onOpenClientQuote:\s*\(\{[^}]*initialMode[^}]*stayContext[^}]*\}\)\s*=>\s*openClientQuoteModal\(\{[\s\S]*?initialMode,[\s\S]*?stayContext,/);

  // 2. Build real BenchmarkHub handoff payload with hotel, dates, 2 rooms, 4 adults, 2 children (5, 9)
  const payload = buildComboHandoffPayload({
    hotel,
    detail,
    stayContext: {
      fromDate: '2026-12-20',
      toDate: '2026-12-23',
      rooms: 2,
      adults: 4,
      children: 2,
      childAges: [5, 9]
    },
    doc: env.doc,
    markup: 250000
  });

  // 3. Open modal exactly as BenchmarkHub.js -> prompt4.js calls openClientQuoteModal
  openClientQuoteModal({
    hotel,
    detail,
    initialMode: 'combo',
    stayContext: payload,
    initial: { ...payload, markupPerNight: 250000 },
    onCopy: async () => {}
  });

  const stayTabBtn = env.doc.querySelector('[data-quote-mode="stay"]');
  const comboTabBtn = env.doc.querySelector('[data-quote-mode="combo"]');
  const stayPane = env.doc.querySelector('.tt-qb-stay-pane');
  const comboPane = env.doc.querySelector('.tt-qb-combo-pane');

  assert.equal(comboTabBtn.classList.contains('is-active'), true, 'Must land directly on "Tính combo" tab');
  assert.equal(stayTabBtn.classList.contains('is-active'), false);
  assert.equal(comboPane.hidden, false, 'Combo pane must be visible');
  assert.equal(stayPane.hidden, true, 'Stay pane must be hidden');
  assert.match(comboPane.textContent, /Shilla Monogram|Deluxe Ocean View/);
  const comboFromInput = comboPane.querySelector('input[type="date"]');
  assert.ok(comboFromInput, 'Combo pane must mount date inputs');
  const dateVals = [...comboPane.querySelectorAll('input[type="date"]')].map((el) => el.value);
  assert.ok(dateVals.includes('2026-12-20') && dateVals.includes('2026-12-23'), `Combo dates must inherit stay dates, got ${JSON.stringify(dateVals)}`);
});
