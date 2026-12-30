'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function loadModule(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

// Helper: minimal Firestore REST mock for runFirestoreTransaction / syncOrderAndIndexInTx / ctvRequestsCore
function createMockFirestoreFetch(initialDocs = {}) {
  const store = new Map();
  for (const [key, val] of Object.entries(initialDocs)) {
    store.set(key, structuredClone(val));
  }
  const commitCalls = [];
  const batchGetCalls = [];

  const toFsVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, fv] of Object.entries(v)) {
        if (fv !== undefined) fields[k] = toFsVal(fv);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };

  const fromFsVal = (v) => {
    if (!v || typeof v !== 'object') return null;
    if ('nullValue' in v) return null;
    if ('booleanValue' in v) return Boolean(v.booleanValue);
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('stringValue' in v) return String(v.stringValue);
    if ('arrayValue' in v) return (v.arrayValue?.values || []).map(fromFsVal);
    if ('mapValue' in v) {
      const out = {};
      for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) {
        out[k] = fromFsVal(fv);
      }
      return out;
    }
    return null;
  };

  const docPathFromFullName = (fullName) => {
    const marker = '/documents/';
    const idx = String(fullName || '').indexOf(marker);
    return idx >= 0 ? String(fullName).slice(idx + marker.length) : String(fullName || '');
  };

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;

    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }), { status: 200 });
    }
    if (u.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const docs = Array.isArray(body?.documents) ? body.documents : [];
      batchGetCalls.push(docs.slice());
      const rows = docs.map((fullName) => {
        const key = docPathFromFullName(fullName);
        if (store.has(key)) {
          const obj = store.get(key);
          return {
            found: {
              name: fullName,
              fields: toFsVal(obj).mapValue.fields,
              updateTime: '2026-12-28T10:00:00Z'
            }
          };
        }
        return { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const writes = Array.isArray(body?.writes) ? body.writes : [];
      commitCalls.push(structuredClone(writes));
      // Enforce real Firestore invariant: reject duplicate writes to same document
      const seenNames = new Set();
      for (const w of writes) {
        const name = w.update?.name || w.delete || '';
        if (seenNames.has(name)) {
          return new Response(JSON.stringify({ error: { code: 400, message: `multiple writes to same document: ${name}` } }), { status: 400 });
        }
        seenNames.add(name);
      }
      for (const w of writes) {
        if (w.delete) {
          store.delete(docPathFromFullName(w.delete));
        } else if (w.update) {
          const key = docPathFromFullName(w.update.name);
          const incoming = {};
          for (const [k, fv] of Object.entries(w.update.fields || {})) {
            incoming[k] = fromFsVal(fv);
          }
          if (w.updateMask?.fieldPaths?.length) {
            const prev = store.get(key) || {};
            const next = { ...prev };
            for (const fp of w.updateMask.fieldPaths) {
              next[fp] = incoming[fp];
            }
            store.set(key, next);
          } else {
            store.set(key, incoming);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({ updateTime: '2026-12-28T10:01:00Z' })) }), { status: 200 });
    }

    // Collection list or single doc GET
    const docIdx = u.indexOf('/documents/');
    if (docIdx >= 0 && method === 'GET') {
      const tail = u.slice(docIdx + '/documents/'.length).split('?')[0];
      const parts = tail.split('/').filter(Boolean);
      if (parts.length === 1) {
        const col = parts[0];
        const documents = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(`${col}/`)) {
            documents.push({
              name: `projects/timestravelctv/databases/(default)/documents/${k}`,
              fields: toFsVal(v).mapValue.fields,
              updateTime: '2026-12-28T10:00:00Z'
            });
          }
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      const key = parts.map(decodeURIComponent).join('/');
      if (!store.has(key)) return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
      return new Response(JSON.stringify({
        name: `projects/timestravelctv/databases/(default)/documents/${key}`,
        fields: toFsVal(store.get(key)).mapValue.fields,
        updateTime: '2026-12-28T10:00:00Z'
      }), { status: 200 });
    }

    return new Response(JSON.stringify({ error: `UNMOCKED_${method}_${u}` }), { status: 404 });
  };

  return { fetcher, store, commitCalls, batchGetCalls };
}

