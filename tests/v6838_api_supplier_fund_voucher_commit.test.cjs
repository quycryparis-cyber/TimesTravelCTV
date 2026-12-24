'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

const LOCKED_COLLECTIONS = new Set([
  'ops_fund_ledgers',
  'ops_supplier_commits',
  'voucher_holds',
  'ops_vouchers_cash',
  'ops_bank_transactions',
  'ops_payment_allocations',
  'ops_orders',
  'ops_order_items',
  'ops_order_index',
  'ops_counters',
  'ops_audit_logs',
  'ops_system_config',
  'ops_idempotency',
  'ops_operating_closures',
  'portal_admins'
]);

function makeRsa(kid = 'kid-v6838-b4-wave1') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();
const FORBIDDEN_PRICE_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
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
      updateTime: '2026-12-24T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6838-token', expires_in: 3600 }), { status: 200 });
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
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          writtenCollections.add(rel.split('/')[0]);
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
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

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const [rawRel] = url.slice(idx + marker.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, writtenCollections, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    ...extra
  };
}

function makeReq(url, jwt, body) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

async function seedStandardActors(edgeAuth, plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    name: 'Kế toán Lan Anh',
    staffRole: 'ops_accountant',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/manager@timestravel.vn', {
    email: 'manager@timestravel.vn',
    name: 'Quản lý Chi nhánh',
    staffRole: 'manager',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/sales2@timestravel.vn', {
    email: 'sales2@timestravel.vn',
    name: 'Sales 2',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true }
  });

  return {
    ktJwt: await mintJwt(edgeAuth, { uid: 'uid-kt', email: 'kt@timestravel.vn', role: 'ops_accountant' }),
    mgrJwt: await mintJwt(edgeAuth, { uid: 'uid-mgr', email: 'manager@timestravel.vn', role: 'manager' }),
    sales1Jwt: await mintJwt(edgeAuth, { uid: 'uid-s1', email: 'sales1@timestravel.vn', role: 'sales' }),
    sales2Jwt: await mintJwt(edgeAuth, { uid: 'uid-s2', email: 'sales2@timestravel.vn', role: 'sales' })
  };
}

