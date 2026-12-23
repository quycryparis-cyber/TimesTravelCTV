'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const { Window } = loadHappyDom();

function makeRsa(kid = 'kid-v6829-rbac') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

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
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-23T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6829-token', expires_in: 3600 }), { status: 200 });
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
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const relWithQ = url.slice(idx + marker.length);
      const [rawRel] = relWithQ.split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(rel + '/') && !k.slice(rel.length + 1).includes('/')) {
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
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function makeBridgePoster(edgeAuth, bridgeMod, { secret, workbookId, env, fetcher }) {
  let seq = 1;
  return async (domain, payload) => {
    const ts = Math.floor(Date.now() / 1000);
    const nonce = `v6829_nonce_${Date.now()}_${seq++}`;
    const rawBody = JSON.stringify({ domain, workbookId, ...payload });
    const bodyHash = await edgeAuth.sha256HexEdge(rawBody);
    const canonical = bridgeMod.buildBridgeCanonicalString({
      timestamp: ts,
      nonce,
      domain,
      workbookId,
      bodySha256: bodyHash
    });
    const sig = await edgeAuth.hmacSha256HexEdge(canonical, secret);
    return bridgeMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TT-Timestamp': String(ts),
          'X-TT-Nonce': nonce,
          'X-TT-Domain': domain,
          'X-TT-Workbook-Id': workbookId,
          'X-TT-Signature': sig
        },
        body: rawBody
      }),
      env,
      fetcher
    });
  };
}

function build62ColHeaders() {
  const hdrs = Array.from({ length: 62 }, (_, i) => `COL_${i + 1}`);
  hdrs[0] = 'STT';
  hdrs[1] = 'MÃ NV';
  hdrs[2] = 'HỌ TÊN';
  hdrs[3] = 'VĂN PHÒNG';
  hdrs[4] = 'TRẠNG THÁI';
  // F..Q (5..16)
  hdrs[5] = 'F';
  hdrs[6] = 'G';
  hdrs[7] = 'H';
  hdrs[8] = 'I';
  hdrs[9] = 'J';
  hdrs[10] = 'K';
  hdrs[11] = 'L';
  hdrs[12] = 'M';
  hdrs[13] = 'N';
  hdrs[14] = 'O';
  hdrs[15] = 'P';
  hdrs[16] = 'Q';
  hdrs[17] = 'CHỐT QUYỀN'; // R (17)
  hdrs[18] = 'CHỨC VỤ'; // S
  hdrs[19] = 'EMAIL ĐĂNG NHẬP'; // T
  hdrs[20] = 'EMAIL CÔNG VIỆC'; // U
  hdrs[21] = 'SĐT CÔNG VIỆC'; // V
  hdrs[22] = 'ZALO CÔNG VIỆC'; // W
  hdrs[23] = 'MÃ GIỚI THIỆU'; // X
  hdrs[36] = 'KHÓA ỔN ĐỊNH'; // AK (36)
  // AL..BD (37..55): 19 detail flags
  const detailCols = ['AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD'];
  detailCols.forEach((c, idx) => { hdrs[37 + idx] = c; });
  hdrs[56] = 'CHỜ DUYỆT VAI TRÒ'; // BE
  return hdrs;
}

