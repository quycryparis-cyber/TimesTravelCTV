'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6831-golive') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6831-golive');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false, iat = Math.floor(Date.now() / 1000) - 5 }) {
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

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const calls = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const hasDoc = (pathStr) => docs.has(pathStr);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-23T09:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6831-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const names = Array.isArray(payload.documents) ? payload.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.split('/documents/')[1] || '';
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          docs.set(rel, parsed);
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1] || '';
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2026-12-23T09:00:01Z' })) }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const after = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const prefix = `${parts[0]}/`;
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET' && parts.length >= 2) {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH' && parts.length >= 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ name: `projects/timestravelctv/databases/(default)/documents/${after}`, fields: body.fields || {} });
        const prev = docs.get(after) || {};
        docs.set(after, { ...prev, ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED_URL', url }), { status: 500 });
  }

  return { docs, calls, setDoc, getDoc, hasDoc, fetcher };
}

function seedMixedDataset(plat) {
  // Real staff admins (protected)
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Linh',
    role: 'super_admin',
    staffRole: 'founder',
    active: true
  });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    name: 'Ke toan Thanh toan',
    role: 'accountant',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    role: 'sales',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true }
  });

  // Protected system / program / template configs (3 records -> templatesProtectedCount = 3)
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'preview_only',
    financeLiveConfig: { voucherPrefixPt: 'PT', voucherPrefixPc: 'PC' }
  });
  plat.setDoc('ops_voucher_campaigns/camp_tet_2027', {
    campaignId: 'camp_tet_2027',
    title: 'Voucher Tet 2027',
    enabled: false,
    dataEnv: 'pilot'
  });
  plat.setDoc('ops_deal_programs/deal_hot_summer', {
    programId: 'deal_hot_summer',
    title: 'Deal Hot He',
    enabled: false,
    isTest: true
  });

  // Protected Commit / Voucher funds (3 records -> commitVoucherProtectedCount = 3)
  plat.setDoc('ops_supplier_commits/pilot_KS0001', {
    commitId: 'pilot_KS0001',
    supplierCode: 'KS0001',
    totalCommitQuota: 120,
    dataEnv: 'pilot'
  });
  plat.setDoc('ops_fund_ledgers/FND_REAL_01', {
    ledgerEntryId: 'FND_REAL_01',
    fundKey: 'ag_2027',
    amount: 10000000,
    dataEnv: 'pilot'
  });
  plat.setDoc('portal_public/voucher_catalog', {
    title: 'Kho Voucher Cong Khai',
    items: [{ code: 'VC100' }],
    isTest: true
  });

  // Protected Real Live operational records (3 records + 3 real portal_admins = 6 realDataProtectedCount)
  plat.setDoc('ops_orders/TIMESBK0127', {
    orderCode: 'TIMESBK0127',
    dataEnv: 'live',
    guestRepName: 'Khach That Live',
    totalReceivable: 15000000
  });
  plat.setDoc('ops_vouchers_cash/PT0001', {
    voucherNo: 'PT0001',
    dataEnv: 'live',
    amount: 15000000
  });
  plat.setDoc('portal_orders/REQ-LIVE-001', {
    requestCode: 'REQ-LIVE-001',
    dataEnv: 'live',
    hotelName: 'InterContinental Da Nang'
  });

  // Deletable TEST records (9 records across operational collections)
  plat.setDoc('ops_orders/TIMESBK9126', {
    orderCode: 'TIMESBK9126',
    guestRepName: 'Pilot Conflict Order'
  });
  plat.setDoc('ops_orders/TIMESBK9226', {
    orderCode: 'TIMESBK9226',
    dataEnv: 'pilot',
    guestRepName: 'Khach Pilot'
  });
  plat.setDoc('ops_vouchers_cash/PT9001', {
    voucherNo: 'PT9001',
    dataEnv: 'pilot',
    amount: 5000000
  });
  plat.setDoc('ops_bank_transactions/GD9001', {
    txId: 'GD9001',
    dataEnv: 'pilot',
    amount: 5000000
  });
  plat.setDoc('ops_staff_profiles/NV901', {
    staffId: 'NV901',
    fullName: 'Nguyen Minh Thu (Pilot)',
    isPilotDummy: true
  });
  plat.setDoc('portal_admins/test.ctv.admin@timestravel.vn', {
    email: 'test.ctv.admin@timestravel.vn',
    isTestCtvAdmin: true,
    active: true
  });
  plat.setDoc('portal_orders/REQ-TEST-001', {
    requestCode: 'REQ-TEST-001',
    dataEnv: 'live',
    isTest: true,
    hotelName: 'Khach san TEST'
  });
  plat.setDoc('ops_allotment_splits/SPLIT_PILOT_01', {
    splitId: 'SPLIT_PILOT_01',
    dataEnv: 'pilot',
    rooms: 2
  });
  plat.setDoc('ops_qr_webhook_events/QR_PILOT_01', {
    eventId: 'QR_PILOT_01',
    dataEnv: 'pilot',
    amount: 3000000
  });
}