test('v6.8.38 [1/8] Supplier Fund RBAC (Sales 403) + AG/KK unverified 409 guard + Verify + Topup (CASHFLOW) + Allocate (NON_CASH_OFFSET, 0 bank statement)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { ktJwt, sales1Jwt } = await seedStandardActors(edgeAuth, plat);

  // 1. Sales MUST get 403 SUPPLIER_FUND_FORBIDDEN on all Supplier Fund actions
  for (const act of ['list_supplier_funds', 'topup_supplier_fund', 'allocate_supplier_fund', 'verify_supplier_fund_bank']) {
    const res = await supMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales1Jwt, { action: act, supplierCode: 'AG', amountVnd: 1000000 }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `Sales must be blocked on ${act}`);
    const data = await res.json();
    assert.equal(data.error, 'SUPPLIER_FUND_FORBIDDEN');
  }

  // 2. Accountant list_supplier_funds always returns AG & KK unverified profiles with autoTopupAllowed: false & suggestionOnly: true
  const listRes1 = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, { action: 'list_supplier_funds' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(listRes1.status, 200);
  const listData1 = await listRes1.json();
  assert.equal(listData1.ok, true);
  assert.equal(listData1.unverifiedProfiles.length, 2);
  const agProf = listData1.unverifiedProfiles.find((p) => p.code === 'AG');
  const kkProf = listData1.unverifiedProfiles.find((p) => p.code === 'KK');
  assert.equal(agProf.supplierName, 'Thế Giới Vé Rẻ');
  assert.equal(agProf.autoTopupAllowed, false);
  assert.equal(agProf.suggestionOnly, true);
  assert.equal(kkProf.supplierName, 'KKday Việt Nam');
  assert.equal(kkProf.autoTopupAllowed, false);
  assert.equal(listData1.summary.pendingVerifyCount, 2);

  // 3. Topup AG before bank verification -> 409 UNVERIFIED_SUPPLIER_BANK_PROFILE
  const blockedTopup = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'topup_supplier_fund',
      supplierCode: 'AG',
      amountVnd: 20000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(blockedTopup.status, 409);
  const blockedTopupJson = await blockedTopup.json();
  assert.equal(blockedTopupJson.error, 'UNVERIFIED_SUPPLIER_BANK_PROFILE');
  assert.equal(blockedTopupJson.requiresManualVerification, true);
  assert.equal(blockedTopupJson.suggestionOnly, true);

  // 4. Verify AG bank details -> VERIFIED & autoTopupAllowed: true
  const verifyRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'verify_supplier_fund_bank',
      supplierCode: 'AG',
      bankAccountNumber: '19036888999',
      bankName: 'Techcombank'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(verifyRes.status, 200);
  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.bankAccountVerificationStatus, 'VERIFIED');
  assert.equal(verifyJson.autoTopupAllowed, true);

  // 5. Topup AG after verification -> CASHFLOW, balanceVnd = 20,000,000
  const topupRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'topup_supplier_fund',
      supplierCode: 'AG',
      amountVnd: 20000000,
      attachmentUrl: 'https://drive.google.com/file/d/unc-ag-01'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(topupRes.status, 200);
  const topupJson = await topupRes.json();
  assert.equal(topupJson.balanceVnd, 20000000);
  assert.equal(topupJson.accountingImpact, 'CASHFLOW');
  assert.ok(topupJson.movementId);

  // 6. Allocate exceeding balance -> 400 INSUFFICIENT_SUPPLIER_FUND_BALANCE
  const overAlloc = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'allocate_supplier_fund',
      supplierCode: 'AG',
      orderCode: 'TIMESBK0127',
      amountVnd: 25000000,
      mode: 'ALLOCATE'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(overAlloc.status, 400);
  assert.equal((await overAlloc.json()).error, 'INSUFFICIENT_SUPPLIER_FUND_BALANCE');

  // 7. Valid allocate -> NON_CASH_OFFSET, createsBankStatement: false, 0 bank_transactions created
  const allocRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'allocate_supplier_fund',
      supplierCode: 'AG',
      orderCode: 'TIMESBK0127',
      amountVnd: 6000000,
      mode: 'ALLOCATE'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(allocRes.status, 200);
  const allocJson = await allocRes.json();
  assert.equal(allocJson.balanceVnd, 14000000);
  assert.equal(allocJson.accountingImpact, 'NON_CASH_OFFSET');
  assert.equal(allocJson.createsBankStatement, false);
  assert.equal(plat.listCol('ops_bank_transactions').length, 0);

  // 8. Refund allocation -> balance restored to 16,000,000
  const refundRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'allocate_supplier_fund',
      supplierCode: 'AG',
      orderCode: 'TIMESBK0127',
      amountVnd: 2000000,
      mode: 'REFUND_ALLOCATION'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(refundRes.status, 200);
  assert.equal((await refundRes.json()).balanceVnd, 16000000);

  for (const col of plat.writtenCollections) {
    assert.ok(LOCKED_COLLECTIONS.has(col), `Unexpected collection written: ${col}`);
  }
});

