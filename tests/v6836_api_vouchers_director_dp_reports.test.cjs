'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

const LOCKED_COLLECTIONS = new Set([
  'ops_fund_ledgers',
  'ops_vouchers_cash',
  'ops_system_config',
  'ops_audit_logs',
  'ops_counters',
  'ops_operating_closures',
  'ops_idempotency',
  'ops_bank_transactions',
  'ops_orders',
  'ops_order_index',
  'ops_sales_points_ledger',
  'portal_admins'
]);

function makeRsa(kid = 'kid-v6836-b2-api') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const writtenCollections = new Set();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
    }
    return out;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-24T08:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6836-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const col = rel.split('/')[0];
          writtenCollections.add(col);
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const docPrefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(docPrefix)) {
      const rest = url.slice(docPrefix.length);
      const [pathPart] = rest.split('?');
      const segs = pathPart.split('/').map((s) => decodeURIComponent(s));
      if (segs.length === 1 && method === 'GET') {
        const col = segs[0];
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) list.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (segs.length === 2 && method === 'GET') {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, writtenCollections, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
}

function makeReq(url, token, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

async function seedActors(edgeAuth, plat, pem, kid) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    name: 'Kế toán Lan Anh',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Mai Khánh Linh',
    staffRole: 'founder',
    branch: 'Hà Nội',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    name: 'Sales A',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true }
  });

  return {
    accJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_acc', email: 'kt@timestravel.vn' }),
    founderJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_founder', email: 'founder@timestravel.vn' }),
    superAdminJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    salesJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales@timestravel.vn' })
  };
}