function makeFakeDom() {
  class FakeEl {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.className = '';
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.style = {};
      this.listeners = new Map();
      this._textContent = '';
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.type = '';
      this.id = '';
      this.name = '';
      this.classList = {
        _set: new Set(),
        add: (...cls) => cls.forEach((c) => this.classList._set.add(c)),
        remove: (...cls) => cls.forEach((c) => this.classList._set.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (this.classList._set.has(c)) this.classList._set.delete(c);
            else this.classList._set.add(c);
          } else if (force) {
            this.classList._set.add(c);
          } else {
            this.classList._set.delete(c);
          }
        }
      };
    }
    set innerHTML(val) {
      this.children = [];
      this._textContent = String(val || '');
    }
    get innerHTML() {
      return this._textContent;
    }
    set textContent(val) {
      this.children = [];
      this._textContent = String(val ?? '');
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join(' ');
    }
    setAttribute(k, v) {
      this.attributes.set(String(k), String(v));
    }
    getAttribute(k) {
      return this.attributes.has(String(k)) ? this.attributes.get(String(k)) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(String(k));
    }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners.get(type) || [];
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    async dispatch(type, ev = {}) {
      const arr = (this.listeners.get(type) || []).slice();
      for (const fn of arr) {
        await fn({ target: this, stopPropagation: () => {}, preventDefault: () => {}, ...ev });
      }
    }
    findAll(pred) {
      const out = [];
      const walk = (node) => {
        if (pred(node)) out.push(node);
        for (const ch of node.children) walk(ch);
      };
      walk(this);
      return out;
    }
    findByAttr(attr, val) {
      return this.findAll((n) => (val === undefined ? n.attributes.has(attr) : n.getAttribute(attr) === String(val)));
    }
  }

  const head = new FakeEl('head');
  const body = new FakeEl('body');
  const docListeners = new Map();
  const doc = {
    head,
    body,
    createElement: (tag) => new FakeEl(tag),
    createElementNS: (_ns, tag) => new FakeEl(tag),
    getElementById: (id) => body.findAll((n) => n.id === id)[0] || null,
    getElementsByTagName: (tag) => (String(tag).toLowerCase() === 'head' ? [head] : []),
    addEventListener: (t, fn) => {
      if (!docListeners.has(t)) docListeners.set(t, []);
      docListeners.get(t).push(fn);
    },
    removeEventListener: (t, fn) => {
      const arr = docListeners.get(t) || [];
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
  };
  return { doc, FakeEl };
}

