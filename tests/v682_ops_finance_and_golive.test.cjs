'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test('v6.8.2 XLSX [1/7]: OpsXlsxBuilder emits valid PKZIP STORE .xlsx, strips sensitive RBAC columns, neutralizes OWASP formulas & control chars', async () => {
  const xlsx = await importEsm('src/utils/OpsXlsxBuilder.js');
  const cols = [
    { key: 'orderCode', header: 'Mã đơn', width: 16 },
    { key: 'guest', header: 'Khách hàng', width: 24 },
    { key: 'totalReceivable', header: 'Tổng thu', type: 'number', requiresFinance: true },
    { key: 'totalNet', header: 'Tổng NET', type: 'number', requiresNet: true },
    { key: 'commission', header: 'Hoa hồng', type: 'number', requiresCommission: true }
  ];
  const rows = [
    {
      orderCode: 'TIMESBK1211',
      guest: '=HYPERLINK("https://evil.example","Click")' + '\x0B\x1F',
      totalReceivable: 15000000,
      totalNet: 13000000,
      commission: 400000
    }
  ];

  // Sales without financial/net/commission flags must NOT see sensitive columns
  const salesCols = xlsx.filterColumnsByRole(cols, { canViewFinancialColumns: false, canViewNet: false, canViewCommission: false });
  assert.deepEqual(salesCols.map((c) => c.key), ['orderCode', 'guest']);

  const bytes = xlsx.buildOpsWorkbookXlsx({
    sheets: [{ name: 'DonHang/2026', columns: cols, rows }],
    canViewFinancialColumns: false,
    canViewNet: false,
    canViewCommission: false
  });
  assert.ok(bytes instanceof Uint8Array && bytes.length > 200);
  // PK\x03\x04 ZIP signature
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4B);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  // Parse PKZIP STORE entries to inspect exact XML payloads (binary ZIP headers legitimately contain 0x0B length bytes)
  const zipEntries = new Map();
  let off = 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (off + 30 <= bytes.length && dv.getUint32(off, true) === 0x04034B50) {
    const compMethod = dv.getUint16(off + 8, true);
    assert.equal(compMethod, 0, 'XLSX ZIP entry must use STORE (method 0)');
    const dataLen = dv.getUint32(off + 18, true);
    const nameLen = dv.getUint16(off + 26, true);
    const extraLen = dv.getUint16(off + 28, true);
    const entryName = Buffer.from(bytes.subarray(off + 30, off + 30 + nameLen)).toString('utf8');
    const dataStart = off + 30 + nameLen + extraLen;
    zipEntries.set(entryName, Buffer.from(bytes.subarray(dataStart, dataStart + dataLen)).toString('utf8'));
    off = dataStart + dataLen;
  }

  const sheet1Xml = zipEntries.get('xl/worksheets/sheet1.xml') || '';
  assert.ok(sheet1Xml.length > 50, 'xl/worksheets/sheet1.xml must exist inside XLSX archive');
  assert.ok(sheet1Xml.includes('&apos;=HYPERLINK') || sheet1Xml.includes("'=HYPERLINK"), 'Formula injection must be neutralized with leading apostrophe');
  assert.ok(!sheet1Xml.includes('\x0B') && !sheet1Xml.includes('\x1F'), 'XML control characters must be stripped from worksheet XML');
  assert.ok(!sheet1Xml.includes('Tổng NET') && !sheet1Xml.includes('Hoa hồng'), 'Unauthorized NET/commission headers must be absent for Sales');
});

