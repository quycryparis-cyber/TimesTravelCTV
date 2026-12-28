'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 844 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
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

/**
 * Helper to build a 28-column (A..AB) row for hidden tab `_WEB_OPENING_2027` (`gid=2027010100`).
 */
function makeOpeningRow28({
  snapshotId = 'OPENING-2027-ICT',
  cutoffIct = '2027-01-01T00:00:00+07:00',
  capturedAtIct = '2027-01-01T00:05:00+07:00',
  sourceModifiedAt = '2026-12-31T23:50:00+07:00',
  sourceProductCode = '',
  supplierName = '',
  legacySupplierCode = '',
  verifiedWebSupplierCode = '',
  contractFundId = '',
  unit = 'Đêm',
  commitAtSource = '',
  openingYear = '',
  months = {},
  sourceSummaryRow = '',
  checkStatus = 'ĐÃ KIỂM',
  sourceUpdatedAt = '2026-12-31',
  note = ''
} = {}) {
  const row = new Array(28).fill('');
  row[0] = snapshotId;
  row[1] = cutoffIct;
  row[2] = capturedAtIct;
  row[3] = sourceModifiedAt;
  row[4] = sourceProductCode;
  row[5] = supplierName;
  row[6] = legacySupplierCode;
  row[7] = verifiedWebSupplierCode;
  row[8] = contractFundId;
  row[9] = unit;
  row[10] = commitAtSource;
  row[11] = openingYear;
  for (let m = 1; m <= 12; m += 1) {
    const mk = `T${m}`;
    row[11 + m] = months[mk] !== undefined ? months[mk] : '';
  }
  row[24] = sourceSummaryRow;
  row[25] = checkStatus;
  row[26] = sourceUpdatedAt;
  row[27] = note;
  return row;
}

function makeOpeningSheetValues({ b2Status = 'ĐÃ CHỐT 00:00:00 01/01/2027 ICT', dataRows = [] } = {}) {
  const headerRow5 = [
    'SNAPSHOT_ID', 'CUTOFF_ICT', 'CAPTURED_AT_ICT', 'SOURCE_MODIFIED_AT',
    'MÃ SP NGUỒN', 'TÊN NCC', 'MÃ NCC CŨ (CHỈ TRUY VẾT)', 'MÃ NCC WEB XÁC MINH',
    'ID HĐ/QUỸ WEB', 'ĐƠN VỊ', 'COMMIT/MUA TẠI NGUỒN', 'ĐẦU KỲ NĂM',
    'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
    'DÒNG NGUỒN TỔNG HỢP', 'TRẠNG THÁI KIỂM', 'MỐC CẬP NHẬT NGUỒN', 'GHI CHÚ'
  ];
  return [
    ['SNAPSHOT ĐẦU KỲ 2027 (_WEB_OPENING_2027)'],
    ['TRẠNG THÁI', b2Status],
    ['CUTOFF', '2027-01-01T00:00:00+07:00'],
    [],
    headerRow5,
    ...dataRows
  ];
}

/* ==================== TC01: _WEB_OPENING_2027 Parser, Anti-Fake-Zero, Marriott Split, Hoiana C27 & C4=MÃ NCC WEB ==================== */