test('v6.8.31 [TC01] Batch 4 Go-Live safety switches default OFF across bootstrap/get_config/golive_status and enforce SuperAdmin-only mutation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();
  seedMixedDataset(plat);

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales1', email: 'sales1@timestravel.vn', role: 'sales' });

  // 1. Default OFF in bootstrap, get_config, golive_status
  for (const action of ['bootstrap', 'get_config', 'golive_status']) {
    const res = await configMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200, `${action} must return 200`);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.quyOmMailWatcherEnabled, false, `${action}: quyOmMailWatcherEnabled must default false`);
    assert.equal(data.mbAutoReceiptLiveEnabled, false, `${action}: mbAutoReceiptLiveEnabled must default false`);
    assert.equal(data.config.quyOmMailWatcherEnabled, false);
    assert.equal(data.config.mbAutoReceiptLiveEnabled, false);
  }

  // 2. Non-Founder blocked with 403 SUPER_ADMIN_REQUIRED
  for (const jwt of [accJwt, salesJwt]) {
    const rBlock = await configMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-config', jwt, {
        action: 'set_batch4_safety_switches',
        quyOmMailWatcherEnabled: true
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rBlock.status, 403);
    const jBlock = await rBlock.json();
    assert.equal(jBlock.error, 'SUPER_ADMIN_REQUIRED');
  }

  // 3. Founder toggles quyOmMailWatcherEnabled ON while keeping mbAutoReceiptLiveEnabled OFF, then back OFF
  const rOn = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, {
      action: 'set_batch4_safety_switches',
      quyOmMailWatcherEnabled: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rOn.status, 200);
  const jOn = await rOn.json();
  assert.equal(jOn.quyOmMailWatcherEnabled, true);
  assert.equal(jOn.mbAutoReceiptLiveEnabled, false);

  const rVerify = await (await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'get_config' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(rVerify.quyOmMailWatcherEnabled, true);
  assert.equal(rVerify.mbAutoReceiptLiveEnabled, false);
});

test('v6.8.31 [TC02] inventory_test_data_dry_run classifies TEST vs protected Live/Commit-Voucher/Templates with 0 writes/deletes', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();
  seedMixedDataset(plat);

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // Non-Founder blocked 403 SUPER_ADMIN_REQUIRED
  const rAcc = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', accJwt, { action: 'inventory_test_data_dry_run' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAcc.status, 403);
  assert.equal((await rAcc.json()).error, 'SUPER_ADMIN_REQUIRED');

  const callsBefore = plat.calls.length;
  const docCountBefore = plat.docs.size;

  const rDry = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'inventory_test_data_dry_run' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDry.status, 200);
  const jDry = await rDry.json();

  assert.equal(jDry.ok, true);
  assert.equal(jDry.dryRun, true);
  assert.equal(jDry.deletableCount, 9, 'Must detect exactly 9 deletable TEST records');
  assert.equal(jDry.realDataProtectedCount, 6, 'Must protect 3 live operational docs + 3 real portal_admins');
  assert.equal(jDry.commitVoucherProtectedCount, 3, 'Must protect ops_supplier_commits + ops_fund_ledgers + portal_public/voucher_catalog');
  assert.equal(jDry.templatesProtectedCount, 3, 'Must protect ops_system_config + ops_voucher_campaigns + ops_deal_programs');

  // Verify exact paths in idsPreview and ZERO protected paths leaking into deletableTestRecords
  assert.ok(jDry.idsPreview.includes('ops_orders/TIMESBK9126'));
  assert.ok(jDry.idsPreview.includes('ops_staff_profiles/NV901'));
  assert.ok(jDry.idsPreview.includes('portal_admins/test.ctv.admin@timestravel.vn'));
  assert.ok(jDry.idsPreview.includes('portal_orders/REQ-TEST-001'));
  assert.equal(jDry.idsPreview.includes('ops_orders/TIMESBK0127'), false);
  assert.equal(jDry.idsPreview.includes('ops_supplier_commits/pilot_KS0001'), false);
  assert.equal(jDry.idsPreview.includes('ops_fund_ledgers/FND_REAL_01'), false);
  assert.equal(jDry.idsPreview.includes('portal_public/voucher_catalog'), false);
  assert.equal(jDry.idsPreview.includes('ops_system_config/default'), false);
  assert.equal(jDry.idsPreview.includes('ops_voucher_campaigns/camp_tet_2027'), false);
  assert.equal(jDry.idsPreview.includes('ops_deal_programs/deal_hot_summer'), false);

  // Strictly 0 writes or deletes during dry-run!
  const newCalls = plat.calls.slice(callsBefore);
  assert.equal(newCalls.some((c) => c.url.endsWith(':commit') || c.method === 'PATCH' || c.method === 'DELETE'), false);
  assert.equal(plat.docs.size, docCountBefore);
});