test('v6.8.36 [TC01]: 30 categories & direction check, 4 real sources + separated offset, QR restriction, full 2027 expense & multi-period allocation fields', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { accJwt } = await seedActors(edgeAuth, plat, pem, kid);

  // 1. Reject direction mismatch: Thuê văn phòng (OUT-only) on PT (IN)
  const badDirRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: {
        voucherType: 'PT',
        amount: 12000000,
        category30: 'Thuê văn phòng',
        accountGroup: 'COMPANY_BANK'
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(badDirRes.status, 400);
  const badDirBody = await badDirRes.json();
  assert.equal(badDirBody.error, 'CATEGORY_DIRECTION_MISMATCH');

  // 2. Reject unknown category30
  const badCatRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: { voucherType: 'PC', amount: 1000000, category30: 'MUC_KHONG_TON_TAI' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(badCatRes.status, 400);
  assert.equal((await badCatRes.json()).error, 'UNKNOWN_RECONCILE_2027_CATEGORY');

  // 3. Reject QR receipt on non-COMPANY_BANK (e.g. PL_ACCOUNT)
  const badQrRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: {
        voucherType: 'PT',
        amount: 2000000,
        accountGroup: 'PL_ACCOUNT',
        sourceTag: 'QR_AUTO_RECEIPT',
        category30: 'Thu khác'
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(badQrRes.status, 400);
  assert.equal((await badQrRes.json()).error, 'QR_REQUIRES_COMPANY_BANK');

  // 4. Create full 2027 multi-period expense voucher (SMS 12 kỳ / Thuê VP)
  const okExpRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: {
        voucherType: 'PC',
        amount: 24000000,
        category30: 'Thuê văn phòng',
        fundAccountGroup: 'NTS_ACCOUNT',
        voucherDate: '2027-01-05',
        paymentDate: '2027-01-06',
        benefitMonth: '2027-01',
        branchOffice: 'VPĐN',
        recipientName: 'Chủ nhà Đà Nẵng',
        approvalStatus: 'approved',
        allocationPeriods: 12,
        allocationStartMonth: '2027-01',
        reason: 'Thuê văn phòng Đà Nẵng cả năm 2027'
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(okExpRes.status, 200);
  const okExp = await okExpRes.json();
  assert.equal(okExp.voucher.category30, 'THUE_VAN_PHONG');
  assert.equal(okExp.voucher.category30Label, 'Thuê văn phòng');
  assert.equal(okExp.voucher.fundAccountGroup, 'NTS_ACCOUNT');
  assert.equal(okExp.voucher.voucherDate, '2027-01-05');
  assert.equal(okExp.voucher.paymentDate, '2027-01-06');
  assert.equal(okExp.voucher.benefitMonth, '2027-01');
  assert.equal(okExp.voucher.branchOffice, 'VPĐN');
  assert.equal(okExp.voucher.recipientName, 'Chủ nhà Đà Nẵng');
  // v6.10.7 (T25-M04): Outside-order PC ALWAYS forced to pending_approval + unpaid + empty statementDate on server
  assert.equal(okExp.voucher.approvalStatus, 'pending_approval');
  assert.equal(okExp.voucher.disbursementStatus, 'unpaid');
  assert.equal(okExp.voucher.statementDate, '');
  assert.equal(okExp.voucher.allocationPeriods, 12);
  assert.equal(okExp.voucher.allocationStartMonth, '2027-01');
  assert.equal(okExp.voucher.allocationMonthlyAmount, 2000000);
  assert.equal(okExp.voucher.allocationSchedule.length, 12);
  assert.equal(okExp.voucher.allocationSchedule.reduce((s, r) => s + r.amount, 0), 24000000);

  // 5. Create separated SUPPLIER_FUND_OFFSET voucher
  const offsetRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: {
        voucherType: 'PC',
        amount: 5000000,
        category30: 'Bù trừ công nợ/quỹ',
        accountGroup: 'SUPPLIER_FUND_OFFSET',
        voucherDate: '2027-01-10'
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(offsetRes.status, 200);
  const offsetData = await offsetRes.json();
  assert.equal(offsetData.voucher.fundAccountGroup, 'SUPPLIER_FUND_OFFSET');
  assert.equal(offsetData.voucher.qrEligibleAccountGroup, false);

  // 6. Verify PTC remains excluded from PT list and exportablePdf === false
  const ptcRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: { voucherType: 'PTC', amount: 3000000, category30: 'Thu khác', accountGroup: 'COMPANY_BANK' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(ptcRes.status, 200);
  assert.equal((await ptcRes.json()).voucher.exportablePdf, false);

  const ptListRes = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'list', voucherType: 'PT' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(ptListRes.vouchers.length, 0);

  for (const col of plat.writtenCollections) {
    assert.ok(LOCKED_COLLECTIONS.has(col), `Unexpected collection written: ${col}`);
  }
});

test('v6.8.36 [TC02]: Closed-period adjustment (create_period_adjustment + approve_period_adjustment) never mutates closed period & enforces RBAC + Pilot Persona', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { accJwt, founderJwt, superAdminJwt, salesJwt } = await seedActors(edgeAuth, plat, pem, kid);

  // Close 2027-01 first
  const closeRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'close_operating_period',
      closureType: 'period',
      periodKey: '2027-01'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(closeRes.status, 200);
  const frozenBefore = plat.getDoc('ops_operating_closures/pilot_period_2027-01');
  assert.equal(frozenBefore.status, 'closed');

  // Founder & Sales & Pilot Persona cannot create period adjustment
  for (const [jwt, hdrs] of [
    [founderJwt, {}],
    [salesJwt, {}],
    [superAdminJwt, { 'X-TT-Pilot-Persona': 'accountant' }]
  ]) {
    const blocked = await vouchersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
        action: 'create_period_adjustment',
        closedPeriodKey: '2027-01',
        targetOpenPeriodKey: '2027-02',
        signedAmount: -500000,
        beforeSnapshot: { totalOpex: 10000000 },
        afterSnapshot: { totalOpex: 9500000 },
        reason: 'Sửa nhầm hóa đơn điện tháng 1'
      }, hdrs),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(blocked.status, 403);
  }

  // Accountant creates adjustment in OPEN period 2027-02 referencing CLOSED period 2027-01
  const createRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create_period_adjustment',
      closedPeriodKey: '2027-01',
      targetOpenPeriodKey: '2027-02',
      signedAmount: -500000,
      beforeSnapshot: { totalOpex: 10000000 },
      afterSnapshot: { totalOpex: 9500000 },
      reason: 'Điều chỉnh hóa đơn điện tháng 01/2027 sau chốt sổ'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.equal(created.status, 'PENDING_FOUNDER_APPROVAL');
  assert.equal(created.closedPeriodUntouched, true);
  assert.ok(created.adjustmentId.startsWith('PADJ'));

  // Accountant & Pilot Persona founder CANNOT approve
  for (const [jwt, hdrs] of [
    [accJwt, {}],
    [salesJwt, {}],
    [superAdminJwt, { 'X-TT-Pilot-Persona': 'founder' }]
  ]) {
    const blockedApprove = await vouchersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
        action: 'approve_period_adjustment',
        adjustmentId: created.adjustmentId,
        decision: 'APPROVE'
      }, hdrs),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(blockedApprove.status, 403);
  }

  // Founder approves -> applied safely in open period 2027-02, closed period 2027-01 untouched!
  const appRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'approve_period_adjustment',
      adjustmentId: created.adjustmentId,
      decision: 'APPROVE',
      note: 'Founder đồng ý điều chỉnh chuyển kỳ'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(appRes.status, 200);
  const approved = await appRes.json();
  assert.equal(approved.status, 'APPROVED');
  assert.equal(approved.adjustment.approvedBy, 'founder@timestravel.vn');
  assert.equal(approved.adjustment.appliedToOpenPeriod, '2027-02');

  // Verify closed period 2027-01 snapshot is 100% IDENTICAL (untouched)
  const frozenAfter = plat.getDoc('ops_operating_closures/pilot_period_2027-01');
  assert.deepEqual(frozenAfter, frozenBefore);

  // Verify open period carry-forward doc received the approved adjustment & audit log recorded
  const cfDoc = plat.getDoc('ops_operating_closures/pilot_carry_forward_2027-02');
  assert.equal(cfDoc.carryForwardAdjustments.length, 1);
  assert.equal(cfDoc.carryForwardAdjustments[0].status, 'APPROVED');
  const audits = plat.listCol('ops_audit_logs').map((x) => x.data.action);
  assert.ok(audits.includes('create_period_adjustment'));
  assert.ok(audits.includes('approve_period_adjustment'));
});