test('v6.11.18 [TC01] _WEB_OPENING_2027 (gid=2027010100): constants, CHỜ CHỐT anti-fake-zero, verified H/I mapping, separate Marriott, Hoiana C27 pending & Tổng hợp C4=MÃ NCC WEB', async () => {
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');

  // 1) Exact required constants
  assert.equal(engine.COMMIT_2027_OPENING_TAB_NAME, '_WEB_OPENING_2027');
  assert.equal(engine.COMMIT_2027_OPENING_GID, '2027010100');
  assert.equal(engine.COMMIT_2027_CUTOFF_ISO, '2027-01-01T00:00:00+07:00');
  assert.equal(engine.COMMIT_2027_SNAPSHOT_ID, 'OPENING-2027-ICT');
  assert.equal(engine.COMMIT_2027_OPENING_COLUMNS.length, 28);
  assert.ok(engine.COMMIT_2027_V3_READ_RANGES.some((r) => r.includes('_WEB_OPENING_2027')));

  const catalog = {
    'NCC-000070': { supplierCode: 'NCC-000070', name: 'Shilla Monogram Đà Nẵng', region: 'Đà Nẵng', active: true },
    'NCC-000242': { supplierCode: 'NCC-000242', name: 'Marriott Non Nước Beach Villas', region: 'Đà Nẵng', active: true },
    'NCC-000195': { supplierCode: 'NCC-000195', name: 'Prince Đà Nẵng', region: 'Đà Nẵng', active: true },
    'NCC-000168': { supplierCode: 'NCC-000168', name: 'Voucher ANYA Premier Quy Nhơn', region: 'Bình Định', active: true }
  };

  // 2) B2 = "CHỜ CHỐT ..." -> MUST NOT coerce to 0, MUST be WAITING_CUTOFF & atomic import NO-OP!
  const waitingSheet = makeOpeningSheetValues({
    b2Status: 'CHỜ CHỐT 00:00:00 01/01/2027 ICT',
    dataRows: [
      makeOpeningRow28({
        sourceProductCode: 'SHL',
        supplierName: 'Shilla Monogram Đà Nẵng',
        legacySupplierCode: 'TTKS070',
        verifiedWebSupplierCode: 'NCC-000070',
        contractFundId: 'CF-2027-SHILLA',
        unit: 'Đêm',
        commitAtSource: '1.500',
        openingYear: '100',
        months: { T1: '60', T2: '40' },
        sourceSummaryRow: '10'
      })
    ]
  });

  const parsedWait = engine.parseCommit2027OpeningTabValues(waitingSheet, { suppliersByCode: catalog });
  assert.equal(parsedWait.status, 'WAITING_CUTOFF');
  assert.equal(parsedWait.isSnapshotClosed, false);
  assert.equal(parsedWait.verifiedCount, 0);
  assert.equal(parsedWait.rows[0].status, 'WAITING_CUTOFF');
  assert.equal(parsedWait.rows[0].isVerified, false);
  assert.equal(parsedWait.rows[0].verifiedOpeningValue, null, 'WAITING_CUTOFF MUST NOT coerce opening value to 0');

  const waitImport = engine.importCommit2027OpeningSnapshot(null, parsedWait, { suppliersByCode: catalog });
  assert.equal(waitImport.applied, false);
  assert.equal(waitImport.status, 'WAITING_CUTOFF');
  assert.equal(waitImport.importedCount, 0);
  assert.equal(Object.keys(waitImport.store.recordsByKey).length, 0);

  // 3) B2 = "ĐÃ CHỐT" -> maps verified H/I cleanly; keeps Marriott Resort & Spa separate; Hoiana C27 empty & blank opening cell stay PENDING_VERIFICATION (null, NOT 0)
  const closedSheet = makeOpeningSheetValues({
    b2Status: 'ĐÃ CHỐT 00:00:00 01/01/2027 ICT',
    dataRows: [
      makeOpeningRow28({
        sourceProductCode: 'SHL',
        supplierName: 'Shilla Monogram Đà Nẵng',
        legacySupplierCode: 'TTKS070',
        verifiedWebSupplierCode: 'NCC-000070',
        contractFundId: 'CF-2027-SHILLA',
        unit: 'Đêm',
        commitAtSource: '1.500',
        openingYear: '100',
        months: { T1: '60', T2: '40' },
        sourceSummaryRow: '10'
      }),
      makeOpeningRow28({
        sourceProductCode: 'MNN',
        supplierName: 'Marriott Non Nước Beach Villas',
        legacySupplierCode: 'MNN',
        verifiedWebSupplierCode: 'NCC-000242',
        contractFundId: 'CF-2027-MNN',
        unit: 'VND',
        commitAtSource: '6.720.000.000',
        openingYear: '334.800.000',
        months: { T1: '84.028.875', T2: '250.771.125' },
        sourceSummaryRow: '6'
      }),
      // Separate Marriott property with NO verified code -> MUST NOT guess/merge into Marriott Non Nước!
      makeOpeningRow28({
        sourceProductCode: 'MRS',
        supplierName: 'Marriott Resort & Spa Đà Nẵng',
        legacySupplierCode: '',
        verifiedWebSupplierCode: '',
        contractFundId: 'CF-2027-MRS',
        unit: 'Đêm',
        commitAtSource: '500',
        openingYear: '25',
        sourceSummaryRow: '29'
      }),
      // Hoiana Residences row 27 (C27 trống / CHỜ MÃ WEB) -> stays PENDING_VERIFICATION, NOT 0!
      makeOpeningRow28({
        sourceProductCode: 'HOI',
        supplierName: 'Hoiana Residences',
        legacySupplierCode: '',
        verifiedWebSupplierCode: 'CHỜ MÃ WEB',
        contractFundId: 'CF-2027-HOIANA',
        unit: 'Đêm',
        commitAtSource: '400',
        openingYear: '12',
        sourceSummaryRow: '27'
      }),
      // Empty opening cell L on Prince -> MUST NOT coerce blank cell to 0!
      makeOpeningRow28({
        sourceProductCode: 'PRC',
        supplierName: 'Prince Đà Nẵng',
        legacySupplierCode: 'PRC',
        verifiedWebSupplierCode: 'NCC-000195',
        contractFundId: 'CF-2027-PRINCE',
        unit: 'Đêm',
        commitAtSource: '1.000',
        openingYear: '',
        sourceSummaryRow: '5'
      })
    ]
  });

  const parsedClosed = engine.parseCommit2027OpeningTabValues(closedSheet, { suppliersByCode: catalog });
  assert.equal(parsedClosed.status, 'PARTIAL_VERIFIED');
  assert.equal(parsedClosed.verifiedCount, 2);
  assert.equal(parsedClosed.pendingCount, 3);

  const shillaRec = parsedClosed.byContractFundId['CF-2027-SHILLA'];
  assert.equal(shillaRec.isVerified, true);
  assert.equal(shillaRec.verifiedWebSupplierCode, 'NCC-000070');
  assert.equal(shillaRec.verifiedOpeningValue, 100);
  assert.equal(shillaRec.verifiedMonthlyOpening.T1, 60);
  assert.equal(shillaRec.verifiedMonthlyOpening.T2, 40);
  assert.equal(
    shillaRec.idempotencyKey,
    engine.buildOpeningSnapshotKey({ snapshotId: 'OPENING-2027-ICT', contractFundId: 'CF-2027-SHILLA', period: 'YEAR', unit: 'NIGHTS' })
  );

  const mnnRec = parsedClosed.byContractFundId['CF-2027-MNN'];
  assert.equal(mnnRec.isVerified, true);
  assert.equal(mnnRec.verifiedWebSupplierCode, 'NCC-000242');
  assert.equal(mnnRec.verifiedOpeningValue, 334.8);

  const mrsRow = parsedClosed.rows.find((r) => r.contractFundId === 'CF-2027-MRS');
  assert.equal(mrsRow.status, 'PENDING_VERIFICATION');
  assert.equal(mrsRow.verifiedOpeningValue, null, 'Distinct Marriott property without verified code MUST NOT guess by name');

  const hoianaRow = parsedClosed.rows.find((r) => r.contractFundId === 'CF-2027-HOIANA');
  assert.equal(hoianaRow.status, 'PENDING_VERIFICATION');
  assert.equal(hoianaRow.verifiedWebSupplierCode, '');
  assert.equal(hoianaRow.verifiedOpeningValue, null, 'Hoiana Residences C27 chờ mã MUST NOT coerce to 0');

  const princeRow = parsedClosed.rows.find((r) => r.contractFundId === 'CF-2027-PRINCE');
  assert.equal(princeRow.status, 'PENDING_VERIFICATION');
  assert.equal(princeRow.verificationReason, 'EMPTY_OPENING_VALUE');
  assert.equal(princeRow.verifiedOpeningValue, null, 'Empty opening cell MUST NOT coerce to 0');

  // 4) Tab `Tổng hợp` (`gid=202701`) reads C4 = MÃ NCC WEB (prioritizing C, A hidden internal key, ignoring TTKS & CHỜ MÃ WEB)
  const parsedV3 = engine.parseCommit2027V3ValueRanges([
    {
      range: "'Tổng hợp'!A1:P250",
      values: [
        ['THEO DÕI COMMIT 2027'],
        ['Cập nhật: 27/12/2026'],
        [],
        ['KHOA_DONG', 'Tên khách sạn / NCC', 'MÃ NCC WEB', 'Commit / Mua', 'Đã bán', 'Còn lại', '%', 'Tình trạng', 'Nguồn', 'Ghi chú', 'Đơn vị', 'ID HĐ/QUỸ WEB'],
        ['ROW-SHL', 'Shilla Monogram Đà Nẵng', 'NCC-000070', '1.500', '100', '1.400', '6,7%', 'Đã chốt', 'Commit', '', 'Đêm', 'CF-2027-SHILLA'],
        ['ROW-HOI', 'Hoiana Residences', 'CHỜ MÃ WEB', '400', '12', '388', '3%', 'Chờ mã', 'Commit', '', 'Đêm', 'CF-2027-HOIANA'],
        ['ROW-TK', 'Old Tourkit Row', 'TTKS999', '100', '5', '95', '5%', 'Chờ mã', 'Commit', '', 'Đêm', 'CF-2027-TK']
      ]
    },
    { range: "'Theo tháng'!A1:P250", values: [] },
    { range: "'Mốc HĐ'!A1:P250", values: [] },
    { range: "'_WEB_OPENING_2027'!A1:AB250", values: closedSheet }
  ]);

  assert.equal(parsedV3.summaryRows[0].webSupplierCode, 'NCC-000070');
  assert.equal(parsedV3.summaryRows[0].internalRowKey, 'ROW-SHL');
  assert.equal(parsedV3.summaryRows[1].webSupplierCode, '', 'Hoiana C27 CHỜ MÃ WEB must stay empty');
  assert.equal(parsedV3.summaryRows[1].sheetSupplierCode, '');
  assert.equal(parsedV3.summaryRows[2].webSupplierCode, '', 'Legacy Tourkit TTKS999 must be ignored');
  assert.equal(parsedV3.tabsRead.opening.gid, 2027010100);
  assert.equal(parsedV3.opening2027.verifiedCount, 2);
});