test('W0 [1/8] opsSchema.js: 76-col A:BX constants, isCheckboxRbacSource, Vietnamese statuses, 7 CRM sources & index hasAccountingNote', async () => {
  const opsSchema = await loadModule('functions/_lib/opsSchema.js');

  assert.ok(opsSchema.PHAN_QUYEN_75_RANGE === 'A:BX' || opsSchema.PHAN_QUYEN_75_RANGE === 'A:BZ');
  assert.ok(opsSchema.PHAN_QUYEN_75_COL_COUNT >= 76);
  assert.ok(opsSchema.PHAN_QUYEN_76_RANGE === 'A:BX' || opsSchema.PHAN_QUYEN_76_RANGE === 'A:BZ');
  assert.ok(opsSchema.PHAN_QUYEN_76_COL_COUNT >= 76);
  assert.equal(opsSchema.isCheckboxRbacSource('phan_quyen_75col_a_bw'), true);
  assert.equal(opsSchema.isCheckboxRbacSource('phan_quyen_76col_a_bx'), true);
  assert.equal(opsSchema.isCheckboxRbacSource('phan_quyen_78col_a_bz'), true);
  assert.equal(opsSchema.isCheckboxRbacSource('legacy_11roles'), false);
  assert.equal(opsSchema.isCheckboxRbacSource(''), false);

  // 100% Vietnamese order statuses
  assert.equal(opsSchema.formatOrderStatusVi('draft_unsent'), 'Nháp chưa gửi');
  assert.equal(opsSchema.formatOrderStatusVi('waiting_supplier'), 'Chờ NCC xác nhận');
  assert.equal(opsSchema.formatOrderStatusVi('confirmed'), 'Đã xác nhận');
  assert.equal(opsSchema.formatOrderStatusVi('completed'), 'Hoàn thành');
  assert.equal(opsSchema.formatOrderStatusVi('cancelled'), 'Đã hủy');
  assert.equal(opsSchema.formatOrderStatusVi('partially_cancelled'), 'Hủy một phần');
  assert.equal(opsSchema.formatOrderStatusVi('pending_payment'), 'Chờ thanh toán');
  assert.equal(opsSchema.formatOrderStatusVi('paid'), 'Đã thanh toán');

  // Exact 7 CRM customer sources & ban 'outside_web' from CRM (Superseded by The 35 M35.15/M35.17: 'Nguồn Fanpage', 'Nguồn Zalo OA')
  assert.equal(opsSchema.CRM_CUSTOMER_SOURCES_T31.length, 7);
  assert.deepEqual(
    opsSchema.CRM_CUSTOMER_SOURCES_T31.map((s) => s.label),
    [
      'Tất cả',
      'Nguồn công ty',
      'Nguồn cá nhân',
      'Nguồn online (từ Web)',
      'Nguồn TikTok',
      'Nguồn Fanpage',
      'Nguồn Zalo OA'
    ]
  );
  assert.equal(opsSchema.normalizeCrmCustomerSource('outside_web'), 'Nguồn cá nhân');
  assert.equal(opsSchema.normalizeCrmCustomerSource('outside_web', { returnKey: true }), 'personal');
  assert.equal(opsSchema.normalizeCrmCustomerSource('web'), 'Nguồn online (từ Web)');
  assert.equal(opsSchema.normalizeCrmCustomerSource('tiktok'), 'Nguồn TikTok');
  assert.equal(opsSchema.normalizeCrmCustomerSource('facebook'), 'Nguồn Fanpage');
  assert.equal(opsSchema.normalizeCrmCustomerSource('zalo_oa'), 'Nguồn Zalo OA');
  assert.equal(opsSchema.normalizeCrmCustomerSource('company'), 'Nguồn công ty');

  // Index stores boolean hasAccountingNote ONLY (NEVER raw accountingNote text) + VAT processing/returned roundtrip
  const encoded = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK0126',
    status: 'confirmed',
    invoiceStatus: 'processing',
    accountingNote: 'SECRET_ACCOUNTING_NOTE_999',
    totalReceivable: 5000000
  });
  assert.ok(!encoded.includes('SECRET_ACCOUNTING_NOTE_999'), 'Raw accountingNote must NEVER appear in ops_order_index');
  const decoded = opsSchema.decodeOrderIndexEntry(encoded);
  assert.equal(decoded.hasAccountingNote, true);
  assert.equal(decoded.invoiceStatus, 'processing');

  const encodedRet = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK0226',
    status: 'confirmed',
    invoiceStatus: 'returned',
    totalReceivable: 1000000
  });
  assert.equal(opsSchema.decodeOrderIndexEntry(encodedRet).invoiceStatus, 'returned');
  assert.equal(opsSchema.decodeOrderIndexEntry(encodedRet).hasAccountingNote, false);

  // Frozen inline editor contract
  assert.equal(opsSchema.OPS_INLINE_EDITOR_CONTRACT.version, 't31.v1');
  assert.equal(opsSchema.OPS_INLINE_EDITOR_CONTRACT.exportName, 'mountOpsOrderDetailInlineEditor');
  assert.deepEqual([...opsSchema.OPS_INLINE_EDITOR_CONTRACT.disabledActionsBeforeSave], ['email_supplier', 'email_customer', 'qr', 'vat']);
});