test('v6.8.36 [TC03]: Director Debt full CRUD, RBAC 403 for Sales/CTV, opening balance 0 fake tx, Founder add/hide no-delete, legacy Công nợ Linh Huy migration', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { accJwt, founderJwt, superAdminJwt, salesJwt } = await seedActors(edgeAuth, plat, pem, kid);

  // Seed legacy 'Công nợ Linh Huy' ledger history record (must be migrated cleanly with 100% preserved history)
  plat.setDoc('ops_fund_ledgers/FND_LEGACY_001', {
    ledgerEntryId: 'FND_LEGACY_001',
    dataEnv: 'pilot',
    fundKey: 'CONG_NO_LINH_HUY',
    fundLabel: 'Công nợ Linh Huy',
    direction: 'IN',
    amount: 7000000,
    entryDate: '2026-11-15',
    note: 'Thu hộ lịch sử anh Huy',
    status: 'active'
  });

  // 1. Sales strictly blocked 403 on ALL Director Debt endpoints
  for (const payload of [
    { action: 'list_director_debt' },
    { action: 'record_director_debt_movement', directorParty: 'Mai Khánh Linh', direction: 'IN', amount: 1000000 },
    { action: 'set_director_opening_balance', directorParty: 'Mai Khánh Linh', openingBalance: 0, verified: true },
    { action: 'manage_director_party', operation: 'add', partyName: 'Giám đốc C' }
  ]) {
    const r = await vouchersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', salesJwt, payload),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 403, `Sales must receive 403 for ${payload.action}`);
  }

  // 2. Accountant sets 01/01/2027 opening balance (0 fake cash vouchers or bank tx created!)
  const obRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'set_director_opening_balance',
      directorParty: 'Mai Khánh Linh',
      openingBalance: 10000000,
      openingBalanceStatus: 'VERIFIED',
      reason: 'Chốt số dư 01/01/2027 đã đối chiếu'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(obRes.status, 200);
  const obData = await obRes.json();
  assert.equal(obData.fakeTransactionsCreated, 0);
  assert.equal(plat.listCol('ops_vouchers_cash').length, 0);
  assert.equal(plat.listCol('ops_bank_transactions').length, 0);

  // Editing an already-set opening balance by Accountant requires Founder approval (403)
  const obEditBlocked = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'set_director_opening_balance',
      directorParty: 'Mai Khánh Linh',
      openingBalance: 15000000,
      openingBalanceStatus: 'VERIFIED'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(obEditBlocked.status, 403);
  assert.equal((await obEditBlocked.json()).error, 'FOUNDER_APPROVAL_REQUIRED');

  // Founder can edit already-set opening balance with before-after audit
  const obEditFounder = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'set_director_opening_balance',
      directorParty: 'Mai Khánh Linh',
      openingBalance: 12000000,
      openingBalanceStatus: 'VERIFIED',
      reason: 'Founder chốt lại số dư 01/01/2027'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(obEditFounder.status, 200);
  const obEditJson = await obEditFounder.json();
  assert.equal(obEditJson.before.openingBalance, 10000000);
  assert.equal(obEditJson.after.openingBalance, 12000000);
  assert.equal(plat.listCol('ops_vouchers_cash').length, 0);

  // 3. Accountant records IN (principal + loanCode VAY000001 + Exception 21.5), OUT (principal), and OUT (interest)
  // Founder & Pilot Persona read-only blocked from recording movement
  for (const [jwt, hdrs] of [[founderJwt, {}], [superAdminJwt, { 'X-TT-Pilot-Persona': 'accountant' }]]) {
    const blockedMv = await vouchersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
        action: 'record_director_debt_movement',
        directorParty: 'Mai Khánh Linh',
        direction: 'IN',
        amount: 5000000
      }, hdrs),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(blockedMv.status, 403);
  }

  const mv1Res = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'record_director_debt_movement',
      directorParty: 'Mai Khánh Linh',
      direction: 'IN',
      amount: 8000000,
      isInterest: false,
      createLoanCode: true,
      dualPostingOrderCode: 'TIMESBK9927',
      accountGroup: 'OTHER_SOURCE',
      note: 'Khách CK tiền booking vào TK GĐ Linh'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(mv1Res.status, 200);
  const mv1 = await mv1Res.json();
  assert.equal(mv1.loanCode, 'VAY000001');
  assert.equal(mv1.movement.isException21_5, true);
  assert.equal(mv1.movement.dualPostingOrderCode, 'TIMESBK9927');

  const mv2Res = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'record_director_debt_movement',
      directorParty: 'Mai Khánh Linh',
      direction: 'OUT',
      amount: 3000000,
      isInterest: false,
      loanCode: 'VAY000001',
      note: 'GĐ Linh hoàn gốc về TK Công ty'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(mv2Res.status, 200);

  const mv3Res = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'record_director_debt_movement',
      directorParty: 'Mai Khánh Linh',
      direction: 'OUT',
      amount: 450000,
      isInterest: true,
      loanCode: 'VAY000001',
      note: 'Trả lãi vay tách riêng gốc'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(mv3Res.status, 200);

  // 4. Founder manages parties: add new party, hide party, NEVER delete! Accountant blocked 403!
  const accManageBlocked = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'manage_director_party',
      operation: 'add',
      partyName: 'Giám đốc mới'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(accManageBlocked.status, 403);

  const deleteBlocked = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'manage_director_party',
      operation: 'delete',
      partyName: 'Mai Khánh Linh'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(deleteBlocked.status, 403);
  assert.equal((await deleteBlocked.json()).error, 'DIRECTOR_PARTY_DELETE_FORBIDDEN');

  const addPartyRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'manage_director_party',
      operation: 'add',
      partyName: 'Nguyễn Giám Đốc Ba'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(addPartyRes.status, 200);

  const hidePartyRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'manage_director_party',
      operation: 'hide',
      partyName: 'Nguyễn Giám Đốc Ba'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(hidePartyRes.status, 200);
  assert.equal((await hidePartyRes.json()).party.hidden, true);

  // 5. list_director_debt checks exact math + separated interest + loan codes + migrated legacy 'Công nợ Linh Huy'
  const listRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, { action: 'list_director_debt' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.equal(listData.parties.length, 3);
  assert.equal(listData.activeParties.length, 2);
  assert.equal(listData.hiddenParties.length, 1);

  const linh = listData.parties.find((p) => p.name === 'Mai Khánh Linh');
  assert.ok(linh);
  assert.equal(linh.openingBalance, 12000000);
  assert.equal(linh.openingBalanceStatus, 'VERIFIED');
  assert.equal(linh.totalPrincipalIn, 8000000);
  assert.equal(linh.totalPrincipalOut, 3000000);
  assert.equal(linh.closingBalance, 17000000); // 12M + 8M - 3M (interest 450k excluded from principal!)
  assert.equal(linh.totalInterestOut, 450000);
  assert.deepEqual(linh.loanCodes, ['VAY000001']);

  const huy = listData.parties.find((p) => p.name === 'Phạm Quang Huy');
  assert.ok(huy);
  assert.equal(huy.totalPrincipalIn, 7000000); // Migrated cleanly from legacy 'Công nợ Linh Huy'
  assert.equal(listData.legacyMigratedRecords.length, 1);
  assert.equal(listData.legacyMigratedRecords[0].migratedFromLegacy, true);
  assert.equal(listData.legacyMigratedRecords[0].legacyLabel, 'Công nợ Linh Huy');

  for (const col of plat.writtenCollections) {
    assert.ok(LOCKED_COLLECTIONS.has(col), `Unexpected collection written: ${col}`);
  }
});

