'use strict';

/**
 * Times Travel CTV v6.11.18 (T30-M08 — Order List Filter V2 & Strict Server RBAC)
 * Tests:
 *   1. Separation of paymentSources (company/pl/nts/other) vs collectionMethod (all/bank_transfer/qr_code/cash/other)
 *      + backward-compat with paymentChannel / fundSource (V2 takes priority).
 *   2. Strict confirmed receipt classification:
 *      - Verified QR (Tingee/MB webhook PT or method='qr_code'/'vietqr'/'tingee_qr' && verified===true)
 *      - Rejects QR-created-only, QR intents, unverified QR, PTC pending, and normal transfer with orderCode in memo
 *      - Cash requires confirmed/verified/approved/active voucher (rejects pending/draft/unconfirmed/hasVoucher=false)
 *      - Other excludes pending/PTC, supplier_fund_offset, credit_offset, PC/CQ/ADJ
 *   3. Multi-receipt order (2 confirmed receipts):
 *      - Combined paymentSources + collectionMethod requires at least 1 SAME receipt matching BOTH
 *      - Single-filter matches at least 1 receipt
 *      - NEVER duplicates order rows or mutates actualReceived / dynamicQrReceivedTotal / qrPointAwarded
 *   4. Pending price ("Cho gia ban" / null) & missing NET ("Cho NET" / null):
 *      - NEVER coerced to 0 and NEVER classified as 'paid' (Da thu du / Da chi du)
 *   5. Full AND consistency across list & export_orders (orderDateFrom/To + month GMT+7, multi-hotel CI/CO dedup,
 *      status, staffId, commissionStatus, customerPayStatus, supplierPayStatus, vatFilter).
 *   6. Server-side RBAC anti-bypass (Sales, Accountant Tax NV006, Accountant Payment NV007,
 *      Accountant General NV005, Founder NV001, CEO NV002, Branch-scoped Ops Manager).
 *   7. Zero Unicode Emoji & Zero external CDN hygiene.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v61118-t30-m08') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  const setDoc = (relPath, obj) => docs.set(relPath, structuredClone(obj));
  const getDoc = (relPath) => (docs.has(relPath) ? structuredClone(docs.get(relPath)) : null);

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: projectPrefix + relPath,
      fields,
      updateTime: '2026-12-28T03:00:00Z'
    };
  }

  function listPrefix(col) {
    const out = [];
    const pfx = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
        out.push(toFsDoc(k, v));
      }
    }
    return out;
  }

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-v61118', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':batchGet') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const rows = (body.documents || []).map((name) => {
        const rel = name.startsWith(projectPrefix) ? name.slice(projectPrefix.length) : name;
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':runQuery') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const ff = sq.where?.fieldFilter || {};
      const fieldPath = ff.field?.fieldPath || '';
      const op = ff.op || '';
      const rawVal = ff.value || {};
      const all = listPrefix(col);
      const matched = [];
      for (const rawDoc of all) {
        const parsed = edgeAuth.parseFirestoreDoc(rawDoc) || {};
        const actual = parsed[fieldPath];
        if (op === 'EQUAL') {
          const expected = edgeAuth.parseFirestoreDoc({ fields: { v: rawVal } })?.v;
          if (String(actual ?? '') === String(expected ?? '')) {
            matched.push({ document: rawDoc });
          }
        } else if (op === 'IN') {
          const arr = (rawVal.arrayValue?.values || []).map((x) => edgeAuth.parseFirestoreDoc({ fields: { v: x } })?.v);
          if (actual !== undefined && actual !== null && arr.map(String).includes(String(actual))) {
            matched.push({ document: rawDoc });
          }
        }
      }
      return new Response(JSON.stringify(matched.length ? matched : [{ readTime: '2026-12-28T03:00:00Z' }]), { status: 200 });
    }
    const marker = '/databases/(default)/documents/';
    const idx = u.indexOf(marker);
    if (idx >= 0) {
      const [rawRel] = u.slice(idx + marker.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        return new Response(JSON.stringify({ documents: listPrefix(rel) }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${u}` }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

const ORDERS_URL = 'https://ctv.timestravel.vn/api/ops-orders';

test('v6.11.18 [T30-M08 1/5] Pure normalizeOrderFilterV2: paymentSources vs collectionMethod separation, aliases & V2 priority over legacy params', async () => {
  const { normalizeOrderFilterV2 } = await importEsm('functions', 'api', 'ops-orders.js');

  // 1. Array and comma-separated string for 4 valid paymentSources
  const f1 = normalizeOrderFilterV2({
    paymentSources: ['company', 'pl', 'nts', 'other', 'invalid_source'],
    collectionMethod: 'qr_code'
  });
  assert.deepEqual(f1.paymentSources, ['company', 'pl', 'nts', 'other']);
  assert.equal(f1.collectionMethod, 'qr_code');

  const f2 = normalizeOrderFilterV2({
    paymentSources: 'TK Công ty, TK PL, TK NTS, Nguồn khác',
    collectionMethod: 'all'
  });
  assert.deepEqual(f2.paymentSources, ['company', 'pl', 'nts', 'other']);
  assert.equal(f2.collectionMethod, '');

  // 2. All 5 valid collectionMethod values
  for (const [input, expected] of [
    ['', ''],
    ['all', ''],
    ['bank_transfer', 'bank_transfer'],
    ['qr_code', 'qr_code'],
    ['cash', 'cash'],
    ['other', 'other']
  ]) {
    assert.equal(normalizeOrderFilterV2({ collectionMethod: input }).collectionMethod, expected);
  }

  // 3. Backward-compat with legacy paymentChannel & fundSource
  const fLegacy = normalizeOrderFilterV2({
    fundSource: 'PL_ACCOUNT,NTS_ACCOUNT',
    paymentChannel: 'qr_tingee',
    bookedFrom: '2027-01-05',
    bookedTo: '2027-01-20'
  });
  assert.deepEqual(fLegacy.paymentSources, ['pl', 'nts']);
  assert.equal(fLegacy.collectionMethod, 'qr_code');
  assert.equal(fLegacy.orderDateFrom, '2027-01-05');
  assert.equal(fLegacy.orderDateTo, '2027-01-20');

  // 4. V2 parameters take strict priority over legacy parameters
  const fPriority = normalizeOrderFilterV2({
    paymentSources: ['nts'],
    fundSource: 'COMPANY_BANK',
    collectionMethod: 'cash',
    paymentChannel: 'qr_tingee',
    orderDateFrom: '2027-02-01',
    bookedFrom: '2027-01-01'
  });
  assert.deepEqual(fPriority.paymentSources, ['nts']);
  assert.equal(fPriority.collectionMethod, 'cash');
  assert.equal(fPriority.orderDateFrom, '2027-02-01');
});

test('v6.11.18 [T30-M08 2/5] Pure classifyConfirmedReceiptForFilter & matchesOrderPaymentFilterV2: QR verified vs unverified/memo, Cash confirmed vs unconfirmed, Other excludes PTC/offset, multi-receipt single-row', async () => {
  const {
    classifyConfirmedReceiptForFilter,
    matchesOrderPaymentFilterV2,
    normalizeOrderFilterV2
  } = await importEsm('functions', 'api', 'ops-orders.js');

  // 1. Verified Tingee webhook PT (note: Tingee sets paymentMethod='bank_transfer' + isVerifiedDynamicQr=true)
  const tingeePt = classifyConfirmedReceiptForFilter({
    voucherType: 'PT',
    status: 'active',
    paymentMethod: 'bank_transfer',
    paymentChannel: 'qr_tingee',
    sourceTag: 'TINGEE_QR_AUTO_RECEIPT',
    isVerifiedDynamicQr: true,
    fundAccountGroup: 'COMPANY_BANK',
    amount: 5000000
  });
  assert.equal(tingeePt.eligible, true);
  assert.equal(tingeePt.collectionMethod, 'qr_code');
  assert.equal(tingeePt.paymentSource, 'company');

  // 2. Verified explicit QR receipt (method='vietqr' / 'qr_code' / 'tingee_qr' && verified=true)
  for (const m of ['qr_code', 'tingee_qr', 'vietqr']) {
    const r = classifyConfirmedReceiptForFilter({ method: m, verified: true, status: 'confirmed', paymentSource: 'company', amount: 1000000 });
    assert.equal(r.eligible, true, `${m} with verified=true must be eligible`);
    assert.equal(r.collectionMethod, 'qr_code');
  }

  // 3. Unverified QR / QR intent / PTC pending / Memo-only transfer MUST NOT match qr_code!
  assert.equal(classifyConfirmedReceiptForFilter({ recordType: 'TINGEE_QR_INTENT', status: 'PENDING_PAYMENT', amount: 5000000 }).eligible, false);
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'qr_code', verified: false, status: 'confirmed', paymentSource: 'company', amount: 5000000 }).eligible, false);
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'vietqr', status: 'pending', paymentSource: 'company', amount: 5000000 }).eligible, false);
  assert.equal(classifyConfirmedReceiptForFilter({ voucherType: 'PTC', status: 'pending', paymentChannel: 'qr_tingee', isVerifiedDynamicQr: true, amount: 5000000 }).eligible, false);

  const manualMemoTransfer = classifyConfirmedReceiptForFilter({
    voucherType: 'PT',
    status: 'active',
    paymentMethod: 'bank_transfer',
    isVerifiedDynamicQr: false,
    note: 'CK TIMESBK1001 thanh toan phong',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 5000000
  });
  assert.equal(manualMemoTransfer.eligible, true);
  assert.equal(manualMemoTransfer.collectionMethod, 'bank_transfer', 'Memo containing orderCode MUST remain bank_transfer, NOT qr_code');
  assert.equal(manualMemoTransfer.paymentSource, 'company');

  // Order that ONLY generated QR code (actualReceived=0, no confirmed receipt) -> NEVER matches qr_code
  assert.equal(
    matchesOrderPaymentFilterV2(
      { orderCode: 'TIMESBK_QR_ONLY', qrGenerated: true, qrUrl: 'https://qr.example/1', paymentMemo: 'TIMESBK_QR_ONLY', actualReceived: 0, dynamicQrReceivedTotal: 0 },
      [],
      normalizeOrderFilterV2({ collectionMethod: 'qr_code' })
    ),
    false
  );

  // 4. Cash: ONLY confirmed/verified/approved/active receipt matches; pending/draft/unconfirmed/hasVoucher=false rejected
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', status: 'confirmed', paymentSource: 'other', amount: 2000000 }).collectionMethod, 'cash');
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', status: 'verified', paymentSource: 'company', amount: 2000000 }).collectionMethod, 'cash');
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', status: 'approved', paymentSource: 'pl', amount: 2000000 }).collectionMethod, 'cash');
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', status: 'pending', amount: 2000000 }).eligible, false);
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', status: 'draft', amount: 2000000 }).eligible, false);
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', status: 'unconfirmed', amount: 2000000 }).eligible, false);
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', status: 'confirmed', hasVoucher: false, amount: 2000000 }).eligible, false);
  assert.equal(classifyConfirmedReceiptForFilter({ method: 'cash', amount: 2000000 }).eligible, false, 'Cash without confirmed status must be rejected');

  // 5. Other: ONLY confirmed actual non-bank/non-qr/non-cash receipt; excludes PTC, pending, supplier_fund_offset, credit_offset, PC
  const otherCard = classifyConfirmedReceiptForFilter({ voucherType: 'PT', status: 'confirmed', paymentMethod: 'card', fundAccountGroup: 'NTS_ACCOUNT', amount: 1500000 });
  assert.equal(otherCard.eligible, true);
  assert.equal(otherCard.collectionMethod, 'other');
  assert.equal(otherCard.paymentSource, 'nts');

  for (const badRec of [
    { voucherType: 'PTC', status: 'pending', paymentMethod: 'other', amount: 1000000 },
    { voucherType: 'PT', status: 'pending', paymentMethod: 'other', amount: 1000000 },
    { voucherType: 'PT', status: 'confirmed', paymentMethod: 'supplier_fund_offset', accountGroup: 'SUPPLIER_FUND_OFFSET', amount: 1000000 },
    { voucherType: 'PT', status: 'confirmed', paymentMethod: 'credit_offset', amount: 1000000 },
    { voucherType: 'PT', status: 'confirmed', paymentMethod: 'other', accountingImpact: 'NON_CASH_OFFSET', amount: 1000000 },
    { voucherType: 'PC', status: 'active', paymentMethod: 'other', amount: 1000000 },
    { voucherType: 'CQ', status: 'active', paymentMethod: 'other', amount: 1000000 }
  ]) {
    assert.equal(classifyConfirmedReceiptForFilter(badRec).eligible, false, `Must exclude non-actual/pending/offset receipt: ${JSON.stringify(badRec)}`);
  }

  // 6. Multi-receipt order: Receipt 1 (company + qr_code) & Receipt 2 (pl + bank_transfer)
  const multiOrder = { orderCode: 'TIMESBK_MULTI', actualReceived: 5000000, dynamicQrReceivedTotal: 3000000, qrPointAwarded: true };
  const multiReceipts = [
    { voucherType: 'PT', status: 'active', fundAccountGroup: 'COMPANY_BANK', isVerifiedDynamicQr: true, paymentChannel: 'qr_tingee', amount: 3000000 },
    { voucherType: 'PT', status: 'active', fundAccountGroup: 'PL_ACCOUNT', paymentMethod: 'bank_transfer', isVerifiedDynamicQr: false, amount: 2000000 }
  ];

  // Combined source + method MUST match on the SAME receipt!
  assert.equal(matchesOrderPaymentFilterV2(multiOrder, multiReceipts, normalizeOrderFilterV2({ paymentSources: ['company'], collectionMethod: 'qr_code' })), true);
  assert.equal(matchesOrderPaymentFilterV2(multiOrder, multiReceipts, normalizeOrderFilterV2({ paymentSources: ['pl'], collectionMethod: 'bank_transfer' })), true);
  assert.equal(matchesOrderPaymentFilterV2(multiOrder, multiReceipts, normalizeOrderFilterV2({ paymentSources: ['company'], collectionMethod: 'bank_transfer' })), false);
  assert.equal(matchesOrderPaymentFilterV2(multiOrder, multiReceipts, normalizeOrderFilterV2({ paymentSources: ['pl'], collectionMethod: 'qr_code' })), false);
  // OR across paymentSources + AND with collectionMethod on same receipt
  assert.equal(matchesOrderPaymentFilterV2(multiOrder, multiReceipts, normalizeOrderFilterV2({ paymentSources: ['company', 'pl'], collectionMethod: 'bank_transfer' })), true);
  assert.equal(matchesOrderPaymentFilterV2(multiOrder, multiReceipts, normalizeOrderFilterV2({ paymentSources: ['nts', 'other'], collectionMethod: 'bank_transfer' })), false);
});

test('v6.11.18 [T30-M08 3/5] Pending price (Cho gia ban / null) & Missing NET (Cho NET / null): NEVER coerced to 0 and NEVER classified as paid', async () => {
  const {
    classifyOrderCustomerPayStatus,
    classifyOrderSupplierPayStatus,
    matchesOrderFilterV2,
    normalizeOrderFilterV2
  } = await importEsm('functions', 'api', 'ops-orders.js');

  const pendingPriceZeroRec = { orderCode: 'O_PP0', pricingStatus: 'PENDING_PRICE', totalReceivable: null, actualReceived: 0 };
  const pendingPriceDeposit = { orderCode: 'O_PP1', pricingStatus: 'PENDING_PRICE', totalReceivable: null, actualReceived: 2000000 };
  const missingNetZeroPaid = { orderCode: 'O_MN0', totalNet: null, totalPayable: null, netMissingCount: 1, hasCompleteNet: false, actualPaid: 0 };
  const missingNetPartialPaid = { orderCode: 'O_MN1', totalNet: null, totalPayable: 0, netMissingCount: 1, hasCompleteNet: false, actualPaid: 3000000 };

  assert.notEqual(classifyOrderCustomerPayStatus(pendingPriceZeroRec), 'paid');
  assert.equal(classifyOrderCustomerPayStatus(pendingPriceZeroRec), 'unpaid');
  assert.notEqual(classifyOrderCustomerPayStatus(pendingPriceDeposit), 'paid');
  assert.equal(classifyOrderCustomerPayStatus(pendingPriceDeposit), 'partial');

  assert.notEqual(classifyOrderSupplierPayStatus(missingNetZeroPaid), 'paid');
  assert.equal(classifyOrderSupplierPayStatus(missingNetZeroPaid), 'unpaid');
  assert.notEqual(classifyOrderSupplierPayStatus(missingNetPartialPaid), 'paid');
  assert.equal(classifyOrderSupplierPayStatus(missingNetPartialPaid), 'partial');

  assert.equal(matchesOrderFilterV2(pendingPriceZeroRec, normalizeOrderFilterV2({ customerPayStatus: 'paid' })), false);
  assert.equal(matchesOrderFilterV2(pendingPriceDeposit, normalizeOrderFilterV2({ customerPayStatus: 'paid' })), false);
  assert.equal(matchesOrderFilterV2(missingNetZeroPaid, normalizeOrderFilterV2({ supplierPayStatus: 'paid' })), false);
  assert.equal(matchesOrderFilterV2(missingNetPartialPaid, normalizeOrderFilterV2({ supplierPayStatus: 'paid' })), false);

  // Normal fully paid vs partial vs unpaid
  assert.equal(classifyOrderCustomerPayStatus({ totalReceivable: 10000000, voucherDiscountVnd: 1000000, actualReceived: 9000000 }), 'paid');
  assert.equal(classifyOrderCustomerPayStatus({ totalReceivable: 10000000, actualReceived: 4000000 }), 'partial');
  assert.equal(classifyOrderCustomerPayStatus({ totalReceivable: 10000000, actualReceived: 0 }), 'unpaid');
  assert.equal(classifyOrderSupplierPayStatus({ totalPayable: 7000000, hasCompleteNet: true, netMissingCount: 0, actualPaid: 5000000, supplierCreditOffsetApprovedVnd: 2000000 }), 'paid');
  assert.equal(classifyOrderSupplierPayStatus({ totalPayable: 7000000, hasCompleteNet: true, netMissingCount: 0, actualPaid: 3000000 }), 'partial');
  assert.equal(classifyOrderSupplierPayStatus({ totalPayable: 7000000, hasCompleteNet: true, netMissingCount: 0, actualPaid: 0 }), 'unpaid');
});

test('v6.11.18 [T30-M08 4/5] Full API E2E: list & export_orders AND filter parity, multi-receipt zero-duplication, Chờ giá/Chờ NET preservation, and strict Server RBAC (Sales / KT thuế / KTTT / KTTH / Founder / CEO / Manager)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/founder@timestravel.vn', { active: true, staffRole: 'super_admin', isSuperAdmin: true, staffId: 'NV001', name: 'Founder', branch: 'Trụ sở', branchCode: 'HQ' });
  plat.setDoc('portal_admins/ceo@timestravel.vn', { active: true, staffRole: 'ceo', staffId: 'NV002', name: 'CEO', branch: 'Trụ sở', branchCode: 'HQ' });
  plat.setDoc('portal_admins/ktth@timestravel.vn', { active: true, staffRole: 'accountant_general', staffId: 'NV005', name: 'KTTH Lan Anh', branch: 'Trụ sở', branchCode: 'HQ' });
  plat.setDoc('portal_admins/ktthue@timestravel.vn', { active: true, staffRole: 'accountant_tax', staffId: 'NV006', name: 'KT Thue', branch: 'Trụ sở', branchCode: 'HQ' });
  plat.setDoc('portal_admins/kttt@timestravel.vn', { active: true, staffRole: 'accountant_payment', staffId: 'NV007', name: 'KT Thanh Toan', branch: 'Trụ sở', branchCode: 'HQ' });
  plat.setDoc('portal_admins/mgrdn@timestravel.vn', { active: true, staffRole: 'ops_manager', staffId: 'NV008', name: 'Manager DN', branch: 'Đà Nẵng', branchCode: 'VPĐN' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', staffId: 'NV010', name: 'Sales Mot', branch: 'Đà Nẵng', branchCode: 'VPĐN' });
  plat.setDoc('portal_admins/sales2@timestravel.vn', { active: true, staffRole: 'sales', staffId: 'NV011', name: 'Sales Hai', branch: 'Hà Nội', branchCode: 'VPHN' });

  // Seed 6 rich orders covering every edge case
  const seedOrders = [
    // ORD1: Sales 1 (VPĐN), Multi-receipt (company+qr_code 3M AND pl+bank_transfer 2M), paid customer (5M/5M), paid supplier (4M/4M), VAT required, commission approved, 2 hotel dates
    {
      orderCode: 'TIMESBK8001',
      dataEnv: 'pilot',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2027-01-10',
      checkIn: '2027-02-01',
      checkOut: '2027-02-05',
      activeHotelCheckIns: ['2027-02-01', '2027-02-03'],
      activeHotelCheckOuts: ['2027-02-03', '2027-02-05'],
      salesEmail: 'sales1@timestravel.vn',
      salesStaffId: 'NV010',
      salesName: 'Sales Mot',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      guestRepName: 'Khach Multi Receipt',
      totalReceivable: 5000000,
      actualReceived: 5000000,
      dynamicQrReceivedTotal: 3000000,
      qrPointAwarded: true,
      totalNet: 4000000,
      totalPayable: 4000000,
      actualPaid: 4000000,
      hasCompleteNet: true,
      netMissingCount: 0,
      orderProfit: 1000000,
      commissionStatus: 'approved',
      needsInvoice: true,
      vatStatus: 'requested',
      invoiceStatus: 'requested',
      updatedAt: '2027-01-10T05:00:00Z'
    },
    // ORD2: Sales 1 (VPĐN), ONLY generated QR (no confirmed receipt), manual bank transfer memo-only on company, partial customer (2M/6M), unpaid supplier (0/4.5M), no VAT, commission pending
    {
      orderCode: 'TIMESBK8002',
      dataEnv: 'pilot',
      orderType: 'BOOKING',
      status: 'waiting_supplier',
      bookedDate: '2027-01-15',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      activeHotelCheckIns: ['2027-02-10'],
      activeHotelCheckOuts: ['2027-02-12'],
      salesEmail: 'sales1@timestravel.vn',
      salesStaffId: 'NV010',
      salesName: 'Sales Mot',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      guestRepName: 'Khach Memo Only',
      totalReceivable: 6000000,
      actualReceived: 2000000,
      dynamicQrReceivedTotal: 0,
      qrGenerated: true,
      totalNet: 4500000,
      totalPayable: 4500000,
      actualPaid: 0,
      hasCompleteNet: true,
      netMissingCount: 0,
      orderProfit: 1500000,
      commissionStatus: 'pending',
      needsInvoice: false,
      vatStatus: 'withdrawn',
      invoiceStatus: 'withdrawn',
      updatedAt: '2027-01-15T05:00:00Z'
    },
    // ORD3: Sales 2 (VPHN), Confirmed Cash receipt (other source) + unconfirmed pending cash ignored, paid customer, partial supplier, VAT issued, commission rejected
    {
      orderCode: 'TIMESBK8003',
      dataEnv: 'pilot',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2027-01-18',
      checkIn: '2027-02-14',
      checkOut: '2027-02-16',
      activeHotelCheckIns: ['2027-02-14'],
      activeHotelCheckOuts: ['2027-02-16'],
      salesEmail: 'sales2@timestravel.vn',
      salesStaffId: 'NV011',
      salesName: 'Sales Hai',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      guestRepName: 'Khach Tien Mat',
      totalReceivable: 3000000,
      actualReceived: 3000000,
      totalNet: 2200000,
      totalPayable: 2200000,
      actualPaid: 1000000,
      hasCompleteNet: true,
      netMissingCount: 0,
      orderProfit: 800000,
      commissionStatus: 'rejected',
      needsInvoice: true,
      vatStatus: 'issued',
      invoiceStatus: 'issued',
      invoiceNumber: 'HD000889',
      updatedAt: '2027-01-18T05:00:00Z'
    },
    // ORD4: Sales 2 (VPHN), Confirmed "other" (card on NTS) + offset/PTC noise, Cho gia ban (totalReceivable=null) & Cho NET (totalNet=null, netMissingCount=1)
    {
      orderCode: 'TIMESBK8004',
      dataEnv: 'pilot',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2027-01-22',
      checkIn: '2027-02-20',
      checkOut: '2027-02-22',
      activeHotelCheckIns: ['2027-02-20'],
      activeHotelCheckOuts: ['2027-02-22'],
      salesEmail: 'sales2@timestravel.vn',
      salesStaffId: 'NV011',
      salesName: 'Sales Hai',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      guestRepName: 'Khach Cho Gia Cho Net',
      pricingStatus: 'PENDING_PRICE',
      totalReceivable: null,
      actualReceived: 1500000,
      totalNet: null,
      totalPayable: null,
      actualPaid: 1000000,
      hasCompleteNet: false,
      netMissingCount: 1,
      orderProfit: null,
      commissionStatus: 'pending',
      needsInvoice: false,
      updatedAt: '2027-01-22T05:00:00Z'
    },
    // ORD5: Sales 1 (VPĐN), ONLY pending PTC + supplier_fund_offset + unconfirmed cash -> MUST NOT match cash, other, qr_code, or bank_transfer!
    {
      orderCode: 'TIMESBK8005',
      dataEnv: 'pilot',
      orderType: 'BOOKING',
      status: 'draft_unsent',
      bookedDate: '2027-02-02',
      checkIn: '2027-03-01',
      checkOut: '2027-03-03',
      activeHotelCheckIns: ['2027-03-01'],
      activeHotelCheckOuts: ['2027-03-03'],
      salesEmail: 'sales1@timestravel.vn',
      salesStaffId: 'NV010',
      salesName: 'Sales Mot',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      guestRepName: 'Khach Chi Co PTC',
      totalReceivable: 4000000,
      actualReceived: 0,
      totalNet: 3200000,
      totalPayable: 3200000,
      actualPaid: 0,
      hasCompleteNet: true,
      netMissingCount: 0,
      orderProfit: 800000,
      commissionStatus: 'pending',
      needsInvoice: false,
      updatedAt: '2027-02-02T05:00:00Z'
    }
  ];

  const activeEntries = {};
  for (const ord of seedOrders) {
    plat.setDoc(`ops_orders/${ord.orderCode}`, ord);
    activeEntries[ord.orderCode] = schema.encodeOrderIndexEntry(ord);
  }
  plat.setDoc('ops_order_index/pilot_active_0', { entries: activeEntries });
  plat.setDoc('ops_order_index/pilot_manifest', { monthParts: {} });

  // Seed ops_vouchers_cash receipts
  plat.setDoc('ops_vouchers_cash/PT8001A', {
    voucherNo: 'PT8001A', dataEnv: 'pilot', voucherType: 'PT', status: 'active', orderCode: 'TIMESBK8001',
    fundAccountGroup: 'COMPANY_BANK', paymentMethod: 'bank_transfer', paymentChannel: 'qr_tingee',
    sourceTag: 'TINGEE_QR_AUTO_RECEIPT', isVerifiedDynamicQr: true, amount: 3000000
  });
  plat.setDoc('ops_vouchers_cash/PT8001B', {
    voucherNo: 'PT8001B', dataEnv: 'pilot', voucherType: 'PT', status: 'active', orderCode: 'TIMESBK8001',
    fundAccountGroup: 'PL_ACCOUNT', paymentMethod: 'bank_transfer', isVerifiedDynamicQr: false, amount: 2000000
  });
  plat.setDoc('ops_vouchers_cash/PT8002A', {
    voucherNo: 'PT8002A', dataEnv: 'pilot', voucherType: 'PT', status: 'active', orderCode: 'TIMESBK8002',
    fundAccountGroup: 'COMPANY_BANK', paymentMethod: 'bank_transfer', isVerifiedDynamicQr: false,
    note: 'TIMESBK8002 ck thuong ghi ma don trong memo', amount: 2000000
  });
  plat.setDoc('ops_vouchers_cash/QRINTENT8002', {
    voucherNo: 'QRINTENT8002', dataEnv: 'pilot', recordType: 'TINGEE_QR_INTENT', status: 'PENDING_PAYMENT',
    orderCode: 'TIMESBK8002', amount: 4000000
  });
  plat.setDoc('ops_vouchers_cash/PT8003A', {
    voucherNo: 'PT8003A', dataEnv: 'pilot', voucherType: 'PT', status: 'confirmed', orderCode: 'TIMESBK8003',
    fundAccountGroup: 'OTHER_SOURCE', paymentMethod: 'cash', amount: 3000000
  });
  plat.setDoc('ops_vouchers_cash/PT8004A', {
    voucherNo: 'PT8004A', dataEnv: 'pilot', voucherType: 'PT', status: 'verified', orderCode: 'TIMESBK8004',
    fundAccountGroup: 'NTS_ACCOUNT', paymentMethod: 'card', amount: 1500000
  });
  // Unconfirmed / pending / offset noise on ORD5
  plat.setDoc('ops_vouchers_cash/PTC8005A', {
    voucherNo: 'PTC8005A', dataEnv: 'pilot', voucherType: 'PTC', status: 'pending', orderCode: 'TIMESBK8005',
    fundAccountGroup: 'COMPANY_BANK', paymentMethod: 'other', amount: 1000000
  });
  plat.setDoc('ops_vouchers_cash/PT8005B', {
    voucherNo: 'PT8005B', dataEnv: 'pilot', voucherType: 'PT', status: 'pending', orderCode: 'TIMESBK8005',
    fundAccountGroup: 'OTHER_SOURCE', paymentMethod: 'cash', amount: 1000000
  });
  plat.setDoc('ops_vouchers_cash/PT8005C', {
    voucherNo: 'PT8005C', dataEnv: 'pilot', voucherType: 'PT', status: 'active', orderCode: 'TIMESBK8005',
    fundAccountGroup: 'SUPPLIER_FUND_OFFSET', paymentMethod: 'supplier_fund_offset', accountingImpact: 'NON_CASH_OFFSET', amount: 1000000
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, { uid: 'u_f', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true }),
    ceo: await mintJwt(edgeAuth, { uid: 'u_ceo', email: 'ceo@timestravel.vn', role: 'ceo' }),
    ktth: await mintJwt(edgeAuth, { uid: 'u_ktth', email: 'ktth@timestravel.vn', role: 'accountant_general' }),
    ktthue: await mintJwt(edgeAuth, { uid: 'u_tax', email: 'ktthue@timestravel.vn', role: 'accountant_tax' }),
    kttt: await mintJwt(edgeAuth, { uid: 'u_pay', email: 'kttt@timestravel.vn', role: 'accountant_payment' }),
    mgrdn: await mintJwt(edgeAuth, { uid: 'u_mgr', email: 'mgrdn@timestravel.vn', role: 'ops_manager' }),
    sales1: await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' })
  };

  const call = async (tok, payload) => {
    const res = await ordersMod.onRequestPost({
      request: new Request(ORDERS_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataEnv: 'pilot', ...payload })
      }),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // A. Verified QR vs Memo-only bank_transfer vs Cash vs Other
  const qrRes = await call(tokens.founder, { action: 'list', collectionMethod: 'qr_code' });
  assert.deepEqual(qrRes.body.orders.map((o) => o.orderCode), ['TIMESBK8001'], 'ONLY verified QR PT matches qr_code (NOT memo-only ORD2 or PTC ORD5)');

  const btRes = await call(tokens.founder, { action: 'list', collectionMethod: 'bank_transfer' });
  assert.deepEqual(btRes.body.orders.map((o) => o.orderCode).sort(), ['TIMESBK8001', 'TIMESBK8002']);

  const cashRes = await call(tokens.founder, { action: 'list', collectionMethod: 'cash' });
  assert.deepEqual(cashRes.body.orders.map((o) => o.orderCode), ['TIMESBK8003'], 'ONLY confirmed cash PT matches cash (NOT pending cash on ORD5)');

  const otherRes = await call(tokens.founder, { action: 'list', collectionMethod: 'other' });
  assert.deepEqual(otherRes.body.orders.map((o) => o.orderCode), ['TIMESBK8004'], 'ONLY confirmed card/other PT matches other (NOT PTC/offset on ORD5)');

  // B. Multi-receipt combined paymentSources + collectionMethod (no cross-receipt false match, no row duplication, no amount mutation)
  const crossFail = await call(tokens.founder, { action: 'list', paymentSources: ['company'], collectionMethod: 'bank_transfer' });
  assert.deepEqual(crossFail.body.orders.map((o) => o.orderCode), ['TIMESBK8002'], 'ORD1 has company+qr and pl+bank_transfer, must NOT match company+bank_transfer');

  const multiOrSources = await call(tokens.founder, { action: 'list', paymentSources: ['company', 'pl'] });
  const ord1Rows = multiOrSources.body.orders.filter((o) => o.orderCode === 'TIMESBK8001');
  assert.equal(ord1Rows.length, 1, 'Multi-receipt order MUST appear strictly ONCE');
  assert.equal(ord1Rows[0].actualReceived, 5000000, 'actualReceived must never be double-counted');
  assert.equal(ord1Rows[0].dynamicQrReceivedTotal, 3000000);
  assert.equal(ord1Rows[0].qrPointAwarded, true);

  // C. Pending price (Cho gia ban) & Missing NET (Cho NET) preserved & NEVER classified as paid
  const paidCusRes = await call(tokens.founder, { action: 'list', customerPayStatus: 'paid' });
  assert.deepEqual(paidCusRes.body.orders.map((o) => o.orderCode).sort(), ['TIMESBK8001', 'TIMESBK8003']);
  assert.equal(paidCusRes.body.orders.some((o) => o.orderCode === 'TIMESBK8004'), false, 'Cho gia ban MUST NOT match customerPayStatus=paid');

  const paidSupRes = await call(tokens.founder, { action: 'list', supplierPayStatus: 'paid' });
  assert.deepEqual(paidSupRes.body.orders.map((o) => o.orderCode), ['TIMESBK8001']);
  assert.equal(paidSupRes.body.orders.some((o) => o.orderCode === 'TIMESBK8004'), false, 'Cho NET MUST NOT match supplierPayStatus=paid');

  const partialCusRes = await call(tokens.founder, { action: 'list', customerPayStatus: 'partial' });
  const ord4Row = partialCusRes.body.orders.find((o) => o.orderCode === 'TIMESBK8004');
  assert.ok(ord4Row, 'Cho gia ban with 1.5M deposit matches partial');
  assert.equal(ord4Row.totalReceivable, null, 'Cho gia ban totalReceivable MUST stay null (NOT coerced to 0)');
  assert.equal(ord4Row.totalNet, null, 'Cho NET totalNet MUST stay null (NOT coerced to 0)');

  // D. Consistent AND filtering across list & export_orders (month + orderDateFrom/To GMT+7, multi-hotel CI/CO dedup, vatFilter, commissionStatus, staffId)
  const complexFilter = {
    month: '2027-01',
    orderDateFrom: '2027-01-01',
    orderDateTo: '2027-01-31',
    checkInFrom: '2027-02-01',
    checkInTo: '2027-02-05',
    checkOutFrom: '2027-02-01',
    checkOutTo: '2027-02-06',
    status: 'confirmed',
    staffId: 'NV010',
    commissionStatus: 'approved',
    customerPayStatus: 'paid',
    supplierPayStatus: 'paid',
    vatFilter: 'required',
    paymentSources: ['company', 'nts'],
    collectionMethod: 'qr_code'
  };
  const listComplex = await call(tokens.founder, { action: 'list', ...complexFilter });
  const exportComplex = await call(tokens.founder, { action: 'export_orders', ...complexFilter });
  assert.deepEqual(listComplex.body.orders.map((o) => o.orderCode), ['TIMESBK8001']);
  assert.deepEqual(exportComplex.body.orders.map((o) => o.orderCode), ['TIMESBK8001']);
  assert.equal(exportComplex.body.exported, true);

  // Month + orderDateFrom/To non-contradictory intersection (month=2027-01 AND orderDateFrom=2027-02-01 -> 0 orders)
  const disjointDates = await call(tokens.founder, { action: 'list', month: '2027-01', orderDateFrom: '2027-02-01', orderDateTo: '2027-02-28' });
  assert.deepEqual(disjointDates.body.orders, []);

  // VAT filter: withdrawn counts as not_required
  const vatNoRes = await call(tokens.founder, { action: 'list', vatFilter: 'not_required' });
  assert.deepEqual(vatNoRes.body.orders.map((o) => o.orderCode).sort(), ['TIMESBK8002', 'TIMESBK8004', 'TIMESBK8005']);

  // E. Strict Server RBAC — Sales (NV010) cannot bypass staffId or probe supplierPayStatus
  const salesBypass = await call(tokens.sales1, {
    action: 'list',
    staffId: 'NV011',
    supplierPayStatus: 'paid'
  });
  assert.equal(salesBypass.status, 200);
  // Must NOT return any NV011 order, and MUST NOT filter out sales1's unpaid-supplier orders (supplierPayStatus ignored!)
  assert.deepEqual(salesBypass.body.orders.map((o) => o.orderCode).sort(), ['TIMESBK8001', 'TIMESBK8002', 'TIMESBK8005']);
  assert.ok(salesBypass.body.rbacStrippedFilters.includes('staffId'));
  assert.ok(salesBypass.body.rbacStrippedFilters.includes('supplierPayStatus'));
  for (const row of salesBypass.body.orders) {
    assert.equal('actualPaid' in row, false, 'Sales must NEVER receive actualPaid');
    assert.equal('supplierPayStatus' in row, false, 'Sales must NEVER receive supplierPayStatus');
  }

  // F. Strict Server RBAC — Accountant Tax (NV006) blocked from filtering & seeing supplierPayStatus (NET) and commissionStatus
  const taxBypass = await call(tokens.ktthue, {
    action: 'list',
    supplierPayStatus: 'paid',
    commissionStatus: 'approved',
    vatFilter: 'required'
  });
  assert.equal(taxBypass.status, 200);
  // Both ORD1 (approved, paid supplier) AND ORD3 (rejected, partial supplier) have VAT required -> BOTH returned because restricted filters were stripped!
  assert.deepEqual(taxBypass.body.orders.map((o) => o.orderCode).sort(), ['TIMESBK8001', 'TIMESBK8003']);
  assert.ok(taxBypass.body.rbacStrippedFilters.includes('supplierPayStatus'));
  assert.ok(taxBypass.body.rbacStrippedFilters.includes('commissionStatus'));
  for (const row of taxBypass.body.orders) {
    assert.equal('commissionStatus' in row, false, 'KT thue must NEVER receive commissionStatus');
    assert.equal('supplierPayStatus' in row, false, 'KT thue must NEVER receive supplierPayStatus');
    assert.equal('totalNet' in row, false, 'KT thue must NEVER receive totalNet');
    assert.equal('totalPayable' in row, false, 'KT thue must NEVER receive totalPayable');
    assert.equal('actualPaid' in row, false, 'KT thue must NEVER receive actualPaid');
    assert.equal('orderProfit' in row, false, 'KT thue must NEVER receive orderProfit');
  }

  // G. Strict Server RBAC — Accountant Payment (NV007) CAN filter supplierPayStatus, CANNOT filter/see commissionStatus
  const payRes = await call(tokens.kttt, {
    action: 'list',
    supplierPayStatus: 'partial',
    commissionStatus: 'approved'
  });
  assert.equal(payRes.status, 200);
  assert.deepEqual(payRes.body.orders.map((o) => o.orderCode).sort(), ['TIMESBK8003', 'TIMESBK8004']);
  assert.ok(payRes.body.rbacStrippedFilters.includes('commissionStatus'));
  for (const row of payRes.body.orders) {
    assert.equal('commissionStatus' in row, false, 'KTTT must NEVER receive commissionStatus');
  }

  // H. Accountant General (NV005) & CEO (NV002) & Branch Manager (VPĐN)
  const ktthRes = await call(tokens.ktth, { action: 'list', supplierPayStatus: 'paid', commissionStatus: 'approved' });
  assert.deepEqual(ktthRes.body.orders.map((o) => o.orderCode), ['TIMESBK8001']);

  const ceoRes = await call(tokens.ceo, { action: 'list', staffId: 'NV011', vatFilter: 'required' });
  assert.deepEqual(ceoRes.body.orders.map((o) => o.orderCode), ['TIMESBK8003']);

  const mgrDnBypass = await call(tokens.mgrdn, { action: 'list', branch: 'VPHN', staffId: 'NV011' });
  assert.deepEqual(mgrDnBypass.body.orders, [], 'VPĐN branch manager must see 0 VPHN orders');
  assert.ok(mgrDnBypass.body.rbacStrippedFilters.includes('branch'));

  // I. Backward-compat HTTP call with legacy paymentChannel + fundSource
  const legacyQr = await call(tokens.founder, { action: 'list', paymentChannel: 'qr_tingee', fundSource: 'COMPANY_BANK' });
  assert.deepEqual(legacyQr.body.orders.map((o) => o.orderCode), ['TIMESBK8001']);

  // J. Sheet 75-column RBAC normalization matrix
  const f75Sales = ordersMod.normalizeOrderFilterV2(
    { staffId: 'NV011', supplierPayStatus: 'paid', commissionStatus: 'approved' },
    { rbacSource: 'phan_quyen_75col_a_bw', dataScope: 'own', email: 'sales1@timestravel.vn', staffId: 'NV010', canSeeActualPaid: false, canViewProfitAndCommission: true }
  );
  assert.equal(f75Sales.staffId, '');
  assert.equal(f75Sales.supplierPayStatus, '');
  assert.equal(f75Sales.commissionStatus, 'approved');
  assert.equal(f75Sales.enforcedScope.mode, 'own');

  const f75Tax = ordersMod.normalizeOrderFilterV2(
    { supplierPayStatus: 'paid', commissionStatus: 'approved', vatFilter: 'required' },
    { rbacSource: 'phan_quyen_75col_a_bw', dataScope: 'all', isTaxAccountant: true, canSeeActualPaid: false, canViewProfitAndCommission: false, canViewNetCost: false }
  );
  assert.equal(f75Tax.supplierPayStatus, '');
  assert.equal(f75Tax.commissionStatus, '');
  assert.equal(f75Tax.vatFilter, 'required');

  const f75Pay = ordersMod.normalizeOrderFilterV2(
    { supplierPayStatus: 'partial', commissionStatus: 'approved' },
    { rbacSource: 'phan_quyen_75col_a_bw', dataScope: 'all', isPaymentAccountant: true, canSeeActualPaid: true, canViewProfitAndCommission: false }
  );
  assert.equal(f75Pay.supplierPayStatus, 'partial');
  assert.equal(f75Pay.commissionStatus, '');

  const f75Mgr = ordersMod.normalizeOrderFilterV2(
    { staffId: 'NV010', branch: 'VPHN', supplierPayStatus: 'paid' },
    { rbacSource: 'phan_quyen_75col_a_bw', dataScope: 'branch', branchCode: 'VPĐN', canSeeActualPaid: true, canViewProfitAndCommission: true }
  );
  assert.equal(f75Mgr.staffId, 'NV010');
  assert.equal(f75Mgr.branch, '');
  assert.equal(f75Mgr.supplierPayStatus, 'paid');
  assert.equal(f75Mgr.enforcedScope.mode, 'branch');
  assert.equal(f75Mgr.enforcedScope.branchCode, 'VPĐN');
});

test('v6.11.18 [T30-M08 5/5] Static hygiene: Zero Unicode Emoji & Zero external CDN in owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-orders.js',
    'tests/v61118_t30_m08_orders_filter_api.test.cjs'
  ]) {
    const src = fs.readFileSync(resolveRepo(rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