test('W0 [2/8] opsSchema.js: SSOT CRM contribution, complete NET, 5-col M12 debt ledger & M04 short codes / routing / template sanitizer', async () => {
  const opsSchema = await loadModule('functions/_lib/opsSchema.js');

  // M01 complete NET: if ANY service misses NET -> hasCompleteNet = false
  assert.equal(opsSchema.computeOrderHasCompleteNet({
    items: [
      { serviceType: 'hotel', roomLines: [{ qty: 1, unitNet: 1200000 }] },
      { serviceType: 'car', unitNet: null }
    ]
  }), false);
  // Genuine 0 VND NET is complete
  assert.equal(opsSchema.computeOrderHasCompleteNet({
    items: [{ serviceType: 'hotel', roomLines: [{ qty: 1, unitNet: 0, netStatus: 'zero' }] }]
  }), true);

  // M09 SSOT aggregation
  const agg = opsSchema.aggregateCrmOrdersMetrics([
    // Excluded draft_unsent
    { orderCode: 'ORD1', status: 'draft_unsent', totalReceivable: 10000000, actualReceived: 0, totalNet: 8000000, orderProfit: 2000000, hasCompleteNet: true },
    // Excluded cancelled without penalty or cash
    { orderCode: 'ORD2', status: 'cancelled', totalReceivable: 5000000, actualReceived: 0, cancelFeeCustomerVnd: 0 },
    // Cancelled with collected deposit 3M, 0 fee, not refunded -> pendingRefundVnd = 3M, remainingDebtVnd = 0
    { orderCode: 'ORD3', status: 'cancelled', totalReceivable: 5000000, actualReceived: 3000000, customerRefundPaid: 0, cancelFeeCustomerVnd: 0 },
    // Valid confirmed order with complete NET -> profit 1.5M, debt 2M
    { orderCode: 'ORD4', status: 'confirmed', totalReceivable: 6000000, actualReceived: 4000000, totalNet: 4500000, orderProfit: 1500000, hasCompleteNet: true },
    // Valid confirmed order MISSING NET -> revenue 4M, debt 4M, pendingNetCount = 1, completeNetProfit += 0 (NOT coerced to 4M!)
    { orderCode: 'ORD5', status: 'confirmed', totalReceivable: 4000000, actualReceived: 0, totalNet: 0, orderProfit: null, hasCompleteNet: false, netMissingCount: 1 }
  ]);
  assert.equal(agg.ordersCount, 2);
  assert.equal(agg.totalRevenueVnd, 10000000);
  assert.equal(agg.remainingDebtVnd, 6000000);
  assert.equal(agg.pendingRefundVnd, 3000000);
  assert.equal(agg.completeNetProfitVnd, 1500000);
  assert.equal(agg.pendingNetCount, 1);

  // M12 5-column Excel debt ledger: booked in Nov, check-in in Dec, cancelled in Dec with 5M deposit unrefunded
  const ordersM12 = [
    {
      orderCode: 'BK_NOV_CANCEL_DEC',
      status: 'cancelled',
      bookingDate: '2026-11-15',
      checkIn: '2026-12-20', // MUST be ignored — incurred is strictly by bookingDate!
      originalReceivableVnd: 5000000,
      totalReceivable: 0,
      cancelFeeCustomerVnd: 0,
      cancelAdjustedDate: '2026-12-05',
      actualReceived: 5000000,
      customerRefundPaid: 0,
      crmCashEvents: [{ id: 'PT0001', type: 'RECEIPT', date: '2026-11-16', amountVnd: 5000000 }]
    },
    {
      orderCode: 'BK_DEC_ACTIVE',
      status: 'confirmed',
      bookingDate: '2026-12-10',
      checkIn: '2027-01-05',
      originalReceivableVnd: 8000000,
      totalReceivable: 8000000,
      actualReceived: 2000000,
      customerRefundPaid: 0,
      crmCashEvents: [{ id: 'PT0002', type: 'RECEIPT', date: '2026-12-12', amountVnd: 2000000 }]
    }
  ];
  const decLedger = opsSchema.computeCrm5ColDebtLedgerRow(ordersM12, { year: 2026, month: 12 });
  assert.equal(decLedger.openingBalanceVnd, 0); // 5M booked - 5M received in Nov = 0
  assert.equal(decLedger.incurredVnd, 8000000);
  assert.equal(decLedger.receivedReconciledVnd, 2000000);
  assert.equal(decLedger.cancelReductionVnd, 5000000);
  assert.equal(decLedger.refundPaidVnd, 0);
  assert.equal(decLedger.adjustmentRefundVnd, -5000000);
  assert.equal(decLedger.endingBalanceVnd, 1000000); // 0 + 8M - 2M + 0 - 5M = 1M (6M receivable - 5M pending refund)
  assert.equal(decLedger.hasUnreconciledData, false);

  // Pure pending refund case -> negative ending balance labeled 'Chờ hoàn'
  const refundOnlyLedger = opsSchema.computeCrm5ColDebtLedgerRow([ordersM12[0]], { year: 2026, month: 12 });
  assert.equal(refundOnlyLedger.endingBalanceVnd, -5000000);
  assert.equal(refundOnlyLedger.endingStatusLabel, 'Chờ hoàn');
  assert.equal(refundOnlyLedger.pendingRefundAtEndVnd, 5000000);

  // M04.1 short prefixes & code formatting
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('better_price'), 'GIA');
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('price_inquiry'), 'GIA');
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('booking'), 'GIA');
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('urgent_support'), 'HT');
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('support'), 'HT');
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('feedback'), 'HT');
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('add_price'), 'BS');
  assert.equal(opsSchema.resolveCtvRequestShortPrefix('catalog_request'), 'BS');
  assert.equal(opsSchema.formatCtvRequestShortCode('GIA', 1), 'GIA0001');
  assert.equal(opsSchema.formatCtvRequestShortCode('HT', 9999), 'HT9999');
  assert.equal(opsSchema.formatCtvRequestShortCode('BS', 10000), 'BS10000');

  // Anti-duplication 'hạng hạng phòng' & unresolved placeholder guard
  const tplClean = opsSchema.sanitizeCtvReplyTemplate(
    'Khách sạn {hotelName} còn hạng phòng {roomName} ngày {dates}.',
    { hotelName: 'Melia', roomName: 'hạng phòng Deluxe Sea View', dates: '01/05-03/05' }
  );
  assert.equal(tplClean.ok, true);
  assert.ok(!/hạng\s+hạng\s+phòng/i.test(tplClean.text));
  assert.ok(tplClean.text.includes('hạng phòng Deluxe Sea View'));

  const tplMissing = opsSchema.sanitizeCtvReplyTemplate('Chào anh/chị, {hotelName} có giá {price}.', { hotelName: 'Melia' });
  assert.equal(tplMissing.ok, false);
  assert.deepEqual(tplMissing.unresolvedTokens, ['{price}']);

  // M04.3 [4.4] routing: NEVER auto-route HT to IT or BS to Product
  const rBsAssigned = opsSchema.resolveSupportSlaAndOwner('add_price', 'sales1@timestravel.vn');
  assert.equal(rBsAssigned.ownerTeam, 'sales');
  assert.equal(rBsAssigned.assignedOwnerEmail, 'sales1@timestravel.vn');
  assert.equal(rBsAssigned.shortPrefix, 'BS');

  const rBsUnassigned = opsSchema.resolveSupportSlaAndOwner('add_price', '');
  assert.equal(rBsUnassigned.ownerTeam, 'founder');
  assert.equal(rBsUnassigned.targetRole, 'founder');
  assert.notEqual(rBsUnassigned.ownerTeam, 'product');

  const rBugUnassigned = opsSchema.resolveSupportSlaAndOwner('report_bug', '');
  assert.equal(rBugUnassigned.ownerTeam, 'founder');
  assert.notEqual(rBugUnassigned.ownerTeam, 'web_admin');
});

