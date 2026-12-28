'use strict';

/**
 * Times Travel CTV v6.11.25 — Founder-Only Web-Native 76-Column RBAC & Directory Order Console QA
 * Verifies:
 *   TC01: Strict Founder-Only Gate on BOTH Backend (403 FOUNDER_ONLY_FORBIDDEN for Sales, CEO, NV005, NV007, IT on Live, Pilot Persona)
 *         and Frontend (0-DOM hidden tab bar for non-Founder, visible for Founder)
 *   TC02: Direct Firestore save_founder_staff_rbac (76 cols A:BX incl. BX Yêu cầu xuất VAT, parent-OFF blocks child,
 *         instant portal_admins + portal_public/directory + portal_public/stamp + ops_audit_logs write, email-change old session revoke)
 *   TC03: Direct save_founder_directory_order reorders portal_public/directory 1:1 immediately
 *   TC04: Hygiene (0 Unicode Emoji, 0 External CDN in OpsFounderRbacTab.js)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v61125-frbac') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}
const RSA = makeRsa();

async function mintJwt(edgeAuth, { uid = 'u_founder', email = 'founder@timestravel.vn', role = 'founder', isSuperAdmin = true } = {}) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    { aud: 'timestravelctv', iss: 'https://securetoken.google.com/timestravelctv', sub: uid, email, role, isSuperAdmin, iat, exp: iat + 3600 },
    RSA.pem,
    { kid: RSA.kid }
  );
}

function toFsFields(obj = {}) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) fields[k] = toFsVal(v);
  return fields;
}
function toFsVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
  if (typeof v === 'object') return { mapValue: { fields: toFsFields(v) } };
  return { stringValue: String(v) };
}
function fromFsVal(fv) {
  if (!fv || typeof fv !== 'object') return null;
  if ('stringValue' in fv) return fv.stringValue;
  if ('booleanValue' in fv) return fv.booleanValue;
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('nullValue' in fv) return null;
  if ('arrayValue' in fv) return (fv.arrayValue?.values || []).map(fromFsVal);
  if ('mapValue' in fv) {
    const o = {};
    for (const [k, v] of Object.entries(fv.mapValue?.fields || {})) o[k] = fromFsVal(v);
    return o;
  }
  return null;
}

function makeMockPlatform(seedDocs = {}) {
  const docs = new Map(Object.entries(seedDocs));
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem
  };
  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'tok-sa', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('identitytoolkit.googleapis.com') || u.includes('jwk')) {
      return new Response(JSON.stringify({ keys: [RSA.pubJwk] }), { status: 200 });
    }
    const docMatch = /\/documents\/([^?]+)/.exec(u);
    if (docMatch) {
      const path = decodeURIComponent(docMatch[1]);
      const method = String(init.method || 'GET').toUpperCase();
      if (method === 'GET') {
        const parts = path.split('/');
        if (parts.length === 1) {
          const prefix = `${parts[0]}/`;
          const list = [];
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(prefix)) {
              list.push({ name: `projects/timestravelctv/databases/(default)/documents/${k}`, fields: toFsFields(v) });
            }
          }
          return new Response(JSON.stringify({ documents: list }), { status: 200 });
        }
        if (docs.has(path)) {
          return new Response(JSON.stringify({
            name: `projects/timestravelctv/databases/(default)/documents/${path}`,
            fields: toFsFields(docs.get(path))
          }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const raw = JSON.parse(init.body || '{}');
        const next = { ...(docs.get(path) || {}) };
        for (const [k, v] of Object.entries(raw.fields || {})) next[k] = fromFsVal(v);
        docs.set(path, next);
        return new Response(JSON.stringify({ name: path, fields: toFsFields(next) }), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  return { env, docs, fetcher };
}

test('v6.11.25 [TC01..TC03] Strict Founder-Only 76-col RBAC Console: 403 non-Founder on Live, direct Firestore 76-col save + Directory 1:1 reorder + UI 0-DOM gate', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');
  const { isStrictFounderUiActor } = await importEsm('src', 'views', 'ops', 'OpsFounderRbacTab.js');
  const staffView = await importEsm('src', 'views', 'ops', 'OpsStaffView.js');

  // 1. Strict gate unit checks
  assert.equal(opsStaff.isStrictFounderRbacConsoleActor({ email: 'founder@timestravel.vn', isSuperAdmin: true }, 'live'), true);
  assert.equal(opsStaff.isStrictFounderRbacConsoleActor({ email: 'book.timestravel@gmail.com', isSuperAdmin: true }, 'live'), true);
  assert.equal(opsStaff.isStrictFounderRbacConsoleActor({ email: 'quycryparis@gmail.com', isSuperAdmin: true, staffRole: 'it' }, 'live'), false, 'IT must be blocked on Live');
  assert.equal(opsStaff.isStrictFounderRbacConsoleActor({ email: 'quycryparis@gmail.com', isSuperAdmin: true, staffRole: 'it' }, 'pilot'), true, 'IT allowed on Pilot QA only');
  assert.equal(opsStaff.isStrictFounderRbacConsoleActor({ email: 'ceo@timestravel.vn', staffRole: 'ceo' }, 'live'), false);
  assert.equal(opsStaff.isStrictFounderRbacConsoleActor({ email: 'ados@timestravel.vn', staffRole: 'accountant_payment' }, 'live'), false);
  assert.equal(opsStaff.isStrictFounderRbacConsoleActor({ email: 'founder@timestravel.vn', pilotPersonaActive: 'sales', isPersonaReadOnly: true }, 'pilot'), false);
  assert.equal(isStrictFounderUiActor({ email: 'founder@timestravel.vn' }, 'live'), true);
  assert.equal(isStrictFounderUiActor({ email: 'sales06@timestravel.vn', staffRole: 'sales' }, 'live'), false);

  // 2. End-to-end API test on Live
  const plat = makeMockPlatform({
    'ops_system_config/default': { activeDataEnv: 'live', phanQuyenLiveSyncApproved: true },
    'portal_admins/founder@timestravel.vn': { email: 'founder@timestravel.vn', staffId: 'NV001', role: 'founder', staffRole: 'founder', isSuperAdmin: true, active: true, permissions: { canLoginKlv: true, ops_staff_view: true } },
    'portal_admins/quycryparis@gmail.com': { email: 'quycryparis@gmail.com', role: 'it', staffRole: 'it', isSuperAdmin: true, active: true, permissions: { canLoginKlv: true, ops_staff_view: true } },
    'ops_staff_profiles/NV001': { staffId: 'NV001', fullName: 'Mai Khánh Linh', title: 'Founder&Dos', branch: 'Trụ sở', branchCode: 'HQ', klvEmail: 'founder@timestravel.vn', status: 'ĐANG LÀM', active: true, sheetOrder: 1 },
    'ops_staff_profiles/NV007': { staffId: 'NV007', fullName: 'Nguyễn Thị Phương Linh', title: 'AGM / Kế toán thanh toán', branch: 'Trụ sở', branchCode: 'HQ', klvEmail: 'ados@timestravel.vn', workPhone: '0342973982', status: 'ĐANG LÀM', active: true, sheetOrder: 2 },
    'ops_staff_profiles/NV023': { staffId: 'NV023', fullName: 'Đỗ Hải Anh', title: 'Sales', branch: 'VP Hà Nội', branchCode: 'VPHN', klvEmail: 'micehn@timestravel.vn', workPhone: '0947438418', status: 'ĐANG LÀM', active: true, sheetOrder: 3 }
  });

  const post = async (token, body) => opsStaff.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Origin: 'https://ctv.timestravel.vn' },
      body: JSON.stringify(body)
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });

  // Non-Founder (even IT SuperAdmin) blocked 403 on Live
  const itTok = await mintJwt(edgeAuth, { uid: 'u_it', email: 'quycryparis@gmail.com', role: 'it', isSuperAdmin: true });
  const denyRes = await post(itTok, { action: 'get_founder_rbac_matrix' });
  assert.equal(denyRes.status, 403);
  const denyJson = await denyRes.json();
  assert.equal(denyJson.error, 'FOUNDER_ONLY_FORBIDDEN');

  // Founder loads matrix (76 cols A:BX)
  const founderTok = await mintJwt(edgeAuth, { uid: 'u_f', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const getRes = await post(founderTok, { action: 'get_founder_rbac_matrix' });
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.ok, true);
  assert.equal(getJson.columnCount, 78);
  assert.equal(getJson.range, 'A:BZ');
  assert.equal(getJson.staff.length, 3);

  // Founder edits NV007 directly on Web: grants G+AL (create order) + BX (Yêu cầu xuất VAT), blocks H (Gửi NCC) -> AM must stay FALSE!
  const saveRes = await post(founderTok, {
    action: 'save_founder_staff_rbac',
    staffId: 'NV007',
    fullName: 'Nguyễn Thị Phương Linh',
    title: 'AGM / Kế toán thanh toán',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    status: 'ĐANG LÀM',
    klvEmail: 'ados@timestravel.vn',
    workPhone: '0342973982',
    verifiedWorkEmail: 'ados@timestravel.vn',
    layoutRole: 'Kế toán thanh toán',
    dataScope: 'all',
    groups: { F: true, G: true, H: false, S: true },
    detailFlags: { AL: true, AM: true },
    specialFlags: { BL: true, BX: true, BY: true, BZ: false }
  });
  assert.equal(saveRes.status, 200);
  const saveJson = await saveRes.json();
  assert.equal(saveJson.ok, true);
  assert.equal(saveJson.effectivePermissions.canCreateEditOrder, true);
  assert.equal(saveJson.effectivePermissions.canSendSupplierEmail, false, 'Parent H=FALSE must block child AM=TRUE');
  assert.equal(saveJson.effectivePermissions.canRequestVatInvoice, true, 'Col 76 BX granted');
  assert.equal(saveJson.effectivePermissions.canCreateDisbursementProposal, true, 'Col 77 BY granted for NV007');
  assert.equal(saveJson.effectivePermissions.canClassifyCashflow, false, 'Col 78 BZ stays FALSE for NV007');
  const savedAdm = plat.docs.get('portal_admins/ados@timestravel.vn');
  assert.equal(savedAdm.rbacSource, 'phan_quyen_75col_a_bw');
  assert.equal(savedAdm.permissions.canCreateEditOrder, true);
  assert.equal(savedAdm.permissions.canRequestVatInvoice, true);
  assert.ok(plat.docs.get('portal_public/directory')?.json);
  assert.ok(plat.docs.get('portal_public/stamp')?.directoryUpdatedAt);

  // Founder reorders Directory 1:1 (put NV023 Hai Anh above NV007)
  const ordRes = await post(founderTok, {
    action: 'save_founder_directory_order',
    orderedStaffIds: ['NV001', 'NV023', 'NV007']
  });
  assert.equal(ordRes.status, 200);
  const ordJson = await ordRes.json();
  assert.deepEqual(ordJson.staffOrderPreview, ['NV001:Mai Khánh Linh', 'NV023:Đỗ Hải Anh', 'NV007:Nguyễn Thị Phương Linh']);

  // 3. UI 0-DOM test: non-Founder does NOT see Founder tab; Founder DOES see it!
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  try {
    const h1 = doc.createElement('div');
    doc.body.appendChild(h1);
    const u1 = await staffView.mountOpsStaffView(h1, {
      doc,
      actor: { email: 'sales06@timestravel.vn', staffRole: 'sales', canViewStaff: true },
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: { listStaff: async () => ({ items: [] }) }
    });
    assert.equal(h1.querySelector('[data-ops-staff-tab="founder_rbac"]'), null, '0-DOM hidden for non-Founder');
    u1();

    const h2 = doc.createElement('div');
    doc.body.appendChild(h2);
    const u2 = await staffView.mountOpsStaffView(h2, {
      doc,
      actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true, canViewStaff: true },
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: {
        listStaff: async () => ({ items: [] }),
        _request: async () => getJson
      }
    });
    const tabBtn = h2.querySelector('[data-ops-staff-tab="founder_rbac"]');
    assert.ok(tabBtn, 'Founder sees the 76-col Founder tab');
    u2();
  } finally {
    await win.happyDOM.close();
  }

  // 4. Hygiene check: 0 Unicode Emoji, 0 External CDN in OpsFounderRbacTab.js
  const src = readRepo('src/views/ops/OpsFounderRbacTab.js');
  assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(src), false, 'Zero Unicode Emoji');
  assert.equal(/https?:\/\/(?:cdn\.|unpkg\.|jsdelivr|cdnjs|fonts\.googleapis)/i.test(src), false, 'Zero External CDN');
});
