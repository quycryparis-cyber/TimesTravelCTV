'use strict';

/**
 * Times Travel CTV v6.11.97 (worker-ncc-fin)
 * Verification Suite for Mục 9 (Sản lượng NCC 6->11 đêm), Mục 7 (Lỗ/lãi & 4 Quỹ dự phòng 240tr/năm +
 * cảnh báo thiếu lương/BH + phân bổ trả trước + sao kê cột AJ), and Mục 4 (tách Thu chờ / Chi chờ ở
 * ops-reports.js & OpsFinanceHubView.js).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function makeRsa(kid = 'kid-v61197-ncc-fin') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeRsa();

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

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ...extra
  };
}

function makeMockPlatform(edgeAuth, { sheetValues = null } = {}) {
  const docs = new Map();
  let txSeq = 1;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2027-01-15T00:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (sheetValues) {
        return new Response(JSON.stringify({ values: sheetValues }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx-${txSeq++}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((fullName) => {
        const p = relPath(fullName);
        if (docs.has(p)) return { found: toPayload(p, docs.get(p)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const p = relPath(w.update.name);
          const decoded = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} });
          if (w.updateMask?.fieldPaths?.length && docs.has(p)) {
            docs.set(p, { ...docs.get(p), ...decoded });
          } else {
            docs.set(p, decoded);
          }
        } else if (w.delete) {
          docs.delete(relPath(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2027-01-15T00:00:00Z' })) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const colId = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${colId}/`)) {
          out.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const docPrefix = '/databases/(default)/documents/';
    const dIdx = url.indexOf(docPrefix);
    if (dIdx >= 0) {
      const after = decodeURIComponent(url.slice(dIdx + docPrefix.length).split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const col = parts[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`) && k.slice(col.length + 1).indexOf('/') === -1) {
            documents.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (method === 'GET' && parts.length >= 2) {
        const p = parts.join('/');
        if (!docs.has(p)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(p, docs.get(p))), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (method === 'PATCH' && parts.length >= 2) {
        const p = parts.join('/');
        const body = JSON.parse(init.body || '{}');
        const decoded = edgeAuth.parseFirestoreDoc({ fields: body.fields || {} });
        docs.set(p, { ...(docs.get(p) || {}), ...decoded });
        return new Response(JSON.stringify(toPayload(p, docs.get(p))), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url }), { status: 404 });
  };

  return {
    docs,
    setDoc: (p, data) => docs.set(p, data),
    getDoc: (p) => docs.get(p),
    fetcher
  };
}

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 900 });
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevEvent = globalThis.Event;
    const prevCustomEvent = globalThis.CustomEvent;
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.Event = win.Event;
    globalThis.CustomEvent = win.CustomEvent;
    try {
      await fn(win, win.document);
    } finally {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.Event = prevEvent;
      globalThis.CustomEvent = prevCustomEvent;
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

const ACTOR_FOUNDER = {
  email: 'book.timestravel@gmail.com',
  name: 'Mai Khánh Linh',
  staffId: 'NV001',
  staffRole: 'super_admin',
  isSuperAdmin: true,
  isFounder: true,
  isFounderViewer: true,
  canSeeActualPaid: true,
  canMutateFinanceVouchers: false
};

// ============================================================================
// TC01: MỤC 9 — Sản lượng NCC 6->11 (real draft_unsent) + pending_approval (2) - cancelled (3) = 13
// ============================================================================
test('v6.11.97 [TC01] Mục 9 Sản lượng NCC: 4+2 sent + 1+3+1 real draft_unsent = 11, +2 cancelRequestStatus=pending_approval, -3 cancelled = 13', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const asOfDate = '2027-01-15';

  // 1. First verify the exact 5 orders from Mrs. Linh's report: 4 (Empyrean) + 2 (Alba) + 1 (0327 Secret) + 3 (0527 KOI) + 1 (0627 Hoiana) = 11!
  const fiveOrders = [
    { orderCode: 'TIMESBK0127', status: 'confirmed', checkIn: '2027-01-05', checkOut: '2027-01-09' },
    { orderCode: 'TIMESBK0227', status: 'waiting_supplier', checkIn: '2027-01-10', checkOut: '2027-01-12' },
    { orderCode: 'TIMESBK0327', status: 'draft_unsent', checkIn: '2027-02-01', checkOut: '2027-02-02' },
    { orderCode: 'TIMESBK0527', status: 'draft_unsent', checkIn: '2027-02-10', checkOut: '2027-02-13' },
    { orderCode: 'TIMESBK0627', status: 'draft_unsent', checkIn: '2027-02-15', checkOut: '2027-02-16' }
  ];
  const fiveItems = new Map([
    ['TIMESBK0127', [{ serviceType: 'hotel', itemStatus: 'confirmed', supplierCode: 'EMPYREAN', supplierName: 'Empyrean Nha Trang', roomsCount: 1, checkIn: '2027-01-05', checkOut: '2027-01-09' }]],
    ['TIMESBK0227', [{ serviceType: 'resort', itemStatus: 'waiting_supplier', supplierCode: 'ALBA', supplierName: 'Alba Wellness Valley', roomsCount: 1, checkIn: '2027-01-10', checkOut: '2027-01-12' }]],
    ['TIMESBK0327', [{ serviceType: 'resort', itemStatus: 'draft_unsent', supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', roomsCount: 1, checkIn: '2027-02-01', checkOut: '2027-02-02' }]],
    ['TIMESBK0527', [{ serviceType: 'resort', itemStatus: 'draft_unsent', supplierCode: 'KOI', supplierName: 'KOI Resort & Residence', roomsCount: 1, checkIn: '2027-02-10', checkOut: '2027-02-13' }]],
    ['TIMESBK0627', [{ serviceType: 'resort', itemStatus: 'draft_unsent', supplierCode: 'HOIANA', supplierName: 'Hoiana Resort & Golf', roomsCount: 1, checkIn: '2027-02-15', checkOut: '2027-02-16' }]]
  ]);
  const agg5 = finSchema.aggregateHotelRoomNightsByMonth(fiveOrders, fiveItems, { yearFilter: '2027', asOfDate });
  assert.equal(agg5.totalSoldRoomNights, 11, '4 + 2 (sent) + 1 (0327 Secret) + 3 (0527 KOI) + 1 (0627 Hoiana) MUST equal 11!');
  assert.equal(agg5.rows.find((r) => r.supplierCode === 'SECRET')?.soldRoomNights, 1);
  assert.equal(agg5.rows.find((r) => r.supplierCode === 'KOI')?.soldRoomNights, 3);
  assert.equal(agg5.rows.find((r) => r.supplierCode === 'HOIANA')?.soldRoomNights, 1);

  // 2. Now add 1 cancelRequestStatus='pending_approval' (2 nights kept) + 1 cancelled (3 nights excluded) + 1 true draft (4 nights excluded) => 13!
  const allOrders = [
    ...fiveOrders,
    {
      orderCode: 'TIMESBK0727',
      status: 'confirmed',
      hasPendingCancelRequest: true,
      cancelRequestStatus: 'pending_approval',
      checkIn: '2027-03-01',
      checkOut: '2027-03-03'
    },
    {
      orderCode: 'TIMESBK0827',
      status: 'cancelled',
      checkIn: '2027-03-05',
      checkOut: '2027-03-08'
    },
    {
      orderCode: 'TIMESBK0927',
      status: 'draft',
      isDraft: true,
      checkIn: '2027-03-10',
      checkOut: '2027-03-14'
    }
  ];
  const allItems = new Map([
    ...fiveItems.entries(),
    ['TIMESBK0727', [{ serviceType: 'hotel', itemStatus: 'confirmed', cancelRequested: true, cancelRequestStatus: 'pending_approval', supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', roomsCount: 1, checkIn: '2027-03-01', checkOut: '2027-03-03' }]],
    ['TIMESBK0827', [{ serviceType: 'hotel', itemStatus: 'cancelled', supplierCode: 'KOI', supplierName: 'KOI Resort & Residence', roomsCount: 1, checkIn: '2027-03-05', checkOut: '2027-03-08' }]],
    ['TIMESBK0927', [{ serviceType: 'hotel', itemStatus: 'draft', supplierCode: 'HOIANA', supplierName: 'Hoiana Resort & Golf', roomsCount: 1, checkIn: '2027-03-10', checkOut: '2027-03-14' }]]
  ]);

  const aggAll = finSchema.aggregateHotelRoomNightsByMonth(allOrders, allItems, { yearFilter: '2027', asOfDate });
  assert.equal(aggAll.totalSoldRoomNights, 13, '11 + 2 (pending_approval) - 3 (cancelled) - 4 (draft) = 13');
  const secretAgg = aggAll.rows.find((r) => r.supplierCode === 'SECRET');
  assert.equal(secretAgg.soldRoomNights, 3, 'SECRET = 1 (draft_unsent) + 2 (pending_approval)');
  assert.equal(secretAgg.pendingCancelRoomNights, 2, 'pendingCancelRoomNights tracks cancelRequestStatus=pending_approval accurately');

  // 3. Full HTTP endpoint `POST /api/ops-reports { action: 'hotel_room_nights' }`
  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    role: 'super_admin',
    isSuperAdmin: true,
    isFounder: true,
    active: true
  });
  plat.setDoc('ops_system_config/global', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  for (const o of allOrders) {
    plat.setDoc(`ops_orders/${o.orderCode}`, { ...o, dataEnv: 'pilot', branchCode: 'VPĐN', itemCount: 1 });
    const its = allItems.get(o.orderCode) || [];
    its.forEach((it, idx) => {
      plat.setDoc(`ops_order_items/${o.orderCode}_i${idx + 1}`, { ...it, orderCode: o.orderCode, dataEnv: 'pilot' });
    });
  }

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = plat.fetcher;
  try {
    const res = await reportsMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
        body: JSON.stringify({ action: 'hotel_room_nights', dataEnv: 'pilot', year: '2027', asOfDate })
      }),
      env: makeEnv()
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.totalSoldRoomNights, 13, 'HTTP hotel_room_nights MUST return 13 sold room-nights');
    assert.equal(json.rows.find((r) => r.supplierCode === 'SECRET')?.pendingCancelRoomNights, 2);
    assert.equal(json.rows.find((r) => r.supplierCode === 'KOI')?.soldRoomNights, 3);
    assert.equal(json.rows.find((r) => r.supplierCode === 'HOIANA')?.soldRoomNights, 1);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// TC02: MỤC 7a — 4 Quỹ dự phòng 240tr/năm read-through => 20tr/tháng in handleUnifiedSummaryReport
// ============================================================================
test('v6.11.97 [TC02] Mục 7a Reserve Fund Read-Through: 4 quỹ 240tr/năm từ Sheet C5:C9 => Trích dự phòng 20.000.000đ/tháng dù chưa lưu Firestore', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const rfEngine = await importEsm('functions', '_lib', 'reserveFund2027Engine.js');

  rfEngine.clearReserveFund2027CacheForTest();

  // Sheet QUỸ DỰ PHÒNG!C5:C9: 120M + 24M + 60M + 36M + empty = 240M/yr -> 20M/month
  const plat = makeMockPlatform(edgeAuth, {
    sheetValues: [[120000000], [24000000], [60000000], [36000000], ['']]
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    role: 'super_admin',
    isSuperAdmin: true,
    isFounder: true,
    active: true
  });
  plat.setDoc('ops_system_config/global', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  // Intentionally ZERO ops_reserve_funds_2027 and ZERO reserve_fund_2027_pilot docs!
  plat.setDoc('ops_orders/TIMESBK-RF240', {
    orderCode: 'TIMESBK-RF240',
    dataEnv: 'pilot',
    status: 'confirmed',
    bookingDate: '2027-01-05',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    branchCode: 'VPĐN',
    totalReceivable: 100000000,
    totalNet: 60000000,
    totalPayable: 60000000
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = plat.fetcher;
  try {
    const res = await reportsMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
        body: JSON.stringify({
          action: 'unified_summary_report',
          dataEnv: 'pilot',
          periodType: 'month',
          periodKey: '2027-01',
          mode: 'compare',
          forceRefresh: true
        })
      }),
      env: makeEnv()
    });
    assert.equal(res.status, 200);
    const rep = await res.json();
    assert.equal(rep.ok, true);
    assert.equal(rep.reserveFundLink.managementAccrualVnd, 20000000, '4 quỹ 240tr/năm read-through => 20.000.000đ/tháng');
    assert.equal(rep.reserveFundLink.configuredFundsCount, 4);
    assert.equal(rep.reserveFundLink.unconfiguredFundsCount, 1);
    const g7 = rep.groups.find((g) => g.id === 'GROUP_VII_COMPANY_NET_PL');
    assert.equal(g7.preRows[0].projected.TOTAL, 20000000, 'Trích dự phòng preRow MUST show 20.000.000đ');
    assert.equal(g7.projected.TOTAL, 40000000 - 20000000, 'VII. Lỗ/Lãi dự kiến = 40M - 20M = 20M');
  } finally {
    globalThis.fetch = prevFetch;
    rfEngine.clearReserveFund2027CacheForTest();
  }
});

// ============================================================================
// TC03: MỤC 7b/c/d — MISSING_PAYROLL_DATA, 0% Double-Deduction, Prepaid 12M/12m & BankTx AJ Unlinked
// ============================================================================
test('v6.11.97 [TC03] Mục 7b/c/d: MISSING_PAYROLL_DATA when closedRunsCount===0, RF actual 5M 1x + bankTx AJ 3M 1x, Prepaid 12M/12m => T1 OpEx 1M & Cashflow 12M', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const orders = [
    {
      orderCode: 'ORD-MAIN',
      status: 'confirmed',
      bookingDate: '2027-01-03',
      checkIn: '2027-01-06',
      checkOut: '2027-01-08',
      branchCode: 'VPĐN',
      totalReceivable: 100000000,
      totalNet: 60000000,
      totalPayable: 60000000
    },
    {
      orderCode: 'ORD-NO-NET',
      status: 'confirmed',
      bookingDate: '2027-01-10',
      checkIn: '2027-01-18',
      checkOut: '2027-01-20',
      branchCode: 'VPHN',
      totalReceivable: 20000000,
      totalNet: 0,
      netMissingCount: 1,
      orderProfit: null
    }
  ];

  const vouchers = [
    {
      voucherId: 'PT-ORD-1',
      voucherType: 'PT',
      direction: 'IN',
      orderCode: 'ORD-MAIN',
      branchCode: 'VPĐN',
      amount: 100000000,
      statementDate: '2027-01-04',
      accountGroup: 'COMPANY_BANK',
      isReconciled: true,
      isVerified: true
    },
    {
      voucherId: 'PC-SUP-1',
      voucherType: 'PC',
      direction: 'OUT',
      orderCode: 'ORD-MAIN',
      branchCode: 'VPĐN',
      amount: 60000000,
      actualPaidVnd: 60000000,
      status: 'paid',
      isPaid: true,
      isReconciled: true,
      isVerified: true,
      linkedBankTxId: 'GD_SUP_1',
      statementDate: '2027-01-05',
      accountGroup: 'COMPANY_BANK',
      category30: 'THANH_TOAN_NCC'
    },
    // PC Reserve Fund 5,000,000đ linked to GD_DP_LINKED
    {
      voucherId: 'PC-DP-5M',
      voucherNo: 'PC-DP-5M',
      voucherType: 'PC',
      direction: 'OUT',
      reconcileCategory30: 'QUY_DU_PHONG',
      reserveFundCode: 'DP-DULICH',
      branchCode: 'HQ',
      amount: 5000000,
      actualPaidVnd: 5000000,
      status: 'paid',
      isPaid: true,
      isReconciled: true,
      isVerified: true,
      linkedBankTxId: 'GD_DP_LINKED',
      statementDate: '2027-01-12',
      accountGroup: 'COMPANY_BANK'
    },
    // Prepaid 12,000,000đ paid in 2027-01, allocated 1,000,000đ/month across 12 months
    {
      voucherId: 'PC-RENT-12M',
      voucherNo: 'PC-RENT-12M',
      voucherType: 'PC',
      direction: 'OUT',
      voucherScope: 'operating_expense',
      opexGroup: 'OPEX_OFFICE',
      reconcileCategory30: 'THUE_VAN_PHONG',
      branchCode: 'HQ',
      amount: 12000000,
      actualPaidVnd: 12000000,
      status: 'paid',
      isPaid: true,
      isReconciled: true,
      isVerified: true,
      linkedBankTxId: 'GD_RENT_12M',
      statementDate: '2027-01-05',
      benefitMonth: '2027-01',
      accountGroup: 'COMPANY_BANK',
      allocationSchedule: Array.from({ length: 12 }, (_, idx) => ({
        periodIndex: idx + 1,
        ym: `2027-${String(idx + 1).padStart(2, '0')}`,
        amount: 1000000
      }))
    }
  ];

  const bankTransactions = [
    // Duplicate bankTx matching PC-DP-5M via txId -> MUST NOT double-count!
    {
      id: 'GD_DP_LINKED',
      txId: 'GD_DP_LINKED',
      direction: 'OUT',
      amount: 5000000,
      statementDate: '2027-01-12',
      branchCode: 'HQ',
      accountGroup: 'COMPANY_BANK',
      reserveFundCode: 'DP-DULICH',
      status: 'matched'
    },
    // Unlinked bankTx with col AJ (reserveFundCode='DP-YEP') and NO PC in VOUCHERS_CASH -> MUST count ONCE (3M)!
    {
      id: 'GD_DP_AJ_ONLY',
      txId: 'GD_DP_AJ_ONLY',
      direction: 'OUT',
      amount: 3000000,
      statementDate: '2027-01-18',
      branchCode: 'HQ',
      accountGroup: 'COMPANY_BANK',
      reserveFundCode: 'DP-YEP',
      status: 'confirmed',
      description: 'Chi YEP trực tiếp sao kê cột AJ'
    }
  ];

  const repT1 = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders,
    vouchers,
    bankTransactions,
    reserveFundBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 24000000, 'DP-THUONG': 60000000, 'DP-PHUCLOI': 36000000 },
    payrollRuns: [],
    payrollObligations: []
  });

  // 1. MISSING_PAYROLL_DATA emitted even when draftRunsCount === 0!
  assert.equal(repT1.payrollSummary.closedRunsCount, 0);
  assert.equal(repT1.payrollSummary.draftRunsCount, 0);
  assert.equal(repT1.payrollSummary.hasMissingPayrollData, true);
  assert.equal(repT1.projectedStatus.hasMissingPayrollData, true);
  assert.equal(repT1.dataChecks.hasMissingPayrollData, true);
  assert.ok(
    repT1.dataChecks.warnings.some((w) => w.code === 'MISSING_PAYROLL_DATA'),
    'MISSING_PAYROLL_DATA warning MUST be emitted when closedRunsCount === 0'
  );
  assert.equal(
    repT1.projectedStatus.note,
    'Tạm tính · còn 1 đơn Chờ NET · Thiếu dữ liệu lương/BH',
    'projectedStatus.note MUST include both Chờ NET & Thiếu dữ liệu lương/BH'
  );

  // 2. Prepaid 12M / 12 months => T1 Projected OpEx = 1M (g2TotalProj = 60M NET + 1M = 61M), Cashflow T1 includes full 12M!
  const g2 = repT1.groups.find((g) => g.id === 'GROUP_II_COSTS');
  assert.equal(g2.projected.TOTAL, 60000000 + 1000000, 'T1 chi phí kỳ Dự kiến = 60M NET + 1M phân bổ (KHÔNG phải 12M)');
  assert.equal(g2.actual.TOTAL, 60000000 + 12000000, 'T1 Đã chi thực tế theo sao kê = 60M + 12M = 72M');
  assert.equal(repT1.expensePeriodSummary.prepaidAllocatedTotalVnd, 1000000);

  // 3. Reserve Fund Actual = 5M (from PC, 0 dup with GD_DP_LINKED) + 3M (from unlinked bankTx col AJ) = 8M ONCE!
  assert.equal(repT1.reserveFundLink.managementAccrualVnd, 20000000);
  assert.equal(repT1.reserveFundLink.actualReserveOutVnd, 8000000, '5M PC (0 trùng GD_DP_LINKED) + 3M bankTx cột AJ = 8M');
  assert.equal(repT1.reserveFundLink.actualReserveNetVnd, 8000000);
  assert.equal(repT1.dataChecks.unallocatedBankTxCount, 0, 'bankTx cột AJ đã gắn mã quỹ DP không bị tính là chưa phân bổ');
  // Cashflow out = 60M (NCC) + 12M (prepaid rent paid in T1) + 5M (PC DP) + 3M (bankTx AJ DP) = 80M (0 double-count!)
  assert.equal(repT1.cashflowByAccount.total.outVnd, 80000000, 'Cashflow out T1 = 60M + 12M + 5M + 3M = 80M (0 trừ đôi)');
  assert.equal(repT1.reserveFundLink.additionalCashflowReserveDeltaVnd, 0);

  // 4. Group VII P&L:
  //    Projected = 40M (booking) - 1M (prepaid T1) - 20M (Trích DP) = 19M
  //    Actual    = 40M (booking) - 12M (paid opex T1) - 8M (Thực chi quỹ DP 1 lần!) = 20M
  const g7 = repT1.groups.find((g) => g.id === 'GROUP_VII_COMPANY_NET_PL');
  assert.equal(g7.projected.TOTAL, 40000000 - 1000000 - 20000000, 'VII Dự kiến = 40M - 1M phân bổ - 20M Trích DP = 19M');
  assert.equal(g7.actual.TOTAL, 40000000 - 12000000 - 8000000, 'VII Thực tế = 40M - 12M - 8M quỹ DP (đúng 1 lần) = 20M');

  // 5. Verify T2 (2027-02) for the same prepaid 12M PC: OpEx T2 = 1M, Cashflow T2 = 0!
  const repT2 = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-02',
    office: 'ALL',
    mode: 'compare',
    orders: [],
    vouchers: [vouchers[3]], // only PC-RENT-12M paid in Jan
    bankTransactions: []
  });
  const g2T2 = repT2.groups.find((g) => g.id === 'GROUP_II_COSTS');
  assert.equal(repT2.hasData, true);
  assert.equal(g2T2.projected.TOTAL, 1000000, 'T2 chi phí phân bổ trả trước = 1.000.000đ');
  assert.equal(repT2.cashflowByAccount.total.outVnd, 0, 'T2 dòng tiền chi = 0đ (tiền đã chi từ T1)');

  // 6. Verify when a closed payroll run exists, MISSING_PAYROLL_DATA is NOT emitted!
  const repWithPayroll = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [orders[0]],
    vouchers: [vouchers[0], vouchers[1]],
    payrollRuns: [{
      docId: 'pilot__2027-01',
      ym: '2027-01',
      status: 'CLOSED',
      totals: { grossSalaryJ: 15000000, companyInsuranceExpense: 2000000, employeeInsuranceK: 1500000, netPayM: 13500000 },
      rows: [{ staffId: 'NV005', costCenterOffice: 'HQ', grossSalaryJ: 15000000, companyInsuranceExpense: 2000000, employeeInsuranceK: 1500000, netPayM: 13500000 }]
    }]
  });
  assert.equal(repWithPayroll.payrollSummary.closedRunsCount, 1);
  assert.equal(repWithPayroll.payrollSummary.hasMissingPayrollData, false);
  assert.equal(repWithPayroll.projectedStatus.hasMissingPayrollData, false);
  assert.equal(repWithPayroll.dataChecks.warnings.some((w) => w.code === 'MISSING_PAYROLL_DATA'), false);
  assert.equal(repWithPayroll.projectedStatus.note, 'Tạm tính');
});

// ============================================================================
// TC04: MỤC 7e UI — OpsFinanceHubView Warnings Banner & Hiding Non-Mode Reserve Rows
// ============================================================================
test('v6.11.97 [TC04] Mục 7e UI: OpsFinanceHubView renders warnings banner (Chờ NET & Thiếu lương/BH) + hides non-mode reserve rows cleanly', withDom(1366, async (win, doc) => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const computedReport = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'projected',
    orders: [
      { orderCode: 'ORD-1', status: 'confirmed', bookingDate: '2027-01-03', checkIn: '2027-01-05', checkOut: '2027-01-07', branchCode: 'VPĐN', totalReceivable: 100000000, totalNet: 60000000, totalPayable: 60000000 },
      { orderCode: 'ORD-NET', status: 'confirmed', bookingDate: '2027-01-10', checkIn: '2027-01-15', checkOut: '2027-01-17', branchCode: 'VPHN', totalReceivable: 20000000, totalNet: 0, netMissingCount: 1, orderProfit: null }
    ],
    vouchers: [
      { voucherId: 'PC-DP', voucherType: 'PC', direction: 'OUT', reconcileCategory30: 'QUY_DU_PHONG', reserveFundCode: 'DP-DULICH', branchCode: 'HQ', amount: 5000000, actualPaidVnd: 5000000, status: 'paid', isPaid: true, isReconciled: true, isVerified: true, linkedBankTxId: 'GD_DP', statementDate: '2027-01-12', accountGroup: 'COMPANY_BANK' }
    ],
    reserveFundBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 24000000, 'DP-THUONG': 60000000, 'DP-PHUCLOI': 36000000 }
  });

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async (q) => ({ ...computedReport, mode: q?.mode || 'projected' })
    }
  }, { section: 'reports', subTab: 'unified_summary', mode: 'projected', periodType: 'month', periodKey: '2027-01' });
  await tick(60);

  // 1. Warnings banner renders right at top with MISSING_NET & MISSING_PAYROLL_DATA
  const banner = host.querySelector('[data-unified-warnings-banner="true"]');
  assert.ok(banner, 'Warnings banner MUST render at top of Báo cáo tổng hợp');
  assert.ok(banner.querySelector('[data-unified-warning-code="MISSING_NET"]'), 'Banner must show MISSING_NET warning');
  assert.ok(banner.querySelector('[data-unified-warning-code="MISSING_PAYROLL_DATA"]'), 'Banner must show MISSING_PAYROLL_DATA warning');
  assert.ok(banner.textContent.includes('Thiếu dữ liệu lương/BH'), 'Banner text must mention Thiếu dữ liệu lương/BH');

  const projBadge = host.querySelector('[data-unified-projected-note="true"]');
  assert.ok(projBadge && projBadge.textContent.includes('Thiếu dữ liệu lương/BH'), 'Projected badge must include Thiếu dữ liệu lương/BH');

  // 2. Projected mode: shows Trích dự phòng, HIDES Thực chi quỹ DP (both Desktop & Mobile)!
  assert.ok(host.querySelector('[data-unified-desktop-table="true"] [data-unified-subrow="reserve_fund_accrual"]'), 'Projected Desktop shows Trích dự phòng');
  assert.equal(host.querySelector('[data-unified-desktop-table="true"] [data-unified-subrow="reserve_fund_actual_spend"]'), null, 'Projected Desktop MUST hide Thực chi quỹ DP');
  assert.ok(host.querySelector('[data-unified-mobile-list="true"] [data-unified-mobile-subrow="reserve_fund_accrual"]'), 'Projected Mobile shows Trích dự phòng');
  assert.equal(host.querySelector('[data-unified-mobile-list="true"] [data-unified-mobile-subrow="reserve_fund_actual_spend"]'), null, 'Projected Mobile MUST hide Thực chi quỹ DP');

  // 3. Switch to Actual mode: shows Thực chi quỹ DP, HIDES Trích dự phòng (both Desktop & Mobile)!
  host.querySelector('[data-unified-mode-btn="actual"]').click();
  await tick(60);
  assert.equal(host.querySelector('[data-unified-desktop-table="true"] [data-unified-subrow="reserve_fund_accrual"]'), null, 'Actual Desktop MUST hide Trích dự phòng');
  assert.ok(host.querySelector('[data-unified-desktop-table="true"] [data-unified-subrow="reserve_fund_actual_spend"]'), 'Actual Desktop shows Thực chi quỹ DP');
  assert.equal(host.querySelector('[data-unified-mobile-list="true"] [data-unified-mobile-subrow="reserve_fund_accrual"]'), null, 'Actual Mobile MUST hide Trích dự phòng');
  assert.ok(host.querySelector('[data-unified-mobile-list="true"] [data-unified-mobile-subrow="reserve_fund_actual_spend"]'), 'Actual Mobile shows Thực chi quỹ DP');

  // 4. Switch to Compare mode: shows BOTH Trích dự phòng & Thực chi quỹ DP!
  host.querySelector('[data-unified-mode-btn="compare"]').click();
  await tick(60);
  assert.ok(host.querySelector('[data-unified-desktop-table="true"] [data-unified-subrow="reserve_fund_accrual"]'), 'Compare Desktop shows Trích dự phòng');
  assert.ok(host.querySelector('[data-unified-desktop-table="true"] [data-unified-subrow="reserve_fund_actual_spend"]'), 'Compare Desktop shows Thực chi quỹ DP');

  cleanup();
  host.remove();
}));

// ============================================================================
// TC05: MỤC 4 — ops-reports.js & OpsFinanceHubView.js Separate Pending IN vs Pending OUT
// ============================================================================
test('v6.11.97 [TC05] Mục 4: ops-reports.js splits unallocatedConfirmedIn/Out counts & amounts; OpsFinanceHubView separates Thu chờ vs Chi chờ with legacy fallback', withDom(1366, async (win, doc) => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  // 1. Backend ops-reports.js (action: 'finance_dashboard') separates unallocatedConfirmedInCount/Amount vs OutCount/Amount
  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    role: 'super_admin',
    isSuperAdmin: true,
    isFounder: true,
    active: true
  });
  plat.setDoc('ops_system_config/global', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  // 4 IN bankTxs totaling 24,890,000đ
  const inAmts = [10000000, 5000000, 5890000, 4000000];
  inAmts.forEach((amt, i) => {
    plat.setDoc(`ops_bank_transactions/GD_IN_${i + 1}`, {
      txId: `GD_IN_${i + 1}`,
      dataEnv: 'pilot',
      direction: 'IN',
      status: 'confirmed',
      amount: amt,
      remainingAmount: amt,
      statementDate: '2027-01-10',
      fundAccountGroup: 'COMPANY_BANK'
    });
  });
  // 6 OUT bankTxs totaling 120,667,338đ
  const outAmts = [20000000, 20000000, 20000000, 20000000, 20000000, 20667338];
  outAmts.forEach((amt, i) => {
    plat.setDoc(`ops_bank_transactions/GD_OUT_${i + 1}`, {
      txId: `GD_OUT_${i + 1}`,
      dataEnv: 'pilot',
      direction: 'OUT',
      status: 'confirmed',
      amount: amt,
      remainingAmount: amt,
      statementDate: '2027-01-12',
      fundAccountGroup: 'COMPANY_BANK'
    });
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = plat.fetcher;
  try {
    const res = await reportsMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
        body: JSON.stringify({ action: 'finance_dashboard', dataEnv: 'pilot', periodType: 'month', year: 2027, month: 1 })
      }),
      env: makeEnv()
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.confirmedCashFlow.unallocatedConfirmedInCount, 4);
    assert.equal(json.confirmedCashFlow.unallocatedConfirmedInAmount, 24890000);
    assert.equal(json.confirmedCashFlow.unallocatedConfirmedOutCount, 6);
    assert.equal(json.confirmedCashFlow.unallocatedConfirmedOutAmount, 120667338);
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 2. Frontend OpsFinanceHubView normalizeHubSummary + Task Drawer with split payload
  const splitPayload = {
    ok: true,
    summary: {
      counts: {
        recheckOrdersCount: 1,
        pendingReceiptsCount: 2,
        pendingInGdCount: 2,
        pendingInGdAmount: 10000000,
        pendingInPtcCount: 2,
        pendingInPtcAmount: 14890000,
        pendingOutGdCount: 6,
        pendingOutGdAmount: 120667338,
        unallocatedTxCount: 8,
        reviewQueueCount: 0,
        pendingVatCount: 0,
        pendingCommissionCount: 0
      }
    }
  };
  const normSplit = hubMod.normalizeHubSummary(splitPayload);
  assert.equal(normSplit.hasSplitPendingInOut, true);
  assert.equal(normSplit.pendingInGdCount, 2);
  assert.equal(normSplit.pendingInPtcCount, 2);
  assert.equal(normSplit.pendingInTotalCount, 4);
  assert.equal(normSplit.pendingInAmount, 24890000);
  assert.equal(normSplit.pendingOutGdCount, 6);
  assert.equal(normSplit.pendingOutGdAmount, 120667338);

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);
  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      getFinanceHubSummary: async () => splitPayload,
      getUnifiedSummaryReport: async () => ({ ok: true, hasData: false, groups: [] })
    }
  }, { section: 'hub' });
  await tick(60);

  const tasksBtn = host.querySelector('.ops-ov-tasks-pill-desktop');
  assert.ok(tasksBtn, 'Desktop tasks pill must exist');
  tasksBtn.click();
  await tick(30);

  const drawer = host.querySelector('[data-finance-tasks-drawer="true"]');
  assert.ok(drawer, 'Tasks drawer must open');
  const rowIn = drawer.querySelector('[data-hub-task="pending_in"]');
  const rowOut = drawer.querySelector('[data-hub-task="pending_out"]');
  assert.ok(rowIn, 'Thu chờ đối soát row must render');
  assert.ok(rowOut, 'Chi chờ đối soát row must render');
  assert.ok(rowIn.textContent.includes('2 GD · 2 phiếu'), `Thu chờ must show GD & phiếu counts, got: ${rowIn.textContent}`);
  assert.ok(rowIn.textContent.includes('24.890.000') || rowIn.textContent.includes('24,890,000'), `Thu chờ must show 24,890,000, got: ${rowIn.textContent}`);
  assert.ok(rowOut.textContent.includes('6 GD'), `Chi chờ must show 6 GD, got: ${rowOut.textContent}`);
  assert.ok(rowOut.textContent.includes('120.667.338') || rowOut.textContent.includes('120,667,338'), `Chi chờ must show 120,667,338, got: ${rowOut.textContent}`);
  assert.equal(drawer.textContent.includes('145.557.338') || drawer.textContent.includes('145,557,338'), false, 'MUST NEVER merge IN + OUT into 145,557,338');

  cleanup();
  host.remove();

  // 3. Backward-compatible fallback when split fields are absent
  const legacyNorm = hubMod.normalizeHubSummary({
    counts: { pendingReceiptsCount: 3, unallocatedTxCount: 5, unallocatedAmount: 9000000 }
  });
  assert.equal(legacyNorm.hasSplitPendingInOut, false);
  assert.equal(legacyNorm.pendingReceiptsCount, 3);
  assert.equal(legacyNorm.unallocatedTxCount, 5);
  assert.equal(legacyNorm.unallocatedAmount, 9000000);

  // 4. Strict hygiene across all owned files
  const ownedFiles = [
    'functions/_lib/opsFinanceSchema.js',
    'functions/api/ops-reports.js',
    'src/views/ops/OpsFinanceHubView.js',
    'tests/v61197_ncc_nights_pnl_reserve.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN found in ${rel}`);
  }
}));