test('W0 [3/8] opsFinanceSchema.js: VAT 4-state INVOICE_STATUSES & lock transition guards', async () => {
  const fin = await loadModule('functions/_lib/opsFinanceSchema.js');

  assert.equal(fin.INVOICE_STATUSES.REQUESTED, 'requested');
  assert.equal(fin.INVOICE_STATUSES.PROCESSING, 'processing');
  assert.equal(fin.INVOICE_STATUSES.RETURNED, 'returned');
  assert.equal(fin.INVOICE_STATUSES.VERIFIED, 'verified');
  assert.equal(fin.INVOICE_STATUSES.ISSUED, 'issued');
  assert.equal(fin.INVOICE_STATUSES.REJECTED, 'rejected');

  // Sales editable ONLY in pending / requested / returned
  assert.equal(fin.canEditVatRequestBySales({ status: 'pending' }), true);
  assert.equal(fin.canEditVatRequestBySales({ status: 'requested' }), true);
  assert.equal(fin.canEditVatRequestBySales({ status: 'returned' }), true);
  assert.equal(fin.canEditVatRequestBySales({ status: 'processing' }), false);
  assert.equal(fin.canEditVatRequestBySales({ status: 'issued' }), false);

  // Lock errors
  const lockProc = fin.getVatSalesEditLockError({ status: 'processing', lockVersion: 2 }, 2);
  assert.equal(lockProc.status, 409);
  assert.equal(lockProc.code, 'VAT_LOCKED_PROCESSING');

  const staleVer = fin.getVatSalesEditLockError({ status: 'returned', lockVersion: 3 }, 2);
  assert.equal(staleVer.status, 409);
  assert.equal(staleVer.code, 'VAT_STALE_VERSION');

  assert.equal(fin.getVatSalesEditLockError({ status: 'returned', lockVersion: 3 }, 3), null);

  // State machine transitions
  assert.equal(fin.canTransitionVatStatus('requested', 'processing'), true);
  assert.equal(fin.canTransitionVatStatus('processing', 'returned'), true);
  assert.equal(fin.canTransitionVatStatus('processing', 'issued'), true);
  assert.equal(fin.canTransitionVatStatus('returned', 'requested'), true);
  assert.equal(fin.canTransitionVatStatus('issued', 'returned'), false);
  assert.equal(fin.canTransitionVatStatus('issued', 'processing'), false);
});