test('v6.8.38 [2/8] Supplier Vouchers: leading-zero preservation (00123), dedup, Sales masked view (0 NET/purchasePrice/issuedHistory), atomic 24h hold conflict (409) & auto-release vs ISSUED lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { ktJwt, sales1Jwt, sales2Jwt } = await seedStandardActors(edgeAuth, plat);
  const t0 = Date.parse('2027-02-01T08:00:00Z');

  // 1. Import leading-zero voucher codes (with duplicate)
  const impRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'import_supplier_vouchers',
      supplierId: 'AG',
      supplierName: 'Thế Giới Vé Rẻ',
      purchasePriceVnd: 3200000,
      netCostVnd: 3100000,
      codes: ['00123', '000456', '00123']
    }),
    env,
    nowMs: t0,
    fetcher: plat.fetcher
  });
  assert.equal(impRes.status, 200);
  const impJson = await impRes.json();
  assert.equal(impJson.importedCount, 2);
  assert.deepEqual(impJson.duplicateKeys, ['SVCH__AG__00123']);
  assert.equal(impJson.vouchers[0].voucherCode, '00123');
  assert.equal(impJson.vouchers[0].displayLabel, '00123 (Thế Giới Vé Rẻ)');

  // 2. Sales 1 holds '00123' for TIMESBK0127 -> 200 HELD_24H
  const hold1 = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales1Jwt, {
      action: 'hold_supplier_voucher',
      voucherKey: 'SVCH__AG__00123',
      orderCode: 'TIMESBK0127'
    }),
    env,
    nowMs: t0,
    fetcher: plat.fetcher
  });
  assert.equal(hold1.status, 200);
  const hold1Json = await hold1.json();
  assert.equal(hold1Json.status, 'HELD_24H');
  assert.equal(hold1Json.heldByOrderCode, 'TIMESBK0127');
  assert.ok(plat.getDoc('voucher_holds/SVHOLD__SVCH__AG__00123'));

  // 3. Sales 2 tries to hold the SAME voucher for TIMESBK0227 within 24h -> 409 VOUCHER_ALREADY_HELD
  const hold2Conflict = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales2Jwt, {
      action: 'hold_supplier_voucher',
      voucherKey: 'SVCH__AG__00123',
      orderCode: 'TIMESBK0227'
    }),
    env,
    nowMs: t0 + 2 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  assert.equal(hold2Conflict.status, 409);
  assert.equal((await hold2Conflict.json()).error, 'VOUCHER_ALREADY_HELD');

  // 4. Sales 1 list_supplier_vouchers: masked view (0 purchasePriceVnd/netCostVnd/issuedHistory/fundBalanceVnd keys!), expiringSoon at t0+21h
  const salesListRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales1Jwt, { action: 'list_supplier_vouchers' }),
    env,
    nowMs: t0 + 21 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  assert.equal(salesListRes.status, 200);
  const salesListJson = await salesListRes.json();
  assert.equal(salesListJson.salesMaskedView, true);
  assert.equal(salesListJson.vouchers.length, 2);
  for (const v of salesListJson.vouchers) {
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'purchasePriceVnd'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'netCostVnd'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'issuedHistory'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'fundBalanceVnd'), false);
  }
  const heldByS1 = salesListJson.vouchers.find((v) => v.voucherKey === 'SVCH__AG__00123');
  assert.equal(heldByS1.holdExpiringSoon, true);
  assert.equal(heldByS1.displayLabel, '00123 (Thế Giới Vé Rẻ)');

  // Sales 2 MUST NOT see Sales 1's active HELD_24H voucher (only AVAILABLE '000456')
  const sales2ListRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales2Jwt, { action: 'list_supplier_vouchers' }),
    env,
    nowMs: t0 + 2 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  const sales2ListJson = await sales2ListRes.json();
  assert.equal(sales2ListJson.vouchers.length, 1);
  assert.equal(sales2ListJson.vouchers[0].voucherCode, '000456');

  // Accountant sees full fields including purchasePriceVnd, netCostVnd, issuedHistory
  const ktListRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, { action: 'list_supplier_vouchers' }),
    env,
    nowMs: t0 + 2 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  const ktListJson = await ktListRes.json();
  assert.equal(ktListJson.salesMaskedView, false);
  assert.equal(ktListJson.vouchers[0].purchasePriceVnd, 3200000);
  assert.equal(ktListJson.vouchers[0].netCostVnd, 3100000);
  assert.ok(Array.isArray(ktListJson.vouchers[0].issuedHistory));

  // 5. After 24h expires (t0 + 25h), Sales 2 auto-releases expired hold & acquires new 24h hold
  const hold2AfterExpiry = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales2Jwt, {
      action: 'hold_supplier_voucher',
      voucherKey: 'SVCH__AG__00123',
      orderCode: 'TIMESBK0227'
    }),
    env,
    nowMs: t0 + 25 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  assert.equal(hold2AfterExpiry.status, 200);
  const hold2AfterJson = await hold2AfterExpiry.json();
  assert.equal(hold2AfterJson.heldByOrderCode, 'TIMESBK0227');
  assert.equal(hold2AfterJson.autoReleasedFromOrder, 'TIMESBK0127');

  // 6. Extend hold by 24h -> holdExtendCount increments to 1
  const extRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales2Jwt, {
      action: 'extend_supplier_voucher_hold',
      voucherKey: 'SVCH__AG__00123',
      extendHours: 24
    }),
    env,
    nowMs: t0 + 26 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  assert.equal(extRes.status, 200);
  assert.equal((await extRes.json()).holdExtendCount, 1);

  // 7. Issue voucher officially to TIMESBK0227 -> permanently locked from auto-release & manual release
  const issueRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'issue_supplier_voucher',
      voucherKey: 'SVCH__AG__00123',
      orderCode: 'TIMESBK0227'
    }),
    env,
    nowMs: t0 + 27 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  assert.equal(issueRes.status, 200);
  const issueJson = await issueRes.json();
  assert.equal(issueJson.status, 'ISSUED');
  assert.equal(issueJson.autoReleaseLocked, true);

  // Manual release on ISSUED -> 409 VOUCHER_ALREADY_ISSUED_OR_USED
  const releaseIssued = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'release_supplier_voucher_hold',
      voucherKey: 'SVCH__AG__00123'
    }),
    env,
    nowMs: t0 + 200 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  assert.equal(releaseIssued.status, 409);
  assert.equal((await releaseIssued.json()).error, 'VOUCHER_ALREADY_ISSUED_OR_USED');

  // Re-hold on ISSUED even 200h later -> 409 VOUCHER_ALREADY_ISSUED_OR_USED (NEVER auto-releases ISSUED)
  const reholdIssued = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales1Jwt, {
      action: 'hold_supplier_voucher',
      voucherKey: 'SVCH__AG__00123',
      orderCode: 'TIMESBK0999'
    }),
    env,
    nowMs: t0 + 200 * 3600 * 1000,
    fetcher: plat.fetcher
  });
  assert.equal(reholdIssued.status, 409);
  assert.equal((await reholdIssued.json()).error, 'VOUCHER_ALREADY_ISSUED_OR_USED');

  // Manual release on HELD_24H ('000456') works cleanly
  await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales1Jwt, {
      action: 'hold_supplier_voucher',
      voucherKey: 'SVCH__AG__000456',
      orderCode: 'TIMESBK0327'
    }),
    env,
    nowMs: t0,
    fetcher: plat.fetcher
  });
  const relOk = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales1Jwt, {
      action: 'release_supplier_voucher_hold',
      voucherKey: 'SVCH__AG__000456'
    }),
    env,
    nowMs: t0 + 1000,
    fetcher: plat.fetcher
  });
  assert.equal(relOk.status, 200);
  assert.equal((await relOk.json()).status, 'AVAILABLE');
});

