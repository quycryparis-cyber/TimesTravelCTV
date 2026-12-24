'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

test('v6.8.37 Wave 0 [1/6]: NGUON_HANG_4TABS_SYNC_SPEC defines all 4 live tabs, protected columns, trailing headers & no-dash KS001 preservation', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const spec = schema.NGUON_HANG_4TABS_SYNC_SPEC;

  assert.ok(spec && typeof spec === 'object');
  assert.equal(spec.spreadsheetId, '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20');
  assert.equal(spec.preserveNoDashCodes, true);
  assert.equal(spec.neverBulkRenumber, true);
  assert.equal(spec.matchKey, 'facilityId');

  assert.equal(spec.tabs.length, 4);
  assert.deepEqual(
    spec.tabs.map((t) => [t.title, t.gid]),
    [
      ['KS TOÀN QUỐC', '1901000001'],
      ['COMMIT - VOUCHER - TOP ACCOUNT', '1901000002'],
      ['EMAIL NHÀ CUNG CẤP', '2026122007'],
      ['NCC CHƯA CÓ GIÁ', '2026122206']
    ]
  );

  // Protected columns must NEVER be overwritten
  assert.equal(spec.protectedColumns.To, 'E');
  assert.equal(spec.protectedColumns.CC, 'F');
  assert.equal(spec.protectedColumns.Status, 'G');
  assert.equal(spec.protectedColumns.preserveLinks, true);
  assert.equal(spec.protectedColumns.preserveFormulas, true);
  assert.equal(spec.protectedColumns.preserveManualNotes, true);

  // Exact trailing sync column headers
  assert.deepEqual(spec.trailingSyncColumns, [
    'Mã NCC Web',
    'Nhóm quỹ Web',
    'Trạng thái ẩn File Chuẩn'
  ]);

  // Backward compatibility: legacy NGUON_HANG_LIVE_SYNC_SPEC remains intact
  assert.ok(schema.NGUON_HANG_LIVE_SYNC_SPEC);
  assert.equal(schema.NGUON_HANG_LIVE_SYNC_SPEC.unpricedTab.gid, 2026122206);
});

test('v6.8.37 Wave 0 [2/6]: filterActiveHiddenRowsExcludingGroups separates user-hidden price rows from collapsed rowGroups & filter views', async () => {
  const { filterActiveHiddenRowsExcludingGroups } = await importEsm('functions', '_lib', 'opsSchema.js');

  // Empty inputs
  assert.deepEqual(filterActiveHiddenRowsExcludingGroups([], []), {
    activeHiddenRows: [],
    groupedCollapsedRows: [],
    filterHiddenRows: []
  });

  // 10 rows (0-based indices 0..9 -> 1-based rows 1..10):
  // Row 1 (idx 0): visible header
  // Row 2 (idx 1): hiddenByUser: true -> ACTIVE hidden price row
  // Row 3 (idx 2): hiddenByUser: true, hiddenByFilter: true -> filter-hidden ONLY (not active hidden)
  // Row 4 (idx 3): hiddenByFilter: true -> filter-hidden ONLY
  // Row 5 (idx 4): hiddenByUser: true inside collapsed Google Sheets v4 rowGroup [4, 7) -> groupedCollapsedRows ONLY
  // Row 6 (idx 5): hiddenByUser: true inside collapsed Google Sheets v4 rowGroup [4, 7) -> groupedCollapsedRows ONLY
  // Row 7 (idx 6): visible inside rowGroup [4, 7) -> groupedCollapsedRows ONLY
  // Row 8 (idx 7): hiddenByUser: true, depth: 1 directly on rowMetadata -> groupedCollapsedRows ONLY
  // Row 9 (idx 8): hiddenByUser: true, unaffected by COLUMNS group or depth=0 group -> ACTIVE hidden price row
  // Row 10 (idx 9): hiddenByUser: true inside flattened rowGroup { startIndex: 9, endIndex: 10, depth: 2 } -> groupedCollapsedRows ONLY
  const rowMetadata = [
    {},
    { hiddenByUser: true },
    { hiddenByUser: true, hiddenByFilter: true },
    { hiddenByFilter: true },
    { hiddenByUser: true },
    { hiddenByUser: true },
    {},
    { hiddenByUser: true, depth: 1 },
    { hiddenByUser: true },
    { hiddenByUser: true }
  ];

  const rowGroups = [
    { range: { sheetId: 1, dimension: 'ROWS', startIndex: 4, endIndex: 7 }, depth: 1, collapsed: true },
    { range: { sheetId: 1, dimension: 'COLUMNS', startIndex: 8, endIndex: 9 }, depth: 1, collapsed: true },
    { range: { sheetId: 1, dimension: 'ROWS', startIndex: 8, endIndex: 9 }, depth: 0, collapsed: false },
    { startIndex: 9, endIndex: 10, depth: 2, collapsed: true }
  ];

  const res = filterActiveHiddenRowsExcludingGroups(rowMetadata, rowGroups);
  assert.deepEqual(res.activeHiddenRows, [2, 9]);
  assert.deepEqual(res.groupedCollapsedRows, [5, 6, 7, 8, 10]);
  assert.deepEqual(res.filterHiddenRows, [3, 4]);
});