test('W0 [4/8] crmSyncHelper.js + opsFirestore.js: Write-coalescing (3 cases) & WeakMap overlay for 2 orders of same customer in 1 tx', async () => {
  const crmSync = await loadModule('functions/_lib/crmSyncHelper.js');
  const opsFs = await loadModule('functions/_lib/opsFirestore.js');

  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };

  // 1. appendCrmCashEvent dedupe, sort & max 60 cap
  let evs = [];
  for (let i = 1; i <= 65; i += 1) {
    evs = crmSync.appendCrmCashEvent(evs, {
      id: `PT${String(i).padStart(4, '0')}`,
      type: 'RECEIPT',
      date: `2026-12-${String(((i - 1) % 28) + 1).padStart(2, '0')}`,
      amountVnd: i * 10000
    });
  }
  assert.equal(evs.length, 60);
  // Dedupe existing id
  const deduped = crmSync.appendCrmCashEvent(
    [{ id: 'PT0001', type: 'RECEIPT', date: '2026-12-02', amountVnd: 100000 }],
    { id: 'PT0001', type: 'RECEIPT', date: '2026-12-01', amountVnd: 250000 }
  );
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].amountVnd, 250000);
  assert.equal(deduped[0].date, '2026-12-01');

  // 2. runFirestoreTransaction write-coalescing (all 3 cases -> 0 duplicate writes in :commit!)
  const mock1 = createMockFirestoreFetch();
  await opsFs.runFirestoreTransaction(env, 'fake-sa-token', async (tx) => {
    // Case 2: Masked + Masked -> merged fields & union updateMask
    tx.set('ops_test', 'doc_masked', { a: 1 }, { updateMask: ['a'] });
    tx.set('ops_test', 'doc_masked', { b: 2 }, { updateMask: ['b'] });
    // Case 3: Full + Masked -> keeps full write with patched field
    tx.set('ops_test', 'doc_full_masked', { x: 10, y: 20 });
    tx.set('ops_test', 'doc_full_masked', { y: 99 }, { updateMask: ['y'] });
    // Case 1: Masked + Full overwrite -> full overwrite wins
    tx.set('ops_test', 'doc_overwrite', { oldField: 1 }, { updateMask: ['oldField'] });
    tx.set('ops_test', 'doc_overwrite', { fresh: true });
  }, { fetcher: mock1.fetcher });

  assert.equal(mock1.commitCalls.length, 1);
  const committed = mock1.commitCalls[0];
  assert.equal(committed.length, 3);
  const wMasked = committed.find((w) => w.update?.name?.endsWith('/doc_masked'));
  assert.deepEqual(wMasked.updateMask.fieldPaths, ['a', 'b']);
  const wFullMasked = committed.find((w) => w.update?.name?.endsWith('/doc_full_masked'));
  assert.equal(wFullMasked.updateMask, undefined);
  assert.equal(mock1.store.get('ops_test/doc_full_masked').x, 10);
  assert.equal(mock1.store.get('ops_test/doc_full_masked').y, 99);
  assert.deepEqual(mock1.store.get('ops_test/doc_overwrite'), { fresh: true });

  // 3. WeakMap overlay + syncOrderAndIndexInTx: 2 orders for SAME customer & sales in 1 raw transaction!
  const mock2 = createMockFirestoreFetch();
  const baseOrder1 = {
    orderCode: 'TIMESBK0126',
    dataEnv: 'pilot',
    status: 'confirmed',
    customerId: 'K0001',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales 1',
    guestRepName: 'Khách A',
    sourceChannel: 'outside_web', // must be sanitized out of CRM!
    totalReceivable: 5000000,
    actualReceived: 2000000,
    remainingReceivable: 3000000,
    totalNet: 4000000,
    orderProfit: 1000000,
    hasCompleteNet: true,
    accountingNote: 'INTERNAL_SECRET_DO_NOT_LEAK',
    bookedDate: '2026-12-28',
    createdAt: '2026-12-28T08:00:00Z'
  };
  const baseOrder2 = {
    orderCode: 'TIMESBK0226',
    dataEnv: 'pilot',
    status: 'confirmed',
    customerId: 'K0001',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales 1',
    guestRepName: 'Khách A',
    totalReceivable: 7000000,
    actualReceived: 1000000,
    remainingReceivable: 6000000,
    totalNet: 0,
    orderProfit: null,
    hasCompleteNet: false,
    netMissingCount: 1,
    bookedDate: '2026-12-28',
    createdAt: '2026-12-28T09:00:00Z'
  };

  await opsFs.runFirestoreTransaction(env, 'fake-sa-token', async (tx) => {
    await opsFs.syncOrderAndIndexInTx(tx, env, baseOrder1, { isNew: true });
    await opsFs.syncOrderAndIndexInTx(tx, env, baseOrder2, { isNew: true });
  }, { fetcher: mock2.fetcher });

  const linkId = crmSync.buildCustomerSalesLinkDocId('pilot', 'K0001', 'sales1@timestravel.vn');
  const linkDoc = mock2.store.get(`ops_customer_sales_links/${linkId}`);
  assert.ok(linkDoc, 'Customer sales link must be atomically created');
  assert.equal(linkDoc.ordersCount, 2);
  assert.equal(linkDoc.totalRevenueVnd, 12000000);
  assert.equal(linkDoc.remainingDebtVnd, 9000000);
  assert.equal(linkDoc.completeNetProfitVnd, 1000000);
  assert.equal(linkDoc.pendingNetCount, 1);
  assert.notEqual(linkDoc.sourceChannel, 'outside_web');
  assert.equal(linkDoc.sourceChannelLabel, 'Nguồn cá nhân');

  // Verify idempotent retry (isNew: true re-sent for TIMESBK0126 -> 0 double-count!)
  await opsFs.runFirestoreTransaction(env, 'fake-sa-token', async (tx) => {
    await opsFs.syncOrderAndIndexInTx(tx, env, baseOrder1, { isNew: true });
  }, { fetcher: mock2.fetcher });
  const linkAfterRetry = mock2.store.get(`ops_customer_sales_links/${linkId}`);
  assert.equal(linkAfterRetry.ordersCount, 2);
  assert.equal(linkAfterRetry.remainingDebtVnd, 9000000);

  // Verify recomputeCustomerLinkFromOrders matches live link with 0đ drift
  const recomputed = crmSync.recomputeCustomerLinkFromOrders([baseOrder1, baseOrder2], linkAfterRetry);
  assert.equal(recomputed.ordersCount, linkAfterRetry.ordersCount);
  assert.equal(recomputed.remainingDebtVnd, linkAfterRetry.remainingDebtVnd);
  assert.equal(recomputed.completeNetProfitVnd, linkAfterRetry.completeNetProfitVnd);
  assert.equal(recomputed.pendingNetCount, linkAfterRetry.pendingNetCount);

  // Verify index entry NEVER stores raw accountingNote
  const shardDoc = mock2.store.get('ops_order_index/pilot_m_202612_p1');
  assert.ok(shardDoc?.entries?.TIMESBK0126);
  assert.ok(!String(shardDoc.entries.TIMESBK0126).includes('INTERNAL_SECRET_DO_NOT_LEAK'));
});