test('v6.8.38 [3/8] Shared Commit Pool: 1 NCC / 1 Contract / Multi-partner + DIRECT_TO_SUPPLIER (0 company cashflow) + 4 settlement types', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { ktJwt, sales1Jwt } = await seedStandardActors(edgeAuth, plat);

  // Sales blocked 403
  const salesBlocked = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', sales1Jwt, { action: 'list_commit_pool_contracts' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesBlocked.status, 403);
  assert.equal((await salesBlocked.json()).error, 'SUPPLIER_FUND_FORBIDDEN');

  // Save shared commit contract
  const saveRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'save_commit_pool_contract',
      supplierCode: 'KS001',
      supplierName: 'Four Points Đà Nẵng',
      contractName: 'HĐ Commit 2027 - Nhóm 3 Đối tác',
      totalCommitVnd: 300000000,
      partners: ['Times Travel', 'Đối tác A', 'Đối tác B']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(saveRes.status, 200);
  const { contractId } = await saveRes.json();
  assert.ok(contractId);

  // Partner A contributes DIRECT_TO_SUPPLIER -> 0 company cashflow, createsCompanyBankStatement: false
  const directRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'record_commit_pool_contribution',
      contractId,
      partnerName: 'Đối tác A',
      contributionMode: 'DIRECT_TO_SUPPLIER',
      settlementType: 'CONTRIBUTE',
      amountVnd: 100000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(directRes.status, 200);
  const directJson = await directRes.json();
  assert.equal(directJson.companyCashflowVnd, 0);
  assert.equal(directJson.supplierLedgerVnd, 100000000);
  assert.equal(directJson.createsCompanyBankStatement, false);

  // Partner B contributes VIA_COMPANY_BANK -> 50,000,000 company cashflow
  const viaRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'record_commit_pool_contribution',
      contractId,
      partnerName: 'Đối tác B',
      contributionMode: 'VIA_COMPANY_BANK',
      settlementType: 'CONTRIBUTE',
      amountVnd: 50000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(viaRes.status, 200);
  const viaJson = await viaRes.json();
  assert.equal(viaJson.companyCashflowVnd, 50000000);
  assert.equal(viaJson.createsCompanyBankStatement, true);

  // Partial refund + Offset booking + Non-refundable forfeited
  for (const st of ['PARTIAL_REFUND', 'OFFSET_BOOKING', 'NON_REFUNDABLE_FORFEITED']) {
    const r = await supMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
        action: 'record_commit_pool_contribution',
        contractId,
        partnerName: 'Đối tác B',
        contributionMode: 'VIA_COMPANY_BANK',
        settlementType: st,
        amountVnd: 10000000
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 200, `settlementType ${st} must succeed`);
  }

  // List commit pool contracts summarizes totals accurately
  const listRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, { action: 'list_commit_pool_contracts' }),
    env,
    fetcher: plat.fetcher
  });
  const listJson = await listRes.json();
  assert.equal(listJson.contracts.length, 1);
  assert.equal(listJson.contracts[0].totalContributedVnd, 150000000);
  assert.equal(listJson.contracts[0].companyCashflowTotalVnd, 50000000);
  assert.equal(listJson.contracts[0].directToSupplierTotalVnd, 100000000);
  assert.equal(listJson.contracts[0].refundedVnd, 10000000);
  assert.equal(listJson.contracts[0].offsetVnd, 10000000);
  assert.equal(listJson.contracts[0].forfeitedVnd, 10000000);
  assert.equal(listJson.contracts[0].remainingCommitVnd, 120000000);
});