test('v6.8.36 [TC04]: Reserve Fund 5 DP codes, empty budget = 0 virtual cost, multi-DP atomic split, strict RBAC & Pilot Persona guard', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { accJwt, founderJwt, superAdminJwt, salesJwt } = await seedActors(edgeAuth, plat, pem, kid);

  // Default state: all 5 DP codes, empty/null budgets = 0 virtual cost
  const initRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'list_reserve_funds', year: '2027' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(initRes.status, 200);
  const initData = await initRes.json();
  assert.deepEqual(initData.codes.map((c) => c.code), ['DP-DULICH', 'DP-YEP', 'DP-THUONG', 'DP-PHUCLOI', 'DP-KHAC']);
  assert.equal(initData.ytdSummary.totals.totalPlannedBudget, 0);
  assert.equal(initData.affectsAccountingProfit, false);
  assert.equal(initData.affectsLanAnhCommission, false);

  // Sales blocked 403; Pilot Persona blocked 403
  assert.equal((await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', salesJwt, { action: 'list_reserve_funds' }),
    env,
    fetcher: plat.fetcher
  })).status, 403);
  assert.equal((await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', superAdminJwt, {
      action: 'save_reserve_fund_budget',
      budgets: { 'DP-DULICH': 120000000 }
    }, { 'X-TT-Pilot-Persona': 'founder' }),
    env,
    fetcher: plat.fetcher
  })).status, 403);

  // Founder saves budget (DP-DULICH = 120M, DP-YEP = null -> 0 virtual cost)
  const saveRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'save_reserve_fund_budget',
      year: '2027',
      budgets: { 'DP-DULICH': 120000000, 'DP-YEP': null, 'DP-PHUCLOI': 60000000 }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(saveRes.status, 200);
  const saveData = await saveRes.json();
  assert.equal(saveData.budgets['DP-DULICH'], 120000000);
  assert.equal(saveData.budgets['DP-YEP'], null);
  assert.equal(saveData.ytdSummary.byCode['DP-YEP'].plannedBudget, 0);
  assert.equal(saveData.ytdSummary.byCode['DP-YEP'].budgetConfigured, false);

  // Split 1 bank tx across 2 DP codes: Founder blocked 403, mismatch blocked 400, Accountant succeeds
  assert.equal((await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'split_reserve_fund_tx',
      totalAmount: 15000000,
      splits: [{ code: 'DP-DULICH', amount: 10000000 }, { code: 'DP-PHUCLOI', amount: 5000000 }]
    }),
    env,
    fetcher: plat.fetcher
  })).status, 403);

  assert.equal((await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'split_reserve_fund_tx',
      totalAmount: 15000000,
      splits: [{ code: 'DP-DULICH', amount: 10000000 }, { code: 'DP-PHUCLOI', amount: 4000000 }]
    }),
    env,
    fetcher: plat.fetcher
  })).status, 400);

  plat.setDoc('ops_bank_transactions/GD0101', { txId: 'GD0101', dataEnv: 'pilot', amount: 15000000, direction: 'OUT' });
  const splitRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'split_reserve_fund_tx',
      bankTxId: 'GD0101',
      txDate: '2027-03-15',
      totalAmount: 15000000,
      splits: [
        { code: 'DP-DULICH', amount: 10000000, note: 'Đặt cọc teambuilding' },
        { code: 'DP-PHUCLOI', amount: 5000000, note: 'Quà sinh nhật nhân sự' }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(splitRes.status, 200);
  const splitData = await splitRes.json();
  assert.equal(splitData.splitTx.ledgerType, 'RESERVE_FUND_DP');
  assert.equal(splitData.affectsAccountingProfit, false);
  assert.equal(splitData.affectsLanAnhCommission, false);

  // Verify list_reserve_funds reflects actual spend & remaining budgets
  const afterRes = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'list_reserve_funds',
      year: '2027',
      targetMonth: '2027-03'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(afterRes.ytdSummary.byCode['DP-DULICH'].actualOut, 10000000);
  assert.equal(afterRes.ytdSummary.byCode['DP-PHUCLOI'].actualOut, 5000000);
  assert.equal(afterRes.ytdSummary.byCode['DP-DULICH'].remainingBudget, 110000000);
  assert.equal(afterRes.monthlySummary.byCode['DP-DULICH'].actualOut, 10000000);
  assert.equal(afterRes.monthlySummary.byCode['DP-YEP'].plannedBudget, 0);
});