test('v6.8.31 [TC03] backup_test_data_sha256 stores immutable SHA-256 receipt & execute_test_data_cleanup enforces Fail-Closed 3-Factor Guard then cleans 100% TEST leaving protected data untouched', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();
  seedMixedDataset(plat);

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales1', email: 'sales1@timestravel.vn', role: 'sales' });

  // 1. Create SHA-256 backup receipt
  const rBkp1 = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'backup_test_data_sha256' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBkp1.status, 200);
  const bkp1 = await rBkp1.json();
  assert.equal(bkp1.ok, true);
  assert.match(bkp1.backupId, /^BKP_TEST_\d{8}_[A-F0-9]{12}$/);
  assert.match(bkp1.backupSha256, /^[a-f0-9]{64}$/);
  assert.equal(bkp1.recordCount, 9);

  // Deterministic checksum across repeated backup call on identical state
  const rBkp2 = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'backup_test_data_sha256' }),
    env,
    fetcher: plat.fetcher
  });
  const bkp2 = await rBkp2.json();
  assert.equal(bkp2.backupSha256, bkp1.backupSha256, 'Canonical JSON SHA-256 must be deterministic');

  // Verify receipt stored in ops_test_cleanup_backups/{backupId}
  const storedReceipt = plat.getDoc(`ops_test_cleanup_backups/${bkp1.backupId}`);
  assert.ok(storedReceipt, 'Backup receipt must be stored in ops_test_cleanup_backups');
  assert.equal(storedReceipt.backupSha256, bkp1.backupSha256);
  assert.equal(storedReceipt.recordCount, 9);
  assert.equal(storedReceipt.actorEmail, 'founder@timestravel.vn');
  assert.ok(storedReceipt.createdAt);

  // 2. Fail-Closed Guard 1: Non-Founder role -> 403 SUPER_ADMIN_REQUIRED
  for (const jwt of [accJwt, salesJwt]) {
    const rForbid = await configMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-config', jwt, {
        action: 'execute_test_data_cleanup',
        backupId: bkp1.backupId,
        backupSha256: bkp1.backupSha256,
        confirmPhrase: 'XOA DU LIEU TEST'
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rForbid.status, 403);
    assert.equal((await rForbid.json()).error, 'SUPER_ADMIN_REQUIRED');
  }

  // 3. Fail-Closed Guard 2: Missing backupId/SHA-256 -> 409 BACKUP_SHA256_REQUIRED_OR_MISMATCH
  const rNoBkp = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, {
      action: 'execute_test_data_cleanup',
      confirmPhrase: 'XOA DU LIEU TEST'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rNoBkp.status, 409);
  assert.equal((await rNoBkp.json()).error, 'BACKUP_SHA256_REQUIRED_OR_MISMATCH');

  // 4. Fail-Closed Guard 2b: Mismatched SHA-256 -> 409 BACKUP_SHA256_REQUIRED_OR_MISMATCH
  const wrongSha = '0'.repeat(64);
  const rBadSha = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, {
      action: 'execute_test_data_cleanup',
      backupId: bkp1.backupId,
      backupSha256: wrongSha,
      confirmPhrase: 'XOA DU LIEU TEST'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBadSha.status, 409);
  assert.equal((await rBadSha.json()).error, 'BACKUP_SHA256_REQUIRED_OR_MISMATCH');

  // 5. Fail-Closed Guard 3: Wrong confirmPhrase -> 400 CONFIRM_PHRASE_REQUIRED
  const rBadPhrase = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, {
      action: 'execute_test_data_cleanup',
      backupId: bkp1.backupId,
      backupSha256: bkp1.backupSha256,
      confirmPhrase: 'xoa du lieu test'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBadPhrase.status, 400);
  assert.equal((await rBadPhrase.json()).error, 'CONFIRM_PHRASE_REQUIRED');

  // Confirm 0 test records deleted by any rejected call
  assert.equal(plat.hasDoc('ops_orders/TIMESBK9126'), true);
  assert.equal(plat.hasDoc('portal_admins/test.ctv.admin@timestravel.vn'), true);

  // 6. Execute cleanup with all 3 valid factors -> 200 OK
  const rExec = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, {
      action: 'execute_test_data_cleanup',
      backupId: bkp1.backupId,
      backupSha256: bkp1.backupSha256,
      confirmPhrase: 'XOA DU LIEU TEST'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rExec.status, 200);
  const jExec = await rExec.json();
  assert.equal(jExec.ok, true);
  assert.equal(jExec.deletedCount, 9);
  assert.equal(jExec.remainingTestRecords, 0);
  assert.equal(jExec.realDataUntouched, true);
  assert.equal(jExec.commitVoucherUntouched, true);
  assert.equal(jExec.templatesUntouched, true);
  assert.equal(jExec.backupId, bkp1.backupId);
  assert.equal(jExec.backupSha256, bkp1.backupSha256);

  // 7. Post-cleanup verification: 100% TEST gone, 100% Live/Commit-Voucher/Templates/Backup untouched
  const deletedPaths = [
    'ops_orders/TIMESBK9126',
    'ops_orders/TIMESBK9226',
    'ops_vouchers_cash/PT9001',
    'ops_bank_transactions/GD9001',
    'ops_staff_profiles/NV901',
    'portal_admins/test.ctv.admin@timestravel.vn',
    'portal_orders/REQ-TEST-001',
    'ops_allotment_splits/SPLIT_PILOT_01',
    'ops_qr_webhook_events/QR_PILOT_01'
  ];
  for (const p of deletedPaths) {
    assert.equal(plat.hasDoc(p), false, `TEST record ${p} must be deleted`);
  }

  const protectedPaths = [
    'ops_orders/TIMESBK0127',
    'ops_vouchers_cash/PT0001',
    'portal_orders/REQ-LIVE-001',
    'portal_admins/founder@timestravel.vn',
    'portal_admins/ketoan@timestravel.vn',
    'portal_admins/sales1@timestravel.vn',
    'ops_supplier_commits/pilot_KS0001',
    'ops_fund_ledgers/FND_REAL_01',
    'portal_public/voucher_catalog',
    'ops_system_config/default',
    'ops_voucher_campaigns/camp_tet_2027',
    'ops_deal_programs/deal_hot_summer',
    `ops_test_cleanup_backups/${bkp1.backupId}`
  ];
  for (const p of protectedPaths) {
    assert.equal(plat.hasDoc(p), true, `Protected record ${p} MUST remain untouched`);
  }

  // Follow-up Dry-Run proves remainingTestRecords === 0
  const postDry = await (await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'inventory_test_data_dry_run' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(postDry.deletableCount, 0);
  assert.equal(postDry.realDataProtectedCount, 6);
  assert.equal(postDry.commitVoucherProtectedCount, 3);
  assert.equal(postDry.templatesProtectedCount, 3);

  // Immutable audit log recorded
  const auditLogs = Array.from(plat.docs.entries())
    .filter(([k]) => k.startsWith('ops_audit_logs/'))
    .map(([, v]) => v);
  assert.ok(auditLogs.some((a) => a.action === 'backup_test_data_sha256'));
  assert.ok(auditLogs.some((a) => a.action === 'execute_test_data_cleanup'));
});