test('v6.8.29 [TC01] ops-sheet-bridge.js: Single-source PHÂN QUYỀN (gid=2026122219) enforcement & rejection of legacy/vertical/hidden tabs', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  const { pem, pubJwk } = makeRsa('kid-v6829-tab');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-v6829-bridge-secret-32bytes-minimum-key';
  const wb1Id = '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ staff_roster_staging: [wb1Id] })
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });

  const postBridge = makeBridgePoster(edgeAuth, bridgeMod, { secret, workbookId: wb1Id, env, fetcher: plat.fetcher });

  // 1. Legacy vertical/hidden tab GID -> 400 LEGACY_STAFF_TAB_DISABLED
  const badGidRes = await postBridge('staff_roster_staging', {
    sourceTabGid: '123456789',
    sourceTabName: 'PHÂN QUYỀN',
    rows: [{ staffId: 'NV001', fullName: 'Founder', email: 'founder@timestravel.vn' }]
  });
  assert.equal(badGidRes.status, 400);
  const badGidJson = await badGidRes.json();
  assert.equal(badGidJson.error, 'LEGACY_STAFF_TAB_DISABLED');
  assert.equal(badGidJson.expectedTabGid, opsSchema.PHAN_QUYEN_TAB_GID);

  // 2. Legacy vertical tab name "NHÂN SỰ & PHÂN QUYỀN" or "PHÂN QUYỀN DỌC" -> 400 LEGACY_STAFF_TAB_DISABLED
  const badNameRes = await postBridge('staff_roster_staging', {
    meta: { sourceTabName: 'NHÂN SỰ & PHÂN QUYỀN' },
    rows: [{ staffId: 'NV001', fullName: 'Founder', email: 'founder@timestravel.vn' }]
  });
  assert.equal(badNameRes.status, 400);
  assert.equal((await badNameRes.json()).error, 'LEGACY_STAFF_TAB_DISABLED');

  const verticalNameRes = await postBridge('staff_roster_staging', {
    sourceTabName: 'PHÂN QUYỀN DỌC (CŨ)',
    rows: [{ staffId: 'NV001', fullName: 'Founder', email: 'founder@timestravel.vn' }]
  });
  assert.equal(verticalNameRes.status, 400);
  assert.equal((await verticalNameRes.json()).error, 'LEGACY_STAFF_TAB_DISABLED');

  // 3. Canonical single-source PHÂN QUYỀN (gid=2026122219) -> 200 OK
  const goodRes = await postBridge('staff_roster_staging', {
    sourceTabGid: '2026122219',
    sourceTabName: 'PHÂN QUYỀN',
    rows: [
      {
        staffId: 'NV001',
        fullName: 'Mai Khánh Linh',
        email: 'founder@timestravel.vn',
        branchCode: 'VPĐN',
        status: 'ĐANG LÀM',
        approvedR: true,
        groups: { F: true, G: true, H: true, Q: true }
      }
    ]
  });
  assert.equal(goodRes.status, 200);
  const goodJson = await goodRes.json();
  assert.equal(goodJson.sourceTabGid, '2026122219');
  assert.equal(goodJson.sourceTabName, 'PHÂN QUYỀN');
  assert.equal(goodJson.schemaVersion, 'phan_quyen_62col_a_bj');

  // 4. Backward compatibility: omitting sourceTabGid & sourceTabName still succeeds
  const omittedRes = await postBridge('staff_roster_staging', {
    rows: [
      { staffId: 'NV001', fullName: 'Mai Khánh Linh', email: 'founder@timestravel.vn', status: 'ACTIVE' }
    ]
  });
  assert.equal(omittedRes.status, 200);
});

