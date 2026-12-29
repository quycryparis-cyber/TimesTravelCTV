'use strict';

/**
 * Times Travel CTV v6.11.48 (Thẻ 32 Fix — F1 Dashboard M01 & F2 KPI 01/2027 M03)
 * End-to-end verification suite:
 *   TC01 (F1 API): Strict separation of 3 Dashboard money cards across ALL 4 engines:
 *                  - Đã thu & Đã chi NCC filter by period + branch + fundAccountGroup (verified vouchers only, never whole multi-bank order total)
 *                  - Còn phải thu & Còn phải trả NCC filter ONLY by period + branch + balance > 0 (NEVER filtered by fundAccountGroup)
 *                  Verified across: Founder/Manager, accountant_general (NV005), accountant_payment (NV007), computeCanonicalPeriodMetrics (Smart Dashboard).
 *   TC02 (F1 UI):  All 4 Dashboard "Đã chi NCC" / "Thực chi" drilldowns pass pcStatus: 'PAID',
 *                  and OpsReconcileView accepts params.pcStatus / params.paymentStatus and filters PC to 'PAID' (not 'ALL').
 *   TC03 (F2 API): Exact 6 active Sales Đà Nẵng (VPĐN) in 01/2027 from Cashflow 2026-2027 A68:E2500 (strict staffId__branchCode join, 0 name join):
 *                  - Shared policy (staffId='ALL' / empty) NEVER triggers POLICY_MISSING_FOR_ACTIVE_STAFF
 *                  - Benign Col AI notes ("OK", "Đã đối soát", "Không có lỗi", "Thiếu SĐT") NEVER trigger conflict
 *                  - Blank Col E -> separate row with kpiTargetVnd: null, hasKpi: false, kpiStatusLabel: 'Chưa giao KPI' (never 0)
 *                  - Excludes departed staff, Marketing/Kế toán/Giám đốc điều hành/Thiết kế/Media/IT/HR/Hành chính, isDeleted & wrong dataEnv cleanly (0 mixed into excludedConflictStaff)
 *   TC04 (F2 Unit): isCrossTabStatusConflictNote, detectCrossTabStatusConflictsForStaff, partial personal policy preservation & expired policy detection.
 *   TC05 (Hygiene): 0 Unicode Emoji & 0 External CDN across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function makeRsa(kid = 'kid-v61148-t32-f1-f2') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();
const FIXED_NOW_MS = Date.parse('2027-01-20T04:00:00Z');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    pem,
    { kid }
  );
}

function makeReq(endpoint, token, body) {
  return new Request(`https://ctv.timestravel.vn${endpoint}`, {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
}

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v61148-t32-fix-f1-f2-secret'
  };
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const gsheetState = {
    sheetsMetaByFile: new Map(),
    valuesByFileAndRange: new Map()
  };
  let txSeq = 1;
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  const setDoc = (rel, data) => docs.set(rel, structuredClone(data));
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: projectPrefix + relPath, fields, updateTime: '2027-01-20T10:00:00Z' };
  }

  function relPath(full) {
    return full.startsWith(projectPrefix) ? full.slice(projectPrefix.length) : full;
  }

  function applyFieldFilter(docData, filter) {
    if (!filter || !filter.field?.fieldPath) return true;
    const fp = filter.field.fieldPath;
    const op = String(filter.op || 'EQUAL').toUpperCase();
    const expected = edgeAuth.parseFirestoreDoc({ fields: { v: filter.value } })?.v;
    const actual = docData?.[fp];
    if (op === 'EQUAL') return String(actual ?? '') === String(expected ?? '');
    if (op === 'IN' && Array.isArray(expected)) return expected.map(String).includes(String(actual ?? ''));
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61148-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }

    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      const m = url.match(/\/spreadsheets\/([^/?:]+)/);
      const sid = m ? decodeURIComponent(m[1]) : '';
      if (url.includes('/values/')) {
        const rawRange = decodeURIComponent(url.split('/values/')[1].split('?')[0]);
        const exact = gsheetState.valuesByFileAndRange.get(`${sid}::${rawRange}`);
        if (exact !== undefined) {
          return new Response(JSON.stringify({ range: rawRange, values: exact }), { status: 200 });
        }
        const tabPart = rawRange.split('!')[0].replace(/^'|'$/g, '');
        for (const [k, vals] of gsheetState.valuesByFileAndRange.entries()) {
          if (k.startsWith(`${sid}::`) && k.includes(tabPart)) {
            return new Response(JSON.stringify({ range: rawRange, values: vals }), { status: 200 });
          }
        }
        return new Response(JSON.stringify({ range: rawRange, values: [] }), { status: 200 });
      }
      const sheets = gsheetState.sheetsMetaByFile.get(sid) || [];
      return new Response(JSON.stringify({ spreadsheetId: sid, sheets }), { status: 200 });
    }

    if (url.endsWith(':runQuery') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const limit = Number(sq.limit) || 2000;
      const filter = sq.where?.fieldFilter || null;
      const out = [];
      const pfx = `${col}/`;
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(pfx) || k.slice(pfx.length).includes('/')) continue;
        if (!applyFieldFilter(v, filter)) continue;
        out.push({ document: toFsDoc(k, v) });
        if (out.length >= limit) break;
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = relPath(full);
        return docs.has(rel) ? { found: toFsDoc(rel, docs.get(rel)) } : { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = relPath(w.update.name);
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          docs.delete(relPath(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const rest = url.slice(idx + marker.length);
      const [rawPath, qs = ''] = rest.split('?');
      const rel = decodeURIComponent(rawPath);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const list = [];
          const pfx = `${rel}/`;
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
              list.push(toFsDoc(k, v));
            }
          }
          return new Response(JSON.stringify({ documents: list }), { status: 200 });
        }
        if (docs.has(rel)) return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        return new Response('{}', { status: 404 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body) || {};
        const params = new URLSearchParams(qs);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = { ...docs.get(rel) };
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, gsheetState, setDoc, getDoc, fetcher };
}

function withDom(fn, { width = 1280, height = 900 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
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

test('F1 [TC01] Dashboard M01 Backend: Đã thu & Đã chi NCC filter strictly by verified fundAccountGroup vouchers; Còn phải thu & Còn phải trả NCC NEVER filtered by bank account (all 4 engines)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: {} });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', name: 'Founder', staffId: 'NV001',
    staffRole: 'super_admin', isSuperAdmin: true, branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn', name: 'Lan Anh', staffId: 'NV005',
    staffRole: 'accountant_general', accountingSubrole: 'accountant_general',
    branchCode: 'HQ', active: true, permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn', name: 'Phuong Linh', staffId: 'NV007',
    staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment',
    branchCode: 'HQ', active: true, permissions: { ops_access: true, ops_finance: true }
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-f', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-5', email: 'nv005@timestravel.vn', role: 'accountant_general' });
  const nv007Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-7', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  // Order 1 (mixed-bank): 30M receivable, 20M received (10M COMPANY_BANK + 10M PL_ACCOUNT), 20M payable, 15M paid (5M COMPANY_BANK + 10M PL_ACCOUNT)
  // -> remainingReceivable = 10.000.000, remainingPayable = 5.000.000
  const orderMix1 = {
    orderCode: 'TIMESBK_MIX1', dataEnv: 'live', status: 'confirmed', branchCode: 'VPĐN',
    bookedDate: '2027-01-05', checkIn: '2027-01-22', dueDate: '2027-01-20',
    salesEmail: 'sales16@timestravel.vn', salesStaffId: 'NV016',
    totalReceivable: 30_000_000, actualReceived: 20_000_000,
    totalNet: 20_000_000, totalPayable: 20_000_000, actualPaid: 15_000_000,
    orderProfit: 10_000_000, netMissingCount: 0, fundAccountGroup: 'COMPANY_BANK'
  };

  // Order 2 (unpaid, NO fundAccountGroup, NO vouchers): 12.002.000 receivable, 0 received, 9.000.000 payable, 0 paid
  // -> remainingReceivable = 12.002.000, remainingPayable = 9.000.000
  // Combined VPĐN debt in 2027-01: remainingReceivable = 22.002.000, remainingPayable = 14.000.000
  const orderUnpaid2 = {
    orderCode: 'TIMESBK_UNPAID2', dataEnv: 'live', status: 'confirmed', branchCode: 'VPĐN',
    bookedDate: '2027-01-10', checkIn: '2027-01-25', dueDate: '2027-01-22',
    salesEmail: 'sales16@timestravel.vn', salesStaffId: 'NV016',
    totalReceivable: 12_002_000, actualReceived: 0,
    totalNet: 9_000_000, totalPayable: 9_000_000, actualPaid: 0,
    orderProfit: 3_002_000, netMissingCount: 0
  };

  // Order 3 (different branch VPHN) -> must NOT leak into VPĐN filter
  const orderHnOther = {
    orderCode: 'TIMESBK_HN_OTHER', dataEnv: 'live', status: 'confirmed', branchCode: 'VPHN',
    bookedDate: '2027-01-08', checkIn: '2027-01-24', dueDate: '2027-01-21',
    totalReceivable: 50_000_000, actualReceived: 0,
    totalNet: 40_000_000, totalPayable: 40_000_000, actualPaid: 0,
    orderProfit: 10_000_000, netMissingCount: 0
  };

  const allOrders = [orderMix1, orderUnpaid2, orderHnOther];
  const entries = {};
  for (const o of allOrders) {
    plat.setDoc(`ops_orders/${o.orderCode}`, o);
    entries[o.orderCode] = opsSchema.encodeOrderIndexEntry(o);
  }
  plat.setDoc('ops_order_index/live_m_202701_p1', { entries, ym: '2027-01', dataEnv: 'live' });
  plat.setDoc('ops_order_index/live_manifest', { monthParts: { 202701: { totalParts: 1, activePart: 1 } } });

  // Verified PT & PC vouchers on TIMESBK_MIX1 split across COMPANY_BANK and PL_ACCOUNT
  plat.setDoc('ops_vouchers_cash/PT_COMP_10M', {
    voucherNo: 'PT2001', voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
    orderCode: 'TIMESBK_MIX1', branchCode: 'VPĐN', fundAccountGroup: 'COMPANY_BANK',
    amount: 10_000_000, statementDate: '2027-01-06', voucherDate: '2027-01-06', bankTxId: 'TX_PT1', isVerified: true
  });
  plat.setDoc('ops_vouchers_cash/PT_PL_10M', {
    voucherNo: 'PT2002', voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
    orderCode: 'TIMESBK_MIX1', branchCode: 'VPĐN', fundAccountGroup: 'PL_ACCOUNT',
    amount: 10_000_000, statementDate: '2027-01-07', voucherDate: '2027-01-07', bankTxId: 'TX_PT2', isVerified: true
  });
  plat.setDoc('ops_vouchers_cash/PC_COMP_5M', {
    voucherNo: 'PC2001', voucherType: 'PC', status: 'paid', disbursementStatus: 'paid', dataEnv: 'live',
    orderCode: 'TIMESBK_MIX1', branchCode: 'VPĐN', fundAccountGroup: 'COMPANY_BANK',
    amount: 5_000_000, statementDate: '2027-01-08', voucherDate: '2027-01-08', linkedBankTxId: 'TX_PC1', isVerified: true
  });
  plat.setDoc('ops_vouchers_cash/PC_PL_10M', {
    voucherNo: 'PC2002', voucherType: 'PC', status: 'paid', disbursementStatus: 'paid', dataEnv: 'live',
    orderCode: 'TIMESBK_MIX1', branchCode: 'VPĐN', fundAccountGroup: 'PL_ACCOUNT',
    amount: 10_000_000, statementDate: '2027-01-09', voucherDate: '2027-01-09', linkedBankTxId: 'TX_PC2', isVerified: true
  });

  const callRoleDash = async (jwt, extra = {}) => {
    const res = await reportsMod.onRequestPost({
      request: makeReq('/api/ops-reports', jwt, {
        action: 'role_dashboard_v696', dataEnv: 'live', ym: '2027-01', period: 'this_month',
        branch: 'VPĐN', nowMs: FIXED_NOW_MS, ...extra
      }),
      env, fetcher: plat.fetcher
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  // 1) Founder/Manager (Place 1: ops-reports.js:10538-10542)
  const fAll = await callRoleDash(founderJwt, { fundSource: '' });
  assert.equal(fAll.financialSummary.actualReceived, 20_000_000);
  assert.equal(fAll.financialSummary.actualPaid, 15_000_000);
  assert.equal(fAll.financialSummary.remainingReceivable, 22_002_000);
  assert.equal(fAll.financialSummary.remainingPayable, 14_000_000);

  const fComp = await callRoleDash(founderJwt, { fundSource: 'COMPANY_BANK' });
  assert.equal(fComp.financialSummary.actualReceived, 10_000_000, 'Founder Đã thu must sum ONLY verified COMPANY_BANK PT (10M), NOT whole order 20M');
  assert.equal(fComp.financialSummary.actualPaid, 5_000_000, 'Founder Đã chi NCC must sum ONLY verified COMPANY_BANK PC (5M), NOT whole order 15M');
  assert.equal(fComp.financialSummary.remainingReceivable, 22_002_000, 'Founder Còn phải thu MUST remain 22.002.000đ under COMPANY_BANK');
  assert.equal(fComp.financialSummary.remainingPayable, 14_000_000, 'Founder Còn phải trả NCC MUST remain 14.000.000đ under COMPANY_BANK');

  const fNts = await callRoleDash(founderJwt, { fundSource: 'NTS_ACCOUNT' });
  assert.equal(fNts.financialSummary.actualReceived, 0);
  assert.equal(fNts.financialSummary.actualPaid, 0);
  assert.equal(fNts.financialSummary.remainingReceivable, 22_002_000, 'Founder Còn phải thu MUST remain 22.002.000đ even when NTS has 0 vouchers');
  assert.equal(fNts.financialSummary.remainingPayable, 14_000_000);

  // 2) Accountant General NV005 (Place 2: ops-reports.js:10128-10132)
  const gComp = await callRoleDash(nv005Jwt, { fundSource: 'COMPANY_BANK' });
  assert.equal(gComp.financialOverview.confirmedReceived, 10_000_000, 'NV005 confirmedReceived must sum ONLY COMPANY_BANK PT (10M)');
  assert.equal(gComp.financialOverview.remainingReceivable, 22_002_000, 'NV005 remainingReceivable MUST stay 22.002.000đ');
  assert.equal(gComp.debts.customerReceivable, 22_002_000, 'NV005 debts.customerReceivable MUST stay 22.002.000đ');
  assert.equal(gComp.debts.supplierPayable, 14_000_000, 'NV005 debts.supplierPayable MUST stay 14.000.000đ');

  // 3) Accountant Payment NV007 (Place 3: ops-reports.js:9829)
  const pComp = await callRoleDash(nv007Jwt, { fundSource: 'COMPANY_BANK' });
  assert.equal(pComp.actualCashflow.confirmedReceived, 10_000_000);
  assert.equal(pComp.actualCashflow.confirmedPaid, 5_000_000);
  assert.equal(pComp.supplierPayments.remainingPayable, 14_000_000, 'NV007 supplierPayments.remainingPayable MUST NOT be filtered by fundSource');

  const pNts = await callRoleDash(nv007Jwt, { fundSource: 'NTS_ACCOUNT' });
  assert.equal(pNts.actualCashflow.confirmedReceived, 0);
  assert.equal(pNts.actualCashflow.confirmedPaid, 0);
  assert.equal(pNts.supplierPayments.remainingPayable, 14_000_000);

  // 4) Smart Dashboard / computeCanonicalPeriodMetrics (Place 4: ops-reports.js:7547-7555)
  const smartCompRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'smart_dashboard', dataEnv: 'live', ym: '2027-01', period: '2027-01',
      dateFrom: '2027-01-01', dateTo: '2027-01-31', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK'
    }),
    env, fetcher: plat.fetcher
  });
  assert.equal(smartCompRes.status, 200);
  const smartComp = await smartCompRes.json();
  assert.equal(smartComp.kpis.actualReceivedVnd, 10_000_000, 'Smart Dashboard actualReceivedVnd must sum ONLY COMPANY_BANK PT (10M)');
  assert.equal(smartComp.kpis.actualPaidVnd, 5_000_000, 'Smart Dashboard actualPaidVnd must sum ONLY COMPANY_BANK PC (5M)');
  assert.equal(smartComp.kpis.remainingReceivableVnd, 22_002_000, 'Smart Dashboard remainingReceivableVnd MUST remain 22.002.000đ');
  assert.equal(smartComp.businessDebt.customerReceivableVnd, 22_002_000, 'Smart Dashboard customerReceivableVnd MUST remain 22.002.000đ');
  assert.equal(smartComp.businessDebt.supplierPayableVnd, 14_000_000, 'Smart Dashboard supplierPayableVnd MUST remain 14.000.000đ');
});

test('F1 [TC02] Dashboard UI drilldown: all 4 Đã chi NCC / Thực chi buttons pass pcStatus:"PAID" and OpsReconcileView defaults PC list to Đã chi (not ALL)', withDom(async (win, doc) => {
  const { renderOpsRoleDashboardV696View } = await importEsm('src', 'views', 'ops', 'OpsRoleDashboardV696View.js');
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  const founderActor = {
    email: 'founder@timestravel.vn', name: 'Founder', staffId: 'NV001',
    staffRole: 'super_admin', isSuperAdmin: true, isFounderViewer: true,
    canViewAllBranches: true, canSeeActualPaid: true
  };
  const nv007Actor = {
    email: 'nv007@timestravel.vn', name: 'Phuong Linh', staffId: 'NV007',
    staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true, canSeeActualPaid: true, canViewAllBranches: true
  };
  const nv005Actor = {
    email: 'nv005@timestravel.vn', name: 'Lan Anh', staffId: 'NV005',
    staffRole: 'accountant', accountingSubrole: 'accountant_general',
    isAccountant: true, isStrictAccountant: true, isGeneralAccountant: true,
    canSeeActualPaid: true, canViewAllBranches: true
  };

  // 1) OpsRoleDashboardV696View Founder -> Đã chi NCC
  const navFounder = [];
  const host1 = doc.createElement('div');
  doc.body.appendChild(host1);
  const clean1 = await renderOpsRoleDashboardV696View(host1, {
    doc, actor: founderActor,
    client: {
      getRoleDashboardV696: async () => ({
        ok: true, roleKey: 'founder', ym: '2027-01', filters: { ym: '2027-01', period: 'this_month' },
        financialSummary: { totalReceivable: 42_002_000, actualReceived: 10_000_000, remainingReceivable: 22_002_000, totalNet: 29_000_000, actualPaid: 5_000_000, remainingPayable: 14_000_000, missingNetOrdersCount: 0 },
        profitSummary: { projectedProfit: 13_002_000, realizedProfit: 0, operatingExpense: 0, realizedProfitAfterOpEx: 0 },
        monthlyTrend: [], branchNetProfits: [], actionQueue: {}, serviceCalendar: { ym: '2027-01', days: {} }, topSales: [], topLoyalCustomers: []
      })
    },
    onNavigate: (r, p) => navFounder.push({ r, p })
  }, { ym: '2027-01', period: 'this_month', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' });
  await tick(50);
  host1.querySelector('[data-kpi-card="actual_paid"]').click();
  assert.equal(navFounder.length, 1);
  assert.equal(navFounder[0].p.tab, 'PC');
  assert.equal(navFounder[0].p.voucherType, 'PC');
  assert.equal(navFounder[0].p.pcStatus, 'PAID', 'Founder Đã chi NCC MUST pass pcStatus: "PAID"');
  assert.equal(navFounder[0].p.fundAccountGroup, 'COMPANY_BANK');
  clean1();

  // 2) OpsRoleDashboardV696View NV007 -> Thực chi đã xác nhận
  const navPay = [];
  const host2 = doc.createElement('div');
  doc.body.appendChild(host2);
  const clean2 = await renderOpsRoleDashboardV696View(host2, {
    doc, actor: nv007Actor,
    client: {
      getRoleDashboardV696: async () => ({
        ok: true, roleKey: 'accountant_payment', ym: '2027-01', filters: { ym: '2027-01', period: 'this_month' },
        supplierPayments: { remainingPayable: 14_000_000, remainingCount: 2 },
        paymentPriorities: [],
        actualCashflow: { confirmedReceived: 10_000_000, confirmedPaid: 5_000_000, pendingReconcileCash: 0, pendingDisbursementCount: 0 },
        fundSources: { companyBank: 5_000_000, plBank: 0, ntsBank: 0, otherBank: 0 },
        actionQueue: {}, supplierFunds: {}
      })
    },
    onNavigate: (r, p) => navPay.push({ r, p })
  }, { ym: '2027-01', period: 'this_month', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' });
  await tick(50);
  host2.querySelector('[data-kpi-card="confirmed_paid"]').click();
  assert.equal(navPay.length, 1);
  assert.equal(navPay[0].p.tab, 'PC');
  assert.equal(navPay[0].p.pcStatus, 'PAID', 'NV007 Thực chi đã xác nhận MUST pass pcStatus: "PAID"');
  clean2();

  // 3) OpsDashboardView Smart Dashboard Accountant & Founder -> actual_paid passes pcStatus: 'PAID'
  for (const [label, actorObj, roleView] of [['Accountant', nv005Actor, 'accountant'], ['Founder', founderActor, 'founder']]) {
    const navSmart = [];
    const hostS = doc.createElement('div');
    doc.body.appendChild(hostS);
    const cleanS = await renderOpsDashboardView(hostS, {
      doc, actor: actorObj,
      client: {
        getSmartDashboard: async () => ({
          ok: true, roleView, ym: '2027-01',
          summary: { revenueVnd: 42_002_000, costVnd: 29_000_000, profitVnd: 13_002_000, actualReceivedVnd: 10_000_000, actualPaidVnd: 5_000_000, remainingReceivableVnd: 22_002_000 },
          businessDebt: { customerReceivableVnd: 22_002_000, supplierPayableVnd: 14_000_000 }
        })
      },
      onNavigate: (r, p) => navSmart.push({ r, p })
    }, { ym: '2027-01', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' });
    await tick(50);
    hostS.querySelector('[data-drilldown-key="actual_paid"]').click();
    assert.equal(navSmart.length, 1, `${label} Smart Dashboard actual_paid click`);
    assert.equal(navSmart[0].p.tab, 'PC');
    assert.equal(navSmart[0].p.pcStatus, 'PAID', `${label} Smart Dashboard actual_paid MUST pass pcStatus: "PAID"`);
    cleanS();
  }

  // 4) OpsReconcileView receives pcStatus:'PAID' AND alias paymentStatus:'PAID' and filters PC rows to ONLY PAID
  const pcFixture = [
    {
      voucherNo: 'PC_PAID_01', voucherType: 'PC', status: 'paid', disbursementStatus: 'paid', reconciled: true,
      amount: 5_000_000, actualPaidVnd: 5_000_000, remainingToPayVnd: 0, orderCode: 'TIMESBK_MIX1',
      branch: 'VPĐN', voucherDate: '2027-01-08', statementDate: '2027-01-08',
      accountGroup: 'COMPANY_BANK', fundAccountGroup: 'COMPANY_BANK', supplierName: 'NCC Đã Chi'
    },
    {
      voucherNo: 'PC_WAIT_02', voucherType: 'PC', status: 'approved_pending_transfer', disbursementStatus: 'approved_pending_transfer',
      reconciled: false, waitingBankStatement: true,
      amount: 7_000_000, actualPaidVnd: 0, remainingToPayVnd: 7_000_000, orderCode: 'TIMESBK_MIX1',
      branch: 'VPĐN', voucherDate: '2027-01-09',
      accountGroup: 'COMPANY_BANK', fundAccountGroup: 'COMPANY_BANK', supplierName: 'NCC Chờ Chuyển'
    }
  ];

  for (const paramKey of ['pcStatus', 'paymentStatus']) {
    const hostRec = doc.createElement('div');
    doc.body.appendChild(hostRec);
    const cleanRec = await renderOpsReconcileView(hostRec, {
      doc, actor: founderActor,
      client: {
        listReconcile: async () => ({ ok: true, bankTransactions: [], vouchers: pcFixture, orders: [] }),
        listVouchers: async () => ({ ok: true, vouchers: pcFixture }),
        listOrders: async () => ({ ok: true, orders: [] }),
        getFinanceDashboard: async () => ({ ok: true })
      }
    }, {
      mode: 'thuchi', tab: 'PC', voucherType: 'PC', ym: '2027-01',
      branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK',
      [paramKey]: 'PAID'
    });
    await tick(60);
    const statusSel = hostRec.querySelector('[data-pc-filter="status"]');
    assert.ok(statusSel, `PC status select renders for ${paramKey}`);
    assert.equal(statusSel.value, 'PAID', `PC status filter MUST default to PAID when passed via ${paramKey}`);
    assert.ok(hostRec.textContent.includes('PC_PAID_01'), 'Paid PC must be shown');
    assert.equal(hostRec.textContent.includes('PC_WAIT_02'), false, 'Waiting-transfer PC must be filtered out under PAID');
    cleanRec();
  }
}));

test('F2 [TC03] KPI 01/2027 VPĐN: preserves exact 6 active Sales Đà Nẵng (shared ALL policy, benign Col AI, blank Col E -> Chưa giao KPI, strict staffId__branchCode join, clean exclusion of departed & non-KPI roles)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: {} });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', name: 'Founder', staffId: 'NV001',
    staffRole: 'super_admin', isSuperAdmin: true, branchCode: 'HQ', active: true
  });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-f', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });

  // Cashflow 2026-2027 Sheet (gid=2026102601, A68:E2500):
  // 4 VPĐN Sales with Col E targets, 2 VPĐN Sales with blank Col E -> "Chưa giao KPI"
  // Plus a same-name trap row (NV099 in VPHN with identical staffName 'Sales 16') to prove ZERO name-based join!
  plat.gsheetState.sheetsMetaByFile.set(kpiSync.CASHFLOW_2026_2027_SHEET_ID, [
    { properties: { sheetId: Number(kpiSync.CASHFLOW_KPI_TAB_GID), title: 'KPI và hoa hồng' } }
  ]);
  const sheetKey = `${kpiSync.CASHFLOW_2026_2027_SHEET_ID}::'KPI và hoa hồng'!A68:E2500`;
  plat.gsheetState.valuesByFileAndRange.set(sheetKey, [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV011', 'Điều hành Tour 11', '50.000.000'],
    ['2027-01', 'VPĐN', 'NV012', 'Sales 12', '60.000.000'],
    ['2027-01', 'VPĐN', 'NV014', 'Sales 14', '70.000.000'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', '80.000.000'],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', ''],
    ['2027-01', 'VPĐN', 'NV018', 'Sales 18', ''],
    ['2027-01', 'VPHN', 'NV099', 'Sales 17', '99.000.000']
  ]);

  // Seed ops_staff_profiles:
  // 6 active VPĐN Sales with benign Col AI notes ("OK", "Đã đối soát", "Không có lỗi", "Thiếu SĐT", etc.)
  const staffProfiles = [
    { staffId: 'NV011', fullName: 'Điều hành Tour 11', staffRole: 'tour_operator', role: 'tour_operator', kpiGroup: 'REWARD_ONLY_NO_PENALTY', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'OK' },
    { staffId: 'NV012', fullName: 'Sales 12', staffRole: 'sales', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'Đã đối soát' },
    { staffId: 'NV014', fullName: 'Sales 14', staffRole: 'sales', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'Không có lỗi' },
    { staffId: 'NV016', fullName: 'Sales 16', staffRole: 'sales', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'Thiếu SĐT' },
    { staffId: 'NV017', fullName: 'Sales 17', staffRole: 'sales', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'Chưa có email phụ' },
    { staffId: 'NV018', fullName: 'Sales 18', staffRole: 'sales', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: '' },
    // 1 departed Sales -> excluded cleanly (NOT in salesKpiRows, NOT in excludedConflictStaff)
    { staffId: 'NV031', fullName: 'Sales Da Nghi 31', staffRole: 'sales', role: 'sales', branchCode: 'VPĐN', status: 'ĐÃ NGHỈ', isWorking: false, isDeparted: true, dataEnv: 'live', reconcileErrors: 'Đã đối soát' },
    // Non-KPI Vietnamese roles stored in role/title -> excluded cleanly (NOT in excludedConflictStaff!)
    { staffId: 'NV032', fullName: 'Marketing 32', role: 'marketing', title: 'Marketing', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'OK' },
    { staffId: 'NV033', fullName: 'Ke Toan 33', role: 'kế toán tổng hợp', title: 'Kế toán tổng hợp', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'OK' },
    { staffId: 'NV034', fullName: 'Giam Doc 34', role: 'giám đốc điều hành', title: 'Giám đốc điều hành', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live' },
    { staffId: 'NV035', fullName: 'Thiet Ke 35', role: 'thiết kế', title: 'Thiết kế / Media', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live' },
    { staffId: 'NV036', fullName: 'Hanh Chinh HR 36', role: 'hành chính nhân sự', title: 'Hành chính', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live' },
    // Soft-deleted & wrong dataEnv -> filtered out at buildRawStaffProfilesForKpiEligibility
    { staffId: 'NV037', fullName: 'Deleted Sales 37', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, isDeleted: true, dataEnv: 'live' },
    { staffId: 'NV038', fullName: 'Pilot Only Sales 38', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'pilot' },
    // 1 genuine cross-tab working/departed conflict -> MUST be isolated in excludedConflictStaff
    { staffId: 'NV039', fullName: 'Real Conflict 39', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, dataEnv: 'live', reconcileErrors: 'Lệch trạng thái chéo tab [PHÂN QUYỀN: ĐANG LÀM vs NHÂN SỰ: ĐÃ NGHỈ]' }
  ];
  for (const p of staffProfiles) plat.setDoc(`ops_staff_profiles/${p.staffId}`, p);

  // Legacy ops_commission_policies has ONLY shared company-wide policies (staffId: 'ALL' and '')!
  // ops_commission_policies_private is EMPTY -> previously wiped ALL 24 staff with POLICY_MISSING_FOR_ACTIVE_STAFF!
  plat.setDoc('ops_commission_policies/live_shared_default', {
    dataEnv: 'live', staffId: 'ALL', role: 'sales', effectiveFrom: '2027-01-01', flatRatePct: 20, ruleStatus: 'READY'
  });
  plat.setDoc('ops_commission_policies/live_shared_blank', {
    dataEnv: 'live', staffId: '', role: 'sales', effectiveFrom: '2027-01-01', flatRatePct: 18, ruleStatus: 'READY'
  });

  const res = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'list_kpi_targets', dataEnv: 'live', ym: '2027-01', branchCode: 'VPĐN'
    }),
    env, fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const data = await res.json();

  // Exact 6 Sales Đà Nẵng preserved (0 wiped by shared policy or benign Col AI!)
  assert.deepEqual(
    data.salesKpiRows.map((r) => r.staffId),
    ['NV011', 'NV012', 'NV014', 'NV016', 'NV017', 'NV018'],
    'MUST keep exact 6 active VPĐN Sales and exclude departed, non-KPI, deleted, pilot, and real conflict staff'
  );
  assert.equal(data.eligibleSalesCount, 6);
  assert.equal(data.assignedSalesCount, 4);
  assert.equal(data.unassignedSalesCount, 2);

  // Assigned rows have exact Col E targets
  assert.equal(data.salesKpiRows.find((r) => r.staffId === 'NV011').kpiTargetVnd, 50_000_000);
  assert.equal(data.salesKpiRows.find((r) => r.staffId === 'NV016').kpiTargetVnd, 80_000_000);

  // Unassigned rows (NV017, NV018) MUST appear with kpiTargetVnd: null, hasKpi: false, kpiStatusLabel: 'Chưa giao KPI'
  // AND NV017 MUST NOT match NV099 (VPHN) despite having identical name 'Sales 17'!
  for (const sid of ['NV017', 'NV018']) {
    const row = data.salesKpiRows.find((r) => r.staffId === sid);
    assert.ok(row, `${sid} must have its own row`);
    assert.equal(row.kpiTargetVnd, null, `${sid} blank Col E must be null, NEVER 0 or matched by name`);
    assert.equal(row.hasKpi, false);
    assert.equal(row.kpiStatusLabel, 'Chưa giao KPI');
  }

  // Only the 1 genuine cross-tab status conflict (NV039) appears in excludedConflictStaff;
  // departed (NV031) and non-KPI roles (NV032..NV036) are NOT mixed into conflict warnings!
  assert.deepEqual(
    data.excludedConflictStaff.map((r) => r.staffId),
    ['NV039'],
    'excludedConflictStaff must contain ONLY genuine cross-tab status conflict (NV039)'
  );
});

test('F2 [TC04] Unit guards: isCrossTabStatusConflictNote, partial per-staff policies never wipe active Sales, expired policy still caught', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const kpi = await importEsm('functions', '_lib', 'kpiSheetSync.js');

  // Benign Col AI notes -> MUST return false
  for (const benign of [
    '', 'OK', 'Đã đối soát', 'Không có lỗi', 'Không lệch trạng thái',
    'Thiếu SĐT', 'Chưa có email phụ', 'Nhân sự mới', 'Đang làm', 'Ghi chú khác', 'Hỗ trợ hoa hồng'
  ]) {
    assert.equal(sim.isCrossTabStatusConflictNote(benign), false, `Benign note must NOT trigger conflict: "${benign}"`);
  }

  // Genuine cross-tab status conflicts -> MUST return true
  for (const realConflict of [
    'Lệch trạng thái với tab Cách tính hoa hồng',
    'Lech trang thai cheo tab [PHAN QUYEN: ĐANG LÀM vs NHAN SU: ĐÃ NGHỈ]',
    'Xung đột chéo tab [PHÂN QUYỀN: ĐANG LÀM vs Cách tính hoa hồng: hết hiệu lực]',
    'PHÂN QUYỀN Đang làm nhưng NHÂN SỰ Đã nghỉ',
    'Tab Nhân sự ghi Tạm nghỉ | Tab Phân quyền Đang làm',
    'Trạng thái không khớp với tab Nhân sự',
    'Thiếu SĐT; Lệch trạng thái chéo tab'
  ]) {
    assert.equal(sim.isCrossTabStatusConflictNote(realConflict), true, `Real conflict MUST trigger: "${realConflict}"`);
  }

  // Partial per-staff policies (only NV016 has personal policy, NV017 has none yet, NV018 has expired 2026 policy):
  // NV016 & NV017 both stay eligible (NOT wiped!), while NV018 is caught as POLICY_EXPIRED_OR_OUT_OF_PERIOD.
  const res = kpi.resolveEligibleKpiStaffForPeriod({
    periodYm: '2027-01',
    branchCode: 'VPĐN',
    staffProfiles: [
      { staffId: 'NV016', fullName: 'Sales 16', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
      { staffId: 'NV017', fullName: 'Sales 17', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
      { staffId: 'NV018', fullName: 'Sales 18 Expired', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true }
    ],
    commissionPolicies: [
      { staffId: 'ALL', role: 'sales', effectiveFrom: '2027-01-01', ruleStatus: 'READY' },
      { staffId: 'NV016', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
      { staffId: 'NV018', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' }
    ]
  });
  assert.deepEqual(res.salesKpiRows.map((r) => r.staffId), ['NV016', 'NV017']);
  assert.equal(res.excludedConflictStaff.length, 1);
  assert.equal(res.excludedConflictStaff[0].staffId, 'NV018');
  assert.equal(res.excludedConflictStaff[0].reason, 'POLICY_EXPIRED_OR_OUT_OF_PERIOD');
});

test('F1/F2 [TC05] Static Hygiene: 0 Unicode Emoji & 0 External CDN across all owned files', () => {
  for (const rel of [
    'functions/api/ops-reports.js',
    'functions/_lib/kpiSheetSync.js',
    'functions/_lib/staffIdentityMapping.js',
    'src/views/ops/OpsRoleDashboardV696View.js',
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsReconcileView.js',
    'tests/v61148_t32_fix_f1_f2_dash_kpi.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