test('v6.8.31 [TC04] OpsGoLiveSettingsView renders Batch 4 panel (default OFF switches, 3-step SHA-256 cleanup guard, 4-role checklist)', async () => {
  const { renderOpsGoLiveSettingsView } = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');
  const { doc } = makeFakeDom();
  const hostEl = doc.createElement('div');
  const reqCalls = [];
  const fakeSha = 'a'.repeat(64);

  const client = {
    getGoLiveStatus: async () => ({
      ok: true,
      activeDataEnv: 'pilot',
      quyOmMailWatcherEnabled: false,
      mbAutoReceiptLiveEnabled: false,
      gates: [],
      passedCount: 0,
      totalGates: 7,
      config: { activeDataEnv: 'pilot', quyOmMailWatcherEnabled: false, mbAutoReceiptLiveEnabled: false }
    }),
    getBootstrap: async () => ({
      ok: true,
      config: { activeDataEnv: 'pilot', quyOmMailWatcherEnabled: false, mbAutoReceiptLiveEnabled: false }
    }),
    _request: async (url, init) => {
      const body = init?.body || {};
      reqCalls.push({ url, body });
      if (body.action === 'inventory_test_data_dry_run') {
        return {
          ok: true,
          dryRun: true,
          deletableCount: 4,
          realDataProtectedCount: 10,
          commitVoucherProtectedCount: 5,
          templatesProtectedCount: 3
        };
      }
      if (body.action === 'backup_test_data_sha256') {
        return {
          ok: true,
          backupId: 'BKP_TEST_20261223_AAAAAAAAAAAA',
          backupSha256: fakeSha,
          recordCount: 4
        };
      }
      if (body.action === 'execute_test_data_cleanup') {
        return {
          ok: true,
          deletedCount: 4,
          remainingTestRecords: 0,
          realDataUntouched: true,
          commitVoucherUntouched: true,
          templatesUntouched: true,
          backupId: body.backupId,
          backupSha256: body.backupSha256
        };
      }
      return { ok: true };
    }
  };

  const cleanup = await renderOpsGoLiveSettingsView(hostEl, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true },
    client,
    onToast: () => {}
  });

  const panel = hostEl.findByAttr('data-golive-batch4-panel', '1')[0];
  assert.ok(panel, 'Batch 4 panel with data-golive-batch4-panel="1" must exist');
  assert.ok(panel.textContent.includes('Quét mail Quỹ Ôm'));
  assert.ok(panel.textContent.includes('Ghi thu tự động MB VietQR'));
  assert.ok(panel.textContent.includes('TẮT'));

  // Step 3 button MUST be disabled before SHA-256 backup exists
  const step3Before = panel.findByAttr('data-action', 'cleanup-step3-execute')[0];
  assert.ok(step3Before);
  assert.equal(step3Before.disabled, true, 'Step 3 cleanup button must be disabled before Step 2 SHA-256 backup');

  // Run Step 1 Dry-Run & Step 2 SHA-256 Backup
  const step1Btn = panel.findByAttr('data-action', 'cleanup-step1-dry-run')[0];
  await step1Btn.dispatch('click');
  assert.equal(reqCalls.some((c) => c.body.action === 'inventory_test_data_dry_run'), true);

  const panelAfterDry = hostEl.findByAttr('data-golive-batch4-panel', '1')[0];
  const step2Btn = panelAfterDry.findByAttr('data-action', 'cleanup-step2-backup')[0];
  await step2Btn.dispatch('click');
  assert.equal(reqCalls.some((c) => c.body.action === 'backup_test_data_sha256'), true);

  // Checksum SHA-256 displayed, Step 3 still disabled until exact phrase typed
  const panelAfterBkp = hostEl.findByAttr('data-golive-batch4-panel', '1')[0];
  const shaNode = panelAfterBkp.findByAttr('data-cleanup-backup-sha256', '1')[0];
  assert.ok(shaNode, 'SHA-256 checksum node must be displayed');
  assert.equal(shaNode.textContent, fakeSha);

  const phraseInp = panelAfterBkp.findByAttr('data-field', 'cleanup-confirm-phrase')[0];
  const step3AfterBkp = panelAfterBkp.findByAttr('data-action', 'cleanup-step3-execute')[0];
  assert.equal(step3AfterBkp.disabled, true, 'Step 3 must remain disabled until exact XOA DU LIEU TEST phrase is typed');

  // Type wrong phrase -> still disabled
  phraseInp.value = 'WRONG PHRASE';
  await phraseInp.dispatch('input');
  assert.equal(step3AfterBkp.disabled, true);

  // Type exact phrase -> enabled & executes!
  phraseInp.value = 'XOA DU LIEU TEST';
  await phraseInp.dispatch('input');
  assert.equal(step3AfterBkp.disabled, false, 'Step 3 must unlock once SHA-256 + exact confirm phrase match');
  await step3AfterBkp.dispatch('click');

  const execCall = reqCalls.find((c) => c.body.action === 'execute_test_data_cleanup');
  assert.ok(execCall, 'Step 3 must invoke execute_test_data_cleanup');
  assert.equal(execCall.body.backupSha256, fakeSha);
  assert.equal(execCall.body.confirmPhrase, 'XOA DU LIEU TEST');

  // Verify 4-Role Go-Live Checklist contains all 4 exact roles
  const checklist = hostEl.findByAttr('data-golive-4role-checklist', '1')[0];
  assert.ok(checklist, '4-role Go-Live checklist table must exist');
  for (const roleName of ['CTV thật', 'Sales', 'Kế toán thanh toán + Lan Anh', 'Quản lý chi nhánh']) {
    assert.ok(checklist.textContent.includes(roleName), `Checklist must include role: ${roleName}`);
  }

  cleanup();
});

