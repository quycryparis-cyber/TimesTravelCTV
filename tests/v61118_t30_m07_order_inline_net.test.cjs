'use strict';

/**
 * Times Travel CTV v6.11.18 (T30-M07 — Batch 3):
 * Compact Inline NET Dropdowns & Editable NET for Quick Order + Detailed Order (NET-03..NET-07)
 *  1. Hygiene (0 Emoji, 0 CDN) & Tingee payment-service-only exclusion in both Quick & Detailed Order
 *  2. Tickets Desktop (NET-03 / NET-04) & Mobile (NET-07) + needsDate guard + exact totals (2.350k / 1.990k / 360k)
 *  3. Sales NET override preservation (edit + manual clear -> Chờ NET), unlocked auto-fill, scope reset & locked order snapshot
 *  4. Hotels Desktop (NET-05) & Mobile (NET-06): stay-period filtering, 2-night weekday+weekend sum (4.900k / 4.250k),
 *     missing-night NET -> Chờ NET, click-only nightly breakdown popover, room qty multiplier, 0 explanatory sentences
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const FORBIDDEN_EXPLANATORY_PHRASES = [
  'Hạng phòng phù hợp ngày lưu trú',
  'Có 2 mức giá theo đêm',
  'bấm giá xem chi tiết',
  'bấm vào giá để xem'
];

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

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
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

const SUP_TINGEE = {
  supplierCode: 'TINGEE',
  name: 'Tingee',
  supplierName: 'Tingee',
  serviceType: 'payment_service',
  supplierType: 'payment_service',
  isPaymentServiceOnly: true
};

const SUP_KKDAY = {
  supplierCode: 'KKDAY',
  name: 'KKDAY',
  supplierName: 'KKDAY',
  serviceType: 'ticket',
  region: 'Toàn quốc',
  bookingEmail: 'b2b@kkday.invalid',
  emailVerified: true
};

const SUP_HOTEL = {
  supplierCode: 'KS_SAMPLE',
  name: 'Khách sạn mẫu',
  supplierName: 'Khách sạn mẫu',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'booking@kssample.invalid',
  emailVerified: true
};

function makeVinWondersTicketResponse() {
  return {
    ok: true,
    needsDate: false,
    useDate: '2027-02-15',
    attractions: [{ attractionId: 'vw_pq', attractionName: 'VinWonders Phú Quốc' }],
    tickets: [
      {
        ticketId: 'vw_entry',
        name: 'Vé vào cửa VinWonders',
        attractionId: 'vw_pq',
        attractionName: 'VinWonders Phú Quốc',
        ruleSummary: 'NL >=140cm · TE 100-<140cm',
        audiences: [
          { key: 'NL', shortLabel: 'NL', label: 'NL >= 140cm', ctvUnitVnd: 850000, netUnitVnd: 720000 },
          { key: 'TE', shortLabel: 'TE', label: 'TE 100-<140cm', ctvUnitVnd: 650000, netUnitVnd: 550000 }
        ]
      },
      {
        ticketId: 'vw_combo',
        name: 'Combo VinWonders + Safari',
        attractionId: 'vw_pq',
        attractionName: 'VinWonders Phú Quốc',
        ruleSummary: 'NL >=140cm · TE 100-<140cm',
        audiences: [
          { key: 'NL', shortLabel: 'NL', label: 'NL >= 140cm', ctvUnitVnd: 1400000, netUnitVnd: 1200000 },
          { key: 'TE', shortLabel: 'TE', label: 'TE 100-<140cm', ctvUnitVnd: 1000000, netUnitVnd: null }
        ]
      },
      {
        ticketId: 'vw_night',
        name: 'Vé Night Safari',
        attractionId: 'vw_pq',
        attractionName: 'VinWonders Phú Quốc',
        ruleSummary: 'NL >=140cm · TE 100-<140cm',
        audiences: [
          { key: 'NL', shortLabel: 'NL', label: 'NL >= 140cm', ctvUnitVnd: 700000, netUnitVnd: null },
          { key: 'TE', shortLabel: 'TE', label: 'TE 100-<140cm', ctvUnitVnd: 530000, netUnitVnd: null }
        ]
      }
    ]
  };
}

function makeHotelNet2NightResponse() {
  return {
    ok: true,
    nights: 2,
    rooms: [
      {
        roomId: 'rm_dlx_dbl',
        roomName: 'Deluxe Double',
        programTitle: 'HĐ 2027',
        occupancyLabel: '2 NL · 1 phòng · HĐ 2027',
        eligible: true,
        nightlyBreakdown: [
          { date: '2027-02-19', dayType: 'Ngày thường', ctvVnd: 2200000, netVnd: 1850000 },
          { date: '2027-02-20', dayType: 'Cuối tuần', ctvVnd: 2700000, netVnd: 2400000 }
        ]
      },
      {
        roomId: 'rm_dlx_twn',
        roomName: 'Deluxe Twin',
        programTitle: 'HĐ 2027',
        occupancyLabel: '2 NL · 1 phòng · HĐ 2027',
        eligible: true,
        nightlyBreakdown: [
          { date: '2027-02-19', dayType: 'Ngày thường', ctvVnd: 2400000, netVnd: 2100000 },
          { date: '2027-02-20', dayType: 'Cuối tuần', ctvVnd: 2900000, netVnd: 2600000 }
        ]
      },
      {
        roomId: 'rm_suite',
        roomName: 'Suite',
        programTitle: 'HĐ 2027',
        occupancyLabel: '2 NL · 1 phòng · HĐ 2027',
        eligible: true,
        nightlyBreakdown: [
          { date: '2027-02-19', dayType: 'Ngày thường', ctvVnd: 4100000, netVnd: 3600000 },
          { date: '2027-02-20', dayType: 'Cuối tuần', ctvVnd: 4500000, netVnd: null }
        ]
      },
      {
        roomId: 'rm_expired_2026',
        roomName: 'Old Season 2026 Out Of Period',
        programTitle: 'HĐ 2026',
        eligible: false,
        inPeriod: false,
        nightlyBreakdown: []
      }
    ]
  };
}

// ============================================================================
// 1. Hygiene & Tingee Exclusion in both Quick Order & Detailed Order
// ============================================================================
test('v6.11.18 [M07 1/5] Hygiene (0 Emoji, 0 CDN) & Tingee strictly excluded from Quick & Detailed supplier pickers', withDom(1366, 768, async (win, doc) => {
  for (const rel of [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'assets/ops-workspace.css',
    'tests/v61118_t30_m07_order_inline_net.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const detailedMod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const quickMod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');

  assert.equal(detailedMod.isPaymentServiceOnlyOrderSupplier(SUP_TINGEE), true);
  assert.equal(detailedMod.isPaymentServiceOnlyOrderSupplier({ supplierCode: 'DVTT_TINGEE', name: 'Cổng thu hộ Tingee' }), true);
  assert.equal(detailedMod.isPaymentServiceOnlyOrderSupplier(SUP_KKDAY), false);
  assert.equal(detailedMod.isPaymentServiceOnlyOrderSupplier(SUP_HOTEL), false);

  const filtered = quickMod.filterOrderCreateSuppliersList([SUP_TINGEE, SUP_KKDAY, SUP_HOTEL]);
  assert.deepEqual(filtered.map((s) => s.supplierCode), ['KKDAY', 'KS_SAMPLE']);

  // Verify Quick Order passes forOrderCreate: true and excludes Tingee even from pre-cached state
  const quickListCalls = [];
  const qHost = doc.createElement('div');
  doc.body.appendChild(qHost);
  const disposeQ = quickMod.renderOpsQuickOrderView(qHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async (filter) => {
        quickListCalls.push(filter);
        return { suppliers: [SUP_TINGEE, SUP_KKDAY, SUP_HOTEL] };
      }
    },
    onToast() {}
  }, { orderType: 'RETAIL_SERVICE', serviceType: 'ticket' });

  await waitFor(() => quickListCalls.length >= 1, { label: 'quick listSuppliers called' });
  assert.equal(quickListCalls[0].forOrderCreate, true);

  const qSupInp = qHost.querySelector('[data-field="supplierName"]');
  qSupInp.value = 'Tingee';
  qSupInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(30);
  assert.equal(qHost.querySelector('[data-supplier-option="TINGEE"]'), null, 'Tingee must NEVER appear in Quick Order dropdown');
  disposeQ();

  // Verify Detailed Order passes forOrderCreate: true and excludes Tingee even when pre-cached
  const detListCalls = [];
  const dHost = doc.createElement('div');
  doc.body.appendChild(dHost);
  const hDet = detailedMod.renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async (filter) => {
        detListCalls.push(filter);
        return { suppliers: [SUP_TINGEE, SUP_KKDAY, SUP_HOTEL] };
      }
    },
    onToast() {}
  }, {
    orderType: 'RETAIL_SERVICE',
    items: [{ serviceType: 'ticket', expanded: true }]
  });

  await waitFor(() => detListCalls.length >= 1, { label: 'detailed listSuppliers called' });
  assert.equal(detListCalls[0].forOrderCreate, true);

  const dSupInp = dHost.querySelector('[data-service-index] input[placeholder*="nhà cung cấp"]');
  dSupInp.value = 'Tingee';
  dSupInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(30);
  assert.equal(dHost.textContent.includes('TINGEE'), false, 'Tingee must NEVER appear in Detailed Order dropdown');
  hDet.destroy();
}));

// ============================================================================
// 2. Tickets Desktop (NET-03 & NET-04) — needsDate guard, inline dropdown, audience rows & exact totals
// ============================================================================
test('v6.11.18 [M07 2/5] Tickets Desktop (NET-03 / NET-04): needsDate guard, compact inline dropdown, audience rows & exact totals (2.350k / 1.990k / 360k)', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // Part A: Missing useDate shows "Chọn ngày để xem giá" and NEVER reports 0đ
  const hostNoDate = doc.createElement('div');
  doc.body.appendChild(hostNoDate);
  const hNoDate = renderOpsDetailedOrderView(hostNoDate, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [SUP_KKDAY] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KKDAY] }),
      lookupOrderTicketPricingNet: async () => ({ ok: true, needsDate: true, tickets: [] })
    },
    onToast() {}
  }, {
    orderType: 'RETAIL_SERVICE',
    guestRepName: 'Nguyễn Văn A',
    items: [{
      serviceType: 'ticket',
      supplierCode: 'KKDAY',
      supplierName: 'KKDAY',
      ticketAttractionName: 'VinWonders Phú Quốc',
      checkIn: '',
      adults: 2,
      children: 1,
      expanded: true
    }]
  });

  const needDateEl = hostNoDate.querySelector('[data-ticket-pricing-state="needs_date"]');
  assert.ok(needDateEl, 'Must show needs_date status when useDate is missing');
  assert.equal(needDateEl.textContent.trim(), 'Chọn ngày để xem giá');
  hNoDate.destroy();

  // Part B: With useDate = 2027-02-15 -> inline dropdown NET-03 -> select ticket -> NET-04 audience table
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const lookupCalls = [];
  const createdPayloads = [];
  const h = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [SUP_KKDAY] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KKDAY] }),
      lookupOrderTicketPricingNet: async (p) => {
        lookupCalls.push(p);
        return makeVinWondersTicketResponse();
      },
      createDetailedOrder: async (payload) => {
        createdPayloads.push(payload);
        return { orderCode: 'TIMESDV61118', items: [] };
      }
    },
    onToast() {}
  }, {
    orderType: 'RETAIL_SERVICE',
    guestRepName: 'Nguyễn Văn A',
    items: [{
      serviceType: 'ticket',
      supplierCode: 'KKDAY',
      supplierName: 'KKDAY',
      ticketAttractionName: 'VinWonders Phú Quốc',
      checkIn: '2027-02-15',
      adults: 2,
      children: 1,
      expanded: true
    }]
  });

  await waitFor(() => lookupCalls.length >= 1, { label: 'ticket pricing lookup called' });
  const tkSearch = host.querySelector('[data-field="ticketTypeSearch"]');
  assert.ok(tkSearch, 'Loại vé search input rendered');
  tkSearch.dispatchEvent(new win.Event('focus', { bubbles: true }));
  await tick(20);

  const dd = host.querySelector('[data-net-inline-dd="ticket"]');
  assert.ok(dd && !dd.hidden, 'Inline ticket dropdown opens inside card');
  assert.equal(dd.closest('[data-service-index]') !== null, true, 'Dropdown stays strictly inside service card');
  assert.equal(doc.querySelector('.ops-modal-backdrop'), null, 'Must NOT open modal popup');

  // Desktop NET-03 header check + 0 explanatory sentences
  const ddHead = dd.querySelector('[data-net-dd-header="ticket"]');
  assert.ok(ddHead.textContent.includes('Loại vé'));
  assert.ok(ddHead.textContent.includes('Giá CTV / vé'));
  assert.ok(ddHead.textContent.includes('NET / vé'));
  assert.ok(ddHead.textContent.includes('15/02/2027'));
  for (const forbidden of FORBIDDEN_EXPLANATORY_PHRASES) {
    assert.equal(dd.textContent.includes(forbidden), false, `Must NOT show explanatory phrase: ${forbidden}`);
  }
  assert.ok(dd.textContent.includes('TE Chờ NET'), 'Partial missing NET shows TE Chờ NET');
  assert.ok(dd.textContent.includes('Chờ NET'), 'Full missing NET shows Chờ NET');

  // Click "Vé vào cửa VinWonders" -> closes dropdown, generates NET-04 audience table
  const optEntry = dd.querySelector('[data-net-dd-option="vw_entry"]');
  assert.ok(optEntry);
  optEntry.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
  await tick(20);

  const audTable = host.querySelector('[data-ticket-audience-table="true"]');
  assert.ok(audTable, 'NET-04 audience table rendered right below Loại vé');
  const nlRow = audTable.querySelector('[data-ticket-audience-row="NL"]');
  const teRow = audTable.querySelector('[data-ticket-audience-row="TE"]');
  assert.ok(nlRow && teRow, 'Auto-generated NL and TE rows');
  assert.ok(nlRow.textContent.includes('NL >= 140cm'));
  assert.ok(teRow.textContent.includes('TE 100-<140cm'));

  // Exact values: 2 x 850k + 1 x 650k = 2.350.000 CTV, 2 x 720k + 1 x 550k = 1.990.000 NET, 360.000 Profit
  assert.equal(nlRow.querySelector('[data-ticket-line-field="qty"]').value, '2');
  assert.equal(teRow.querySelector('[data-ticket-line-field="qty"]').value, '1');
  assert.equal(nlRow.querySelector('[data-ticket-line-field="unitSell"]').value, '850.000');
  assert.equal(nlRow.querySelector('[data-ticket-line-field="unitNet"]').value, '720.000');
  assert.equal(teRow.querySelector('[data-ticket-line-field="unitSell"]').value, '650.000');
  assert.equal(teRow.querySelector('[data-ticket-line-field="unitNet"]').value, '550.000');
  assert.equal(audTable.querySelector('[data-ticket-table-qty-summary]').textContent.trim(), '2 NL + 1 TE = 3 vé');
  assert.equal(audTable.querySelector('[data-ticket-table-sell-total]').textContent.trim(), '2.350.000đ');
  assert.equal(host.querySelector('[data-ticket-count-badge]').textContent.trim(), '3 vé');

  // NO "Sửa" label or extra NET column inside audience table
  assert.equal(audTable.textContent.includes('Sửa'), false, 'Editable NET must NOT render Sửa label');

  // Finance summary check
  assert.equal(host.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '2.350.000đ');
  assert.equal(host.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), '1.990.000đ');
  assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), '360.000đ');

  // Per-row note saved on order line only
  const nlNote = nlRow.querySelector('[data-ticket-line-field="lineNote"]');
  nlNote.value = 'Khách trưởng thành';
  nlNote.dispatchEvent(new win.Event('input', { bubbles: true }));

  host.querySelector('[data-action="save-order"]').click();
  await waitFor(() => createdPayloads.length === 1, { label: 'ticket order created' });
  assert.equal(createdPayloads[0].totalReceivable, 2350000);
  assert.equal(createdPayloads[0].totalPayable, 1990000);
  assert.equal(createdPayloads[0].items[0].roomLines[0].lineNote, 'Khách trưởng thành');

  h.destroy();
}));

// ============================================================================
// 3. Sales NET Override Preservation (Edit + Clear -> Chờ NET), Auto-Fill, Scope Reset & Locked Order
// ============================================================================
test('v6.11.18 [M07 3/5] Sales NET override preservation (edit + clear -> Chờ NET), unlocked auto-fill, scope reset & locked read-only snapshot', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView, reconcileLineNetWithMaster } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // Unit contract checks for reconcileLineNetWithMaster
  const scope1 = 'KKDAY|vinwonders|vw_entry|2027-02-15|NL';
  const scope2 = 'KKDAY|vinwonders|vw_entry|2027-02-20|NL';

  // A. Unlocked line currently Chờ NET (null) without manual override -> auto-fills when master has NET
  const autoLine = { unitNet: null, netManualOverride: false, netScopeKey: scope1 };
  reconcileLineNetWithMaster(autoLine, 720000, scope1, { isOrderLocked: false });
  assert.equal(autoLine.unitNet, 720000);

  // B. Sales edited NET manually -> master update for SAME scope MUST NOT overwrite
  const editedLine = { unitNet: 700000, netManualOverride: true, netScopeKey: scope1 };
  reconcileLineNetWithMaster(editedLine, 760000, scope1, { isOrderLocked: false });
  assert.equal(editedLine.unitNet, 700000);
  assert.equal(editedLine.netManualOverride, true);

  // C. Sales cleared NET to blank (null = Chờ NET) -> master update for SAME scope MUST NOT overwrite
  const clearedLine = { unitNet: null, netManualOverride: true, netScopeKey: scope1 };
  reconcileLineNetWithMaster(clearedLine, 760000, scope1, { isOrderLocked: false });
  assert.equal(clearedLine.unitNet, null);
  assert.equal(clearedLine.netManualOverride, true);

  // D. Scope changed (new date) -> resets netManualOverride and calculates from master for new scope
  reconcileLineNetWithMaster(clearedLine, 790000, scope2, { isOrderLocked: false });
  assert.equal(clearedLine.netManualOverride, false);
  assert.equal(clearedLine.unitNet, 790000);
  assert.equal(clearedLine.netScopeKey, scope2);

  // E. Locked order preserves snapshot (never overwritten even on scope mismatch)
  const lockedLine = { unitNet: 720000, netManualOverride: false, netScopeKey: scope1, isLocked: true };
  reconcileLineNetWithMaster(lockedLine, 999000, scope2, { isOrderLocked: true });
  assert.equal(lockedLine.unitNet, 720000);

  // DOM verification: clearing TE NET input -> netManualOverride=true & Finance switches to "Chờ NET" (never fake 0!)
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const created = [];
  const h = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [SUP_KKDAY] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KKDAY] }),
      lookupOrderTicketPricingNet: async () => makeVinWondersTicketResponse(),
      createDetailedOrder: async (p) => { created.push(p); return { orderCode: 'TIMESDV61119', items: [] }; }
    },
    onToast() {}
  }, {
    orderType: 'RETAIL_SERVICE',
    guestRepName: 'Nguyễn Văn B',
    items: [{
      serviceType: 'ticket',
      supplierCode: 'KKDAY',
      supplierName: 'KKDAY',
      ticketAttractionName: 'VinWonders Phú Quốc',
      checkIn: '2027-02-15',
      adults: 2,
      children: 1,
      expanded: true
    }]
  });

  await tick(40);
  const tkSearch = host.querySelector('[data-field="ticketTypeSearch"]');
  tkSearch.dispatchEvent(new win.Event('focus', { bubbles: true }));
  await tick(20);
  host.querySelector('[data-net-dd-option="vw_entry"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
  await tick(20);

  // Clear TE NET input to blank -> Chờ NET
  const teNetInp = host.querySelector('[data-ticket-audience-row="TE"] [data-ticket-line-field="unitNet"]');
  teNetInp.value = '';
  teNetInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(20);

  assert.equal(host.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), 'Chờ NET');
  assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), 'Chờ NET');

  host.querySelector('[data-action="save-order"]').click();
  await waitFor(() => created.length === 1, { label: 'saved with cleared NET override' });
  const savedTe = created[0].items[0].roomLines.find((r) => r.audienceKey === 'TE');
  assert.equal(savedTe.unitNet, null);
  assert.equal(savedTe.netManualOverride, true);
  h.destroy();
}));

// ============================================================================
// 4. Hotels Desktop (NET-05): Stay-Period Filter, 2-Night Sum (4.900k / 4.250k), Click-Only Breakdown & Qty Multiplier
// ============================================================================
test('v6.11.18 [M07 4/5] Hotels Desktop (NET-05): stay-period eligible rooms only, 4.900k/4.250k 2-night sum, missing-night -> Chờ NET, click-only breakdown, 0 explanatory text', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const hotelLookupCalls = [];
  const h = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [SUP_HOTEL] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_HOTEL] }),
      lookupOrderHotelPricingNet: async (p) => {
        hotelLookupCalls.push(p);
        return makeHotelNet2NightResponse();
      }
    },
    getHotelRoomTypes: async () => ({ options: ['Deluxe Double', 'Deluxe Twin', 'Suite'], hasCatalogRooms: true, loadError: false }),
    onToast() {}
  }, {
    orderType: 'BOOKING',
    guestRepName: 'Nguyễn Văn A',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS_SAMPLE',
      supplierName: 'Khách sạn mẫu',
      checkIn: '2027-02-19',
      checkOut: '2027-02-21',
      adults: 2,
      children: 0,
      roomLines: [{ roomName: '', qty: 1 }],
      expanded: true
    }]
  });

  await waitFor(() => hotelLookupCalls.length >= 1, { label: 'hotel net pricing lookup called' });
  await tick(30);

  const roomSearch = host.querySelector('[data-field="roomTypeSelect"]');
  assert.ok(roomSearch);
  roomSearch.dispatchEvent(new win.Event('focus', { bubbles: true }));
  await tick(20);

  const dd = host.querySelector('[data-net-inline-dd="hotel"]');
  assert.ok(dd && !dd.hidden, 'Inline hotel dropdown rendered inside card');
  assert.equal(dd.closest('[data-service-index]') !== null, true);

  // Header & ZERO explanatory sentences
  const ddHead = dd.querySelector('[data-net-dd-header="hotel"]');
  assert.ok(ddHead.textContent.includes('Hạng phòng'));
  assert.ok(ddHead.textContent.includes('Giá CTV / 2 đêm'));
  assert.ok(ddHead.textContent.includes('NET / 2 đêm'));
  for (const forbidden of FORBIDDEN_EXPLANATORY_PHRASES) {
    assert.equal(dd.textContent.includes(forbidden), false, `Must NOT contain: ${forbidden}`);
  }

  // Out-of-period room strictly excluded
  assert.equal(dd.textContent.includes('Old Season 2026 Out Of Period'), false, 'Out-of-period room must be filtered out');

  // Deluxe Double shows 4.900.000 CTV & 4.250.000 NET; Suite missing night 2 NET shows Chờ NET
  const dlxOpt = dd.querySelector('[data-net-dd-option="Deluxe Double"]');
  assert.ok(dlxOpt.textContent.includes('4.900.000'));
  assert.ok(dlxOpt.textContent.includes('4.250.000'));
  const suiteOpt = dd.querySelector('[data-net-dd-option="Suite"]');
  assert.ok(suiteOpt.textContent.includes('8.600.000'));
  assert.ok(suiteOpt.textContent.includes('Chờ NET'), 'Missing NET on any night must show Chờ NET total');

  // Nightly breakdown is hidden until user explicitly clicks the price number
  assert.equal(dd.querySelector('[data-nightly-breakdown-popover]'), null, 'Breakdown hidden before click');
  const priceTrigger = dlxOpt.querySelector('[data-net-dd-price-trigger="true"]');
  priceTrigger.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  await tick(20);
  const popover = dd.querySelector('[data-nightly-breakdown-popover="Deluxe Double"]');
  assert.ok(popover, 'Clicking price opens nightly breakdown popover');
  assert.ok(popover.textContent.includes('19/02/2027'));
  assert.ok(popover.textContent.includes('2.200.000'));
  assert.ok(popover.textContent.includes('1.850.000'));
  assert.ok(popover.textContent.includes('20/02/2027'));
  assert.ok(popover.textContent.includes('2.700.000'));
  assert.ok(popover.textContent.includes('2.400.000'));

  // Select Deluxe Double -> fills totals 4.900.000 / 4.250.000 / profit 650.000
  dd.querySelector('[data-net-dd-option="Deluxe Double"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
  await tick(20);
  assert.equal(host.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '4.900.000đ');
  assert.equal(host.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), '4.250.000đ');
  assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), '650.000đ');

  // Change room qty to 2 -> multiplies to 9.800.000 CTV / 8.500.000 NET / 1.300.000 profit
  const qtyInp = host.querySelector('[data-field="roomQty"]');
  qtyInp.value = '2';
  qtyInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(20);
  assert.equal(host.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '9.800.000đ');
  assert.equal(host.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), '8.500.000đ');
  assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), '1.300.000đ');

  h.destroy();
}));

// ============================================================================
// 5. Mobile (390px) Compact 2-Column List (NET-06 Hotel & NET-07 Ticket — Quick Order)
// ============================================================================
test('v6.11.18 [M07 5/5] Mobile 390px (NET-06 Hotel & NET-07 Ticket in Quick Order): 0 table headers, 0 CTV/NET labels, exact 2-col stacked prices & aria-labels', withDom(390, 844, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');

  // Part A: NET-06 Mobile Hotel Dropdown in Quick Order
  const hHost = doc.createElement('div');
  doc.body.appendChild(hHost);
  const disposeH = renderOpsQuickOrderView(hHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [SUP_HOTEL] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_HOTEL] }),
      lookupOrderHotelPricingNet: async () => makeHotelNet2NightResponse()
    },
    getHotelRoomTypes: async () => ({ options: ['Deluxe Double', 'Deluxe Twin', 'Suite'], hasCatalogRooms: true, loadError: false }),
    onToast() {}
  }, {
    orderType: 'BOOKING',
    supplier: SUP_HOTEL,
    supplierCode: 'KS_SAMPLE',
    supplierName: 'Khách sạn mẫu',
    checkIn: '2027-02-19',
    checkOut: '2027-02-21',
    roomLines: [{ roomName: '', qty: 1 }]
  });

  await tick(50);
  const roomInp = hHost.querySelector('[data-field="roomTypeSelect"]');
  assert.ok(roomInp);
  roomInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
  await tick(20);

  const hDd = hHost.querySelector('[data-net-inline-dd="hotel"]');
  assert.ok(hDd && !hDd.hidden && hDd.classList.contains('is-mobile'), 'Mobile hotel dropdown uses is-mobile 2-col layout');
  assert.equal(hDd.querySelector('[data-net-dd-header]'), null, 'NET-06 Mobile must have ZERO table header');
  assert.equal(hDd.textContent.includes('Giá CTV'), false, 'NET-06 Mobile must have ZERO CTV text labels');
  assert.equal(/\bCTV\b/.test(hDd.textContent), false, 'NET-06 Mobile must have ZERO CTV label');

  const dlxMob = hDd.querySelector('[data-net-dd-option="Deluxe Double"]');
  assert.equal(dlxMob.querySelector('[data-mobile-price="ctv"]').textContent.trim(), '4.900.000');
  assert.equal(dlxMob.querySelector('[data-mobile-price="net"]').textContent.trim(), '4.250.000');
  assert.ok(dlxMob.getAttribute('aria-label').includes('4.900.000đ'), 'Accessible aria-label preserved for screen reader');

  const suiteMob = hDd.querySelector('[data-net-dd-option="Suite"]');
  assert.equal(suiteMob.querySelector('[data-mobile-price="ctv"]').textContent.trim(), '8.600.000');
  assert.equal(suiteMob.querySelector('[data-mobile-price="net"]').textContent.trim(), 'Chờ NET');

  // Original form elements preserved intact
  assert.ok(hHost.querySelector('[data-field="roomQty"]'), 'Số phòng preserved');
  assert.ok(hHost.querySelector('[data-quick-action="add-room-line"]'), '+ Hạng phòng preserved');
  assert.ok(hHost.querySelector('[data-qv10-card="email-supplier"]'), 'Email nhà cung cấp preserved');
  disposeH();

  // Part B: NET-07 Mobile Ticket Dropdown in Quick Order
  const tHost = doc.createElement('div');
  doc.body.appendChild(tHost);
  const disposeT = renderOpsQuickOrderView(tHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [SUP_KKDAY] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KKDAY] }),
      lookupOrderTicketPricingNet: async () => makeVinWondersTicketResponse()
    },
    onToast() {}
  }, {
    orderType: 'RETAIL_SERVICE',
    serviceType: 'ticket',
    supplier: SUP_KKDAY,
    supplierCode: 'KKDAY',
    supplierName: 'KKDAY',
    ticketAttractionName: 'VinWonders Phú Quốc',
    checkIn: '2027-02-15',
    adults: 2,
    children: 1
  });

  await tick(50);
  assert.equal(tHost.querySelector('[data-ticket-count-badge]').textContent.trim(), '2 NL · 1 TE');
  const tkInp = tHost.querySelector('[data-field="ticketTypeSearch"]');
  tkInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
  await tick(20);

  const tDd = tHost.querySelector('[data-net-inline-dd="ticket"]');
  assert.ok(tDd && !tDd.hidden && tDd.classList.contains('is-mobile'), 'Mobile ticket dropdown uses is-mobile 2-col layout');
  assert.equal(tDd.querySelector('[data-net-dd-header]'), null, 'NET-07 Mobile must have ZERO table header');
  assert.equal(tDd.textContent.includes('Giá CTV'), false, 'NET-07 Mobile must have ZERO CTV text labels');
  assert.equal(/\bCTV\b/.test(tDd.textContent), false, 'NET-07 Mobile must have ZERO CTV label');

  const vwMob = tDd.querySelector('[data-net-dd-option="vw_entry"]');
  assert.equal(vwMob.querySelector('[data-mobile-price="ctv"]').textContent.trim(), '2.350.000');
  assert.equal(vwMob.querySelector('[data-mobile-price="net"]').textContent.trim(), '1.990.000');
  assert.ok(vwMob.getAttribute('aria-label').includes('2.350.000đ'));

  const comboMob = tDd.querySelector('[data-net-dd-option="vw_combo"]');
  assert.equal(comboMob.querySelector('[data-mobile-price="ctv"]').textContent.trim(), '3.800.000');
  assert.equal(comboMob.querySelector('[data-mobile-price="net"]').textContent.trim(), 'Chờ NET');

  // Selecting ticket on Quick Order populates audience table & updates Quick Summary totals
  vwMob.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
  await tick(20);
  assert.equal(tHost.querySelector('[data-receivable-value]').textContent.trim(), '2.350.000đ');
  assert.equal(tHost.querySelector('[data-summary-payable-total]').textContent.trim(), '1.990.000đ');
  assert.equal(tHost.querySelector('[data-summary-profit-value]').textContent.trim(), 'Lợi nhuận 360.000đ');
  disposeT();
}));
