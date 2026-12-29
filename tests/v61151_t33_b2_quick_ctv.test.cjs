'use strict';

/**
 * Times Travel CTV v6.11.51 (Thẻ 33 — Đợt 2/2, Worker w1-b2-quick-ctv, M07: 07.2 / 07.3 / 07.4 / 07.5)
 * Verification suite:
 *   TC01: Hygiene Gate (0 Unicode Emoji, 0 External CDN, 0 'Chờ giá'/'Chờ giá bán' in OpsQuickOrderView, 0 ops/* imports in CtvHub)
 *   TC02: [07.2] KPI 01/2027 Đà Nẵng 6 nhân sự (gồm NV011 Tour Operator -> 'Chưa giao KPI', không hiện 0/không loại)
 *         + tách riêng cảnh báo xung đột HR (NV021, NV028) + khóa dải đọc A68:E385 (bỏ tổng VP 846-848)
 *   TC03: [07.3] CtvHub Điểm & Hạng mốc 0 / 80 / 100 điểm trên CẢ 2 nhánh (nhánh chính renderCtvCorner & nhánh legacy renderCtvVoucherVaultPanel):
 *         luôn đủ 4 mệnh giá 50k/100k/150k/200k, thiếu điểm gắn is-insufficient & không sáng xanh khi bấm, chỉ is-eligible mở xác nhận đổi (0 giảm điểm xếp hạng)
 *   TC04: [07.4] Tạo đơn nhanh ALBA (NCC-000062) 01-03/01/2027:
 *         - Ghép đêm giao mùa 01/01 (Hợp đồng 2026-2027 + phụ thu lễ G34) & 02/01 (Spring Promotion) -> popover hiện tên chương trình từng đêm
 *         - Thiếu giá CTV hoặc NET (kể cả 0) CHỈ hiện 'Chờ NET' (0 'Chờ giá', 0 'Chờ giá bán', 0 '0đ')
 *         - Desktop LUÔN render khung 3 cột .tt-net-inline-dd kể cả khi NCC chưa có NET v4 (catalog fallback, 0 tụt về .ops-combo-dropdown hẹp)
 *         - Chọn phòng điền đúng giá, ngày, số đêm và các ô cùng hàng; Mobile 390px giữ nguyên 100%
 *   TC05: [07.5] Sao chép QR PNG vẽ đủ 3 dòng (Số tiền | Nội dung CK, lời nhắc CK, và mã đơn nội bộ ở dòng cuối; 0 'Tham chiếu', 0 lẫn cache giữa 2 đơn TEST)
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
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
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

// ============================================================================
// TC01: Hygiene Gate & Label Discipline
// ============================================================================
test('v6.11.51 [M07 TC01] Hygiene Gate: 0 Unicode Emoji, 0 External CDN, 0 "Chờ giá"/"Chờ giá bán" in OpsQuickOrderView, 0 ops/* imports in CtvHub', () => {
  const ownedFiles = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/CtvHub.js',
    'tests/v61151_t33_b2_quick_ctv.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const quickSrc = read('src/views/ops/OpsQuickOrderView.js');
  assert.equal(/Chờ giá bán|Chờ giá\b/.test(quickSrc), false, 'OpsQuickOrderView.js MUST NOT contain "Chờ giá" or "Chờ giá bán" — use "Chờ NET" only');

  const ctvSrc = read('src/views/CtvHub.js');
  assert.equal(/(?:src\/views\/ops\/|\.\/ops\/|VisualEditor|LoyaltyAdminPanel)/.test(ctvSrc), false, 'CtvHub.js MUST keep 0-KB CTV isolation');
});

// ============================================================================
// TC02: [07.2] KPI 01/2027 Đà Nẵng 6 người + tách riêng cảnh báo xung đột HR
// ============================================================================
test('v6.11.51 [07.2 TC02] KPI 01/2027: đủ 6 người Đà Nẵng (NV011 Chưa giao KPI, không 0/không loại), tách NV021/NV028 xuống cảnh báo xung đột HR, đọc A68:E385 bỏ tổng VP 846-848', async () => {
  const kpi = await importEsm('functions', '_lib', 'kpiSheetSync.js');

  assert.equal(kpi.CASHFLOW_KPI_ROW68_DETAIL_RANGE, 'A68:E385');
  assert.equal(kpi.CASHFLOW_KPI_ROW68_DETAIL_END_ROW, 385);

  const rawSheetRows = [
    ['Kỳ', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'], // row 68 header (A68:E68)
    ['2027-01', 'VPDN', 'NV012', 'Sales ĐN 12', '80000000'],
    ['2027-01', 'VPDN', 'NV014', 'Sales ĐN 14', '100000000'],
    ['2027-01', 'VPDN', 'NV016', 'Sales ĐN 16', '120000000'],
    ['2027-01', 'VPDN', 'NV017', 'Sales ĐN 17', '90000000'],
    ['2027-01', 'VPDN', 'NV018', 'Sales ĐN 18', '110000000'],
    ['2027-01', 'VPDN', 'NV011', 'Tour Op ĐN 11', '']
  ];
  const parsed = kpi.parseCashflowKpiSheetRows(rawSheetRows, {
    startRowNumber: 68,
    maxDetailRowNumber: 385
  });
  assert.equal(parsed.ok, true);
  const janCompositeMap = parsed.monthsByCompositeKey['2027-01'];
  assert.ok(janCompositeMap, '2027-01 composite targets must be parsed');

  const kpiTargetsByCompositeKey = janCompositeMap;

  const staffRoster = [
    { staffId: 'NV011', staffName: 'Điều hành tour 11', role: 'tour_operator', title: 'Tour Operator', branchCode: 'VPDN', status: 'Đang làm việc' },
    { staffId: 'NV012', staffName: 'Sales 12', role: 'sales', branchCode: 'VPDN', status: 'Đang làm việc' },
    { staffId: 'NV014', staffName: 'Sales 14', role: 'sales', branchCode: 'VPDN', status: 'Đang làm việc' },
    { staffId: 'NV016', staffName: 'Sales 16', role: 'sales', branchCode: 'VPDN', status: 'Đang làm việc' },
    { staffId: 'NV017', staffName: 'Sales 17', role: 'sales', branchCode: 'VPDN', status: 'Đang làm việc' },
    { staffId: 'NV018', staffName: 'Sales 18', role: 'sales', branchCode: 'VPDN', status: 'Đang làm việc' },
    // Conflict staff (isolated into excludedConflictStaff for HR review)
    { staffId: 'NV021', staffName: 'Nhân sự xung đột 21', role: 'sales', branchCode: 'VPDN', status: 'Đang làm việc', crossTabStatusConflict: true, reconcileErrors: ['ROW_17_23_25_CONFLICT'] },
    { staffId: 'NV028', staffName: 'Nhân sự thiếu email 28', role: 'sales', branchCode: 'VPDN', status: 'Đang làm việc', identityMappingStatus: 'MISSING_VERIFIED_EMAIL' },
    // Cleanly excluded non-KPI / probation / departed staff
    { staffId: 'NV030', staffName: 'Lan Anh', role: 'sales', branchCode: 'VPDN', status: 'Đã nghỉ việc' },
    { staffId: 'NV031', staffName: 'Kiều Giang', role: 'sales', branchCode: 'VPDN', status: 'Thử việc', isProbation: true },
    { staffId: 'NV006', staffName: 'Kế toán thuế', role: 'accountant', title: 'Kế toán thuế', branchCode: 'VPDN', status: 'Đang làm việc', isTaxAccountant: true }
  ];

  const eligible = kpi.resolveEligibleKpiStaffForPeriod({
    periodYm: '2027-01',
    branchCode: 'VPDN',
    staffProfiles: staffRoster,
    kpiTargetsByCompositeKey
  });

  assert.equal(eligible.ok, true);
  assert.deepEqual(
    eligible.salesKpiRows.map((r) => r.staffId),
    ['NV011', 'NV012', 'NV014', 'NV016', 'NV017', 'NV018'],
    'Đà Nẵng 01/2027 MUST list all 6 eligible staff including NV011'
  );
  assert.equal(eligible.eligibleSalesCount, 6);
  assert.equal(eligible.assignedSalesCount, 5);
  assert.equal(eligible.unassignedSalesCount, 1);

  const nv011 = eligible.salesKpiRows.find((r) => r.staffId === 'NV011');
  assert.ok(nv011);
  assert.equal(nv011.hasKpi, false);
  assert.equal(nv011.kpiTargetVnd, null, 'Unassigned KPI MUST be null, NEVER 0');
  assert.equal(nv011.kpiStatusLabel, 'Chưa giao KPI');
  assert.equal(nv011.kpiPct, null);
  assert.equal(nv011.kpiPenaltyVnd, null);
  assert.equal(nv011.evaluateAchievementOnlyWhenAssigned, true);

  assert.deepEqual(
    eligible.excludedConflictStaff.map((r) => r.staffId),
    ['NV021', 'NV028'],
    'NV021 and NV028 MUST be isolated into excludedConflictStaff for HR review'
  );
  assert.ok(eligible.excludedConflictStaff.every((r) => r.hrReviewRequired === true));
  assert.equal(eligible.excludedConflictStaff.some((r) => ['NV006', 'NV030', 'NV031'].includes(r.staffId)), false);
});

// ============================================================================
// TC03: [07.3] CtvHub Điểm & Hạng 0 / 80 / 100 điểm — CẢ 2 nhánh (chính & legacy)
// ============================================================================
test('v6.11.51 [07.3 TC03] CtvHub Điểm & Hạng mốc 0 / 80 / 100 điểm đồng bộ cả nhánh chính (renderCtvCorner) lẫn nhánh legacy (renderCtvVoucherVaultPanel)', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const nowMs = Date.parse('2027-02-10T05:00:00Z');

  // --- Branch 1: Primary renderCtvCorner (0 / 80 / 100 điểm) ---
  // 1A: 0 điểm
  await withDom(375, 812, async (win, doc) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const store = ctvHub.createCtvStore(win.localStorage);
    let calls = 0;
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 0, usablePoints: 0, pendingPoints: 0, pointDebt: 0 } },
      onRedeemVoucher: async () => { calls += 1; return { ok: true }; }
    });
    const tiles = [...host.querySelectorAll('[data-redeem-tier-points]')];
    assert.deepEqual(tiles.map((b) => b.getAttribute('data-redeem-tier-points')), ['50', '100', '150', '200']);
    assert.ok(tiles.every((b) => b.classList.contains('is-insufficient') && !b.classList.contains('is-eligible')));
    tiles[1].click(); // Click 100k -> still is-insufficient, NEVER is-eligible, shows shortfall
    const t100 = host.querySelector('[data-redeem-tier-points="100"]');
    assert.equal(t100.classList.contains('is-insufficient'), true);
    assert.equal(t100.classList.contains('is-eligible'), false);
    assert.equal(host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 100 điểm để đổi voucher 100.000đ.');
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);
    assert.equal(calls, 0);
  })();

  // 1B: 80 điểm (50k eligible, 100k/150k/200k insufficient)
  await withDom(1280, 860, async (win, doc) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const store = ctvHub.createCtvStore(win.localStorage);
    const apiCalls = [];
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 80, usablePoints: 80, pendingPoints: 0, pointDebt: 0 } },
      onRedeemVoucher: async (p) => { apiCalls.push(p); return { ok: true, voucherCode: 'TTVC-80-50' }; }
    });
    assert.equal(host.querySelector('[data-redeem-tier-points="50"]').classList.contains('is-eligible'), true);
    for (const p of [100, 150, 200]) {
      const tile = host.querySelector(`[data-redeem-tier-points="${p}"]`);
      assert.equal(tile.classList.contains('is-insufficient'), true);
      assert.equal(tile.classList.contains('is-eligible'), false);
    }
    host.querySelector('[data-redeem-tier-points="100"]').click();
    assert.equal(host.querySelector('[data-redeem-tier-points="100"]').classList.contains('is-insufficient'), true);
    assert.equal(host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 20 điểm để đổi voucher 100.000đ.');
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);

    host.querySelector('[data-redeem-tier-points="50"]').click();
    host.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
    host.querySelector('[data-ctv-redeem-confirm-btn="1"]').click();
    await tick(30);
    assert.equal(apiCalls.length, 1);
    assert.equal(apiCalls[0].points, 50);
    assert.equal(host.querySelector('[data-ctv-loyalty-stat="usable"] .tt-loy-m10-big-num').textContent.trim(), '30');
    assert.match(host.querySelector('[data-ctv-loyalty-stat="tier-points"]').textContent, /80 điểm xếp hạng/);
  })();

  // 1C: 100 điểm (50k & 100k eligible, 150k & 200k insufficient; redeem 100k -> usable=0, tierPoints stays 100)
  await withDom(1280, 860, async (win, doc) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const store = ctvHub.createCtvStore(win.localStorage);
    const apiCalls = [];
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 100, usablePoints: 100, pendingPoints: 0, pointDebt: 0 } },
      onRedeemVoucher: async (p) => { apiCalls.push(p); return { ok: true, voucherCode: 'TTVC-100-100' }; }
    });
    assert.equal(host.querySelector('[data-redeem-tier-points="50"]').classList.contains('is-eligible'), true);
    assert.equal(host.querySelector('[data-redeem-tier-points="100"]').classList.contains('is-eligible'), true);
    assert.equal(host.querySelector('[data-redeem-tier-points="150"]').classList.contains('is-insufficient'), true);
    assert.equal(host.querySelector('[data-redeem-tier-points="200"]').classList.contains('is-insufficient'), true);

    host.querySelector('[data-redeem-tier-points="150"]').click();
    assert.equal(host.querySelector('[data-redeem-tier-points="150"]').classList.contains('is-insufficient'), true);
    assert.equal(host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 50 điểm để đổi voucher 150.000đ.');
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);

    host.querySelector('[data-redeem-tier-points="100"]').click();
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn="1"]').textContent.trim(), 'Đổi voucher 100.000đ');
    host.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
    host.querySelector('[data-ctv-redeem-confirm-btn="1"]').click();
    await tick(30);
    assert.equal(apiCalls.length, 1);
    assert.equal(apiCalls[0].points, 100);
    assert.equal(apiCalls[0].valueVnd, 100000);
    assert.equal(host.querySelector('[data-ctv-loyalty-stat="usable"] .tt-loy-m10-big-num').textContent.trim(), '0');
    assert.match(host.querySelector('[data-ctv-loyalty-stat="tier-points"]').textContent, /100 điểm xếp hạng/);
  })();

  // --- Branch 2: Legacy renderCtvVoucherVaultPanel (0 / 80 / 100 điểm + OFF/debt guards) ---
  await withDom(1280, 860, async (_win, doc) => {
    const enabledPrograms = {
      POINT_REDEEM: { ...ctvHub.DEFAULT_CTV_VOUCHER_PROGRAMS.POINT_REDEEM, enabled: true }
    };

    // 2A: Legacy 0 điểm -> 4 tiles all is-insufficient, clicking 150k shows shortfall and NEVER glows eligible or calls API
    const host0 = doc.createElement('div');
    let calls0 = 0;
    ctvHub.renderCtvVoucherVaultPanel(host0, {
      doc,
      nowMs,
      loyaltySummary: { tierPoints: 0, usablePoints: 0, pendingPoints: 0, pointDebt: 0 },
      voucherPrograms: enabledPrograms,
      onRedeemVoucher: () => { calls0 += 1; }
    });
    const legacy0Tiles = [...host0.querySelectorAll('[data-redeem-tier-points]')];
    assert.deepEqual(legacy0Tiles.map((b) => b.getAttribute('data-redeem-tier-points')), ['50', '100', '150', '200']);
    assert.ok(legacy0Tiles.every((b) => b.classList.contains('tt-loy-m10-redeem-tile') && b.classList.contains('is-insufficient') && !b.classList.contains('is-eligible') && !b.classList.contains('p4primary')));
    legacy0Tiles[2].click();
    assert.equal(host0.querySelector('[data-redeem-tier-points="150"]').classList.contains('is-insufficient'), true);
    assert.equal(host0.querySelector('[data-redeem-tier-points="150"]').classList.contains('is-eligible'), false);
    assert.equal(host0.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 150 điểm để đổi voucher 150.000đ.');
    assert.equal(host0.querySelector('[data-ctv-redeem-trigger-btn]'), null);
    assert.equal(calls0, 0);

    // 2B: Legacy 80 điểm -> 50k is-eligible; 100k/150k/200k is-insufficient
    const host80 = doc.createElement('div');
    const calls80 = [];
    ctvHub.renderCtvVoucherVaultPanel(host80, {
      doc,
      nowMs,
      loyaltySummary: { tierPoints: 80, usablePoints: 80, pendingPoints: 0, pointDebt: 0 },
      voucherPrograms: enabledPrograms,
      onRedeemVoucher: (p) => { calls80.push(p); }
    });
    assert.equal(host80.querySelector('[data-redeem-tier-points="50"]').classList.contains('is-eligible'), true);
    for (const p of [100, 150, 200]) {
      assert.equal(host80.querySelector(`[data-redeem-tier-points="${p}"]`).classList.contains('is-insufficient'), true);
    }
    host80.querySelector('[data-redeem-tier-points="100"]').click();
    assert.equal(host80.querySelector('[data-redeem-tier-points="100"]').classList.contains('is-insufficient'), true);
    assert.equal(host80.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 20 điểm để đổi voucher 100.000đ.');
    assert.equal(host80.querySelector('[data-ctv-redeem-trigger-btn]'), null);

    host80.querySelector('[data-redeem-tier-points="50"]').click();
    host80.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
    assert.ok(host80.querySelector('[data-ctv-redeem-confirm-box="1"]'));
    assert.match(host80.querySelector('[data-ctv-redeem-confirm-box="1"]').textContent, /Điểm xếp hạng không bị giảm/);
    host80.querySelector('[data-ctv-redeem-confirm-btn="1"]').click();
    assert.deepEqual(calls80, [{ points: 50, valueVnd: 50000 }]);

    // 2C: Legacy 100 điểm -> 50k & 100k is-eligible; 150k & 200k is-insufficient
    const host100 = doc.createElement('div');
    const calls100 = [];
    ctvHub.renderCtvVoucherVaultPanel(host100, {
      doc,
      nowMs,
      loyaltySummary: { tierPoints: 100, usablePoints: 100, pendingPoints: 0, pointDebt: 0 },
      voucherPrograms: enabledPrograms,
      onRedeemVoucher: (p) => { calls100.push(p); }
    });
    assert.equal(host100.querySelector('[data-redeem-tier-points="50"]').classList.contains('is-eligible'), true);
    assert.equal(host100.querySelector('[data-redeem-tier-points="100"]').classList.contains('is-eligible'), true);
    assert.equal(host100.querySelector('[data-redeem-tier-points="150"]').classList.contains('is-insufficient'), true);
    assert.equal(host100.querySelector('[data-redeem-tier-points="200"]').classList.contains('is-insufficient'), true);
    host100.querySelector('[data-redeem-tier-points="100"]').click();
    host100.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
    host100.querySelector('[data-ctv-redeem-confirm-btn="1"]').click();
    assert.deepEqual(calls100, [{ points: 100, valueVnd: 100000 }]);
  })();
});

// ============================================================================
// TC04: [07.4] ALBA 01-03/01/2027 ghép đêm + chỉ 'Chờ NET' + Desktop luôn 3 cột .tt-net-inline-dd + Mobile giữ nguyên
// ============================================================================
test('v6.11.51 [07.4 TC04] ALBA 01-03/01/2027 ghép từng đêm (HĐ 2026-2027 + phụ thu lễ G34 & Spring Promotion), chỉ hiện Chờ NET, Desktop luôn 3 cột kể cả chưa có NET v4, Mobile giữ nguyên', async () => {
  const netEngine = await importEsm('functions', '_lib', 'supplierNetV4Engine.js');
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');

  assert.equal(netEngine.NET_V4_WAITING_LABEL, 'Chờ NET');
  assert.equal(netEngine.NET_V4_WAITING_CTV_LABEL, 'Chờ NET');

  const SUP_ALBA = {
    supplierCode: 'NCC-000062',
    name: 'ALBA WELLNESS VALLEY BY FUSION',
    supplierName: 'ALBA WELLNESS VALLEY BY FUSION',
    serviceType: 'hotel',
    region: 'Huế',
    bookingEmail: 'booking@alba.invalid',
    emailVerified: true,
    catalogProducts: []
  };

  // Real Wave 0 engine evaluation for ALBA 01-03/01/2027
  const albaMasterLines = [
    // Room 1: Deluxe Garden View — Contract 2026-2027 covers 01/01 & 02/01
    {
      supplierCode: 'NCC-000062',
      productId: 'alba_dlx',
      roomName: 'Deluxe Garden View',
      programName: 'Hợp đồng 2026-2027',
      dayType: 'all',
      validFrom: '2026-04-01',
      validTo: '2027-03-31',
      standardGuests: '2 NL',
      ctvPriceVnd: 2600000,
      netVnd: 2200000
    },
    // Room 1 holiday surcharge G34 on 01/01/2027 (Tết Dương lịch)
    {
      supplierCode: 'NCC-000062',
      productId: 'alba_sc_g34',
      productDisplay: 'Phụ thu lễ Tết Dương lịch (G34)',
      lineType: 'surcharge',
      isSurcharge: true,
      dayType: 'holiday',
      unit: 'Phòng/đêm',
      validFrom: '2027-01-01',
      validTo: '2027-01-01',
      holidayDates: ['2027-01-01'],
      ctvPriceVnd: 500000,
      netVnd: 400000
    },
    // Room 1: Spring Promotion valid starting 02/01/2027 (lower rate on 02/01, NOT valid on 01/01!)
    {
      supplierCode: 'NCC-000062',
      productId: 'alba_dlx',
      roomName: 'Deluxe Garden View',
      programName: 'Spring Promotion',
      dayType: 'all',
      validFrom: '2027-01-02',
      validTo: '2027-03-31',
      standardGuests: '2 NL',
      ctvPriceVnd: 2100000,
      netVnd: 1800000
    },
    // Room 2: Bungalow Hot Spring — missing CTV & NET -> MUST render 'Chờ NET' (NEVER 'Chờ giá' or '0đ')
    {
      supplierCode: 'NCC-000062',
      productId: 'alba_bung',
      roomName: 'Bungalow 1 Bedroom Hot Spring',
      programName: 'Hợp đồng 2026-2027',
      dayType: 'all',
      validFrom: '2026-04-01',
      validTo: '2027-03-31',
      standardGuests: '2 NL',
      ctvPriceVnd: null,
      netVnd: null
    }
  ];

  const albaRes = netEngine.lookupOrderHotelPricingNet({
    supplierCode: 'NCC-000062',
    checkIn: '2027-01-01',
    checkOut: '2027-01-03',
    roomsCount: 2,
    lines: albaMasterLines
  });

  assert.equal(albaRes.ok, true);
  assert.equal(albaRes.nights, 2);
  const dlxServer = albaRes.rooms.find((r) => r.roomName === 'Deluxe Garden View');
  assert.ok(dlxServer, 'Deluxe Garden View must be returned');
  assert.equal(dlxServer.isMultiProgramBlended, true, '01-03/01/2027 MUST blend Hợp đồng 2026-2027 + Spring Promotion');
  assert.equal(dlxServer.programName, 'Hợp đồng 2026-2027 + Spring Promotion');
  // Night 1: 2.600k + 500k = 3.100k CTV, 2.200k + 400k = 2.600k NET; Night 2: 2.100k CTV, 1.800k NET => Total per room: 5.200k CTV, 4.400k NET
  assert.equal(dlxServer.perRoomCtvTotalVnd, 5200000);
  assert.equal(dlxServer.perRoomNetTotalVnd, 4400000);
  assert.equal(dlxServer.nightlyBreakdown[0].programName, 'Hợp đồng 2026-2027');
  assert.equal(dlxServer.nightlyBreakdown[0].dayType, 'holiday');
  assert.equal(dlxServer.nightlyBreakdown[1].programName, 'Spring Promotion');

  const bungServer = albaRes.rooms.find((r) => r.roomName === 'Bungalow 1 Bedroom Hot Spring');
  assert.ok(bungServer);
  assert.equal(bungServer.perRoomCtvTotalVnd, null);
  assert.equal(bungServer.perRoomNetTotalVnd, null);
  assert.equal(bungServer.ctvStatusLabel, 'Chờ NET');
  assert.equal(bungServer.netStatusLabel, 'Chờ NET');

  // --- Part A: Desktop 1366px with ALBA blended lookup ---
  await withDom(1366, 860, async (win, doc) => {
    const host = doc.createElement('div');
    host.id = 'tt-ops-root';
    doc.body.appendChild(host);

    const dispose = renderOpsQuickOrderView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
      state: { suppliersCache: [SUP_ALBA] },
      client: {
        listSuppliers: async () => ({ suppliers: [SUP_ALBA] }),
        lookupOrderHotelPricingNet: async () => albaRes
      },
      getHotelRoomTypes: async () => ({
        options: ['Deluxe Garden View', 'Bungalow 1 Bedroom Hot Spring'],
        hasCatalogRooms: true,
        loadError: false
      }),
      onToast() {}
    }, {
      orderType: 'BOOKING',
      supplier: SUP_ALBA,
      supplierCode: SUP_ALBA.supplierCode,
      supplierName: SUP_ALBA.name,
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      roomLines: [{ roomName: '', qty: 2, bedType: 'Twin' }]
    });

    try {
      await tick(60);
      const roomInp = host.querySelector('[data-field="roomTypeSelect"]');
      roomInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);

      const dd = host.querySelector('[data-net-inline-dd="hotel"]');
      assert.ok(dd && !dd.hidden && !dd.classList.contains('is-mobile'), 'Desktop MUST render wide 3-column .tt-net-inline-dd');
      assert.equal(dd.classList.contains('ops-combo-dropdown'), false);
      assert.equal(/Chờ giá bán|Chờ giá\b|\b0đ\b/.test(dd.textContent), false, 'Dropdown MUST NEVER show "Chờ giá", "Chờ giá bán", or "0đ"');

      // Missing CTV & NET room shows strictly 'Chờ NET' on BOTH columns
      const bungRow = dd.querySelector('[data-net-dd-option="Bungalow 1 Bedroom Hot Spring"]');
      assert.ok(bungRow);
      assert.equal(bungRow.querySelector('.tt-net-inline-dd-ctv').textContent.trim(), 'Chờ NET');
      assert.equal(bungRow.querySelector('.tt-net-inline-dd-net').textContent.trim(), 'Chờ NET');

      // Blended ALBA room shows nightly breakdown with per-night program labels when clicking price
      const dlxRow = dd.querySelector('[data-net-dd-option="Deluxe Garden View"]');
      assert.ok(dlxRow);
      assert.equal(dlxRow.getAttribute('data-multi-program-blended'), 'true');
      assert.equal(dlxRow.querySelector('.tt-net-inline-dd-ctv').textContent.trim(), '5.200.000');
      assert.equal(dlxRow.querySelector('.tt-net-inline-dd-net').textContent.trim(), '4.400.000');

      dlxRow.querySelector('.tt-net-inline-dd-ctv').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      await tick(20);
      const popover = host.querySelector('[data-nightly-breakdown-popover="Deluxe Garden View"]');
      assert.ok(popover, 'Nightly breakdown popover must open');
      assert.equal(popover.getAttribute('data-multi-program-blended'), 'true');
      assert.ok(popover.textContent.includes('01/01/2027') && popover.textContent.includes('Hợp đồng 2026-2027'));
      assert.ok(popover.textContent.includes('02/01/2027') && popover.textContent.includes('Spring Promotion'));
      assert.ok(popover.textContent.includes('3.100.000') && popover.textContent.includes('2.600.000'));
      assert.ok(popover.textContent.includes('2.100.000') && popover.textContent.includes('1.800.000'));

      // Click Deluxe Garden View row -> fills exact per-night & stay totals, preserves checkIn/checkOut/nights/qty/bedType
      host.querySelector('[data-net-dd-option="Deluxe Garden View"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(25);
      assert.equal(host.querySelector('[data-field="roomTypeSelect"]').value, 'Deluxe Garden View');
      assert.equal(host.querySelector('[data-field="unitSell"]').value, '2.600.000');
      assert.equal(host.querySelector('[data-field="unitNet"]').value, '2.200.000');
      assert.equal(host.querySelector('[data-field="roomQty"]').value, '2');
      assert.equal(host.querySelector('[data-field="bedType"]').value, 'Twin');
      assert.equal(host.querySelector('[data-receivable-value]').textContent.trim(), '10.400.000đ');
      assert.equal(host.querySelector('[data-summary-payable-total]').textContent.trim(), '8.800.000đ');
      assert.equal(host.querySelector('[data-summary-profit-value]').textContent.trim(), 'Lợi nhuận 1.600.000đ');
    } finally {
      dispose();
    }
  })();

  // --- Part B: Desktop 1366px WITHOUT NET v4 (catalog-only fallback) -> STILL wide 3-column .tt-net-inline-dd ---
  await withDom(1366, 860, async (win, doc) => {
    const host = doc.createElement('div');
    host.id = 'tt-ops-root';
    doc.body.appendChild(host);

    const dispose = renderOpsQuickOrderView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
      state: { suppliersCache: [SUP_ALBA] },
      client: {
        listSuppliers: async () => ({ suppliers: [SUP_ALBA] }),
        lookupOrderHotelPricingNet: async () => ({ ok: true, nights: 2, rooms: [] })
      },
      getHotelRoomTypes: async () => ({
        options: ['Deluxe Garden View', 'Bungalow 1 Bedroom Hot Spring', 'Bungalow 2 Bedroom', 'Presidential Villa'],
        hasCatalogRooms: true,
        loadError: false
      }),
      onToast() {}
    }, {
      orderType: 'BOOKING',
      supplier: SUP_ALBA,
      supplierCode: SUP_ALBA.supplierCode,
      supplierName: SUP_ALBA.name,
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      roomLines: [{ roomName: '', qty: 1 }]
    });

    try {
      await tick(60);
      const roomInp = host.querySelector('[data-field="roomTypeSelect"]');
      roomInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);

      const dd = host.querySelector('[data-net-inline-dd="hotel"]');
      assert.ok(dd && !dd.hidden, 'Desktop catalog fallback MUST render .tt-net-inline-dd');
      assert.equal(dd.classList.contains('tt-net-inline-dd'), true);
      assert.equal(dd.classList.contains('ops-combo-dropdown'), false, 'Desktop MUST NEVER collapse to narrow .ops-combo-dropdown');
      assert.equal(dd.getAttribute('data-net-dd-source'), 'catalog');
      const head = dd.querySelector('[data-net-dd-header="hotel"]');
      assert.ok(head && head.textContent.includes('Hạng phòng') && head.textContent.includes('Giá CTV / 2 đêm') && head.textContent.includes('NET / 2 đêm'));
      const catOpt = dd.querySelector('[data-net-dd-option="Deluxe Garden View"]');
      assert.ok(catOpt);
      assert.equal(catOpt.querySelector('.tt-net-inline-dd-ctv').textContent.trim(), 'Chờ NET');
      assert.equal(catOpt.querySelector('.tt-net-inline-dd-net').textContent.trim(), 'Chờ NET');

      catOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(20);
      assert.equal(host.querySelector('[data-field="roomTypeSelect"]').value, 'Deluxe Garden View');
    } finally {
      dispose();
    }
  })();

  // --- Part C: Mobile 390px intact (.is-mobile + Chờ NET on missing price) ---
  await withDom(390, 844, async (win, doc) => {
    const host = doc.createElement('div');
    host.id = 'tt-ops-root';
    doc.body.appendChild(host);

    const dispose = renderOpsQuickOrderView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
      state: { suppliersCache: [SUP_ALBA] },
      client: {
        listSuppliers: async () => ({ suppliers: [SUP_ALBA] }),
        lookupOrderHotelPricingNet: async () => albaRes
      },
      getHotelRoomTypes: async () => ({
        options: ['Deluxe Garden View', 'Bungalow 1 Bedroom Hot Spring'],
        hasCatalogRooms: true,
        loadError: false
      }),
      onToast() {}
    }, {
      orderType: 'BOOKING',
      supplier: SUP_ALBA,
      supplierCode: SUP_ALBA.supplierCode,
      supplierName: SUP_ALBA.name,
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      roomLines: [{ roomName: '', qty: 1 }]
    });

    try {
      await tick(60);
      host.querySelector('[data-field="roomTypeSelect"]').dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);
      const mobDd = host.querySelector('[data-net-inline-dd="hotel"]');
      assert.ok(mobDd && mobDd.classList.contains('is-mobile'), 'Mobile MUST keep .is-mobile layout');
      assert.equal(mobDd.querySelector('[data-net-dd-header]'), null, 'Mobile keeps 0 table header');
      const bungMob = mobDd.querySelector('[data-net-dd-option="Bungalow 1 Bedroom Hot Spring"]');
      assert.equal(bungMob.querySelector('[data-mobile-price="ctv"]').textContent.trim(), 'Chờ NET');
      assert.equal(bungMob.querySelector('[data-mobile-price="net"]').textContent.trim(), 'Chờ NET');
    } finally {
      dispose();
    }
  })();
});

// ============================================================================
// TC05: [07.5] QR PNG 3 dòng (Số tiền | Nội dung CK, lời nhắc, mã đơn nội bộ), 0 'Tham chiếu', 0 lẫn cache
// ============================================================================
test('v6.11.51 [07.5 TC05] OpsVietQr PNG vẽ đủ 3 dòng footer kèm orderCode hiện tại ở dưới cùng, bỏ "Tham chiếu", 2 đơn TEST khác mã độc lập hoàn toàn', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');

  assert.deepEqual(qrMod.buildQrFooterLines({ amount: 5200000, orderCode: 'TIMESBK3301' }), {
    line1: 'Số tiền: 5.200.000đ | Nội dung CK: TIMESBK3301',
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: 'TIMESBK3301'
  });
  assert.deepEqual(qrMod.buildQrFooterLines({ amount: 8800000, orderCode: ' timesbk3302 ' }), {
    line1: 'Số tiền: 8.800.000đ | Nội dung CK: TIMESBK3302',
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: 'TIMESBK3302'
  });

  await withDom(1280, 860, async (_win, doc) => {
    const drawnCalls = [];
    patchCanvasForHappyDom(doc, drawnCalls);

    for (const code of ['TIMESBK3301', 'TIMESBK3302']) {
      drawnCalls.length = 0;
      const built = qrMod.buildVietQrPayload({
        dataEnv: 'live',
        bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
        amount: 5200000,
        orderCode: code,
        allowOverRemaining: true
      });
      assert.equal(built.ok, true);
      qrMod.renderOrderQrPngCanvas({
        qrPayload: built.qrPayload,
        amount: 5200000,
        orderCode: code,
        isPilotMock: false,
        doc
      });
      assert.deepEqual(drawnCalls.map((d) => d.text), [
        `Số tiền: 5.200.000đ | Nội dung CK: ${code}`,
        'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
        code
      ], `QR PNG MUST draw exact 3-line footer ending with ${code}`);
      assert.equal(drawnCalls.some((d) => /tham\s*chiếu/i.test(d.text)), false, 'QR PNG MUST NEVER draw "Tham chiếu"');
    }
  })();
});