test('v6.8.38 [4/8] preview_supplier_fund_sheet_sync blocks FORBIDDEN_PRICE_SHEET & outputs 2 shared tabs preserving ĐỐI SOÁT AG/KK (perHotelTabCreated: false)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { ktJwt } = await seedStandardActors(edgeAuth, plat);

  // Hard block by sheetId
  const blockedId = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'preview_supplier_fund_sheet_sync',
      targetSheetId: FORBIDDEN_PRICE_SHEET_ID
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(blockedId.status, 403);
  assert.equal((await blockedId.json()).error, 'FORBIDDEN_PRICE_SHEET');

  // Hard block by FORBIDDEN_PRICE_SHEET_SHA256
  const blockedSha = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'preview_supplier_fund_sheet_sync',
      targetSheetSha256: opsSchema.FORBIDDEN_PRICE_SHEET_SHA256
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(blockedSha.status, 403);
  assert.equal((await blockedSha.json()).error, 'FORBIDDEN_PRICE_SHEET');

  // Clean preview
  const okRes = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', ktJwt, {
      action: 'preview_supplier_fund_sheet_sync'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.perHotelTabCreated, false);
  assert.deepEqual(
    okJson.sharedTabs.map((t) => t.tabName),
    ['KHO VOUCHER NCC', 'PHÂN BỔ QUỸ NCC']
  );
  assert.deepEqual(okJson.preservedTabs, ['ĐỐI SOÁT AG', 'ĐỐI SOÁT KK']);
});