test('v6.8.36 [TC05]: Report 2027 7-group x 5-col (Marketing excludes commissions, DP excluded from profit & 1% Lan Anh, RBAC 403/strip for Sales) + accountGroupBreakdown in finance_dashboard', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { accJwt, founderJwt, salesJwt } = await seedActors(edgeAuth, plat, pem, kid);

  // Seed 2027 orders, vouchers (4 sources + offset + multi-period + Marketing + Commissions), QR points, Reserve Funds & Director Debt
  plat.setDoc('ops_orders/TIMESBK2701', {
    orderCode: 'TIMESBK2701',
    dataEnv: 'pilot',
    status: 'confirmed',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    salesEmail: 'sales@timestravel.vn',
    checkIn: '2027-03-10',
    totalReceivable: 100000000,
    actualReceived: 100000000,
    totalNet: 60000000,
    totalPayable: 60000000,
    actualPaid: 60000000,
    netMissingCount: 0,
    orderProfit: 40000000,
    voucherDiscountVnd: 1500000,
    ctvPointsValueVnd: 500000
  });
  plat.setDoc('ops_sales_points_ledger/SP_2701', {
    dataEnv: 'pilot',
    eventType: 'QR_PAID',
    periodKey: '2027-03',
    branchCode: 'VPĐN',
    pointsDelta: 100 // 100 * 1,000đ = 100,000đ
  });
  // Marketing voucher (VPĐN): 2,000,000đ
  plat.setDoc('ops_vouchers_cash/PC2701', {
    voucherNo: 'PC2701', voucherType: 'PC', status: 'active', dataEnv: 'pilot',
    voucherDate: '2027-03-05', benefitMonth: '2027-03', branchOffice: 'VPĐN',
    category30: 'MARKETING', fundAccountGroup: 'COMPANY_BANK', amount: 2000000
  });
  // Commission voucher (VPĐN): 8,000,000đ -> MUST go to COMMISSIONS, NEVER MARKETING!
  plat.setDoc('ops_vouchers_cash/PC2702', {
    voucherNo: 'PC2702', voucherType: 'PC', status: 'active', dataEnv: 'pilot',
    voucherDate: '2027-03-08', benefitMonth: '2027-03', branchOffice: 'VPĐN',
    category30: 'HOA_HONG_SALES_CTV', fundAccountGroup: 'PL_ACCOUNT', amount: 8000000
  });
  // Multi-period office rent (VPHN): 12,000,000đ across 12 months -> 1,000,000đ in 2027-03!
  plat.setDoc('ops_vouchers_cash/PC2703', {
    voucherNo: 'PC2703', voucherType: 'PC', status: 'active', dataEnv: 'pilot',
    voucherDate: '2027-01-02', benefitMonth: '2027-01', branchOffice: 'VPHN',
    category30: 'THUE_VAN_PHONG', fundAccountGroup: 'NTS_ACCOUNT', amount: 12000000,
    allocationPeriods: 12,
    allocationStartMonth: '2027-01',
    allocationSchedule: Array.from({ length: 12 }, (_, i) => ({
      periodIndex: i + 1,
      ym: `2027-${String(i + 1).padStart(2, '0')}`,
      amount: 1000000
    }))
  });
  // Separated Supplier Fund Offset voucher: 4,000,000đ
  plat.setDoc('ops_vouchers_cash/PC2704', {
    voucherNo: 'PC2704', voucherType: 'PC', status: 'active', dataEnv: 'pilot',
    voucherDate: '2027-03-12', benefitMonth: '2027-03', branchOffice: 'Trụ sở',
    category30: 'BU_TRU_CONG_NO_QUY', fundAccountGroup: 'SUPPLIER_FUND_OFFSET', amount: 4000000
  });
  // Reserve Fund budget (120M) + actual spend (15M) -> MUST NOT reduce accounting profit or 1% Lan Anh commission!
  plat.setDoc('ops_system_config/reserve_fund_2027_pilot', {
    configId: 'reserve_fund_2027_pilot',
    dataEnv: 'pilot',
    year: '2027',
    budgets: { 'DP-DULICH': 120000000 }
  });
  plat.setDoc('ops_fund_ledgers/RFDP0001', {
    ledgerEntryId: 'RFDP0001',
    ledgerType: 'RESERVE_FUND_DP',
    dataEnv: 'pilot',
    direction: 'OUT',
    amount: 15000000,
    txDate: '2027-03-15',
    ym: '2027-03',
    splits: [{ code: 'DP-DULICH', amount: 15000000 }],
    status: 'active'
  });
  // Director debt movement
  plat.setDoc('ops_fund_ledgers/DDEB0001', {
    ledgerEntryId: 'DDEB0001',
    ledgerType: 'DIRECTOR_DEBT',
    dataEnv: 'pilot',
    partyKey: 'MAI_KHANH_LINH',
    directorParty: 'Mai Khánh Linh',
    direction: 'IN',
    amount: 25000000,
    isInterest: false,
    entryDate: '2027-03-10',
    status: 'active'
  });

  // 1. Accountant calls report_2027_seven_groups for 2027-03
  const rptRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, {
      action: 'report_2027_seven_groups',
      periodMode: 'month',
      month: '2027-03'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rptRes.status, 200);
  const rpt = await rptRes.json();

  assert.equal(rpt.readOnly, true);
  assert.equal(rpt.formulaStatus, 'PENDING_LAN_ANH_CONFIRMATION');
  assert.equal(rpt.marketingExcludesCommissions, true);
  assert.equal(rpt.reserveExcludedFromProfitAndLanAnh, true);
  assert.equal(rpt.groups.length, 7);
  assert.deepEqual(rpt.columns.map((c) => c.label), ['VPPT', 'VPĐN', 'VPHN', 'Trụ sở', 'Tổng cộng']);

  const marketingGrp = rpt.groups.find((g) => g.id === 'MARKETING');
  const commGrp = rpt.groups.find((g) => g.id === 'COMMISSIONS');
  const officeGrp = rpt.groups.find((g) => g.id === 'OFFICE_AND_OPERATIONS');

  // Marketing = 2,000,000 (voucher) + 1,500,000 (voucherDiscount) + 500,000 (ctvPoints) + 100,000 (salesQrPoints) = 4,100,000đ (8M commissions strictly EXCLUDED!)
  assert.equal(marketingGrp.actual.VPDN, 4100000);
  assert.equal(marketingGrp.actual.TOTAL, 4100000);
  assert.equal(commGrp.actual.VPDN, 8000000);
  assert.equal(rpt.marketingBreakdown.commissionsExcludedVnd, 8000000);

  // Office multi-period slice for 2027-03 = 1,000,000đ in VPHN
  assert.equal(officeGrp.actual.VPHN, 1000000);

  // Accounting Profit = 40,000,000 GP - (4,100,000 Mkt + 8,000,000 Comm + 1,000,000 Office) = 26,900,000đ
  // Reserve Fund (120M budget / 15M actual) is STRICTLY EXCLUDED from Accounting Profit & 1% Lan Anh Commission!
  assert.equal(rpt.accountingProfitSummary.accountingProfit, 26900000);
  assert.equal(rpt.accountingProfitSummary.lanAnhCommissionBase, 26900000);
  assert.equal(rpt.accountingProfitSummary.lanAnhCommissionEstimated, 269000);
  assert.equal(rpt.accountingProfitSummary.reservePlannedAccrualExcluded, 120000000);
  assert.equal(rpt.accountingProfitSummary.reserveActualSpendExcluded, 15000000);
  assert.equal(rpt.reserveFundsSummary.affectsAccountingProfit, false);
  assert.equal(rpt.reserveFundsSummary.affectsLanAnhCommission, false);

  // Director debt summary visible for Accountant/Founder
  assert.equal(rpt.directorDebtSummary.closingBalance, 25000000);

  // 4 real sources vs separated SUPPLIER_FUND_OFFSET
  assert.equal(rpt.accountGroupBreakdown.realSources.COMPANY_BANK.totalOut, 2000000);
  assert.equal(rpt.accountGroupBreakdown.realSources.PL_ACCOUNT.totalOut, 8000000);
  assert.equal(rpt.accountGroupBreakdown.realSources.NTS_ACCOUNT.totalOut, 12000000);
  assert.equal(rpt.accountGroupBreakdown.supplierFundOffset.totalOut, 4000000);
  assert.equal(rpt.accountGroupBreakdown.offsetSeparatedFromRealSources, true);

  // 2. Sales RBAC guard: 403 when requesting director debt details; stripped directorDebtSummary: null on normal call
  const salesBlocked = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, {
      action: 'report_2027_seven_groups',
      includeDirectorDebtDetails: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesBlocked.status, 403);
  assert.equal((await salesBlocked.json()).error, 'DIRECTOR_DEBT_FORBIDDEN');

  const salesNormal = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, {
      action: 'report_2027_seven_groups',
      periodMode: 'month',
      month: '2027-03'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(salesNormal.ok, true);
  assert.equal(salesNormal.directorDebtSummary, null);

  // 3. Existing finance_dashboard includes accountGroupBreakdown without breaking existing keys
  const finDash = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, {
      action: 'finance_dashboard',
      periodMode: 'month',
      month: '2027-03'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(finDash.ok, true);
  assert.ok(finDash.confirmedCashFlow);
  assert.ok(finDash.businessPnl);
  assert.ok(finDash.accountGroupBreakdown);
  assert.equal(finDash.accountGroupBreakdown.realSources.COMPANY_BANK.totalOut, 2000000);
  assert.equal(finDash.accountGroupBreakdown.realSources.PL_ACCOUNT.totalOut, 8000000);
  assert.equal(finDash.accountGroupBreakdown.supplierFundOffset.totalOut, 4000000);
  assert.equal(finDash.accountGroupBreakdown.offsetSeparatedFromRealSources, true);
});