test('v6.8.2 Math & BI [2/7]: 3 financial metrics separated, cross-year room-night split & 7-gate Go-Live evaluator', async () => {
  const fin = await importEsm('functions/_lib/opsFinanceSchema.js');

  const orders = [
    { orderCode: 'TIMESBK1001', status: 'confirmed', totalReceivable: 15000000, actualReceived: 10000000, totalNet: 13000000, totalPayable: 13000000, actualPaid: 5000000, netMissingCount: 0, orderProfit: 2000000 },
    { orderCode: 'TIMESBK1002', status: 'confirmed', totalReceivable: 8000000, actualReceived: 8000000, totalNet: 0, totalPayable: 0, actualPaid: 0, netMissingCount: 1, orderProfit: null }
  ];
  const vouchers = [
    { voucherType: 'ADJ', accountingImpact: 'REVENUE_ADJUST', signedAmount: -200000, status: 'active' },
    { voucherType: 'ADJ', accountingImpact: 'COST_ADJUST', signedAmount: 100000, status: 'active' }
  ];

  // Unconfigured VAT returns null accountingGrossProfit
  const mUnconf = fin.computeThreeFinancialMetrics(orders, vouchers, { vatRuleConfigured: false });
  assert.equal(mUnconf.orderProfitOperational, 2000000, 'Must exclude incomplete-NET order from operational profit');
  assert.equal(mUnconf.incompleteNetOrdersCount, 1);
  assert.equal(mUnconf.netCashFlow, 13000000, 'Net cash flow = 18,000,000 - 5,000,000');
  assert.equal(mUnconf.accountingGrossProfit, null, 'Accounting gross profit stays null until VAT rule configured');

  // Configured margin VAT 10% with ADJ
  const mConf = fin.computeThreeFinancialMetrics(orders, vouchers, { vatRuleConfigured: true, vatRate: 0.1, vatMethod: 'margin_included' });
  // adjustedRevenue = 15,000,000 - 200,000 = 14,800,000; adjustedCost = 13,000,000 + 100,000 = 13,100,000; spread = 1,700,000
  assert.equal(mConf.vatConfigured, true);
  assert.ok(mConf.accountingGrossProfit > 0 && mConf.accountingGrossProfit < 1700000);

  // Cross-year hotel room-nights: 2026-12-30 -> 2027-01-03 with 2 rooms => 4 in Dec + 4 in Jan
  const itemsByOrder = new Map([
    ['TIMESBK1001', [{ serviceType: 'hotel', supplierCode: 'NCC-000001', supplierName: 'Shilla Monogram', checkIn: '2026-12-30', checkOut: '2027-01-03', roomLines: [{ qty: 2 }] }]]
  ]);
  const rn = fin.aggregateHotelRoomNightsByMonth(orders, itemsByOrder);
  assert.equal(rn.rows.length, 1);
  assert.deepEqual(rn.rows[0].byMonth, { '2026-12': 4, '2027-01': 4 });

  // 7-Gate Go-Live check: missing 1 gate fails; 7/7 passes
  const gFail = fin.evaluateGoLive7Gates({ counters: [], financeLiveConfig: {}, suppliersCount: 328, verifiedSupplierEmailsCount: 10 });
  assert.equal(gFail.allPassed, false);
  assert.ok(gFail.failedGates.length >= 4);

  const gPass = fin.evaluateGoLive7Gates({
    counters: [
      { prefix: 'TIMESBK', startNumber: 1200, isLockedByAccountant: true },
      { prefix: 'TIMESDVL', startNumber: 500, isLockedByAccountant: true },
      { prefix: 'TIMESTD', startNumber: 200, isLockedByAccountant: true }
    ],
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      voucherTemplateApproved: true,
      bankAccounts: [{ bankName: 'Techcombank', accountNumber: '1900123456' }],
      vatRuleConfigured: true,
      lockApproverEmails: ['book.timestravel@gmail.com'],
      commissionRuleConfigured: true,
      salesCommissionRatePct: 20
    },
    suppliersCount: 328,
    verifiedSupplierEmailsCount: 12,
    allowPreviewOnlyOnGoLive: true
  });
  assert.equal(gPass.allPassed, true);
  assert.equal(gPass.passedCount, 7);
});