test('v6.8.29 [TC02] 62-col A:BJ + AK (HIST:NV024:29) + 19 flags AL:BD strict AND + NV002 AZ=FALSE + @timestravel.vn guard + 7 pending roles', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  const { pem, pubJwk } = makeRsa('kid-v6829-abj');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-v6829-bridge-secret-32bytes-minimum-key';
  const wb1Id = '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ staff_roster_staging: [wb1Id] })
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });

  const headers = build62ColHeaders();

  // Helper to build a 62-column horizontal array row A..BJ
  const make62Row = (overrides = {}) => {
    const row = Array(62).fill('');
    row[1] = overrides.staffId || '';
    row[2] = overrides.fullName || '';
    row[3] = overrides.branch || 'VPĐN';
    row[4] = overrides.status || 'ĐANG LÀM';
    if (overrides.groups) {
      const colLetters = ['F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'];
      colLetters.forEach((c, idx) => {
        if (overrides.groups[c] !== undefined) row[5 + idx] = overrides.groups[c];
      });
    }
    row[17] = overrides.approvedR !== undefined ? overrides.approvedR : false;
    row[18] = overrides.title || 'Chuyên viên';
    row[19] = overrides.email || '';
    row[20] = overrides.workEmail || '';
    row[21] = overrides.workPhone || '';
    row[22] = overrides.workZalo || '';
    row[36] = overrides.AK || overrides.staffId || '';
    if (overrides.detailFlags) {
      const dCols = ['AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD'];
      dCols.forEach((c, idx) => {
        if (overrides.detailFlags[c] !== undefined) row[37 + idx] = overrides.detailFlags[c];
      });
    }
    if (overrides.pendingRoleVerification !== undefined) row[56] = overrides.pendingRoleVerification;
    return row;
  };

  // Row 1: NV002 with group P=TRUE, R=TRUE, active E=ĐANG LÀM, BUT explicit AZ=FALSE -> canUseAiGmail MUST stay false!
  const nv002Row = make62Row({
    staffId: 'NV002',
    fullName: 'Nhân sự NV002',
    branch: 'VPĐN',
    status: 'ĐANG LÀM',
    approvedR: true,
    email: 'nv002@timestravel.vn',
    workEmail: 'nv002@timestravel.vn',
    workPhone: '0901234567',
    workZalo: '0901234567',
    groups: { F: true, G: true, H: true, P: true },
    detailFlags: { AL: true, AM: true, AO: true, AZ: false }
  });

  // Row 2: Active staff using personal @gmail.com with G=TRUE and AO=TRUE -> @timestravel.vn domain guard MUST keep canSendSupplierEmail=false!
  const gmailUserRow = make62Row({
    staffId: 'NV005',
    fullName: 'Sales Gmail',
    branch: 'VPPT',
    status: 'ĐANG LÀM',
    approvedR: true,
    email: 'sales05.personal@gmail.com',
    groups: { F: true, G: true, H: true },
    detailFlags: { AL: true, AO: true }
  });

  // Row 3 & 4: Active NV024 + Historical AK = 'HIST:NV024:29' (departed) -> MUST preserve AK verbatim without false duplicate collision!
  const nv024Active = make62Row({
    staffId: 'NV024',
    AK: 'NV024',
    fullName: 'Nhân sự NV024 Hiện tại',
    branch: 'VPHN',
    status: 'ĐANG LÀM',
    approvedR: true,
    email: 'nv024@timestravel.vn',
    workEmail: 'nv024@timestravel.vn',
    groups: { F: true, H: true }
  });
  const nv024Hist = make62Row({
    staffId: 'NV024',
    AK: 'HIST:NV024:29',
    fullName: 'Nhân sự NV024 Lịch sử',
    branch: 'VPHN',
    status: 'ĐÃ NGHỈ',
    approvedR: true, // Even if R=TRUE, E=ĐÃ NGHỈ forces all effective permissions to FALSE
    email: 'nv024.old@timestravel.vn',
    groups: { F: true, G: true, H: true, Q: true }
  });

  // Rows 5..11: 7 pending-role profiles (R=FALSE, pendingRoleVerification=TRUE) -> preserved with 0 unverified permissions!
  const pendingRows = Array.from({ length: 7 }, (_, i) => make62Row({
    staffId: `NV03${i + 1}`,
    fullName: `Nhân sự chờ duyệt vai trò ${i + 1}`,
    branch: 'VPĐN',
    status: 'ĐANG LÀM',
    approvedR: false,
    pendingRoleVerification: true,
    email: `pending${i + 1}@timestravel.vn`,
    workEmail: `pending${i + 1}@timestravel.vn`,
    groups: { F: true, G: true, H: true, I: true, Q: true },
    detailFlags: { AL: true, AO: true, AP: true, AQ: true, BB: true }
  }));

  const postBridge = makeBridgePoster(edgeAuth, bridgeMod, { secret, workbookId: wb1Id, env, fetcher: plat.fetcher });
  const res = await postBridge('staff_roster_staging', {
    sourceTabGid: '2026122219',
    sourceTabName: 'PHÂN QUYỀN',
    headers,
    rows: [nv002Row, gmailUserRow, nv024Active, nv024Hist, ...pendingRows]
  });

  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.stagedCount, 11);
  assert.equal(json.verifiedActiveCount, 3);
  assert.equal(json.pendingRoleCount, 7);
  assert.equal(json.historicalKeyCount, 1);
  assert.equal(json.duplicateStaffIdRows.length, 0, 'HIST:NV024:29 must NOT trigger false duplicate collision with active NV024');

  const stagedDoc = plat.getDoc('ops_system_config/staff_roster_staging');
  const byKey = new Map(stagedDoc.rows.map((r) => [r.stableKey, r]));

  // Verify NV002: AZ=FALSE stays false while AL/AM/AO stay true
  const nv002 = byKey.get('NV002');
  assert.equal(nv002.effectivePermissions.canCreateOrder, true);
  assert.equal(nv002.effectivePermissions.canSendSupplierEmail, true);
  assert.equal(nv002.effectivePermissions.canUseAiGmail, false, 'NV002 explicit AZ=FALSE MUST NEVER be re-enabled');
  assert.ok(nv002.explicitFalseKeys.includes('canUseAiGmail'));

  // Verify @timestravel.vn domain guard for G/AO
  const gmailUser = byKey.get('NV005');
  assert.equal(gmailUser.effectivePermissions.canCreateOrder, true);
  assert.equal(gmailUser.effectivePermissions.canSendSupplierEmail, false, 'Non-@timestravel.vn email MUST NOT get canSendSupplierEmail');

  // Verify HIST:NV024:29 preserved with 0 effective permissions (status ĐÃ NGHỈ)
  const histRow = byKey.get('HIST:NV024:29');
  assert.ok(histRow, 'AK stable key HIST:NV024:29 must be preserved verbatim');
  assert.equal(histRow.isHistoricalKey, true);
  for (const def of opsSchema.PHAN_QUYEN_DETAIL_FLAGS) {
    assert.equal(histRow.effectivePermissions[def.key], false, `Departed HIST row must have ${def.key}=false`);
  }

  // Verify all 7 pending-role profiles preserved with ZERO unverified permissions
  for (let i = 1; i <= 7; i++) {
    const p = byKey.get(`NV03${i}`);
    assert.ok(p);
    assert.equal(p.isPendingRole, true);
    assert.equal(p.approvedR, false);
    for (const def of opsSchema.PHAN_QUYEN_DETAIL_FLAGS) {
      assert.equal(p.effectivePermissions[def.key], false, `Pending-role NV03${i} must have 0 unverified permissions (${def.key}=false)`);
    }
  }
});