test('v6.8.38 [5/8] ops-vouchers.js PC 3 disbursement methods: DIRECT_4_SOURCES, SUPPLIER_FUND (balance check + NON_CASH_OFFSET), SUPPLIER_VOUCHER (required key + NON_CASH_OFFSET)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vchMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { ktJwt } = await seedStandardActors(edgeAuth, plat);

  plat.setDoc('ops_orders/TIMESBK0127', {
    orderCode: 'TIMESBK0127',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Nguyen Van A',
    totalReceivable: 10000000,
    actualReceived: 10000000,
    totalPayable: 8000000,
    actualPaid: 0,
    itemIds: []
  });
  plat.setDoc('ops_fund_ledgers/SFD__pilot__AG', {
    fundAccountId: 'SFD__pilot__AG',
    recordKind: 'SUPPLIER_FUND_ACCOUNT',
    dataEnv: 'pilot',
    supplierCode: 'AG',
    supplierName: 'Thế Giới Vé Rẻ',
    balanceVnd: 5000000
  });
  plat.setDoc('ops_supplier_commits/SVCH__AG__00123', {
    voucherKey: 'SVCH__AG__00123',
    recordKind: 'SUPPLIER_VOUCHER_ITEM',
    dataEnv: 'pilot',
    supplierId: 'AG',
    voucherCode: '00123',
    status: 'HELD_24H',
    heldByOrderCode: 'TIMESBK0127'
  });

  // 1. DIRECT_4_SOURCES -> keeps CASH_ONLY & COMPANY_BANK
  const directPc = await vchMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', ktJwt, {
      action: 'create',
      voucherType: 'PC',
      disbursementMethod: 'DIRECT_4_SOURCES',
      fundAccountGroup: 'COMPANY_BANK',
      orderCode: 'TIMESBK0127',
      amount: 1000000,
      reason: 'Chi trực tiếp TK Công ty'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(directPc.status, 200);
  const directPcJson = await directPc.json();
  assert.equal(directPcJson.voucher.disbursementMethod, 'DIRECT_4_SOURCES');
  assert.equal(directPcJson.voucher.fundAccountGroup, 'COMPANY_BANK');
  assert.equal(directPcJson.voucher.accountingImpact, 'CASH_ONLY');
  assert.equal(directPcJson.voucher.createsBankStatement, true);

  // 2. SUPPLIER_FUND with insufficient balance -> 400 INSUFFICIENT_SUPPLIER_FUND_BALANCE
  const fundOver = await vchMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', ktJwt, {
      action: 'create',
      voucherType: 'PC',
      disbursementMethod: 'SUPPLIER_FUND',
      supplierFundId: 'SFD__pilot__AG',
      orderCode: 'TIMESBK0127',
      amount: 6000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(fundOver.status, 400);
  assert.equal((await fundOver.json()).error, 'INSUFFICIENT_SUPPLIER_FUND_BALANCE');

  // 3. SUPPLIER_FUND with sufficient balance -> SUPPLIER_FUND_OFFSET, NON_CASH_OFFSET, createsBankStatement: false, deducts balance
  const fundOk = await vchMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', ktJwt, {
      action: 'create',
      voucherType: 'PC',
      disbursementMethod: 'SUPPLIER_FUND',
      supplierFundId: 'SFD__pilot__AG',
      orderCode: 'TIMESBK0127',
      amount: 3000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(fundOk.status, 200);
  const fundOkJson = await fundOk.json();
  assert.equal(fundOkJson.voucher.disbursementMethod, 'SUPPLIER_FUND');
  assert.equal(fundOkJson.voucher.fundAccountGroup, 'SUPPLIER_FUND_OFFSET');
  assert.equal(fundOkJson.voucher.accountingImpact, 'NON_CASH_OFFSET');
  assert.equal(fundOkJson.voucher.createsBankStatement, false);
  assert.equal(fundOkJson.voucher.supplierFundId, 'SFD__pilot__AG');
  assert.equal(plat.getDoc('ops_fund_ledgers/SFD__pilot__AG').balanceVnd, 2000000);

  // 4. SUPPLIER_VOUCHER missing key -> 400 SUPPLIER_VOUCHER_REQUIRED
  const vchMissing = await vchMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', ktJwt, {
      action: 'create',
      voucherType: 'PC',
      disbursementMethod: 'SUPPLIER_VOUCHER',
      orderCode: 'TIMESBK0127',
      amount: 2000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(vchMissing.status, 400);
  assert.equal((await vchMissing.json()).error, 'SUPPLIER_VOUCHER_REQUIRED');

  // 5. SUPPLIER_VOUCHER valid key -> SUPPLIER_FUND_OFFSET, NON_CASH_OFFSET, createsBankStatement: false
  const vchOk = await vchMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', ktJwt, {
      action: 'create',
      voucherType: 'PC',
      disbursementMethod: 'SUPPLIER_VOUCHER',
      supplierVoucherKey: 'SVCH__AG__00123',
      orderCode: 'TIMESBK0127',
      amount: 2000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(vchOk.status, 200);
  const vchOkJson = await vchOk.json();
  assert.equal(vchOkJson.voucher.disbursementMethod, 'SUPPLIER_VOUCHER');
  assert.equal(vchOkJson.voucher.fundAccountGroup, 'SUPPLIER_FUND_OFFSET');
  assert.equal(vchOkJson.voucher.accountingImpact, 'NON_CASH_OFFSET');
  assert.equal(vchOkJson.voucher.createsBankStatement, false);
  assert.equal(vchOkJson.voucher.supplierVoucherKey, 'SVCH__AG__00123');
});

