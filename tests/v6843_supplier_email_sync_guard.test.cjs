'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6843-email-guard') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk, sheetHook) {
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
      updateTime: '2026-12-25T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-email-guard-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      return sheetHook({ method, url });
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
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          const prev = docs.get(rel) || {};
          const mask = w.updateMask?.fieldPaths;
          if (Array.isArray(mask) && mask.length > 0) {
            const merged = { ...prev };
            for (const f of mask) {
              if (Object.prototype.hasOwnProperty.call(parsed, f)) merged[f] = parsed[f];
            }
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const idx = url.indexOf(prefix);
    if (idx !== -1) {
      const rest = url.slice(idx + prefix.length).split('?')[0];
      const parts = rest.split('/');
      if (method === 'GET' && parts.length === 1) {
        const col = parts[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && parts.length === 2) {
        const key = `${parts[0]}/${decodeURIComponent(parts[1])}`;
        if (!docs.has(key)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(key, docs.get(key))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { setDoc, getDoc, fetcher };
}

test('v6.8.43 [Email NCC Guard 1/2]: HTTP 403 returns exact serviceAccountEmail hint for admin sharing', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, () => new Response(
    JSON.stringify({ error: { code: 403, message: 'The caller does not have permission' } }),
    { status: 403 }
  ));
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
  plat.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', name: 'Founder' });
  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', isSuperAdmin: true });

  const res = await supMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn' },
      body: JSON.stringify({ action: 'sync_supplier_emails_from_sheet', dryRun: true })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.error, 'SHEETS_READ_FAILED');
  assert.equal(body.upstreamStatus, 403);
  assert.equal(body.serviceAccountEmail, 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com');
  assert.ok(body.message.includes('tt-edge-auth@timestravelctv.iam.gserviceaccount.com'));
});

test('v6.8.43 [Email NCC Guard 2/2]: sync_supplier_emails_from_sheet NEVER overwrites manually verified emails', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, () => new Response(
    JSON.stringify({
      values: [
        ['', 'BLISS HỘI AN', 'Khách sạn', 'Hội An', 'sheet-other@blisshoian.com', 'sheetcc@blisshoian.com', 'Đã xác minh', 'TTKS-0137', 'fid_manual_01'],
        ['', 'SHERATON ĐÀ NẴNG', 'Khách sạn', 'Đà Nẵng', 'danang.reservations@sheraton.com', 'cc@sheraton.com', 'Đã xác minh', 'TTKS-0101', 'fid_sheet_02']
      ]
    }),
    { status: 200 }
  ));
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
  plat.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', name: 'Founder' });
  plat.setDoc('ops_suppliers/KS001', {
    supplierCode: 'KS001',
    name: 'BLISS HỘI AN',
    facilityId: 'fid_manual_01',
    bookingEmail: 'manual-verified@blisshoian.com',
    bookingCcEmails: ['vip-manual@blisshoian.com'],
    emailVerified: true,
    emailVerifiedManual: true,
    emailVerifiedBy: 'book.timestravel@gmail.com',
    emailImportSource: 'manual',
    emailVerifiedStatus: 'Đã xác minh'
  });
  plat.setDoc('ops_suppliers/KS002', {
    supplierCode: 'KS002',
    name: 'SHERATON ĐÀ NẴNG',
    facilityId: 'fid_sheet_02',
    bookingEmail: '',
    bookingCcEmails: [],
    emailVerified: false
  });
  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', isSuperAdmin: true });

  const res = await supMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn' },
      body: JSON.stringify({ action: 'sync_supplier_emails_from_sheet', dryRun: false })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.matchedCount, 2);
  assert.equal(body.preservedManualVerifiedCount, 1);
  assert.deepEqual(body.preservedManualVerifiedCodes, ['KS001']);

  // KS001 manual verified email MUST remain untouched, while ttksId was backfilled safely
  const ks001 = plat.getDoc('ops_suppliers/KS001');
  assert.equal(ks001.bookingEmail, 'manual-verified@blisshoian.com');
  assert.deepEqual(ks001.bookingCcEmails, ['vip-manual@blisshoian.com']);
  assert.equal(ks001.emailVerified, true);
  assert.equal(ks001.ttksId, 'TTKS-0137');

  // KS002 (no manual email) MUST be populated from Sheet
  const ks002 = plat.getDoc('ops_suppliers/KS002');
  assert.equal(ks002.bookingEmail, 'danang.reservations@sheraton.com');
  assert.deepEqual(ks002.bookingCcEmails, ['cc@sheraton.com']);
  assert.equal(ks002.emailVerified, true);
});
