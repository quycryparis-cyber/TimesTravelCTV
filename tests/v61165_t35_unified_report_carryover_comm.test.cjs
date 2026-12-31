'use strict';

/**
 * Times Travel CTV v6.11.65 (Wave 1 — w1-v65-reports-comm)
 * Comprehensive Verification Suite:
 *   TC01: Item #10b — Top Sales "Nguyễn Thị Ngọc" (never truncated to "Nguyễn Thị Ngọ")
 *   TC02: Item #6   — Unified Summary Report 7 groups Lan Anh (I..VII x 5 cols) + Carryover T1->T2->T3
 *                     (10M/8M/6M/3M -> 4M/5M -> prior profit 2M exactly once), Missing NET, OFFICE_INCOME,
 *                     Cancelled order exclusion, Empty Period '—' (null), GET /api/ops-reports?action=unified_summary_report
 *   TC03: Item #6   — Commission 6 States (400k -> 20k held / 380k payable + 300k QR Tingee 0% retention),
 *                     post-lock cancel/refund adjustment (orderCode/originPeriodKey/payoutPeriodKey/approvedBy),
 *                     commission2027LiveEnabled=false, Founder vs Sales RBAC & OpsCommissionView 6-state DOM
 *   TC04: Item #6 & #12 — OpsFinanceHubView Happy DOM: 1-row unified top nav (no 2-col subBar),
 *                     AGM (accountant_payment) lands straight on Thanh toán -> Chờ chuyển (E01),
 *                     1 unified Báo cáo tổng hợp (B01..B08: Thực tế/Dự kiến/So sánh/Năm rỗng '—',
 *                     Quỹ dự phòng toggle, Dòng tiền modal, Kiểm tra số liệu modal, Drilldown modal, XLSX compare)
 *   TC05: Strict Hygiene — ZERO Unicode Emoji & ZERO External CDN across all 5 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'functions/api/ops-reports.js',
  'functions/api/ops-commissions.js',
  'src/views/ops/OpsFinanceHubView.js',
  'src/views/ops/OpsCommissionView.js',
  'tests/v61165_t35_unified_report_carryover_comm.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const SHARED_RSA = (() => {
  const kid = 'kid-v61165-w1-rep-comm';
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      iss: 'https://securetoken.google.com/timestravelctv',
      aud: 'timestravelctv',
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

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

function makeMockPlatform(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2026-12-31T08:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v61165', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((dn) => {
        const rel = relPath(dn);
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: dn };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.delete) {
          docs.delete(relPath(w.delete));
        } else if (w.update?.name) {
          const rel = relPath(w.update.name);
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} });
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            docs.set(rel, { ...docs.get(rel), ...parsed });
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2026-12-31T08:00:00Z' })) }),
        { status: 200 }
      );
    }
    if (url.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const col = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const list = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
          list.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(list.length ? list : [{}]), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const cleanUrl = url.split('?')[0];
      const after = decodeURIComponent(cleanUrl.slice(cleanUrl.indexOf('/documents/') + '/documents/'.length));
      if (method === 'GET' && !after.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${after}/`) && !k.slice(after.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH') {
        const payload = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ fields: payload.fields || {} });
        docs.set(after, { ...(docs.get(after) || {}), ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNHANDLED ${method} ${url}` }), { status: 500 });
  };

  return {
    fetcher,
    docs,
    setDoc(rel, data) { docs.set(rel, JSON.parse(JSON.stringify(data))); },
    getDoc(rel) { return docs.has(rel) ? JSON.parse(JSON.stringify(docs.get(rel))) : null; }
  };
}

function extractZipStoreEntries(uint8Bytes) {
  const view = new DataView(uint8Bytes.buffer, uint8Bytes.byteOffset, uint8Bytes.byteLength);
  const dec = new TextDecoder('utf-8');
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= uint8Bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034B50) break;
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = dec.decode(uint8Bytes.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    entries.set(name, dec.decode(uint8Bytes.subarray(dataStart, dataStart + compSize)));
    offset = dataStart + compSize;
  }
  return entries;
}

// ============================================================================
// TC01: Item #10b — Top Sales "Nguyễn Thị Ngọc" (never truncated to "Nguyễn Thị Ngọ")
// ============================================================================
test('v6.11.65 [TC01] Item #10b: Top Sales prioritizes STAFF_PROFILES/portal_admins & upgrades longer salesName so "Nguyễn Thị Ngọc" never loses trailing "c"', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  // 1. Pure helper unit tests
  assert.equal(
    reportsMod.pickBestStaffDisplayName({
      profile: { staffName: 'Nguyễn Thị Ngọc' },
      orderSalesName: 'Nguyễn Thị Ngọ',
      email: 'ngoc@timestravel.vn',
      staffId: 'NV019'
    }),
    'Nguyễn Thị Ngọc',
    'Hydrated profile staffName must take priority over truncated order.salesName'
  );
  assert.equal(
    reportsMod.pickBestStaffDisplayName({
      profile: null,
      orderSalesName: 'Nguyễn Thị Ngọc',
      prevName: 'Nguyễn Thị Ngọ',
      email: 'ngoc@timestravel.vn'
    }),
    'Nguyễn Thị Ngọc',
    'When profile is absent, subsequent longer order.salesName must upgrade previously pinned truncated name'
  );
  assert.equal(
    reportsMod.pickBestStaffDisplayName({
      profile: null,
      orderSalesName: 'Nguyễn Thị Ngọ',
      prevName: 'Nguyễn Thị Ngọc',
      email: 'ngoc@timestravel.vn'
    }),
    'Nguyễn Thị Ngọc',
    'Shorter truncated name must NEVER overwrite longer full name'
  );

  // 2. End-to-end role_dashboard_v696 Top Sales with truncated order salesName + hydrated profile
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/ngoc@timestravel.vn', {
    email: 'ngoc@timestravel.vn', name: 'Nguyễn Thị Ngọc', staffRole: 'sales', staffId: 'NV019', branchCode: 'VPHN', active: true
  });
  plat.setDoc('ops_staff_profiles/NV019', {
    staffId: 'NV019', fullName: 'Nguyễn Thị Ngọc', staffName: 'Nguyễn Thị Ngọc', email: 'ngoc@timestravel.vn', branchCode: 'VPHN', active: true
  });
  // Seed order with truncated 14-char salesName "Nguyễn Thị Ngọ"
  plat.setDoc('ops_orders/TIMESBK-NGOC-01', {
    orderCode: 'TIMESBK-NGOC-01',
    dataEnv: 'live',
    status: 'confirmed',
    bookedDate: '2026-12-10',
    checkIn: '2026-12-15',
    salesStaffId: 'NV019',
    salesEmail: 'ngoc@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọ',
    branchCode: 'VPHN',
    totalReceivable: 25000000,
    actualReceived: 25000000,
    totalNet: 20000000,
    totalPayable: 20000000,
    orderProfit: 5000000,
    netMissingCount: 0
  });

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const res = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokFounder}`, Origin: 'https://ctv.timestravel.vn' },
      body: JSON.stringify({ action: 'role_dashboard_v696', dataEnv: 'live', periodType: 'month', month: '2026-12' })
    }),
    env: makeEnv(),
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  const ngocRow = (body.topSales || []).find((r) => r.staffId === 'NV019' || r.email === 'ngoc@timestravel.vn');
  assert.ok(ngocRow, 'NV019 must appear in topSales');
  assert.equal(ngocRow.name, 'Nguyễn Thị Ngọc', 'topSales.name must be full "Nguyễn Thị Ngọc"');
  assert.equal(ngocRow.salesName, 'Nguyễn Thị Ngọc', 'topSales.salesName must be full "Nguyễn Thị Ngọc"');
});

// ============================================================================
// TC02: Item #6 — Unified Summary Report 7 Groups Lan Anh + Carryover T1->T2->T3
// ============================================================================
test('v6.11.65 [TC02] Item #6: computeUnifiedSummaryReport & GET /api/ops-reports?action=unified_summary_report — Carryover 10M/8M/6M/3M -> 4M/5M -> 2M once, Missing NET, OFFICE_INCOME & Empty Period —', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  // Chị Linh's exact Carryover example:
  // Order booked in T1 (2026-01): sale 10M, NET 8M, T1 received 6M & paid 3M -> T2 received 4M & paid 5M
  const carryoverOrders = [
    {
      orderCode: 'TIMESBK-CO-01',
      dataEnv: 'live',
      status: 'confirmed',
      bookingDate: '2026-01-10',
      branchCode: 'VPĐN',
      totalReceivable: 10000000,
      totalNet: 8000000,
      totalPayable: 8000000
    }
  ];
  const carryoverVouchers = [
    { voucherId: 'PT-T1-1', dataEnv: 'live', voucherType: 'PT', direction: 'IN', orderCode: 'TIMESBK-CO-01', branchCode: 'VPĐN', amount: 6000000, statementDate: '2026-01-12', accountGroup: 'COMPANY_BANK' },
    { voucherId: 'PC-T1-1', dataEnv: 'live', voucherType: 'PC', direction: 'OUT', orderCode: 'TIMESBK-CO-01', branchCode: 'VPĐN', amount: 3000000, statementDate: '2026-01-15', accountGroup: 'COMPANY_BANK', category30: 'THANH_TOAN_NCC' },
    { voucherId: 'PT-T2-1', dataEnv: 'live', voucherType: 'PT', direction: 'IN', orderCode: 'TIMESBK-CO-01', branchCode: 'VPĐN', amount: 4000000, statementDate: '2026-02-05', accountGroup: 'PL_ACCOUNT' },
    { voucherId: 'PC-T2-1', dataEnv: 'live', voucherType: 'PC', direction: 'OUT', orderCode: 'TIMESBK-CO-01', branchCode: 'VPĐN', amount: 5000000, statementDate: '2026-02-08', accountGroup: 'COMPANY_BANK', category30: 'THANH_TOAN_NCC' }
  ];

  const byId = (rep, id) => rep.groups.find((g) => g.id === id);
  const subByKey = (g, k) => g.subRows.find((s) => s.key === k);

  // --- Period T1 (2026-01) ---
  const repT1 = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-01',
    office: 'ALL',
    mode: 'compare',
    orders: carryoverOrders,
    vouchers: carryoverVouchers
  });
  assert.equal(repT1.hasData, true);
  assert.equal(repT1.groups.length, 7);
  assert.equal(byId(repT1, 'GROUP_I_REVENUE').actual.VPDN, 6000000, 'T1 actual receipt = 6M');
  assert.equal(byId(repT1, 'GROUP_I_REVENUE').projected.VPDN, 10000000, 'T1 projected receipt = 10M');
  assert.equal(subByKey(byId(repT1, 'GROUP_II_COSTS'), 'paid').actual.VPDN, 3000000, 'T1 paid = 3M');
  assert.equal(subByKey(byId(repT1, 'GROUP_II_COSTS'), 'remaining_payable').actual.VPDN, 5000000, 'T1 remaining payable = 5M');
  assert.equal(byId(repT1, 'GROUP_III_BOOKING_PROFIT').projected.VPDN, 2000000, 'T1 projected booking profit = 2M');
  assert.equal(byId(repT1, 'GROUP_III_BOOKING_PROFIT').actual.VPDN, 0, 'T1 actual eligible profit MUST be 0 (only 6M/10M collected)');
  assert.equal(subByKey(byId(repT1, 'GROUP_III_BOOKING_PROFIT'), 'prior_period_booking_profit').actual.VPDN, 0);
  assert.equal(byId(repT1, 'GROUP_IV_REMAINING_RECEIVABLE').actual.VPDN, 4000000, 'T1 remaining receivable = 4M');
  assert.equal(byId(repT1, 'GROUP_V_TOTAL_ORDERS').actual.VPDN, 1, 'T1 order count = 1');

  // --- Period T2 (2026-02) ---
  const repT2 = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-02',
    office: 'ALL',
    mode: 'compare',
    orders: carryoverOrders,
    vouchers: carryoverVouchers
  });
  assert.equal(repT2.hasData, true);
  assert.equal(byId(repT2, 'GROUP_I_REVENUE').actual.VPDN, 4000000, 'T2 records ONLY incremental 4M received (NEVER 10M)');
  assert.equal(byId(repT2, 'GROUP_I_REVENUE').projected.VPDN, 4000000, 'T2 projected carryover inflow = 4M');
  assert.equal(subByKey(byId(repT2, 'GROUP_II_COSTS'), 'paid').actual.VPDN, 5000000, 'T2 records ONLY incremental 5M paid (NEVER 8M)');
  assert.equal(subByKey(byId(repT2, 'GROUP_II_COSTS'), 'remaining_payable').actual.VPDN, 0);
  assert.equal(subByKey(byId(repT2, 'GROUP_III_BOOKING_PROFIT'), 'prior_period_booking_profit').actual.VPDN, 2000000, 'T2 prior-period booking profit = 2M exactly once');
  assert.equal(byId(repT2, 'GROUP_III_BOOKING_PROFIT').actual.VPDN, 2000000);
  assert.equal(byId(repT2, 'GROUP_IV_REMAINING_RECEIVABLE').actual.VPDN, 0);
  assert.equal(byId(repT2, 'GROUP_V_TOTAL_ORDERS').actual.VPDN, 0, 'T1 carryover order MUST NOT increment T2 order count');
  assert.equal(byId(repT2, 'GROUP_VII_COMPANY_NET_PL').actual.VPDN, null, 'Office col VII is null (—), company total is in TOTAL');
  assert.equal(byId(repT2, 'GROUP_VII_COMPANY_NET_PL').actual.TOTAL, 2000000);

  // --- Period T3 (2026-03): Completed order MUST NOT be counted a second time -> empty period (hasData=false, null -> —) ---
  const repT3 = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-03',
    office: 'ALL',
    mode: 'actual',
    orders: carryoverOrders,
    vouchers: carryoverVouchers
  });
  assert.equal(repT3.hasData, false, 'T3 has no open carryover and no new orders -> hasData=false');
  assert.equal(byId(repT3, 'GROUP_I_REVENUE').actual.TOTAL, null);
  assert.equal(byId(repT3, 'GROUP_III_BOOKING_PROFIT').actual.TOTAL, null);
  assert.equal(byId(repT3, 'GROUP_VII_COMPANY_NET_PL').actual.TOTAL, null);
  assert.ok(repT3.emptyPeriodNote.includes('Dấu — là chưa có dữ liệu, không phải 0.'));

  // --- Missing NET + Cancelled Order + Thu văn phòng (OFFICE_INCOME) + Chi phí khác ---
  const repMixed = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-04',
    office: 'ALL',
    mode: 'compare',
    orders: [
      {
        orderCode: 'TIMESBK-NONET',
        status: 'confirmed',
        bookingDate: '2026-04-05',
        branchCode: 'VPPT',
        totalReceivable: 10000000,
        actualReceived: 10000000,
        totalNet: null,
        totalPayable: null,
        missingNet: true
      },
      {
        orderCode: 'TIMESBK-CANCEL',
        status: 'cancelled',
        bookingDate: '2026-04-06',
        branchCode: 'VPPT',
        totalReceivable: 5000000,
        totalNet: 3000000
      }
    ],
    vouchers: [
      {
        voucherId: 'PT-OFF-DN',
        voucherType: 'PT',
        direction: 'IN',
        reconcileCategory30: 'THU_VAN_PHONG_DA_NANG',
        businessCategory: 'OFFICE_INCOME',
        amount: 15000000,
        statementDate: '2026-04-10',
        accountGroup: 'COMPANY_BANK'
      },
      {
        voucherId: 'PC-OTHER-HQ',
        voucherType: 'PC',
        direction: 'OUT',
        reconcileCategory30: 'CHI_PHI_KHAC',
        branchCode: 'HQ',
        amount: 4000000,
        statementDate: '2026-04-12',
        accountGroup: 'NTS_ACCOUNT'
      }
    ]
  });
  assert.equal(byId(repMixed, 'GROUP_III_BOOKING_PROFIT').projected.VPPT, 0, 'Missing NET MUST NOT fabricate 10M projected profit');
  assert.equal(byId(repMixed, 'GROUP_III_BOOKING_PROFIT').actual.VPPT, 0, 'Missing NET MUST NOT fabricate actual profit');
  assert.equal(repMixed.dataChecks.missingNetCount, 1);
  assert.equal(byId(repMixed, 'GROUP_V_TOTAL_ORDERS').actual.TOTAL, 1, 'Cancelled order excluded & OFFICE_INCOME does not increment order count');
  assert.equal(subByKey(byId(repMixed, 'GROUP_I_REVENUE'), 'office_income').actual.VPDN, 15000000, 'Thu văn phòng isolated in VPDN');
  assert.equal(subByKey(byId(repMixed, 'GROUP_I_REVENUE'), 'booking_received').actual.VPDN, 0, '0% double-counting with booking receipt');
  assert.equal(byId(repMixed, 'GROUP_VI_OTHER_COSTS').actual.HQ, 4000000);
  // After cost = 0 booking profit + 15M office income = 15M; minus 4M other costs = +11M company P&L
  assert.equal(byId(repMixed, 'GROUP_VII_COMPANY_NET_PL').actual.TOTAL, 11000000);
  assert.equal(repMixed.cashflowByAccount.byAccount.COMPANY_BANK.inVnd, 15000000);
  assert.equal(repMixed.cashflowByAccount.byAccount.NTS_ACCOUNT.outVnd, 4000000);

  // --- Empty Year 2027 via HTTP GET /api/ops-reports?action=unified_summary_report ---
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('ops_orders/TIMESBK-CO-01', carryoverOrders[0]);
  for (const v of carryoverVouchers) plat.setDoc(`ops_vouchers_cash/${v.voucherId}`, v);

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const rGet2027 = await reportsMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports?action=unified_summary_report&periodType=year&periodKey=2027&office=ALL&mode=actual&dataEnv=live', {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokFounder}`, Origin: 'https://ctv.timestravel.vn' }
    }),
    env: makeEnv(),
    fetcher: plat.fetcher
  });
  assert.equal(rGet2027.status, 200);
  const j2027 = await rGet2027.json();
  assert.equal(j2027.ok, true);
  assert.equal(j2027.hasData, false, 'Empty year 2027 must return hasData=false');
  assert.equal(j2027.groups[0].actual.TOTAL, null, 'Empty year 2027 must return null (UI renders —, never 0)');
  assert.equal(j2027.openingBalance.confirmed, false);

  // GET for T2 (2026-02) returns carryover 4M/5M and 2M prior profit via HTTP GET!
  const rGetT2 = await reportsMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports?action=unified_summary_report&periodType=month&periodKey=2026-02&office=ALL&mode=compare&dataEnv=live', {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokFounder}`, Origin: 'https://ctv.timestravel.vn' }
    }),
    env: makeEnv(),
    fetcher: plat.fetcher
  });
  assert.equal(rGetT2.status, 200);
  const jT2 = await rGetT2.json();
  assert.equal(jT2.hasData, true);
  assert.equal(byId(jT2, 'GROUP_I_REVENUE').actual.VPDN, 4000000);
  assert.equal(subByKey(byId(jT2, 'GROUP_III_BOOKING_PROFIT'), 'prior_period_booking_profit').actual.VPDN, 2000000);
});

// ============================================================================
// TC03: Item #6 — Commission 6 States (400k->20k/380k + Tingee 0% retention + post-lock adj + UI)
// ============================================================================
test('v6.11.65 [TC03] Item #6: Commission 6 States backend (400k->20k/380k + Tingee exempt, post-lock cancel/refund adj, RBAC, Live lock) & OpsCommissionView DOM', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { commission2027LiveEnabled: false }
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/sales16@timestravel.vn', {
    email: 'sales16@timestravel.vn', name: 'Sales 16', staffRole: 'sales', staffId: 'NV016', branchCode: 'VPĐN', active: true
  });
  plat.setDoc('portal_admins/sales17@timestravel.vn', {
    email: 'sales17@timestravel.vn', name: 'Sales 17', staffRole: 'sales', staffId: 'NV017', branchCode: 'VPHN', active: true
  });
  plat.setDoc('ops_staff_profiles/NV016', { staffId: 'NV016', fullName: 'Sales 16', email: 'sales16@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales', active: true });
  plat.setDoc('ops_staff_profiles/NV017', { staffId: 'NV017', fullName: 'Sales 17', email: 'sales17@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales', active: true });

  // Policy: NV016 flat 20%, 5% retention; NV017 flat 20%, 0% retention
  plat.setDoc('ops_commission_policies_private/pilot__NV016__t27_20270101', {
    docType: 'policy', policyId: 'pilot__NV016__t27_20270101', dataEnv: 'pilot', staffId: 'NV016', staffName: 'Sales 16',
    effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', noPenaltyException: true, retentionEnabled: true, retentionPct: 5,
    profitTiers: [{ label: '20%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }]
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV017__t27_20270101', {
    docType: 'policy', policyId: 'pilot__NV017__t27_20270101', dataEnv: 'pilot', staffId: 'NV017', staffName: 'Sales 17',
    effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', noPenaltyException: true, retentionEnabled: false, retentionPct: 0,
    profitTiers: [{ label: '20%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }]
  });

  // Orders:
  // NV016 Order 1: 2,000,000 profit @ 20% = 400,000 gross -> hold 5% = 20,000, net payable = 380,000!
  // NV016 Order 2: 1,000,000 profit UNPAID -> 200,000 ineligible_unpaid_or_missing_net!
  // NV016 QR Tingee reward: 300,000đ -> 0% retention -> total payable = 680,000đ, held STILL 20,000đ!
  plat.setDoc('ops_orders/PILOT-2701-A', {
    orderCode: 'PILOT-2701-A', dataEnv: 'pilot', staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', salesName: 'Sales 16',
    branch: 'VPĐN', status: 'confirmed', bookedDate: '2027-01-05', eligibleDate: '2027-01-08', isFullyPaid: true,
    totalReceivable: 10000000, actualReceived: 10000000, totalPayable: 8000000, totalNet: 8000000, orderProfit: 2000000
  });
  plat.setDoc('ops_orders/PILOT-2701-B', {
    orderCode: 'PILOT-2701-B', dataEnv: 'pilot', staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', salesName: 'Sales 16',
    branch: 'VPĐN', status: 'confirmed', bookedDate: '2027-01-10', isFullyPaid: false,
    totalReceivable: 5000000, actualReceived: 2000000, totalPayable: 4000000, totalNet: 4000000, orderProfit: 1000000
  });
  plat.setDoc('ops_orders/PILOT-2701-C', {
    orderCode: 'PILOT-2701-C', dataEnv: 'pilot', staffId: 'NV017', salesEmail: 'sales17@timestravel.vn', salesName: 'Sales 17',
    branch: 'VPHN', status: 'confirmed', bookedDate: '2027-01-12', eligibleDate: '2027-01-12', isFullyPaid: true,
    totalReceivable: 10000000, actualReceived: 10000000, totalPayable: 5000000, totalNet: 5000000, orderProfit: 5000000
  });
  // QR Tingee reward 300k for NV016
  plat.setDoc('ops_sales_points_summary/pilot__NV016', {
    dataEnv: 'pilot', staffId: 'NV016', periodKey: '2027-01',
    salesQrTingeeSummary: { staffId: 'NV016', periodKey: '2027-01', qrPayoutVnd: 300000, qrPointsRedeemed: 300, qrPointsCarryOut: 0, subjectToRetention5Pct: false }
  });

  const env = makeEnv();
  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const tokSales16 = await mintJwt(edgeAuth, { uid: 'u16', email: 'sales16@timestravel.vn', role: 'sales' });

  const makeCommReq = (tok, body) => new Request('https://ctv.timestravel.vn/api/ops-commissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}`, Origin: 'https://ctv.timestravel.vn' },
    body: JSON.stringify(body)
  });

  // 1. Sales NV016 gets self-scoped 6 states (0 leak of NV017!)
  const rSales = await commMod.onRequestPost({
    request: makeCommReq(tokSales16, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSales.status, 200);
  const jSales = await rSales.json();
  assert.equal(jSales.scope, 'self');
  assert.equal(jSales.rows.length, 1);
  assert.equal(jSales.rows[0].staffId, 'NV016');
  assert.equal(jSales.commission2027LiveEnabled, false, 'Live commission must stay locked false');
  assert.ok(jSales.sixStatesSummary, 'Must return sixStatesSummary');
  assert.equal(jSales.sixStatesSummary.held_5pct_reserve.amountVnd, 20000, '5% of 400k = 20k (QR Tingee 300k 100% exempt!)');
  assert.equal(jSales.sixStatesSummary.held_5pct_reserve.retentionExemptQrVnd, 300000);
  assert.equal(jSales.sixStatesSummary.eligible_pending_close.amountVnd, 680000, '380k net commission + 300k QR Tingee = 680k');
  assert.equal(jSales.sixStatesSummary.ineligible_unpaid_or_missing_net.amountVnd, 200000);
  assert.equal(jSales.sixStatesSummary.closed_payable.amountVnd, 0);
  assert.equal(jSales.sixStatesSummary.paid_reconciled.amountVnd, 0);
  assert.equal(jSales.sixStatesSummary.projected.amountVnd, 900000);

  // 2. Founder gets company-scoped totals (NV016 + NV017)
  const rFounder = await commMod.onRequestPost({
    request: makeCommReq(tokFounder, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  const jFounder = await rFounder.json();
  assert.equal(jFounder.scope, 'company');
  assert.equal(jFounder.rows.length, 2);
  assert.equal(jFounder.sixStatesSummary.eligible_pending_close.amountVnd, 1680000, 'NV016 680k + NV017 1,000k = 1,680k');

  // 3. Lock pilot period -> post-lock cancellation/refund adjustment (separate record, locked period immutable!)
  const rLock = await commMod.onRequestPost({
    request: makeCommReq(tokFounder, { action: 'lock_period', dataEnv: 'pilot', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLock.status, 200);

  const rAfterLock = await commMod.onRequestPost({
    request: makeCommReq(tokSales16, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  const jAfterLock = await rAfterLock.json();
  assert.equal(jAfterLock.sixStatesSummary.eligible_pending_close.amountVnd, 0);
  assert.equal(jAfterLock.sixStatesSummary.closed_payable.amountVnd, 680000);

  // Create separate adjustment after cancel/refund (orderCode, originPeriodKey, payoutPeriodKey)
  const rAdj = await commMod.onRequestPost({
    request: makeCommReq(tokFounder, {
      action: 'create_adjustment',
      dataEnv: 'pilot',
      periodKey: '2027-01',
      payoutPeriodKey: '2027-02',
      staffId: 'NV016',
      orderCode: 'PILOT-2701-A',
      recomputedCommission: 0,
      reason: 'Khách hủy/hoàn đơn sau khi đã chốt kỳ 2027-01'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAdj.status, 200);
  const jAdj = await rAdj.json();
  assert.equal(jAdj.adjustment.orderCode, 'PILOT-2701-A');
  assert.equal(jAdj.adjustment.originPeriodKey, '2027-01');
  assert.equal(jAdj.adjustment.payoutPeriodKey, '2027-02');
  assert.equal(jAdj.adjustment.lockedPeriodUntouched, true);
  assert.equal(jAdj.adjustment.status, 'PENDING_APPROVAL');

  // Approve adjustment -> records approvedBy without mutating locked 2027-01 closure
  const rRev = await commMod.onRequestPost({
    request: makeCommReq(tokFounder, {
      action: 'review_adjustment',
      dataEnv: 'pilot',
      adjustmentDocId: jAdj.adjustment.adjustmentDocId,
      decision: 'approve',
      note: 'Duyệt điều chỉnh trừ sang kỳ 2027-02'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRev.status, 200);
  const jRev = await rRev.json();
  assert.equal(jRev.adjustment.status, 'APPROVED');
  assert.equal(jRev.adjustment.approvedBy, 'book.timestravel@gmail.com');
  assert.equal(jRev.adjustment.lockedPeriodUntouched, true);

  // 4. Happy DOM OpsCommissionView renders all 6 state cards
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 900 });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await renderOpsCommissionView(host, {
    doc,
    rootEl: host,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      _request: async () => ({ ok: true, salesKpiRows: [], pagination: { page: 1, pageSize: 'all', totalItems: 0, totalPages: 1 } }),
      getMonthlyCommissionBoard: async () => jFounder,
      getCommissionPolicies: async () => ({ ok: true, policies: [] })
    },
    onToast: () => {}
  }, { ym: '2027-01' });
  await settle(50);

  host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(40);
  const strip = host.querySelector('[data-commission-6states-strip="true"]');
  assert.ok(strip, 'OpsCommissionView must render 6-state commission strip');
  for (const stKey of [
    'projected',
    'ineligible_unpaid_or_missing_net',
    'eligible_pending_close',
    'closed_payable',
    'held_5pct_reserve',
    'paid_reconciled'
  ]) {
    assert.ok(strip.querySelector(`[data-comm-state-card="${stKey}"]`), `Missing 6-state card ${stKey}`);
  }
  assert.ok(strip.querySelector('[data-comm-state-card="held_5pct_reserve"]').textContent.includes('20.000đ'));
  assert.ok(strip.querySelector('[data-comm-state-card="held_5pct_reserve"]').textContent.includes('Miễn 5% QR'));
  assert.equal(strip.querySelector('[data-commission-live-lock-badge="false"]') !== null, true);

  cleanup();
  await win.happyDOM.close();
});

// ============================================================================
// TC04: Item #6 & #12 — OpsFinanceHubView Happy DOM (1-row Nav, AGM -> Chờ chuyển, B01..B08)
// ============================================================================
test('v6.11.65 [TC04] Item #6 & #12: OpsFinanceHubView 1-row top nav, AGM lands on Chờ chuyển (E01), 1 unified Báo cáo tổng hợp (B01..B08) + XLSX compare', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1366, height: 900 });
  const doc = win.document;

  // 1. AGM (accountant_payment) lands straight on Thanh toán -> Chờ chuyển (E01) with 1-row top bar!
  const hostAgm = doc.createElement('div');
  doc.body.appendChild(hostAgm);
  const cAgm = await hubMod.mountOpsFinanceHubView(hostAgm, {
    doc,
    actor: {
      email: 'agm.timestravel@gmail.com',
      staffId: 'NV007',
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      isPaymentAccountant: true,
      canCreateDisbursementProposal: true
    },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listPaymentHub: async () => ({
        ok: true,
        pendingTransfer: [{ voucherNo: 'PC-AGM-01', beneficiaryName: 'KS Shilla', amountVnd: 8000000, status: 'pending_transfer' }],
        transferredWaitingStatement: [],
        reconciledOnStatement: [],
        codBuckets: {},
        codSummary: {},
        advanceSummary: {},
        advances: []
      })
    }
  }, { section: 'payment' });
  await settle(60);

  assert.ok(hostAgm.querySelector('[data-finance-topbar="unified-1row"]'), 'Must render 1-row unified top nav');
  assert.equal(hostAgm.querySelector('.ops-fin-seg-tabs.is-2col'), null, 'Bulky 2-col subBar must be removed');
  assert.equal(hostAgm.querySelector('[data-active-zone="payment"]') !== null, true, 'AGM must land straight on zone Thanh toán');
  assert.ok(hostAgm.querySelector('[data-ops-payment-hub]'), 'AGM must mount OpsPaymentHubView');
  const activePayTab = hostAgm.querySelector('.ops-ph65-tab.is-active, .ops-payhub-wf-tab.is-active');
  assert.ok(activePayTab && activePayTab.textContent.includes('Chờ chuyển'), 'AGM must open straight to tab Chờ chuyển (E01)');
  cAgm();
  hostAgm.remove();

  // 2. General Accountant opens Zone Báo cáo -> 1 unified Báo cáo tổng hợp (B01..B08)
  const sampleReportT11 = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-11',
    office: 'ALL',
    mode: 'actual',
    orders: [
      { orderCode: 'TIMESBK-11-1', status: 'confirmed', bookingDate: '2026-11-05', branchCode: 'VPĐN', totalReceivable: 10000000, actualReceived: 6000000, totalNet: 8000000, actualPaid: 3000000 }
    ],
    vouchers: [
      { voucherId: 'PC-OTH-11', voucherType: 'PC', direction: 'OUT', reconcileCategory30: 'CHI_PHI_KHAC', branchCode: 'HQ', amount: 5000000, statementDate: '2026-11-10', accountGroup: 'COMPANY_BANK' }
    ]
  });
  const emptyReport2027 = reportsMod.computeUnifiedSummaryReport({
    periodType: 'year',
    periodKey: '2027',
    office: 'ALL',
    mode: 'actual',
    orders: [],
    vouchers: []
  });

  const requestedQueries = [];
  const hostRep = doc.createElement('div');
  doc.body.appendChild(hostRep);
  const cRep = await hubMod.mountOpsFinanceHubView(hostRep, {
    doc,
    actor: {
      email: 'dieuhanh.timestravel@gmail.com',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      accountingSubrole: 'accountant_general',
      isGeneralAccountant: true,
      isStrictAccountant: true
    },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async (q) => {
        requestedQueries.push(q);
        if (q.periodType === 'year' && q.periodKey === '2027') return { ...emptyReport2027, mode: q.mode };
        return { ...sampleReportT11, mode: q.mode };
      },
      getReserveFund2027: async () => ({
        ok: true,
        canEdit: true,
        items: [{ code: 'DP-DULICH', label: 'Du lịch nhân sự', budgetConfigured: false, actualNetSpend: 0, transactions: [] }]
      }),
      getReport2027SevenGroups: async () => ({ groups: [] })
    }
  }, { section: 'reports', periodType: 'month', periodKey: '2026-11' });
  await settle(60);

  // Unified 1-row bar with role label & NO 2-col subBar
  assert.ok(hostRep.querySelector('[data-finance-topbar="unified-1row"]'));
  assert.equal(hostRep.querySelector('[data-finance-role-label="true"]').textContent.trim(), 'Kế toán tổng hợp');
  assert.equal(hostRep.querySelector('[data-zone-subtabs="reports"]'), null, 'Reports zone has no bulky 2-col subBar');

  // B01 Desktop Thực tế: 4 KPI cards, 7 groups I..VII, [Báo cáo tổng hợp | Quỹ dự phòng] toggle
  assert.ok(hostRep.querySelector('[data-unified-summary-report="true"]'));
  assert.equal(hostRep.querySelectorAll('[data-unified-kpi]').length, 4);
  assert.equal(hostRep.querySelectorAll('[data-unified-group-row]').length, 7);
  assert.ok(hostRep.querySelector('[data-report-view-tab="unified"]'));
  assert.ok(hostRep.querySelector('[data-report-view-tab="reserve_funds"]'));

  // Open Dòng tiền modal -> 4 real accounts rendered
  hostRep.querySelector('[data-action="open-unified-cashflow"][data-surface="desktop"]').click();
  assert.ok(doc.querySelector('[data-unified-cashflow-modal="true"]'));
  assert.equal(doc.querySelectorAll('[data-cashflow-account]').length, 4);
  doc.querySelector('[data-unified-cashflow-modal="true"] .ops-modal-close').click();

  // Open Kiểm tra số liệu modal
  hostRep.querySelector('[data-action="open-unified-datachecks"][data-surface="desktop"]').click();
  assert.ok(doc.querySelector('[data-unified-datachecks-modal="true"]'));
  doc.querySelector('[data-unified-datachecks-modal="true"] .ops-modal-close').click();

  // Click group I. Thu › -> opens Drilldown modal
  hostRep.querySelector('[data-action="open-unified-drilldown"][data-group-id="GROUP_I_REVENUE"]').click();
  assert.ok(doc.querySelector('[data-unified-drilldown-modal="GROUP_I_REVENUE"]'));
  doc.querySelector('[data-unified-drilldown-modal="GROUP_I_REVENUE"] .ops-modal-close').click();

  // Switch to So sánh (B07/B08) -> side-by-side Dự kiến | Thực tế columns for every unit!
  hostRep.querySelector('[data-unified-mode-btn="compare"]').click();
  await settle(50);
  assert.equal(hostRep.querySelectorAll('[data-compare-subcol]').length, 10, '5 units x 2 subcols (Dự kiến | Thực tế) = 10 subcols');

  // Switch to Năm 2027 (B03/B04 empty period) -> renders '—' + empty note, ZERO fake '0đ'!
  hostRep.querySelector('[data-unified-period-type="year"]').click();
  await settle(50);
  const emptyNote = hostRep.querySelector('[data-unified-empty-note="true"]');
  assert.ok(emptyNote && emptyNote.textContent.includes('Dấu — là chưa có dữ liệu, không phải 0.'));
  assert.equal(hostRep.querySelector('[data-unified-kpi="proj_recv"] .ops-ur-kpi-val').textContent.trim(), '\u2014');

  // Switch to Quỹ dự phòng toggle -> mounts Quỹ dự phòng panel seamlessly
  hostRep.querySelector('[data-report-view-tab="reserve_funds"]').click();
  await settle(60);
  assert.ok(hostRep.querySelector('[data-reserve-funds-panel="true"]'), 'Quỹ dự phòng toggle must mount Reserve Funds panel');

  // Excel export in Compare mode -> side-by-side Dự kiến | Thực tế + accounting integer format
  const xlsxOut = hubMod.exportUnifiedSummaryReportXlsx({
    report: sampleReportT11,
    mode: 'compare',
    office: 'ALL',
    download: false
  });
  assert.equal(xlsxOut.ok, true);
  const entries = extractZipStoreEntries(xlsxOut.bytes);
  assert.ok(entries.get('xl/styles.xml').includes('[$-409]#,##0;-[$-409]#,##0;0'));
  const sheetXml = entries.get('xl/worksheets/sheet1.xml');
  assert.ok(sheetXml.includes('VP Đà Nẵng'), 'Compare Excel must include VP Đà Nẵng unit header');
  assert.ok(sheetXml.includes('Dự kiến') && sheetXml.includes('Thực tế'), 'Compare Excel must include side-by-side Dự kiến & Thực tế subheaders');
  assert.ok(sheetXml.includes('<v>6000000</v>'));
  assert.ok(sheetXml.includes('<v>10000000</v>'));

  cRep();
  hostRep.remove();
  await win.happyDOM.close();
});

// ============================================================================
// TC05: Strict Hygiene — Zero Unicode Emoji & Zero External CDN across all 5 owned files
// ============================================================================
test('v6.11.65 [TC05] Hygiene: ZERO Unicode Emoji & ZERO External CDN across all 5 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN found in ${rel}`);
  }
});
