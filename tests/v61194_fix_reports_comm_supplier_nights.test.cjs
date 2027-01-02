'use strict';

/**
 * Times Travel CTV v6.11.94 (worker w-reports-comm-ncc)
 * Comprehensive Verification Suite for Items #7, #8 & #9 from Mrs. Linh's v6.11.93 Feedback:
 *   TC01 (#7 Backend): Trích dự phòng & Thực chi quỹ dự phòng positioned STRICTLY BEFORE VII. Lỗ / Lãi công ty
 *                      in computeUnifiedSummaryReport (displayRows + g7.preRows), Dự kiến labeled "Tạm tính · còn X đơn Chờ NET",
 *                      V7 intact, 0% double-deduction, reserve fund dedup (1 code = 1 row) & actual spend mapping.
 *   TC02 (#7 UI):      OpsFinanceHubView renders Trích dự phòng BEFORE VII. Lỗ / Lãi công ty on Desktop, Mobile & XLSX,
 *                      and displays "Tạm tính · còn X đơn Chờ NET" clearly on Dự kiến headers, badges & footnote.
 *   TC03 (#8 Backend + UI): Commission policies join live ops_staff_profiles (PHÂN QUYỀN) by staffId
 *                      (NV021 Hoa Hồng Trang -> Sales Executive instead of stale 'manager'), preserve 100% of % / exceptions /
 *                      effectiveFrom / changeHistory, and render live role + history in OpsCommissionView.
 *   TC04 (#9 Backend): Supplier room-nights (aggregateHotelRoomNightsByMonth + handleHotelRoomNights) count IMMEDIATELY
 *                      on valid Sales save (TIMESBK0327 SECRET without CODE/confirmation/CO/payment & EMPYREAN combo/direct fields),
 *                      keep cancel_pending, exclude draft, subtract official cancelled/deleted, update on edit delta,
 *                      and separate soldRoomNights vs stayedRoomNights / actualStayedNights.
 *   TC05 (#9 UI + Hygiene): OpsFinanceHubView Sản lượng NCC tab displays Số đêm đã bán vs Số đêm thực ở cleanly,
 *                      and all 5 owned source files + this test pass strict hygiene (0 Emoji, 0 external CDN, 0 hardcoded 2026-12).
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

function makeRsa(kid = 'kid-v61194-worker') {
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

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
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
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2027-04-15T00:00:00Z' };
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2027-04-15T00:00:00Z' })) }), {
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
// TC01: MỤC #7 Backend — Trích dự phòng BEFORE VII. Lỗ / Lãi + Tạm tính & Chờ NET + Reserve Dedup
// ============================================================================
test('v6.11.94 [TC01] Item #7 Backend: Trích dự phòng strictly BEFORE VII. Lỗ / Lãi công ty, Tạm tính · còn X đơn Chờ NET, 0% double-deduction & 1-code-1-row reserve dedup', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const rep = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [
      {
        orderCode: 'TIMESBK-OK-01',
        status: 'confirmed',
        bookingDate: '2027-01-03',
        checkIn: '2027-01-08',
        checkOut: '2027-01-10',
        branchCode: 'VPĐN',
        totalReceivable: 100000000,
        totalNet: 60000000,
        totalPayable: 60000000
      },
      {
        orderCode: 'TIMESBK-WAITNET-01',
        status: 'confirmed',
        bookingDate: '2027-01-12',
        checkIn: '2027-01-20',
        checkOut: '2027-01-22',
        branchCode: 'VPHN',
        totalReceivable: 25000000,
        totalNet: 0,
        netMissingCount: 1,
        orderProfit: null
      },
      {
        orderCode: 'TIMESBK-WAITNET-02',
        status: 'confirmed',
        bookingDate: '2027-01-14',
        checkIn: '2027-01-25',
        checkOut: '2027-01-27',
        branchCode: 'VPPT',
        totalReceivable: 15000000,
        totalNet: null,
        netMissingCount: 1,
        orderProfit: null
      }
    ],
    vouchers: [
      {
        voucherId: 'PT-1',
        voucherType: 'PT',
        direction: 'IN',
        orderCode: 'TIMESBK-OK-01',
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
        orderCode: 'TIMESBK-OK-01',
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
      {
        voucherId: 'PC-DP-1',
        voucherNo: 'PC-DP-1',
        voucherType: 'PC',
        direction: 'OUT',
        reconcileCategory30: 'QUY_DU_PHONG',
        fundCode: 'DP-DULICH',
        branchCode: 'HQ',
        amount: 4000000,
        actualPaidVnd: 4000000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_DP_1',
        statementDate: '2027-01-12',
        accountGroup: 'COMPANY_BANK'
      }
    ],
    reserveFundBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 },
    reserveFunds: [
      { code: 'DP-DULICH', label: 'Du lịch nhân sự', annualBudget: 120000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-YEP', label: 'YEP / Tổng kết năm', annualBudget: 20000000, fromMonth: 1, toMonth: 12 }
    ]
  });

  // 1. Trích dự phòng & Thực chi quỹ dự phòng MUST appear STRICTLY BEFORE VII. Lỗ / Lãi công ty in displayRows!
  assert.ok(Array.isArray(rep.displayRows) && rep.displayRows.length > 0, 'displayRows must be emitted');
  const idxG6 = rep.displayRows.findIndex((r) => r.key === 'GROUP_VI_OTHER_COSTS');
  const idxAccrual = rep.displayRows.findIndex((r) => r.key === 'reserve_fund_accrual');
  const idxSpend = rep.displayRows.findIndex((r) => r.key === 'reserve_fund_actual_spend');
  const idxG7 = rep.displayRows.findIndex((r) => r.key === 'GROUP_VII_COMPANY_NET_PL');
  const idxVar = rep.displayRows.findIndex((r) => r.key === 'reserve_fund_variance');
  assert.ok(idxG6 >= 0 && idxAccrual > idxG6, 'Trích dự phòng must appear after VI. Chi phí khác');
  assert.ok(idxAccrual < idxG7, 'Trích dự phòng MUST appear STRICTLY BEFORE VII. Lỗ / Lãi công ty');
  assert.ok(idxSpend < idxG7, 'Thực chi quỹ dự phòng MUST appear STRICTLY BEFORE VII. Lỗ / Lãi công ty');
  assert.ok(idxVar > idxG7, 'Chênh lệch trích vs thực chi stays after VII. Lỗ / Lãi công ty');

  const g7 = rep.groups.find((g) => g.id === 'GROUP_VII_COMPANY_NET_PL');
  assert.equal(g7.preRows[0].key, 'reserve_fund_accrual');
  assert.equal(g7.preRows[0].placement, 'before_vii');
  assert.equal(g7.preRows[1].key, 'reserve_fund_actual_spend');
  assert.equal(g7.postRows[0].key, 'reserve_fund_variance');

  // 2. Dự kiến explicitly marks Tạm tính + số đơn Chờ NET (V5 = 2)
  assert.equal(rep.projectedStatus.isProvisional, true);
  assert.equal(rep.projectedStatus.label, 'Tạm tính');
  assert.equal(rep.projectedStatus.v5PendingCompletionCount, 2);
  assert.equal(rep.projectedStatus.note, 'Tạm tính · còn 2 đơn Chờ NET · Thiếu dữ liệu lương/BH');
  assert.equal(rep.projectedNote, 'Tạm tính · còn 2 đơn Chờ NET · Thiếu dữ liệu lương/BH');

  // 3. V7 identity preserved (V3=3, V4=0, V5=2 => V7=1) & 0% double-deduction
  assert.equal(rep.v3ToV10.total.v3, 3);
  assert.equal(rep.v3ToV10.total.v5, 2);
  assert.equal(rep.v3ToV10.total.v7, 1);
  assert.equal(g7.projected.TOTAL, 40000000 - 11666666);
  assert.equal(g7.actual.TOTAL, 40000000 - 4000000);
  assert.equal(rep.reserveFundLink.actualReserveOutVnd, 4000000, 'Voucher classified with fundCode DP-DULICH maps into reserve actual spend');

  // 4. Reserve fund API deduplicates duplicate DP-* docs (1 code = 1 row) & maps fundCode spend cleanly
  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    role: 'super_admin',
    isSuperAdmin: true,
    isFounder: true,
    active: true
  });
  plat.setDoc('ops_system_config/global', { activeDataEnv: 'live', financeLiveConfig: {} });
  // Duplicate doc for same code DP-DULICH (older v1 + newer v2) -> MUST dedup to 1 row!
  plat.setDoc('ops_reserve_funds_2027/live_2027_DP-DULICH_old', {
    dataEnv: 'live', year: 2027, code: 'DP-DULICH', label: 'Du lịch cũ', annualBudget: 60000000, fromMonth: 1, toMonth: 12, lockVersion: 1, updatedAt: '2027-01-01T00:00:00Z'
  });
  plat.setDoc('ops_reserve_funds_2027/live_2027_DP-DULICH', {
    dataEnv: 'live', year: 2027, code: 'DP-DULICH', label: 'Du lịch nhân sự', annualBudget: 120000000, fromMonth: 1, toMonth: 12, lockVersion: 2, updatedAt: '2027-01-05T00:00:00Z'
  });
  plat.setDoc('ops_vouchers_cash/PC-DP-LANANH', {
    dataEnv: 'live',
    voucherNo: 'PC-DP-LANANH',
    voucherType: 'PC',
    direction: 'OUT',
    reconcileCategory30: 'QUY_DU_PHONG',
    fundCode: 'DP-DULICH',
    amount: 5000000,
    statementDate: '2027-01-10',
    status: 'paid'
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = plat.fetcher;
  try {
    const res = await reportsMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
        body: JSON.stringify({ action: 'reserve_fund_2027', dataEnv: 'live', year: 2027, month: 1 })
      }),
      env: makeEnv()
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const duLichRows = body.items.filter((x) => x.code === 'DP-DULICH');
    assert.equal(duLichRows.length, 1, '1 mã quỹ chỉ có đúng 1 dòng (0 trùng subtotal)');
    assert.equal(duLichRows[0].annualBudget, 120000000);
    assert.equal(duLichRows[0].actualNetSpend, 5000000);
    assert.equal(duLichRows[0].remainingBudget, 115000000);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// TC02: MỤC #7 UI — OpsFinanceHubView DOM Order (Desktop + Mobile) & Tạm tính · Chờ NET
// ============================================================================
test('v6.11.94 [TC02] Item #7 UI: OpsFinanceHubView renders Trích dự phòng BEFORE VII. Lỗ / Lãi on Desktop & Mobile + displays Tạm tính · còn 2 đơn Chờ NET', withDom(1366, async (win, doc) => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const computedReport = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [
      { orderCode: 'ORD-OK', status: 'confirmed', bookingDate: '2027-01-03', checkIn: '2027-01-05', checkOut: '2027-01-07', branchCode: 'VPĐN', totalReceivable: 100000000, totalNet: 60000000, totalPayable: 60000000 },
      { orderCode: 'ORD-NET1', status: 'confirmed', bookingDate: '2027-01-10', checkIn: '2027-01-15', checkOut: '2027-01-17', branchCode: 'VPHN', totalReceivable: 20000000, totalNet: 0, netMissingCount: 1, orderProfit: null },
      { orderCode: 'ORD-NET2', status: 'confirmed', bookingDate: '2027-01-11', checkIn: '2027-01-18', checkOut: '2027-01-20', branchCode: 'VPPT', totalReceivable: 18000000, totalNet: null, netMissingCount: 1, orderProfit: null }
    ],
    vouchers: [
      { voucherId: 'PT-1', voucherType: 'PT', direction: 'IN', orderCode: 'ORD-OK', branchCode: 'VPĐN', amount: 100000000, statementDate: '2027-01-04', accountGroup: 'COMPANY_BANK', isReconciled: true, isVerified: true },
      { voucherId: 'PC-1', voucherType: 'PC', direction: 'OUT', orderCode: 'ORD-OK', branchCode: 'VPĐN', amount: 60000000, actualPaidVnd: 60000000, status: 'paid', isPaid: true, isReconciled: true, isVerified: true, linkedBankTxId: 'GD_1', statementDate: '2027-01-05', accountGroup: 'COMPANY_BANK', category30: 'THANH_TOAN_NCC' },
      { voucherId: 'PC-DP', voucherType: 'PC', direction: 'OUT', reconcileCategory30: 'QUY_DU_PHONG', reserveFundCode: 'DP-DULICH', branchCode: 'HQ', amount: 4000000, actualPaidVnd: 4000000, status: 'paid', isPaid: true, isReconciled: true, isVerified: true, linkedBankTxId: 'GD_DP', statementDate: '2027-01-12', accountGroup: 'COMPANY_BANK' }
    ],
    reserveFundBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 }
  });

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async () => computedReport
    }
  }, { section: 'reports', subTab: 'unified_summary', mode: 'compare', periodType: 'month', periodKey: '2027-01' });
  await tick(60);

  // 1. Desktop table DOM order: VI -> Trích dự phòng -> Thực chi quỹ dự phòng -> VII. Lỗ / Lãi công ty -> Chênh lệch
  const desktopRows = Array.from(host.querySelectorAll('[data-unified-desktop-table="true"] tbody tr'));
  const keys = desktopRows.map((tr) => tr.getAttribute('data-unified-group-row') || tr.getAttribute('data-unified-subrow'));
  const dG6 = keys.indexOf('GROUP_VI_OTHER_COSTS');
  const dAcc = keys.indexOf('reserve_fund_accrual');
  const dSpend = keys.indexOf('reserve_fund_actual_spend');
  const dG7 = keys.indexOf('GROUP_VII_COMPANY_NET_PL');
  const dVar = keys.indexOf('reserve_fund_variance');
  assert.ok(dG6 >= 0 && dAcc > dG6 && dAcc < dG7, `Desktop: Trích dự phòng (${dAcc}) must be between VI (${dG6}) and VII (${dG7})`);
  assert.ok(dSpend > dAcc && dSpend < dG7, `Desktop: Thực chi quỹ DP (${dSpend}) must be before VII (${dG7})`);
  assert.ok(dVar > dG7, `Desktop: Chênh lệch (${dVar}) remains after VII (${dG7})`);

  // 2. Mobile compare table DOM order ALSO places Trích dự phòng BEFORE VII. Lỗ / Lãi
  const mobRows = Array.from(host.querySelectorAll('[data-unified-mobile-compare-table="true"] tbody tr'));
  const mobKeys = mobRows.map((tr) => tr.getAttribute('data-unified-mobile-group') || tr.getAttribute('data-unified-mobile-subrow'));
  const mAcc = mobKeys.indexOf('reserve_fund_accrual');
  const mG7 = mobKeys.indexOf('GROUP_VII_COMPANY_NET_PL');
  assert.ok(mAcc >= 0 && mAcc < mG7, `Mobile compare: Trích dự phòng (${mAcc}) must be before VII (${mG7})`);

  // 3. Dự kiến explicitly displays "Tạm tính" & "còn 2 đơn Chờ NET"
  const projHeader = host.querySelector('[data-compare-subcol="TOTAL_projected"]');
  assert.ok(projHeader && projHeader.textContent.includes('Tạm tính'), 'Desktop Dự kiến header must indicate Tạm tính');
  const projNote = host.querySelector('[data-unified-projected-note="true"]');
  assert.ok(projNote && projNote.textContent.includes('Tạm tính · còn 2 đơn Chờ NET'), `Expected Tạm tính · còn 2 đơn Chờ NET, got: ${projNote?.textContent}`);
  const projKpiBadge = host.querySelector('[data-unified-kpi="proj_pl"] [data-projected-provisional-badge="true"]');
  assert.ok(projKpiBadge && projKpiBadge.textContent.includes('Tạm tính · còn 2 đơn Chờ NET'));

  // 4. XLSX export succeeds without error
  const xlsxOut = hubMod.exportUnifiedSummaryReportXlsx({ report: computedReport, mode: 'compare', office: 'ALL', download: false });
  assert.equal(xlsxOut.ok, true);
  assert.ok(xlsxOut.bytes instanceof Uint8Array && xlsxOut.bytes.length > 0);

  cleanup();
  host.remove();
}));

// ============================================================================
// TC03: MỤC #8 — NV021 Live Role Sync from ops_staff_profiles (PHÂN QUYỀN), Preserving % & Exceptions + History
// ============================================================================
test('v6.11.94 [TC03] Item #8: NV021 joins ops_staff_profiles -> Sales Executive (not stale manager), preserves % / exceptions / effectiveFrom / changeHistory on API & UI', withDom(1366, async (win, doc) => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commApi = await importEsm('functions', 'api', 'ops-commissions.js');
  const commView = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    role: 'super_admin',
    isSuperAdmin: true,
    isFounder: true,
    active: true
  });
  plat.setDoc('ops_system_config/global', { activeDataEnv: 'live', financeLiveConfig: {} });
  // Real-time PHÂN QUYỀN profile: NV021 Hoa Hồng Trang is now Sales Executive (NOT manager!)
  plat.setDoc('ops_staff_profiles/NV021', {
    staffId: 'NV021',
    fullName: 'Hoa Hồng Trang',
    email: 'smhn@timestravel.vn',
    branchCode: 'VPHN',
    staffRole: 'sales',
    role: 'sales',
    title: 'Sales Executive',
    status: 'ĐANG LÀM'
  });
  // Stale policy doc in ops_commission_policies_private still carrying old static role='manager' & isBranchManager=true
  plat.setDoc('ops_commission_policies_private/live__NV021__t27_20270101', {
    docType: 'policy',
    policyId: 'live__NV021__t27_20270101',
    dataEnv: 'live',
    staffId: 'NV021',
    staffName: 'Hoa Hồng Trang',
    salesEmail: 'smhn@timestravel.vn',
    role: 'manager',
    isBranchManager: true,
    effectiveFrom: '2027-01-01',
    kpiGroup: 'HARD_GATE_100',
    flatRatePct: 20,
    profitTiers: [{ label: '20%', customerSource: 'self_found', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }],
    exceptionType: 'HARD_GATE_SPECIAL',
    noPenaltyException: true,
    retentionEnabled: false,
    retentionPct: 0,
    version: 1,
    changeHistory: [
      {
        version: 1,
        effectiveFrom: '2027-01-01',
        updatedAt: '2027-01-01T08:00:00Z',
        updatedBy: 'ketoan@timestravel.vn',
        updatedByName: 'Nguyễn Thị Lan Anh',
        source: 'thong_so_hoa_hong_2027_sheet_sync',
        summary: 'Đồng bộ THONG_SO_HOA_HONG_2027 lần đầu'
      }
    ]
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = plat.fetcher;
  let listedPolicies = [];
  try {
    // 1. list_policies returns live HR title 'Sales Executive' & preserves 100% of % / exceptions / effectiveFrom
    const resList = await commApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-commissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
        body: JSON.stringify({ action: 'list_policies', dataEnv: 'live', skipAutoSync: true })
      }),
      env: makeEnv()
    });
    assert.equal(resList.status, 200);
    const listJson = await resList.json();
    assert.equal(listJson.ok, true);
    assert.equal(listJson.singleSourceRule.roleSource, 'PHAN_QUYEN_REALTIME');
    assert.deepEqual(listJson.singleSourceRule.keyFields, ['staffId', 'effectiveFrom']);

    listedPolicies = listJson.policies;
    const nv21 = listedPolicies.find((p) => p.staffId === 'NV021');
    assert.ok(nv21, 'NV021 policy must be present');
    assert.equal(nv21.role, 'sales', 'NV021 role MUST sync to sales from ops_staff_profiles');
    assert.equal(nv21.staffTitle, 'Sales Executive', 'NV021 display title MUST be Sales Executive');
    assert.equal(nv21.position, 'Sales Executive');
    assert.equal(nv21.isBranchManager, false, 'NV021 MUST NOT stay falsely marked as branch manager');
    assert.equal(nv21.sheetRoleOriginal, 'manager', 'Original stale sheet role recorded for audit');
    // Strictly preserved rates & exceptions!
    assert.equal(nv21.flatRatePct, 20, 'flatRatePct 20% MUST NOT be modified');
    assert.equal(nv21.profitTiers[0].ratePct, 20, 'profitTiers 20% MUST NOT be modified');
    assert.equal(nv21.kpiGroup, 'HARD_GATE_100', 'kpiGroup MUST be preserved');
    assert.equal(nv21.exceptionType, 'HARD_GATE_SPECIAL', 'exceptionType MUST be preserved');
    assert.equal(nv21.noPenaltyException, true, 'noPenaltyException MUST be preserved');
    assert.equal(nv21.effectiveFrom, '2027-01-01', 'effectiveFrom MUST be preserved');

    // 2. save_policy partial update preserves existing exceptions/kpiGroup AND appends changeHistory
    const resSave = await commApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-commissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
        body: JSON.stringify({
          action: 'save_policy',
          dataEnv: 'live',
          policy: {
            policyId: 'live__NV021__t27_20270101',
            staffId: 'NV021',
            staffName: 'Hoa Hồng Trang',
            effectiveFrom: '2027-01-01',
            profitTiers: [{ label: '20%', customerSource: 'self_found', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }],
            notes: 'Xác nhận giữ nguyên mức 20%'
          }
        })
      }),
      env: makeEnv()
    });
    assert.equal(resSave.status, 200);
    const saveJson = await resSave.json();
    assert.equal(saveJson.policy.version, 2);
    assert.equal(saveJson.policy.staffTitle, 'Sales Executive');
    assert.equal(saveJson.policy.kpiGroup, 'HARD_GATE_100', 'save_policy MUST preserve kpiGroup');
    assert.equal(saveJson.policy.exceptionType, 'HARD_GATE_SPECIAL', 'save_policy MUST preserve exceptionType');
    assert.equal(saveJson.policy.noPenaltyException, true, 'save_policy MUST preserve noPenaltyException');
    assert.equal(saveJson.policy.changeHistory.length, 2, 'changeHistory must append v2 entry');
    listedPolicies = [saveJson.policy];
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 3. UI verification: OpsCommissionView displays Sales Executive + preserved params + changeHistory
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await commView.renderOpsCommissionView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getCommissionMonthlyBoard: async () => ({
        ok: true,
        ym: '2027-01',
        canEditPolicies: true,
        rows: [],
        staffDirectory: [
          { staffId: 'NV021', staffName: 'Hoa Hồng Trang', salesEmail: 'smhn@timestravel.vn', branchCode: 'VPHN', branchLabel: 'VP Hà Nội', role: 'sales', staffTitle: 'Sales Executive' }
        ],
        summary: { missingNetOrdersCount: 0, hasFormulaCount: 1, pendingFormulaCount: 0 }
      }),
      getCommissionPolicies: async () => ({ ok: true, canEditPolicies: true, policies: listedPolicies }),
      listCommissionPolicies: async () => ({ ok: true, canEditPolicies: true, policies: listedPolicies }),
      getCommissionSettings: async () => ({ ok: true, mentorshipPairs: [], retentionByStaff: {} }),
      getKpiBoard: async () => ({ ok: true, ym: '2027-01', rows: [], summary: {} })
    }
  }, { screen: 'policy', ym: '2027-01' });
  await tick(80);

  const staffBtn = host.querySelector('[data-policy-staff="NV021"]');
  assert.ok(staffBtn, 'Sidebar must show NV021');
  assert.equal(staffBtn.getAttribute('data-policy-staff-role'), 'Sales Executive');
  assert.ok(staffBtn.textContent.includes('Sales Executive'), 'Sidebar must display Sales Executive');
  staffBtn.click();
  await tick(30);

  const roleBadge = host.querySelector('[data-policy-editor-role="Sales Executive"]');
  assert.ok(roleBadge && roleBadge.textContent.includes('Sales Executive'), 'Editor header must display Chức vụ: Sales Executive');
  const metaStrip = host.querySelector('[data-policy-preserved-meta="true"]');
  assert.ok(metaStrip && metaStrip.textContent.includes('HARD_GATE_100') && metaStrip.textContent.includes('HARD_GATE_SPECIAL') && metaStrip.textContent.includes('Miễn phạt KPI'));

  host.querySelector('[data-action="toggle-policy-history"]').click();
  await tick(20);
  const histList = host.querySelector('[data-policy-change-history-list="true"]');
  assert.ok(histList && histList.textContent.includes('v2') && histList.textContent.includes('v1'), 'Change history list must show v1 & v2 entries');

  cleanup();
  host.remove();
}));

// ============================================================================
// TC04: MỤC #9 Backend — Immediate Sold Room-Nights (SECRET TIMESBK0327, EMPYREAN) + Stayed Nights + Status Matrix
// ============================================================================
test('v6.11.94 [TC04] Item #9 Backend: SECRET TIMESBK0327 & Empyrean count IMMEDIATELY on valid save (no CODE/CO/payment wait), keep cancel_pending, drop draft, subtract cancelled, split stayedRoomNights', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const asOfDate = '2027-04-15';

  // 1. Unit verification of aggregateHotelRoomNightsByMonth covering all status & schema variations
  const orders = [
    // A. SECRET TIMESBK0327: newly saved by Sales, NO CODE, NOT confirmed, FUTURE CO, UNPAID, resort serviceType!
    {
      orderCode: 'TIMESBK0327',
      status: 'pending_confirmation',
      supplierCodeRef: '',
      supplierConfirmed: false,
      actualReceived: 0,
      checkIn: '2027-05-01',
      checkOut: '2027-05-04'
    },
    // B. EMPYREAN: combo serviceType, NO roomLines (direct roomsCount + order-level checkIn/checkOut), ALREADY checked out!
    {
      orderCode: 'TIMESBK0328',
      status: 'confirmed',
      serviceType: 'combo',
      primarySupplierCode: 'EMPYREAN',
      primarySupplierName: 'Empyrean Nha Trang',
      roomsCount: 2,
      checkIn: '2027-04-10',
      checkOut: '2027-04-13'
    },
    // C. EMPYREAN mid-stay order (checkIn 04-13 -> checkOut 04-18, 1 room = 5 sold, 2 stayed as of 04-15: 04-13 & 04-14)
    {
      orderCode: 'TIMESBK0329',
      status: 'confirmed',
      checkIn: '2027-04-13',
      checkOut: '2027-04-18'
    },
    // D. SECRET cancel_pending -> MUST BE KEPT in soldRoomNights!
    {
      orderCode: 'TIMESBK0330',
      status: 'cancel_pending',
      checkIn: '2027-05-10',
      checkOut: '2027-05-12'
    },
    // E. SECRET draft -> MUST BE EXCLUDED (0 nights)!
    {
      orderCode: 'TIMESBK0331',
      status: 'draft',
      checkIn: '2027-05-15',
      checkOut: '2027-05-18'
    },
    // F. SECRET officially cancelled -> MUST BE SUBTRACTED (0 nights)!
    {
      orderCode: 'TIMESBK0332',
      status: 'cancelled',
      checkIn: '2027-05-20',
      checkOut: '2027-05-25'
    }
  ];

  const itemsByOrder = new Map([
    ['TIMESBK0327', [{ serviceType: 'resort', supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', roomLines: [{ qty: 2, checkIn: '2027-05-01', checkOut: '2027-05-04' }] }]],
    // Intentionally omit TIMESBK0328 from itemsByOrder to prove order-level direct fallback works!
    ['TIMESBK0329', [{ serviceType: 'hotel', supplierCode: 'EMPYREAN', supplierName: 'Empyrean Nha Trang', roomsCount: 1, checkIn: '2027-04-13', checkOut: '2027-04-18' }]],
    ['TIMESBK0330', [{ serviceType: 'hotel', supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', roomsCount: 1, checkIn: '2027-05-10', checkOut: '2027-05-12' }]],
    ['TIMESBK0331', [{ serviceType: 'hotel', supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', roomsCount: 3, checkIn: '2027-05-15', checkOut: '2027-05-18' }]],
    ['TIMESBK0332', [{ serviceType: 'hotel', supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', roomsCount: 2, checkIn: '2027-05-20', checkOut: '2027-05-25' }]]
  ]);

  const agg = finSchema.aggregateHotelRoomNightsByMonth(orders, itemsByOrder, { yearFilter: '2027', asOfDate });
  const secretRow = agg.rows.find((r) => r.supplierCode === 'SECRET');
  const empyreanRow = agg.rows.find((r) => r.supplierCode === 'EMPYREAN');

  assert.ok(secretRow, 'SECRET MUST appear with > 0 nights');
  assert.equal(secretRow.soldRoomNights, 8, 'SECRET = 6 (TIMESBK0327 valid save) + 2 (cancel_pending) = 8; 0 from draft & cancelled');
  assert.equal(secretRow.totalRoomNights, 8);
  assert.equal(secretRow.pendingCancelRoomNights, 2);
  assert.equal(secretRow.stayedRoomNights, 0, 'Future May stays have 0 stayed nights on 2027-04-15');
  assert.equal(secretRow.actualStayedNights, 0);

  assert.ok(empyreanRow, 'EMPYREAN MUST appear with > 0 nights');
  assert.equal(empyreanRow.soldRoomNights, 11, 'EMPYREAN = 6 (order-level combo) + 5 (mid-stay) = 11 sold nights');
  assert.equal(empyreanRow.stayedRoomNights, 8, 'EMPYREAN stayed = 6 (04-10..12) + 2 (04-13..14) = 8 stayed nights as of 2027-04-15');
  assert.equal(empyreanRow.actualStayedNights, 8);

  // Edit delta test: updating TIMESBK0327 from 2 rooms -> 3 rooms increases SECRET from 8 -> 11 (+3 delta)
  itemsByOrder.set('TIMESBK0327', [{ serviceType: 'resort', supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', roomLines: [{ qty: 3, checkIn: '2027-05-01', checkOut: '2027-05-04' }] }]);
  const aggEdited = finSchema.aggregateHotelRoomNightsByMonth(orders, itemsByOrder, { yearFilter: '2027', asOfDate });
  assert.equal(aggEdited.rows.find((r) => r.supplierCode === 'SECRET').soldRoomNights, 11, 'Order edit updates room-nights delta accurately');

  // 2. Full HTTP endpoint `action: 'hotel_room_nights'` test verifying batchLoadReportItemsForOrders + API fields
  const plat = makeMockPlatform(edgeAuth);
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Mai Khánh Linh',
    role: 'super_admin',
    isSuperAdmin: true,
    isFounder: true,
    active: true
  });
  plat.setDoc('ops_system_config/global', { activeDataEnv: 'live', financeLiveConfig: {} });
  plat.setDoc('ops_orders/TIMESBK0327', {
    orderCode: 'TIMESBK0327',
    dataEnv: 'live',
    status: 'new',
    branchCode: 'VPĐN',
    checkIn: '2027-05-01',
    checkOut: '2027-05-04',
    itemCount: 1
  });
  plat.setDoc('ops_order_items/TIMESBK0327_i1', {
    orderCode: 'TIMESBK0327',
    serviceType: 'villa',
    supplierCode: 'SECRET',
    supplierName: 'The Secret Côn Đảo',
    roomsCount: 2,
    checkIn: '2027-05-01',
    checkOut: '2027-05-04'
  });
  plat.setDoc('ops_orders/TIMESBK0328', {
    orderCode: 'TIMESBK0328',
    dataEnv: 'live',
    status: 'confirmed',
    branchCode: 'VPHN',
    primarySupplierCode: 'EMPYREAN',
    primarySupplierName: 'Empyrean Nha Trang',
    serviceType: 'hotel',
    roomsCount: 2,
    checkIn: '2027-04-10',
    checkOut: '2027-04-13'
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = plat.fetcher;
  try {
    const res = await reportsMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, Origin: 'https://ctv.timestravel.vn' },
        body: JSON.stringify({ action: 'hotel_room_nights', dataEnv: 'live', year: '2027', asOfDate })
      }),
      env: makeEnv()
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.countingRule, 'IMMEDIATE_ON_VALID_SAVE_NO_WAIT_CODE_CO_PAYMENT');
    assert.equal(json.totalSoldRoomNights, 12);
    assert.equal(json.totalStayedRoomNights, 6);
    assert.equal(json.totalActualStayedNights, 6);
    const s = json.rows.find((r) => r.supplierCode === 'SECRET');
    const e = json.rows.find((r) => r.supplierCode === 'EMPYREAN');
    assert.equal(s.soldRoomNights, 6);
    assert.equal(s.stayedRoomNights, 0);
    assert.equal(e.soldRoomNights, 6);
    assert.equal(e.stayedRoomNights, 6);
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 3. Commit pool rules remain 100% untouched (still requires supplierCodeRef for commit deduction)
  const commitRes = finSchema.reconcileSupplierCommitPool(
    { hasCommitContract: true, totalCommitQuota: 100 },
    [{ serviceType: 'hotel', supplierCode: 'SECRET', supplierCodeRef: '', roomLines: [{ qty: 2, checkIn: '2027-05-01', checkOut: '2027-05-04' }] }]
  );
  assert.equal(commitRes.commitDeductedNights, 0, 'Commit pool rule untouched: unconfirmed item without CODE does not deduct commit');
});

// ============================================================================
// TC05: MỤC #9 UI (OpsFinanceHubView Sản lượng NCC) & Strict Hygiene Across Owned Files
// ============================================================================
test('v6.11.94 [TC05] Item #9 UI: OpsFinanceHubView Sản lượng NCC renders Số đêm đã bán vs Số đêm thực ở + Strict Hygiene', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getHotelRoomNightsReport: async () => ({
        ok: true,
        asOfDate: '2027-04-15',
        months: ['2027-04', '2027-05'],
        totalRoomNights: 12,
        totalSoldRoomNights: 12,
        totalStayedRoomNights: 6,
        totalActualStayedNights: 6,
        rows: [
          { supplierCode: 'SECRET', supplierName: 'The Secret Côn Đảo', totalRoomNights: 6, soldRoomNights: 6, stayedRoomNights: 0, actualStayedNights: 0, byMonth: { '2027-05': 6 }, soldByMonth: { '2027-05': 6 }, stayedByMonth: {} },
          { supplierCode: 'EMPYREAN', supplierName: 'Empyrean Nha Trang', totalRoomNights: 6, soldRoomNights: 6, stayedRoomNights: 6, actualStayedNights: 6, byMonth: { '2027-04': 6 }, soldByMonth: { '2027-04': 6 }, stayedByMonth: { '2027-04': 6 } }
        ]
      })
    }
  }, { section: 'reports', subTab: 'supplier_nights' });
  await tick(60);

  assert.ok(host.querySelector('[data-supplier-nights-panel="true"]'), 'Sản lượng NCC panel must mount');
  assert.ok(host.querySelector('[data-report-view-tab="supplier_nights"].is-active'), 'Sản lượng NCC pill active');
  const tbl = host.querySelector('[data-supplier-nights-table="true"]');
  assert.ok(tbl, 'Supplier nights table must render');
  const ths = Array.from(tbl.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.ok(ths.includes('Số đêm đã bán'), 'Must have Số đêm đã bán column');
  assert.ok(ths.includes('Số đêm thực ở'), 'Must have Số đêm thực ở column');

  const secretTr = tbl.querySelector('[data-supplier-row="SECRET"]');
  assert.equal(secretTr.querySelector('[data-supplier-sold-nights]').getAttribute('data-supplier-sold-nights'), '6');
  assert.equal(secretTr.querySelector('[data-supplier-stayed-nights]').getAttribute('data-supplier-stayed-nights'), '0');

  const empTr = tbl.querySelector('[data-supplier-row="EMPYREAN"]');
  assert.equal(empTr.querySelector('[data-supplier-sold-nights]').getAttribute('data-supplier-sold-nights'), '6');
  assert.equal(empTr.querySelector('[data-supplier-stayed-nights]').getAttribute('data-supplier-stayed-nights'), '6');

  cleanup();
  host.remove();

  // Strict Hygiene across all owned files
  const ownedFiles = [
    'functions/api/ops-reports.js',
    'functions/_lib/opsFinanceSchema.js',
    'functions/api/ops-commissions.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsCommissionView.js',
    'tests/v61194_fix_reports_comm_supplier_nights.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN found in ${rel}`);
  }
  const hubSrc = readRepo('src/views/ops/OpsFinanceHubView.js');
  assert.equal(/['"]2026-12['"]/.test(hubSrc), false, 'Zero hardcoded 2026-12 in OpsFinanceHubView.js');
}));