test('W0 [5/8] opsFirestore.js: NV007 own vs other order RBAC, CEO own-only, canSeeActualPaid & accountingNote sanitizer', async () => {
  const opsFs = await loadModule('functions/_lib/opsFirestore.js');

  const nv007 = {
    uid: 'uid_nv007',
    email: 'linh.kt@timestravel.vn',
    staffId: 'NV007',
    rbacSource: 'phan_quyen_76col_a_bx',
    isPaymentAccountant: true,
    isGeneralAccountant: false,
    isTaxAccountant: false,
    isSuperAdmin: false,
    canCreateEditOrder: true,
    canSeeActualPaid: true,
    canManagePaymentUnc: true,
    canRequestVatInvoice: true,
    permissions: { canCreateEditOrder: true, canManagePaymentUnc: true, canRequestVatInvoice: true }
  };

  const ownOrder = { orderCode: 'TIMESBK1026', salesEmail: 'linh.kt@timestravel.vn', salesStaffId: 'NV007', isLocked: false };
  const otherOrder = { orderCode: 'TIMESBK1126', salesEmail: 'sales2@timestravel.vn', salesStaffId: 'NV010', isLocked: false };

  assert.equal(opsFs.isOwnOrderForActor(nv007, ownOrder), true);
  assert.equal(opsFs.isOwnOrderForActor(nv007, otherOrder), false);
  assert.equal(opsFs.canActorEditOrderStrict(nv007, ownOrder), true);
  assert.equal(opsFs.canActorEditOrderStrict(nv007, otherOrder), false);
  assert.equal(opsFs.canActorViewOrderProfit(nv007, ownOrder), true);
  assert.equal(opsFs.canActorViewOrderProfit(nv007, otherOrder), false);

  // CEO can only edit own orders, never cross-edit another Sales' order, and cannot see actualPaid
  const ceo = {
    uid: 'uid_nv002',
    email: 'ceo@timestravel.vn',
    staffId: 'NV002',
    staffRole: 'ceo',
    isCeo: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    canCreateEditOrder: true,
    canSeeActualPaid: false,
    permissions: { canCreateEditOrder: true }
  };
  assert.equal(opsFs.canActorSeeActualPaid(ceo), false);
  assert.equal(opsFs.canActorEditOrderStrict(ceo, { orderCode: 'ORD_CEO', salesEmail: 'ceo@timestravel.vn', isLocked: false }), true);
  assert.equal(opsFs.canActorEditOrderStrict(ceo, otherOrder), false);

  // Strip accountingNote & internal fields for CTV/public
  const cleaned = opsFs.sanitizeOrderForPublicOrCtv({
    orderCode: 'TIMESBK1026',
    guestRepName: 'Anh A',
    accountingNote: 'Ghi chú nội bộ kế toán',
    hasAccountingNote: true,
    totalNet: 3000000,
    orderProfit: 1000000,
    actualPaid: 3000000
  });
  assert.equal('accountingNote' in cleaned, false);
  assert.equal('hasAccountingNote' in cleaned, false);
  assert.equal('totalNet' in cleaned, false);
  assert.equal('orderProfit' in cleaned, false);
  assert.equal('actualPaid' in cleaned, false);
  assert.equal(cleaned.guestRepName, 'Anh A');
});