test('v6.8.38 [6/8] ops-reconcile.js tag_commit_pool_bank_tx Plan B: N/Y only, preserves AJ:AM, PENDING_COMMIT_LINK vs LINKED_READY_SYNC & Manager/Accountant RBAC', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { ktJwt, mgrJwt, sales1Jwt } = await seedStandardActors(edgeAuth, plat);

  plat.setDoc('ops_bank_transactions/GD0001', {
    txId: 'GD0001',
    dataEnv: 'pilot',
    direction: 'IN',
    amount: 50000000,
    fundAccountGroup: 'COMPANY_BANK',
    txDate: '2027-02-05',
    status: 'unallocated'
  });

  // Sales blocked 403
  const salesRes = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', sales1Jwt, {
      action: 'tag_commit_pool_bank_tx',
      txId: 'GD0001'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesRes.status, 403);
  assert.equal((await salesRes.json()).error, 'RECONCILE_FORBIDDEN');

  // Trying to write AJ (Reserve Fund column) or insert columns -> blocked
  const ajBlocked = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', ktJwt, {
      action: 'tag_commit_pool_bank_tx',
      txId: 'GD0001',
      sheetColumn: 'AJ'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(ajBlocked.status, 403);
  assert.equal((await ajBlocked.json()).error, 'COMMIT_PLAN_B_COLUMN_FORBIDDEN');

  const insertBlocked = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', ktJwt, {
      action: 'tag_commit_pool_bank_tx',
      txId: 'GD0001',
      insertColumns: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(insertBlocked.status, 400);
  assert.equal((await insertBlocked.json()).error, 'COMMIT_PLAN_B_NO_COLUMN_INSERT');

  // Missing commitContractId / partnerName -> PENDING_COMMIT_LINK
  const pendingRes = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', ktJwt, {
      action: 'tag_commit_pool_bank_tx',
      txId: 'GD0001',
      commitCategory: 'PARTNER_DEPOSIT_IN'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(pendingRes.status, 200);
  const pendingJson = await pendingRes.json();
  assert.equal(pendingJson.commitSheetPlan, 'PLAN_B_CLEAN_SHEET');
  assert.equal(pendingJson.targetColumn, 'N');
  assert.equal(pendingJson.reserveFundColumnsPreserved, 'AJ:AM');
  assert.equal(pendingJson.columnsInserted, false);
  assert.equal(pendingJson.commitSyncStatus, 'PENDING_COMMIT_LINK');

  // Manager completes contract + partner link on PL tab (column Y) -> LINKED_READY_SYNC
  const linkedRes = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mgrJwt, {
      action: 'tag_commit_pool_bank_tx',
      txId: 'GD0001',
      sheetTab: 'PL_ACCOUNT',
      commitCategory: 'PARTNER_DEPOSIT_IN',
      commitContractId: 'CPC__KS001__CPC0001',
      partnerName: 'Đối tác B'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(linkedRes.status, 200);
  const linkedJson = await linkedRes.json();
  assert.equal(linkedJson.targetColumn, 'Y');
  assert.equal(linkedJson.reserveFundColumnsPreserved, 'AJ:AM');
  assert.equal(linkedJson.columnsInserted, false);
  assert.equal(linkedJson.commitSyncStatus, 'LINKED_READY_SYNC');
});

