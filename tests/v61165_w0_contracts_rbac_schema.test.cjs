'use strict';

/**
 * Times Travel CTV v6.11.65 (Wave 0 — w0-v65-contracts)
 * Verification Suite for shared contracts, schema, RBAC, and client SDK:
 *   TC01: Item #7  — Office Income (4 IN categories, OFFICE_INCOME isolated from ORDER_RECEIPT, legacy 30 preserved)
 *   TC02: Item #6  — Lan Anh 7-Group Summary Report (I..VII x 5 unit cols) & Commission 6-State Engine (sixStatesSummary)
 *   TC03: Item #15 — VAT_EXCEL_2TABS_SCHEMA tab1 allows actualReceived ('Đã thu' right after 'Tổng thu') while forbidding NET/Profit/Commission/ActualPaid
 *   TC04: Item #10b & #14 — opsSchema.encodeOrderIndexEntry full Vietnamese salesName (36 chars <= 335B) & canActorAccessCrm self-only search/create
 *   TC05: Item #13 — Hard RBAC split of Phuong Linh's 2 emails: agm.timestravel@gmail.com (accountant_payment) vs ados@timestravel.vn (sales own-only)
 *   TC06: OpsClient (togglePcUncSent, getUnifiedSummaryReport, submitDisbursementProposal idempotency) & CurrencyMarkupInput paste event dispatch
 *   TC07: Hygiene — ZERO Unicode Emoji & ZERO external CDN across all 8+1 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const OWNED_FILES = [
  'functions/_lib/opsFinanceSchema.js',
  'functions/_lib/opsSchema.js',
  'functions/_lib/opsFirestore.js',
  'src/utils/StaffDirectoryRules.js',
  'functions/api/ctv-otp.js',
  'functions/api/ops-staff.js',
  'src/utils/OpsClient.js',
  'src/utils/CurrencyMarkupInput.js',
  'tests/v61165_w0_contracts_rbac_schema.test.cjs'
];

const SHARED_RSA = (() => {
  const kid = 'kid-v61165-w0';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function makeFakeJwt({ uid = 'u1', email = 'user@timestravel.vn', name = 'User' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    name,
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), SHARED_RSA.pem);
  return `${signingInput}.${b64url(sig)}`;
}

function makeMockEnv() {
  return {
    FB_PROJECT_ID: 'timestravelctv',
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

function makeFirestoreMock(docsMap = {}) {
  const store = new Map(Object.entries(docsMap));
  const toFsVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        if (val !== undefined) fields[k] = toFsVal(val);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };
  const toFsDoc = (rel, data) => ({
    name: `projects/timestravelctv/databases/(default)/documents/${rel}`,
    fields: toFsVal(data).mapValue.fields
  });
  return async (input) => {
    const url = typeof input === 'string' ? input : String(input?.url || '');
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_tok', expires_in: 3600 }), { status: 200 });
    }
    const idx = url.indexOf('/documents/');
    if (idx >= 0) {
      const rel = decodeURIComponent(url.slice(idx + '/documents/'.length).split('?')[0]);
      if (store.has(rel)) {
        return new Response(JSON.stringify(toFsDoc(rel, store.get(rel))), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };
}

// ============================================================================
// TC01: Item #7 — Thu văn phòng (4 IN categories, OFFICE_INCOME isolated)
// ============================================================================
test('v6.11.65 W0 [TC01] Item #7: BUSINESS_CATEGORIES.OFFICE_INCOME + 4 office income categories IN-only, accentless lookup, LUONG_BAO_HIEM kept, 0 Chi lỗ đơn hàng', async () => {
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  assert.equal(fin.BUSINESS_CATEGORIES.OFFICE_INCOME, 'OFFICE_INCOME');
  assert.notEqual(fin.BUSINESS_CATEGORIES.OFFICE_INCOME, fin.BUSINESS_CATEGORIES.ORDER_RECEIPT);

  // Backward compatibility: RECONCILE_2027_CATEGORIES_30 keeps 30 items, LUONG_BAO_HIEM present, NO Chi lỗ đơn hàng
  assert.equal(fin.RECONCILE_2027_CATEGORIES_30.length, 30);
  assert.ok(fin.RECONCILE_2027_CATEGORIES_30.some((c) => c.id === 'LUONG_BAO_HIEM'));
  assert.equal(fin.RECONCILE_2027_CATEGORIES_ALL.length, 34);
  assert.equal(fin.RECONCILE_2027_CATEGORIES_ALL.some((c) => /chi.*lo.*don/i.test(c.id) || /chi lỗ đơn hàng/i.test(c.label)), false);

  const expectedOffices = [
    { id: 'THU_VAN_PHONG_TRU_SO', label: 'Thu văn phòng - Trụ sở', officeBranchCode: 'HQ', alias: 'thu van phong tru so' },
    { id: 'THU_VAN_PHONG_HA_NOI', label: 'Thu văn phòng - Hà Nội', officeBranchCode: 'VPHN', alias: 'thu van phong ha noi' },
    { id: 'THU_VAN_PHONG_DA_NANG', label: 'Thu văn phòng - Đà Nẵng', officeBranchCode: 'VPDN', alias: 'thu van phong da nang' },
    { id: 'THU_VAN_PHONG_PHU_THO', label: 'Thu văn phòng - Phú Thọ', officeBranchCode: 'VPPT', alias: 'thu van phong phu tho' }
  ];

  for (const exp of expectedOffices) {
    const byId = fin.normalizeReconcile2027Category(exp.id);
    const byLabel = fin.normalizeReconcile2027Category(exp.label);
    const byAlias = fin.normalizeReconcile2027Category(exp.alias);
    assert.ok(byId && byLabel && byAlias, `Must resolve ${exp.id} by id, label, and accentless alias`);
    assert.equal(byId.id, exp.id);
    assert.equal(byLabel.id, exp.id);
    assert.equal(byAlias.id, exp.id);
    assert.equal(byId.label, exp.label);
    assert.equal(byId.officeBranchCode, exp.officeBranchCode);
    assert.equal(byId.businessCategory, 'OFFICE_INCOME');
    assert.deepEqual([...byId.directions], ['IN']);
    assert.equal(fin.isOfficeIncomeCategory(exp.id), true);
    assert.equal(fin.RECONCILE_2027_CATEGORY_LOOKUP.get(exp.alias)?.id, exp.id);

    // Direction check: IN ok, OUT rejected
    assert.equal(fin.classifyReconcile2027CategoryDirection(exp.id), 'IN');
    assert.equal(fin.validateReconcile2027CategoryDirection(exp.id, 'IN').ok, true);
    const outCheck = fin.validateReconcile2027CategoryDirection(exp.id, 'OUT');
    assert.equal(outCheck.ok, false);
    assert.equal(outCheck.errorCode, 'CATEGORY_DIRECTION_MISMATCH');
  }

  // PT dropdown includes all 4 office income options; PC dropdown includes 0
  const ptOpts = fin.getVoucherCategoryFilterOptions('PT');
  const pcOpts = fin.getVoucherCategoryFilterOptions('PC');
  for (const exp of expectedOffices) {
    assert.ok(ptOpts.some((o) => o.id === exp.id && o.officeBranchCode === exp.officeBranchCode));
    assert.equal(pcOpts.some((o) => o.id === exp.id), false);
  }

  // 0% double-counting with booking receipts (Thu tiền đơn)
  const officeVoucher = {
    voucherType: 'PT',
    direction: 'IN',
    reconcileCategory30: 'THU_VAN_PHONG_DA_NANG',
    businessCategory: 'OFFICE_INCOME',
    amount: 15000000
  };
  assert.equal(fin.matchesVoucherCategoryFilter(officeVoucher, 'THU_VAN_PHONG_DA_NANG', 'PT'), true);
  assert.equal(fin.matchesVoucherCategoryFilter(officeVoucher, 'THU_TIEN_DON', 'PT'), false);
});

// ============================================================================
// TC02: Item #6 — Lan Anh 7 Groups (I..VII) & Commission 6 States Engine
// ============================================================================
test('v6.11.65 W0 [TC02] Item #6: LAN_ANH_SUMMARY_REPORT_7GROUPS, REPORT_UNIT_COLUMNS, COMMISSION_6_STATES & computeCommission2027Engine.sixStatesSummary', async () => {
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  assert.deepEqual(fin.REPORT_UNIT_COLUMNS.map((c) => c.key), ['VPPT', 'VPDN', 'VPHN', 'HQ', 'TOTAL']);
  assert.equal(fin.LAN_ANH_SUMMARY_REPORT_7GROUPS.length, 7);
  assert.deepEqual(
    fin.LAN_ANH_SUMMARY_REPORT_7GROUPS.map((g) => g.label),
    [
      'I. Thu',
      'II. Chi phí',
      'III. Lợi nhuận booking',
      'IV. Còn phải thu',
      'V. Tổng số đơn trong kỳ',
      'VI. Chi phí khác',
      'VII. Lỗ / Lãi công ty'
    ]
  );
  assert.deepEqual(
    fin.LAN_ANH_SUMMARY_REPORT_7GROUPS[1].subItems.map((s) => s.label),
    ['Đã chi', 'Còn phải chi']
  );
  assert.deepEqual(
    fin.LAN_ANH_SUMMARY_REPORT_7GROUPS[2].subItems.map((s) => s.label),
    ['Lợi nhuận booking kỳ trước', 'Lợi nhuận sau chi phí (trước chi phí khác)']
  );

  const expectedStateKeys = [
    'projected',
    'ineligible_unpaid_or_missing_net',
    'eligible_pending_close',
    'closed_payable',
    'held_5pct_reserve',
    'paid_reconciled'
  ];
  assert.deepEqual(Object.keys(fin.COMMISSION_6_STATES), expectedStateKeys);

  // Example: 400,000đ gross commission (2,000,000đ profit @ 20%) with 5% retention -> hold 20,000đ, payable 380,000đ
  // + 300,000đ QR Tingee reward (0% retention!) -> total payable 680,000đ, retained STILL 20,000đ!
  // + 1 unpaid order (1,000,000đ profit -> 200,000đ projected/ineligible) + 1 missing-NET order
  const baseInput = {
    dataEnv: 'pilot',
    payoutPeriod: '2027-01',
    rules: [
      {
        staffId: 'NV016',
        staffName: 'Sales Test',
        role: 'sales',
        branch: 'VPDN',
        kpiGroup: 'NO_KPI',
        retentionEnabled: true,
        retentionPct: 5,
        tiers: [{ label: '20%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }]
      }
    ],
    orders: [
      {
        orderCode: 'TIMESBK0101',
        staffId: 'NV016',
        bookingDate: '2027-01-05',
        eligibleDate: '2027-01-10',
        isFullyPaid: true,
        orderProfitVnd: 2000000
      },
      {
        orderCode: 'TIMESBK0102',
        staffId: 'NV016',
        bookingDate: '2027-01-12',
        isFullyPaid: false,
        orderProfitVnd: 1000000
      },
      {
        orderCode: 'TIMESBK0103',
        staffId: 'NV016',
        bookingDate: '2027-01-15',
        isFullyPaid: true,
        missingNet: true
      }
    ]
  };

  // Case A: Pure 400,000đ without QR reward (open period)
  const openNoQr = fin.computeCommission2027Engine({ ...baseInput, mode: 'simulation' });
  assert.equal(openNoQr.ok, true);
  assert.ok(openNoQr.sixStatesSummary, 'Must return sixStatesSummary');
  assert.equal(openNoQr.sixStatesSummary.held_5pct_reserve.amountVnd, 20000);
  assert.equal(openNoQr.sixStatesSummary.eligible_pending_close.amountVnd, 380000);
  assert.equal(openNoQr.sixStatesSummary.closed_payable.amountVnd, 0);
  assert.equal(openNoQr.sixStatesSummary.closed_payable.estimatedPayableIfClosedVnd, 380000);
  assert.equal(openNoQr.sixStatesSummary.ineligible_unpaid_or_missing_net.amountVnd, 200000);
  assert.equal(openNoQr.sixStatesSummary.ineligible_unpaid_or_missing_net.unpaidOrderCount, 1);
  assert.equal(openNoQr.sixStatesSummary.ineligible_unpaid_or_missing_net.missingNetOrderCount, 1);
  assert.equal(openNoQr.sixStatesSummary.projected.amountVnd, 600000);

  // Case B: 400,000đ + 300,000đ QR Tingee (closed period + 100,000đ paid reconciled)
  const closedWithQr = fin.computeCommission2027Engine({
    ...baseInput,
    mode: 'lock',
    qrTingeeRewardByStaff: { NV016: 300000 },
    paidReconciledByStaff: { NV016: 100000 }
  });
  assert.equal(closedWithQr.ok, true);
  assert.equal(closedWithQr.sixStatesSummary.held_5pct_reserve.amountVnd, 20000, 'QR Tingee reward MUST be 100% exempt from 5% retention');
  assert.equal(closedWithQr.sixStatesSummary.held_5pct_reserve.retentionExemptQrVnd, 300000);
  assert.equal(closedWithQr.sixStatesSummary.eligible_pending_close.amountVnd, 0);
  assert.equal(closedWithQr.sixStatesSummary.closed_payable.amountVnd, 580000, '680,000 payable - 100,000 paid = 580,000 remaining');
  assert.equal(closedWithQr.sixStatesSummary.paid_reconciled.amountVnd, 100000);
  assert.equal(closedWithQr.sixStatesSummary.projected.amountVnd, 900000, '400k gross + 200k unpaid + 300k QR');
});

// ============================================================================
// TC03: Item #15 — VAT_EXCEL_2TABS_SCHEMA allows actualReceived in tab1
// ============================================================================
test('v6.11.65 W0 [TC03] Item #15: VAT_EXCEL_2TABS_SCHEMA tab1 removes actualReceived from forbiddenKeys and places Đã thu right after Tổng thu', async () => {
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const tab1 = fin.VAT_EXCEL_2TABS_SCHEMA.tab1;

  assert.equal(tab1.forbiddenKeys.includes('actualReceived'), false);
  for (const stillForbidden of ['totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid']) {
    assert.equal(tab1.forbiddenKeys.includes(stillForbidden), true, `${stillForbidden} must remain forbidden`);
  }

  assert.equal(tab1.columnCount, 15);
  assert.equal(tab1.columns.length, 15);
  const idxTotal = tab1.columns.findIndex((c) => c.key === 'totalReceivable');
  const idxReceived = tab1.columns.findIndex((c) => c.key === 'actualReceived');
  assert.ok(idxTotal >= 0);
  assert.equal(idxReceived, idxTotal + 1, 'Đã thu must be immediately after Tổng thu');
  assert.equal(tab1.columns[idxReceived].header, 'Đã thu');
  assert.equal(tab1.columns[idxReceived].type, 'number');
});

// ============================================================================
// TC04: Item #10b & Item #14 — opsSchema.js
// ============================================================================
test('v6.11.65 W0 [TC04] Item #10b & #14: encodeOrderIndexEntry keeps full Vietnamese salesName (<=36 chars) & canActorAccessCrm allows self-only search/create for canCreateEditOrder', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  // Item #10b: "Nguyễn Thị Ngọc" MUST NOT be truncated to "Nguyễn Thị Ngọ" even when stage 1 trim triggers
  const encoded = schema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK9126',
    status: 'confirmed',
    guestRepName: 'Khách hàng đoàn du lịch Đà Nẵng Hội An 2027',
    salesEmail: 'sales19@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc',
    branchCode: 'VPĐN',
    primaryServiceName: 'InterContinental Danang Sun Peninsula Resort',
    ctvName: 'CTV Miền Trung Travel',
    itemCount: 2,
    checkIn: '2027-02-10',
    checkOut: '2027-02-13',
    totalRooms: 4,
    totalReceivable: 45000000,
    actualReceived: 20000000,
    totalPayable: 38000000,
    guestPhone: '0905123456',
    primarySupplierCodeRef: 'RES-99887766',
    primarySupplierCode: 'KS_IC_DN',
    allotmentTag: 'COMMIT_2027'
  });
  const decoded = schema.decodeOrderIndexEntry(encoded);
  assert.equal(decoded.salesName, 'Nguyễn Thị Ngọc', 'Full Vietnamese salesName must not lose trailing c');
  assert.ok(Buffer.byteLength(encoded, 'utf8') <= 335, 'UTF-8 index entry cap <= 335B must remain enforced');

  // Item #14: Sales / hybrid Product staff with canCreateEditOrder=true and BO=false
  const salesNoBo = {
    email: 'sales_nobo@timestravel.vn',
    staffRole: 'sales',
    active: true,
    canCreateEditOrder: true,
    canUsePersonalCrm: false,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    isProduct: true,
    permissions: { col_BO: false, col_BP: false, col_BW: false, canCreateEditOrder: true }
  };

  const searchRes = schema.canActorAccessCrm(salesNoBo, { dataEnv: 'pilot', action: 'search' });
  assert.equal(searchRes.allowed, true);
  assert.equal(searchRes.scope, 'self');
  assert.equal(searchRes.canListCrm, false);

  const createRes = schema.canActorAccessCrm(salesNoBo, { dataEnv: 'pilot', action: 'create' });
  assert.equal(createRes.allowed, true);
  assert.equal(createRes.scope, 'self');
  assert.equal(createRes.canListCrm, false);

  // NEVER opens crm_list or company-wide CRM
  const listRes = schema.canActorAccessCrm(salesNoBo, { dataEnv: 'pilot', action: 'crm_list' });
  assert.equal(listRes.allowed, false);
  assert.equal(listRes.status, 403);
  assert.equal(listRes.error, 'CRM_FORBIDDEN');

  const noActionRes = schema.canActorAccessCrm(salesNoBo, { dataEnv: 'pilot' });
  assert.equal(noActionRes.allowed, false);
  assert.equal(noActionRes.status, 403);

  // Departed staff with canCreateEditOrder=true STILL blocked
  const departedRes = schema.canActorAccessCrm({ ...salesNoBo, active: false, departed: true }, { dataEnv: 'pilot', action: 'create' });
  assert.equal(departedRes.allowed, false);
  assert.equal(departedRes.error, 'CRM_STAFF_INACTIVE_FORBIDDEN');

  // CTV STILL blocked
  const ctvRes = schema.canActorAccessCrm({ email: 'ctv@gmail.com', isCtv: true, canCreateEditOrder: true }, { dataEnv: 'pilot', action: 'create' });
  assert.equal(ctvRes.allowed, false);
});

// ============================================================================
// TC05: Item #13 — Hard RBAC Split of Phuong Linh's 2 Emails (AGM vs ADOS)
// ============================================================================
test('v6.11.65 W0 [TC05] Item #13: Hard separation agm.timestravel@gmail.com (accountant_payment) vs ados@timestravel.vn (sales own-only)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const dirRules = await importEsm('src', 'utils', 'StaffDirectoryRules.js');
  const ctvOtp = await importEsm('functions', 'api', 'ctv-otp.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();

  const env = makeMockEnv();
  const fetcher = makeFirestoreMock({
    'ops_system_config/default': { activeDataEnv: 'live' },
    // Even if stale portal_admins doc had NV007 / accountant_payment / dataScope:'all' on ados@timestravel.vn:
    'portal_admins/ados@timestravel.vn': {
      email: 'ados@timestravel.vn',
      name: 'Nguyễn Thị Phương Linh',
      staffId: 'NV007',
      staffRole: 'accountant_payment',
      dataScope: 'all',
      rbacSource: 'phan_quyen_75col_a_bw',
      active: true,
      permissions: {
        canLoginKlv: true,
        canCreateEditOrder: true,
        canManagePaymentUnc: true,
        col_BL: true
      }
    },
    'portal_admins/agm.timestravel@gmail.com': {
      email: 'agm.timestravel@gmail.com',
      name: 'Nguyễn Thị Phương Linh (AGM)',
      staffId: 'NV007',
      staffRole: 'agm',
      dataScope: 'all',
      rbacSource: 'phan_quyen_75col_a_bw',
      active: true,
      permissions: {
        canLoginKlv: true,
        canManagePaymentUnc: true,
        col_BL: true
      }
    }
  });

  // 1. resolveOpsActor for ados@timestravel.vn -> strictly Sales own-only
  const adosJwt = makeFakeJwt({ uid: 'u_ados', email: 'ados@timestravel.vn', name: 'Phương Linh' });
  const adosAuth = await fsLib.resolveOpsActor(
    new Request('https://ctv.timestravel.vn/api/ops-orders', { headers: { Authorization: `Bearer ${adosJwt}` } }),
    env,
    fetcher
  );
  assert.equal(adosAuth.ok, true);
  assert.equal(adosAuth.actor.staffRole, 'sales');
  assert.equal(adosAuth.actor.dataScope, 'own');
  assert.equal(adosAuth.actor.isPaymentAccountant, false);
  assert.equal(adosAuth.actor.isAccountant, false);
  assert.equal(adosAuth.actor.isManager, false);
  assert.equal(adosAuth.actor.canViewAllBranches, false);
  assert.equal(adosAuth.actor.canViewAllOrders, false);

  // 2. resolveOpsActor for agm.timestravel@gmail.com -> strictly accountant_payment, canViewAllOrders=false
  const agmJwt = makeFakeJwt({ uid: 'u_agm', email: 'agm.timestravel@gmail.com', name: 'Phương Linh AGM' });
  const agmAuth = await fsLib.resolveOpsActor(
    new Request('https://ctv.timestravel.vn/api/ops-orders', { headers: { Authorization: `Bearer ${agmJwt}` } }),
    env,
    fetcher
  );
  assert.equal(agmAuth.ok, true);
  assert.equal(agmAuth.actor.staffRole, 'accountant_payment');
  assert.equal(agmAuth.actor.isPaymentAccountant, true);
  assert.equal(agmAuth.actor.canViewAllOrders, false);
  assert.equal(agmAuth.actor.canViewAllBranches, false);
  assert.equal(agmAuth.actor.isManager, false);

  // 3. canActorViewScopedRecord isolation
  const ownAdosOrder = { orderCode: 'TIMESBK1', salesEmail: 'ados@timestravel.vn', branchCode: 'VPPT' };
  const otherSalesOrder = { orderCode: 'TIMESBK2', salesEmail: 'sales12@timestravel.vn', branchCode: 'VPĐN' };

  // ADOS sees own order ONLY; NEVER sees another Sales' order
  assert.equal(fsLib.canActorViewScopedRecord(adosAuth.actor, ownAdosOrder), true);
  assert.equal(fsLib.canActorViewScopedRecord(adosAuth.actor, otherSalesOrder), false);

  // AGM (isPaymentAccountant) NEVER gets blanket access to other Sales' orders via actor.isAccountant
  assert.equal(fsLib.canActorViewScopedRecord(agmAuth.actor, otherSalesOrder), false);
  // AGM CAN view authorized payment vouchers / disbursement proposals
  assert.equal(fsLib.canActorViewScopedRecord(agmAuth.actor, otherSalesOrder, { paymentOpsScope: true }), true);
  assert.equal(fsLib.canActorViewScopedRecord(agmAuth.actor, { voucherNo: 'PC001', salesEmail: 'sales12@timestravel.vn' }, { recordType: 'payment_voucher' }), true);

  // General Accountant, Tax Accountant, and Founder STILL see all orders
  assert.equal(fsLib.canActorViewScopedRecord({ email: 'dieuhanh.timestravel@gmail.com', isGeneralAccountant: true, isAccountant: true }, otherSalesOrder), true);
  assert.equal(fsLib.canActorViewScopedRecord({ email: 'timestravelvietnam@gmail.com', isTaxAccountant: true, isAccountant: true }, otherSalesOrder), true);
  assert.equal(fsLib.canActorViewScopedRecord({ email: 'founder@timestravel.vn', isSuperAdmin: true }, otherSalesOrder), true);

  // 4. opsFinanceSchema subrole & commission RBAC respect the split
  assert.equal(fin.resolveAccountingSubrole({ email: 'ados@timestravel.vn', staffId: 'NV007', isPaymentAccountant: true }), '');
  assert.equal(fin.resolveAccountingSubrole({ email: 'agm.timestravel@gmail.com' }), 'accountant_payment');
  assert.equal(fin.resolveCommissionRbacRole({ email: 'ados@timestravel.vn', staffId: 'NV007', staffRole: 'sales' }).role, 'sales');
  assert.equal(fin.resolveCommissionRbacRole({ email: 'agm.timestravel@gmail.com' }).role, 'accountant_payment');

  // 5. StaffDirectoryRules: no merged ados@ = NV007 / AGM / KTTT hardcode
  assert.equal(dirRules.VERIFIED_DIRECTORY_OVERRIDES_BY_NAME['nguyen thi phuong linh'].email, undefined);
  assert.equal(dirRules.VERIFIED_DIRECTORY_OVERRIDES_BY_NAME['nguyen thi phuong linh'].staffId, undefined);
  assert.equal(dirRules.isVerifiedBusinessContactEmail('agm.timestravel@gmail.com'), true);
  assert.equal(dirRules.classifyDirectoryGroup({ name: 'Nguyễn Thị Phương Linh', email: 'ados@timestravel.vn', role: 'Sales' }), 'sales_product');
  assert.equal(dirRules.classifyDirectoryGroup({ name: 'Nguyễn Thị Phương Linh', email: 'agm.timestravel@gmail.com', role: 'AGM' }), 'back_office');

  // 6. ctv-otp: PLINHAD no longer merged with NV007 / AGM
  assert.notEqual(ctvOtp.DEFAULT_ACTIVE_STAFF_CODES.PLINHAD.staffId, 'NV007');
  assert.notEqual(ctvOtp.DEFAULT_ACTIVE_STAFF_CODES.PLINHAD.role, 'AGM');

  // 7. ops-staff.js: ADOS / Assistant Director of Sales NEVER falls into director -> manager
  const builtAdos = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row({
    klvEmail: 'ados@timestravel.vn',
    fullName: 'Nguyễn Thị Phương Linh',
    title: 'Assistant Director of Sales',
    layoutRole: '',
    dataScope: 'all',
    loginAllowed: true,
    isWorking: true
  });
  assert.equal(builtAdos.staffRole, 'sales');
  assert.equal(builtAdos.dataScope, 'own');

  const builtOtherAdosTitle = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row({
    klvEmail: 'sales_ados_test@timestravel.vn',
    fullName: 'Test ADOS',
    title: 'Assistant Director of Sales (ADOS)',
    layoutRole: '',
    dataScope: 'own',
    loginAllowed: true,
    isWorking: true
  });
  assert.equal(builtOtherAdosTitle.staffRole, 'sales', 'Assistant Director of Sales must NOT match director -> manager');

  const builtAgm = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row({
    klvEmail: 'agm.timestravel@gmail.com',
    fullName: 'Nguyễn Thị Phương Linh',
    title: 'AGM',
    layoutRole: '',
    dataScope: 'all',
    loginAllowed: true,
    isWorking: true
  });
  assert.equal(builtAgm.staffRole, 'accountant_payment');
});

// ============================================================================
// TC06: OpsClient & CurrencyMarkupInput paste event dispatch
// ============================================================================
test('v6.11.65 W0 [TC06] OpsClient new contracts (togglePcUncSent, getUnifiedSummaryReport, submitDisbursementProposal clientRequestId) & CurrencyMarkupInput paste dispatch', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');
  const { bindVndMoneyInput } = await importEsm('src', 'utils', 'CurrencyMarkupInput.js');

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok-v61165',
    transport: async (url, init) => {
      calls.push({
        url,
        method: init.method,
        body: init.body ? JSON.parse(init.body) : null
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  // 1. togglePcUncSent
  await client.togglePcUncSent({ voucherNo: 'PC0099', uncSent: true, clientRequestId: 'pc_idem_01' });
  assert.equal(calls[0].url, '/api/ops-vouchers');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, {
    action: 'toggle_pc_unc_sent',
    voucherNo: 'PC0099',
    uncSent: true,
    clientRequestId: 'pc_idem_01'
  });

  // 2. getUnifiedSummaryReport (GET with query string)
  await client.getUnifiedSummaryReport({ ym: '2027-01', branch: 'VPDN', dataEnv: 'live' });
  assert.equal(calls[1].method, 'GET');
  assert.ok(calls[1].url.startsWith('/api/ops-reports?'));
  const qs = new URL(calls[1].url, 'https://ctv.timestravel.vn').searchParams;
  assert.equal(qs.get('action'), 'unified_summary_report');
  assert.equal(qs.get('ym'), '2027-01');
  assert.equal(qs.get('branch'), 'VPDN');
  assert.equal(qs.get('dataEnv'), 'live');

  // 3. submitDisbursementProposal preserves explicit clientRequestId (anti-double-click) and auto-generates if omitted
  await client.submitDisbursementProposal({ dncNo: 'DNC0007', clientRequestId: 'fixed_dnc_key_77' });
  assert.equal(calls[2].body.action, 'submit_disbursement_proposal');
  assert.equal(calls[2].body.clientRequestId, 'fixed_dnc_key_77');

  await client.submitDisbursementProposal({ dncNo: 'DNC0008' });
  assert.ok(String(calls[3].body.clientRequestId || '').startsWith('dncsub_'));

  // 4. CurrencyMarkupInput bindVndMoneyInput paste dispatches bubbling 'input' event & calls onValidChange once
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const form = win.document.createElement('form');
  const inp = win.document.createElement('input');
  inp.type = 'text';
  form.appendChild(inp);
  win.document.body.appendChild(form);

  const validChanges = [];
  const formInputEvents = [];
  form.addEventListener('input', (ev) => {
    formInputEvents.push(ev.target.value);
  });

  const ctrl = bindVndMoneyInput(inp, {
    onValidChange: (val, meta) => validChanges.push({ val, meta })
  });

  const pasteEv = new win.Event('paste', { bubbles: true, cancelable: true });
  pasteEv.clipboardData = { getData: () => '2.500.000' };
  inp.dispatchEvent(pasteEv);

  assert.equal(inp.value, '2.500.000');
  assert.equal(validChanges.length, 1);
  assert.equal(validChanges[0].val, 2500000);
  assert.equal(formInputEvents.length, 1, 'Paste must dispatch bubbling input event to update parent form state');
  assert.equal(formInputEvents[0], '2.500.000');

  ctrl.destroy();
  await win.happyDOM.close();
});

// ============================================================================
// TC07: Strict Hygiene — Zero Unicode Emoji & Zero External CDN across all 9 files
// ============================================================================
test('v6.11.65 W0 [TC07] Hygiene: Zero Unicode Emoji & Zero External CDN across all 8+1 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