test('v6.8.2 Loyalty Core [3/7]: Cycle 1 -> Reverse -> Cycle 2 (_c2) & DELTA_ADJUSTMENT never double-counts completedOrdersCount', async () => {
  const core = await importEsm('functions/_lib/loyaltyCore.js');
  const opsFs = await importEsm('functions/_lib/opsFirestore.js');
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };
  const store = new Map();

  const runTx = async (fn) => {
    const tx = {
      batchGet: async (names) => {
        const out = new Map();
        for (const n of names) {
          if (store.has(n)) out.set(n, { exists: true, data: structuredClone(store.get(n)) });
          else out.set(n, { exists: false, data: null });
        }
        return out;
      },
      set: (col, id, data) => store.set(opsFs.fsDocName(env, col, id), structuredClone(data))
    };
    return fn(tx);
  };

  // Seed pre-existing v6.8.0 portal_ctv_rewards fields to enforce Zero-Wipe continuity
  store.set(opsFs.fsDocName(env, 'portal_ctv_rewards', 'ctv1'), {
    uid: 'ctv1',
    email: 'ctv1@example.com',
    isTestCtvAdmin: false,
    createdAt: '2026-10-01T00:00:00.000Z',
    notificationsReadBeforeIso: '2026-12-01T00:00:00.000Z',
    recentLedger: [{ id: 'legacy-1', pointsDelta: 0 }],
    recentNotifications: [{ id: 'notif-1', text: 'Chao mung' }],
    usablePoints: 0,
    tierPoints: 0,
    totalRoomNights: 0,
    completedOrdersCount: 0
  });

  // Pilot firewall blocks live loyalty write
  await assert.rejects(
    () => runTx((tx) => core.creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, { ctvUid: 'ctv1', orders: [{ orderCode: 'TIMESBK1', roomNights: 4 }], dataEnv: 'pilot' })),
    /PILOT_FIREWALL_BLOCKED/
  );

  // Cycle 1 credit: 4 room-nights => 4 pts, 1 completed order
  const c1 = await runTx((tx) => core.creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, {
    ctvUid: 'ctv1',
    orders: [{ orderCode: 'TIMESBK1', roomNights: 4, loyaltyCycle: 1 }],
    dataEnv: 'live'
  }));
  assert.equal(c1.credited.length, 1);
  assert.equal(c1.usablePoints, 4);

  // Reverse cycle 1 -> nextCycle = 2
  const rev1 = await runTx((tx) => core.reverseCtvLoyaltyInTx(tx, env, {
    ctvUid: 'ctv1',
    orderCode: 'TIMESBK1',
    loyaltyCycle: 1,
    roomNights: 4,
    pointsToReverse: 4,
    reason: 'Huy phan bo sai',
    dataEnv: 'live'
  }));
  assert.equal(rev1.nextCycle, 2);
  assert.equal(rev1.usablePoints, 0);

  // Re-credit on cycle 2 (_c2) succeeds cleanly without deadlock
  const c2 = await runTx((tx) => core.creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, {
    ctvUid: 'ctv1',
    orders: [{ orderCode: 'TIMESBK1', roomNights: 4, loyaltyCycle: 2 }],
    dataEnv: 'live'
  }));
  assert.equal(c2.credited.length, 1);
  assert.equal(c2.credited[0].entryId, 'ctv_ord_TIMESBK1_c2');
  assert.equal(c2.usablePoints, 4);

  // DELTA_ADJUSTMENT: increase nights from 4 -> 6 (+2 nights) adds +2 pts without incrementing completedOrdersCount
  const adj = await runTx((tx) => core.adjustCtvLoyaltyDeltaInTx(tx, env, {
    ctvUid: 'ctv1',
    orderCode: 'TIMESBK1',
    adjSeq: 1,
    deltaNights: 2,
    reason: 'Khach them 2 dem',
    dataEnv: 'live'
  }));
  assert.equal(adj.adjusted, true);
  assert.equal(adj.usablePoints, 6);
  const rewardDoc = store.get(opsFs.fsDocName(env, 'portal_ctv_rewards', 'ctv1'));
  assert.equal(rewardDoc.completedOrdersCount, 1, 'DELTA_ADJUSTMENT must NOT double-increment completedOrdersCount');
  assert.equal(rewardDoc.verifiedNights, 6);
  assert.equal(rewardDoc.totalRoomNights, 6, 'totalRoomNights must stay synced with verifiedNights for v6.8.0 CTV portal');
  assert.equal(rewardDoc.email, 'ctv1@example.com', 'Zero-Wipe: must preserve existing email');
  assert.equal(rewardDoc.createdAt, '2026-10-01T00:00:00.000Z', 'Zero-Wipe: must preserve createdAt');
  assert.equal(rewardDoc.notificationsReadBeforeIso, '2026-12-01T00:00:00.000Z', 'Zero-Wipe: must preserve notificationsReadBeforeIso');
  assert.equal(rewardDoc.recentLedger.length, 1, 'Zero-Wipe: must preserve recentLedger');
  assert.equal(rewardDoc.recentNotifications.length, 1, 'Zero-Wipe: must preserve recentNotifications');
  assert.equal(rewardDoc.lifetimeEarnedPoints, 10);
  assert.equal(rewardDoc.lifetimeReversedPoints, 4);
});