/* ==================== TC02: Shilla 1.500 nights: Opening 100 + Web 80 = 180 / 1.320 -> Delta -2 = 178 / 1.322 -> Re-import 3x identical ==================== */

test('v6.11.18 [TC02] Shilla 1.500 đêm: opening 100 + new Web 80 = 180/1.320, delta -2 = 178/1.322, 3x re-import 100% idempotent & independent Sheet', async () => {
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');

  const suppliersByCode = {
    'NCC-000070': { supplierCode: 'NCC-000070', shortSupplierCode: 'NCC-000070', name: 'Shilla Monogram Đà Nẵng', region: 'Đà Nẵng', active: true }
  };

  const openingSheetValues = makeOpeningSheetValues({
    b2Status: 'ĐÃ CHỐT',
    dataRows: [
      makeOpeningRow28({
        sourceProductCode: 'SHL',
        supplierName: 'Shilla Monogram Đà Nẵng',
        verifiedWebSupplierCode: 'NCC-000070',
        contractFundId: 'CF-2027-SHILLA',
        unit: 'Đêm',
        commitAtSource: '1.500',
        openingYear: '100',
        months: { T1: '60', T2: '40' },
        sourceSummaryRow: '10'
      })
    ]
  });

  // Import #1
  const imp1 = engine.importCommit2027OpeningSnapshot(null, openingSheetValues, { suppliersByCode });
  assert.equal(imp1.ok, true);
  assert.equal(imp1.applied, true);
  assert.equal(imp1.importedCount, 1);

  const snapshot = {
    syncedAt: '2027-01-10T09:00:00+07:00',
    summaryRows: [
      {
        contractFundId: 'CF-2027-SHILLA',
        productCode: 'SHL',
        hotelName: 'Shilla Monogram Đà Nẵng',
        webSupplierCode: 'NCC-000070',
        sheetSupplierCode: 'NCC-000070',
        category: 'commit',
        unit: 'Đêm',
        commitAmount: 1500,
        soldAmount: 105, // Independent Sheet number (MUST NOT be added into Web!)
        remainingAmount: 1395
      }
    ],
    monthlyRows: [
      {
        contractFundId: 'CF-2027-SHILLA',
        productCode: 'SHL',
        hotelName: 'Shilla Monogram Đà Nẵng',
        unit: 'Đêm',
        monthsByStayDate: { T1: 65, T2: 40 }
      }
    ],
    milestones: [
      { contractFundId: 'CF-2027-SHILLA', hotelName: 'Shilla Monogram Đà Nẵng', period: 'Tháng 01', baseTargetMillion: 150, effectiveTargetMillion: 150, soldMillion: 65 },
      { contractFundId: 'CF-2027-SHILLA', hotelName: 'Shilla Monogram Đà Nẵng', period: 'Quý I', baseTargetMillion: 400, effectiveTargetMillion: 400, soldMillion: 105 }
    ]
  };

  // Web orders:
  // - 1 pre-cutoff order (created 2026-12-20) -> 10 nights in 2027 -> ALREADY in opening, MUST be excluded from eligibleNewWebSold!
  // - 1 legacy re-entered order (created 2027-01-05, has legacyOriginalOrderId) -> 6 nights -> MUST be excluded from eligibleNewWebSold!
  // - 2 eligible post-cutoff Web orders (created >= 2027-01-01T00:00:00+07:00): T1 = 50 nights, T2 = 30 nights -> total 80 nights!
  const legacyConfirmedItems = [
    {
      orderCode: 'TIMESBK-PRE-01',
      supplierCode: 'NCC-000070',
      supplierCodeRef: 'SHL-PRE',
      createdAt: '2026-12-20T10:00:00+07:00',
      checkIn: '2027-01-05',
      checkOut: '2027-01-10',
      totalRooms: 2, // 10 nights pre-cutoff
      itemStatus: 'confirmed'
    },
    {
      orderCode: 'TIMESBK-LINK-01',
      legacyOriginalOrderId: 'LEGACY-SHL-2026-01',
      supplierCode: 'NCC-000070',
      supplierCodeRef: 'SHL-LINK',
      createdAt: '2027-01-05T10:00:00+07:00',
      checkIn: '2027-01-11',
      checkOut: '2027-01-14',
      totalRooms: 2, // 6 nights linked to legacy opening
      itemStatus: 'confirmed'
    },
    {
      orderCode: 'TIMESBK-NEW-T1',
      supplierCode: 'NCC-000070',
      supplierCodeRef: 'SHL-NEW-1',
      createdAt: '2027-01-01T00:00:00+07:00', // Exact cutoff ICT -> eligible!
      checkIn: '2027-01-10',
      checkOut: '2027-01-20',
      totalRooms: 5, // 50 nights in T1
      itemStatus: 'confirmed'
    },
    {
      orderCode: 'TIMESBK-NEW-T2',
      supplierCode: 'NCC-000070',
      supplierCodeRef: 'SHL-NEW-2',
      createdAt: '2027-01-08T15:30:00+07:00',
      checkIn: '2027-02-01',
      checkOut: '2027-02-11',
      totalRooms: 3, // 30 nights in T2
      itemStatus: 'confirmed'
    }
  ];

  // Step 1: Opening 100 + New Web 80 = 180 / Remaining Web = 1.320 (Sheet stays independent 105 / 1.395!)
  const board1 = engine.buildCommit2027EngineBoard({
    snapshot,
    openingStore: imp1.store,
    suppliersByCode,
    legacyConfirmedItems,
    actor: { isSuperAdmin: true }
  });

  const shilla1 = board1.rows[0];
  assert.equal(shilla1.openingApplied, true);
  assert.equal(shilla1.verifiedOpeningValue, 100);
  assert.equal(shilla1.eligibleNewWebSold, 80);
  assert.equal(shilla1.verifiedLegacyDeltaTotal, 0);
  assert.equal(shilla1.webSold, 180, 'Opening 100 + eligible Web 80 = 180');
  assert.equal(shilla1.remainingWeb, 1320, '1500 - 180 = 1320');
  assert.equal(shilla1.sheetSold, 105, 'Sheet remains strictly independent (NEVER added into Web)');
  assert.equal(shilla1.remainingSheet, 1395);
  assert.equal(shilla1.monthlyWeb.T1, 110, 'T1: opening 60 + new Web 50 = 110');
  assert.equal(shilla1.monthlyWeb.T2, 70, 'T2: opening 40 + new Web 30 = 70');
  assert.equal(shilla1.quarterlyWeb.Q1, 180);
  assert.equal(shilla1.percentAchievedWeb, 12);
  assert.equal(board1.milestones[0].webSoldForPeriod, 110, 'Milestone T1 includes opening');
  assert.equal(board1.milestones[1].webSoldForPeriod, 180, 'Milestone Q1 includes opening');

  // Step 2: Cancel 2 opening nights in T1 via applyOpeningLegacyDelta -> 178 / 1.322 (immutable snapshot stays 100!)
  const deltaRes1 = engine.applyOpeningLegacyDelta(imp1.store, {
    deltaEventId: 'DELTA-SHILLA-CANCEL-01',
    eventVersion: 'v1',
    contractFundId: 'CF-2027-SHILLA',
    unit: 'Đêm',
    deltaType: 'cancel_opening_booking',
    deltaValue: -2,
    monthlyDeltas: { T1: -2 },
    reason: 'Khách hủy 2 đêm của đơn đầu kỳ 2027 sau mốc cutoff',
    legacyEvidence: { legacyOriginalOrderId: 'LEGACY-SHL-2026-01', supplierCodeRef: 'SHL-CNX-02' }
  });
  assert.equal(deltaRes1.ok, true);
  assert.equal(deltaRes1.applied, true);
  assert.equal(deltaRes1.store.byContractFundId['CF-2027-SHILLA'].verifiedOpeningValue, 100, 'Immutable opening snapshot MUST NOT be mutated');

  // Re-applying identical delta event -> idempotent no-op!
  const deltaResDup = engine.applyOpeningLegacyDelta(deltaRes1.store, {
    deltaEventId: 'DELTA-SHILLA-CANCEL-01',
    eventVersion: 'v1',
    contractFundId: 'CF-2027-SHILLA',
    unit: 'Đêm',
    deltaValue: -2,
    monthlyDeltas: { T1: -2 },
    reason: 'Duplicate retry',
    legacyEvidence: 'LEGACY-SHL-2026-01'
  });
  assert.equal(deltaResDup.ok, true);
  assert.equal(deltaResDup.idempotentDuplicate, true);
  assert.equal(deltaResDup.applied, false);

  const board2 = engine.buildCommit2027EngineBoard({
    snapshot,
    openingStore: deltaResDup.store,
    suppliersByCode,
    legacyConfirmedItems,
    actor: { isSuperAdmin: true }
  });
  const shilla2 = board2.rows[0];
  assert.equal(shilla2.verifiedOpeningValue, 100);
  assert.equal(shilla2.verifiedLegacyDeltaTotal, -2);
  assert.equal(shilla2.webSold, 178, '100 + 80 - 2 = 178');
  assert.equal(shilla2.remainingWeb, 1322, '1500 - 178 = 1322');
  assert.equal(shilla2.monthlyWeb.T1, 108, 'T1: 60 + 50 - 2 = 108');
  assert.equal(shilla2.monthlyWeb.T2, 70);
  assert.equal(shilla2.quarterlyWeb.Q1, 178);
  assert.equal(board2.unitTotals.nights.webSoldTotal, 178);
  assert.equal(board2.unitTotals.nights.remainingWebTotal, 1322);

  // Step 3: Re-import `_WEB_OPENING_2027` 3 times consecutively -> MUST stay 178 / 1.322 every single time!
  let rollingStore = deltaResDup.store;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const reImp = engine.importCommit2027OpeningSnapshot(rollingStore, openingSheetValues, { suppliersByCode });
    assert.equal(reImp.ok, true);
    assert.equal(reImp.importedCount, 0, `Re-import #${attempt} MUST NOT create duplicate records`);
    assert.equal(reImp.unchangedCount, 1);
    rollingStore = reImp.store;

    const bCheck = engine.buildCommit2027EngineBoard({
      snapshot,
      openingStore: rollingStore,
      suppliersByCode,
      legacyConfirmedItems,
      actor: { isSuperAdmin: true }
    });
    assert.equal(bCheck.rows[0].webSold, 178, `Re-import #${attempt}: webSold MUST stay 178`);
    assert.equal(bCheck.rows[0].remainingWeb, 1322, `Re-import #${attempt}: remainingWeb MUST stay 1322`);
  }
});