test('v6.8.37 Wave 0 [3/6]: classifyCtvAccountProfileState handles all 7 CTV_PROFILE_CLASSIFICATIONS safely', async () => {
  const { CTV_PROFILE_CLASSIFICATIONS, classifyCtvAccountProfileState } = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.deepEqual(Object.keys(CTV_PROFILE_CLASSIFICATIONS), [
    'INTERNAL_STAFF_PROFILE',
    'LEGACY_PRE_OTP_HISTORY',
    'PENDING_OTP',
    'PENDING_APPROVAL_WITH_OTP',
    'AUTO_APPROVED_REFERRAL',
    'APPROVED',
    'REJECTED'
  ]);

  const staffSet = new Set(['Sales1@TimesTravel.vn', 'book.timestravel@gmail.com']);

  // 1a. Internal staff matched via staffEmailsSet (case-insensitive)
  const staffBySet = classifyCtvAccountProfileState(
    { email: 'sales1@timestravel.vn', approvalStatus: 'PENDING_APPROVAL', otpVerified: true },
    staffSet
  );
  assert.equal(staffBySet.classification, CTV_PROFILE_CLASSIFICATIONS.INTERNAL_STAFF_PROFILE);
  assert.equal(staffBySet.showApproveRejectButtons, false);
  assert.equal(staffBySet.needsAction, false);
  assert.equal(staffBySet.isInternalStaff, true);

  // 1b. Internal staff matched via account.isInternalStaff === true
  const staffByFlag = classifyCtvAccountProfileState({ email: 'ops@partner.vn', isInternalStaff: true });
  assert.equal(staffByFlag.classification, CTV_PROFILE_CLASSIFICATIONS.INTERNAL_STAFF_PROFILE);
  assert.equal(staffByFlag.showApproveRejectButtons, false);
  assert.equal(staffByFlag.needsAction, false);
  assert.equal(staffByFlag.isInternalStaff, true);

  // 2a. Legacy pre-OTP account already APPROVED (no otpVerified, no otpChallengeId)
  const legacyApproved = classifyCtvAccountProfileState(
    { email: 'oldctv@gmail.com', approvalStatus: 'APPROVED' },
    staffSet
  );
  assert.equal(legacyApproved.classification, CTV_PROFILE_CLASSIFICATIONS.LEGACY_PRE_OTP_HISTORY);
  assert.equal(legacyApproved.otpValid, false);
  assert.equal(legacyApproved.isLegacyPreOtp, true);
  assert.equal(legacyApproved.showApproveRejectButtons, false);
  assert.equal(legacyApproved.needsAction, false);

  // 2b. Legacy pre-OTP unapproved account (never falsely treated as OTP-verified!)
  const legacyUnapproved = classifyCtvAccountProfileState(
    { email: 'legacy.pending@gmail.com', approvalStatus: 'PENDING_APPROVAL', legacyPreOtp: true },
    staffSet
  );
  assert.equal(legacyUnapproved.classification, CTV_PROFILE_CLASSIFICATIONS.LEGACY_PRE_OTP_HISTORY);
  assert.equal(legacyUnapproved.otpValid, false);
  assert.equal(legacyUnapproved.isLegacyPreOtp, true);
  assert.equal(legacyUnapproved.showApproveRejectButtons, false);
  assert.equal(legacyUnapproved.needsAction, false);

  // 2c. Legacy migratedFromLegacy account
  const legacyMigrated = classifyCtvAccountProfileState({ email: 'mig@gmail.com', migratedFromLegacy: true });
  assert.equal(legacyMigrated.classification, CTV_PROFILE_CLASSIFICATIONS.LEGACY_PRE_OTP_HISTORY);
  assert.equal(legacyMigrated.otpValid, false);
  assert.equal(legacyMigrated.isLegacyPreOtp, true);

  // 3. Already-approved via referral + OTP -> ALWAYS hides Approve/Reject
  const autoRef = classifyCtvAccountProfileState({
    email: 'ctv.ref@gmail.com',
    approvalStatus: 'APPROVED',
    otpVerified: true,
    referralCode: 'TT12345'
  }, staffSet);
  assert.equal(autoRef.classification, CTV_PROFILE_CLASSIFICATIONS.AUTO_APPROVED_REFERRAL);
  assert.equal(autoRef.showApproveRejectButtons, false);
  assert.equal(autoRef.needsAction, false);
  assert.equal(autoRef.otpValid, true);
  assert.equal(autoRef.isLegacyPreOtp, false);

  // 4. Manually approved with OTP -> ALWAYS hides Approve/Reject
  const approvedManual = classifyCtvAccountProfileState({
    email: 'ctv.ok@gmail.com',
    approvalStatus: 'APPROVED',
    otpVerified: true,
    approvedBy: 'manager@timestravel.vn'
  }, staffSet);
  assert.equal(approvedManual.classification, CTV_PROFILE_CLASSIFICATIONS.APPROVED);
  assert.equal(approvedManual.showApproveRejectButtons, false);
  assert.equal(approvedManual.needsAction, false);
  assert.equal(approvedManual.otpValid, true);

  // 5. Pending approval WITH valid OTP -> shows Approve/Reject & needsAction
  const pendingWithOtp = classifyCtvAccountProfileState({
    email: 'ctv.new@gmail.com',
    approvalStatus: 'PENDING_APPROVAL',
    otpVerified: true,
    otpChallengeId: 'chg_001'
  }, staffSet);
  assert.equal(pendingWithOtp.classification, CTV_PROFILE_CLASSIFICATIONS.PENDING_APPROVAL_WITH_OTP);
  assert.equal(pendingWithOtp.showApproveRejectButtons, true);
  assert.equal(pendingWithOtp.needsAction, true);
  assert.equal(pendingWithOtp.otpValid, true);
  assert.equal(pendingWithOtp.isLegacyPreOtp, false);

  // 6. Pending OTP (not yet verified, has otpChallengeId) -> hides Approve/Reject
  const pendingOtp = classifyCtvAccountProfileState({
    email: 'ctv.waitotp@gmail.com',
    approvalStatus: 'PENDING_APPROVAL',
    otpVerified: false,
    otpChallengeId: 'chg_002'
  }, staffSet);
  assert.equal(pendingOtp.classification, CTV_PROFILE_CLASSIFICATIONS.PENDING_OTP);
  assert.equal(pendingOtp.showApproveRejectButtons, false);
  assert.equal(pendingOtp.needsAction, false);
  assert.equal(pendingOtp.otpValid, false);

  // 7. Rejected -> hides Approve/Reject
  const rejected = classifyCtvAccountProfileState({
    email: 'ctv.rej@gmail.com',
    approvalStatus: 'REJECTED',
    otpVerified: true
  }, staffSet);
  assert.equal(rejected.classification, CTV_PROFILE_CLASSIFICATIONS.REJECTED);
  assert.equal(rejected.showApproveRejectButtons, false);
  assert.equal(rejected.needsAction, false);
});

