'use strict';

/**
 * Times Travel CTV v6.11.98 — Comprehensive Pilot E2E & Backend Verification Suite (w-reserve-agkk)
 * Covers:
 *   - Item #7  : Quỹ dự phòng (4 approved funds = 240M/yr, delete 3 unbudgeted defaults, soft-archive with history,
 *                NEVER auto-re-seed deleted/archived funds from Sheet blank cells, no DP-KHAC fallback when deleted,
 *                actual spend NOT double-counted in P&L, ops-reconcile accepts dynamic DP-T13 / DP-QUATET)
 *   - Item #15 : Backend Dashboard default (topSalesSort='expected_profit', topCustomersSort='orderCount' when omitted)
 *   - Item #13 : AG29 / KKDAY (92,286,338đ Pilot reconcile -> auto-creates idempotent AG TOPUP in ops_agkk_fund_ledger
 *                with 0 duplicates on re-run, Live unverified A4 hold, Bank Cashflow OUT once, 0 P&L OpEx double-count,
 *                voucherScope='supplier_fund_topup' & businessCategory='FUND_COMMIT_ADVANCE', order ALLOCATE deducts
 *                fund balance with 0 extra bank cashflow)
 *   - Item #1  : Jan 2027 schedule (02/01 rest all, 09/01 PT, 16/01 ĐN, 23/01 all 3, 30/01 HN) ->
 *                VPHN=23, VPPT=23, VPĐN=23, working day auto-X, rest Saturday does NOT deduct P
 *   - Item #2  : ALL 6 roles RBAC (Founder view-all read-only, Sales own only, người chấm assigned office only,
 *                QL VP own office only, Lan Anh full reconcile/lock, KT thuế NV006 NO attendance API/export)
 *   - Item #3  : Full 23 NV (19 attendance + 4 HQ non-attendance) Pilot flow: close attendance -> calc salary/BH ->
 *                close payroll (NO Founder approval step: DNC status='approved', requiresFounderApproval=false,
 *                approvalSource='lan_anh_payroll_close', actualPaidVnd=0) -> bank-proof payment -> personal payslip only
 *   - Item #5  : AN:AO pure 2026 + mixed 2026+2027 + untick reopen + RBAC (only Lan Anh writes, Founder read-only,
 *                keeps bank statement, only records 2027 portion in 2027 PT/PC/HH/P&L)
 *   - Item #6  : Statement paste normalization (date/time/txRef/decimals), Sheet col M/X read-only vs L/W confirmed,
 *                QR match existing PTC/lock (0 duplicate receipt/points)
 *   - Item #8  : Lan Anh 1% prev-month company profit after ALL expenses (0 KPI, 0 5% retention), NV019/NV021 calculation
 *                & personal RBAC isolation
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);

const SHARED_RSA = (() => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const kid = 'kid-v61198-reserve-agkk';
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
})();

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
    TT_BRIDGE_HMAC_SECRET: 'test_bridge_hmac_secret_v61198_0123456789',
    TINGEE_CLIENT_ID_LIVE: 'tingee_live_client_v61198',
    TINGEE_SECRET_LIVE: 'tingee_secret_v61198_0123456789',
    ...extra
  };
}

function mintJwt({ email, uid = '', name = '', role = 'staff', isSuperAdmin = false }) {
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const sub = uid || `uid_${String(email || 'user').replace(/[^a-z0-9]/gi, '_')}`;
  const header = b64u({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid });
  const payload = b64u({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub,
    user_id: sub,
    email,
    email_verified: true,
    name: name || email,
    role,
    isSuperAdmin,
    iat: nowSec - 10,
    exp: nowSec + 3600
  });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), SHARED_RSA.pem).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function createMockPlatform({ initialDocs = {}, sheetValues = null, sheetTabs = null } = {}) {
  const projectId = 'timestravelctv';
  const basePath = `projects/${projectId}/databases/(default)/documents`;
  const docs = new Map();
  let txSeq = 1;
  const tabRows = { ...(sheetTabs || {}) };

  const toVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        if (val !== undefined) fields[k] = toVal(val);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };

  const fromVal = (fv) => {
    if (!fv || typeof fv !== 'object') return null;
    if ('nullValue' in fv) return null;
    if ('booleanValue' in fv) return Boolean(fv.booleanValue);
    if ('integerValue' in fv) return Number(fv.integerValue);
    if ('doubleValue' in fv) return Number(fv.doubleValue);
    if ('stringValue' in fv) return String(fv.stringValue);
    if ('timestampValue' in fv) return String(fv.timestampValue);
    if ('arrayValue' in fv) return (fv.arrayValue?.values || []).map(fromVal);
    if ('mapValue' in fv) {
      const o = {};
      for (const [k, val] of Object.entries(fv.mapValue?.fields || {})) o[k] = fromVal(val);
      return o;
    }
    return null;
  };

  const toDocJson = (relPath, obj) => {
    const fields = {};
    for (const [k, val] of Object.entries(obj || {})) {
      if (val !== undefined) fields[k] = toVal(val);
    }
    return {
      name: `${basePath}/${relPath}`,
      fields,
      createTime: '2027-01-01T00:00:00Z',
      updateTime: '2027-01-15T00:00:00Z'
    };
  };

  const fromDocJson = (d) => {
    const o = {};
    for (const [k, v] of Object.entries(d?.fields || {})) o[k] = fromVal(v);
    return o;
  };

  for (const [k, v] of Object.entries(initialDocs)) {
    docs.set(k, JSON.parse(JSON.stringify(v)));
  }

  const setDoc = (p, data) => docs.set(p, JSON.parse(JSON.stringify(data)));
  const getDoc = (p) => docs.get(p) || null;
  const listCol = (col) => Array.from(docs.entries())
    .filter(([k]) => k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/'))
    .map(([k, v]) => ({ id: k.slice(col.length + 1), data: v }));

  const fetcher = async (input, init = {}) => {
    const u = typeof input === 'string' ? input : String(input?.url || '');
    const method = String(init.method || 'GET').toUpperCase();
    const rawBody = init.body ? (typeof init.body === 'string' ? JSON.parse(init.body) : init.body) : null;

    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('googleapis.com/service_accounts/v1/jwk/') || u.includes('googleapis.com/robot/v1/metadata/jwk/')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (u.includes('/values:batchGet')) {
        const parsed = new URL(u);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((r) => {
          const m = r.match(/^'([^']+)'!/);
          const tab = m ? m[1] : '';
          return { range: r, values: tabRows[tab] || [] };
        });
        return new Response(JSON.stringify({ valueRanges }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.includes('/values:batchUpdate') || u.includes(':batchUpdate')) {
        return new Response(JSON.stringify({ totalUpdatedCells: rawBody?.data?.length || 0, replies: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.includes('fields=sheets.properties')) {
        return new Response(JSON.stringify({
          sheets: [
            { properties: { sheetId: 2026122391, title: 'QUỸ DỰ PHÒNG' } },
            { properties: { sheetId: 1001, title: '_QUY_DP_PHAN_BO_2027' } },
            { properties: { sheetId: 1002, title: 'TK công ty' } }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (sheetValues) {
        return new Response(JSON.stringify({ values: sheetValues }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx-${txSeq++}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const out = (rawBody?.documents || []).map((fullName) => {
        const p = fullName.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents\//, '');
        return docs.has(p) ? { found: toDocJson(p, docs.get(p)) } : { missing: fullName };
      });
      return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.endsWith(':commit')) {
      for (const w of (rawBody?.writes || [])) {
        if (w.update?.name) {
          const p = w.update.name.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents\//, '');
          const incoming = fromDocJson(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(p)) {
            const cur = JSON.parse(JSON.stringify(docs.get(p)));
            for (const fp of w.updateMask.fieldPaths) cur[fp] = incoming[fp];
            docs.set(p, cur);
          } else {
            docs.set(p, incoming);
          }
        } else if (w.delete) {
          const p = w.delete.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents\//, '');
          docs.delete(p);
        }
      }
      return new Response(JSON.stringify({ writeResults: (rawBody?.writes || []).map(() => ({ updateTime: new Date().toISOString() })) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.endsWith(':runQuery')) {
      const colId = rawBody?.structuredQuery?.from?.[0]?.collectionId || '';
      const f = rawBody?.structuredQuery?.where?.fieldFilter;
      const out = [];
      for (const { id, data } of listCol(colId)) {
        if (f && f.op === 'EQUAL' && data[f.field.fieldPath] !== fromVal(f.value)) continue;
        if (f && f.op === 'IN' && !(fromVal(f.value) || []).includes(data[f.field.fieldPath])) continue;
        out.push({ document: toDocJson(`${colId}/${id}`, data) });
      }
      return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    const marker = '/databases/(default)/documents/';
    const dIdx = u.indexOf(marker);
    if (dIdx >= 0) {
      const rel = decodeURIComponent(u.slice(dIdx + marker.length).split('?')[0]).replace(/^\/+|\/+$/g, '');
      const parts = rel.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const documents = listCol(parts[0]).map((x) => toDocJson(`${parts[0]}/${x.id}`, x.data));
        return new Response(JSON.stringify({ documents }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'GET' && parts.length >= 2) {
        const p = parts.join('/');
        if (!docs.has(p)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toDocJson(p, docs.get(p))), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'PATCH' && parts.length >= 2) {
        const p = parts.join('/');
        const incoming = fromDocJson(rawBody);
        docs.set(p, { ...(docs.get(p) || {}), ...incoming });
        return new Response(JSON.stringify(toDocJson(p, docs.get(p))), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url: u }), { status: 404 });
  };

  return {
    docs,
    setDoc,
    getDoc,
    listCol,
    setSheetTab: (tab, rows) => { tabRows[tab] = rows; },
    fetcher
  };
}

function makePostReq(url, jwt, bodyObj, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
}

function makeGetReq(url, jwt, extraHeaders = {}) {
  return new Request(url, {
    method: 'GET',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      ...extraHeaders
    }
  });
}

// ============================================================================
// TC01 — ITEM #7 (Quỹ dự phòng) + ITEM #15 (Dashboard defaults)
// ============================================================================
test('v6.11.98 [Item #7 & #15] Reserve Fund: 4 approved funds (240M/yr), delete 3 unbudgeted defaults, soft-archive with history, 0 auto-re-seed, 0 P&L double-count, ops-reconcile accepts DP-T13/DP-QUATET, Dashboard defaults', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const rfEngine = await importEsm('functions', '_lib', 'reserveFund2027Engine.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  rfEngine.clearReserveFund2027CacheForTest();
  const env = makeEnv();
  const plat = createMockPlatform({
    // Sheet C5:C9 has blank cells for DP-THUONG, DP-PHUCLOI, DP-KHAC -> MUST NEVER resurrect them once tombstoned!
    sheetValues: [[120000000], [24000000], [''], [''], ['']],
    initialDocs: {
      'ops_system_config/global': { activeDataEnv: 'pilot', financeLiveConfig: {} },
      'ops_system_config/default': { activeDataEnv: 'pilot', financeLiveConfig: {} },
      'portal_admins/founder@timestravel.vn': {
        email: 'founder@timestravel.vn', name: 'Mai Khánh Linh', staffId: 'NV001',
        role: 'super_admin', staffRole: 'founder', isSuperAdmin: true, isFounder: true, active: true
      },
      'portal_admins/lananh@timestravel.vn': {
        email: 'lananh@timestravel.vn', name: 'Lan Anh', staffId: 'NV005',
        role: 'accountant', staffRole: 'accountant_general', accountingSubrole: 'accountant_general',
        isGeneralAccountant: true, isStrictAccountant: true, canMutateFinanceVouchers: true,
        canReconcileBank: true, active: true
      },
      'portal_admins/sales@timestravel.vn': {
        email: 'sales@timestravel.vn', name: 'Sales Test', staffId: 'NV010',
        role: 'sales', staffRole: 'sales', active: true
      },
      // Historical voucher on DP-YEP (5,000,000đ) — deleting DP-YEP later MUST soft-archive & preserve 100% history!
      'ops_vouchers_cash/PC-DP-YEP-01': {
        voucherNo: 'PC-DP-YEP-01',
        voucherType: 'PC',
        direction: 'OUT',
        dataEnv: 'pilot',
        reconcileCategory30: 'QUY_DU_PHONG',
        reserveFundCode: 'DP-YEP',
        branchCode: 'HQ',
        amount: 5000000,
        actualPaidVnd: 5000000,
        status: 'paid',
        isPaid: true,
        isVerified: true,
        isReconciled: true,
        linkedBankTxId: 'GD-DP-YEP-01',
        statementDate: '2027-01-10',
        txDate: '2027-01-10',
        accountGroup: 'COMPANY_BANK'
      }
    }
  });

  const founderJwt = mintJwt({ email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const lanAnhJwt = mintJwt({ email: 'lananh@timestravel.vn', role: 'accountant' });
  const salesJwt = mintJwt({ email: 'sales@timestravel.vn', role: 'sales' });

  const callReports = async (jwt, bodyObj, extraHeaders = {}) => {
    const res = await reportsMod.onRequestPost({
      request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', jwt, bodyObj, extraHeaders),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, data: await res.json() };
  };

  // 1) Save/Create the 4 approved funds totaling 240,000,000đ/yr (= 20,000,000đ/month):
  //    DP-DULICH (120M), DP-YEP (24M), DP-T13 (60M), DP-QUATET (36M)
  assert.equal((await callReports(founderJwt, {
    action: 'save_reserve_fund_2027', dataEnv: 'pilot', year: 2027,
    code: 'DP-DULICH', label: 'Du lịch nhân sự', annualBudget: 120000000, fromMonth: 1, toMonth: 12, syncSheet: false
  })).status, 200);
  assert.equal((await callReports(founderJwt, {
    action: 'save_reserve_fund_2027', dataEnv: 'pilot', year: 2027,
    code: 'DP-YEP', label: 'YEP / Tổng kết năm', annualBudget: 24000000, fromMonth: 1, toMonth: 12, syncSheet: false
  })).status, 200);
  assert.equal((await callReports(founderJwt, {
    action: 'create_reserve_fund_2027', dataEnv: 'pilot', year: 2027,
    code: 'DP-T13', label: 'Thưởng tháng 13', annualBudget: 60000000, fromMonth: 1, toMonth: 12, syncSheet: false
  })).status, 200);
  assert.equal((await callReports(founderJwt, {
    action: 'create_reserve_fund_2027', dataEnv: 'pilot', year: 2027,
    code: 'DP-QUATET', label: 'Quà Tết', annualBudget: 36000000, fromMonth: 1, toMonth: 12, syncSheet: false
  })).status, 200);

  // 2) RBAC on delete_reserve_fund_2027: Sales -> 403; Founder read-only persona -> 403
  assert.equal((await callReports(salesJwt, {
    action: 'delete_reserve_fund_2027', dataEnv: 'pilot', year: 2027, code: 'DP-THUONG'
  })).status, 403, 'Sales MUST get 403 on delete_reserve_fund_2027');
  assert.equal((await callReports(founderJwt, {
    action: 'delete_reserve_fund_2027', dataEnv: 'pilot', year: 2027, code: 'DP-THUONG'
  }, { 'X-TT-Pilot-Persona': 'sales' })).status, 403, 'Read-only persona MUST get 403 on delete_reserve_fund_2027');

  // 3) Delete the 3 unbudgeted defaults (DP-THUONG, DP-PHUCLOI, DP-KHAC) -> mode='deleted' tombstone
  for (const code of ['DP-THUONG', 'DP-PHUCLOI', 'DP-KHAC']) {
    const delRes = await callReports(founderJwt, {
      action: 'delete_reserve_fund_2027', dataEnv: 'pilot', year: 2027, code
    });
    assert.equal(delRes.status, 200, `Deleting unbudgeted ${code} MUST succeed`);
    assert.equal(delRes.data.mode, 'deleted');
    assert.equal(delRes.data.deleted, true);
    assert.equal(delRes.data.archived, true);
    assert.equal(delRes.data.fund.annualBudget, null);
  }

  // 4) Fetch reserve_fund_2027 -> MUST return ONLY the 4 approved active funds (240M total, 0 resurrected defaults!)
  const rfRes = await callReports(founderJwt, {
    action: 'reserve_fund_2027', dataEnv: 'pilot', year: 2027, month: 1, forceRefresh: true
  });
  assert.equal(rfRes.status, 200);
  const activeCodes = rfRes.data.items.map((x) => x.code).sort();
  assert.deepEqual(activeCodes, ['DP-DULICH', 'DP-QUATET', 'DP-T13', 'DP-YEP'], 'ONLY 4 approved funds active; deleted defaults NEVER auto-re-seeded');
  assert.equal(rfRes.data.totals.totalAnnualBudget, 240000000);
  assert.equal(rfRes.data.totals.totalAccruedYtd, 20000000);
  assert.equal(rfRes.data.items.find((x) => x.code === 'DP-DULICH').canDelete, true, 'Default fund without history MUST allow canDelete=true');
  assert.equal(rfRes.data.items.find((x) => x.code === 'DP-YEP').hasHistory, true);
  assert.equal(rfRes.data.items.find((x) => x.code === 'DP-YEP').canArchive, true);

  // 5) Delete DP-YEP which HAS historical voucher PC-DP-YEP-01 -> soft-archives (archived=true, deleted=false) & preserves 100% history!
  const archYep = await callReports(lanAnhJwt, {
    action: 'delete_reserve_fund_2027', dataEnv: 'pilot', year: 2027, code: 'DP-YEP'
  });
  assert.equal(archYep.status, 200);
  assert.equal(archYep.data.mode, 'archived');
  assert.equal(archYep.data.hasHistory, true);
  assert.equal(archYep.data.archived, true);
  assert.equal(archYep.data.deleted, false);
  assert.ok(plat.getDoc('ops_vouchers_cash/PC-DP-YEP-01'), 'Historical voucher PC-DP-YEP-01 MUST remain 100% untouched');

  const rfAfterArch = await callReports(founderJwt, {
    action: 'reserve_fund_2027', dataEnv: 'pilot', year: 2027, month: 1
  });
  assert.deepEqual(rfAfterArch.data.items.map((x) => x.code).sort(), ['DP-DULICH', 'DP-QUATET', 'DP-T13'], 'Archived DP-YEP hidden from active catalog');
  assert.equal(rfAfterArch.data.totals.totalActualOut, 5000000, 'Historical 5M spend preserved accurately in totals');
  assert.equal(rfAfterArch.data.summary.archivedByCode['DP-YEP'].actualOut, 5000000);

  // 6) computeReserveFundSummary excludes archived/deleted from active display while keeping historical totals accurate
  const rfSum = finSchema.computeReserveFundSummary(
    { 'DP-DULICH': 120000000, 'DP-T13': 60000000, 'DP-QUATET': 36000000 },
    [{ txDate: '2027-01-10', direction: 'OUT', reserveFundCode: 'DP-YEP', amount: 5000000 }],
    '2027-01',
    {
      fundsCatalog: [
        { code: 'DP-DULICH', label: 'Du lịch nhân sự' },
        { code: 'DP-T13', label: 'Thưởng tháng 13' },
        { code: 'DP-QUATET', label: 'Quà Tết' },
        { code: 'DP-YEP', label: 'YEP', archived: true },
        { code: 'DP-KHAC', label: 'Dự phòng khác', deleted: true, archived: true }
      ]
    }
  );
  assert.equal(rfSum.items.length, 3, 'Only 3 active funds in computeReserveFundSummary items');
  assert.equal(rfSum.totals.totalActualOut, 5000000, 'Archived historical spend preserved in totals');
  assert.equal(rfSum.affectsAccountingProfit, false);

  // 7) Actual spend from reserve fund NOT double-counted in P&L + unrecognized col AJ does NOT fallback to deleted DP-KHAC
  const unified = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [{
      orderCode: 'ORD-RF-PNL', status: 'confirmed', bookingDate: '2027-01-05', checkIn: '2027-01-08', checkOut: '2027-01-10',
      branchCode: 'VPĐN', totalReceivable: 100000000, totalNet: 60000000, totalPayable: 60000000, actualReceived: 100000000, actualPaid: 60000000
    }],
    vouchers: [{
      voucherNo: 'PC-DP-T13-1', voucherType: 'PC', direction: 'OUT', reconcileCategory30: 'QUY_DU_PHONG',
      reserveFundCode: 'DP-T13', branchCode: 'HQ', amount: 4000000, actualPaidVnd: 4000000,
      status: 'paid', isPaid: true, isReconciled: true, isVerified: true, linkedBankTxId: 'GD-DP-T13-1',
      statementDate: '2027-01-15', accountGroup: 'COMPANY_BANK'
    }],
    bankTransactions: [{
      id: 'GD-UNMAPPED-AJ', txId: 'GD-UNMAPPED-AJ', direction: 'OUT', amount: 1000000,
      statementDate: '2027-01-20', branchCode: 'HQ', accountGroup: 'COMPANY_BANK',
      category30: 'QUY_DU_PHONG', reserveFundCode: 'RAW_UNKNOWN_CODE', status: 'confirmed'
    }],
    reserveFunds: [
      { code: 'DP-DULICH', label: 'Du lịch', annualBudget: 120000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-YEP', label: 'YEP', annualBudget: 24000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-T13', label: 'T13', annualBudget: 60000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-QUATET', label: 'Quà Tết', annualBudget: 36000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-KHAC', label: 'Khác', archived: true, deleted: true, annualBudget: null }
    ]
  });
  // Booking profit = 40M; Actual reserve spend = 4M + 1M = 5M (counted ONCE, NOT in Group II OpEx!)
  const g2 = unified.groups.find((g) => g.id === 'GROUP_II_COSTS');
  const g7 = unified.groups.find((g) => g.id === 'GROUP_VII_COMPANY_NET_PL');
  assert.equal(g2.actual.TOTAL, 60000000, 'Reserve spend MUST NOT be counted in Group II OpEx');
  assert.equal(g7.actual.TOTAL, 40000000 - 5000000, 'Group VII actual = 40M - 5M reserve spend ONCE = 35M');
  assert.equal(g7.projected.TOTAL, 40000000 - 20000000, 'Group VII projected = 40M - 20M accrual = 20M');
  assert.equal(unified.reserveFundLink.byFund.some((f) => f.code === 'DP-KHAC'), false, 'Unrecognized AJ MUST NOT fallback to deleted DP-KHAC');
  assert.ok(unified.reserveFundLink.byFund.some((f) => f.code === 'RAW_UNKNOWN_CODE'), 'Unrecognized AJ preserves raw code');

  // 8) ops-reconcile.js accepts dynamic codes DP-T13 & DP-QUATET (no 400 INVALID_RESERVE_FUND_CODE!)
  for (const dynCode of ['DP-T13', 'DP-QUATET']) {
    const syncRowRes = await recMod.onRequestPost({
      request: makePostReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, {
        action: 'sync_reconcile_2027_sheet_row',
        dataEnv: 'pilot',
        dryRun: true,
        sourceGroup: 'COMPANY_BANK',
        rowIndex: 10,
        reserveFundCode: dynCode
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(syncRowRes.status, 200, `sync_reconcile_2027_sheet_row MUST accept ${dynCode}`);
    const syncRowJson = await syncRowRes.json();
    assert.equal(syncRowJson.ok, true);
    assert.equal(syncRowJson.batchUpdatePayload.data[0].values[0][0], dynCode);
  }

  // 9) Item #15: Dashboard defaults to topSalesSort='expected_profit' and topCustomersSort='orderCount' when omitted!
  const dashRes = await callReports(founderJwt, {
    action: 'role_dashboard_v696',
    dataEnv: 'pilot',
    ym: '2027-01'
  });
  assert.equal(dashRes.status, 200);
  assert.equal(dashRes.data.filters.topSalesSort, 'expected_profit', 'Item #15: default topSalesSort MUST be expected_profit');
  assert.equal(dashRes.data.filters.topCustomersSort, 'orderCount', 'Item #15: default topCustomersSort MUST be orderCount');

  rfEngine.clearReserveFund2027CacheForTest();
});

// ============================================================================
// TC02 — ITEM #13: AG29 / KKDAY Auto-Ledger TOPUP + Kill P&L Double-Counting
// ============================================================================
test('v6.11.98 [Item #13] AG29 92,286,338đ Pilot reconcile -> idempotent AG TOPUP in ops_agkk_fund_ledger (0 dup), Live A4 hold, Bank Cashflow OUT once, 0 P&L OpEx double-count, order ALLOCATE 0 bank cashflow', async () => {
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  const env = makeEnv();
  const plat = createMockPlatform({
    initialDocs: {
      'ops_system_config/global': { activeDataEnv: 'pilot', financeLiveConfig: {} },
      'ops_system_config/default': { activeDataEnv: 'pilot', financeLiveConfig: {} },
      'portal_admins/lananh@timestravel.vn': {
        email: 'lananh@timestravel.vn', name: 'Lan Anh', staffId: 'NV005',
        role: 'accountant', staffRole: 'accountant_general', accountingSubrole: 'accountant_general',
        isGeneralAccountant: true, isStrictAccountant: true, isAccountant: true,
        canMutateFinanceVouchers: true, canReconcileBank: true, canClassifyCashflow: true,
        permissions: { col_BZ: true, canClassifyCashflow: true }, active: true
      },
      'ops_bank_transactions/GD_AG29_PILOT': {
        txId: 'GD_AG29_PILOT',
        dataEnv: 'pilot',
        direction: 'OUT',
        amount: 92286338,
        debitVnd: 92286338,
        creditVnd: 0,
        bankPayerName: 'CONG TY TNHH THE GIOI VE RE',
        description: 'MBCT Ag29 up',
        txDate: '2027-01-02',
        statementDate: '2027-01-02',
        txRef: 'FT270102AG29PILOT',
        fundAccountGroup: 'COMPANY_BANK',
        accountGroup: 'COMPANY_ACCOUNT',
        linkedVoucherNo: 'PC_AG29_01',
        status: 'allocated'
      },
      'ops_vouchers_cash/PC_AG29_01': {
        voucherNo: 'PC_AG29_01',
        voucherType: 'PC',
        voucherScope: 'operating_expense', // legacy bad scope -> MUST be fixed to supplier_fund_topup!
        businessCategory: 'OPEX_OTHER',
        opexGroup: 'OPEX_OTHER',
        direction: 'OUT',
        dataEnv: 'pilot',
        amount: 92286338,
        actualPaidVnd: 92286338,
        status: 'paid',
        isPaid: true,
        isVerified: true,
        isReconciled: true,
        linkedBankTxId: 'GD_AG29_PILOT',
        statementDate: '2027-01-02',
        txDate: '2027-01-02',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK'
      },
      // Live tx with unverified STK A4 -> MUST HOLD auto-topup!
      'ops_bank_transactions/GD_AG29_LIVE': {
        txId: 'GD_AG29_LIVE',
        dataEnv: 'live',
        direction: 'OUT',
        amount: 92286338,
        bankPayerName: 'CONG TY TNHH THE GIOI VE RE',
        description: 'MBCT Ag29 up',
        txDate: '2027-01-02',
        statementDate: '2027-01-02',
        txRef: 'FT270102AG29LIVE',
        fundAccountGroup: 'COMPANY_BANK',
        status: 'allocated'
      }
    }
  });

  const lanAnhJwt = mintJwt({ email: 'lananh@timestravel.vn', role: 'accountant' });
  const callRec = async (bodyObj) => {
    const res = await recMod.onRequestPost({
      request: makePostReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, bodyObj),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, data: await res.json() };
  };

  // 1) Classify AG29 92,286,338đ on Pilot -> auto-writes AG TOPUP in ops_agkk_fund_ledger + fixes PC scope!
  const cls1 = await callRec({
    action: 'save_cashflow_classify',
    dataEnv: 'pilot',
    txId: 'GD_AG29_PILOT',
    category30: 'NAP_QUY_NCC',
    syncToSheet: false
  });
  assert.equal(cls1.status, 200);
  assert.equal(cls1.data.businessCategory, 'FUND_COMMIT_ADVANCE');
  assert.equal(cls1.data.agkkAutoTopup.supplierCode, 'AG');
  assert.equal(cls1.data.agkkAutoTopup.created, true);
  assert.equal(cls1.data.agkkAutoTopup.held, false);
  assert.equal(cls1.data.agkkAutoTopup.amountVnd, 92286338);

  const pcAfter = plat.getDoc('ops_vouchers_cash/PC_AG29_01');
  assert.equal(pcAfter.voucherScope, 'supplier_fund_topup');
  assert.equal(pcAfter.businessCategory, 'FUND_COMMIT_ADVANCE');
  assert.equal(pcAfter.opexGroup, '');

  const ledgerDocs1 = plat.listCol('ops_agkk_fund_ledger').filter((x) => x.data.dataEnv === 'pilot' && x.data.txType === 'TOPUP');
  assert.equal(ledgerDocs1.length, 1, 'Exactly 1 AG TOPUP entry created in ops_agkk_fund_ledger');
  assert.equal(ledgerDocs1[0].data.amountVnd, 92286338);
  assert.equal(ledgerDocs1[0].data.createsBankDebit, true);

  // 2) Re-run classify on same tx -> 100% idempotent (0 duplicates!)
  const cls2 = await callRec({
    action: 'save_cashflow_classify',
    dataEnv: 'pilot',
    txId: 'GD_AG29_PILOT',
    category30: 'NAP_QUY_NCC',
    syncToSheet: false
  });
  assert.equal(cls2.status, 200);
  assert.equal(cls2.data.agkkAutoTopup.created, false);
  assert.equal(cls2.data.agkkAutoTopup.idempotent, true);
  assert.equal(plat.listCol('ops_agkk_fund_ledger').filter((x) => x.data.dataEnv === 'pilot' && x.data.txType === 'TOPUP').length, 1);

  // 3) Live with unverified A4 -> HELD (0 ledger entry written on Live!)
  const clsLive = await callRec({
    action: 'save_cashflow_classify',
    dataEnv: 'live',
    txId: 'GD_AG29_LIVE',
    category30: 'NAP_QUY_NCC',
    sheetA4Text: 'CHƯA XÁC MINH',
    syncToSheet: false
  });
  assert.equal(clsLive.status, 200);
  assert.equal(clsLive.data.agkkAutoTopup.held, true);
  assert.equal(clsLive.data.agkkAutoTopup.code, 'SUPPLIER_BANK_UNVERIFIED');
  assert.equal(plat.listCol('ops_agkk_fund_ledger').filter((x) => x.data.dataEnv === 'live').length, 0);

  // 4) Order ALLOCATE (30,000,000đ) deducts AG fund balance to 62,286,338đ with 0 extra bank cashflow!
  const allocRes = await callRec({
    action: 'submit_agkk_transaction',
    dataEnv: 'pilot',
    supplierCode: 'AG',
    txType: 'ALLOCATE',
    txDate: '2027-01-10',
    orderCode: 'TIMESBK-AG-01',
    amountVnd: 30000000,
    allocationId: 'ALLOC_AG_01'
  });
  assert.equal(allocRes.status, 200);
  assert.equal(allocRes.data.transaction.createsBankDebit, false);
  assert.equal(allocRes.data.transaction.bankCashflowImpactVnd, 0);
  assert.equal(allocRes.data.summary.topupVnd, 92286338);
  assert.equal(allocRes.data.summary.allocatedVnd, 30000000);
  assert.equal(allocRes.data.summary.closingBalanceVnd, 62286338);

  // 5) P&L & Cashflow check: Top-up 92,286,338đ counts ONCE in Bank Cashflow OUT, 0đ in P&L OpEx!
  //    Order sale=35M, NET=30M -> booking profit=5M (NOT 5M - 92.28M = -87.28M!)
  const orders = [{
    orderCode: 'TIMESBK-AG-01', status: 'confirmed', bookingDate: '2027-01-10', checkIn: '2027-01-12', checkOut: '2027-01-13',
    branchCode: 'VPĐN', totalReceivable: 35000000, actualReceived: 35000000, totalNet: 30000000, totalPayable: 30000000,
    actualPaid: 30000000, netMissingCount: 0, orderProfit: 5000000
  }];
  const threeMetrics = finSchema.computeThreeFinancialMetrics(orders, [pcAfter]);
  assert.equal(threeMetrics.operatingExpenseTotal, 0, 'NAP_QUY_NCC / FUND_COMMIT_ADVANCE MUST NEVER count in operatingExpenseTotal');
  assert.equal(threeMetrics.profitAfterOperatingExpenses, 5000000);

  const unified = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders,
    vouchers: [pcAfter]
  });
  const g7 = unified.groups.find((g) => g.id === 'GROUP_VII_COMPANY_NET_PL');
  assert.equal(unified.cashflowByAccount.total.outVnd, 92286338, 'Top-up counts ONCE as Bank Cashflow OUT');
  assert.equal(g7.actual.TOTAL, 5000000, '0 P&L OpEx double-counting from AG29 top-up; booking profit = 5,000,000đ');
  assert.equal(g7.projected.TOTAL, 5000000);
});

// ============================================================================
// TC03 — ITEM #1 (Jan 2027 schedule: 23 công all 3 offices) + ITEM #2 (ALL 6 roles RBAC)
// ============================================================================
test('v6.11.98 [Item #1 & #2] Jan 2027 schedule (02/01 rest all, 09/01 PT, 16/01 ĐN, 23/01 all 3, 30/01 HN) -> 23 công VPHN/VPPT/VPĐN, rest day no P deduct, & ALL 6 roles RBAC verified', async () => {
  const attApi = await importEsm('functions', 'api', 'ops-attendance.js');
  const env = makeEnv();

  const staffDocs = {
    // 1. Founder (NV001): view-all read-only
    'ops_staff_profiles/pilot__NV001': {
      dataEnv: 'pilot', staffId: 'NV001', name: 'Mai Khánh Linh', email: 'founder@timestravel.vn', klvEmail: 'founder@timestravel.vn',
      active: true, status: 'ĐANG LÀM', isSuperAdmin: true, isFounder: true, isFounderViewer: true, role: 'founder', staffRole: 'founder',
      attendanceOffice: 'NONE', costCenterOffice: 'HQ', attendanceViewScope: 'all', canViewDutySchedule: true
    },
    // 2. Sales (NV010): own only
    'ops_staff_profiles/pilot__NV010': {
      dataEnv: 'pilot', staffId: 'NV010', name: 'Sales PT', email: 'salespt@timestravel.vn', klvEmail: 'salespt@timestravel.vn',
      active: true, status: 'ĐANG LÀM', role: 'sales', staffRole: 'sales',
      attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', attendanceViewScope: 'own', canViewDutySchedule: true,
      hireDate: '2025-01-01', leaveStartDate: '2025-01-01'
    },
    // 3. Người chấm công (NV007): assigned office VPPT only
    'ops_staff_profiles/pilot__NV007': {
      dataEnv: 'pilot', staffId: 'NV007', name: 'Phương Linh', email: 'ados@timestravel.vn', klvEmail: 'ados@timestravel.vn',
      active: true, status: 'ĐANG LÀM', role: 'accountant_payment', staffRole: 'accountant_payment',
      attendanceOffice: 'VPPT', costCenterOffice: 'HQ', attendanceViewScope: 'office', canViewDutySchedule: true,
      canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT',
      hireDate: '2025-01-01', leaveStartDate: '2025-01-01'
    },
    // 4. QL VP (NV015): VPĐN own office only
    'ops_staff_profiles/pilot__NV015': {
      dataEnv: 'pilot', staffId: 'NV015', name: 'QL VP Đà Nẵng', email: 'qldn@timestravel.vn', klvEmail: 'qldn@timestravel.vn',
      active: true, status: 'ĐANG LÀM', role: 'manager', staffRole: 'manager', branchCode: 'VPĐN',
      attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', attendanceViewScope: 'office', canViewDutySchedule: true,
      hireDate: '2025-01-01', leaveStartDate: '2025-01-01'
    },
    // Extra staff in VPHN for cross-office verification
    'ops_staff_profiles/pilot__NV020': {
      dataEnv: 'pilot', staffId: 'NV020', name: 'Sales HN', email: 'saleshn@timestravel.vn', klvEmail: 'saleshn@timestravel.vn',
      active: true, status: 'ĐANG LÀM', role: 'sales', staffRole: 'sales', branchCode: 'VPHN',
      attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', attendanceViewScope: 'own', canViewDutySchedule: true,
      hireDate: '2025-01-01', leaveStartDate: '2025-01-01'
    },
    // 5. Lan Anh (NV005): full reconcile / lock
    'ops_staff_profiles/pilot__NV005': {
      dataEnv: 'pilot', staffId: 'NV005', name: 'Lan Anh', email: 'lananh@timestravel.vn', klvEmail: 'lananh@timestravel.vn',
      active: true, status: 'ĐANG LÀM', role: 'accountant_general', staffRole: 'accountant_general',
      attendanceOffice: 'NONE', costCenterOffice: 'HQ', attendanceViewScope: 'all', canViewDutySchedule: true,
      canReconcileAttendance: true, canCloseCompanyAttendance: true, canAdjustAnnualLeave: true
    },
    // 6. KT thuế (NV006): NO attendance API / export
    'ops_staff_profiles/pilot__NV006': {
      dataEnv: 'pilot', staffId: 'NV006', name: 'KT Thuế', email: 'tax@timestravel.vn', klvEmail: 'tax@timestravel.vn',
      active: true, status: 'ĐANG LÀM', role: 'accountant_tax', staffRole: 'accountant_tax', accountingSubrole: 'accountant_tax',
      attendanceOffice: 'NONE', costCenterOffice: 'HQ', attendanceViewScope: 'none', canViewDutySchedule: false
    }
  };
  const portalAdmins = {};
  for (const doc of Object.values(staffDocs)) {
    portalAdmins[`portal_admins/${doc.email}`] = doc;
  }

  const plat = createMockPlatform({
    initialDocs: {
      'ops_system_config/default': { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true },
      ...staffDocs,
      ...portalAdmins
    }
  });

  const callAtt = async (email, method, pathQ, bodyObj = null) => {
    const tok = mintJwt({ email, isSuperAdmin: email === 'founder@timestravel.vn' });
    const req = method === 'GET'
      ? makeGetReq(`https://ctv.timestravel.vn${pathQ}`, tok)
      : makePostReq(`https://ctv.timestravel.vn${pathQ}`, tok, bodyObj);
    const res = method === 'GET'
      ? await attApi.onRequestGet({ request: req, env, fetcher: plat.fetcher })
      : await attApi.onRequestPost({ request: req, env, fetcher: plat.fetcher });
    return { status: res.status, data: await res.json() };
  };

  // Item #1: Publish Jan 2027 schedule (02/01 rest all, 09/01 PT, 16/01 ĐN, 23/01 all 3, 30/01 HN)
  const pub = await callAtt('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_duty_schedule',
    ym: '2027-01',
    saturdays: {
      '2027-01-02': [],
      '2027-01-09': ['VPPT'],
      '2027-01-16': ['VPĐN'],
      '2027-01-23': ['VPHN', 'VPPT', 'VPĐN'],
      '2027-01-30': ['VPHN']
    },
    companyEvents: []
  });
  assert.equal(pub.status, 200);
  assert.equal(pub.data.schedule.standardWorkdaysByOffice.VPHN.standardDays, 23, 'VPHN = 23 công');
  assert.equal(pub.data.schedule.standardWorkdaysByOffice.VPPT.standardDays, 23, 'VPPT = 23 công');
  assert.equal(pub.data.schedule.standardWorkdaysByOffice['VPĐN'].standardDays, 23, 'VPĐN = 23 công');

  // Verify working day auto-X (evaluated at end-of-month 2027-01-31 via opsAttendanceCore), 01/01 NL, and rest Saturday 02/01 is OFF (0 P deducted!)
  const attCore = await importEsm('functions', '_lib', 'opsAttendanceCore.js');
  const monthlyAll = await callAtt('lananh@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2027-01&office=ALL');
  assert.equal(monthlyAll.status, 200);
  const nv10Row = monthlyAll.data.rows.find((r) => r.staffId === 'NV010');
  assert.equal(nv10Row.daysByDate['2027-01-01'].code, 'NL', '01/01 = NL');
  assert.equal(nv10Row.daysByDate['2027-01-02'].code, 'OFF', '02/01 rest Saturday = OFF');
  assert.equal(nv10Row.daysByDate['2027-01-16'].code, 'OFF', 'VPPT rest Saturday 16/01 = OFF (no P deduction)');
  assert.equal(Number(nv10Row.leaveDays ?? 0), 0, 'Rest Saturday MUST NOT deduct P');

  // Verify end-of-month auto-X across all 23 working days (incl. VPPT duty Saturdays 09/01 & 23/01) while rest Saturdays remain OFF (0 P!)
  const janFull = attCore.computeStaffMonthAttendance({
    staff: staffDocs['ops_staff_profiles/pilot__NV010'],
    ym: '2027-01',
    dutySchedule: pub.data.schedule,
    monthDoc: { cells: {} },
    todayIso: '2027-01-31'
  });
  const dayCode = (iso) => {
    const entry = Array.isArray(janFull.days)
      ? janFull.days.find((d) => d.date === iso)
      : janFull.days?.[iso];
    return entry?.code || '';
  };
  assert.equal(dayCode('2027-01-01'), 'NL', '01/01 = NL');
  assert.equal(dayCode('2027-01-02'), 'OFF', '02/01 rest Saturday = OFF');
  assert.equal(dayCode('2027-01-04'), 'X', 'Working Monday 04/01 auto-X');
  assert.equal(dayCode('2027-01-09'), 'X', 'VPPT duty Saturday 09/01 auto-X');
  assert.equal(dayCode('2027-01-16'), 'OFF', 'VPPT rest Saturday 16/01 = OFF');
  assert.equal(dayCode('2027-01-23'), 'X', 'All-3 duty Saturday 23/01 auto-X');
  assert.equal(janFull.standardDays, 23);
  assert.equal(janFull.paidDays, 23, '22 auto-X + 1 NL = 23 công');
  assert.equal(janFull.leaveDays, 0, 'Rest Saturdays MUST NOT deduct P');

  // Item #2: Verify ALL 6 roles RBAC
  // Role 1 — Founder: view-all OK (200), write mark/close BLOCKED (403)
  assert.equal((await callAtt('founder@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2027-01&office=ALL')).status, 200);
  assert.equal((await callAtt('founder@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: '2027-01', changes: [{ staffId: 'NV010', date: '2027-01-01', code: 'P' }]
  })).status, 403, 'Founder MUST be read-only (403 on write)');

  // Role 2 — Sales: own only (cannot access company monthly/daily/export -> 403)
  assert.equal((await callAtt('salespt@timestravel.vn', 'GET', '/api/ops-attendance?action=my_attendance&ym=2027-01')).status, 200);
  assert.equal((await callAtt('salespt@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2027-01&office=ALL')).status, 403);
  assert.equal((await callAtt('salespt@timestravel.vn', 'GET', '/api/ops-attendance?action=export_monthly&ym=2027-01&office=VPPT')).status, 403);

  // Role 3 — Người chấm công (NV007 assigned VPPT): can mark VPPT (200), blocked on VPHN (403)
  assert.equal((await callAtt('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: '2027-01', changes: [{ staffId: 'NV010', date: '2027-01-01', code: 'NL' }]
  })).status, 200, 'NV007 marker can mark assigned office VPPT');
  assert.equal((await callAtt('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: '2027-01', changes: [{ staffId: 'NV020', date: '2027-01-01', code: 'NL' }]
  })).status, 403, 'NV007 marker MUST be 403 on unassigned office VPHN');

  // Role 4 — QL VP (VPĐN): own office VPĐN OK, other office VPHN blocked/clamped
  const qlDn = await callAtt('qldn@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2027-01&office=VPĐN');
  assert.equal(qlDn.status, 200);
  assert.ok(qlDn.data.rows.every((r) => r.attendanceOffice === 'VPĐN'), 'QL VP sees ONLY own office VPĐN');
  const qlOther = await callAtt('qldn@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2027-01&office=VPHN');
  assert.ok(qlOther.status === 403 || qlOther.data.rows.every((r) => r.attendanceOffice === 'VPĐN'), 'QL VP cannot read VPHN staff');

  // Role 5 — Lan Anh: full reconcile & close
  const closeRes = await callAtt('lananh@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'close_company_attendance', ym: '2027-01', confirmEarlyPilotClose: true
  });
  assert.equal(closeRes.status, 200);

  // Role 6 — KT thuế (NV006): NO attendance API / export (403 across daily, monthly, export_monthly!)
  assert.equal((await callAtt('tax@timestravel.vn', 'GET', '/api/ops-attendance?action=daily&date=2027-01-04&office=ALL')).status, 403, 'KT thuế NV006 MUST get 403 on attendance daily');
  assert.equal((await callAtt('tax@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2027-01&office=ALL')).status, 403, 'KT thuế NV006 MUST get 403 on attendance monthly');
  assert.equal((await callAtt('tax@timestravel.vn', 'GET', '/api/ops-attendance?action=export_monthly&ym=2027-01&office=ALL')).status, 403, 'KT thuế NV006 MUST get 403 on attendance export');
});

// ============================================================================
// TC04 — ITEM #3: Full 23 NV (19 attendance + 4 HQ non-attendance) Pilot E2E (NO Founder approval on payroll close!)
// ============================================================================
test('v6.11.98 [Item #3] Full 23 NV (19 attendance + 4 HQ non-attendance) Pilot flow: close attendance -> rules/BH -> close payroll (DNC status=approved, NO Founder approval!) -> payment -> own payslip only', async () => {
  const attApi = await importEsm('functions', 'api', 'ops-attendance.js');
  const payrollApi = await importEsm('functions', 'api', 'ops-payroll.js');
  const env = makeEnv();

  const initialDocs = {
    'ops_system_config/default': { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true }
  };

  // 4 HQ non-attendance staff (NV001..NV004/NV005 pattern: NV005 Lan Anh + 3 HQ fixed staff)
  const hqStaff = [
    {
      staffId: 'NV005', name: 'Lan Anh', email: 'lananh@timestravel.vn', role: 'accountant_general',
      attendanceViewScope: 'all', canViewDutySchedule: true, canReconcileAttendance: true, canCloseCompanyAttendance: true,
      canViewCompanyPayroll: true, canManagePayrollRules: true, canDraftPayroll: true, canClosePayroll: true
    },
    { staffId: 'NV002', name: 'HQ Staff 2', email: 'hq2@timestravel.vn', role: 'ceo' },
    { staffId: 'NV003', name: 'HQ Staff 3', email: 'hq3@timestravel.vn', role: 'it' },
    { staffId: 'NV004', name: 'HQ Staff 4', email: 'hq4@timestravel.vn', role: 'product' }
  ];
  for (const s of hqStaff) {
    const doc = {
      dataEnv: 'pilot', staffId: s.staffId, name: s.name, email: s.email, klvEmail: s.email,
      active: true, status: 'ĐANG LÀM', role: s.role, staffRole: s.role,
      attendanceOffice: 'NONE', costCenterOffice: 'HQ',
      payrollRbacSource: 'sheet_ch_cl', canViewPersonalPayslip: true,
      ...s
    };
    initialDocs[`ops_staff_profiles/pilot__${s.staffId}`] = doc;
    initialDocs[`portal_admins/${s.email}`] = doc;
  }

  // 19 attendance staff distributed across VPPT (7), VPĐN (6), VPHN (6)
  const offices19 = [
    ...Array(7).fill('VPPT'),
    ...Array(6).fill('VPĐN'),
    ...Array(6).fill('VPHN')
  ];
  const all23StaffIds = hqStaff.map((s) => s.staffId);
  offices19.forEach((off, idx) => {
    const num = 10 + idx;
    const staffId = `NV0${num}`;
    const email = `staff${num}@timestravel.vn`;
    all23StaffIds.push(staffId);
    const isDutyPublisher = idx === 0;
    const doc = {
      dataEnv: 'pilot', staffId, name: `Nhân sự ${staffId}`, email, klvEmail: email,
      active: true, status: 'ĐANG LÀM', role: 'sales', staffRole: 'sales',
      attendanceOffice: off, costCenterOffice: off,
      attendanceViewScope: isDutyPublisher ? 'all' : 'own',
      canViewDutySchedule: true,
      ...(isDutyPublisher ? { canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT' } : {}),
      hireDate: '2025-01-01', leaveStartDate: '2025-01-01',
      payrollRbacSource: 'sheet_ch_cl', canViewPersonalPayslip: true
    };
    initialDocs[`ops_staff_profiles/pilot__${staffId}`] = doc;
    initialDocs[`portal_admins/${email}`] = doc;
  });

  const plat = createMockPlatform({ initialDocs });
  const callApi = async (mod, email, method, pathQ, bodyObj = null) => {
    const tok = mintJwt({ email });
    const req = method === 'GET'
      ? makeGetReq(`https://ctv.timestravel.vn${pathQ}`, tok)
      : makePostReq(`https://ctv.timestravel.vn${pathQ}`, tok, bodyObj);
    const res = method === 'GET'
      ? await mod.onRequestGet({ request: req, env, fetcher: plat.fetcher })
      : await mod.onRequestPost({ request: req, env, fetcher: plat.fetcher });
    return { status: res.status, data: await res.json() };
  };

  // 1) Publish Jan 2027 duty schedule & close attendance
  assert.equal((await callApi(attApi, 'staff10@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_duty_schedule',
    ym: '2027-01',
    saturdays: { '2027-01-09': ['VPPT'], '2027-01-16': ['VPĐN'], '2027-01-23': ['VPHN', 'VPPT', 'VPĐN'], '2027-01-30': ['VPHN'] },
    companyEvents: []
  })).status, 200);

  const closeAtt = await callApi(attApi, 'lananh@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'close_company_attendance', ym: '2027-01', confirmEarlyPilotClose: true
  });
  assert.equal(closeAtt.status, 200);
  assert.equal(closeAtt.data.payrollRunCreated, true);

  // 2) Save rules for all 23 NV (4 HQ fixed + 19 by_days) & manual BH batch
  for (const sid of all23StaffIds) {
    const prof = initialDocs[`ops_staff_profiles/pilot__${sid}`];
    const isHq = prof.attendanceOffice === 'NONE';
    const sr = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
      action: 'save_rule',
      ym: '2027-01',
      staffId: sid,
      payType: isHq ? 'fixed' : 'by_days',
      baseSalaryVnd: isHq ? 15000000 : 12000000,
      costCenterOffice: prof.costCenterOffice,
      attendanceOffice: prof.attendanceOffice,
      participatesInsurance: !isHq
    });
    assert.equal(sr.status, 200, `save_rule for ${sid} MUST succeed`);
  }

  const insEntries = all23StaffIds.map((sid) => {
    const prof = initialDocs[`ops_staff_profiles/pilot__${sid}`];
    const isHq = prof.attendanceOffice === 'NONE';
    return isHq
      ? { staffId: sid, participatesInsurance: false }
      : { staffId: sid, participatesInsurance: true, employerAmountVnd: 1000000, employeeAmountVnd: 200000, adjustmentAmountVnd: 0 };
  });
  const insRes = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_insurance_batch', ym: '2027-01', entries: insEntries
  });
  assert.equal(insRes.status, 200);

  // 3) Close payroll directly by Lan Anh -> verify 23 lines & DNC status === 'approved' (NO Founder approval queue!)
  const closePr = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'close_payroll_run', ym: '2027-01', expectedVersion: insRes.data.version
  });
  assert.equal(closePr.status, 200);
  assert.equal(closePr.data.run.status, 'CLOSED');
  assert.equal(closePr.data.run.lines.length, 23, 'All 23 NV (19 attendance + 4 HQ) MUST be in closed payroll run');

  const dncDocs = plat.listCol('ops_disbursement_proposals');
  assert.equal(dncDocs.length, 24, '23 salary DNCs + 1 agency insurance DNC');
  for (const { data: d } of dncDocs) {
    assert.equal(d.status, 'approved', 'Item #3: Payroll close DNC MUST be approved directly (NO extra Founder approval step!)');
    assert.equal(d.requiresFounderApproval, false);
    assert.equal(d.approvalSource, 'lan_anh_payroll_close');
    assert.equal(d.approvedAmountVnd, d.amountVnd);
    assert.equal(d.actualPaidVnd, 0, 'Zero virtual Da chi before bank proof');
  }

  // 4) Record bank-proof payment on NV010 salary obligation -> PAID + DNC mirror paid
  const obs = await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', '/api/ops-payroll?action=obligations&ym=2027-01');
  const nv10Ob = obs.data.obligations.find((o) => o.staffId === 'NV010' && o.obligationType === 'salary');
  assert.ok(nv10Ob);
  assert.equal(nv10Ob.proposal.status, 'approved');
  assert.equal(nv10Ob.proposal.requiresFounderApproval, false);

  const payRes = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment',
    obligationId: nv10Ob.docId,
    bankTxId: 'VCB-23NV-001',
    statementDate: '2027-02-05',
    amountVnd: nv10Ob.amountVnd
  });
  assert.equal(payRes.status, 200);
  assert.equal(payRes.data.obligation.status, 'PAID');
  assert.equal(plat.getDoc(`ops_disbursement_proposals/${nv10Ob.proposalDocId}`).status, 'paid');

  // 5) Personal payslip returns ONLY actor's own line (0 peer leak!)
  const slip10 = await callApi(payrollApi, 'staff10@timestravel.vn', 'GET', '/api/ops-payroll?action=my_payslip&ym=2027-01');
  assert.equal(slip10.status, 200);
  assert.equal(slip10.data.payslip.staffId, 'NV010');
  assert.equal((await callApi(payrollApi, 'staff10@timestravel.vn', 'GET', '/api/ops-payroll?action=run&ym=2027-01')).status, 403);
});

// ============================================================================
// TC05 — ITEM #5: Booking 2026 AN:AO Pure + Mixed + Untick Reopen + RBAC
// ============================================================================
test('v6.11.98 [Item #5] Booking 2026 AN:AO: only Lan Anh writes (Founder read-only 403), pure 2026 keeps bank stmt & closes PTC, mixed 2026+2027 isolates 2027 slice, untick reopens cleanly', async () => {
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const env = makeEnv();

  const plat = createMockPlatform({
    initialDocs: {
      'ops_system_config/default': { activeDataEnv: 'pilot', booking2026SheetWritebackLive: false, financeLiveConfig: {} },
      'portal_admins/founder@timestravel.vn': {
        email: 'founder@timestravel.vn', name: 'Mai Khánh Linh', staffId: 'NV001',
        role: 'founder', staffRole: 'founder', isSuperAdmin: true, isFounder: true, isFounderViewer: true, active: true
      },
      'portal_admins/lananh@timestravel.vn': {
        email: 'lananh@timestravel.vn', name: 'Lan Anh', staffId: 'NV005',
        role: 'accountant', staffRole: 'accountant_general', accountingSubrole: 'accountant_general',
        isGeneralAccountant: true, isStrictAccountant: true, isAccountant: true,
        canMutateFinanceVouchers: true, canReconcileBank: true, active: true
      },
      'ops_bank_transactions/GD_B26_PURE': {
        txId: 'GD_B26_PURE', dataEnv: 'pilot', direction: 'IN', amount: 8000000,
        allocatedAmount: 0, remainingAmount: 8000000, txDate: '2027-01-04', statementDate: '2027-01-04',
        txRef: 'FT270104B26P', fundAccountGroup: 'COMPANY_BANK', linkedPtcVoucherNo: 'PTC_B26_1',
        linkedVoucherNo: 'PTC_B26_1', status: 'pending_ptc'
      },
      'ops_vouchers_cash/PTC_B26_1': {
        voucherNo: 'PTC_B26_1', voucherType: 'PTC', dataEnv: 'pilot', direction: 'IN',
        amount: 8000000, allocatedAmount: 0, remainingAmount: 8000000,
        linkedBankTxId: 'GD_B26_PURE', status: 'pending'
      },
      'ops_bank_transactions/GD_B26_MIX': {
        txId: 'GD_B26_MIX', dataEnv: 'pilot', direction: 'IN', amount: 10000000,
        allocatedAmount: 0, remainingAmount: 10000000, txDate: '2027-01-05', statementDate: '2027-01-05',
        txRef: 'FT270105B26M', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated'
      }
    }
  });

  const founderJwt = mintJwt({ email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const lanAnhJwt = mintJwt({ email: 'lananh@timestravel.vn', role: 'accountant' });
  const callRec = async (jwt, bodyObj) => {
    const res = await recMod.onRequestPost({
      request: makePostReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, bodyObj),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, data: await res.json() };
  };

  // 1) RBAC: Founder read-only on list_booking_2026 (200) & 403 on classify_booking_2026!
  assert.equal((await callRec(founderJwt, { action: 'list_booking_2026', dataEnv: 'pilot' })).status, 200);
  assert.equal((await callRec(founderJwt, {
    action: 'classify_booking_2026', dataEnv: 'pilot', txId: 'GD_B26_PURE', mode: 'PURE_2026', syncToSheet: false
  })).status, 403, 'Founder MUST be read-only (403 on classify_booking_2026)');

  // 2) Lan Anh marks PURE_2026 -> keeps bank statement intact, closes PTC_B26_1, 0 2027 PT/PC
  const pureRes = await callRec(lanAnhJwt, {
    action: 'classify_booking_2026', dataEnv: 'pilot', txId: 'GD_B26_PURE', mode: 'PURE_2026',
    orderRef: 'BK2026-001', note: 'Thu booking 2026', syncToSheet: false
  });
  assert.equal(pureRes.status, 200);
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_PURE').status, 'classified_booking_2026');
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_PURE').amount, 8000000, 'Bank statement amount preserved');
  assert.equal(plat.getDoc('ops_vouchers_cash/PTC_B26_1').status, 'classified_booking_2026');

  // 3) Lan Anh marks MIXED_2026_2027 (6M 2026 + 4M 2027 on 10M tx)
  const mixRes = await callRec(lanAnhJwt, {
    action: 'classify_booking_2026', dataEnv: 'pilot', txId: 'GD_B26_MIX', mode: 'MIXED_2026_2027',
    booking2026AmountVnd: 6000000, note: '6tr 2026 + 4tr 2027', syncToSheet: false
  });
  assert.equal(mixRes.status, 200);
  const mixTx = plat.getDoc('ops_bank_transactions/GD_B26_MIX');
  assert.equal(mixTx.booking2026AmountVnd, 6000000);
  assert.equal(mixTx.allocatable2027Vnd, 4000000);

  // Verify Unified Summary Report keeps bank cashflow intact (8M + 6M = 14M Booking 2026) while ONLY 4M 2027 hits 2027 revenue!
  const rep = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'actual',
    orders: [{
      orderCode: 'ORD-2027-MIX', status: 'confirmed', bookingDate: '2027-01-05', checkIn: '2027-01-08', checkOut: '2027-01-09',
      branchCode: 'VPĐN', totalReceivable: 4000000, totalNet: 3000000, totalPayable: 3000000
    }],
    vouchers: [{
      voucherNo: 'PT-MIX-27', voucherType: 'PT', direction: 'IN', orderCode: 'ORD-2027-MIX', branchCode: 'VPĐN',
      amount: 10000000, isBooking2026: true, isMixedBooking2026: true, booking2026Classification: 'MIXED_2026_2027',
      booking2026AmountVnd: 6000000, statementDate: '2027-01-05', accountGroup: 'COMPANY_BANK',
      linkedBankTxId: 'GD_B26_MIX', isReconciled: true, isVerified: true
    }],
    bankTransactions: [plat.getDoc('ops_bank_transactions/GD_B26_PURE'), mixTx]
  });
  const g1 = rep.groups.find((g) => g.id === 'GROUP_I_REVENUE');
  assert.equal(g1.actual.TOTAL, 4000000, 'ONLY 4M 2027 portion recorded in 2027 revenue');
  assert.equal(rep.cashflowByAccount.booking2026InVnd, 14000000, 'Bank cashflow preserves 8M pure + 6M mixed Booking 2026');
  assert.equal(rep.cashflowByAccount.total.inVnd, 18000000, 'Total real bank inflow = 8M + 10M = 18M');

  // 4) Untick PURE_2026 -> NONE_2027 reopens tx & PTC_B26_1 cleanly!
  const untickRes = await callRec(lanAnhJwt, {
    action: 'classify_booking_2026', dataEnv: 'pilot', txId: 'GD_B26_PURE', mode: 'NONE_2027',
    reason: 'Nhầm giao dịch 2027, mở lại đối soát', syncToSheet: false
  });
  assert.equal(untickRes.status, 200);
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_PURE').booking2026Classification, 'NONE_2027');
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_PURE').remainingAmount, 8000000);
  assert.equal(plat.getDoc('ops_vouchers_cash/PTC_B26_1').status, 'pending', 'Linked PTC cleanly reopened');
});

// ============================================================================
// TC06 — ITEM #6: Paste Normalization + Sheet M/X Priority + QR Match Existing PTC (0 dup)
// ============================================================================
test('v6.11.98 [Item #6] Statement paste normalization (date/time/txRef/decimals), Sheet col M/X read-only vs L/W confirmed, QR match existing PTC (0 dup PT/points)', async () => {
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // 1) Paste money decimals & datetime parsing (0 100x bug, 0 todayIso fallback!)
  assert.equal(recMod.parseSheetMoneyVnd('12,500,000.00'), 12500000);
  assert.equal(recMod.parseSheetMoneyVnd('92.286.338'), 92286338);
  assert.equal(recMod.parseReconcile2027StrictDateIso('05/01/2027 14:32:10'), '2027-01-05');
  assert.equal(recMod.parseReconcile2027StrictDateIso('invalid-date-text'), '');
  assert.equal(finSchema.normalizeReconcileTxRef(' FT 270105-001 '), 'FT270105-001');

  // 2) Sheet col M/X read-only vs L/W confirmed priority
  const parsedStandardSuggestionOnly = recMod.parseReconcile2027SheetTabRow('COMPANY_BANK', {
    C: '05/01/2027', F: '5.000.000', H: 'NGUYEN VAN A', I: 'CK TIMESBK1001', J: 'FT270105S1',
    L: '', // unconfirmed
    M: 'TIMESBK1001' // suggestion only!
  });
  assert.equal(parsedStandardSuggestionOnly.hasConfirmedCode, false);
  assert.equal(parsedStandardSuggestionOnly.isSuggestionOnly, true);
  assert.equal(parsedStandardSuggestionOnly.suggestedCodeCellReadOnly, 'TIMESBK1001');

  const parsedPlConfirmed = recMod.parseReconcile2027SheetTabRow('PL_ACCOUNT', {
    B: '05/01/2027', G: '5.000.000', O: 'NGUYEN VAN A', Q: 'CK TIMESBK1001', S: 'FT270105PL1',
    W: 'TIMESBK1001', // confirmed col W on TK PL
    X: 'TIMESBK9999'  // read-only suggestion col X MUST NOT override W!
  });
  assert.equal(parsedPlConfirmed.hasConfirmedCode, true);
  assert.equal(parsedPlConfirmed.confirmedCodeCell, 'TIMESBK1001');
  assert.equal(parsedPlConfirmed.suggestedCodeCellReadOnly, 'TIMESBK9999');

  // 3) QR match existing Tingee PT lock -> green 'Đã đối soát QR', 0 duplicate PT, 0 duplicate points!
  const qrMatch = recMod.evaluateTingeeQrStatementReconcileMatch({
    row: {
      direction: 'IN',
      sourceGroup: 'COMPANY_BANK',
      amountVnd: 5000000,
      txRefNormalized: 'FT270105QR01',
      confirmedCodeCell: 'TIMESBK1001'
    },
    existingLock: {
      voucherNo: 'PT1001',
      voucherType: 'PT',
      amountVnd: 5000000,
      orderCodes: ['TIMESBK1001'],
      sourceGroup: 'COMPANY_BANK',
      txRefNormalized: 'FT270105QR01'
    }
  });
  assert.equal(qrMatch.ok, true);
  assert.equal(qrMatch.qrReconcileStatusLabel, 'Đã đối soát QR');
  assert.equal(qrMatch.voucherNo, 'PT1001');
});

// ============================================================================
// TC07 — ITEM #8: Lan Anh 1% Prev-Month Company Profit (0 KPI, 0 5% retention) + NV019/NV021 + Personal RBAC
// ============================================================================
test('v6.11.98 [Item #8] Commissions: Lan Anh 1% prev-month company profit after ALL expenses (0 KPI, 0 retention), NV019/NV021 math & Sales personal RBAC isolation', async () => {
  const commApi = await importEsm('functions', 'api', 'ops-commissions.js');
  const env = makeEnv();

  const plat = createMockPlatform({
    initialDocs: {
      'ops_system_config/global': { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: true } },
      'portal_admins/founder@timestravel.vn': {
        email: 'founder@timestravel.vn', name: 'Mai Khánh Linh', staffId: 'NV001',
        role: 'super_admin', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true, active: true
      },
      'portal_admins/chinh@timestravel.vn': {
        email: 'chinh@timestravel.vn', name: 'Chinh', staffId: 'NV019',
        role: 'sales', staffRole: 'sales', branchCode: 'VPĐN', active: true
      },
      'ops_staff_profiles/NV005': { staffId: 'NV005', fullName: 'Nguyễn Thị Lan Anh', email: 'lananh@timestravel.vn', branchCode: 'HQ', staffRole: 'accountant_general', role: 'accountant_general', status: 'ĐANG LÀM' },
      'ops_staff_profiles/NV019': { staffId: 'NV019', fullName: 'Chinh', email: 'chinh@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales', role: 'sales', status: 'ĐANG LÀM', kpiTargetVnd: 100000000 },
      'ops_staff_profiles/NV021': { staffId: 'NV021', fullName: 'Hoa Hồng Trang', email: 'trang@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales', role: 'sales', status: 'ĐANG LÀM', kpiTargetVnd: 100000000 },
      'ops_commission_policies_private/pilot__company_net_profit__2027-02': {
        docType: 'company_net_profit', dataEnv: 'pilot', periodKey: '2027-02',
        confirmed: true, confirmedCompanyNetProfitPrevMonth: 185000000
      },
      'ops_commission_policies_private/pilot__NV005__t27_20270101': {
        docType: 'policy', policyId: 'pilot__NV005__t27_20270101', dataEnv: 'pilot',
        staffId: 'NV005', staffName: 'Lan Anh', salesEmail: 'lananh@timestravel.vn',
        effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', exceptionCode: 'COMPANY_NET_PROFIT_1PCT',
        retentionEnabled: false, retentionPct: 0, version: 1
      },
      'ops_commission_policies_private/pilot__NV019__t27_20270101': {
        docType: 'policy', policyId: 'pilot__NV019__t27_20270101', dataEnv: 'pilot',
        staffId: 'NV019', staffName: 'Chinh', salesEmail: 'chinh@timestravel.vn',
        effectiveFrom: '2027-01-01', flatRatePct: 20, kpiGroup: 'PENALTY_95', noPenaltyException: true,
        kpiTargetVnd: 100000000, retentionEnabled: false, retentionPct: 0, version: 1
      },
      'ops_commission_policies_private/pilot__NV021__t27_20270101': {
        docType: 'policy', policyId: 'pilot__NV021__t27_20270101', dataEnv: 'pilot',
        staffId: 'NV021', staffName: 'Hoa Hồng Trang', salesEmail: 'trang@timestravel.vn',
        effectiveFrom: '2027-01-01', flatRatePct: 20, kpiGroup: 'HARD_GATE_100', noPenaltyException: false,
        kpiTargetVnd: 100000000, retentionEnabled: false, retentionPct: 0, version: 1
      },
      'ops_orders/ORD-CHINH-98': {
        orderCode: 'ORD-CHINH-98', dataEnv: 'pilot', status: 'confirmed',
        staffId: 'NV019', salesEmail: 'chinh@timestravel.vn', branch: 'VPĐN',
        bookedDate: '2027-02-05', bookingMonth: '2027-02', checkIn: '2027-02-10', checkOut: '2027-02-12',
        totalReceivable: 220000000, totalPayable: 100000000, totalNet: 100000000, orderProfit: 120000000,
        actualReceived: 220000000, isFullyPaid: true, eligibleDate: '2027-02-06', eligibleMonth: '2027-02'
      },
      'ops_orders/ORD-TRANG-98': {
        orderCode: 'ORD-TRANG-98', dataEnv: 'pilot', status: 'confirmed',
        staffId: 'NV021', salesEmail: 'trang@timestravel.vn', branch: 'VPHN',
        bookedDate: '2027-02-06', bookingMonth: '2027-02', checkIn: '2027-02-10', checkOut: '2027-02-12',
        totalReceivable: 180000000, totalPayable: 100000000, totalNet: 100000000, orderProfit: 80000000,
        actualReceived: 180000000, isFullyPaid: true, eligibleDate: '2027-02-07', eligibleMonth: '2027-02'
      }
    }
  });

  const founderJwt = mintJwt({ email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const chinhJwt = mintJwt({ email: 'chinh@timestravel.vn', role: 'sales' });

  const callComm = async (jwt, bodyObj) => {
    const res = await commApi.onRequestPost({
      request: makePostReq('https://ctv.timestravel.vn/api/ops-commissions', jwt, bodyObj),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, data: await res.json() };
  };

  // 1) Founder sees full board: Lan Anh = 1% of 185,000,000 = 1,850,000 (0 KPI, 0 retention); Chinh > 24M (+5% bonus); Trang = 0đ (hard gate 100%)
  const boardFounder = await callComm(founderJwt, {
    action: 'monthly_board', dataEnv: 'pilot', periodKey: '2027-02'
  });
  assert.equal(boardFounder.status, 200);
  const rows = boardFounder.data.rows || boardFounder.data.staffRows || [];
  const rowLa = rows.find((r) => r.staffId === 'NV005');
  const rowChinh = rows.find((r) => r.staffId === 'NV019');
  const rowTrang = rows.find((r) => r.staffId === 'NV021');
  assert.ok(rowLa, 'NV005 Lan Anh row must exist');
  assert.equal(rowLa.grossCommissionVnd ?? rowLa.netCommissionPayableVnd, 1850000, 'Lan Anh = 1% of 185M prev-month company profit after ALL expenses');
  assert.equal(Number(rowLa.retentionAmountVnd ?? rowLa.retentionVnd ?? 0), 0, 'Lan Anh MUST have 0 5% retention');
  assert.ok(rowChinh && (rowChinh.netCommissionPayableVnd ?? rowChinh.grossCommissionVnd) > 24000000, 'Chinh (NV019) exceeds 100M KPI -> gets +5% bonus above 24M base');
  assert.ok(rowTrang && (rowTrang.netCommissionPayableVnd ?? rowTrang.grossCommissionVnd) === 0, 'Trang (NV021) below 100% hard gate -> 0đ');

  // 2) Personal RBAC: Sales NV019 sees ONLY NV019 (0 peer leak of NV021 or NV005!)
  const boardChinh = await callComm(chinhJwt, {
    action: 'monthly_board', dataEnv: 'pilot', periodKey: '2027-02'
  });
  assert.equal(boardChinh.status, 200);
  const chinhRows = boardChinh.data.rows || boardChinh.data.staffRows || [];
  assert.equal(chinhRows.length, 1, 'Sales NV019 MUST see ONLY own commission row');
  assert.equal(chinhRows[0].staffId, 'NV019');
});