/* ==================== TC03: Cross-year 31/12/2026->03/01/2027 x 2 rooms = 4 nights, Cutoff ICT, Legacy Dedup, Strict 3-Unit Separation ==================== */

test('v6.11.18 [TC03] Cross-year 31/12/2026->03/01/2027 x 2 rooms = 4 nights, ICT cutoff boundary, legacyOriginalOrderId anti-double-count & strict Đêm/VND/VC isolation', async () => {
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');

  // 1) Cross-year night split: 31/12/2026 -> 03/01/2027 x 2 rooms = 4 nights in 2027 (night 31/12/2026 excluded, checkout 03/01/2027 excluded!)
  const split = engine.splitStayNightsByMonthAndQuarter('2026-12-31', '2027-01-03', 2, 2027, 15_000_000);
  assert.equal(split.totalBookingNights, 6);
  assert.equal(split.totalNightsInYear, 4);
  assert.equal(split.byMonth.T1, 4);
  assert.equal(split.byQuarter.Q1, 4);
  assert.equal(split.revenueVndInYear, 10_000_000);

  // 2) Exact ICT cutoff boundary (`2027-01-01T00:00:00+07:00`)
  const beforeCutoff = engine.classifyCommit2027OrderByCutoff({
    orderCode: 'ORD-PRE',
    createdAt: '2026-12-31T23:59:59+07:00'
  });
  assert.equal(beforeCutoff.classification, 'PRE_CUTOFF_OPENING');
  assert.equal(beforeCutoff.isEligibleNewWeb, false);

  const exactCutoff = engine.classifyCommit2027OrderByCutoff({
    orderCode: 'ORD-AT-CUTOFF',
    createdAt: '2027-01-01T00:00:00+07:00'
  });
  assert.equal(exactCutoff.classification, 'POST_CUTOFF_NEW_WEB');
  assert.equal(exactCutoff.isEligibleNewWeb, true);

  const reEnteredLegacy = engine.classifyCommit2027OrderByCutoff({
    orderCode: 'ORD-REENTER',
    createdAt: '2027-01-05T11:00:00+07:00',
    legacyOriginalOrderId: 'SHEET-2026-088'
  });
  assert.equal(reEnteredLegacy.classification, 'LEGACY_OPENING_LINKED');
  assert.equal(reEnteredLegacy.isEligibleNewWeb, false);

  // 3) computeCommit2027WebSoldWithOpening: combines opening + cross-year post-cutoff order + ignores pre-cutoff & legacy-linked + isolates units!
  const openingNights = {
    contractFundId: 'CF-2027-TEST',
    unitCode: 'NIGHTS',
    isVerified: true,
    verifiedOpeningValue: 20,
    verifiedMonthlyOpening: { T1: 20 }
  };

  const mixedOrders = [
    // Created AT exact cutoff with cross-year 31/12/2026 -> 03/01/2027 x 2 rooms = 4 nights in 2027!
    {
      orderCode: 'ORD-CROSS-2027',
      status: 'confirmed',
      createdAt: '2027-01-01T00:00:00+07:00',
      checkIn: '2026-12-31',
      checkOut: '2027-01-03',
      totalRooms: 2,
      totalPayable: 15_000_000
    },
    // Pre-cutoff booking -> excluded
    {
      orderCode: 'ORD-OLD',
      status: 'confirmed',
      createdAt: '2026-12-31T23:59:59+07:00',
      checkIn: '2027-01-05',
      checkOut: '2027-01-08',
      totalRooms: 2
    },
    // Re-entered legacy booking after cutoff -> excluded via legacyOriginalOrderId
    {
      orderCode: 'ORD-LEGACY-MIGRATED',
      legacyOriginalOrderId: 'LEG-001',
      status: 'confirmed',
      createdAt: '2027-01-03T08:00:00+07:00',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      totalRooms: 3
    },
    // Voucher order -> MUST NEVER be converted to room nights!
    {
      orderCode: 'ORD-VC-01',
      status: 'confirmed',
      serviceType: 'voucher',
      unit: 'VC',
      voucherQty: 10,
      createdAt: '2027-01-02T09:00:00+07:00',
      checkIn: '2027-01-15',
      checkOut: '2027-01-16',
      totalRooms: 10
    }
  ];

  const nightCalc = engine.computeCommit2027WebSoldWithOpening({
    openingRecord: openingNights,
    orders: mixedOrders,
    targetAmount: 22, // Over-target check: 20 + 4 = 24 > 22 -> remainingWeb = -2!
    unit: 'Đêm'
  });
  assert.equal(nightCalc.eligibleNewWebSold, 4, 'Only 4 cross-year nights counted; pre-cutoff, legacy-linked & voucher excluded');
  assert.equal(nightCalc.webSold2027, 24);
  assert.equal(nightCalc.remainingWeb, -2, 'Negative remaining preserved with over-target warning');
  assert.equal(nightCalc.webOverTarget, true);
  assert.equal(nightCalc.overTargetWarning, 'Vượt chỉ tiêu');
  assert.equal(nightCalc.monthlyWeb2027.T1, 24);
  assert.equal(nightCalc.preCutoffOpeningOrders.length, 1);
  assert.equal(nightCalc.legacyLinkedOrders.length, 1);

  // Voucher calculation stays strictly in VC (10 VC, never includes hotel nights!)
  const vcCalc = engine.computeCommit2027WebSoldWithOpening({
    openingRecord: { contractFundId: 'CF-2027-VC', unitCode: 'VOUCHER', isVerified: true, verifiedOpeningValue: 50, verifiedMonthlyOpening: { T1: 50 } },
    orders: mixedOrders,
    targetAmount: 200,
    unit: 'VC'
  });
  assert.equal(vcCalc.eligibleNewWebSold, 10);
  assert.equal(vcCalc.webSold2027, 60);
  assert.equal(vcCalc.remainingWeb, 140);

  // Revenue calculation stays strictly in trđ (prorated 10M -> 10 trđ, never mixes nights!)
  const revCalc = engine.computeCommit2027WebSoldWithOpening({
    openingRecord: { contractFundId: 'CF-2027-REV', unitCode: 'REVENUE_TRD', isVerified: true, verifiedOpeningValue: 100, verifiedMonthlyOpening: { T1: 100 } },
    orders: mixedOrders,
    targetAmount: 500,
    unit: 'VND'
  });
  assert.equal(revCalc.eligibleNewWebSold, 10);
  assert.equal(revCalc.webSold2027, 110);
  assert.equal(revCalc.remainingWeb, 390);

  // Delta unit mismatch MUST be rejected (never subtract VC from Đêm!)
  const badDelta = engine.applyOpeningLegacyDelta(
    { byContractFundId: { 'CF-2027-TEST': openingNights }, recordsByKey: {}, deltasByEventKey: {} },
    {
      deltaEventId: 'DELTA-BAD-UNIT',
      contractFundId: 'CF-2027-TEST',
      unit: 'VC',
      deltaValue: -1,
      reason: 'Unit mismatch test',
      legacyEvidence: 'LEG-BAD'
    }
  );
  assert.equal(badDelta.ok, false);
  assert.equal(badDelta.error, 'UNIT_MISMATCH');
});

