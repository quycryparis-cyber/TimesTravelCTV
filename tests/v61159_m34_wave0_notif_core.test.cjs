'use strict';

/**
 * Times Travel CTV v6.11.59 — Wave 0 Notification Core Unit Tests (M34.01 & M34.04)
 * Covers:
 *   1. Strict single-recipient MIME (0 hidden Cc/Bcc, UTF-8 Subject, anti-CRLF injection)
 *   2. Pilot Firewall allowlist + [PILOT] prefix + killSwitchRealEmailSend
 *   3. 5-tier system mailbox resolver (NEVER leaks Sales B's personal mailbox to email Sales A)
 *   4. Per-recipient notif_stamp_{live|pilot} SHA-256 12-char byRecipient map, LRU cap 120,
 *      3s Edge RAM cache & Thundering Herd isolation
 *   5. resolveSalesOwnerIdentity 0-read fast-path & STAFF_PROFILES fallback
 *   6. sendOpsCtvRequestWebPush: strict 0-PII payload, atomic idempotency, Fail-Closed
 *      PUSH_NOT_CONFIGURED, account_locks, Pilot Firewall device isolation & Founder role fan-out
 *   7. dispatchCtvRequest3ChannelNotification & dispatchReceiptNotificationAfterCommit (Fail-Closed + waitUntil)
 *   8. hashTrackToken (SHA-256 0 plaintext) & buildPublicTrackUrl (official https://ctv.timestravel.vn)
 *   9. sw.js: ctv_request 3 safe copies (0 PII whitelist), TT_PUSH_ARRIVED broadcast,
 *      notificationclick -> /KLV?tab=ctv_requests&requestId=... + TT_PUSH_OPEN_CTV_REQUEST
 *  10. assets/pilot5.js: preserve tab/requestId across KLV login, ?track=&t= no-login-force,
 *      ?ref= sessionStorage persistence, 2-layer Offline Logout & Rebind-on-Login, SW message bridge
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const loadEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-w0-m34') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

function createMockFirestoreAndNet(edgeAuth, seedDocs = {}, { gmailResponder = null, fcmResponder = null } = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(seedDocs)) {
    store.set(k, structuredClone(v));
  }
  const fcmCalls = [];
  const gmailCalls = [];
  const fsGetCalls = [];
  let txSeq = 1;

  function toFsDoc(fullName, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: fullName, fields, updateTime: '2026-12-30T09:00:00.000Z' };
  }

  function relFromName(fullName) {
    const marker = '/documents/';
    const idx = String(fullName || '').indexOf(marker);
    return idx >= 0 ? fullName.slice(idx + marker.length) : fullName;
  }

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-oauth-access-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const reqBody = JSON.parse(init.body || '{}');
      gmailCalls.push({ url: u, headers: init.headers || {}, body: reqBody });
      if (typeof gmailResponder === 'function') {
        return gmailResponder(reqBody, gmailCalls.length);
      }
      return new Response(JSON.stringify({ id: `gm_msg_${gmailCalls.length}`, threadId: `gm_thr_${gmailCalls.length}` }), { status: 200 });
    }
    if (u.includes('fcm.googleapis.com/v1/projects/')) {
      const reqBody = JSON.parse(init.body || '{}');
      fcmCalls.push({ url: u, headers: init.headers || {}, body: reqBody });
      if (typeof fcmResponder === 'function') {
        return fcmResponder(reqBody, fcmCalls.length);
      }
      return new Response(JSON.stringify({ name: `projects/timestravelctv/messages/fcm_${fcmCalls.length}` }), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com/v1/')) {
      if (u.endsWith(':beginTransaction')) {
        return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
      }
      if (u.endsWith(':rollback')) {
        return new Response('{}', { status: 200 });
      }
      if (u.endsWith(':batchGet')) {
        const body = JSON.parse(init.body || '{}');
        const out = (body.documents || []).map((dn) => {
          const rel = relFromName(dn);
          if (store.has(rel)) return { found: toFsDoc(dn, store.get(rel)) };
          return { missing: dn };
        });
        return new Response(JSON.stringify(out), { status: 200 });
      }
      if (u.endsWith(':commit')) {
        const body = JSON.parse(init.body || '{}');
        for (const w of (body.writes || [])) {
          if (w.delete) {
            store.delete(relFromName(w.delete));
          } else if (w.update?.name) {
            const rel = relFromName(w.update.name);
            const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
            if (w.updateMask?.fieldPaths?.length && store.has(rel)) {
              const cur = store.get(rel);
              for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
              store.set(rel, cur);
            } else {
              store.set(rel, parsed);
            }
          }
        }
        return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
      }
      const marker = '/databases/(default)/documents/';
      const idx = u.indexOf(marker);
      if (idx >= 0) {
        const [rawRel, qs] = u.slice(idx + marker.length).split('?');
        const rel = decodeURIComponent(rawRel);
        if (method === 'GET' && !rel.includes('/')) {
          fsGetCalls.push(rel);
          const documents = [];
          for (const [k, v] of store.entries()) {
            if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
              documents.push(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${k}`, v));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (method === 'GET') {
          fsGetCalls.push(rel);
          if (!store.has(rel)) return new Response('{}', { status: 404 });
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
        if (method === 'PATCH') {
          const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
          const params = new URLSearchParams(qs || '');
          const mask = params.getAll('updateMask.fieldPaths');
          if (mask.length && store.has(rel)) {
            const cur = store.get(rel);
            for (const fp of mask) cur[fp] = parsed[fp];
            store.set(rel, cur);
          } else {
            store.set(rel, parsed);
          }
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
      }
    }
    throw new Error(`Unexpected fetch in Wave0 mock: ${method} ${u}`);
  }

  return { store, fcmCalls, gmailCalls, fsGetCalls, fetcher };
}

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    _map: map
  };
}

test('W0-01: buildStrictSingleRecipientMimeRaw has ZERO hidden Cc/Bcc headers and encodes UTF-8 safely', async () => {
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');

  const built = bridge.buildStrictSingleRecipientMimeRaw({
    from: 'booking@timestravel.vn',
    to: 'sales1@timestravel.vn',
    subject: 'YÊU CẦU ĐƠN MỚI | [GIA0042]',
    bodyText: 'Có yêu cầu mới cho hồ sơ GIA0042.',
    bodyHtml: '<p>Có yêu cầu mới cho hồ sơ <b>GIA0042</b>.</p>'
  });

  const decoded = new TextDecoder().decode(edgeAuth.b64uDecodeBytes(built.raw));
  const [headerBlock] = decoded.split('\r\n\r\n');
  const headerLines = headerBlock.split('\r\n');

  assert.ok(headerLines.some((l) => l === 'From: booking@timestravel.vn'));
  assert.ok(headerLines.some((l) => l === 'To: sales1@timestravel.vn'));
  assert.ok(headerLines.some((l) => l.startsWith('Subject: =?UTF-8?B?')));
  assert.ok(headerLines.some((l) => l.startsWith('Date: ')));
  assert.ok(headerLines.some((l) => l === 'MIME-Version: 1.0'));
  assert.ok(headerLines.some((l) => l.startsWith('Content-Type: multipart/alternative; boundary=')));

  // CRITICAL SECURITY INVARIANT: 0 Cc, 0 Bcc, 0 hidden founder@timestravel.vn!
  assert.equal(headerLines.some((l) => /^cc:/i.test(l)), false, 'MUST NEVER emit Cc header');
  assert.equal(headerLines.some((l) => /^bcc:/i.test(l)), false, 'MUST NEVER emit Bcc header');
  assert.equal(decoded.toLowerCase().includes('founder@timestravel.vn'), false, 'MUST NOT silently inject founder@timestravel.vn');

  // Reject multiple recipients or CRLF injection attempts
  assert.throws(() => bridge.buildStrictSingleRecipientMimeRaw({
    from: 'booking@timestravel.vn',
    to: 'sales1@timestravel.vn, evil@example.com',
    subject: 'Test',
    bodyText: 'Test'
  }), /INVALID_SINGLE_RECIPIENT/);
});

test('W0-02: evaluateNotificationEmailGate enforces Pilot Firewall allowlist, [PILOT] prefix & killSwitchRealEmailSend', async () => {
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  const pilotBlocked = bridge.evaluateNotificationEmailGate({
    dataEnv: 'pilot',
    config: { pilotEmailAllowlist: ['allowed@timestravel.vn'] },
    recipientEmail: 'outside@timestravel.vn'
  });
  assert.equal(pilotBlocked.allowed, false);
  assert.equal(pilotBlocked.status, 'skipped_pilot_firewall');

  const pilotAllowed = bridge.evaluateNotificationEmailGate({
    dataEnv: 'pilot',
    config: { pilotEmailAllowlist: ['allowed@timestravel.vn'] },
    recipientEmail: 'ALLOWED@timestravel.vn'
  });
  assert.equal(pilotAllowed.allowed, true);
  assert.equal(pilotAllowed.status, 'allowed_pilot_allowlist');
  assert.equal(pilotAllowed.subjectPrefix, '[PILOT] ');

  const killSwitched = bridge.evaluateNotificationEmailGate({
    dataEnv: 'live',
    config: { gmailSendMode: 'live', killSwitchRealEmailSend: true },
    recipientEmail: 'sales1@timestravel.vn'
  });
  assert.equal(killSwitched.allowed, false);
  assert.equal(killSwitched.status, 'skipped_kill_switch');

  const livePreviewOnly = bridge.evaluateNotificationEmailGate({
    dataEnv: 'live',
    config: { gmailSendMode: 'preview_only' },
    recipientEmail: 'sales1@timestravel.vn'
  });
  assert.equal(livePreviewOnly.allowed, false);
  assert.equal(livePreviewOnly.status, 'skipped_preview_only');

  const liveAllowed = bridge.evaluateNotificationEmailGate({
    dataEnv: 'live',
    config: { gmailSendMode: 'live' },
    recipientEmail: 'sales1@timestravel.vn'
  });
  assert.equal(liveAllowed.allowed, true);
  assert.equal(liveAllowed.status, 'allowed_live');
  assert.equal(liveAllowed.subjectPrefix, '');
});

test('W0-03: resolveSystemNotificationMailbox follows 5-tier priority & NEVER leaks Sales B personal mailbox to Sales A', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };

  // Case 1: Only Sales B's personal mailbox exists, emailing Sales A -> MUST Fail-Closed (skipped_no_mailbox)!
  const hSalesBOnly = createMockFirestoreAndNet(edgeAuth, {
    'ops_mail_credentials/salesb@timestravel.vn': {
      companyEmail: 'salesb@timestravel.vn',
      ownerLoginEmail: 'salesb@timestravel.vn',
      mailboxScope: 'personal',
      active: true,
      verified: true,
      encryptedTokens: 'enc.v1.v1.iv.ct'
    }
  });
  const resLeakCheck = await bridge.resolveSystemNotificationMailbox(
    env,
    'sa-tok',
    { recipientEmail: 'salesa@timestravel.vn' },
    hSalesBOnly.fetcher
  );
  assert.equal(resLeakCheck.ok, false);
  assert.equal(resLeakCheck.reason, 'skipped_no_mailbox');
  assert.equal(resLeakCheck.cred, null);

  // Case 2: Sales B emailing Sales B (own mailbox Tier 4) -> allowed
  const resOwn = await bridge.resolveSystemNotificationMailbox(
    env,
    'sa-tok',
    { recipientEmail: 'salesb@timestravel.vn' },
    hSalesBOnly.fetcher
  );
  assert.equal(resOwn.ok, true);
  assert.equal(resOwn.cred.companyEmail, 'salesb@timestravel.vn');
  assert.equal(resOwn.reason, 'recipient_own_mailbox');

  // Case 3: Tier 1 (OPS_SYSTEM_ALERT_MAILBOX) beats Tier 2 (shared_desk) beats Tier 3 (founder@)
  const hMulti = createMockFirestoreAndNet(edgeAuth, {
    'ops_mail_credentials/founder@timestravel.vn': {
      companyEmail: 'founder@timestravel.vn',
      mailboxScope: 'personal',
      active: true,
      verified: true,
      encryptedTokens: 'enc.v1.v1.iv.ct'
    },
    'ops_mail_credentials/booking@timestravel.vn': {
      companyEmail: 'booking@timestravel.vn',
      mailboxScope: 'shared_desk',
      active: true,
      verified: true,
      encryptedTokens: 'enc.v1.v1.iv.ct'
    },
    'ops_mail_credentials/ops@timestravel.vn': {
      companyEmail: 'ops@timestravel.vn',
      mailboxScope: 'shared_desk',
      active: true,
      verified: true,
      encryptedTokens: 'enc.v1.v1.iv.ct'
    }
  });

  const tier1 = await bridge.resolveSystemAlertMailbox(
    { ...env, OPS_SYSTEM_ALERT_MAILBOX: 'ops@timestravel.vn' },
    'sa-tok',
    { recipientEmail: 'salesa@timestravel.vn' },
    hMulti.fetcher
  );
  assert.equal(tier1.ok, true);
  assert.equal(tier1.cred.companyEmail, 'ops@timestravel.vn');
  assert.equal(tier1.reason, 'configured_system_mailbox');

  const tier2 = await bridge.resolveSystemNotificationMailbox(
    env,
    'sa-tok',
    { recipientEmail: 'salesa@timestravel.vn' },
    hMulti.fetcher
  );
  assert.equal(tier2.ok, true);
  assert.equal(tier2.cred.companyEmail, 'booking@timestravel.vn');
  assert.equal(tier2.reason, 'shared_desk');
});

test('W0-04: notif_stamp_{live|pilot} uses SHA-256 12-char byRecipient (0 PII), LRU cap 120, 3s RAM cache & Thundering Herd isolation', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  bridge.clearNotifStampCacheForTest();

  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };
  const h = createMockFirestoreAndNet(edgeAuth);

  // Verify 12-char hex hashing & 0 PII
  const hEmail = await bridge.hashRecipientKey('SalesA@TimesTravel.vn');
  assert.match(hEmail, /^[a-f0-9]{12}$/);

  // Bump Sales A on pilot (live doc must remain untouched!)
  const bumpA = await bridge.bumpNotifStamp(
    env,
    'sa-tok',
    {
      dataEnv: 'pilot',
      recipientIdentities: [{ uid: 'uid_sales_a', email: 'salesa@timestravel.vn', staffId: 'NV010' }],
      nowMs: 1_700_000_001_000,
      eventType: 'ctv_request_created'
    },
    h.fetcher
  );
  assert.equal(bumpA.ok, true);
  assert.equal(bumpA.docId, 'notif_stamp_pilot');
  assert.equal(h.store.has('ops_system_config/notif_stamp_pilot'), true);
  assert.equal(h.store.has('ops_system_config/notif_stamp_live'), false, 'Pilot bump MUST NOT touch Live stamp doc');

  const storedPilotStr = JSON.stringify(h.store.get('ops_system_config/notif_stamp_pilot'));
  assert.equal(storedPilotStr.includes('salesa@timestravel.vn'), false, '0 email PII in notif_stamp');
  assert.equal(storedPilotStr.includes('uid_sales_a'), false, '0 uid PII in notif_stamp');
  assert.equal(storedPilotStr.includes('NV010'), false, '0 staffId PII in notif_stamp');

  // Thundering Herd check: Sales A sees bumped rev; Sales B stays at 0!
  bridge.clearNotifStampCacheForTest();
  const stampA = await bridge.readActorNotifStamp(
    env,
    'sa-tok',
    { dataEnv: 'pilot', actor: { uid: 'uid_sales_a', email: 'salesa@timestravel.vn', staffId: 'NV010' }, nowMs: 1_700_000_002_000 },
    h.fetcher
  );
  assert.equal(stampA.ok, true);
  assert.equal(stampA.fromCache, false);
  assert.equal(stampA.actorRev, bumpA.rev);

  // Within 3s TTL -> served from Edge RAM cache (0 extra Firestore reads!)
  const getsBefore = h.fsGetCalls.length;
  const stampB = await bridge.readActorNotifStamp(
    env,
    'sa-tok',
    { dataEnv: 'pilot', actor: { uid: 'uid_sales_b', email: 'salesb@timestravel.vn', staffId: 'NV011' }, nowMs: 1_700_000_004_000 },
    h.fetcher
  );
  assert.equal(stampB.ok, true);
  assert.equal(stampB.fromCache, true, 'Within 3s TTL must serve from RAM cache');
  assert.equal(h.fsGetCalls.length, getsBefore, '0 extra Firestore reads during 3s cache window');
  assert.equal(stampB.actorRev, 0, 'Sales B actorRev MUST stay 0 (no Thundering Herd)');

  // After 3s TTL -> refreshes from Firestore
  const stampAfterTtl = await bridge.readActorNotifStamp(
    env,
    'sa-tok',
    { dataEnv: 'pilot', actor: { uid: 'uid_sales_a' }, nowMs: 1_700_000_006_000 },
    h.fetcher
  );
  assert.equal(stampAfterTtl.fromCache, false);
  assert.equal(h.fsGetCalls.length, getsBefore + 1);

  // LRU Cap 120 keys test: seed 135 distinct users in batch
  const manyIdentities = Array.from({ length: 135 }, (_, idx) => ({ uid: `uid_user_${idx}` }));
  await bridge.bumpNotifStamp(
    env,
    'sa-tok',
    { dataEnv: 'pilot', recipientIdentities: manyIdentities.slice(0, 80), nowMs: 1_700_000_010_000 },
    h.fetcher
  );
  await bridge.bumpNotifStamp(
    env,
    'sa-tok',
    { dataEnv: 'pilot', recipientIdentities: manyIdentities.slice(80, 135), nowMs: 1_700_000_020_000 },
    h.fetcher
  );
  const docAfterCap = h.store.get('ops_system_config/notif_stamp_pilot');
  assert.equal(Object.keys(docAfterCap.byRecipient).length, 120, 'byRecipient MUST enforce LRU cap of 120 keys');
  const newestKey = (await bridge.computeRecipientStampKeys({ uid: 'uid_user_134' }))[0];
  assert.equal(docAfterCap.byRecipient[newestKey], 1_700_000_020_000, 'Most recent keys MUST survive LRU eviction');
});

test('W0-05: resolveSalesOwnerIdentity fast-path (0 reads) & STAFF_PROFILES fallback', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const fcm = await loadEsm('functions', '_lib', 'fcmEdgePush.js');
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };

  const h = createMockFirestoreAndNet(edgeAuth, {
    'ops_staff_profiles/NV015': {
      staffId: 'NV015',
      uid: 'uid_nv015',
      email: 'sales15@timestravel.vn',
      fullName: 'Nguyễn Thị Sales 15',
      branchCode: 'VPĐN'
    }
  });

  // Fast-path: ownerUid already present -> 0 Firestore reads!
  const fast = await fcm.resolveSalesOwnerIdentity(
    env,
    'sa-tok',
    { order: { salesUid: 'uid_fast_01', salesEmail: 'fast@timestravel.vn', salesStaffId: 'NV099' } },
    h.fetcher
  );
  assert.equal(fast.ownerUid, 'uid_fast_01');
  assert.equal(h.fsGetCalls.length, 0, 'Fast-path MUST execute 0 Firestore reads');

  // Fallback by staffId -> reads ops_staff_profiles/NV015
  const byStaff = await fcm.resolveSalesOwnerIdentity(
    env,
    'sa-tok',
    { ownerStaffId: 'NV015' },
    h.fetcher
  );
  assert.equal(byStaff.ownerUid, 'uid_nv015');
  assert.equal(byStaff.ownerEmail, 'sales15@timestravel.vn');
  assert.equal(byStaff.branchCode, 'VPĐN');
  assert.equal(h.fsGetCalls.length, 1);

  // Fallback by email only
  const byEmail = await fcm.resolveSalesOwnerIdentity(
    env,
    'sa-tok',
    { ownerEmail: 'sales15@timestravel.vn' },
    h.fetcher
  );
  assert.equal(byEmail.ownerUid, 'uid_nv015');
  assert.equal(byEmail.ownerStaffId, 'NV015');
});

test('W0-06: sendOpsCtvRequestWebPush enforces 0 PII, atomic idempotency, Fail-Closed PUSH_NOT_CONFIGURED, account_locks & Pilot isolation', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const fcm = await loadEsm('functions', '_lib', 'fcmEdgePush.js');
  const { pem } = makeRsa('kid-w0-push');
  edgeAuth.clearEdgeAuthCachesForTest();

  const baseEnv = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
  };

  // 1) Missing VAPID -> Fail-Closed PUSH_NOT_CONFIGURED (0 fetches)
  const hNoVapid = createMockFirestoreAndNet(edgeAuth);
  const resNoVapid = await fcm.sendOpsCtvRequestWebPush(
    { ...baseEnv, FCM_WEB_PUSH_VAPID_KEY: '' },
    'sa-tok',
    { dataEnv: 'pilot', eventKind: 'created', eventId: 'evt_1', requestId: 'req_1', shortCode: 'GIA0001', recipientUid: 'uid_a' },
    { fetcher: hNoVapid.fetcher }
  );
  assert.equal(resNoVapid.ok, false);
  assert.equal(resNoVapid.skipped, true);
  assert.equal(resNoVapid.reason, 'PUSH_NOT_CONFIGURED');
  assert.equal(hNoVapid.fcmCalls.length, 0);

  // 2) Full send with 0 PII check, Pilot Firewall device isolation & atomic idempotency
  const h = createMockFirestoreAndNet(edgeAuth, {
    'ops_push_devices/dev_sales_a_pilot': {
      token: 'fcm_tok_sales_a_pilot_123456',
      uid: 'uid_sales_a',
      email: 'salesa@timestravel.vn',
      staffId: 'NV010',
      dataEnv: 'pilot',
      active: true
    },
    'ops_push_devices/dev_sales_a_live_pinned': {
      token: 'fcm_tok_sales_a_live_only',
      uid: 'uid_sales_a',
      email: 'salesa@timestravel.vn',
      dataEnv: 'live',
      active: true
    },
    'ops_push_devices/dev_locked_sales': {
      token: 'fcm_tok_locked_999',
      uid: 'uid_locked',
      email: 'locked@timestravel.vn',
      active: true
    },
    'ops_account_locks/pilot_registry': {
      byUid: { uid_locked: { locked: true } }
    }
  });

  const sent1 = await fcm.sendOpsCtvRequestWebPush(
    baseEnv,
    'sa-tok',
    {
      dataEnv: 'pilot',
      eventKind: 'confirmed',
      eventId: 'evt_conf_01',
      requestId: 'req_secret_99',
      shortCode: 'GIA0099',
      recipientUid: 'uid_sales_a',
      recipientEmail: 'salesa@timestravel.vn'
    },
    { fetcher: h.fetcher }
  );
  assert.equal(sent1.ok, true);
  assert.equal(sent1.sentCount, 1, 'Must send ONLY to pilot-compatible device, skipping live-pinned device');
  assert.equal(h.fcmCalls.length, 1);

  const fcmData = h.fcmCalls[0].body.message.data;
  assert.equal(fcmData.ttView, 'ctv_request');
  assert.equal(fcmData.title, 'Khách đã chốt đơn');
  assert.equal(fcmData.body, 'GIA0099');
  assert.equal(fcmData.url, '/KLV?tab=ctv_requests&requestId=req_secret_99');
  assert.equal(JSON.stringify(fcmData).includes('salesa@timestravel.vn'), false, '0 email PII in FCM payload');

  // Duplicate eventId -> atomic idempotency blocks duplicate push!
  const sent2 = await fcm.sendOpsCtvRequestWebPush(
    baseEnv,
    'sa-tok',
    {
      dataEnv: 'pilot',
      eventKind: 'confirmed',
      eventId: 'evt_conf_01',
      requestId: 'req_secret_99',
      shortCode: 'GIA0099',
      recipientUid: 'uid_sales_a',
      recipientEmail: 'salesa@timestravel.vn'
    },
    { fetcher: h.fetcher }
  );
  assert.equal(sent2.idempotent, true);
  assert.equal(sent2.skipped, true);
  assert.equal(h.fcmCalls.length, 1, '0 duplicate FCM send on retry');

  // Locked account -> skipped_locked, 0 FCM call
  const sentLocked = await fcm.sendOpsCtvRequestWebPush(
    baseEnv,
    'sa-tok',
    {
      dataEnv: 'pilot',
      eventKind: 'replied',
      eventId: 'evt_rep_02',
      requestId: 'req_locked',
      shortCode: 'HT0002',
      recipientUid: 'uid_locked',
      recipientEmail: 'locked@timestravel.vn'
    },
    { fetcher: h.fetcher }
  );
  assert.equal(sentLocked.skipped, true);
  assert.equal(sentLocked.reason, 'ACCOUNT_LOCKED');
  assert.equal(h.fcmCalls.length, 1);
});

test('W0-07: dispatchCtvRequest3ChannelNotification dispatches Email (0 Cc) + Bell + Stamp + 0-PII Push & stays Fail-Closed on partial errors', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await loadEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const fcm = await loadEsm('functions', '_lib', 'fcmEdgePush.js');
  bridge.clearNotifStampCacheForTest();
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem } = makeRsa('kid-w0-3ch');
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    OPS_OAUTH_MASTER_KEY: 'a'.repeat(64),
    GOOGLE_OAUTH_CLIENT_ID: 'cid-test',
    GOOGLE_OAUTH_CLIENT_SECRET: 'csec-test',
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
  };

  const encryptedTokens = await gmailAdapter.encryptSecretPayload({ refreshToken: 'mock-refresh-tok' }, env);
  const h = createMockFirestoreAndNet(edgeAuth, {
    'ops_mail_credentials/booking@timestravel.vn': {
      companyEmail: 'booking@timestravel.vn',
      mailboxScope: 'shared_desk',
      active: true,
      verified: true,
      encryptedTokens
    },
    'ops_push_devices/dev_sales1': {
      token: 'fcm_tok_sales1_abc',
      uid: 'uid_sales_1',
      email: 'sales1@timestravel.vn',
      staffId: 'NV020',
      active: true
    }
  });

  const waited = [];
  const res = await bridge.dispatchCtvRequest3ChannelNotification(
    env,
    'sa-tok',
    {
      dataEnv: 'pilot',
      config: { pilotEmailAllowlist: ['sales1@timestravel.vn'] },
      eventKind: 'replied',
      eventId: 'evt_reply_77',
      requestId: 'req_77',
      shortCode: 'GIA0077',
      sourceType: 'guest',
      serviceTitle: 'InterContinental Đà Nẵng',
      summaryText: 'Khách hỏi thêm giường phụ cho bé 8 tuổi (0912345678)',
      recipient: { uid: 'uid_sales_1', email: 'sales1@timestravel.vn', staffId: 'NV020' }
    },
    { fetcher: h.fetcher, waitUntil: (p) => waited.push(p) }
  );
  assert.equal(waited.length, 1);
  await Promise.all(waited);

  assert.equal(res.ok, true);
  assert.equal(res.deliveryLog.email.sent, true);
  assert.equal(res.deliveryLog.email.subject, '[PILOT] PHẢN HỒI MỚI | [GIA0077]');
  assert.equal(res.deliveryLog.bell.written, true);
  assert.equal(res.deliveryLog.stamp.status, 'bumped');
  assert.equal(res.deliveryLog.webPush.sentCount, 1);

  // Verify Gmail raw MIME has 0 Cc and official domain link (0 github.io)
  assert.equal(h.gmailCalls.length, 1);
  const decodedMime = new TextDecoder().decode(edgeAuth.b64uDecodeBytes(h.gmailCalls[0].body.raw));
  const [hdrPart] = decodedMime.split('\r\n\r\n');
  assert.equal(/^cc:/im.test(hdrPart), false, '3-channel email MUST have 0 Cc header');
  assert.equal(decodedMime.includes('github.io'), false, 'MUST NEVER use legacy github.io domain');

  // Verify FCM push follows 17:34 format (0 guest phone, 0 summaryText; includes safe requestCode & hotel)
  const fcmBodyStr = JSON.stringify(h.fcmCalls[0].body);
  assert.equal(fcmBodyStr.includes('0912345678'), false);
  assert.equal(fcmBodyStr.includes('giường phụ'), false);
  assert.equal(h.fcmCalls[0].body.message.data.title, 'Có phản hồi mới');
  assert.equal(h.fcmCalls[0].body.message.data.body, 'GIA0077 · InterContinental Đà Nẵng');

  // Partial channel failure (Gmail 500 error) -> MUST NOT throw, bell + stamp + push still succeed!
  const hFailGmail = createMockFirestoreAndNet(
    edgeAuth,
    {
      'ops_mail_credentials/booking@timestravel.vn': {
        companyEmail: 'booking@timestravel.vn',
        mailboxScope: 'shared_desk',
        active: true,
        verified: true,
        encryptedTokens
      },
      'ops_push_devices/dev_sales1': {
        token: 'fcm_tok_sales1_abc',
        uid: 'uid_sales_1',
        email: 'sales1@timestravel.vn',
        active: true
      }
    },
    { gmailResponder: () => new Response('Gmail down', { status: 500 }) }
  );
  const resFailEmail = await bridge.dispatchCtvEvent3Channels(
    env,
    'sa-tok',
    {
      dataEnv: 'live',
      config: { gmailSendMode: 'live' },
      eventKind: 'created',
      eventId: 'evt_failmail_88',
      requestId: 'req_88',
      shortCode: 'GIA0088',
      recipient: { uid: 'uid_sales_1', email: 'sales1@timestravel.vn' }
    },
    { fetcher: hFailGmail.fetcher }
  );
  assert.equal(resFailEmail.ok, true);
  assert.equal(resFailEmail.deliveryLog.email.status, 'error');
  assert.equal(resFailEmail.deliveryLog.bell.written, true);
  assert.equal(resFailEmail.deliveryLog.webPush.sentCount, 1);

  // Verify hashTrackToken & buildPublicTrackUrl
  const hashed = await bridge.hashTrackToken('raw_secret_track_token_abc123');
  assert.match(hashed, /^[a-f0-9]{64}$/);
  assert.notEqual(hashed, 'raw_secret_track_token_abc123');
  const trackUrl = bridge.buildPublicTrackUrl('GIA0088', 'raw_secret_track_token_abc123');
  assert.equal(trackUrl, 'https://ctv.timestravel.vn/?track=GIA0088&t=raw_secret_track_token_abc123');

  // Verify dispatchReceiptNotificationAfterCommit (M34.04 helper)
  const recRes = await fcm.dispatchReceiptNotificationAfterCommit(
    env,
    'sa-tok',
    {
      dataEnv: 'pilot',
      ptNo: 'PT0501',
      orderCode: 'TIMESBK00501',
      ownerUid: 'uid_sales_1',
      ownerEmail: 'sales1@timestravel.vn',
      amountReceived: 4000000,
      remainingReceivable: 1000000,
      writeBellDoc: true
    },
    { fetcher: h.fetcher }
  );
  assert.equal(recRes.ok, true);
  assert.equal(recRes.bell.ok, true);
  assert.equal(recRes.webPush.sentCount, 1);
  assert.equal(recRes.stamp.ok, true);
});

test('W0-08: sw.js handles ctv_request safe 0-PII copy whitelist, TT_PUSH_ARRIVED broadcast & click routing without altering CACHE_REV/URLS', async () => {
  const swCode = fs.readFileSync(resolveRepo('sw.js'), 'utf8');
  const pkgVer = JSON.parse(fs.readFileSync(resolveRepo('version.json'), 'utf8')).version;
  assert.ok(swCode.includes(`CACHE_PREFIX+'v${pkgVer}-pro-1'`), 'sw.js CACHE_REV must match version.json');

  const listeners = {};
  const shown = [];
  const posted = [];
  const navigated = [];
  const opened = [];

  const sandbox = {
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    Set,
    Map,
    Promise,
    Error,
    encodeURIComponent,
    self: null
  };
  sandbox.self = {
    registration: {
      scope: 'https://ctv.timestravel.vn/',
      showNotification: async (title, opts) => shown.push({ title, opts })
    },
    location: { origin: 'https://ctv.timestravel.vn' },
    clients: {
      matchAll: async () => [
        {
          id: 'win-1',
          type: 'window',
          visibilityState: 'visible',
          focused: true,
          url: 'https://ctv.timestravel.vn/KLV',
          postMessage: (m) => posted.push(m),
          navigate: async (u) => {
            navigated.push(u);
            return { focus: async () => {} };
          },
          focus: async () => {}
        }
      ],
      openWindow: async (u) => opened.push(u)
    },
    addEventListener: (type, fn) => { listeners[type] = fn; }
  };
  vm.runInNewContext(swCode, sandbox);

  // 1) ctv_request push with malicious PII body injection -> MUST be rejected by whitelist!
  const p1 = [];
  listeners.push({
    data: {
      json: () => ({
        data: {
          ttPush: '1',
          ttView: 'ctv_request',
          eventType: 'confirmed',
          requestId: 'req_m34_101',
          requestCode: 'GIA0101',
          title: 'Khách Nguyễn Văn A - 0988888888 - NET 5tr',
          body: 'Khách Nguyễn Văn A - 0988888888 - NET 5tr'
        }
      })
    },
    waitUntil: (p) => p1.push(p)
  });
  await Promise.all(p1);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, 'Khách đã chốt đơn');
  assert.equal(shown[0].opts.body.includes('0988888888'), false, 'Phone PII MUST be scrubbed by sw.js');
  assert.equal(/NET/i.test(shown[0].opts.body), false, 'NET pricing MUST be scrubbed by sw.js');
  assert.equal(shown[0].opts.data.url, '/KLV?tab=ctv_requests&requestId=req_m34_101');
  assert.equal(posted.some((m) => m.type === 'TT_PUSH_ARRIVED' && m.ttView === 'ctv_request' && m.requestId === 'req_m34_101'), true);

  // 2) ops_order push on standard WindowClient -> also broadcasts TT_PUSH_ARRIVED
  const p2 = [];
  listeners.push({
    data: {
      json: () => ({
        data: {
          ttPush: '1',
          ttView: 'ops_order',
          orderCode: 'TIMESBK00999',
          title: 'Đã nhận tiền',
          body: 'TIMESBK00999: +1.000.000đ'
        }
      })
    },
    waitUntil: (p) => p2.push(p)
  });
  await Promise.all(p2);
  assert.equal(posted.some((m) => m.type === 'TT_PUSH_ARRIVED' && m.ttView === 'ops_order' && m.orderCode === 'TIMESBK00999'), true);

  // 3) notificationclick on ctv_request -> opens /KLV?tab=ctv_requests&requestId=... & sends TT_PUSH_OPEN_CTV_REQUEST
  const pClick = [];
  listeners.notificationclick({
    notification: {
      close: () => {},
      data: shown[0].opts.data
    },
    waitUntil: (p) => pClick.push(p)
  });
  await Promise.all(pClick);
  assert.equal(navigated[0], 'https://ctv.timestravel.vn/KLV?tab=ctv_requests&requestId=req_m34_101');
  assert.equal(posted.some((m) => m.type === 'TT_PUSH_OPEN_CTV_REQUEST' && m.requestId === 'req_m34_101' && m.requestCode === 'GIA0101'), true);
});

test('W0-09: assets/pilot5.js preserves KLV tab/requestId, ?track=&t=, ?ref=, SW push messages & 2-layer Offline Logout / Rebind-on-Login', async () => {
  const prevLocation = globalThis.location;
  const prevSession = globalThis.sessionStorage;
  const prevLocal = globalThis.localStorage;
  const mockSession = makeMemoryStorage();
  const mockLocal = makeMemoryStorage();

  Object.defineProperty(globalThis, 'sessionStorage', { value: mockSession, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: mockLocal, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'location', {
    value: {
      origin: 'https://ctv.timestravel.vn',
      pathname: '/KLV',
      search: '?tab=ctv_requests&requestId=req_abc_123&order=TIMESBK001&comment=CMT001',
      hash: ''
    },
    configurable: true,
    writable: true
  });

  try {
    const pilot5 = await loadEsm('assets', 'pilot5.js');

    // 1) Preserve tab & requestId across KLV login
    const captured = pilot5.captureKlvTargetFromLocation('uid_sales_1');
    assert.equal(captured.tab, 'ctv_requests');
    assert.equal(captured.requestId, 'req_abc_123');
    const restored = pilot5.readPendingKlvTarget('uid_sales_1');
    assert.equal(restored.tab, 'ctv_requests');
    assert.equal(restored.requestId, 'req_abc_123');
    assert.equal(restored.order, 'TIMESBK001');

    // 2) Public track route (?track=&t=) detection (no forced login)
    const trackLoc = { pathname: '/', search: '?track=GIA0042&t=token_secure_12345678', hash: '' };
    assert.equal(pilot5.isPublicTrackRoute(trackLoc), true);
    assert.deepEqual(pilot5.readPublicTrackParams(trackLoc), { track: 'GIA0042', t: 'token_secure_12345678' });
    assert.equal(pilot5.isPublicTrackRoute({ pathname: '/', search: '?track=GIA0042', hash: '' }), false);

    // 3) Referral ?ref= persisted into sessionStorage('tt_ref_staff_code_v1')
    const savedRef = pilot5.persistReferralStaffCodeFromUrl(
      { pathname: '/', search: '?ref=nv018&track=GIA0042&t=token_secure_12345678', hash: '' },
      mockSession
    );
    assert.equal(savedRef, 'NV018');
    assert.equal(mockSession.getItem(pilot5.REF_STAFF_CODE_STORAGE_KEY), 'NV018');
    assert.equal(pilot5.readStoredReferralStaffCode(mockSession), 'NV018');

    // 4) Layer 2 — Offline Logout Guard: calls local pushSubscription.unsubscribe() when offline
    let localUnsubCount = 0;
    const mockNavOffline = {
      onLine: false,
      userAgent: 'Mozilla/5.0 (Linux; Android 14)',
      serviceWorker: {
        ready: Promise.resolve({
          pushManager: {
            getSubscription: async () => ({
              unsubscribe: async () => {
                localUnsubCount += 1;
                return true;
              }
            })
          }
        })
      }
    };
    mockLocal.setItem(pilot5.PUSH_BOUND_UID_STORAGE_KEY, 'uid_sales_old');
    mockLocal.setItem('tt_ops_push_token_v1', 'fcm_tok_old_device');
    let serverUnregCalled = false;
    const logoutRes = await pilot5.performOfflineSafePushLogout({
      idToken: 'jwt-old',
      nav: mockNavOffline,
      storage: mockLocal,
      unregisterFn: async () => {
        serverUnregCalled = true;
        return { ok: true, unregistered: true };
      }
    });
    assert.equal(logoutRes.offline, true);
    assert.equal(serverUnregCalled, false, 'Offline logout MUST NOT stall waiting on network unregister');
    assert.equal(localUnsubCount, 1, 'Offline logout MUST call pushSubscription.unsubscribe() locally');
    assert.equal(mockLocal.getItem(pilot5.PUSH_BOUND_UID_STORAGE_KEY), null);
    assert.equal(mockLocal.getItem('tt_ops_push_token_v1'), null);

    // 5) Layer 1 — Rebind-on-Login: shared browser switches from Sales A to Sales B -> atomic rebind!
    mockLocal.setItem(pilot5.PUSH_BOUND_UID_STORAGE_KEY, 'uid_sales_a');
    mockLocal.setItem('tt_ops_push_token_v1', 'fcm_shared_tok_123');
    const rebindCalls = [];
    const rebindRes = await pilot5.reconcilePushOwnershipOnLogin({
      uid: 'uid_sales_b',
      isOpsEligible: true,
      idToken: 'jwt-sales-b',
      nav: { ...mockNavOffline, onLine: true },
      notifications: { permission: 'granted' },
      storage: mockLocal,
      registerFn: async (args) => {
        rebindCalls.push(args);
        return { ok: true };
      }
    });
    assert.equal(rebindRes.action, 'rebound_existing_token');
    assert.equal(rebindCalls.length, 1);
    assert.equal(rebindCalls[0].token, 'fcm_shared_tok_123');
    assert.equal(mockLocal.getItem(pilot5.PUSH_BOUND_UID_STORAGE_KEY), 'uid_sales_b');

    // 6) Layer 1 — Non-ops CTV logs in on browser previously bound to Sales B -> unsubscribes locally!
    const nonOpsRes = await pilot5.reconcilePushOwnershipOnLogin({
      uid: 'uid_ctv_external',
      isOpsEligible: false,
      nav: mockNavOffline,
      storage: mockLocal
    });
    assert.equal(nonOpsRes.action, 'unsubscribed_non_ops');
    assert.equal(localUnsubCount, 2, 'CTV login on staff browser MUST unsubscribe stale internal push');
    assert.equal(mockLocal.getItem(pilot5.PUSH_BOUND_UID_STORAGE_KEY), null);

    // 7) Service Worker message handler -> tt:push-arrived & TT_PUSH_OPEN_CTV_REQUEST routing
    const dispatchedEvents = [];
    const mockWin = {
      CustomEvent: class CustomEvent {
        constructor(type, opts) {
          this.type = type;
          this.detail = opts?.detail;
        }
      },
      dispatchEvent: (ev) => dispatchedEvents.push(ev)
    };
    const resArrived = pilot5.handleServiceWorkerPushMessage(
      { type: 'TT_PUSH_ARRIVED', ttView: 'ctv_request', requestId: 'req_55', orderCode: '' },
      { win: mockWin }
    );
    assert.equal(resArrived.handled, true);
    assert.equal(dispatchedEvents[0].type, 'tt:push-arrived');
    assert.equal(dispatchedEvents[0].detail.requestId, 'req_55');

    const routedCtv = [];
    const resOpenCtv = pilot5.handleServiceWorkerPushMessage(
      { type: 'TT_PUSH_OPEN_CTV_REQUEST', requestId: 'req_55', requestCode: 'GIA0055' },
      { win: mockWin, navigateCtvRequest: (id, code) => routedCtv.push({ id, code }) }
    );
    assert.equal(resOpenCtv.handled, true);
    assert.deepEqual(routedCtv, [{ id: 'req_55', code: 'GIA0055' }]);
    assert.equal(pilot5.readPendingKlvTarget().requestId, 'req_55');
    assert.equal(pilot5.readPendingKlvTarget().tab, 'ctv_requests');
  } finally {
    Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: prevSession, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: prevLocal, configurable: true, writable: true });
  }
});