test('v6.8.29 [TC03] 3 Protected Accounts (Founder, Book, Quý): no auto-added exceptions, no email-based superAdmin auto-grant', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  assert.deepEqual(
    [...staffMod.AUTO_REVOKE_PROTECTED_EMAILS].sort(),
    ['book.timestravel@gmail.com', 'founder@timestravel.vn', 'quycryparis@gmail.com']
  );
  assert.deepEqual(
    [...staffMod.FOUNDER_PAIR_EMAILS].sort(),
    ['book.timestravel@gmail.com', 'founder@timestravel.vn']
  );

  // Verify evaluateProtectedAccountPolicy for all 3 protected + 1 non-protected account
  const founderPol = staffMod.evaluateProtectedAccountPolicy('founder@timestravel.vn');
  const bookPol = staffMod.evaluateProtectedAccountPolicy('book.timestravel@gmail.com');
  const quyPol = staffMod.evaluateProtectedAccountPolicy('quycryparis@gmail.com');
  const otherPol = staffMod.evaluateProtectedAccountPolicy('director@timestravel.vn');

  assert.equal(founderPol.isProtectedFromAutoRevoke, true);
  assert.equal(bookPol.isProtectedFromAutoRevoke, true);
  assert.equal(quyPol.isProtectedFromAutoRevoke, true);
  assert.equal(quyPol.isFounderPair, false);
  assert.equal(quyPol.autoGrantsSuperAdmin, false, 'Matching protected email MUST NEVER auto-grant superAdmin');
  assert.equal(founderPol.autoGrantsSuperAdmin, false);
  assert.equal(otherPol.isProtectedFromAutoRevoke, false, 'Must NEVER auto-add non-allowlisted emails to protected exceptions');

  // Verify marking quycryparis@gmail.com as departed is blocked 403 CANNOT_LOCK_SELF_OR_FOUNDER
  const { pem, pubJwk, kid } = makeRsa('kid-v6829-prot');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_staff_profiles/NV088', {
    staffId: 'NV088',
    dataEnv: 'pilot',
    fullName: 'Quý IT',
    email: 'quycryparis@gmail.com',
    linkedEmails: ['quycryparis@gmail.com'],
    role: 'sales',
    branchCode: 'VPĐN',
    status: 'active',
    isPilotDummy: true
  });

  const saJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const depQuyRes = await staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'upsert',
        dataEnv: 'pilot',
        profile: {
          staffId: 'NV088',
          fullName: 'Quý IT',
          email: 'quycryparis@gmail.com',
          role: 'sales',
          branchCode: 'VPĐN',
          status: 'departed'
        }
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(depQuyRes.status, 403);
  assert.equal((await depQuyRes.json()).error, 'CANNOT_LOCK_SELF_OR_FOUNDER');
});

