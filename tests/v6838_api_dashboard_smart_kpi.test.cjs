/**
 * Times Travel CTV v6.8.38 — Wave 1 (`b4-api-smart-dashboard`) Test Suite
 * Verifies Mục #5 & #20 backend in `functions/api/ops-reports.js`:
 *   TC01: Founder & Accountant 100% canonical metric parity on identical filters + roleView preview vs Sales lock + drilldowns
 *   TC02: 100% exclusion of CANCELLED / isCancelled orders (and their linked vouchers) + partial-cancel item exclusion
 *   TC03: Director Debt strictly separated from businessDebt ({ customerReceivableVnd, supplierPayableVnd, staffAdvanceVnd }) & null for Sales
 *   TC04: Single-source KPI (`ops_kpi_targets`) matching (staffId, branch, periodYm), missing KPI => 'Chưa giao KPI', Sales save_kpi_targets => 403
 *   TC05: Multi-period grouped bar series (default month x 3, expand 6/12, day, year, preserves profitVnd < 0, Sales scoped to own orders)
 *   TC06: report_2027_seven_groups updates (formulaApprovalStatus: PENDING_ACCOUNTANT_SIGN_OFF, 5 special scenarios, Commit Pool Plan B DIRECT_TO_SUPPLIER 0 virtual cashflow)
 *   TC07: Static Zero Unicode Emoji hygiene on owned files
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

async function importEsm(...segments) {
  return import(pathToFileURL(path.join(ROOT, ...segments)).href);
}

function makeRsa(kid = 'kid-v6838-b4-smart') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function mintJwt(pem, kid, { uid = 'u1', email = 'user@timestravel.vn' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), pem);
  return `${signingInput}.${b64url(sig)}`;
}

function makeReq(url, jwt, bodyObj) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(bodyObj)
  });
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: projectPrefix + relPath,
      fields,
      updateTime: new Date().toISOString()
    };
  }

  function setDoc(relPath, obj) {
    docs.set(relPath, JSON.parse(JSON.stringify(obj)));
  }

  function getDoc(relPath) {
    return docs.has(relPath) ? JSON.parse(JSON.stringify(docs.get(relPath))) : null;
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

  async function fetcher(url, init = {}) {
    const u = String(url || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction') && method === 'POST') {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback') && method === 'POST') {
      return new Response(JSON.stringify({}), { status: 200 });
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
    if (u.endsWith(':commit') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(projectPrefix) ? w.update.name.slice(projectPrefix.length) : w.update.name;
          const incoming = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in incoming) cur[fp] = incoming[fp];
            }
            docs.set(rel, cur);
          } else {
            docs.set(rel, incoming);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(projectPrefix) ? w.delete.slice(projectPrefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const idx = u.indexOf('/documents/');
    if (idx >= 0) {
      const pathAndQs = u.slice(idx + '/documents/'.length);
      const [rawPath] = pathAndQs.split('?');
      const rel = decodeURIComponent(rawPath);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          return new Response(JSON.stringify({ documents: listPrefix(rel) }), { status: 200 });
        }
        if (docs.has(rel)) {
          return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const incoming = edgeAuth.parseFirestoreDoc({ fields: body.fields || {} }) || {};
        const cur = docs.get(rel) || {};
        const next = { ...cur, ...incoming };
        docs.set(rel, next);
        return new Response(JSON.stringify(toFsDoc(rel, next)), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url: u }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

const SHARED_RSA = makeRsa();

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6838-b4-smart-secret'
  };
}

async function seedActors(plat, pem, kid) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Mai Khanh Linh',
    staffId: 'NV001',
    staffRole: 'founder',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });
  plat.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    name: 'Lan Anh Ke Toan',
    staffId: 'NV002',
    staffRole: 'ops_accountant',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    permissions: { ops_access: true, ops_finance: true, ops_orders: true }
  });
  plat.setDoc('portal_admins/mgr.dn@timestravel.vn', {
    email: 'mgr.dn@timestravel.vn',
    name: 'Quan Ly Da Nang',
    staffId: 'NV003',
    staffRole: 'manager',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    permissions: { ops_access: true, ops_orders: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales Mot',
    staffId: 'NV010',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    permissions: { ops_access: true, ops_orders: true }
  });
  plat.setDoc('portal_admins/sales2@timestravel.vn', {
    email: 'sales2@timestravel.vn',
    name: 'Sales Hai',
    staffId: 'NV020',
    staffRole: 'sales',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    active: true,
    permissions: { ops_access: true, ops_orders: true }
  });

  plat.setDoc('ops_staff_profiles/NV010', {
    staffId: 'NV010',
    fullName: 'Sales Mot',
    email: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    staffRole: 'sales',
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV020', {
    staffId: 'NV020',
    fullName: 'Sales Hai',
    email: 'sales2@timestravel.vn',
    branchCode: 'VPPT',
    staffRole: 'sales',
    active: true
  });

  return {
    founderJwt: await mintJwt(pem, kid, { uid: 'u_founder', email: 'founder@timestravel.vn' }),
    superAdminJwt: await mintJwt(pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com' }),
    accJwt: await mintJwt(pem, kid, { uid: 'u_acc', email: 'kt@timestravel.vn' }),
    mgrJwt: await mintJwt(pem, kid, { uid: 'u_mgr', email: 'mgr.dn@timestravel.vn' }),
    sales1Jwt: await mintJwt(pem, kid, { uid: 'u_s1', email: 'sales1@timestravel.vn' })
  };
}

test('v6.8.38 [TC01] Smart Dashboard: 100% Founder === Accountant parity across filters + roleView preview vs Sales lock + drilldowns', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { founderJwt, accJwt, sales1Jwt } = await seedActors(plat, pem, kid);

  // Active orders in 2026-12 across VPĐN & VPPT
  plat.setDoc('ops_orders/TIMESBK8001', {
    orderCode: 'TIMESBK8001',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesStaffId: 'NV010',
    branchCode: 'VPĐN',
    fundAccountGroup: 'COMPANY_BANK',
    totalReceivable: 20000000,
    actualReceived: 15000000,
    totalNet: 14000000,
    totalPayable: 14000000,
    actualPaid: 10000000,
    orderProfit: 6000000,
    netMissingCount: 0,
    bookedDate: '2026-12-10'
  });
  plat.setDoc('ops_orders/TIMESBK8002', {
    orderCode: 'TIMESBK8002',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales2@timestravel.vn',
    salesStaffId: 'NV020',
    branchCode: 'VPPT',
    fundAccountGroup: 'PL_ACCOUNT',
    totalReceivable: 12000000,
    actualReceived: 12000000,
    totalNet: 9000000,
    totalPayable: 9000000,
    actualPaid: 9000000,
    orderProfit: 3000000,
    netMissingCount: 0,
    bookedDate: '2026-12-12'
  });

  // Operating expense voucher (VPĐN, COMPANY_BANK) + Staff Advance (non-director)
  plat.setDoc('ops_vouchers_cash/PC8001', {
    voucherNo: 'PC8001',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    status: 'active',
    dataEnv: 'pilot',
    orderCode: '',
    branchCode: 'VPĐN',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 2500000,
    voucherDate: '2026-12-15'
  });
  plat.setDoc('ops_fund_ledgers/ADV8001', {
    ledgerEntryId: 'ADV8001',
    ledgerType: 'STAFF_ADVANCE',
    dataEnv: 'pilot',
    branchCode: 'VPĐN',
    direction: 'OUT',
    amount: 1800000,
    entryDate: '2026-12-14',
    status: 'active'
  });

  // Director debt (MUST be isolated in directorDebtRow, NEVER inside businessDebt)
  plat.setDoc('ops_system_config/director_debt_meta_pilot', {
    parties: [
      { partyKey: 'MAI_KHANH_LINH', name: 'Mai Khánh Linh', hidden: false, openingBalance: 10000000 },
      { partyKey: 'PHAM_QUANG_HUY', name: 'Phạm Quang Huy', hidden: false, openingBalance: -4000000 }
    ]
  });
  plat.setDoc('ops_fund_ledgers/DDEB8001', {
    ledgerEntryId: 'DDEB8001',
    ledgerType: 'DIRECTOR_DEBT',
    dataEnv: 'pilot',
    partyKey: 'MAI_KHANH_LINH',
    directorParty: 'Mai Khánh Linh',
    direction: 'IN',
    amount: 5000000,
    isInterest: false,
    entryDate: '2026-12-11',
    status: 'active'
  });

  const sharedFilter = {
    action: 'smart_dashboard',
    period: '2026-12',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    branch: '',
    fundAccountGroup: ''
  };

  const founderRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, sharedFilter),
    env,
    fetcher: plat.fetcher
  });
  const accRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, sharedFilter),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderRes.status, 200);
  assert.equal(accRes.status, 200);

  const fData = await founderRes.json();
  const aData = await accRes.json();

  assert.equal(fData.smartRole, 'founder');
  assert.equal(aData.smartRole, 'accountant');

  // 100% parity between Founder & Accountant on all canonical financial numbers
  assert.equal(fData.kpis.revenueVnd, 32000000);
  assert.equal(fData.kpis.costVnd, 25500000); // 14M + 9M NET + 2.5M OpEx
  assert.equal(fData.kpis.profitVnd, 6500000); // 9M orderProfit - 2.5M OpEx
  assert.equal(fData.kpis.actualReceivedVnd, 27000000); // 15M + 12M
  assert.equal(fData.kpis.actualPaidVnd, 21500000); // 10M + 9M + 2.5M OpEx

  assert.deepEqual(aData.kpis, fData.kpis, 'Accountant KPIs must match Founder 100%');
  assert.deepEqual(aData.businessDebt, fData.businessDebt, 'Accountant businessDebt must match Founder 100%');
  assert.deepEqual(aData.directorDebtRow, fData.directorDebtRow, 'Accountant directorDebtRow must match Founder 100%');
  assert.deepEqual(aData.multiPeriodSeries, fData.multiPeriodSeries, 'Accountant chart series must match Founder 100%');

  // Same parity when filtered by branch + fundAccountGroup
  const branchFundFilter = { ...sharedFilter, branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' };
  const fSub = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, branchFundFilter),
    env,
    fetcher: plat.fetcher
  })).json();
  const aSub = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, branchFundFilter),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(fSub.kpis.revenueVnd, 20000000);
  assert.deepEqual(aSub.kpis, fSub.kpis);
  assert.deepEqual(aSub.businessDebt, fSub.businessDebt);
  assert.deepEqual(aSub.directorDebtRow, fSub.directorDebtRow);

  // Drilldown filters match 100% of active filter state
  assert.equal(fSub.drilldowns.revenue.filterParams.branch, 'VPĐN');
  assert.equal(fSub.drilldowns.revenue.filterParams.dateFrom, '2026-12-01');
  assert.equal(fSub.drilldowns.revenue.filterParams.dateTo, '2026-12-31');
  assert.equal(fSub.drilldowns.revenue.filterParams.excludeCancelled, true);
  assert.equal(fSub.drilldowns.payable.filterParams.fundAccountGroup, 'COMPANY_BANK');
  assert.equal(fSub.drilldowns.directorDebt.filterParams.subTab, 'director_debt');

  // Founder can preview accountant/sales via roleView; Sales CANNOT escalate via roleView
  const founderPreviewAcc = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, { ...sharedFilter, roleView: 'accountant' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(founderPreviewAcc.smartRole, 'accountant');
  assert.equal(founderPreviewAcc.isRolePreview, true);

  const salesEscalationAttempt = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', sales1Jwt, { ...sharedFilter, roleView: 'founder' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(salesEscalationAttempt.smartRole, 'sales');
  assert.equal(salesEscalationAttempt.isRolePreview, false);
  assert.equal(salesEscalationAttempt.directorDebtRow, null);
});

test('v6.8.38 [TC02] Cancelled orders (status=CANCELLED / isCancelled=true) and cancelled items are 100% excluded', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const orders = [
    {
      orderCode: 'TIMESBK9001',
      status: 'confirmed',
      branchCode: 'VPĐN',
      totalReceivable: 15000000,
      actualReceived: 10000000,
      totalNet: 11000000,
      totalPayable: 11000000,
      actualPaid: 8000000,
      orderProfit: 4000000,
      bookedDate: '2026-12-05'
    },
    {
      orderCode: 'TIMESBK9002',
      status: 'CANCELLED',
      branchCode: 'VPĐN',
      totalReceivable: 50000000,
      actualReceived: 25000000,
      totalNet: 40000000,
      totalPayable: 40000000,
      actualPaid: 20000000,
      orderProfit: 10000000,
      bookedDate: '2026-12-06'
    },
    {
      orderCode: 'TIMESBK9003',
      status: 'confirmed',
      isCancelled: true,
      branchCode: 'VPĐN',
      totalReceivable: 30000000,
      actualReceived: 30000000,
      totalNet: 24000000,
      totalPayable: 24000000,
      actualPaid: 24000000,
      orderProfit: 6000000,
      bookedDate: '2026-12-07'
    },
    {
      orderCode: 'TIMESBK9004',
      status: 'partially_cancelled',
      branchCode: 'VPĐN',
      totalReceivable: 10000000,
      actualReceived: 4000000,
      totalNet: 7000000,
      totalPayable: 7000000,
      actualPaid: 3000000,
      bookedDate: '2026-12-08',
      items: [
        { itemId: 'i1', itemStatus: 'confirmed', lineSellTotal: 6000000, itemNetTotal: 4500000 },
        { itemId: 'i2', itemStatus: 'CANCELLED', lineSellTotal: 4000000, itemNetTotal: 2500000 }
      ]
    }
  ];

  // Vouchers attached to cancelled orders MUST also be ignored
  const vouchers = [
    { voucherNo: 'PT9002', voucherType: 'PT', status: 'active', orderCode: 'TIMESBK9002', amount: 25000000, voucherDate: '2026-12-06' },
    { voucherNo: 'PC9003', voucherType: 'PC', status: 'active', orderCode: 'TIMESBK9003', amount: 24000000, voucherDate: '2026-12-07' }
  ];

  const payload = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true },
    filters: { period: '2026-12' },
    orders,
    vouchers
  });

  // Active = TIMESBK9001 (15M rev, 11M net, 4M profit) + active item of TIMESBK9004 (6M rev, 4.5M net, 1.5M profit)
  assert.equal(payload.kpis.cancelledExcludedCount, 2);
  assert.equal(payload.kpis.ordersCount, 2);
  assert.equal(payload.kpis.revenueVnd, 21000000);
  assert.equal(payload.kpis.costVnd, 15500000);
  assert.equal(payload.kpis.profitVnd, 5500000);
  assert.equal(payload.kpis.actualReceivedVnd, 14000000); // 10M + 4M (0 from cancelled orders!)
  assert.equal(payload.kpis.actualPaidVnd, 11000000); // 8M + 3M (0 from cancelled orders!)
  assert.equal(payload.businessDebt.customerReceivableVnd, 7000000); // (15-10) + (6-4)
  assert.equal(payload.businessDebt.supplierPayableVnd, 4500000); // (11-8) + (4.5-3)
});

test('v6.8.38 [TC03] Director Debt strictly separated from businessDebt & hidden (null) for Sales', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const orders = [
    {
      orderCode: 'TIMESBK9101',
      status: 'confirmed',
      salesEmail: 'sales1@timestravel.vn',
      salesStaffId: 'NV010',
      branchCode: 'VPĐN',
      totalReceivable: 10000000,
      actualReceived: 6000000,
      totalNet: 7500000,
      totalPayable: 7500000,
      actualPaid: 5000000,
      orderProfit: 2500000,
      bookedDate: '2026-12-10'
    },
    {
      orderCode: 'TIMESBK9102',
      status: 'confirmed',
      salesEmail: 'sales2@timestravel.vn',
      salesStaffId: 'NV020',
      branchCode: 'VPPT',
      totalReceivable: 25000000,
      actualReceived: 20000000,
      totalNet: 20000000,
      totalPayable: 20000000,
      actualPaid: 15000000,
      orderProfit: 5000000,
      bookedDate: '2026-12-11'
    }
  ];

  const directorMeta = {
    parties: [
      { partyKey: 'MAI_KHANH_LINH', name: 'Mai Khánh Linh', hidden: false, openingBalance: 15000000 },
      { partyKey: 'PHAM_QUANG_HUY', name: 'Phạm Quang Huy', hidden: false, openingBalance: -7000000 }
    ]
  };

  const fundLedgers = [
    { ledgerType: 'DIRECTOR_DEBT', partyKey: 'MAI_KHANH_LINH', direction: 'IN', amount: 5000000, entryDate: '2026-12-10', status: 'active' },
    { ledgerType: 'STAFF_ADVANCE', branchCode: 'VPĐN', direction: 'OUT', amount: 2200000, entryDate: '2026-12-10', status: 'active' }
  ];

  const founderPayload = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true },
    filters: { period: '2026-12' },
    orders,
    fundLedgers,
    directorMeta
  });

  const accPayload = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'kt@timestravel.vn', staffRole: 'ops_accountant', isAccountant: true },
    filters: { period: '2026-12' },
    orders,
    fundLedgers,
    directorMeta
  });

  const salesPayload = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales', branchCode: 'VPĐN' },
    filters: { period: '2026-12' },
    orders,
    fundLedgers,
    directorMeta
  });

  // Business debt strictly contains ONLY customerReceivableVnd, supplierPayableVnd, staffAdvanceVnd
  assert.deepEqual(Object.keys(founderPayload.businessDebt).sort(), [
    'customerReceivableVnd',
    'staffAdvanceVnd',
    'supplierPayableVnd'
  ]);
  assert.equal(founderPayload.businessDebt.customerReceivableVnd, 9000000); // 4M + 5M
  assert.equal(founderPayload.businessDebt.supplierPayableVnd, 7500000); // 2.5M + 5M
  assert.equal(founderPayload.businessDebt.staffAdvanceVnd, 2200000);

  // Director debt strictly isolated in directorDebtRow
  assert.equal(founderPayload.directorDebtRow.label, 'Công nợ Giám đốc (tách riêng)');
  assert.equal(founderPayload.directorDebtRow.receivableFromDirectorVnd, 20000000); // 15M + 5M
  assert.equal(founderPayload.directorDebtRow.payableToDirectorVnd, 7000000); // abs(-7M)
  assert.equal(founderPayload.directorDebtRow.netDirectorBalanceVnd, 13000000); // 20M - 7M
  assert.equal(founderPayload.directorDebtRow.partiesCount, 2);
  assert.deepEqual(accPayload.directorDebtRow, founderPayload.directorDebtRow);

  // Sales: directorDebtRow === null, own orders only, zero company actualPaid/cost leak
  assert.equal(salesPayload.smartRole, 'sales');
  assert.equal(salesPayload.directorDebtRow, null);
  assert.equal(salesPayload.drilldowns.directorDebt, null);
  assert.equal(salesPayload.drilldowns.payable, null);
  assert.equal(salesPayload.kpis.ordersCount, 1);
  assert.equal(salesPayload.kpis.revenueVnd, 10000000);
  assert.equal(salesPayload.kpis.profitVnd, 2500000);
  assert.equal(salesPayload.kpis.actualPaidVnd, null);
  assert.equal(salesPayload.kpis.costVnd, null);
  assert.equal(salesPayload.businessDebt.customerReceivableVnd, 4000000);
  assert.equal(salesPayload.businessDebt.supplierPayableVnd, null);
});

test('v6.8.38 [TC04] Single-source KPI (`ops_kpi_targets`): missing KPI => "Chưa giao KPI" (no title inference) & Sales save_kpi_targets => 403', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { founderJwt, mgrJwt, sales1Jwt } = await seedActors(plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK9201', {
    orderCode: 'TIMESBK9201',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesStaffId: 'NV010',
    branchCode: 'VPĐN',
    totalReceivable: 30000000,
    actualReceived: 30000000,
    totalNet: 20000000,
    totalPayable: 20000000,
    actualPaid: 20000000,
    orderProfit: 10000000,
    bookedDate: '2026-12-10'
  });

  // 1. Before any KPI target exists -> MUST return null & 'Chưa giao KPI' (NEVER inferred from role/title!)
  const beforeRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', sales1Jwt, {
      action: 'smart_dashboard',
      period: '2026-12'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(beforeRes.status, 200);
  const beforeData = await beforeRes.json();
  assert.equal(beforeData.kpis.kpiTargetVnd, null);
  assert.equal(beforeData.kpis.kpiPercent, null);
  assert.equal(beforeData.kpis.kpiStatusLabel, 'Chưa giao KPI');

  // 2. Sales & Manager attempting save_kpi_targets -> 403 KPI_TARGET_WRITE_FORBIDDEN (v6.11.0 SD-03 Founder-only lock)
  const salesSaveRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', sales1Jwt, {
      action: 'save_kpi_targets',
      staffId: 'NV010',
      branch: 'VPĐN',
      periodYm: '2026-12',
      targetVnd: 20000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesSaveRes.status, 403);
  assert.equal((await salesSaveRes.json()).error, 'KPI_TARGET_WRITE_FORBIDDEN');

  const mgrBlockedRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', mgrJwt, {
      action: 'save_kpi_targets',
      staffId: 'NV010',
      branch: 'VPĐN',
      periodYm: '2026-12',
      targetVnd: 20000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(mgrBlockedRes.status, 403);
  assert.equal((await mgrBlockedRes.json()).error, 'KPI_TARGET_WRITE_FORBIDDEN');

  // 3. Founder saves KPI cleanly by (staffId, branch, periodYm, targetVnd) -> 200
  const founderSaveRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      staffId: 'NV010',
      branch: 'VPĐN',
      periodYm: '2026-12',
      targetVnd: 20000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderSaveRes.status, 200);
  const mgrSaved = await founderSaveRes.json();
  assert.equal(mgrSaved.periodYm, '2026-12');
  assert.equal(mgrSaved.targets.NV010.targetVnd, 20000000);
  assert.equal(mgrSaved.targets.NV010.branchCode, 'VPĐN');

  // 4. Smart Dashboard reads from ops_kpi_targets and computes 50% (10M / 20M)
  const afterData = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', sales1Jwt, {
      action: 'smart_dashboard',
      period: '2026-12'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(afterData.kpis.kpiTargetVnd, 20000000);
  assert.equal(afterData.kpis.kpiPercent, 50);
  assert.equal(afterData.kpis.kpiStatusLabel, '50%');

  // 5. Wrong branch or wrong periodYm in ops_kpi_targets does NOT falsely match
  const wrongBranchPayload = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales', branchCode: 'VPĐN' },
    filters: { period: '2026-12' },
    orders: [{ orderCode: 'TIMESBK9201', status: 'confirmed', salesEmail: 'sales1@timestravel.vn', salesStaffId: 'NV010', branchCode: 'VPĐN', totalReceivable: 10000000, totalNet: 8000000, orderProfit: 2000000, bookedDate: '2026-12-10' }],
    kpiTargets: [
      { staffId: 'NV010', branch: 'VPPT', periodYm: '2026-12', targetVnd: 50000000 },
      { staffId: 'NV010', branch: 'VPĐN', periodYm: '2026-11', targetVnd: 50000000 }
    ]
  });
  assert.equal(wrongBranchPayload.kpis.kpiTargetVnd, null);
  assert.equal(wrongBranchPayload.kpis.kpiStatusLabel, 'Chưa giao KPI');
});

test('v6.8.38 [TC05] Multi-period grouped bar chart: default 3 months, expand 6/12, day & year, preserves negative profitVnd < 0', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const orders = [
    {
      orderCode: 'TIMESBK9301',
      status: 'confirmed',
      salesEmail: 'sales1@timestravel.vn',
      salesStaffId: 'NV010',
      branchCode: 'VPĐN',
      totalReceivable: 10000000,
      actualReceived: 10000000,
      totalNet: 8000000,
      actualPaid: 8000000,
      orderProfit: 2000000,
      bookedDate: '2026-10-15'
    },
    // Loss order in 2026-11 -> profitVnd MUST stay negative (-3,000,000), NEVER clamped to 0!
    {
      orderCode: 'TIMESBK9302',
      status: 'confirmed',
      salesEmail: 'sales1@timestravel.vn',
      salesStaffId: 'NV010',
      branchCode: 'VPĐN',
      totalReceivable: 7000000,
      actualReceived: 7000000,
      totalNet: 10000000,
      actualPaid: 10000000,
      orderProfit: -3000000,
      bookedDate: '2026-11-20'
    },
    {
      orderCode: 'TIMESBK9303',
      status: 'confirmed',
      salesEmail: 'sales2@timestravel.vn',
      salesStaffId: 'NV020',
      branchCode: 'VPPT',
      totalReceivable: 18000000,
      actualReceived: 12000000,
      totalNet: 12000000,
      actualPaid: 10000000,
      orderProfit: 6000000,
      bookedDate: '2026-12-20'
    }
  ];

  // Default: month x 3 most recent ending 2026-12
  const defPayload = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true },
    filters: { period: '2026-12' },
    orders
  });
  assert.equal(defPayload.chartConfig.granularity, 'month');
  assert.equal(defPayload.chartConfig.periods, 3);
  assert.deepEqual(defPayload.multiPeriodSeries.map((p) => p.key), ['2026-10', '2026-11', '2026-12']);
  assert.equal(defPayload.multiPeriodSeries[1].profitVnd, -3000000, 'Negative profit must be preserved below 0 axis');
  assert.equal(defPayload.multiPeriodSeries[1].orderProfitVnd, -3000000);
  assert.equal(defPayload.chartConfig.hasNegativeProfit, true);

  // Expand to 6 & 12 months (and clamp overflow > 12 back to 12)
  const p6 = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder' },
    filters: { period: '2026-12', chartGranularity: 'month', chartPeriods: 6 },
    orders
  });
  assert.equal(p6.multiPeriodSeries.length, 6);
  assert.equal(p6.multiPeriodSeries[0].key, '2026-07');
  assert.equal(p6.multiPeriodSeries[5].key, '2026-12');

  const p12 = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder' },
    filters: { period: '2026-12', chartGranularity: 'month', chartPeriods: 24 },
    orders
  });
  assert.equal(p12.multiPeriodSeries.length, 12, 'Clamped to DASHBOARD_MULTI_PERIOD_DEFAULTS.maxCount.month = 12');

  // Granularity = day & year
  const pDay = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder' },
    filters: { dateFrom: '2026-12-18', dateTo: '2026-12-20', chartGranularity: 'day', chartPeriods: 5 },
    orders
  });
  assert.equal(pDay.multiPeriodSeries.length, 5);
  assert.equal(pDay.multiPeriodSeries[4].key, '2026-12-20');
  assert.equal(pDay.multiPeriodSeries[4].revenueVnd, 18000000);

  const pYear = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder' },
    filters: { period: '2026-12', chartGranularity: 'year', chartPeriods: 3 },
    orders
  });
  assert.deepEqual(pYear.multiPeriodSeries.map((p) => p.key), ['2024', '2025', '2026']);
  assert.equal(pYear.multiPeriodSeries[2].revenueVnd, 35000000);

  // Sales chart only includes own orders & hides company actualPaidVnd / costVnd
  const pSales = reportsMod.buildSmartDashboardPayload({
    actor: { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales' },
    filters: { period: '2026-12', chartGranularity: 'month', chartPeriods: 3 },
    orders
  });
  assert.equal(pSales.multiPeriodSeries[0].revenueVnd, 10000000);
  assert.equal(pSales.multiPeriodSeries[1].profitVnd, -3000000);
  assert.equal(pSales.multiPeriodSeries[2].revenueVnd, 0, 'Peer Sales2 order in 2026-12 excluded');
  assert.equal(pSales.multiPeriodSeries[0].actualPaidVnd, null);
  assert.equal(pSales.multiPeriodSeries[0].costVnd, null);
});

test('v6.8.38 [TC06] report_2027_seven_groups: formulaApprovalStatus, 5 special scenarios & Commit Pool Plan B (DIRECT_TO_SUPPLIER = 0 virtual cashflow)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { accJwt } = await seedActors(plat, pem, kid);

  // 5 special scenario vouchers in 2027-04
  plat.setDoc('ops_vouchers_cash/PT_INT1', {
    voucherNo: 'PT_INT1', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    category30: 'LAI_NGAN_HANG', specialScenario: 'BANK_INTEREST',
    branchCode: 'VPĐN', amount: 350000, voucherDate: '2027-04-05'
  });
  plat.setDoc('ops_vouchers_cash/PT_SUPREF1', {
    voucherNo: 'PT_SUPREF1', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    category30: 'HOAN_TIEN_NCC', specialScenario: 'SUPPLIER_REFUND',
    branchCode: 'VPĐN', amount: 4200000, voucherDate: '2027-04-06'
  });
  plat.setDoc('ops_vouchers_cash/PT_MISDIR1', {
    voucherNo: 'PT_MISDIR1', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    specialScenario: 'OVERPAYMENT_MISDIRECTED_REFUND', note: 'Khach chuyen nham tien cho xu ly',
    branchCode: 'VPPT', amount: 6500000, voucherDate: '2027-04-07'
  });
  plat.setDoc('ops_vouchers_cash/CQ_INT1', {
    voucherNo: 'CQ_INT1', voucherType: 'CQ', status: 'active', dataEnv: 'pilot',
    businessCategory: 'INTERNAL_FUND_MOVE',
    branchCode: 'VPHN', amount: 15000000, voucherDate: '2027-04-08'
  });
  plat.setDoc('ops_vouchers_cash/PT_FEE1', {
    voucherNo: 'PT_FEE1', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    category30: 'THU_KHAC', specialScenario: 'NON_ORDER_SERVICE_FEE',
    branchCode: 'VPĐN', amount: 1200000, voucherDate: '2027-04-09'
  });

  // Shared Commit Pool Plan B contract with VIA_COMPANY_BANK + DIRECT_TO_SUPPLIER contributions
  plat.setDoc('ops_supplier_commits/CMT_POOL_01', {
    contractId: 'CMT_POOL_01',
    recordKind: 'COMMIT_POOL_CONTRACT',
    dataEnv: 'pilot',
    supplierCode: 'KS0010',
    contractDate: '2027-04-01',
    contributions: [
      { contributionId: 'C1', partnerName: 'Times Travel', contributionMode: 'VIA_COMPANY_BANK', amountVnd: 100000000, contributionDate: '2027-04-02' },
      { contributionId: 'C2', partnerName: 'Doi tac A', contributionMode: 'DIRECT_TO_SUPPLIER', amountVnd: 80000000, contributionDate: '2027-04-03' }
    ]
  });

  const res = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, {
      action: 'report_2027_seven_groups',
      periodMode: 'month',
      month: '2027-04'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const rpt = await res.json();

  assert.equal(rpt.formulaStatus, 'PENDING_LAN_ANH_CONFIRMATION');
  assert.equal(rpt.formulaApprovalStatus, 'PENDING_ACCOUNTANT_SIGN_OFF');

  // 5 special scenarios cleanly classified and isolated
  const sc = rpt.specialScenariosSummary;
  assert.ok(sc);
  assert.equal(sc.byScenario.BANK_INTEREST.totalInVnd, 350000);
  assert.equal(sc.byScenario.SUPPLIER_REFUND.totalInVnd, 4200000);
  assert.equal(sc.byScenario.OVERPAYMENT_MISDIRECTED_REFUND.totalInVnd, 6500000);
  assert.equal(sc.byScenario.OVERPAYMENT_MISDIRECTED_REFUND.accountingBucket, 'PENDING_SETTLEMENT');
  assert.equal(sc.byScenario.OVERPAYMENT_MISDIRECTED_REFUND.isPendingSettlement, true);
  assert.equal(sc.pendingSettlementVnd, 6500000);
  assert.equal(sc.byScenario.CASH_INTERNAL_TRANSFER.count, 1);
  assert.equal(sc.byScenario.CASH_INTERNAL_TRANSFER.isCashflowNeutral, true);
  assert.equal(sc.byScenario.NON_ORDER_SERVICE_FEE.totalInVnd, 1200000);

  // OVERPAYMENT_MISDIRECTED_REFUND must NOT leak into accountGroupBreakdown realSources
  assert.equal(rpt.accountGroupBreakdown.realSourcesTotal.totalIn, 350000 + 4200000 + 1200000);

  // Commit Pool Plan B: DIRECT_TO_SUPPLIER creates 0 virtual company cashflow, AJ:AM preserved
  const cp = rpt.commitPoolPlanBSummary;
  assert.ok(cp);
  assert.equal(cp.reserveFundColumnsPreserved, 'AJ:AM');
  assert.equal(cp.contractsCount, 1);
  assert.equal(cp.contributionsCount, 2);
  assert.equal(cp.viaCompanyBankVnd, 100000000);
  assert.equal(cp.directToSupplierVnd, 80000000);
  assert.equal(cp.companyCashflowVnd, 100000000);
  assert.equal(cp.supplierLedgerVnd, 180000000);
  assert.equal(cp.directToSupplierVirtualCashflowVnd, 0);
});

test('v6.8.38 [TC07] Static Zero Unicode Emoji hygiene on owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of ['functions/api/ops-reports.js', 'tests/v6838_api_dashboard_smart_kpi.test.cjs']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(content), false, `Zero Unicode Emoji violation in ${rel}`);
  }
});