test('W0 [6/8] ctvRequestsCore.js: Founder-only templates, convert orderDraft (TIMESBK on save + 409 dup), respond & backfill GIA/HT/BS', async () => {
  const core = await loadModule('functions/_lib/ctvRequestsCore.js');
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };
  const config = { activeDataEnv: 'pilot' };

  const founder = { email: 'book.timestravel@gmail.com', name: 'Founder', isSuperAdmin: true, isFounderViewer: true, staffRole: 'super_admin' };
  const sales = { email: 'sales1@timestravel.vn', name: 'Sales 1', isSuperAdmin: false, isFounderViewer: false, staffRole: 'sales', branch: 'Đà Nẵng' };

  const mock = createMockFirestoreFetch({
    'ops_pilot_ctv_requests/ORD_OLD_01': {
      requestId: 'ORD_OLD_01',
      requestCode: 'ORD_OLD_01',
      requestKind: 'CONFIRM_BOOKING',
      typeId: 'better_price',
      hotelName: 'Melia Danang',
      roomName: 'Deluxe',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      ctvUid: 'ctv_1',
      ctvEmail: 'ctv1@example.com',
      assignedSalesEmail: 'sales1@timestravel.vn',
      dataEnv: 'pilot',
      createdAt: '2026-12-20T08:00:00Z'
    },
    'portal_support_requests/TT-0001': {
      requestId: 'TT-0001',
      requestCode: 'TT-0001',
      requestType: 'urgent_support',
      priority: 'urgent',
      typeId: 'other_support',
      title: 'Khách cần nhận phòng sớm',
      dataEnv: 'pilot',
      createdAt: '2026-12-21T08:00:00Z'
    },
    'portal_support_requests/TT-0002': {
      requestId: 'TT-0002',
      requestCode: 'TT-0002',
      typeId: 'add_price',
      title: 'Thêm bảng giá InterContinental',
      dataEnv: 'pilot',
      createdAt: '2026-12-22T08:00:00Z'
    }
  });

  // 1. Templates: Sales blocked 403, Founder saves & reads back
  const resDeny = await core.handleSaveCtvReplyTemplates(env, 'sa', sales, { templates: { available: 'x', sold_out: 'y', changed: 'z' } }, config, mock.fetcher, {});
  assert.equal(resDeny.status, 403);

  const resSave = await core.handleSaveCtvReplyTemplates(env, 'sa', founder, {
    templates: {
      available: 'Còn phòng {hotelName} - {roomName}',
      sold_out: 'Hết phòng {hotelName}',
      changed: 'Thay đổi {hotelName}'
    }
  }, config, mock.fetcher, {});
  assert.equal(resSave.status, 200);
  const resGet = await core.handleGetCtvReplyTemplates(env, 'sa', sales, {}, config, mock.fetcher, {});
  const getJson = await resGet.json();
  assert.equal(getJson.canEdit, false);
  assert.equal(getJson.templates.available, 'Còn phòng {hotelName} - {roomName}');

  // 2. Backfill short codes: chronological GIA/HT/BS, urgent_support -> HT, better_price -> GIA, add_price -> BS
  const resBf = await core.handleBackfillCtvRequestShortCodes(env, 'sa', founder, { dryRun: false, chunkSize: 15 }, config, mock.fetcher, {});
  assert.equal(resBf.status, 200);
  const bfJson = await resBf.json();
  assert.equal(bfJson.processedCount, 3);
  assert.equal(mock.store.get('ops_pilot_ctv_requests/ORD_OLD_01').shortCode, 'GIA0001');
  assert.equal(mock.store.get('ops_pilot_ctv_requests/ORD_OLD_01').legacyRequestId, 'ORD_OLD_01');
  assert.equal(mock.store.get('portal_support_requests/TT-0001').shortCode, 'HT0001');
  assert.equal(mock.store.get('portal_support_requests/TT-0002').shortCode, 'BS0001');

  // Re-running backfill is 100% idempotent (0 newly processed)
  const resBf2 = await core.handleBackfillCtvRequestShortCodes(env, 'sa', founder, { dryRun: false }, config, mock.fetcher, {});
  assert.equal((await resBf2.json()).processedCount, 0);

  // 3. Respond blocks unresolved {placeholder} & keeps 'Đang xử lý' with keepInProgress: true
  const resBadTpl = await core.handleRespondCtvRequest(env, 'sa', sales, {
    requestId: 'ORD_OLD_01',
    publicReply: 'Chào anh/chị, còn phòng {roomName} giá {price}'
  }, config, mock.fetcher, {});
  assert.equal(resBadTpl.status, 400);

  const resGoodReply = await core.handleRespondCtvRequest(env, 'sa', sales, {
    requestId: 'ORD_OLD_01',
    publicReply: 'Chào anh/chị, Melia còn hạng hạng phòng Deluxe.',
    availabilityOutcome: 'available',
    keepInProgress: true
  }, config, mock.fetcher, {});
  assert.equal(resGoodReply.status, 200);
  const goodReplyJson = await resGoodReply.json();
  assert.equal(goodReplyJson.status, 'Đang xử lý');
  assert.ok(!/hạng\s+hạng\s+phòng/i.test(goodReplyJson.publicReplies[0].body));

  // 4. Convert orderDraft allocates TIMESBK on Save, blocks HT/BS, and prevents 2nd booking (409 ALREADY_CONVERTED)
  await assert.rejects(
    () => core.handleConvertCtvRequest(env, 'sa', sales, { requestId: 'TT-0001', orderDraft: { totalReceivable: 1000000 } }, config, mock.fetcher, {}),
    (err) => err.status === 400 && err.code === 'SUPPORT_REQUEST_NO_BOOKING'
  );

  const resConv = await core.handleConvertCtvRequest(env, 'sa', sales, {
    requestId: 'ORD_OLD_01',
    orderDraft: { guestRepName: 'Nguyễn Văn A', totalReceivable: 5500000 }
  }, config, mock.fetcher, {});
  assert.equal(resConv.status, 201);
  const convJson = await resConv.json();
  assert.match(convJson.orderCode, /^TIMESBK\d+/);
  assert.equal(mock.store.get('ops_pilot_ctv_requests/ORD_OLD_01').linkedOrderCode, convJson.orderCode);

  await assert.rejects(
    () => core.handleConvertCtvRequest(env, 'sa', sales, { requestId: 'ORD_OLD_01', orderDraft: { totalReceivable: 5500000 } }, config, mock.fetcher, {}),
    (err) => err.status === 409 && err.code === 'ALREADY_CONVERTED'
  );
});