test('v6.8.29 [TC04] Atomic NV999->NV1000 creation with R=FALSE writeback row, email change vs handover, departure lock/revoke & 7-char referralCodeHistory', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6829-lifecycle');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  // Seed global NV counter at 998 so next two creations allocate NV999 then NV1000!
  plat.setDoc('ops_counters/global_NV', {
    counterId: 'global_NV',
    dataEnv: 'global',
    prefix: 'NV',
    startNumber: 1,
    currentSeq: 998
  });

  const saJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const postStaff = (payload) => staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 1. Create staff #1 -> allocates NV999 + sheetWritebackRow targeting PHÂN QUYỀN with R=FALSE
  const c1 = await (await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    profile: {
      fullName: 'Nguyễn Văn Chín',
      title: 'Sales Đà Nẵng',
      email: 'sales999@pilot.timestravel.test',
      workEmail: 'sales999@timestravel.vn',
      workPhone: '0905111222',
      workZalo: '0905111222',
      branchCode: 'VPĐN',
      role: 'sales',
      referralCode: 'SALES99',
      isPilotDummy: true
    }
  })).json();
  assert.equal(c1.ok, true);
  assert.equal(c1.staff.staffId, 'NV999');
  assert.equal(c1.staff.approvedR, false);
  assert.equal(c1.staff.awaitingFounderApproval, true);
  assert.ok(c1.sheetWritebackRow, 'New staff creation must return sheetWritebackRow');
  assert.equal(c1.sheetWritebackRow.targetTabGid, opsSchema.PHAN_QUYEN_TAB_GID);
  assert.equal(c1.sheetWritebackRow.targetTabName, opsSchema.PHAN_QUYEN_TAB_NAME);
  assert.equal(c1.sheetWritebackRow.approvedR, false);
  assert.equal(c1.sheetWritebackRow.R, false);
  assert.equal(c1.sheetWritebackRow.chotQuyen, false);
  assert.equal(c1.sheetWritebackRow.groups.Q, false, 'Writeback suggestion must NEVER auto-enable admin Q');
  for (const def of opsSchema.PHAN_QUYEN_DETAIL_FLAGS) {
    assert.equal(c1.sheetWritebackRow.effectivePermissions[def.key], false, 'All 19 effective perms must be FALSE when R=FALSE');
  }
  assert.equal(c1.staff.referralCodeHistory.length, 1);
  assert.equal(c1.staff.referralCodeHistory[0].code, 'SALES99');
  assert.equal(c1.staff.referralCodeHistory[0].endedAt, null);

  // 2. Email change for SAME PERSON -> keeps immutable NV999 & records emailHistory
  const samePersonRes = await (await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    profile: {
      staffId: 'NV999',
      fullName: 'Nguyễn Văn Chín',
      email: 'sales999.new@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      emailChangeMode: 'same_person'
    }
  })).json();
  assert.equal(samePersonRes.ok, true);
  assert.equal(samePersonRes.staff.staffId, 'NV999', 'Same-person email change MUST keep immutable staffId');
  assert.ok(samePersonRes.staff.linkedEmails.includes('sales999@pilot.timestravel.test'));
  assert.ok(samePersonRes.staff.linkedEmails.includes('sales999.new@pilot.timestravel.test'));
  assert.equal(samePersonRes.staff.emailHistory.length, 1);
  assert.equal(samePersonRes.staff.emailHistory[0].mode, 'same_person');
  assert.equal(samePersonRes.staff.emailHistory[0].email, 'sales999@pilot.timestravel.test');
  assert.equal(samePersonRes.staff.emailHistory[0].replacedBy, 'sales999.new@pilot.timestravel.test');

  // 3. Departure of NV999 -> locks login, revokes session in ops_account_locks, closes referralCodeHistory
  const depRes = await (await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    profile: {
      staffId: 'NV999',
      fullName: 'Nguyễn Văn Chín',
      email: 'sales999.new@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      status: 'departed',
      isPilotDummy: true
    }
  })).json();
  assert.equal(depRes.ok, true);
  assert.equal(depRes.sessionRevoked, true);
  assert.equal(depRes.staff.status, 'departed');
  assert.equal(depRes.staff.loginLocked, true);
  assert.ok(depRes.staff.referralCodeHistory[0].endedAt, 'Departure must close active referralCodeHistory timestamp');
  const lockReg = plat.getDoc('ops_account_locks/pilot_registry');
  assert.equal(lockReg.byEmail['sales999.new@pilot.timestravel.test'].locked, true);
  assert.ok(lockReg.byEmail['sales999.new@pilot.timestravel.test'].minIatSec > 0);

  // 4. Email handover to NEW PERSON -> allocates NV1000 (4 digits!) with R=FALSE & keeps separate history from NV999
  const handoverRes = await (await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    emailChangeMode: 'handover_to_new_person',
    handoverFromStaffId: 'NV999',
    profile: {
      fullName: 'Lê Thị Mười (Nhận Bàn Giao)',
      title: 'Sales Đà Nẵng',
      email: 'sales999.new@pilot.timestravel.test',
      workEmail: 'sales1000@timestravel.vn',
      workPhone: '0905333444',
      workZalo: '0905333444',
      branchCode: 'VPĐN',
      role: 'sales',
      referralCode: 'LEMUOI1',
      isPilotDummy: true
    }
  })).json();
  assert.equal(handoverRes.ok, true);
  assert.equal(handoverRes.staff.staffId, 'NV1000', 'Must roll cleanly from NV999 -> NV1000');
  assert.equal(handoverRes.staff.handoverFromStaffId, 'NV999');
  assert.equal(handoverRes.sheetWritebackRow.approvedR, false);
  assert.equal(handoverRes.staff.emailHistory[0].mode, 'handover_received');
  assert.equal(handoverRes.staff.emailHistory[0].fromStaffId, 'NV999');

  const nv999AfterHandover = plat.getDoc('ops_staff_profiles/NV999');
  assert.ok(nv999AfterHandover.emailHistory.some((h) => h.mode === 'handover_released' && h.toStaffId === 'NV1000'));
  assert.equal(nv999AfterHandover.linkedEmails.includes('sales999.new@pilot.timestravel.test'), false);

  // 5. 7-char referral code handover from NV1000 -> NV1001 with start/end timestamps on both profiles
  const c3 = await (await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    profile: {
      fullName: 'Trần Văn Kế Tiếp',
      email: 'sales1001@pilot.timestravel.test',
      branchCode: 'VPĐN',
      role: 'sales',
      isPilotDummy: true
    }
  })).json();
  assert.equal(c3.staff.staffId, 'NV1001');

  const refHandover = await (await postStaff({
    action: 'handover_referral_code',
    dataEnv: 'pilot',
    fromStaffId: 'NV1000',
    toStaffId: 'NV1001',
    referralCode: 'LEMUOI1',
    reason: 'Chuyển phụ trách tệp CTV Đà Nẵng'
  })).json();
  assert.equal(refHandover.ok, true);
  assert.equal(refHandover.fromStaff.referralCode, '');
  assert.ok(refHandover.fromStaff.referralCodeHistory[0].endedAt, 'Previous holder must have endedAt timestamp');
  assert.equal(refHandover.fromStaff.referralCodeHistory[0].handedOverToStaffId, 'NV1001');
  assert.equal(refHandover.toStaff.referralCode, 'LEMUOI1');
  const activeToHist = refHandover.toStaff.referralCodeHistory.find((e) => e.code === 'LEMUOI1' && e.endedAt === null);
  assert.ok(activeToHist && activeToHist.startedAt && activeToHist.handedOverFromStaffId === 'NV1000');
});