test('v6.8.2 Commission Lock & Loyalty Guard [4/7]: computeCommissionForOrder blocks incomplete NET and unresolved grace loyalty', async () => {
  const fin = await importEsm('functions/_lib/opsFinanceSchema.js');
  const cfg = { commissionRuleConfigured: true, salesCommissionRatePct: 25, companyRetainPct: 75 };

  const blockedNet = fin.computeCommissionForOrder({ orderCode: 'TIMESBK1', netMissingCount: 1, orderProfit: null, loyaltySyncState: 'NONE' }, cfg);
  assert.equal(blockedNet.canLock, false);
  assert.ok(blockedNet.blockers.includes('ORDER_NET_INCOMPLETE'));

  const blockedGrace = fin.computeCommissionForOrder({ orderCode: 'TIMESBK2', netMissingCount: 0, orderProfit: 2000000, loyaltySyncState: 'REVERSAL_PENDING_REVIEW' }, cfg);
  assert.equal(blockedGrace.canLock, false);
  assert.ok(blockedGrace.blockers.includes('LOYALTY_GRACE_UNRESOLVED'));

  const okLock = fin.computeCommissionForOrder({ orderCode: 'TIMESBK3', netMissingCount: 0, orderProfit: 2000000, loyaltySyncState: 'CREDITED' }, cfg);
  assert.equal(okLock.canLock, true);
  assert.equal(okLock.salesCommissionAmount, 500000);
  assert.equal(okLock.companyRetainedAmount, 1500000);
});

test('v6.8.2 Voucher PDF & Static Contracts [5/7]: OpsVoucherPdf is 100% read-only (0 fetch) & loyalty-ledger guards linkedOpsOrderCode', async () => {
  const pdfSrc = read('src/views/ops/OpsVoucherPdf.js');
  assert.doesNotMatch(pdfSrc, /\bfetch\s*\(/, 'OpsVoucherPdf.js must NEVER call fetch or mutate accounting totals');
  assert.ok(pdfSrc.includes('Xuất phiếu không thực hiện thu/chi tiền') || read('src/views/ops/OpsFinanceDrawer.js').includes('Xuất phiếu không thực hiện thu/chi tiền'));

  const pdfMod = await importEsm('src/views/ops/OpsVoucherPdf.js');
  assert.equal(typeof pdfMod.exportOpsVoucherPdf, 'function');

  const llSrc = read('functions/api/loyalty-ledger.js');
  assert.ok(llSrc.includes('MANAGED_BY_OPS_RECONCILE'), 'loyalty-ledger.js must reject orders managed by ops-reconcile');

  const reconSrc = read('functions/api/ops-reconcile.js');
  assert.ok(reconSrc.includes('MAX_RECONCILE_ORDERS_PER_CALL'), 'ops-reconcile must enforce MAX_RECONCILE_ORDERS_PER_CALL (10)');
  assert.ok(reconSrc.includes('MAX_INLINE_CTV_LOYALTY_GROUPS'), 'ops-reconcile must enforce MAX_INLINE_CTV_LOYALTY_GROUPS (4)');
  assert.ok(reconSrc.includes('drain_pending_loyalty'), 'ops-reconcile must expose drain_pending_loyalty');
  assert.ok(reconSrc.includes('KEEP_GRACE_24H') && reconSrc.includes('REVERSE_NOW'), 'ops-reconcile must support Confirm-Gated Reversal');

  const commSrc = read('functions/api/ops-commissions.js');
  assert.ok(commSrc.includes('ORDER_NET_INCOMPLETE') && commSrc.includes('LOYALTY_GRACE_UNRESOLVED'), 'ops-commissions must enforce 409 lock guards');
  assert.ok(commSrc.includes('UNLOCK_REASON_REQUIRED'), 'ops-commissions must require unlock reason');

  const repSrc = read('functions/api/ops-reports.js');
  assert.ok(repSrc.includes('isForbiddenTargetSheetId'), 'ops-reports must enforce FORBIDDEN_PRICE_SHEET_ID guard');
});

test('v6.8.2 Middleware & Unauth Guard [6/7]: _middleware allows 512KB reconcile + 131KB reports; all Phase 2 APIs reject 401 without Bearer', async () => {
  const mw = await importEsm('functions/_middleware.js');
  const rRecon = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/api/ops-reconcile', { method: 'POST', headers: { 'Content-Length': '300000' } }),
    env: {},
    next: async () => new Response('ok')
  });
  assert.equal(rRecon.status, 200);

  for (const apiPath of [
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-invoices.js',
    'functions/api/ops-commissions.js',
    'functions/api/ops-reports.js'
  ]) {
    const mod = await importEsm(apiPath);
    const res = await mod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/test', { method: 'POST', body: JSON.stringify({ action: 'list' }) }),
      env: {},
      fetcher: fetch
    });
    assert.equal(res.status, 401, `${apiPath} must reject unauthenticated requests with 401`);
  }
});

