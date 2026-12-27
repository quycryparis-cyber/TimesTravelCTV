/**
 * Times Travel CTV v6.11.6 (The 27 Dot 2 - #2 T27-M02 - w2-kpi-core)
 * Comprehensive Unit & Edge-Case Test Suite (100% Mock Data, 0 Real PII, 0 DB):
 *   TC01: staffIdentityMapping constants & canonical staffId regex (/^NV\d{3,}$/)
 *   TC02: validateStaffIdentityMappingBatch Conflict Guard (NV024 lock & reassign block,
 *         4 historical Cashflow aliases separate & no auto-merge, missing/unverified email block,
 *         duplicate email conflict, immutable webStaffUid preservation & tamper block)
 *   TC03: resolveVerifiedStaffIdentity fail-closed lookup across all valid & blocked states
 *   TC04: buildDefaultT27HistoricalLockFixtures synthetic fixtures (0 real PII)
 *   TC05: THONG_SO_HOA_HONG_2027 11-column schema validator -> ops_commission_policies_private
 *         (Vietnamese/camelCase aliases, 100% free-text drop, identity checks, PENDING_FORMULA never 0%)
 *   TC06: Idempotent 2-way _WEB_KPI_SYNC_2027 payload builder & Dual Fail-Closed Write Gate
 *         (idempotencyKey dedup, eligibleProfitVnd + approvedCommissionVnd/null, F:I & formula guards)
 *   TC07: runCommission2027MockAcceptanceMatrix full 10-case mock acceptance report
 *   TC08: Backward compatibility of legacy kpiSheetSync exports + Zero-Dependency / Zero-Emoji / Zero-CDN hygiene
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

test('v6.11.6 [TC01] staffIdentityMapping constants & canonical staffId format (/^NV\\d{3,}$/)', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.equal(sim.STAFF_IDENTITY_MAPPING_COLLECTION, 'ops_staff_identity_mapping');
  assert.equal(sim.STAFF_IDENTITY_MAPPING_COLLECTION, opsSchema.OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING);
  assert.equal(sim.STAFF_ID_CANONICAL_REGEX.source, '^NV\\d{3,}$');
  assert.deepEqual(sim.LOCKED_HISTORICAL_STAFF_IDS, ['NV024']);

  for (const statusKey of [
    'ACTIVE_VERIFIED',
    'LOCKED_HISTORICAL_DEPARTED',
    'LOCKED_HISTORICAL_CASHFLOW_ALIAS',
    'BLOCKED_MISSING_EMAIL',
    'CONFLICT_DUPLICATE_EMAIL',
    'CONFLICT_REASSIGNED_HISTORICAL',
    'INVALID_STAFF_ID_FORMAT'
  ]) {
    assert.equal(sim.MAPPING_RECORD_STATUS[statusKey], statusKey);
  }

  // Valid canonical staff IDs
  for (const good of ['NV001', 'NV025', 'NV999', 'NV1000', 'nv016', '  NV023  ']) {
    assert.equal(sim.isValidCanonicalStaffId(good), true, `Expected valid canonical staffId: ${good}`);
  }
  assert.equal(sim.normalizeCanonicalStaffId('nv025'), 'NV025');

  // Invalid staff IDs
  for (const bad of ['', null, undefined, 'NV1', 'NV24', 'NV99', 'NV 001', 'NV001A', 'SALES001', 'HIST:NV024:29', 'nv016@timestravel.vn']) {
    assert.equal(sim.isValidCanonicalStaffId(bad), false, `Expected invalid canonical staffId: ${String(bad)}`);
    assert.equal(sim.normalizeCanonicalStaffId(bad), '');
  }
});

test('v6.11.6 [TC02] validateStaffIdentityMappingBatch Conflict Guard: NV024 lock, 4 cashflow aliases, missing/dup email, immutable webStaffUid', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');

  // 1. Seed existing verified staff + historical departed NV024 + custom departed NV055
  const existing = [
    {
      staffId: 'NV016',
      webStaffUid: 'uid_immutable_016',
      staffName: 'Mock Sales Old Name',
      email: 'old.nv016@pilot.timestravel.test',
      emailVerified: true,
      status: sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true
    },
    {
      staffId: 'NV020',
      webStaffUid: 'uid_immutable_020',
      staffName: 'Mock Existing Sales 20',
      email: 'taken.email@timestravel.vn',
      emailVerified: true,
      status: sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true
    },
    {
      staffId: 'NV024',
      webStaffUid: 'uid_hist_nv024',
      stableKey: 'HIST:NV024:29',
      status: sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false
    },
    {
      staffId: 'NV055',
      webStaffUid: 'uid_hist_nv055',
      status: sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false
    }
  ];

  const batch = sim.validateStaffIdentityMappingBatch([
    // A. Valid update of NV016 changing email & name -> webStaffUid MUST remain immutable 'uid_immutable_016'
    { staffId: 'NV016', staffName: 'Mock Sales Renamed', email: 'new.nv016@timestravel.vn', emailVerified: true, branchCode: 'VPĐN' },
    // B. Tampering webStaffUid of existing NV016 -> blocked IMMUTABLE_WEB_UID_MISMATCH (test separately below too)
    // C. Preserving NV024 departed lock cleanly (0 conflict)
    { staffId: 'NV024', recordType: 'historical_departed', stableKey: 'HIST:NV024:29', staffName: 'Mock Departed NV024' },
    // D. Forbidden reassignment of NV024 to new active employee -> HISTORICAL_CODE_REASSIGN_FORBIDDEN
    { staffId: 'NV024', staffName: 'Mock New Hire Trying NV024', email: 'newhire@timestravel.vn', emailVerified: true },
    // E. Forbidden reassignment of custom locked historical NV055 -> HISTORICAL_CODE_REASSIGN_FORBIDDEN
    { staffId: 'NV055', staffName: 'Mock New Hire Trying NV055', email: 'newhire55@timestravel.vn', emailVerified: true },
    // F. 4 historical Cashflow aliases kept separate (3 normal + 1 attempting forbidden autoMerge=true)
    { historicalCashflowCode: 'CF2026_A1', referenceCurrentStaffId: 'NV016', recordType: 'historical_cashflow_alias' },
    { historicalCashflowCode: 'CF2026_A2', referenceCurrentStaffId: 'NV019', recordType: 'historical_cashflow_alias' },
    { historicalCashflowCode: 'CF2026_A3', referenceCurrentStaffId: 'NV021', recordType: 'historical_cashflow_alias' },
    { historicalCashflowCode: 'CF2026_A4', referenceCurrentStaffId: 'NV023', recordType: 'historical_cashflow_alias', autoMerge: true },
    // G. Missing email -> BLOCKED_MISSING_EMAIL
    { staffId: 'NV028', staffName: 'Mock No Email', email: '', emailVerified: false },
    // H. Unverified email -> BLOCKED_MISSING_EMAIL
    { staffId: 'NV029', staffName: 'Mock Unverified Email', email: 'unverified@timestravel.vn', emailVerified: false },
    // I. Duplicate email in same batch (NV040 & NV041) -> CONFLICT_DUPLICATE_EMAIL
    { staffId: 'NV040', staffName: 'Mock Dup 1', email: 'shared.dup@timestravel.vn', emailVerified: true },
    { staffId: 'NV041', staffName: 'Mock Dup 2', email: 'shared.dup@timestravel.vn', emailVerified: true },
    // J. Email colliding with existing NV020 -> CONFLICT_DUPLICATE_EMAIL
    { staffId: 'NV042', staffName: 'Mock Collide Existing', email: 'taken.email@timestravel.vn', emailVerified: true },
    // K. Invalid staffId format -> INVALID_STAFF_ID_FORMAT
    { staffId: 'NV24', staffName: 'Mock Short Id', email: 'short@timestravel.vn', emailVerified: true }
  ], existing);

  assert.equal(batch.ok, false);
  assert.equal(batch.collection, 'ops_staff_identity_mapping');

  // Check NV016 immutable webStaffUid preserved across email/name change
  const rec16 = batch.activeVerifiedRecords.find((r) => r.staffId === 'NV016');
  assert.ok(rec16);
  assert.equal(rec16.webStaffUid, 'uid_immutable_016');
  assert.equal(rec16.email, 'new.nv016@timestravel.vn');
  assert.equal(rec16.emailType, 'company');
  assert.equal(rec16.staffName, 'Mock Sales Renamed');
  assert.equal(rec16.canGrantPermission, true);

  // Check NV024 preserved lock record vs reassigned conflict
  const locked24 = batch.lockedHistoricalRecords.find((r) => r.staffId === 'NV024');
  assert.ok(locked24);
  assert.equal(locked24.status, sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED);
  assert.equal(locked24.canGrantPermission, false);
  assert.equal(locked24.readOnlyHistory, true);
  assert.equal(locked24.allowReassign, false);

  const reassignConflicts = batch.conflicts.filter((c) => c.code === sim.MAPPING_CONFLICT_CODES.HISTORICAL_CODE_REASSIGN_FORBIDDEN);
  assert.equal(reassignConflicts.length, 2);
  assert.deepEqual(reassignConflicts.map((c) => c.staffId).sort(), ['NV024', 'NV055']);

  // Check 4 Cashflow aliases preserved read-only with allowAutoMerge=false + autoMerge attempt flagged
  const cfAliases = batch.lockedHistoricalRecords.filter(
    (r) => r.status === sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS
  );
  assert.equal(cfAliases.length, 4);
  assert.ok(cfAliases.every((r) => r.readOnlyHistory === true && r.allowAutoMerge === false && r.canGrantPermission === false));
  assert.ok(batch.conflicts.some((c) => c.staffId === 'CF2026_A4' && c.code === sim.MAPPING_CONFLICT_CODES.HISTORICAL_AUTO_MERGE_FORBIDDEN));

  // Check missing/unverified email blocks
  const missingRecs = batch.blockedRecords.filter((r) => r.status === sim.MAPPING_RECORD_STATUS.BLOCKED_MISSING_EMAIL);
  assert.deepEqual(missingRecs.map((r) => r.staffId).sort(), ['NV028', 'NV029']);
  assert.ok(missingRecs.every((r) => r.canGrantPermission === false));

  // Check duplicate email conflicts (batch + existing)
  const dupRecs = batch.blockedRecords.filter((r) => r.status === sim.MAPPING_RECORD_STATUS.CONFLICT_DUPLICATE_EMAIL);
  assert.deepEqual(dupRecs.map((r) => r.staffId).sort(), ['NV040', 'NV041', 'NV042']);
  assert.ok(dupRecs.every((r) => r.canGrantPermission === false));

  // Check invalid staffId format
  assert.ok(batch.conflicts.some((c) => c.staffId === 'NV24' && c.code === sim.MAPPING_CONFLICT_CODES.INVALID_STAFF_ID_FORMAT));

  // Check immutable webStaffUid tamper block
  const tamperBatch = sim.validateStaffIdentityMappingBatch([
    { staffId: 'NV016', webStaffUid: 'uid_hacked_999', staffName: 'Mock Tamper', email: 'ok.nv016@timestravel.vn', emailVerified: true }
  ], existing);
  assert.equal(tamperBatch.ok, false);
  assert.equal(tamperBatch.conflicts[0].code, sim.MAPPING_CONFLICT_CODES.IMMUTABLE_WEB_UID_MISMATCH);
  assert.equal(tamperBatch.blockedRecords[0].webStaffUid, 'uid_immutable_016');
  assert.equal(tamperBatch.blockedRecords[0].canGrantPermission, false);

  // Chained re-ingestion using output records as existingMappings: active NV016 MUST NOT be misclassified as historical
  const chainedUpdate = sim.validateStaffIdentityMappingBatch([
    { staffId: 'NV016', staffName: 'Mock Sales Renamed Again', email: 'third.nv016@timestravel.vn', emailVerified: true }
  ], batch.activeVerifiedRecords);
  assert.equal(chainedUpdate.ok, true);
  assert.equal(chainedUpdate.activeVerifiedRecords[0].webStaffUid, 'uid_immutable_016');
  assert.equal(chainedUpdate.activeVerifiedRecords[0].email, 'third.nv016@timestravel.vn');
});

test('v6.11.6 [TC03] resolveVerifiedStaffIdentity enforces fail-closed lookup across all states', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const fixtures = sim.buildDefaultT27HistoricalLockFixtures();
  const mappings = [
    ...fixtures.allRecords,
    {
      staffId: 'NV050',
      webStaffUid: 'uid_mock_nv050',
      email: 'unverified.nv050@pilot.timestravel.test',
      emailVerified: false,
      status: sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true
    },
    {
      staffId: 'NV051',
      webStaffUid: 'uid_mock_nv051',
      email: 'dup.lookup@pilot.timestravel.test',
      emailVerified: true,
      status: sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true
    },
    {
      staffId: 'NV052',
      webStaffUid: 'uid_mock_nv052',
      email: 'dup.lookup@pilot.timestravel.test',
      emailVerified: true,
      status: sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true
    }
  ];

  // Valid lookups (by email, staffId, webStaffUid, object)
  const byEmail = sim.resolveVerifiedStaffIdentity('mock.nv016@pilot.timestravel.test', mappings);
  assert.equal(byEmail.ok, true);
  assert.equal(byEmail.allowed, true);
  assert.equal(byEmail.canGrantPermission, true);
  assert.equal(byEmail.staffId, 'NV016');
  assert.equal(byEmail.webStaffUid, 'uid_mock_nv016');

  const byId = sim.resolveVerifiedStaffIdentity('NV019', mappings);
  assert.equal(byId.ok, true);
  assert.equal(byId.email, 'mock.nv019@pilot.timestravel.test');

  const byUid = sim.resolveVerifiedStaffIdentity('uid_mock_nv021', mappings);
  assert.equal(byUid.ok, true);
  assert.equal(byUid.staffId, 'NV021');

  const byObj = sim.resolveVerifiedStaffIdentity({ email: 'mock.nv013@pilot.timestravel.test' }, mappings);
  assert.equal(byObj.ok, true);
  assert.equal(byObj.staffId, 'NV013');

  // Fail-closed denials
  assert.equal(sim.resolveVerifiedStaffIdentity('NV024', mappings).allowed, false);
  assert.equal(sim.resolveVerifiedStaffIdentity('NV024', []).reasonCode, 'LOCKED_HISTORICAL_DEPARTED');
  assert.equal(sim.resolveVerifiedStaffIdentity('CF2026_HIST_01', mappings).allowed, false);
  assert.equal(sim.resolveVerifiedStaffIdentity('CF2026_HIST_01', mappings).reasonCode, 'LOCKED_HISTORICAL_CASHFLOW_ALIAS');
  assert.equal(sim.resolveVerifiedStaffIdentity('NV028', mappings).allowed, false);
  assert.equal(sim.resolveVerifiedStaffIdentity('NV028', mappings).reasonCode, 'MISSING_VERIFIED_EMAIL');
  assert.equal(sim.resolveVerifiedStaffIdentity('unverified.nv050@pilot.timestravel.test', mappings).allowed, false);
  assert.equal(sim.resolveVerifiedStaffIdentity('dup.lookup@pilot.timestravel.test', mappings).reasonCode, 'DUPLICATE_EMAIL_CONFLICT');
  assert.equal(sim.resolveVerifiedStaffIdentity('unknown@pilot.timestravel.test', mappings).reasonCode, 'IDENTITY_NOT_MAPPED');
  assert.equal(sim.resolveVerifiedStaffIdentity('', mappings).reasonCode, 'EMPTY_IDENTITY_QUERY');
});

test('v6.11.6 [TC04] buildDefaultT27HistoricalLockFixtures mirrors T27 locks with 0 real PII', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const fx = sim.buildDefaultT27HistoricalLockFixtures();

  assert.equal(fx.collection, 'ops_staff_identity_mapping');
  assert.equal(fx.mockOnly, true);
  assert.equal(fx.departedLocked.length, 1);
  assert.equal(fx.departedLocked[0].staffId, 'NV024');
  assert.equal(fx.departedLocked[0].status, 'LOCKED_HISTORICAL_DEPARTED');
  assert.equal(fx.cashflowHistoricalAliases.length, 4);
  assert.ok(fx.cashflowHistoricalAliases.every((a) => a.status === 'LOCKED_HISTORICAL_CASHFLOW_ALIAS' && a.readOnlyHistory === true && a.allowAutoMerge === false));
  assert.equal(fx.missingEmailProfiles.length, 1);
  assert.equal(fx.missingEmailProfiles[0].status, 'BLOCKED_MISSING_EMAIL');
  assert.equal(fx.missingEmailProfiles[0].canGrantPermission, false);

  // Zero real PII check: no real @gmail.com / @timestravel.vn / 10-digit phones / CCCD numbers
  const serialized = JSON.stringify(fx);
  assert.equal(/@gmail\.com/i.test(serialized), false, 'Fixtures MUST NOT contain real @gmail.com emails');
  assert.equal(/@timestravel\.vn/i.test(serialized), false, 'Fixtures MUST NOT contain real @timestravel.vn emails');
  assert.equal(/\b0\d{9}\b/.test(serialized), false, 'Fixtures MUST NOT contain real phone numbers');
  assert.equal(/\b\d{12}\b/.test(serialized), false, 'Fixtures MUST NOT contain CCCD numbers');

  // Re-validating clean fixtures without missingEmailProfiles yields ok=true
  const cleanCheck = sim.validateStaffIdentityMappingBatch([
    ...fx.activeVerifiedMockStaff,
    ...fx.departedLocked,
    ...fx.cashflowHistoricalAliases
  ]);
  assert.equal(cleanCheck.ok, true);
  assert.equal(cleanCheck.summary.lockedHistoricalDepartedCount, 1);
  assert.equal(cleanCheck.summary.lockedHistoricalCashflowAliasCount, 4);
});

test('v6.11.6 [TC05] validateThongSoHoaHong2027Rows enforces 11-column schema, drops free-text, blocks bad IDs & marks PENDING_FORMULA (never 0%)', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  const fx = sim.buildDefaultT27HistoricalLockFixtures();

  assert.deepEqual(kpiSync.THONG_SO_HOA_HONG_2027_COLUMNS, [
    'staff_id',
    'staff_name',
    'role',
    'branch_code',
    'effective_from',
    'effective_to',
    'kpi_group',
    'tier_rule_json',
    'flat_rate_pct',
    'retention_pct',
    'exception_code'
  ]);

  // 1. 2D grid with Vietnamese + camelCase aliases + extra free-text note columns that MUST be ignored
  const grid = [
    [
      'Mã NV', 'Họ tên', 'Vai trò', 'Văn phòng', 'Hiệu lực từ', 'Hiệu lực đến',
      'Nhóm KPI', 'Bậc hoa hồng JSON', 'Tỷ lệ cố định', 'Giữ lại %', 'Mã ngoại lệ',
      'Ghi chú tự do', 'Cột F văn bản'
    ],
    // Valid tiered policy for NV019
    [
      'NV019', 'Mock Sales 19', 'sales', 'VPHN', '2027-01-01', '',
      'PENALTY_95', JSON.stringify([{ minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20 }, { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }]),
      '', '5', 'NONE',
      'Ghi chu tu do khong duoc doc', '35% neu vui'
    ],
    // Valid flat policy for NV016
    [
      'NV016', 'Mock Sales 16', 'sales', 'VPĐN', '2027-01-01', '2027-12-31',
      'PENALTY_95', '', '20', '5', 'NONE',
      'Bo qua cot nay', ''
    ],
    // Missing formula / empty rate for NV017 (even with prose in Col F!) -> MUST be PENDING_FORMULA, effectiveRatePct=null (NEVER 0%!)
    [
      'NV017', 'Mock Sales 17', 'sales', 'VPĐN', '2027-01-01', '',
      'PENALTY_95', '', '', '5', 'NONE',
      'Tam tinh 20%', '20% loi nhuan'
    ],
    // Explicit 0 flat_rate_pct with no tiers -> MUST STILL be PENDING_FORMULA (effectiveRatePct=null, NEVER 0%!)
    [
      'NV018', 'Mock Sales 18', 'sales', 'VPĐN', '2027-01-01', '',
      'PENALTY_95', '', '0', '5', 'NONE',
      '', ''
    ],
    // Unapproved exception -> PENDING_FORMULA
    [
      'NV021', 'Mock Sales 21', 'sales', 'VPPT', '2027-01-01', '',
      'HARD_GATE_100', '', '20', '0', 'PENDING_APPROVAL',
      '', ''
    ],
    // NV005 exception COMPANY_NET_PROFIT_1PCT -> READY
    [
      'NV005', 'Mock KT NV005', 'accountant_general', 'HQ', '2027-01-01', '',
      'NO_KPI', '', '', '0', 'COMPANY_NET_PROFIT_1PCT',
      '', ''
    ]
  ];

  const cleanRes = kpiSync.validateThongSoHoaHong2027Rows(grid, { identityMappings: fx.allRecords });
  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.targetCollection, 'ops_commission_policies_private');
  assert.equal(cleanRes.validCount, 3);
  assert.equal(cleanRes.pendingFormulaCount, 3);
  assert.equal(cleanRes.errorCount, 0);
  assert.deepEqual(cleanRes.ignoredFreeTextColumns.sort(), ['Cột F văn bản', 'Ghi chú tự do']);

  // Verify free-text columns NEVER leaked into normalized rows
  for (const row of [...cleanRes.validRows, ...cleanRes.pendingFormulaRows]) {
    assert.equal('Ghi chú tự do' in row, false);
    assert.equal('Cột F văn bản' in row, false);
    assert.ok(row.webStaffUid, `Verified row ${row.staffId} should bind immutable webStaffUid`);
  }

  // Verify all 3 pending rows have ruleStatus='PENDING_FORMULA', ruleStatusLabel='Chờ công thức', effectiveRatePct=null
  assert.deepEqual(cleanRes.pendingFormulaRows.map((r) => r.staffId).sort(), ['NV017', 'NV018', 'NV021']);
  for (const pr of cleanRes.pendingFormulaRows) {
    assert.equal(pr.ruleStatus, 'PENDING_FORMULA');
    assert.equal(pr.ruleStatusLabel, 'Chờ công thức');
    assert.equal(pr.effectiveRatePct, null, `${pr.staffId} MUST NEVER default to 0%`);
    assert.equal(pr.flatRatePct, null);
    assert.equal(pr.policyMissing, true);
  }

  // 2. Rejections: missing schema col, NV024, Cashflow alias, missing-email NV028, bad format, bad JSON, prose in flat_rate_pct, inverted dates
  const badGrid = [
    ['staff_id', 'staff_name', 'role', 'branch_code'], // missing 7 required columns!
    ['NV016', 'Mock 16', 'sales', 'VPĐN']
  ];
  const badSchemaRes = kpiSync.validateThongSoHoaHong2027Rows(badGrid);
  assert.equal(badSchemaRes.ok, false);
  assert.equal(badSchemaRes.missingColumns.length, 7);
  assert.ok(badSchemaRes.errors.some((e) => e.code === 'MISSING_REQUIRED_SCHEMA_COLUMNS'));

  const badObjRes = kpiSync.validateThongSoHoaHong2027Rows([
    { staff_id: 'NV024', staff_name: 'Departed', role: 'sales', branch_code: 'VPĐN', flat_rate_pct: 20 },
    { staff_id: 'CF2026_HIST_01', staff_name: 'Alias', role: 'sales', branch_code: 'VPĐN', flat_rate_pct: 20 },
    { staff_id: 'NV028', staff_name: 'No Email', role: 'sales', branch_code: 'VPPT', flat_rate_pct: 20 },
    { staff_id: 'NV24', staff_name: 'Bad Id', role: 'sales', branch_code: 'VPĐN', flat_rate_pct: 20 },
    { staff_id: 'NV016', staff_name: 'Bad Json', role: 'sales', branch_code: 'VPĐN', tier_rule_json: '{not_array}' },
    { staff_id: 'NV017', staff_name: 'Prose Rate', role: 'sales', branch_code: 'VPĐN', flat_rate_pct: '20% neu dat KPI' },
    { staff_id: 'NV018', staff_name: 'Inverted Dates', role: 'sales', branch_code: 'VPĐN', effective_from: '2027-06-01', effective_to: '2027-01-01', flat_rate_pct: 20 },
    { staff_id: 'NV019', staff_name: 'Bad Role', role: 'ctv', branch_code: 'VPHN', flat_rate_pct: 20 }
  ], { identityMappings: fx.allRecords });

  assert.equal(badObjRes.ok, false);
  assert.equal(badObjRes.rejectedRows.length, 8);
  const errCodes = badObjRes.errors.map((e) => e.code);
  assert.ok(errCodes.includes('HISTORICAL_STAFF_ID_FORBIDDEN'));
  assert.ok(errCodes.includes('MISSING_VERIFIED_EMAIL'));
  assert.ok(errCodes.includes('INVALID_STAFF_ID_FORMAT'));
  assert.ok(errCodes.includes('INVALID_TIER_RULE_JSON'));
  assert.ok(errCodes.includes('INVALID_FLAT_RATE_PCT'));
  assert.ok(errCodes.includes('EFFECTIVE_RANGE_INVERTED'));
  assert.ok(errCodes.includes('INVALID_POLICY_ROLE'));
});

test('v6.11.6 [TC06] Idempotent 2-way _WEB_KPI_SYNC_2027 payload builder & Dual Fail-Closed Write Gate', async () => {
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');

  // 1. Idempotency key formatting
  assert.equal(kpiSync.buildWebKpiSyncIdempotencyKey({ periodYm: '2027-1', staffId: 'nv016', branchCode: 'Đà Nẵng' }), '2027-01::NV016::VPĐN');
  assert.equal(kpiSync.buildWebKpiSyncIdempotencyKey({ periodYm: '2027-02', staffId: 'NV019' }), '2027-02::NV019::ALL');
  assert.equal(kpiSync.buildWebKpiSyncIdempotencyKey({ periodYm: '', staffId: 'NV019' }), '');
  assert.equal(kpiSync.buildWebKpiSyncIdempotencyKey({ periodYm: '2027-01', staffId: '' }), '');

  const rows = [
    { staffId: 'NV016', staffName: 'Mock 16', branchCode: 'VPĐN', kpiTargetVnd: 100000000, eligibleProfitVnd: 110000000, approvedCommissionVnd: 22500000, kpiPct: 110 },
    { staffId: 'NV017', staffName: 'Mock 17', branchCode: 'VPĐN', kpiTargetVnd: 100000000, eligibleProfitVnd: 80000000, approvedCommissionVnd: null, ruleStatus: 'PENDING_FORMULA', kpiPct: 80 },
    // Intra-batch duplicate for NV016 MUST be deduped!
    { staffId: 'NV016', staffName: 'Mock 16 dup', branchCode: 'VPĐN', kpiTargetVnd: 100000000, eligibleProfitVnd: 110000000, approvedCommissionVnd: 22500000, kpiPct: 110 }
  ];

  // 2. Default Fail-Closed (both writeEnabled=false & commission2027LiveEnabled=false)
  const run1 = kpiSync.buildIdempotentWebKpiSyncPayload({ periodYm: '2027-01', rows });
  assert.equal(run1.ok, true);
  assert.equal(run1.dryRun, true);
  assert.equal(run1.canWrite, false);
  assert.ok(run1.blockedReasons.includes('EXT_KPI2027_WRITE_LOCKED_DRY_RUN'));
  assert.ok(run1.blockedReasons.includes('COMMISSION_2027_LIVE_LOCKED'));
  assert.equal(run1.newRows.length, 2);
  assert.equal(run1.dedupedCount, 1);
  assert.deepEqual(run1.skippedDuplicateKeys, ['2027-01::NV016::VPĐN']);
  assert.equal(run1.newRows[0].eligibleProfitVnd, 110000000);
  assert.equal(run1.newRows[0].approvedCommissionVnd, 22500000);
  assert.equal(run1.newRows[1].eligibleProfitVnd, 80000000);
  assert.equal(run1.newRows[1].approvedCommissionVnd, null);
  assert.equal(run1.newRows[1].ruleStatusLabel, 'Chờ công thức');

  // 3. Re-running with nextSyncedKeys skips 100% of already-synced rows (0 duplicate writes!)
  const run2 = kpiSync.buildIdempotentWebKpiSyncPayload({
    periodYm: '2027-01',
    rows: rows.slice(0, 2),
    existingSyncedKeys: run1.nextSyncedKeys
  });
  assert.equal(run2.newRows.length, 0);
  assert.equal(run2.dedupedCount, 2);

  // 4. Dual Gate requires BOTH writeEnabled=true AND commission2027LiveEnabled=true
  const halfOpen1 = kpiSync.buildIdempotentWebKpiSyncPayload({ periodYm: '2027-01', rows: [rows[0]], writeEnabled: true, commission2027LiveEnabled: false });
  assert.equal(halfOpen1.canWrite, false);
  assert.equal(halfOpen1.dryRun, true);
  assert.ok(halfOpen1.blockedReasons.includes('COMMISSION_2027_LIVE_LOCKED'));

  const halfOpen2 = kpiSync.buildIdempotentWebKpiSyncPayload({ periodYm: '2027-01', rows: [rows[0]], writeEnabled: false, commission2027LiveEnabled: true });
  assert.equal(halfOpen2.canWrite, false);
  assert.equal(halfOpen2.dryRun, true);
  assert.ok(halfOpen2.blockedReasons.includes('EXT_KPI2027_WRITE_LOCKED_DRY_RUN'));

  // 5. Hard blocks remain enforced EVEN WHEN both flags are true
  const badTab = kpiSync.buildIdempotentWebKpiSyncPayload({ periodYm: '2027-01', rows: [rows[0]], writeEnabled: true, commission2027LiveEnabled: true, tabName: 'KPI 2027' });
  assert.equal(badTab.canWrite, false);
  assert.ok(badTab.blockedReasons.includes('FORBIDDEN_TARGET_TAB'));

  const pre2027 = kpiSync.buildIdempotentWebKpiSyncPayload({ periodYm: '2026-12', rows: [rows[0]], writeEnabled: true, commission2027LiveEnabled: true });
  assert.equal(pre2027.canWrite, false);
  assert.ok(pre2027.blockedReasons.includes('PRE_2027_PERIOD_PROTECTED'));

  const formulaInTarget = kpiSync.buildIdempotentWebKpiSyncPayload({
    periodYm: '2027-01',
    rows: [rows[0]],
    writeEnabled: true,
    commission2027LiveEnabled: true,
    existingTargetSampleRows: [['NV016', '=SUM(F2:I2)']]
  });
  assert.equal(formulaInTarget.canWrite, false);
  assert.ok(formulaInTarget.blockedReasons.some((b) => b.startsWith('FORMULA_CELL_DETECTED')));

  const formulaInPayload = kpiSync.buildIdempotentWebKpiSyncPayload({
    periodYm: '2027-01',
    rows: [{ ...rows[0], staffName: '=CMD()' }],
    writeEnabled: true,
    commission2027LiveEnabled: true
  });
  assert.equal(formulaInPayload.canWrite, false);
  assert.ok(formulaInPayload.blockedReasons.some((b) => b.startsWith('FORMULA_CELL_DETECTED_PAYLOAD')));

  const forbiddenColsRange = kpiSync.buildIdempotentWebKpiSyncPayload({
    periodYm: '2027-01',
    rows: [rows[0]],
    writeEnabled: true,
    commission2027LiveEnabled: true,
    targetRange: '_WEB_KPI_SYNC_2027!A2:G50'
  });
  assert.equal(forbiddenColsRange.canWrite, false);
  assert.ok(forbiddenColsRange.blockedReasons.some((b) => b.startsWith('FORBIDDEN_COLUMNS_F_TO_I')));

  // 6. Unlocked ONLY when ALL 6 guards pass simultaneously
  const fullyUnlocked = kpiSync.buildIdempotentWebKpiSyncPayload({
    periodYm: '2027-01',
    rows: [rows[0]],
    writeEnabled: true,
    commission2027LiveEnabled: true,
    tabName: '_WEB_KPI_SYNC_2027',
    targetRange: '_WEB_KPI_SYNC_2027!A2:E50'
  });
  assert.equal(fullyUnlocked.ok, true);
  assert.equal(fullyUnlocked.canWrite, true);
  assert.equal(fullyUnlocked.dryRun, false);
  assert.deepEqual(fullyUnlocked.blockedReasons, []);
});

test('v6.11.6 [TC07] runCommission2027MockAcceptanceMatrix executes all 10 mock edge-case scenarios at 100% pass', async () => {
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  const opsFinance = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // Fail-safe check when dependencies are missing
  const missingDeps = kpiSync.runCommission2027MockAcceptanceMatrix();
  assert.equal(missingDeps.ok, false);
  assert.equal(missingDeps.error, 'MISSING_ENGINE_DEPENDENCIES');

  // Full 10-case acceptance matrix run
  const report = kpiSync.runCommission2027MockAcceptanceMatrix({
    computeCommission2027Engine: opsFinance.computeCommission2027Engine,
    resolveCommissionRbacRole: opsFinance.resolveCommissionRbacRole
  });

  assert.equal(report.ok, true, `Failed acceptance cases: ${JSON.stringify(report.cases.filter((c) => !c.passed), null, 2)}`);
  assert.equal(report.mockDataOnly, true);
  assert.equal(report.commission2027LiveEnabled, false);
  assert.equal(report.writeEnabled, false);
  assert.equal(report.totalCases, 10);
  assert.equal(report.passedCases, 10);
  assert.equal(report.failedCases, 0);

  const expectedKeys = [
    'kpi_95_vs_100',
    'tier_100m_inclusive_boundary',
    'retroactive_catchup_and_locked_period',
    'mentor_bonus_conditions',
    'retention_5pct_and_qr_tingee_exempt',
    'order_exclusions_missing_net_underpaid_cancelled',
    'identity_conflict_guard',
    'missing_policy_pending_formula',
    'rbac_5_roles_matrix',
    'bidirectional_web_kpi_sync_2027'
  ];
  assert.deepEqual(report.cases.map((c) => c.key), expectedKeys);
  for (const c of report.cases) {
    assert.equal(c.passed, true, `Acceptance case ${c.key} MUST pass`);
    assert.ok(c.assertions.length > 0);
  }
});

test('v6.11.6 [TC08] Backward compatibility of legacy kpiSheetSync exports + Zero-Dependency / Zero-Emoji / Zero-CDN hygiene', async () => {
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');

  // Verify every original export signature remains intact
  for (const expName of [
    'CASHFLOW_2026_2027_SHEET_ID',
    'CASHFLOW_KPI_TAB_GID',
    'CASHFLOW_KPI_EFFECTIVE_YM',
    'WEB_KPI_SYNC_TAB_NAME',
    'FORBIDDEN_CASHFLOW_MUTATION_COLS',
    'normalizePeriodYm',
    'shouldUseCashflowKpiSource',
    'isLegacyKpiOverwriteBlocked',
    'parseKpiVndCell',
    'parseCashflowKpiSheetRows',
    'mergeKpiTargetsPreservingFounderEdits',
    'buildWebKpiSyncDryRunPlan'
  ]) {
    assert.notEqual(kpiSync[expName], undefined, `Legacy export ${expName} must remain intact`);
  }

  // Zero-dependency invariant on staffIdentityMapping.js (no import/require statements)
  const simSrc = readRepo('functions/_lib/staffIdentityMapping.js');
  assert.equal(/^\s*import\s+/m.test(simSrc), false, 'staffIdentityMapping.js MUST be pure zero-dependency (0 imports)');
  assert.equal(/\brequire\s*\(/.test(simSrc), false, 'staffIdentityMapping.js MUST be pure zero-dependency (0 require)');

  // Zero Unicode Emoji & Zero External CDN hygiene across all 3 owned files
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com)/i;

  for (const rel of [
    'functions/_lib/staffIdentityMapping.js',
    'functions/_lib/kpiSheetSync.js',
    'tests/v6116_t27_m02_kpi_mapping_core.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});

test('v6.11.8 [TC09] T28-M04 [4.1] Founder-approved NV024 composite split: Thu Hien active NV024 vs Bich Mai immutable HIST:NV024:29 while blocking unauthorized NV024 reuse', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');

  assert.ok(sim.HISTORICAL_COMPOSITE_SPLIT_RULES?.NV024);
  assert.equal(sim.HISTORICAL_COMPOSITE_SPLIT_RULES.NV024.historicalStableKey, 'HIST:NV024:29');
  assert.equal(sim.HISTORICAL_COMPOSITE_SPLIT_RULES.NV024.historicalWebStaffUid, 'uid_hist_nv024_row29');
  assert.equal(sim.HISTORICAL_COMPOSITE_SPLIT_RULES.NV024.historicalDepartedNameNorm, 'le thi bich mai');
  assert.equal(sim.HISTORICAL_COMPOSITE_SPLIT_RULES.NV024.approvedActiveNameNorm, 'nguyen thi thu hien');
  assert.equal(sim.HISTORICAL_COMPOSITE_SPLIT_RULES.NV024.approvedActiveWebStaffUid, 'staff_uid_nv024_active');

  // Predicate checks
  assert.equal(sim.isFounderApprovedCompositeActiveSplit({
    staffId: 'NV024',
    staffName: 'Nguyễn Thị Thu Hiền',
    webStaffUid: 'staff_uid_nv024_active'
  }), true);
  assert.equal(sim.isFounderApprovedCompositeActiveSplit({
    staffId: 'NV024',
    staffName: 'Lê Thị Bích Mai',
    stableKey: 'HIST:NV024:29'
  }), false);
  assert.equal(sim.isFounderApprovedCompositeActiveSplit({
    staffId: 'NV024',
    staffName: 'Nguyễn Thị Thu Hiền',
    stableKey: 'HIST:NV024:29'
  }), false, 'Must NEVER allow active split to touch HIST:NV024:29');
  assert.equal(sim.isFounderApprovedCompositeActiveSplit({
    staffId: 'NV024',
    staffName: 'Mock Unauthorized Stranger'
  }), false);

  // Batch validation with historical Lê Thị Bích Mai + active Nguyễn Thị Thu Hiền
  const existingHist = [
    {
      staffId: 'NV024',
      webStaffUid: 'uid_hist_nv024_row29',
      stableKey: 'HIST:NV024:29',
      staffName: 'Lê Thị Bích Mai',
      status: sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false,
      allowAutoMerge: false
    }
  ];

  const cleanSplitBatch = sim.validateStaffIdentityMappingBatch([
    {
      staffId: 'NV024',
      recordType: 'historical_departed',
      stableKey: 'HIST:NV024:29',
      webStaffUid: 'uid_hist_nv024_row29',
      staffName: 'Lê Thị Bích Mai',
      branchCode: 'VPĐN'
    },
    {
      staffId: 'NV024',
      webStaffUid: 'staff_uid_nv024_active',
      staffName: 'Nguyễn Thị Thu Hiền',
      branchCode: 'VPHN',
      email: 'thuhien.nv024@pilot.timestravel.test',
      emailVerified: true
    }
  ], existingHist);

  assert.equal(cleanSplitBatch.ok, true, 'Approved NV024 composite split must produce 0 conflicts');
  assert.equal(cleanSplitBatch.lockedHistoricalRecords.length, 1);
  assert.equal(cleanSplitBatch.activeVerifiedRecords.length, 1);

  const histRec = cleanSplitBatch.lockedHistoricalRecords[0];
  assert.equal(histRec.staffId, 'NV024');
  assert.equal(histRec.stableKey, 'HIST:NV024:29');
  assert.equal(histRec.webStaffUid, 'uid_hist_nv024_row29');
  assert.equal(histRec.status, sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED);
  assert.equal(histRec.readOnlyHistory, true);
  assert.equal(histRec.allowAutoMerge, false);
  assert.equal(histRec.allowReassign, false);
  assert.equal(histRec.canGrantPermission, false);

  const activeRec = cleanSplitBatch.activeVerifiedRecords[0];
  assert.equal(activeRec.staffId, 'NV024');
  assert.equal(activeRec.webStaffUid, 'staff_uid_nv024_active');
  assert.equal(activeRec.staffName, 'Nguyễn Thị Thu Hiền');
  assert.equal(activeRec.status, sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED);
  assert.equal(activeRec.canGrantPermission, true);
  assert.equal(activeRec.readOnlyHistory, false);

  // Verify resolveVerifiedStaffIdentity resolves Thu Hien by email/uid while keeping raw NV024 & Bich Mai locked
  const allSplitMappings = [...cleanSplitBatch.lockedHistoricalRecords, ...cleanSplitBatch.activeVerifiedRecords];
  const byEmail = sim.resolveVerifiedStaffIdentity('thuhien.nv024@pilot.timestravel.test', allSplitMappings);
  assert.equal(byEmail.ok, true);
  assert.equal(byEmail.allowed, true);
  assert.equal(byEmail.staffId, 'NV024');
  assert.equal(byEmail.webStaffUid, 'staff_uid_nv024_active');

  const byActiveUid = sim.resolveVerifiedStaffIdentity('staff_uid_nv024_active', allSplitMappings);
  assert.equal(byActiveUid.ok, true);
  assert.equal(byActiveUid.allowed, true);
  assert.equal(byActiveUid.staffId, 'NV024');

  const byHistUid = sim.resolveVerifiedStaffIdentity('uid_hist_nv024_row29', allSplitMappings);
  assert.equal(byHistUid.allowed, false);
  assert.equal(byHistUid.status, sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED);

  // Unauthorized stranger trying NV024 OR trying to reactivate HIST:NV024:29 remains hard-blocked!
  const blockedBatch = sim.validateStaffIdentityMappingBatch([
    {
      staffId: 'NV024',
      staffName: 'Mock Stranger Reassigning NV024',
      branchCode: 'VPHN',
      email: 'stranger.nv024@pilot.timestravel.test',
      emailVerified: true
    },
    {
      staffId: 'NV024',
      recordType: 'historical_departed',
      stableKey: 'HIST:NV024:29',
      staffName: 'Lê Thị Bích Mai',
      allowReassign: true
    }
  ], existingHist);

  assert.equal(blockedBatch.ok, false);
  assert.equal(blockedBatch.activeVerifiedRecords.length, 0);
  const reassignErrs = blockedBatch.conflicts.filter((c) => c.code === sim.MAPPING_CONFLICT_CODES.HISTORICAL_CODE_REASSIGN_FORBIDDEN);
  assert.equal(reassignErrs.length, 2);
});