test('v6.8.29 [TC05] preview_phan_quyen_diff & Clean 6-field Work Directory export (ops-staff + ops-sheet-bridge): active only, 0 PII/salary/permissions', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6829-dir');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-v6829-bridge-secret-32bytes-minimum-key';
  const wbFileChuan = 'WB_FILE_CHUAN_CONTACT_001';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-secret',
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ work_directory_snapshot: [wbFileChuan] })
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });

  plat.setDoc('ops_staff_profiles/NV001', {
    staffId: 'NV001',
    dataEnv: 'pilot',
    fullName: 'Mai Khánh Linh',
    title: 'Founder',
    branch: 'VPĐN',
    branchCode: 'VPĐN',
    email: 'personal.login.founder@gmail.com',
    workEmail: 'founder@timestravel.vn',
    workPhone: '0905000111',
    workZalo: '0905000111',
    status: 'active',
    salary: '99000000',
    cccd: '048099999999',
    effectivePermissions: { canManageRbac: true }
  });
  plat.setDoc('ops_staff_profiles/NV002', {
    staffId: 'NV002',
    dataEnv: 'pilot',
    fullName: 'Nhân sự đã nghỉ',
    title: 'Sales cũ',
    branch: 'VPHN',
    branchCode: 'VPHN',
    email: 'old@timestravel.vn',
    workEmail: 'old@timestravel.vn',
    workPhone: '0905000222',
    workZalo: '0905000222',
    status: 'departed'
  });
  plat.setDoc('ops_staff_profiles/NV003', {
    staffId: 'NV003',
    dataEnv: 'pilot',
    fullName: 'Nhân sự dùng Gmail cá nhân chưa có workEmail',
    title: 'Sales',
    branch: 'VPPT',
    branchCode: 'VPPT',
    email: 'private.person@gmail.com',
    workPhone: '0905000333',
    workZalo: '0905000333',
    status: 'active'
  });

  const saJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const postStaff = (payload) => staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 1. export_work_directory on ops-staff.js
  const dirRes = await (await postStaff({ action: 'export_work_directory', dataEnv: 'pilot' })).json();
  assert.equal(dirRes.ok, true);
  assert.equal(dirRes.targetTabGid, opsSchema.FILE_CHUAN_CONTACT_TAB_GID);
  assert.equal(dirRes.targetTabName, opsSchema.FILE_CHUAN_CONTACT_TAB_NAME);
  assert.equal(dirRes.preserveTopHotlineBlock, true);
  assert.equal(dirRes.totalActive, 2, 'Departed NV002 must be excluded');
  assert.equal(dirRes.excludedCount, 1);

  for (const entry of dirRes.entries) {
    assert.deepEqual(Object.keys(entry).sort(), [...opsSchema.PHAN_QUYEN_WORK_DIRECTORY_FIELDS].sort(), 'Must contain strictly the 6 clean fields');
    assert.equal(entry.salary, undefined);
    assert.equal(entry.cccd, undefined);
    assert.equal(entry.effectivePermissions, undefined);
    assert.equal(entry.email, undefined);
  }
  const nv003Dir = dirRes.entries.find((e) => e.name.includes('Gmail cá nhân'));
  assert.equal(nv003Dir.workEmail, '', 'Personal login Gmail MUST NOT leak into workEmail');

  // 2. work_directory_snapshot domain on ops-sheet-bridge.js
  const postBridge = makeBridgePoster(edgeAuth, bridgeMod, { secret, workbookId: wbFileChuan, env, fetcher: plat.fetcher });
  const brDirRes = await postBridge('work_directory_snapshot', {
    dataEnv: 'pilot',
    meta: { topHotlineBlock: { startRow: 6, hotlines: ['1900 1234'] } }
  });
  assert.equal(brDirRes.status, 200);
  const brDirJson = await brDirRes.json();
  assert.equal(brDirJson.targetTabGid, '2026072701');
  assert.equal(brDirJson.targetTabName, 'THÔNG TIN LIÊN HỆ');
  assert.equal(brDirJson.activeCount, 2);
  assert.equal(brDirJson.preserveTopHotlineBlock, true);
  assert.deepEqual(brDirJson.topHotlineBlock.hotlines, ['1900 1234']);

  // 3. preview_phan_quyen_diff on ops-staff.js
  const diffRes = await (await postStaff({
    action: 'preview_phan_quyen_diff',
    dataEnv: 'pilot',
    rows: [
      {
        staffId: 'NV001',
        fullName: 'Mai Khánh Linh',
        email: 'founder@timestravel.vn',
        branchCode: 'VPĐN',
        status: 'ĐANG LÀM',
        approvedR: true,
        groups: { F: true, G: true, H: true, I: true, Q: true }
      },
      {
        staffId: 'NV004',
        fullName: 'Nhân sự chờ duyệt',
        email: 'pending@timestravel.vn',
        branchCode: 'VPPT',
        status: 'ĐANG LÀM',
        approvedR: false,
        groups: { F: true, H: true }
      },
      {
        staffId: 'NV024',
        AK: 'HIST:NV024:29',
        fullName: 'Lịch sử nghỉ việc',
        email: 'old24@timestravel.vn',
        branchCode: 'VPHN',
        status: 'ĐÃ NGHỈ',
        approvedR: false
      }
    ]
  })).json();
  assert.equal(diffRes.ok, true);
  assert.equal(diffRes.sourceTabGid, '2026122219');
  assert.equal(diffRes.summary.verifiedActive, 1);
  assert.equal(diffRes.summary.pendingRole, 1);
  assert.equal(diffRes.summary.departed, 1);
  assert.equal(diffRes.summary.historicalKeyCount, 1);
  assert.equal(diffRes.rows[0].branchScope, 'all_branches');
  assert.equal(diffRes.rows[1].branchScope, 'none_pending_approval');
  assert.equal(diffRes.rows[1].awaitingFounderApproval, true);
  assert.equal(diffRes.rows[2].stableKey, 'HIST:NV024:29');
});