/* ==================== TC04: UI V3 Hygiene (0 extra Opening columns/banners) & Mobile Header M05 Fix (360/390/430px) ==================== */

test('v6.11.18 [TC04] OpsCommit2027View: preserves exact V3 table (0 extra Opening column/banner), shows combined Web 178/1.322, collapsed tech audit & clean Mobile Header M05 on 360/390/430px', async () => {
  const { renderOpsCommit2027View } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');

  const board = {
    schemaVersion: 'commit_2027_v3',
    syncStatus: 'synced',
    syncedAt: '2027-01-10T09:00:00+07:00',
    sourceSheetId: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ/edit',
    targetYear: 2027,
    canViewPerformanceAndMilestones: true,
    canMapProduct: true,
    canApproveMapping: true,
    opening2027Summary: {
      tabName: '_WEB_OPENING_2027',
      gid: '2027010100',
      snapshotId: 'OPENING-2027-ICT',
      status: 'PARTIAL_VERIFIED',
      verifiedAppliedCount: 1,
      pendingCount: 1,
      appliedDeltaCount: 1,
      readOnly: true
    },
    unitTotals: {
      nights: { unit: 'Đêm', unitDisplay: 'Đêm', commitTotal: 1900, webSoldTotal: 178, sheetSoldTotal: 117 },
      revenue: { unit: 'VND', unitDisplay: 'trđ', commitMillion: 6720, webSoldMillion: 334.8, sheetSoldMillion: 334.8 },
      voucher: { unit: 'Voucher', unitDisplay: 'VC', commitTotal: 1001, webSoldTotal: 300, sheetSoldTotal: 300 }
    },
    rows: [
      {
        recordKey: 'CF-2027-SHILLA',
        contractFundId: 'CF-2027-SHILLA',
        productCode: 'SHL',
        canonicalSupplierCode: 'NCC-000070',
        displaySupplierCode: 'NCC-000070',
        supplierCode: 'NCC-000070',
        shortSupplierCode: 'NCC-000070',
        supplierName: 'Shilla Monogram Đà Nẵng',
        region: 'Đà Nẵng',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitDisplay: 1500,
        webSold: 178,
        sheetSold: 105,
        remainingWeb: 1322,
        remainingSheet: 1395,
        variance: 73,
        hasVariance: true,
        openingApplied: true,
        openingStatus: 'VERIFIED',
        verifiedOpeningValue: 100,
        eligibleNewWebSold: 80,
        verifiedLegacyDeltaTotal: -2,
        isMapped: true,
        needsSupplierCodeMapping: false,
        webOrders: []
      },
      {
        recordKey: 'CF-2027-HOIANA',
        contractFundId: 'CF-2027-HOIANA',
        productCode: 'HOI',
        canonicalSupplierCode: '',
        displaySupplierCode: '',
        supplierCode: '',
        sourceHotelName: 'Hoiana Residences',
        region: 'Quảng Nam',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitDisplay: 400,
        webSold: null,
        sheetSold: 12,
        remainingWeb: null,
        remainingSheet: 388,
        variance: null,
        hasVariance: false,
        openingApplied: false,
        openingStatus: 'PENDING_VERIFICATION',
        verifiedOpeningValue: null,
        isMapped: false,
        needsSupplierCodeMapping: true,
        mappingWarning: 'Chờ ghép mã NCC',
        webOrders: []
      }
    ],
    monthlyRows: [],
    milestones: []
  };

  // 1) Desktop 1440px: exact V3 headers (NO extra "Đầu kỳ" column/button/banner!), Shilla shows 178 / 1.322, Hoiana shows "—"
  await withDom(1440, async (win, doc) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const state = {};
    const render = () => renderOpsCommit2027View(host, {
      doc,
      board,
      loadedOnce: true,
      suppliers: [],
      actor: { isSuperAdmin: true, staffRole: 'super_admin' },
      state,
      onRefresh() {},
      onStateChange: render,
      onToast() {}
    });
    render();

    const tbl = host.querySelector('[data-commit2027-desktop-table="true"]');
    const headers = Array.from(tbl.querySelectorAll('thead th')).map((t) => t.textContent.trim());
    assert.deepEqual(headers, [
      'Khách sạn / NCC', 'Đơn vị', 'Commit / Mua', 'Đã bán', 'Còn lại', 'Chênh lệch', '',
      'Web', 'Sheet', 'Web', 'Sheet'
    ], 'Main table MUST keep exact approved V3 columns without adding any Đầu kỳ column');
    assert.equal(headers.some((h) => /đầu kỳ/i.test(h)), false);

    // 3 sub-tabs preserved; zero Xem lịch / Xem lệch
    const tabs = Array.from(host.querySelectorAll('[data-commit2027-tab]')).map((b) => b.textContent.trim());
    assert.deepEqual(tabs, ['Tổng hợp', 'Theo tháng', 'Mốc chỉ tiêu']);
    assert.equal(host.textContent.toLowerCase().includes('xem lịch'), false);
    assert.equal(host.textContent.toLowerCase().includes('xem lệch'), false);

    // Shilla row displays combined Web sold 178 & remaining 1.322 with official NCC-000070 code
    const shlRow = tbl.querySelector('[data-commit2027-row="SHL"]');
    assert.ok(shlRow.textContent.includes('NCC-000070'));
    assert.equal(shlRow.querySelector('[data-commit2027-sold-web]').textContent.trim(), '178');
    assert.equal(shlRow.querySelector('[data-commit2027-rem-web]').textContent.trim(), '1.322');

    // Hoiana row stays "—" (NEVER fake 0!)
    const hoiRow = tbl.querySelector('[data-commit2027-row="HOI"]');
    assert.equal(hoiRow.querySelector('[data-commit2027-sold-web]').textContent.trim(), '—');
    assert.equal(hoiRow.querySelector('[data-commit2027-rem-web]').textContent.trim(), '—');

    // Technical _WEB_OPENING_2027 audit lives ONLY inside collapsed <details>
    const techDet = host.querySelector('[data-commit2027-tech-audit="true"]');
    assert.ok(techDet);
    assert.equal(techDet.open, false, 'Technical opening audit panel MUST be collapsed by default');
    assert.ok(techDet.querySelector('[data-commit2027-opening-audit-pill="true"]').textContent.includes('_WEB_OPENING_2027'));

    // Open Detail modal -> opening audit inside Detail is ALSO collapsed <details>
    shlRow.querySelector('[data-commit2027-action="view-detail"]').click();
    const detOpening = host.querySelector('[data-commit2027-detail-opening-audit="true"]');
    assert.ok(detOpening);
    assert.equal(detOpening.open, false, 'Detail opening audit MUST be collapsed by default');
    assert.ok(detOpening.textContent.includes('Đầu kỳ xác minh: 100 đêm'));
    assert.ok(detOpening.textContent.includes('Phát sinh Web mới: 80 đêm'));
    assert.ok(detOpening.textContent.includes('Delta điều chỉnh: -2 đêm'));
  })();

  // 2) Mobile viewports 360px, 390px, 430px: verify M05 mobile header anti-overlap CSS & DOM structure
  for (const vw of [360, 390, 430]) {
    await withDom(vw, async (win, doc) => {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const state = {};
      renderOpsCommit2027View(host, {
        doc,
        board,
        loadedOnce: true,
        suppliers: [],
        actor: { isSuperAdmin: true, staffRole: 'super_admin' },
        state,
        onRefresh() {},
        onStateChange() {},
        onToast() {}
      });

      const mobHead = host.querySelector('[data-commit2027-mobile-header="true"]');
      assert.ok(mobHead, `Mobile header bar must exist at ${vw}px`);
      const mobOvHead = host.querySelector('[data-commit2027-mobile-overview-header="true"]');
      assert.ok(mobOvHead, `Mobile overview table header must exist at ${vw}px`);
      const thTexts = Array.from(mobOvHead.querySelectorAll('th')).map((t) => t.textContent.trim().replace(/\s+/g, ' '));
      assert.deepEqual(thTexts, ['Chỉ tiêu', 'Commit / Mua', 'Đã bán Web', 'Đã bán Sheet']);

      const styleEl = doc.head.querySelector('style[data-tt-ops-inline-style="ops-commit2027-v61112"]');
      assert.ok(styleEl);
      const css = styleEl.textContent;
      const thRuleMatch = /\.tt-c27-v3-mob-ov-table th\s*\{([^}]+)\}/.exec(css);
      assert.ok(thRuleMatch, 'Mobile overview th CSS rule must exist');
      assert.equal(thRuleMatch[1].includes('white-space: nowrap'), false, 'Mobile overview th MUST NOT use white-space: nowrap (causes header overlap on 360-430px)');
      assert.ok(thRuleMatch[1].includes('white-space: normal'), 'Mobile overview th MUST wrap cleanly');
      assert.ok(thRuleMatch[1].includes('overflow-wrap: break-word'));
      assert.ok(css.includes('@media (max-width: 430px)'), 'Must include <=430px mobile tightening rules');
      assert.ok(css.includes('flex-wrap: wrap'), 'Mobile header must use flex-wrap');
    })();
  }

  // 3) Hygiene: zero Unicode Emoji & zero external CDN in owned files
  for (const rel of ['functions/_lib/commit2027Engine.js', 'src/views/ops/OpsCommit2027View.js']) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero Emoji in ${rel}`);
    assert.equal(/https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i.test(src), false, `Zero CDN in ${rel}`);
  }
});