test('v6.8.37 Wave 0 [4/6]: formatCtvBookingRequestCode, isYcRequestCode, isTtSupportCode & parseUnifiedRequestCode', async () => {
  const {
    formatCtvBookingRequestCode,
    isYcRequestCode,
    isTtSupportCode,
    parseUnifiedRequestCode
  } = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.equal(formatCtvBookingRequestCode(1), 'YC000001');
  assert.equal(formatCtvBookingRequestCode(42), 'YC000042');
  assert.equal(formatCtvBookingRequestCode(999999), 'YC999999');
  assert.equal(formatCtvBookingRequestCode(1234567), 'YC1234567');

  assert.equal(isYcRequestCode('YC000001'), true);
  assert.equal(isYcRequestCode(' yc000042 '), true);
  assert.equal(isYcRequestCode('YC1234567'), true);
  assert.equal(isYcRequestCode('YC123'), false);
  assert.equal(isYcRequestCode('TT-123456'), false);
  assert.equal(isYcRequestCode(''), false);

  assert.equal(isTtSupportCode('TT-123456'), true);
  assert.equal(isTtSupportCode(' tt-9a2b3c '), true);
  assert.equal(isTtSupportCode('TT123456'), false);
  assert.equal(isTtSupportCode('YC000001'), false);
  assert.equal(isTtSupportCode(''), false);

  const pYc = parseUnifiedRequestCode(' yc-42 ');
  assert.equal(pYc.normalized, 'YC000042');
  assert.equal(pYc.kind, 'yc_request');
  assert.equal(pYc.seq, 42);
  assert.equal(pYc.isYc, true);
  assert.equal(pYc.isTt, false);
  assert.equal(pYc.isLegacy, false);

  const pYcExact = parseUnifiedRequestCode('YC000001');
  assert.equal(pYcExact.normalized, 'YC000001');
  assert.equal(pYcExact.isYc, true);

  const pTt = parseUnifiedRequestCode('tt 9a2b3c');
  assert.equal(pTt.normalized, 'TT-9A2B3C');
  assert.equal(pTt.kind, 'tt_support');
  assert.equal(pTt.isTt, true);
  assert.equal(pTt.isYc, false);

  const pTtNoDash = parseUnifiedRequestCode('TT123456');
  assert.equal(pTtNoDash.normalized, 'TT-123456');
  assert.equal(pTtNoDash.seq, 123456);
  assert.equal(pTtNoDash.isTt, true);

  const pLegacy = parseUnifiedRequestCode('PILOTREQ_1700000000_ABCD');
  assert.equal(pLegacy.normalized, 'PILOTREQ_1700000000_ABCD');
  assert.equal(pLegacy.kind, 'legacy');
  assert.equal(pLegacy.isLegacy, true);
  assert.equal(pLegacy.isYc, false);
  assert.equal(pLegacy.isTt, false);

  const pEmpty = parseUnifiedRequestCode('   ');
  assert.equal(pEmpty.normalized, '');
  assert.equal(pEmpty.kind, 'empty');
  assert.deepEqual(pEmpty.searchTokens, []);
});