test('v6.8.29 [TC06] OpsStaffView.js UI: PHÂN QUYỀN (A:BJ) Diff modal, R=FALSE highlight & 6-field Work Directory modal', async () => {
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsStaffView.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const unmount = await viewMod.mountOpsStaffView(host, {
      doc,
      rootEl: host,
      actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true, canViewStaff: true },
      bootstrap: { config: { activeDataEnv: 'pilot' } },
      client: {
        listStaffProfiles: async () => ({
          ok: true,
          canSyncStaff: true,
          items: [
            {
              staffId: 'NV999',
              fullName: 'Nhân sự mới tạo',
              role: 'sales',
              branchCode: 'VPĐN',
              email: 'nv999@pilot.timestravel.test',
              status: 'active',
              approvedR: false,
              awaitingFounderApproval: true,
              loginLocked: false
            }
          ]
        }),
        _request: async (path, opts) => {
          if (path === '/api/ops-staff' && opts?.body?.action === 'preview_phan_quyen_diff') {
            return {
              ok: true,
              summary: { total: 2, verifiedActive: 1, pendingRole: 1, departed: 0, needsReconcile: 0 },
              rows: [
                {
                  staffId: 'NV002',
                  stableKey: 'NV002',
                  fullName: 'Nhân sự NV002',
                  email: 'nv002@timestravel.vn',
                  branchCode: 'VPĐN',
                  branchScope: 'own_only:VPĐN',
                  isWorking: true,
                  approvedR: true,
                  category: 'verified_active',
                  changeType: 'unchanged',
                  grantedCount: 3,
                  explicitFalseKeys: ['canUseAiGmail']
                },
                {
                  staffId: 'NV999',
                  stableKey: 'NV999',
                  fullName: 'Nhân sự mới tạo',
                  email: 'nv999@pilot.timestravel.test',
                  branchCode: 'VPĐN',
                  branchScope: 'none_pending_approval',
                  isWorking: true,
                  approvedR: false,
                  category: 'pending_role',
                  changeType: 'pending_approval',
                  grantedCount: 0,
                  explicitFalseKeys: []
                }
              ]
            };
          }
          if (path === '/api/ops-staff' && opts?.body?.action === 'export_work_directory') {
            return {
              ok: true,
              targetTabGid: '2026072701',
              targetTabName: 'THÔNG TIN LIÊN HỆ',
              totalActive: 1,
              excludedCount: 1,
              topHotlineBlock: { startRow: 6 },
              entries: [
                {
                  name: 'Mai Khánh Linh',
                  title: 'Founder',
                  branch: 'VPĐN',
                  workEmail: 'founder@timestravel.vn',
                  workPhone: '0905000111',
                  workZalo: '0905000111'
                }
              ]
            };
          }
          return { ok: true };
        }
      },
      onToast: () => {}
    });

    // 1. Highlight CHỐT QUYỀN (R) = FALSE on newly created staff
    const rPendingBadge = host.querySelector('[data-staff-r-pending="NV999"]');
    assert.ok(rPendingBadge, 'Must highlight CHỐT QUYỀN (R) = FALSE on newly created staff');
    assert.ok(rPendingBadge.textContent.includes('CHỐT QUYỀN (R) = FALSE'));

    // 2. Open PHÂN QUYỀN (A:BJ) Diff modal
    const diffBtn = host.querySelector('[data-ops-staff-phan-quyen-diff="true"]');
    assert.ok(diffBtn);
    diffBtn.click();
    await new Promise((r) => setTimeout(r, 25));
    const diffTable = host.querySelector('[data-ops-phan-quyen-diff-table="true"]');
    assert.ok(diffTable, 'Must render PHÂN QUYỀN (A:BJ) per-row Diff table');
    assert.ok(diffTable.textContent.includes('canUseAiGmail'));
    assert.ok(diffTable.textContent.includes('CHỐT QUYỀN (R) = FALSE'));

    // 3. Open 6-field Work Directory modal
    const dirBtn = host.querySelector('[data-ops-staff-work-directory="true"]');
    assert.ok(dirBtn);
    dirBtn.click();
    await new Promise((r) => setTimeout(r, 25));
    const dirTable = host.querySelector('[data-ops-work-directory-table="true"]');
    assert.ok(dirTable, 'Must render 6-field Work Directory preview table');
    assert.ok(dirTable.textContent.includes('founder@timestravel.vn'));
    assert.ok(host.querySelector('[data-ops-work-directory-copy="true"]'));

    // 4. Verify TSV formatter outputs strictly 6 columns
    const tsv = viewMod.formatWorkDirectoryTsv([
      { name: 'A', title: 'Sales', branch: 'VPĐN', workEmail: 'a@timestravel.vn', workPhone: '0901', workZalo: '0901' }
    ]);
    const lines = tsv.split('\n');
    assert.equal(lines.length, 2);
    assert.equal(lines[0].split('\t').length, 6);
    assert.equal(lines[1].split('\t').length, 6);

    unmount();
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.8.29 [TC07] Hygiene Guard: Zero Unicode Emoji & Zero External CDN across all w2a owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-sheet-bridge.js',
    'functions/api/ops-staff.js',
    'src/views/ops/OpsStaffView.js',
    'tests/v6829_rbac_phan_quyen.test.cjs'
  ]) {
    const content = read(rel);
    assert.equal(strictEmojiRe.test(content), false, `Zero-Emoji violation in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(cdnRe.test(content), false, `Zero-CDN violation in ${rel}`);
    }
  }
});