test('W0 [7/8] loyaltyCore.js & supplierNetV4Engine.js: 2027 benefit table note (non-retroactive 2026) & 76-col RBAC parity', async () => {
  const loyalty = await loadModule('functions/_lib/loyaltyCore.js');
  const netV4 = await loadModule('functions/_lib/supplierNetV4Engine.js');

  // Pre-2027 date (2026-12-28): calculation stays LEGACY_2026, display table exposes 2027 directly + effectiveNote
  const dec2026Ms = Date.parse('2026-12-28T05:00:00Z');
  const table2027 = loyalty.resolveLoyaltyBenefitTable2027({}, dec2026Ms);
  assert.equal(table2027.effectiveNote, 'Áp dụng từ 01/01/2027, không thay đổi hồi tố điểm 2026');
  assert.equal(table2027.outsideWebFlag, 'outside_web');
  assert.equal(table2027.outsideWebPointsPerNight, 1);
  assert.equal(table2027.activeSchedule, 'LEGACY_2026');
  assert.equal(table2027.tiers.find((t) => t.key === 'SILVER').minPoints, 0);
  assert.equal(table2027.tiers.find((t) => t.key === 'GOLD').minPoints, 200);
  assert.equal(table2027.tiers.find((t) => t.key === 'DIAMOND').minPoints, 1000);
  assert.equal(table2027.tiers.find((t) => t.key === 'GOLD').birthdayVoucherVnd, 100000);
  assert.equal(table2027.tiers.find((t) => t.key === 'DIAMOND').birthdayVoucherVnd, 200000);
  assert.equal(table2027.tiers.find((t) => t.key === 'PLATINUM').locked, true);
  // 2026 calculation tiers untouched (non-retroactive!)
  assert.equal(table2027.activeCalculationTiers.find((t) => t.key === 'GOLD').minPoints, 100);

  // supplierNetV4Engine accepts BOTH 75-col & 76-col rbacSource
  const prod76 = {
    rbacSource: 'phan_quyen_76col_a_bx',
    canEditPriceMapping: true,
    permissions: { K: true, AX: true, canEditPriceMapping: true }
  };
  const sales76 = {
    rbacSource: 'phan_quyen_76col_a_bx',
    canCreateEditOrder: true,
    permissions: { canCreateEditOrder: true }
  };
  assert.equal(netV4.canManageSupplierNetV4(prod76), true);
  assert.equal(netV4.canManageSupplierNetV4(sales76), false);
  assert.equal(netV4.canLookupOrderNetForSales(sales76), true);
});

test('W0 [8/8] src/utils/OpsClient.js: Frozen inline editor contract & all Thẻ 31 Wave 0 client methods', async () => {
  const { OpsClient, INLINE_ORDER_EDITOR_CONTRACT_VER, OPS_INLINE_EDITOR_CONTRACT } = await loadModule('src/utils/OpsClient.js');

  assert.equal(INLINE_ORDER_EDITOR_CONTRACT_VER, 't31.v1');
  assert.equal(OPS_INLINE_EDITOR_CONTRACT.exportName, 'mountOpsOrderDetailInlineEditor');

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'fake-jwt-token',
    transport: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await client.acceptVatInvoice('VAT-01', { expectedLockVersion: 1 });
  await client.returnVatInvoice('VAT-01', { reason: 'Thiếu địa chỉ', expectedLockVersion: 2 });
  await client.requestVatInvoice({ orderCode: 'TIMESBK0126', taxCode: '0101234567', lockVersion: 2 });
  await client.completeCrmCareLog('K0001', 'LOG01', { note: 'Đã gọi' });
  await client.rescheduleCrmCareLog('K0001', 'LOG01', { nextDate: '2027-01-05' });
  await client.backfillCrmLive({ dryRun: true, chunkSize: 15 });
  await client.getCrmNearMatchSuggestions({ limit: 50 });
  await client.getCtvReplyTemplates();
  await client.saveCtvReplyTemplates({ available: 'A', sold_out: 'B', changed: 'C' });
  await client.saveBookingFromCtvRequest('GIA0001', { guestRepName: 'Anh B', totalReceivable: 3000000 });
  await client.backfillCtvRequestShortCodes({ dryRun: true, chunkSize: 15 });

  assert.deepEqual(calls.map((c) => `${c.url}:${c.body.action}`), [
    '/api/ops-invoices:accept_invoice_request',
    '/api/ops-invoices:return_invoice_request',
    '/api/ops-invoices:request',
    '/api/ops-customers:complete_care_log',
    '/api/ops-customers:reschedule_care_log',
    '/api/ops-customers:crm_backfill_live',
    '/api/ops-customers:crm_near_match_suggestions',
    '/api/ops-orders:get_ctv_reply_templates',
    '/api/ops-orders:save_ctv_reply_templates',
    '/api/ops-orders:convert_ctv_request',
    '/api/ops-orders:backfill_ctv_request_short_codes'
  ]);
  assert.equal(calls[2].body.lockVersion, 2);
  assert.equal(calls[2].body.expectedLockVersion, 2);
  assert.equal(calls[9].body.orderDraft.guestRepName, 'Anh B');
  assert.ok(calls[9].body.idempotencyKey);
});