test('v6.8.37 Wave 0 [5/6]: opsFirestore resolveSupplierMasterSheetId & forbidden template sheet guards', async () => {
  const opsFs = await importEsm('functions', '_lib', 'opsFirestore.js');
  const LIVE_SUPPLIER_MASTER = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
  const FORBIDDEN_PRICE_SHEET = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';
  const FORBIDDEN_TEMPLATE_SHEET = '1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI';

  assert.equal(
    opsFs.resolveSupplierMasterSheetId({ SUPPLIER_MASTER_SHEET_ID: LIVE_SUPPLIER_MASTER }, { supplierMasterSheetId: 'other' }),
    LIVE_SUPPLIER_MASTER
  );
  assert.equal(
    opsFs.resolveSupplierMasterSheetId({}, { supplierMasterSheetId: LIVE_SUPPLIER_MASTER }),
    LIVE_SUPPLIER_MASTER
  );
  assert.equal(opsFs.resolveSupplierMasterSheetId({}, {}), '');

  // Always-forbidden sheets MUST be blocked in both resolveSupplierMasterSheetId and assertNotForbiddenTemplateSheet
  assert.throws(
    () => opsFs.resolveSupplierMasterSheetId({ SUPPLIER_MASTER_SHEET_ID: FORBIDDEN_PRICE_SHEET }, {}),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );
  assert.throws(
    () => opsFs.resolveSupplierMasterSheetId({}, { supplierMasterSheetId: FORBIDDEN_TEMPLATE_SHEET }),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );
  assert.throws(
    () => opsFs.assertNotForbiddenTemplateSheet(FORBIDDEN_PRICE_SHEET),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );
  assert.throws(
    () => opsFs.assertNotForbiddenTemplateSheet(FORBIDDEN_TEMPLATE_SHEET),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );
  assert.throws(
    () => opsFs.assertNotForbiddenTemplateSheet(FORBIDDEN_PRICE_SHEET, { RECONCILE_2027_SHEET_ID: FORBIDDEN_PRICE_SHEET }),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );
  assert.equal(opsFs.assertNotForbiddenTemplateSheet(LIVE_SUPPLIER_MASTER), LIVE_SUPPLIER_MASTER);
});