test('v6.8.2 Hygiene & Isolation [7/7]: Zero Emoji, Zero CDN, Zero-KB CTV Isolation & Version 6.8.2 synced', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const files = [
    'functions/_lib/opsFinanceSchema.js',
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-invoices.js',
    'functions/api/ops-commissions.js',
    'functions/api/ops-reports.js',
    'src/utils/OpsXlsxBuilder.js',
    'src/views/ops/OpsFinanceDrawer.js',
    'src/views/ops/OpsVoucherPdf.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsGoLiveSettingsView.js',
    'assets/ops-finance.css'
  ];
  for (const rel of files) {
    const content = read(rel);
    assert.ok(!emojiRe.test(content), `Zero-Emoji violation in ${rel}`);
    assert.ok(!/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i.test(content), `Zero-CDN violation in ${rel}`);
  }
  const swSrc = read('sw.js');
  assert.ok(!swSrc.includes('OpsXlsxBuilder') && !swSrc.includes('ops-finance.css') && !swSrc.includes('OpsFinanceDrawer'), 'sw.js must NEVER precache Phase 2 Ops assets');
  const ver = JSON.parse(read('version.json')).version;
  assert.match(ver, /^6\.8\.(?:[2-9]|[1-9]\d+)$|^6\.9\.|^7\./, `version.json must be >= 6.8.2 (got ${ver})`);
  assert.ok(read('assets/pwa.js').includes(`APP_VERSION='${ver}'`), `assets/pwa.js APP_VERSION must match ${ver}`);
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${ver}'`), `lazyVendor.js VENDOR_VER must match ${ver}`);
  assert.ok(swSrc.includes(`timestravel-ctv-vendor-v${ver}`), `sw.js VENDOR_CACHE must match ${ver}`);
});

test('v6.8.2 Verifier Regression [8/8]: SSRF guard on lookup_mst, unlockHistory board contract, VAT decimal->pct & settings alias', async () => {
  const invMod = await importEsm('functions/api/ops-invoices.js');
  assert.equal(invMod.buildMstLookupUrl('http://169.254.169.254/latest/meta-data', '0100100100'), '');
  assert.equal(invMod.buildMstLookupUrl('https://127.0.0.1/v2/business', '0100100100'), '');
  assert.equal(invMod.buildMstLookupUrl('https://evil.example/v2/business/{taxCode}', '0100100100'), '');
  assert.equal(invMod.buildMstLookupUrl('https://user:pass@api.vietqr.io/v2/business/{taxCode}', '0100100100'), '');
  assert.equal(invMod.buildMstLookupUrl('https://api.vietqr.io:8443/v2/business/{taxCode}', '0100100100'), '');
  assert.equal(
    invMod.buildMstLookupUrl('https://api.vietqr.io/v2/business/{taxCode}', '0100100100'),
    'https://api.vietqr.io/v2/business/0100100100'
  );
  assert.equal(
    invMod.buildMstLookupUrl('https://mst.trusted.vn/lookup/{taxCode}', '0100100100', { OPS_MST_ALLOWED_HOSTS: 'mst.trusted.vn' }),
    'https://mst.trusted.vn/lookup/0100100100'
  );

  const cfgSrc = read('functions/api/ops-config.js');
  assert.ok(cfgSrc.includes('INVALID_MST_LOOKUP_URL'), 'ops-config must validate mstLookupUrl allowlist');

  const commSrc = read('functions/api/ops-commissions.js');
  assert.ok(commSrc.includes('unlockHistory: Array.isArray(order.unlockHistory)'), 'handleBoard must include unlockHistory for UI');
  assert.ok(commSrc.includes('primaryServiceName: order.primaryServiceName'), 'handleBoard must include primaryServiceName');

  const wsSrc = read('src/views/ops/OpsWorkspaceApp.js');
  assert.ok(wsSrc.includes("if (r === 'settings') return 'go-live'"), 'OpsWorkspaceApp must map settings alias to go-live');
});
