'use strict';

/**
 * v6.11.34 (The 31 Batch 1/2 — w1-crm-backend)
 * Comprehensive Verification Suite for CRM Backend M08-M12:
 *   - TC01: M08 7 Nguon khach chot & 0 'outside_web' in CRM
 *   - TC02: M08 6 muc Kich hoat J02 loai cung Khach le (RETAIL) + 0 'locked' in 'not_activated' + 3 muc Loi nhuan (tach Cho NET)
 *   - TC03: M09 Single Source of Truth + Self-Healing K0001 (29.002.000d -> 15.802.000d, 0d drift) + Nhan tieng Viet + Cho hoan
 *   - TC04: 4 diem ghi crmCashEvents (ops-vouchers, ops-reconcile, tingee-webhook, mb-vietqr-webhook) + In-Tx sync 0d drift + isCheckboxRbacSource
 *   - TC05: M12 Bao cao 5 cot Excel <= 26/32 subrequests, Hybrid crmCashEvents + fallback reconciliationWarning, 0-PII & 403 Lan Anh (BP)
 *   - TC06: M10 Giu ma goc C/D/K + get_near_match_suggestions + M08.3 backfill_crm_live (dryRun + chunkSize <= 15 idempotent + Zero-Wipe)
 *   - TC07: M11 CSKH complete_care_log / reschedule_care_log (reset bellNotifiedAt, 0 duplicate, Sales isolation) + ops-comments.js KV debounce 60s
 *   - TC08: Hygiene (0 Unicode Emoji, 0 External CDN, 0 raw rbacSource === 'phan_quyen_75col_a_bw' in 6 owned files)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl: __pUrl, REPO_ROOT } = require('./_portable.cjs');

function makeTestRsaKeyPair(kid = 'kid-v61134-crm-b1') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeTestRsaKeyPair('kid-v61134-crm-b1');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false }) {
  const nowSec = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat: nowSec - 10,
      exp: nowSec + 3600
    },
    pem,
    { kid }
  );
}

function createMockKv() {
  const store = new Map();
  let getCount = 0;
  let putCount = 0;
  return {
    async get(key) {
      getCount += 1;
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAtMs && Date.now() > entry.expiresAtMs) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    async put(key, value, opts = {}) {
      putCount += 1;
      store.set(key, {
        value: String(value),
        expirationTtl: opts?.expirationTtl || 0,
        expiresAtMs: opts?.expirationTtl ? Date.now() + Number(opts.expirationTtl) * 1000 : 0
      });
    },
    async delete(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    stats() {
      return { getCount, putCount, size: store.size, keys: Array.from(store.keys()) };
    }
  };
}

function createMockPlatform({ edgeAuth, pubJwk }) {
  const docs = new Map();
  let txSeq = 1;
  const activeTx = new Map();
  const docPrefix = 'projects/timestravelctv/databases/(default)/documents/';
  const fetchLog = [];

  function makeUpdateTime(ver) {
    return new Date(1_800_000_000_000 + ver * 1000).toISOString();
  }

  function setDoc(rel, dataObj) {
    const prev = docs.get(rel);
    const ver = (prev ? prev.version : 0) + 1;
    docs.set(rel, {
      data: structuredClone(dataObj),
      version: ver,
      updateTime: makeUpdateTime(ver)
    });
  }

  function getDoc(rel) {
    const rec = docs.get(rel);
    return rec ? structuredClone(rec.data) : null;
  }

  function listDocsByPrefix(prefix) {
    const out = [];
    for (const [k, rec] of docs.entries()) {
      if (k.startsWith(prefix)) out.push({ path: k, id: k.slice(prefix.length), data: structuredClone(rec.data) });
    }
    return out;
  }

  function toPayload(rel, rec) {
    const fields = {};
    for (const [k, v] of Object.entries(rec.data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `${docPrefix}${rel}`,
      fields,
      updateTime: rec.updateTime
    };
  }

  function extractDocPath(urlStr) {
    const marker = '/databases/(default)/documents/';
    const idx = urlStr.indexOf(marker);
    if (idx < 0) return '';
    return decodeURIComponent(urlStr.slice(idx + marker.length).split('?')[0]);
  }

  function matchFilter(recData, ff) {
    if (!ff?.field?.fieldPath) return true;
    const fp = ff.field.fieldPath;
    const actual = recData?.[fp];
    const op = String(ff.op || 'EQUAL').toUpperCase();
    if (op === 'IN') {
      const vals = (ff.value?.arrayValue?.values || []).map((v) => String(edgeAuth.parseFirestoreValue(v) ?? ''));
      return vals.includes(String(actual ?? ''));
    }
    const exp = edgeAuth.parseFirestoreValue(ff.value);
    return String(actual ?? '') === String(exp ?? '');
  }

  async function fetcher(urlInput, init = {}) {
    const urlStr = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    fetchLog.push({ url: urlStr, method, body: typeof init.body === 'string' ? init.body.slice(0, 400) : '' });

    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v61134', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (urlStr.includes('identitytoolkit.googleapis.com')) {
      const payload = JSON.parse(init.body || '{}');
      return new Response(JSON.stringify({ localId: payload.localId || 'uid_ok' }), { status: 200 });
    }
    if (urlStr.endsWith(':beginTransaction') && method === 'POST') {
      const txId = `tx_${txSeq++}`;
      activeTx.set(txId, { readVersions: new Map() });
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }
    if (urlStr.endsWith(':rollback') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      activeTx.delete(reqBody.transaction);
      return new Response('{}', { status: 200 });
    }
    if (urlStr.endsWith(':batchGet') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      const tx = activeTx.get(reqBody.transaction);
      const out = [];
      for (const fullName of (reqBody.documents || [])) {
        const rel = fullName.startsWith(docPrefix) ? fullName.slice(docPrefix.length) : fullName;
        const rec = docs.get(rel);
        if (tx) tx.readVersions.set(rel, rec ? rec.version : 0);
        if (rec) out.push({ found: toPayload(rel, rec) });
        else out.push({ missing: fullName });
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (urlStr.endsWith(':commit') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      const tx = activeTx.get(reqBody.transaction);
      const writes = Array.isArray(reqBody.writes) ? reqBody.writes : [];

      if (tx) {
        for (const [pathRead, verAtRead] of tx.readVersions.entries()) {
          const curVer = docs.has(pathRead) ? docs.get(pathRead).version : 0;
          if (curVer !== verAtRead) {
            activeTx.delete(reqBody.transaction);
            return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED' } }), { status: 409 });
          }
        }
      }

      for (const w of writes) {
        if (w?.delete) {
          const rel = w.delete.startsWith(docPrefix) ? w.delete.slice(docPrefix.length) : w.delete;
          docs.delete(rel);
          continue;
        }
        if (!w?.update?.name) continue;
        const rel = w.update.name.startsWith(docPrefix) ? w.update.name.slice(docPrefix.length) : w.update.name;
        const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
        const prev = docs.get(rel);
        let nextData;
        if (w.updateMask?.fieldPaths?.length && prev) {
          nextData = { ...prev.data };
          for (const fp of w.updateMask.fieldPaths) {
            if (Object.prototype.hasOwnProperty.call(parsed, fp)) nextData[fp] = parsed[fp];
          }
        } else {
          nextData = parsed;
        }
        setDoc(rel, nextData);
      }
      activeTx.delete(reqBody.transaction);
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({})) }), { status: 200 });
    }
    if (urlStr.includes(':runQuery') && method === 'POST') {
      const payload = JSON.parse(init.body || '{}');
      const q = payload.structuredQuery || {};
      const colId = q.from?.[0]?.collectionId || '';
      const filters = q.where?.compositeFilter?.filters || (q.where?.fieldFilter ? [{ fieldFilter: q.where.fieldFilter }] : []);
      const out = [];
      for (const [k, rec] of docs.entries()) {
        if (!k.startsWith(`${colId}/`) || k.slice(colId.length + 1).includes('/')) continue;
        let ok = true;
        for (const f of filters) {
          if (!matchFilter(rec.data, f.fieldFilter)) {
            ok = false;
            break;
          }
        }
        if (ok) out.push({ document: toPayload(k, rec) });
      }
      return new Response(JSON.stringify(out.length ? out : [{ readTime: '2027-03-15T00:00:00Z' }]), { status: 200 });
    }
    if (urlStr.includes('firestore.googleapis.com/v1/projects/')) {
      const rel = extractDocPath(urlStr);
      const u = new URL(urlStr);
      if (method === 'GET') {
        const segs = rel.split('/').filter(Boolean);
        if (segs.length % 2 === 1) {
          const prefix = `${rel}/`;
          const matched = [];
          for (const [k, rec] of docs.entries()) {
            if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
              matched.push(toPayload(k, rec));
            }
          }
          return new Response(JSON.stringify({ documents: matched }), { status: 200 });
        }
        const rec = docs.get(rel);
        if (!rec) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, rec)), { status: 200 });
      }
      if (method === 'PATCH') {
        const rawBody = JSON.parse(init.body || '{}');
        const prev = docs.get(rel);
        const parsed = edgeAuth.parseFirestoreDoc({ fields: rawBody.fields || {} }) || {};
        const maskPaths = u.searchParams.getAll('updateMask.fieldPaths');
        let nextData;
        if (maskPaths.length && prev) {
          nextData = { ...prev.data };
          for (const fp of maskPaths) {
            if (Object.prototype.hasOwnProperty.call(parsed, fp)) nextData[fp] = parsed[fp];
          }
        } else {
          nextData = parsed;
        }
        setDoc(rel, nextData);
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return {
    docs,
    setDoc,
    getDoc,
    listDocsByPrefix,
    fetcher,
    fetchLog,
    resetFetchLog() {
      fetchLog.length = 0;
    }
  };
}

async function setupHarness({ activeDataEnv = 'pilot', crmEnabledLive = false } = {}) {
  const edgeAuth = await import(__pUrl('functions/_lib/edgeAuth.js'));
  const custMod = await import(__pUrl('functions/api/ops-customers.js'));
  const voucherMod = await import(__pUrl('functions/api/ops-vouchers.js'));
  const reconcileMod = await import(__pUrl('functions/api/ops-reconcile.js'));
  const tingeeMod = await import(__pUrl('functions/api/tingee-webhook.js'));
  const tingeeClient = await import(__pUrl('functions/_lib/tingeeClient.js'));
  const mbMod = await import(__pUrl('functions/api/mb-vietqr-webhook.js'));
  const commentsMod = await import(__pUrl('functions/api/ops-comments.js'));

  const { pem, pubJwk, kid } = SHARED_RSA;
  const platform = createMockPlatform({ edgeAuth, pubJwk });
  const mockKv = createMockKv();

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'http://localhost:8788,https://ctv.timestravel.vn',
    MB_PAYGATE_WEBHOOK_SECRET: 'mb-secret-test-t31',
    TINGEE_CLIENT_ID_UAT: 'tingee-uat-cid',
    TINGEE_SECRET_UAT: 'tingee-uat-secret-t31',
    TT_SEC_KV: mockKv
  };

  platform.setDoc('ops_system_config/default', {
    activeDataEnv,
    crmEnabledLive,
    mbAutoReceiptLiveEnabled: false,
    tingeeAutoReceiptLiveEnabled: false,
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      bankAccounts: [
        { accountNumber: '9991995119999', fundAccountGroup: 'COMPANY_BANK' }
      ]
    }
  });

  // Seed 76-col RBAC actors
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Linh',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'founder',
    isSuperAdmin: true,
    active: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    dataScope: 'all',
    canUsePersonalCrm: true,
    canReadCompanyCrm: true,
    canManageMasterCrm: true,
    permissions: { canLoginKlv: true, canUsePersonalCrm: true, canReadCompanyCrm: true, canManageMasterCrm: true, col_BO: true, col_BP: true, col_BW: true }
  });
  platform.setDoc('portal_admins/salesa@timestravel.vn', {
    email: 'salesa@timestravel.vn',
    name: 'Sales A',
    staffId: 'NV010',
    role: 'sales',
    staffRole: 'sales',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    dataScope: 'own',
    canUsePersonalCrm: true,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    permissions: { canLoginKlv: true, canUsePersonalCrm: true, canReadCompanyCrm: false, canManageMasterCrm: false, col_BO: true, col_BP: false, col_BW: false }
  });
  platform.setDoc('portal_admins/salesb@timestravel.vn', {
    email: 'salesb@timestravel.vn',
    name: 'Sales B',
    staffId: 'NV011',
    role: 'sales',
    staffRole: 'sales',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    dataScope: 'own',
    canUsePersonalCrm: true,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    permissions: { canLoginKlv: true, canUsePersonalCrm: true, canReadCompanyCrm: false, canManageMasterCrm: false, col_BO: true, col_BP: false, col_BW: false }
  });
  platform.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    name: 'Lan Anh KTTH',
    staffId: 'NV005',
    role: 'accountant',
    staffRole: 'accountant_general',
    active: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    dataScope: 'all',
    canUsePersonalCrm: false,
    canReadCompanyCrm: true,
    canManageMasterCrm: false,
    permissions: {
      canLoginKlv: true,
      canCreateReceiptVoucher: true,
      canCreatePaymentVoucher: true,
      canReconcileBank: true,
      canReadCompanyCrm: true,
      canManageMasterCrm: false,
      canUsePersonalCrm: false,
      col_BO: false,
      col_BP: true,
      col_BW: false
    }
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true }),
    salesA: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_sales_a', email: 'salesa@timestravel.vn', role: 'sales' }),
    salesB: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_sales_b', email: 'salesb@timestravel.vn', role: 'sales' }),
    lanAnhBp: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_lananh', email: 'ketoan@timestravel.vn', role: 'accountant' })
  };

  const callJsonApi = (mod, url, token, body, nowMs = Date.UTC(2027, 2, 15, 5, 0, 0)) => mod.onRequestPost({
    request: new Request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:8788',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: platform.fetcher,
    nowMs
  });

  return {
    edgeAuth,
    custMod,
    voucherMod,
    reconcileMod,
    tingeeMod,
    tingeeClient,
    mbMod,
    commentsMod,
    platform,
    mockKv,
    env,
    tokens,
    callCust: (token, body, nowMs) => callJsonApi(custMod, 'http://localhost:8788/api/ops-customers', token, body, nowMs),
    callVouchers: (token, body, nowMs) => callJsonApi(voucherMod, 'http://localhost:8788/api/ops-vouchers', token, body, nowMs),
    callReconcile: (token, body, nowMs) => callJsonApi(reconcileMod, 'http://localhost:8788/api/ops-reconcile', token, body, nowMs),
    callComments: (token, body, nowMs) => callJsonApi(commentsMod, 'http://localhost:8788/api/ops-comments', token, body, nowMs)
  };
}

test('TC01: M08 7 Nguon khach chot & 0 outside_web in CRM', async () => {
  const { platform, tokens, callCust } = await setupHarness();
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  // Create customers covering all 6 non-all sources + legacy outside_web
  const cases = [
    { name: 'Khach Cong Ty', phone: '0901000001', src: 'Nguồn công ty', expectedKey: 'company' },
    { name: 'Khach Ca Nhan', phone: '0901000002', src: 'outside_web', expectedKey: 'personal' },
    { name: 'Khach Online Web', phone: '0901000003', src: 'Nguồn online (từ Web)', expectedKey: 'online_web' },
    { name: 'Khach TikTok', phone: '0901000004', src: 'Nguồn TikTok', expectedKey: 'tiktok' },
    { name: 'Khach FanPage', phone: '0901000005', src: 'Nguồn FanPage', expectedKey: 'fanpage' },
    { name: 'Khach Zalo OA', phone: '0901000006', src: 'Zalo OA', expectedKey: 'zalo_oa' }
  ];

  for (const c of cases) {
    const res = await callCust(tokens.salesA, {
      action: 'create_crm_customer',
      customerType: 'RETAIL',
      aliasName: c.name,
      phone: c.phone,
      sourceChannel: c.src
    }, tNow);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.customer.sourceChannel, c.expectedKey);
    assert.equal(JSON.stringify(json).includes('outside_web'), false, 'CRM MUST NEVER emit outside_web');
  }

  const allList = await (await callCust(tokens.salesA, { action: 'crm_list', limit: 'all' }, tNow)).json();
  assert.equal(allList.sourceOptions.length, 7);
  // Superseded by The 35 M35.15/M35.17: 'Nguồn Fanpage', 'Nguồn Zalo OA'
  assert.deepEqual(
    allList.sourceOptions.map((s) => s.label),
    ['Tất cả', 'Nguồn công ty', 'Nguồn cá nhân', 'Nguồn online (từ Web)', 'Nguồn TikTok', 'Nguồn Fanpage', 'Nguồn Zalo OA']
  );
  assert.equal(JSON.stringify(allList).includes('outside_web'), false);

  for (const c of cases) {
    const filtered = await (await callCust(tokens.salesA, { action: 'crm_list', sourceFilter: c.expectedKey, limit: 'all' }, tNow)).json();
    assert.equal(filtered.customers.length, 1, `sourceFilter=${c.expectedKey} should match exactly 1 customer`);
    assert.equal(filtered.customers[0].aliasName, c.name);
  }
  assert.ok(platform.listDocsByPrefix('ops_customer_sales_links/').every((d) => d.data.sourceChannel !== 'outside_web'));
});

test('TC02: M08 6 muc Kich hoat J02 loai cung RETAIL + 0 locked in not_activated + 3 muc Loi nhuan (tach Cho NET)', async () => {
  const { platform, tokens, callCust } = await setupHarness();
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  const seedCust = (id, code, type, actStatus, ctvUid, profitVnd, ordersCount, completeNetOrdersCount, pendingNetCount) => {
    platform.setDoc(`ops_customers/${id}`, {
      customerId: id,
      masterId: id,
      profileCode: code,
      customerCode: code,
      dataEnv: 'pilot',
      customerType: type,
      officialName: `Ten ${code}`,
      phone: `091100${code.slice(-4)}`,
      ctvUid: ctvUid || '',
      verified: actStatus === 'ACTIVATED' || actStatus === 'LOCKED',
      activationStatus: actStatus,
      sourceChannel: 'personal',
      active: true,
      createdAt: '2027-03-01T00:00:00Z',
      updatedAt: '2027-03-01T00:00:00Z'
    });
    platform.setDoc(`ops_customer_sales_links/pilot__${id}__salesa_timestravel_vn`, {
      linkId: `pilot__${id}__salesa_timestravel_vn`,
      dataEnv: 'pilot',
      customerId: id,
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Sales A',
      aliasName: `Ten ${code}`,
      sourceChannel: 'personal',
      ordersCount,
      validOrdersCount: ordersCount,
      totalRevenueVnd: 10000000,
      completeNetProfitVnd: profitVnd,
      totalProfitVnd: profitVnd,
      completeNetOrdersCount,
      pendingNetCount,
      pendingNetOrdersCount: pendingNetCount,
      remainingDebtVnd: 0,
      active: true
    });
  };

  // Seed RETAIL with legacy polluted activationStatus='UNREGISTERED' -> MUST be normalized to '' and excluded from all activation filters!
  seedCust('CUS_RETAIL_1', 'K0010', 'RETAIL', 'UNREGISTERED', '', 2000000, 1, 1, 0);
  seedCust('CUS_CTV_ACT', 'C0011', 'CTV', 'ACTIVATED', 'uid_c11', 5000000, 2, 2, 0);
  seedCust('CUS_CTV_UNREG', 'C0012', 'CTV', 'UNREGISTERED', '', 0, 1, 0, 1); // All pending NET!
  seedCust('CUS_CTV_PEND', 'C0013', 'AGENCY', 'PENDING_ACTIVATION', '', 1000000, 1, 1, 0);
  seedCust('CUS_CTV_LOCK', 'C0014', 'CTV', 'LOCKED', 'uid_c14', 8000000, 1, 1, 0);

  const listAll = await (await callCust(tokens.salesA, { action: 'crm_list', activationFilter: 'all', limit: 'all' }, tNow)).json();
  assert.equal(listAll.customers.length, 5);
  assert.equal(listAll.activationOptions.length, 6);
  const retailRow = listAll.customers.find((c) => c.customerId === 'CUS_RETAIL_1');
  assert.equal(retailRow.activationStatus, '', 'RETAIL MUST NOT have UNREGISTERED label');
  assert.equal(retailRow.activationStatusLabel, '');

  // Verify every J02 activation filter excludes RETAIL & not_activated excludes LOCKED
  const checkAct = async (filter, expectedIds) => {
    const res = await (await callCust(tokens.salesA, { action: 'crm_list', activationFilter: filter, limit: 'all' }, tNow)).json();
    assert.deepEqual(res.customers.map((c) => c.customerId).sort(), expectedIds.sort(), `activationFilter=${filter}`);
    assert.equal(res.customers.some((c) => c.customerType === 'RETAIL'), false, `RETAIL must NEVER leak into ${filter}`);
  };
  await checkAct('activated', ['CUS_CTV_ACT']);
  await checkAct('not_activated', ['CUS_CTV_UNREG', 'CUS_CTV_PEND']); // MUST NOT contain CUS_CTV_LOCK or CUS_RETAIL_1!
  await checkAct('unregistered', ['CUS_CTV_UNREG']);
  await checkAct('pending_activation', ['CUS_CTV_PEND']);
  await checkAct('locked', ['CUS_CTV_LOCK']);

  // Verify profitFilter 3 levels: profit_desc & profit_asc keep allPendingNet (CUS_CTV_UNREG) isolated at the bottom
  const descRes = await (await callCust(tokens.salesA, { action: 'crm_list', profitFilter: 'profit_desc', limit: 'all' }, tNow)).json();
  assert.deepEqual(
    descRes.customers.map((c) => c.customerId),
    ['CUS_CTV_LOCK', 'CUS_CTV_ACT', 'CUS_RETAIL_1', 'CUS_CTV_PEND', 'CUS_CTV_UNREG']
  );
  const ascRes = await (await callCust(tokens.salesA, { action: 'crm_list', profitFilter: 'profit_asc', limit: 'all' }, tNow)).json();
  assert.deepEqual(
    ascRes.customers.map((c) => c.customerId),
    ['CUS_CTV_PEND', 'CUS_RETAIL_1', 'CUS_CTV_ACT', 'CUS_CTV_LOCK', 'CUS_CTV_UNREG']
  );
  const pendingRow = ascRes.customers.find((c) => c.customerId === 'CUS_CTV_UNREG');
  assert.equal(pendingRow.allPendingNet, true);
  assert.ok(pendingRow.displayProfitLabel.includes('Chờ NET'));

  // Check RETAIL crm_detail hides ctvBlock (null)
  const retailDet = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: 'CUS_RETAIL_1' }, tNow)).json();
  assert.equal(retailDet.profile.ctvBlock, null, 'RETAIL MUST have ctvBlock === null');
});

test('TC03: M09 Single Source of Truth + Self-Healing K0001 (29.002.000d -> 15.802.000d) + Vietnamese statuses + Pending Refund', async () => {
  const { platform, tokens, callCust } = await setupHarness();
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  platform.setDoc('ops_customers/CUS_K0001', {
    customerId: 'CUS_K0001',
    masterId: 'CUS_K0001',
    profileCode: 'K0001',
    customerCode: 'K0001',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Khach Hang K0001',
    phone: '0909123456',
    sourceChannel: 'outside_web',
    active: true,
    createdAt: '2027-03-01T00:00:00Z',
    updatedAt: '2027-03-01T00:00:00Z'
  });
  // Intentionally corrupted cached link (simulating legacy 29.002.000d drift + outside_web)
  platform.setDoc('ops_customer_sales_links/pilot__CUS_K0001__salesa_timestravel_vn', {
    linkId: 'pilot__CUS_K0001__salesa_timestravel_vn',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    aliasName: 'Khach Hang K0001',
    sourceChannel: 'outside_web',
    ordersCount: 4,
    totalRevenueVnd: 34002000,
    totalProfitVnd: 4000000,
    remainingDebtVnd: 29002000,
    active: true
  });

  // Order 1: Confirmed, 20M receivable, 5M received -> 15M debt, 4M profit
  platform.setDoc('ops_orders/TIMESBK1001', {
    orderCode: 'TIMESBK1001',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'confirmed',
    bookingDate: '2027-03-02',
    bookedDate: '2027-03-02',
    totalReceivable: 20000000,
    actualReceived: 5000000,
    totalNet: 16000000,
    orderProfit: 4000000,
    hasCompleteNet: true,
    netMissingCount: 0,
    crmCashEvents: [{ id: 'PT1001', type: 'RECEIPT', date: '2027-03-03', amountVnd: 5000000 }],
    createdAt: '2027-03-02T03:00:00Z'
  });
  // Order 2: Waiting supplier, 802k receivable, 0 received, MISSING NET -> 802k debt, Chờ NET (NEVER 0đ profit!)
  platform.setDoc('ops_orders/TIMESBK1002', {
    orderCode: 'TIMESBK1002',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'waiting_supplier',
    bookingDate: '2027-03-05',
    bookedDate: '2027-03-05',
    totalReceivable: 802000,
    actualReceived: 0,
    totalNet: null,
    orderProfit: null,
    hasCompleteNet: false,
    netMissingCount: 1,
    createdAt: '2027-03-05T03:00:00Z'
  });
  // Order 3: Draft unsent, 13.2M -> MUST BE EXCLUDED! (This was the 13.2M drift causing 29.002M vs 15.802M!)
  platform.setDoc('ops_orders/TIMESBK1003', {
    orderCode: 'TIMESBK1003',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'draft_unsent',
    bookingDate: '2027-03-06',
    bookedDate: '2027-03-06',
    totalReceivable: 13200000,
    actualReceived: 0,
    totalNet: 10000000,
    orderProfit: 3200000,
    hasCompleteNet: true,
    createdAt: '2027-03-06T03:00:00Z'
  });
  // Order 4: Cancelled no penalty, 0 received -> MUST BE EXCLUDED!
  platform.setDoc('ops_orders/TIMESBK1004', {
    orderCode: 'TIMESBK1004',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'cancelled',
    bookingDate: '2027-03-07',
    bookedDate: '2027-03-07',
    totalReceivable: 5000000,
    actualReceived: 0,
    cancelFeeCustomerVnd: 0,
    createdAt: '2027-03-07T03:00:00Z'
  });
  // Order 5: Cancelled, received 2M not yet refunded -> Chờ hoàn 2M, 0đ remainingDebt!
  platform.setDoc('ops_orders/TIMESBK1005', {
    orderCode: 'TIMESBK1005',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'cancelled',
    bookingDate: '2027-03-08',
    bookedDate: '2027-03-08',
    totalReceivable: 2000000,
    originalReceivableVnd: 2000000,
    cancelAdjustedDate: '2027-03-09',
    actualReceived: 2000000,
    customerRefundPaid: 0,
    cancelFeeCustomerVnd: 0,
    crmCashEvents: [{ id: 'PT1005', type: 'RECEIPT', date: '2027-03-08', amountVnd: 2000000 }],
    createdAt: '2027-03-08T03:00:00Z'
  });

  // Calling crm_detail triggers Self-Healing on ops_customer_sales_links
  const det = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: 'CUS_K0001' }, tNow)).json();
  assert.equal(det.ok, true);
  assert.equal(det.selfHealedLinksCount, 1, 'crm_detail MUST self-heal drifted link');
  assert.equal(det.debtSummary.remainingDebtVnd, 15802000);
  assert.equal(det.debtSummary.pendingRefundVnd, 2000000);
  assert.equal(det.debtSummary.completeNetProfitVnd, 4000000);
  assert.equal(det.debtSummary.pendingNetCount, 1);
  assert.equal(det.debtSummary.excludedDraftCount, 1);
  assert.equal(det.debtSummary.excludedCancelledNoPenaltyCount, 1);
  assert.ok(det.debtSummary.displayProfitLabel.includes('4.000.000đ'));
  assert.ok(det.debtSummary.displayProfitLabel.includes('1 đơn Chờ NET'));

  const ordDraft = det.orders.find((o) => o.orderCode === 'TIMESBK1003');
  assert.equal(ordDraft.statusVi, 'Nháp chưa gửi');
  assert.equal(ordDraft.counted, false);
  const ordPendingNet = det.orders.find((o) => o.orderCode === 'TIMESBK1002');
  assert.equal(ordPendingNet.statusVi, 'Chờ NCC xác nhận');
  assert.equal(ordPendingNet.orderProfitVnd, null);
  const ordRefund = det.orders.find((o) => o.orderCode === 'TIMESBK1005');
  assert.equal(ordRefund.statusVi, 'Đã hủy');
  assert.equal(ordRefund.pendingRefundVnd, 2000000);
  assert.equal(ordRefund.debtStatusLabel, 'Chờ hoàn');

  // Verify healed ops_customer_sales_links matches crm_list & crm_detail with 0đ drift
  const listAfter = await (await callCust(tokens.salesA, { action: 'crm_list', limit: 'all' }, tNow)).json();
  const kRow = listAfter.customers.find((c) => c.customerId === 'CUS_K0001');
  assert.equal(kRow.remainingDebtVnd, det.debtSummary.remainingDebtVnd, 'List MUST match Detail with 0đ drift');
  assert.equal(kRow.pendingRefundVnd, det.debtSummary.pendingRefundVnd);
  assert.equal(kRow.completeNetProfitVnd, det.debtSummary.completeNetProfitVnd);
  assert.equal(kRow.pendingNetCount, det.debtSummary.pendingNetCount);
  assert.equal(kRow.sourceChannel, 'personal', 'Self-heal MUST replace legacy outside_web');
});

test('TC04: 4 Cash-Mutation Points (vouchers, reconcile, tingee, mb-vietqr) append crmCashEvents & sync 0đ drift List/Detail/Excel', async () => {
  const { platform, tokens, env, tingeeMod, tingeeClient, mbMod, callCust, callVouchers, callReconcile } = await setupHarness();
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  platform.setDoc('ops_customers/CUS_CASH_4', {
    customerId: 'CUS_CASH_4',
    masterId: 'CUS_CASH_4',
    profileCode: 'C0100',
    customerCode: 'C0100',
    dataEnv: 'pilot',
    customerType: 'CTV',
    officialName: 'CTV 4 Kenh Thu',
    phone: '0988000100',
    ctvUid: 'uid_ctv_100',
    verified: true,
    activationStatus: 'ACTIVATED',
    sourceChannel: 'online_web',
    active: true,
    createdAt: '2027-03-01T00:00:00Z'
  });
  platform.setDoc('ops_customer_sales_links/pilot__CUS_CASH_4__salesa_timestravel_vn', {
    linkId: 'pilot__CUS_CASH_4__salesa_timestravel_vn',
    dataEnv: 'pilot',
    customerId: 'CUS_CASH_4',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    aliasName: 'CTV 4 Kenh Thu',
    sourceChannel: 'online_web',
    ordersCount: 1,
    validOrdersCount: 1,
    totalRevenueVnd: 10000000,
    actualReceivedVnd: 0,
    customerRefundPaidVnd: 0,
    remainingDebtVnd: 10000000,
    pendingRefundVnd: 0,
    completeNetProfitVnd: 2000000,
    totalProfitVnd: 2000000,
    completeNetOrdersCount: 1,
    pendingNetCount: 0,
    active: true
  });
  platform.setDoc('ops_orders/TIMESBK4001', {
    orderCode: 'TIMESBK4001',
    dataEnv: 'pilot',
    customerId: 'CUS_CASH_4',
    customerType: 'CTV',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    salesStaffId: 'NV010',
    guestRepName: 'Khach 4 Kenh',
    status: 'confirmed',
    bookingDate: '2027-03-05',
    bookedDate: '2027-03-05',
    totalReceivable: 10000000,
    originalReceivableVnd: 10000000,
    actualReceived: 0,
    customerRefundPaid: 0,
    remainingReceivable: 10000000,
    totalNet: 8000000,
    orderProfit: 2000000,
    hasCompleteNet: true,
    netMissingCount: 0,
    crmCashEvents: [],
    createdAt: '2027-03-05T03:00:00Z'
  });

  // 1) ops-vouchers.js: PT 2.000.000d
  const vRes = await callVouchers(tokens.lanAnhBp, {
    action: 'create',
    dataEnv: 'pilot',
    voucherType: 'PT',
    orderCode: 'TIMESBK4001',
    amount: 2000000,
    voucherDate: '2027-03-06',
    accountGroup: 'COMPANY_ACCOUNT',
    partyName: 'Khach 4 Kenh',
    reason: 'Thu dot 1'
  }, tNow);
  assert.ok(vRes.status === 200 || vRes.status === 201, `Expected 200/201 from ops-vouchers create, got ${vRes.status}`);

  // 2) ops-reconcile.js: allocate 2.500.000d (bank statement IN)
  platform.setDoc('ops_bank_transactions/TX_REC_4001', {
    txId: 'TX_REC_4001',
    dataEnv: 'pilot',
    direction: 'IN',
    amount: 2500000,
    allocatedAmount: 0,
    remainingAmount: 2500000,
    status: 'unallocated',
    accountGroup: 'COMPANY_ACCOUNT',
    bankAccount: '9991995119999',
    txDate: '2027-03-07',
    txRef: 'FTREC4001'
  });
  const recRes = await callReconcile(tokens.lanAnhBp, {
    action: 'allocate',
    dataEnv: 'pilot',
    txId: 'TX_REC_4001',
    allocations: [{ orderCode: 'TIMESBK4001', amount: 2500000, note: 'Doi soat dot 2' }]
  }, tNow);
  assert.equal(recRes.status, 200);

  // 3) tingee-webhook.js: auto-PT 1.500.000d
  platform.setDoc('ops_qr_webhook_events/TINGEE_INTENT__INT4001', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'INT4001',
    billId: 'QRD4001BILL',
    orderCode: 'TIMESBK4001',
    dataEnv: 'pilot',
    amount: 1500000,
    status: 'PENDING_PAYMENT',
    qrAccount: '9991995119999',
    expiresAt: new Date(tNow + 3600_000).toISOString()
  });
  const tingeePayload = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: '9991995119999',
    transactionCode: 'FTINGEE4001',
    billId: 'QRD4001BILL',
    paymentIntentId: 'INT4001',
    amount: 1500000,
    content: 'TIMESBK4001 thanh toan dot 3',
    transactionDate: '2027-03-08',
    dataEnv: 'pilot'
  });
  const tingeeTs = String(tNow);
  const tingeeSig = await tingeeClient.computeTingeeHmacSha512Hex(`${tingeeTs}:${tingeePayload}`, env.TINGEE_SECRET_UAT);
  const tingeeRes = await tingeeMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': env.TINGEE_CLIENT_ID_UAT,
        'x-request-timestamp': tingeeTs,
        'x-signature': tingeeSig
      },
      body: tingeePayload
    }),
    env,
    fetcher: platform.fetcher,
    nowMs: tNow
  });
  assert.equal(tingeeRes.status, 200);

  // 4) mb-vietqr-webhook.js: auto-PT 1.000.000d
  const mbPayload = JSON.stringify({
    eventType: 'CREDIT',
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '9991995119999',
    bankRef: 'FTMB4001',
    qrRef: 'MBQR4001',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK',
    amount: 1000000,
    txDate: '2027-03-09',
    memo: 'TIMESBK4001 dot 4'
  });
  const mbTs = String(Math.floor(tNow / 1000));
  const mbSig = await mbMod.computeMbWebhookHmacHex(mbPayload, mbTs, env.MB_PAYGATE_WEBHOOK_SECRET);
  const mbRes = await mbMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/mb-vietqr-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MB-Timestamp': mbTs,
        'X-MB-Signature': mbSig
      },
      body: mbPayload
    }),
    env,
    fetcher: platform.fetcher,
    nowMs: tNow
  });
  assert.equal(mbRes.status, 200);

  // Verify order crmCashEvents has all 4 RECEIPT events totaling 7.000.000d -> remaining 3.000.000d
  const ordAfter = platform.getDoc('ops_orders/TIMESBK4001');
  assert.equal(ordAfter.actualReceived, 7000000);
  assert.equal(ordAfter.crmCashEvents.length, 4, 'All 4 cash endpoints MUST append crmCashEvents');
  assert.equal(ordAfter.crmCashEvents.reduce((s, e) => s + e.amountVnd, 0), 7000000);

  // Verify 0đ drift across List, Detail, and M12 Excel Report!
  const listRes = await (await callCust(tokens.salesA, { action: 'crm_list', limit: 'all' }, tNow)).json();
  const detRes = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: 'CUS_CASH_4' }, tNow)).json();
  const repRes = await (await callCust(tokens.founder, { action: 'crm_founder_monthly_report', year: 2027, month: 3 }, tNow)).json();

  const listDebt = listRes.customers.find((c) => c.customerId === 'CUS_CASH_4').remainingDebtVnd;
  const detDebt = detRes.debtSummary.remainingDebtVnd;
  const excelRow = repRes.tabs.debts.rows.find((r) => r.customerId === 'CUS_CASH_4');
  assert.equal(listDebt, 3000000);
  assert.equal(detDebt, 3000000);
  assert.equal(excelRow.endingBalanceVnd, 3000000);
  assert.equal(excelRow.receivedReconciledVnd, 7000000);
  assert.equal(repRes.usedVoucherFallback, false, 'M12 MUST NOT drain VOUCHERS_CASH when crmCashEvents are complete');
});

test('TC05: M12 5-Col Report <= 26/32 subrequests, 0-PII, official bookingDate, fallback reconciliationWarning & 403 Lan Anh BP', async () => {
  const { platform, tokens, callCust } = await setupHarness();
  const tNow = Date.UTC(2027, 2, 20, 5, 0, 0);

  // Lan Anh (BP read-only) MUST get 403 on M12 report, near-match suggestions, and backfill_crm_live!
  for (const act of ['crm_founder_monthly_report', 'get_near_match_suggestions', 'backfill_crm_live']) {
    const blocked = await callCust(tokens.lanAnhBp, { action: act, year: 2027, month: 3 }, tNow);
    assert.equal(blocked.status, 403, `Lan Anh BP MUST get 403 on ${act}`);
  }

  // Seed 2 customers with opening balance (Feb order), incurred (Mar bookingDate with Apr checkIn!), receipt, and refund
  platform.setDoc('ops_customers/CUS_M12_A', {
    customerId: 'CUS_M12_A',
    profileCode: 'C0201',
    dataEnv: 'pilot',
    customerType: 'CTV',
    officialName: 'Bi Mat Ten A',
    phone: '0912000201',
    email: 'bimat.a@example.com',
    birthDate: '1990-05-05',
    sourceChannel: 'tiktok',
    active: true
  });
  platform.setDoc('ops_customers/CUS_M12_B', {
    customerId: 'CUS_M12_B',
    profileCode: 'K0202',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Bi Mat Ten B',
    phone: '0912000202',
    sourceChannel: 'fanpage',
    active: true
  });

  // Feb order -> Opening balance = 5M - 2M = 3M; paid 1M in Mar -> Mar ending on this order = 2M
  platform.setDoc('ops_orders/TIMESBK_FEB', {
    orderCode: 'TIMESBK_FEB',
    dataEnv: 'pilot',
    customerId: 'CUS_M12_A',
    salesEmail: 'salesa@timestravel.vn',
    status: 'confirmed',
    bookedDate: '2027-02-20',
    checkIn: '2027-03-10',
    totalReceivable: 5000000,
    originalReceivableVnd: 5000000,
    actualReceived: 3000000,
    totalNet: 4000000,
    orderProfit: 1000000,
    hasCompleteNet: true,
    crmCashEvents: [
      { id: 'PT_FEB1', type: 'RECEIPT', date: '2027-02-22', amountVnd: 2000000 },
      { id: 'PT_MAR1', type: 'RECEIPT', date: '2027-03-02', amountVnd: 1000000 }
    ]
  });
  // Mar bookingDate (even though checkIn is in April!) -> MUST count in Mar incurredVnd = 10M!
  platform.setDoc('ops_orders/TIMESBK_MAR_A', {
    orderCode: 'TIMESBK_MAR_A',
    dataEnv: 'pilot',
    customerId: 'CUS_M12_A',
    salesEmail: 'salesa@timestravel.vn',
    status: 'confirmed',
    bookedDate: '2027-03-10',
    checkIn: '2027-04-15',
    totalReceivable: 10000000,
    originalReceivableVnd: 10000000,
    actualReceived: 4000000,
    totalNet: 7000000,
    orderProfit: 3000000,
    hasCompleteNet: true,
    crmCashEvents: [{ id: 'PT_MAR2', type: 'RECEIPT', date: '2027-03-12', amountVnd: 4000000 }]
  });
  // Customer B: higher profit (5M) so Tab 1 MUST rank B above A!
  platform.setDoc('ops_orders/TIMESBK_MAR_B', {
    orderCode: 'TIMESBK_MAR_B',
    dataEnv: 'pilot',
    customerId: 'CUS_M12_B',
    salesEmail: 'salesa@timestravel.vn',
    status: 'confirmed',
    bookedDate: '2027-03-11',
    checkIn: '2027-03-20',
    totalReceivable: 12000000,
    originalReceivableVnd: 12000000,
    actualReceived: 12000000,
    totalNet: 7000000,
    orderProfit: 5000000,
    hasCompleteNet: true,
    crmCashEvents: [{ id: 'PT_MAR_B', type: 'RECEIPT', date: '2027-03-11', amountVnd: 12000000 }]
  });

  platform.resetFetchLog();
  const repRes = await callCust(tokens.founder, { action: 'crm_founder_monthly_report', year: 2027, month: 3 }, tNow);
  assert.equal(repRes.status, 200);
  const subrequestsNormal = platform.fetchLog.length;
  assert.ok(subrequestsNormal <= 26, `Default M12 subrequests (${subrequestsNormal}) MUST be <= 26`);
  assert.equal(platform.fetchLog.some((f) => f.url.includes('ops_vouchers_cash')), false, 'MUST NOT touch ops_vouchers_cash when crmCashEvents exist');

  const repText = await repRes.text();
  const rep = JSON.parse(repText);
  assert.equal(rep.piiStripped, true);
  assert.equal(rep.hasUnreconciledData, false);
  assert.equal(rep.reconciliationWarning, '');
  // Tab 1 sorted descending by profitVnd (B=5M before A=3M)
  assert.deepEqual(rep.tabs.performance.rows.map((r) => r.customerId), ['CUS_M12_B', 'CUS_M12_A']);
  // Tab 2 5-column equation for A: Opening 3M + Incurred 10M - Received 5M + Adj 0 = Ending 8M
  const debtA = rep.tabs.debts.rows.find((r) => r.customerId === 'CUS_M12_A');
  assert.equal(debtA.openingBalanceVnd, 3000000);
  assert.equal(debtA.incurredVnd, 10000000);
  assert.equal(debtA.receivedReconciledVnd, 5000000);
  assert.equal(debtA.adjustmentRefundVnd, 0);
  assert.equal(debtA.endingBalanceVnd, 8000000);
  assert.equal(
    debtA.openingBalanceVnd + debtA.incurredVnd - debtA.receivedReconciledVnd + debtA.refundPaidVnd - debtA.cancelReductionVnd,
    debtA.endingBalanceVnd
  );

  // 0-PII verification
  for (const pii of ['0912000201', '0912000202', 'bimat.a@example.com', '1990-05-05', 'Bi Mat Ten A', 'Bi Mat Ten B']) {
    assert.equal(repText.includes(pii), false, `M12 report MUST NOT leak PII: ${pii}`);
  }

  // Now seed a legacy order with actualReceived > 0 and NO crmCashEvents and NO voucher -> triggers bounded fallback + warning!
  platform.setDoc('ops_orders/TIMESBK_LEGACY', {
    orderCode: 'TIMESBK_LEGACY',
    dataEnv: 'pilot',
    customerId: 'CUS_M12_B',
    salesEmail: 'salesa@timestravel.vn',
    status: 'confirmed',
    bookedDate: '2027-03-14',
    totalReceivable: 3000000,
    actualReceived: 1500000,
    totalNet: 2000000,
    orderProfit: 1000000,
    hasCompleteNet: true
  });
  platform.resetFetchLog();
  const repFallback = await (await callCust(tokens.founder, { action: 'crm_founder_monthly_report', year: 2027, month: 3 }, tNow)).json();
  assert.ok(platform.fetchLog.length <= 32, `Fallback M12 subrequests (${platform.fetchLog.length}) MUST be <= 32`);
  assert.equal(repFallback.usedVoucherFallback, true);
  assert.equal(repFallback.hasUnreconciledData, true);
  assert.equal(repFallback.reconciliationWarning, 'Kỳ số liệu chưa đối soát đầy đủ');
});

test('TC06: M10 Keep Master Code C/D/K + Near-Match Suggestions + M08.3 backfill_crm_live (dryRun + idempotent + Zero-Wipe)', async () => {
  const { platform, tokens, callCust } = await setupHarness();
  const tNow = Date.UTC(2027, 2, 20, 5, 0, 0);

  // Existing RETAIL customer K0001 with verified phone 0905551111
  platform.setDoc('ops_customers/CUS_ROOT_K1', {
    customerId: 'CUS_ROOT_K1',
    masterId: 'CUS_ROOT_K1',
    profileCode: 'K0001',
    customerCode: 'K0001',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Tran Minh Khoa',
    phone: '0905551111',
    phones: [{ digits: '0905551111', raw: '0905551111', verified: true }],
    verified: true,
    sourceChannel: 'outside_web',
    active: true,
    createdAt: '2027-03-01T00:00:00Z'
  });
  // Near-match duplicate name with DIFFERENT phone (MUST NOT auto-merge!)
  platform.setDoc('ops_customers/CUS_NEAR_2', {
    customerId: 'CUS_NEAR_2',
    masterId: 'CUS_NEAR_2',
    profileCode: 'K0002',
    customerCode: 'K0002',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Trần Minh Khoa',
    phone: '0905552222',
    active: true,
    createdAt: '2027-03-02T00:00:00Z'
  });

  // CTV portal account with SAME verified phone as K0001 -> backfill MUST link to CUS_ROOT_K1 keeping K0001!
  platform.setDoc('portal_ctv_accounts/uid_ctv_k1', {
    uid: 'uid_ctv_k1',
    dataEnv: 'pilot',
    fullName: 'Tran Minh Khoa CTV',
    phone: '0905551111',
    ctvCode: 'CTV9001',
    approvalStatus: 'APPROVED',
    assignedSalesEmail: 'salesa@timestravel.vn',
    active: true
  });

  // Historical order without customerId & without crmCashEvents + voucher PT9001
  platform.setDoc('ops_orders/TIMESBK9001', {
    orderCode: 'TIMESBK9001',
    dataEnv: 'pilot',
    guestPhone: '0905551111',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'confirmed',
    bookedDate: '2027-03-10',
    totalReceivable: 6000000,
    actualReceived: 2000000,
    totalNet: 5000000,
    orderProfit: 1000000,
    hasCompleteNet: true,
    createdAt: '2027-03-10T00:00:00Z'
  });
  platform.setDoc('ops_vouchers_cash/PT9001', {
    voucherNo: 'PT9001',
    voucherType: 'PT',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9001',
    amount: 2000000,
    voucherDate: '2027-03-11',
    status: 'active',
    appliedToOrderCash: true
  });

  // 1) Near-match suggestions (Founder BW ONLY; Sales gets 403)
  assert.equal((await callCust(tokens.salesA, { action: 'get_near_match_suggestions' }, tNow)).status, 403);
  const nearRes = await (await callCust(tokens.founder, { action: 'get_near_match_suggestions' }, tNow)).json();
  assert.equal(nearRes.ok, true);
  assert.equal(nearRes.autoMerged, false);
  assert.equal(nearRes.suggestions.length, 1);
  assert.equal(nearRes.suggestions[0].customers.length, 2);

  // 2) Manual upgrade via crm_update_profile keeps original profileCode K0002 untouched
  const upgRes = await (await callCust(tokens.founder, {
    action: 'crm_update_profile',
    customerId: 'CUS_NEAR_2',
    patch: { customerType: 'AGENCY', memberCode: 'DL8888' }
  }, tNow)).json();
  assert.equal(upgRes.customer.profileCode, 'K0002', 'Upgrading RETAIL -> AGENCY MUST keep original displayCode K0002');
  assert.equal(upgRes.customer.memberCode, 'DL8888');

  // 3) backfill_crm_live dryRun: true
  const dryRes = await (await callCust(tokens.founder, { action: 'backfill_crm_live', dryRun: true, chunkSize: 15, targetProfileCode: 'K0001' }, tNow)).json();
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.zeroWipeGuaranteed, true);
  assert.equal(dryRes.stats.ctvToLinkExistingMasterCount, 1);
  assert.equal(dryRes.stats.ordersMissingCustomerIdCount, 1);
  assert.equal(dryRes.stats.ordersNeedingCashEventsCount, 1);
  assert.equal(dryRes.targetAudit.profileCode, 'K0001');
  assert.equal(dryRes.nearMatchSuggestions.length, 1);

  // 4) backfill_crm_live dryRun: false (chunkSize <= 15) -> apply until converged
  let run1 = await (await callCust(tokens.founder, { action: 'backfill_crm_live', dryRun: false, chunkSize: 15 }, tNow)).json();
  assert.equal(run1.ok, true);
  assert.ok(run1.stats.appliedCount > 0);
  // Run second chunk (now order has customerId -> sync link)
  let run2 = await (await callCust(tokens.founder, { action: 'backfill_crm_live', dryRun: false, chunkSize: 15 }, tNow)).json();
  assert.equal(run2.ok, true);
  // Run third time -> MUST be idempotent No-Op!
  let run3 = await (await callCust(tokens.founder, { action: 'backfill_crm_live', dryRun: false, chunkSize: 15 }, tNow)).json();
  assert.equal(run3.idempotentNoOp, true, 'Backfill MUST be 100% idempotent after convergence');
  assert.equal(run3.stats.appliedCount, 0);

  // Verify K0001 preserved master code + attached CTV + zero-wipe + crmCashEvents backfilled + link synced!
  const k1After = platform.getDoc('ops_customers/CUS_ROOT_K1');
  assert.equal(k1After.profileCode, 'K0001', 'Backfill MUST preserve original master code K0001');
  assert.equal(k1After.ctvUid, 'uid_ctv_k1');
  assert.equal(k1After.ctvCode, 'CTV9001');
  assert.ok(platform.getDoc('ops_customers/CUS_NEAR_2'), 'Zero-Wipe: near-match customer MUST remain intact & unmerged');
  const ordAfter = platform.getDoc('ops_orders/TIMESBK9001');
  assert.equal(ordAfter.customerId, 'CUS_ROOT_K1');
  assert.equal(ordAfter.crmCashEvents.length, 1);
  assert.equal(ordAfter.crmCashEvents[0].id, 'PT9001');
  const linkAfter = platform.getDoc('ops_customer_sales_links/pilot__CUS_ROOT_K1__salesa_timestravel_vn');
  assert.equal(linkAfter.remainingDebtVnd, 4000000);
});

test('TC07: M11 CSKH complete/reschedule + Sales isolation + ops-comments.js KV debounce 60s', async () => {
  const { platform, mockKv, tokens, callCust, callComments } = await setupHarness();
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0); // 12:00 VN

  const created = await (await callCust(tokens.salesA, {
    action: 'create_crm_customer',
    customerType: 'RETAIL',
    aliasName: 'Khach CSKH A',
    phone: '0907778889',
    sourceChannel: 'Nguồn cá nhân'
  }, tNow)).json();
  const custId = created.customer.customerId;

  // Add CSKH care log with due reminderAt (1 hour ago) + optional linkedOrderCode
  const addRes = await (await callCust(tokens.salesA, {
    action: 'crm_add_care_log',
    customerId: custId,
    careType: 'Gọi điện',
    note: 'Nhac lich giu phong',
    linkedOrderCode: 'TIMESBK777',
    linkedServiceLabel: 'Vinpearl Nha Trang',
    hasReminder: true,
    reminderAt: new Date(tNow - 3600_000).toISOString()
  }, tNow)).json();
  assert.equal(addRes.ok, true);
  const logId = addRes.careLog.logId;
  assert.equal(addRes.careLog.careType, 'call');
  assert.equal(addRes.careLog.linkedOrderCode, 'TIMESBK777');
  assert.equal(addRes.careLog.autoSentToCustomer, false);

  // Sales B MUST get 403 trying to complete or reschedule Sales A's care log!
  assert.equal((await callCust(tokens.salesB, { action: 'complete_care_log', logId }, tNow)).status, 403);
  assert.equal((await callCust(tokens.salesB, { action: 'reschedule_care_log', logId, reminderAt: new Date(tNow + 7200_000).toISOString() }, tNow)).status, 403);

  // First list_notifications for Sales A -> KV miss -> materializes internal CSKH bell notification!
  platform.resetFetchLog();
  const notif1 = await (await callComments(tokens.salesA, { action: 'list_notifications' }, tNow)).json();
  assert.equal(notif1.ok, true);
  assert.equal(notif1.cskhBellSync.materializedCount, 1);
  const cskhNotif = notif1.notifications.find((n) => n.type === 'crm_cskh_reminder');
  assert.ok(cskhNotif, 'Sales A MUST receive internal CSKH bell notification');
  assert.equal(cskhNotif.internalOnly, true);
  assert.equal(cskhNotif.targetEmail, 'salesa@timestravel.vn');
  assert.ok(mockKv.stats().keys.includes('cskh_bell_sync:pilot:salesa@timestravel.vn'));

  // Second list_notifications within 60s -> KV debounce HIT -> 0 ops_customer_care_logs queries!
  platform.resetFetchLog();
  const notif2 = await (await callComments(tokens.salesA, { action: 'list_notifications' }, tNow + 15_000)).json();
  assert.equal(notif2.cskhBellSync.skipped, true);
  assert.equal(notif2.cskhBellSync.reason, 'KV_DEBOUNCE_60S');
  assert.equal(
    platform.fetchLog.some((f) => f.body.includes('ops_customer_care_logs')),
    false,
    'KV debounce MUST spend 0 Firestore subrequests on ops_customer_care_logs within 60s'
  );

  // Sales B calling list_notifications MUST NEVER see Sales A's CSKH notification!
  const notifB = await (await callComments(tokens.salesB, { action: 'list_notifications' }, tNow)).json();
  assert.equal(notifB.notifications.some((n) => n.type === 'crm_cskh_reminder'), false);

  // Reschedule care log -> updates IN-PLACE (0 duplicate), resets bellNotifiedAt, increments rescheduledCount
  const newDueIso = new Date(tNow + 120_000).toISOString();
  const reschedRes = await (await callCust(tokens.salesA, {
    action: 'reschedule_care_log',
    logId,
    reminderAt: newDueIso
  }, tNow + 20_000)).json();
  assert.equal(reschedRes.ok, true);
  assert.equal(reschedRes.careLog.logId, logId);
  assert.equal(reschedRes.careLog.bellNotifiedAt, '', 'reschedule_care_log MUST reset bellNotifiedAt');
  assert.equal(reschedRes.careLog.rescheduledCount, 1);
  assert.equal(platform.listDocsByPrefix('ops_customer_care_logs/').length, 1, 'Reschedule MUST NOT create duplicate care logs');

  // Expire KV and advance clock past rescheduled time -> bell fires cleanly again!
  mockKv.clear();
  const notif3 = await (await callComments(tokens.salesA, { action: 'list_notifications' }, tNow + 180_000)).json();
  assert.equal(notif3.cskhBellSync.materializedCount, 1);
  assert.equal(notif3.notifications.filter((n) => n.type === 'crm_cskh_reminder').length, 2);

  // Complete care log -> moves to history preserving reminderAt & setting completedAt
  const compRes = await (await callCust(tokens.salesA, { action: 'complete_care_log', logId }, tNow + 200_000)).json();
  assert.equal(compRes.ok, true);
  assert.equal(compRes.careLog.status, 'DONE');
  assert.equal(compRes.careLog.reminderAt, newDueIso);
  assert.ok(compRes.careLog.completedAt);

  const detAfter = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: custId }, tNow + 210_000)).json();
  assert.equal(detAfter.careLogs.upcomingReminders.length, 0);
  assert.equal(detAfter.careLogs.history.length, 1);
  assert.equal(detAfter.careLogs.history[0].logId, logId);
});

test('TC08: Hygiene — 0 Unicode Emoji, 0 External CDN, 0 raw rbacSource === phan_quyen_75col_a_bw in 6 owned files', () => {
  const ownedFiles = [
    'functions/api/ops-customers.js',
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reconcile.js',
    'functions/api/tingee-webhook.js',
    'functions/api/mb-vietqr-webhook.js',
    'functions/api/ops-comments.js',
    'tests/v61134_t31_b1_crm_backend.test.cjs'
  ];
  const emojiRe = /\p{Extended_Pictographic}/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;

  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `Zero Unicode Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero External CDN violation in ${rel}`);
    if (rel.startsWith('functions/')) {
      assert.equal(
        src.includes("=== 'phan_quyen_75col_a_bw'") || src.includes('=== "phan_quyen_75col_a_bw"'),
        false,
        `Raw rbacSource check must use isCheckboxRbacSource() in ${rel}`
      );
    }
  }
});