test('v6.8.31 [TC05] OpsWorkspaceApp wires Quỹ Ôm & Rooming lazy route with graceful fallback, 0 CTV bloat & Zero Unicode Emoji hygiene', () => {
  const wsSrc = read('src/views/ops/OpsWorkspaceApp.js');
  const glSrc = read('src/views/ops/OpsGoLiveSettingsView.js');
  const cfgSrc = read('functions/api/ops-config.js');
  const prompt4Src = read('assets/prompt4.js');

  // Clean /KLV nav item & lazy dynamic import for OpsAllotmentRoomingView.js
  assert.ok(wsSrc.includes("route: 'allotment-rooming'"), 'OpsWorkspaceApp must register allotment-rooming route');
  assert.ok(wsSrc.includes("label: 'Quỹ Ôm & Rooming'"), 'OpsWorkspaceApp must label nav item Quỹ Ôm & Rooming');
  assert.match(wsSrc, /import\(['"]\.\/OpsAllotmentRoomingView\.js['"]\)/, 'Must lazy-load OpsAllotmentRoomingView.js dynamically');
  assert.doesNotMatch(wsSrc, /^import\s+.*OpsAllotmentRoomingView/m, 'Must NOT statically import OpsAllotmentRoomingView');
  assert.ok(wsSrc.includes('data-allotment-rooming-fallback'), 'Must render graceful fallback when OpsAllotmentRoomingView is unavailable');

  // Zero static bloat on CTV portal
  assert.equal(prompt4Src.includes('OpsAllotmentRoomingView'), false, 'CTV portal must NOT reference OpsAllotmentRoomingView');

  // Go-Live UI protection note & 4-role checklist markers
  assert.ok(glSrc.includes('data-golive-batch4-panel'));
  assert.ok(glSrc.includes('XOA DU LIEU TEST'));
  assert.ok(glSrc.includes('Bảng Nghiệm thu 4 Vai Trò Go-Live'));

  // Zero Unicode Emoji hygiene across all owned files + this test file
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const [label, content] of [
    ['functions/api/ops-config.js', cfgSrc],
    ['src/views/ops/OpsGoLiveSettingsView.js', glSrc],
    ['src/views/ops/OpsWorkspaceApp.js', wsSrc],
    ['tests/v6831_golive_backup_cleanup.test.cjs', read('tests/v6831_golive_backup_cleanup.test.cjs')]
  ]) {
    assert.equal(emojiRe.test(content), false, `Zero-Emoji violation in ${label}`);
  }
});