test('v6.8.37 Wave 0 [6/6]: OpsClient exposes all 8 Batch 3 methods, keeps legacy signatures & Zero-Emoji compliance', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok-v6837',
    transport: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await client.exportSupplierPrefixAudit({ serviceType: 'hotel' });
  await client.previewSupplier4TabSync({ dryRun: true });
  await client.syncSupplier4TabToSheet({ confirm: true });
  await client.listUnifiedCtvRequests({ statusFilter: 'needs_action', q: 'YC000001' });
  await client.claimCtvRequest({ requestId: 'YC000001' });
  await client.claimCtvRequest('YC000002', { note: 'legacy 2-arg compat' });
  await client.respondCtvRequest({ requestId: 'YC000001', publicReply: 'Còn phòng', internalNote: 'Kiểm quỹ' });
  await client.convertCtvRequestToBooking({ requestId: 'YC000001' });
  await client.checkOverdueCtvRequests30m({ nowMs: 1735000000000 });
  await client.convertCtvRequest('LEGACY_REQ_1', { note: 'backward compat' });

  const expected = [
    ['/api/ops-suppliers', 'export_prefix_audit'],
    ['/api/ops-suppliers', 'preview_4tab_sheet_sync'],
    ['/api/ops-suppliers', 'sync_4tab_sheet'],
    ['/api/ops-orders', 'list_ctv_requests'],
    ['/api/ops-orders', 'claim_ctv_request'],
    ['/api/ops-orders', 'claim_ctv_request'],
    ['/api/ops-orders', 'respond_ctv_request'],
    ['/api/ops-orders', 'convert_ctv_request'],
    ['/api/ops-orders', 'check_overdue_ctv_requests_30m'],
    ['/api/ops-orders', 'convert_ctv_request']
  ];

  assert.equal(calls.length, expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    assert.equal(calls[i].url, expected[i][0], `Call #${i + 1} URL mismatch`);
    assert.equal(calls[i].body.action, expected[i][1], `Call #${i + 1} action mismatch`);
  }

  // Exact payload checks
  assert.equal(calls[3].body.unified, true);
  assert.equal(calls[3].body.q, 'YC000001');
  assert.equal(calls[4].body.requestId, 'YC000001');
  assert.equal(calls[5].body.requestId, 'YC000002');
  assert.equal(calls[5].body.note, 'legacy 2-arg compat');
  assert.equal(calls[6].body.publicReply, 'Còn phòng');
  assert.equal(calls[6].body.internalNote, 'Kiểm quỹ');
  assert.equal(calls[7].body.requestId, 'YC000001');
  assert.equal(calls[8].body.nowMs, 1735000000000);
  assert.equal(calls[9].body.requestId, 'LEGACY_REQ_1');

  // Zero-Emoji & forbidden domain hygiene across all owned files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    'functions/_lib/opsSchema.js',
    'functions/_lib/opsFirestore.js',
    'src/utils/OpsClient.js',
    'tests/v6837_wave0_batch3_contracts.test.cjs'
  ]) {
    const txt = readText(rel);
    assert.equal(emojiRe.test(txt), false, `Zero-Emoji violated in ${rel}`);
    assert.equal(/github\.io|www\.timestravel\.vn/i.test(txt), false, `Forbidden legacy domain found in ${rel}`);
  }
});