test('v6.8.38 [7/8] ops-reconcile.js 5 Special Scenarios classification (separating OVERPAYMENT_MISDIRECTED_REFUND -> Tiền chờ xử lý from SUPPLIER_REFUND)', async () => {
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');

  const s1 = recMod.classifyBankTxSpecialScenario('Lãi ngân hàng');
  assert.equal(s1.code, 'BANK_INTEREST');
  assert.equal(s1.accountingBucket, 'FINANCIAL_INCOME');
  assert.equal(s1.isBankInterest, true);

  const s2 = recMod.classifyBankTxSpecialScenario('Hoàn tiền NCC');
  assert.equal(s2.code, 'SUPPLIER_REFUND');
  assert.equal(s2.accountingBucket, 'SUPPLIER_REFUND_INFLOW');
  assert.equal(s2.isSupplierRefund, true);

  const s3 = recMod.classifyBankTxSpecialScenario('Hoàn chuyển nhầm / chuyển thừa');
  assert.equal(s3.code, 'OVERPAYMENT_MISDIRECTED_REFUND');
  assert.equal(s3.accountingBucket, 'PENDING_SETTLEMENT');
  assert.equal(s3.accountingBucketLabel, 'Tiền chờ xử lý');
  assert.equal(s3.separatedFromSupplierRefund, true);
  assert.notEqual(s3.accountingBucket, s2.accountingBucket);

  const s4 = recMod.classifyBankTxSpecialScenario('Rút nộp nội bộ / tiền mặt');
  assert.equal(s4.code, 'CASH_INTERNAL_TRANSFER');
  assert.equal(s4.accountingBucket, 'INTERNAL_TRANSFER_NEUTRAL');
  assert.equal(s4.isInternalTransferNeutral, true);

  const s5 = recMod.classifyBankTxSpecialScenario('Thu phí dịch vụ ngoài đơn');
  assert.equal(s5.code, 'NON_ORDER_SERVICE_FEE');
  assert.equal(s5.accountingBucket, 'NON_ORDER_SERVICE_INCOME');
  assert.equal(s5.isNonOrderServiceFee, true);
});

test('v6.8.38 [8/8] ops-reconcile.js multi-type order codes (TIMESBK, TIMESTD, TIMESDVL, VE, LT, AIR) in 1 bank statement preview & allocation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { ktJwt } = await seedStandardActors(edgeAuth, plat);

  // Seed 6 orders of 6 different types
  const seedOrders = [
    ['TIMESBK0127', 2000000],
    ['TIMESTD0227', 3000000],
    ['TIMESDVL0327', 1000000],
    ['VE202701', 500000],
    ['LT202702', 2500000],
    ['AIR202703', 1000000]
  ];
  for (const [code, rec] of seedOrders) {
    plat.setDoc(`ops_orders/${code}`, {
      orderCode: code,
      dataEnv: 'pilot',
      status: 'confirmed',
      guestRepName: `Khách ${code}`,
      totalReceivable: rec,
      actualReceived: 0,
      remainingReceivable: rec,
      totalPayable: Math.round(rec * 0.8),
      actualPaid: 0
    });
  }

  // 1. Preview multi-code cell mixing all 6 order types
  const multiCell = seedOrders.map(([c, amt]) => `${c}: ${amt}`).join('\n');
  const prevRes = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', ktJwt, {
      action: 'preview_multi_code_allocation',
      rawCell: multiCell,
      expectedAmount: 10000000,
      direction: 'IN'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(prevRes.status, 200);
  const prevJson = await prevRes.json();
  assert.equal(prevJson.valid, true);
  assert.equal(prevJson.isMixedOrderTypes, true);
  assert.equal(prevJson.allocations.length, 6);
  assert.deepEqual(
    prevJson.orderKinds.sort(),
    ['AIR', 'BOOKING', 'LANDTOUR', 'RETAIL_SERVICE', 'TICKET', 'TOUR_GROUP']
  );

  // 2. Allocate 1 bank transaction across all 6 mixed-type order codes
  plat.setDoc('ops_bank_transactions/GD_MIXED_01', {
    txId: 'GD_MIXED_01',
    dataEnv: 'pilot',
    direction: 'IN',
    amount: 10000000,
    allocatedAmount: 0,
    remainingAmount: 10000000,
    status: 'unallocated',
    fundAccountGroup: 'COMPANY_BANK',
    txDate: '2027-02-10'
  });

  const allocRes = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', ktJwt, {
      action: 'allocate',
      txId: 'GD_MIXED_01',
      allocations: seedOrders.map(([orderCode, amount]) => ({ orderCode, amount }))
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(allocRes.status, 200);
  const allocJson = await allocRes.json();
  assert.equal(allocJson.ok, true);
  assert.equal(allocJson.isMixedOrderTypes, true);
  assert.equal(allocJson.allocations.length, 6);
  assert.equal(allocJson.transaction.remainingAmount, 0);
  assert.equal(allocJson.transaction.status, 'allocated');
});
