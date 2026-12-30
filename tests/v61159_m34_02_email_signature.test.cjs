'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SHARED_RSA = (() => {
  const kid = 'kid-v61159-m3402';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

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

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
]);
const VALID_PNG_B64 = Buffer.from(VALID_PNG_BYTES).toString('base64');

function makePlatform(edgeAuth) {
  const docs = new Map();
  const r2Store = new Map();
  const kvStore = new Map();
  const gmailSentRaw = [];
  let txSeq = 1;

  const setDoc = (p, d) => docs.set(p, structuredClone(d));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-30T08:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-m3402-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      gmailSentRaw.push(body.raw || '');
      return new Response(JSON.stringify({ id: `gmsg_${gmailSentRaw.length}`, threadId: `gthr_${gmailSentRaw.length}` }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-30T08:00:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relWithQuery = url.slice(prefix.length);
      const [rawRelPath, queryStr = ''] = relWithQuery.split('?');
      const relPath = decodeURIComponent(rawRelPath);
      const segs = relPath.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        if (docs.has(relPath)) return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH' && segs.length === 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body);
        const params = new URLSearchParams(queryStr);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(relPath)) {
          const merged = { ...docs.get(relPath) };
          for (const fp of mask) merged[fp] = parsed[fp];
          docs.set(relPath, merged);
        } else {
          docs.set(relPath, parsed);
        }
        return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ ok: false, error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  const r2Bucket = {
    async put(key, bytes, meta) {
      r2Store.set(key, { bytes: new Uint8Array(bytes), meta });
    },
    async get(key) {
      const rec = r2Store.get(key);
      if (!rec) return null;
      return {
        body: rec.bytes,
        async arrayBuffer() { return rec.bytes.buffer.slice(rec.bytes.byteOffset, rec.bytes.byteOffset + rec.bytes.byteLength); }
      };
    }
  };

  const kv = {
    async get(key) { return kvStore.has(key) ? kvStore.get(key) : null; },
    async put(key, val) { kvStore.set(key, String(val)); }
  };

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'gid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gsec',
    TT_MEDIA_R2: r2Bucket,
    OPS_RATE_KV: kv
  };

  return { docs, r2Store, kvStore, gmailSentRaw, setDoc, getDoc, fetcher, env };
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

function decodeHtmlPartFromMime(rawB64Url) {
  const mime = Buffer.from(rawB64Url, 'base64url').toString('utf8');
  const htmlHeaderIdx = mime.indexOf('Content-Type: text/html; charset="UTF-8"');
  assert.ok(htmlHeaderIdx > 0, 'MIME must contain text/html part');
  const afterHeader = mime.slice(htmlHeaderIdx);
  const bodyStart = afterHeader.indexOf('\r\n\r\n');
  assert.ok(bodyStart > 0);
  const rest = afterHeader.slice(bodyStart + 4);
  const nextBoundary = rest.indexOf('\r\n--');
  const b64Chunk = (nextBoundary >= 0 ? rest.slice(0, nextBoundary) : rest).replace(/\s+/g, '');
  return {
    mime,
    html: Buffer.from(b64Chunk, 'base64').toString('utf8')
  };
}

test('M34.02 [1/6] EmailSignatureSanitizer & opsSchema delegation: preserves Founder 2-col table, border-right: 2px solid #E879AD !important, td bgcolor/width, hr, font, rgb(), underline; blocks XSS/flex/grid/position/url()/data:/svg', async () => {
  const sanitizer = await importEsm('src', 'utils', 'EmailSignatureSanitizer.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.equal(sanitizer.MAX_RAW_SIGNATURE_HTML_CHARS, 60000);
  assert.equal(sanitizer.MAX_CLEAN_SIGNATURE_HTML_CHARS, 32000);
  assert.equal(schema.sanitizeEmailSignatureHtml, sanitizer.sanitizeEmailSignatureHtml, 'opsSchema must delegate directly to shared EmailSignatureSanitizer');

  const founderGmailHtml = [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="540" style="border-collapse: collapse !important; font-family: Arial, Helvetica, sans-serif; display: table;">',
    '  <tbody>',
    '    <tr>',
    '      <td width="130" valign="middle" bgcolor="#FFFFFF" style="padding: 6px 16px 6px 0; border-right: 2px solid #E879AD !important; background-color: rgb(255, 255, 255);">',
    '        <img src="/api/media-img?k=signatures%2FNV001%2Fslot_1.png&v=100" alt="Times Travel" width="110" height="60" border="0" style="display: block; max-width: 110px; height: auto;">',
    '      </td>',
    '      <td valign="middle" style="padding: 6px 0 6px 16px; color: rgb(30, 41, 59);">',
    '        <div><font face="Arial, sans-serif" color="#E879AD" size="4"><b>Lê Mỹ Linh</b></font></div>',
    '        <div>Founder &amp; CEO · Times Travel</div>',
    '        <hr color="#E879AD" size="1" width="100%" style="border: 0; border-top: 1px solid #E879AD !important; margin: 6px 0;">',
    '        <div>W: <a href="https://ctv.timestravel.vn" target="_blank" style="color: #E879AD; text-decoration: underline !important;">https://ctv.timestravel.vn</a></div>',
    '      </td>',
    '    </tr>',
    '  </tbody>',
    '</table>'
  ].join('\n');

  const clean = sanitizer.sanitizeEmailSignatureHtml(founderGmailHtml);
  assert.ok(clean.includes('<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="540"'));
  assert.ok(clean.includes('border-collapse: collapse'));
  assert.ok(clean.includes('border-right: 2px solid #E879AD'), 'Must preserve vertical border and strip !important');
  assert.ok(clean.includes('background-color: rgb(255, 255, 255)'), 'Must preserve rgb() color');
  assert.ok(clean.includes('bgcolor="#FFFFFF"'), 'Must preserve td bgcolor');
  assert.ok(clean.includes('width="130"'), 'Must preserve td width');
  assert.ok(clean.includes('valign="middle"'), 'Must preserve td valign');
  assert.ok(clean.includes('<hr color="#E879AD" size="1" width="100%"'), 'Must preserve <hr> and attributes');
  assert.ok(clean.includes('border-top: 1px solid #E879AD'), 'Must preserve horizontal border-top');
  assert.ok(clean.includes('<font face="Arial, sans-serif" color="#E879AD" size="4">'), 'Must preserve <font>');
  assert.ok(clean.includes('text-decoration: underline'), 'Must preserve link underline');
  assert.ok(clean.includes('rel="noopener noreferrer"'), 'Must enforce rel on target=_blank');
  assert.equal(clean.includes('!important'), false, 'Must strip !important cleanly');

  // Strict security & forbidden layout CSS checks
  const attackHtml = [
    '<div style="display: flex; display: grid; position: fixed; top: 0; background-image: url(https://evil.test/x.png); background: url(javascript:alert(1)); border-left: 2px solid #154033;">',
    '  <script>alert(1)</script>',
    '  <style>body{display:none}</style>',
    '  <svg onload="alert(2)"><rect width="10" height="10"/></svg>',
    '  <iframe src="https://evil.test"></iframe>',
    '  <a href="javascript:alert(3)" onclick="alert(4)">Click</a>',
    '  <img src="data:image/png;base64,iVBORw0KGgo=" alt="DataUri">',
    '  <img src="https://evil.test/x.svg" alt="RemoteSvg">',
    '  <img src="https://mail.google.com/mail/u/0?ui=2&ik=abc&attid=0.1" alt="GmailProxy">',
    '</div>'
  ].join('\n');
  const meta = sanitizer.sanitizeEmailSignatureHtmlWithMeta(attackHtml);
  assert.equal(meta.strippedDataImagesCount, 1);
  assert.equal(meta.googleMailImagesCount, 1);
  assert.ok(meta.html.includes('border-left: 2px solid #154033'));
  assert.equal(/<script|<style|<svg|<iframe/i.test(meta.html), false);
  assert.equal(/on(?:load|click|error)\s*=/i.test(meta.html), false);
  assert.equal(/javascript:|data:|url\s*\(|x\.svg/i.test(meta.html), false);
  assert.equal(/position\s*:|display\s*:\s*(?:inline-)?(?:flex|grid)/i.test(meta.html), false);

  // Exact v6841 Wave 0 [1d] backward-compatibility contract on sanitizeEmailSignatureHtml
  const wave0DirtyHtml = [
    '<div style="font-family: Arial; color: #7A1638; background-image: url(https://evil.test/x.png); position: fixed;">',
    '  <p onclick="alert(1)"><strong>Nguyễn Lan</strong> — <em>Sales</em></p>',
    '  <script>alert("xss")</script>',
    '  <svg onload="alert(2)"><circle r="10"/></svg>',
    '  <a href="javascript:alert(3)" onmouseover="alert(4)">Bad Link</a>',
    '  <a href="https://timestravel.vn" target="_blank">Website</a>',
    '  <img src="cid:tt-sig-1@timestravel.vn" alt="Logo" width="180" height="60" onerror="alert(5)">',
    '  <img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" alt="SVGData">',
    '  <img src="https://evil.test/logo.svg" alt="RemoteSvg">',
    '  <img src="data:image/png;base64,iVBORw0KGgo=" alt="DataPngBlocked">',
    '</div>'
  ].join('\n');
  const wave0Clean = schema.sanitizeEmailSignatureHtml(wave0DirtyHtml);
  assert.ok(wave0Clean.includes('<strong>Nguyễn Lan</strong>'));
  assert.ok(wave0Clean.includes('<em>Sales</em>'));
  assert.ok(wave0Clean.includes('href="https://timestravel.vn"'));
  assert.ok(wave0Clean.includes('src="cid:tt-sig-1@timestravel.vn"'));
  assert.ok(wave0Clean.includes('color: #7A1638'));
  assert.equal(/<script|<svg|on(?:click|load|error|mouseover)\s*=|javascript:|data:|url\s*\(|logo\.svg|position\s*:/i.test(wave0Clean), false);

  // Two-column template generator supports custom accent color (not hardcoded) & underlined links & 0 flex/grid
  const tplPink = sanitizer.buildTwoColSignatureTemplate({
    name: 'Lê Mỹ Linh',
    title: 'Founder',
    phone: '0912 345 678',
    email: 'founder@timestravel.vn',
    website: 'https://ctv.timestravel.vn',
    address: 'Hà Nội',
    accentColor: '#E879AD',
    logoSrc: '/api/media-img?k=signatures%2FNV001%2Fslot_1.png&v=1'
  });
  assert.ok(tplPink.includes('border-right: 2px solid #E879AD'));
  assert.ok(tplPink.includes('text-decoration: underline'));
  assert.ok(tplPink.includes('T:') && tplPink.includes('E:') && tplPink.includes('W:') && tplPink.includes('A:'));
  assert.equal(/display\s*:\s*(?:inline-)?(?:flex|grid)/i.test(tplPink), false);
});

test('M34.02 [2/6] ops-email.js: raw cap 60000 & clean cap 32000, removes extra gray border-top line, replaces BOTH relative & absolute /api/media-img URLs with CID without corruption, enforces anti-IDOR', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth);

  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'pilot_allowlist',
    pilotEmailAllowlist: ['sales1@timestravel.vn', 'founder@timestravel.vn']
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Nguyen Lan', branch: 'HQ', staffId: 'NV010' });
  plat.setDoc('portal_admins/sales2@timestravel.vn', { active: true, staffRole: 'sales', name: 'Tran Minh', branch: 'HQ', staffId: 'NV011' });
  plat.setDoc('ops_staff_profiles/NV010', { staffId: 'NV010', email: 'sales1@timestravel.vn', name: 'Nguyen Lan', active: true });
  plat.setDoc('ops_staff_profiles/NV011', {
    staffId: 'NV011',
    email: 'sales2@timestravel.vn',
    name: 'Tran Minh',
    active: true,
    emailSignature: { enabled: true, html: '<strong>Tran Minh Original</strong>', images: [] }
  });

  const encTok = await gmailAdapter.encryptSecretPayload({ refreshToken: 'rt_1', accessToken: 'at_1', expiresAt: Date.now() + 3600_000 }, plat.env);
  plat.setDoc('ops_mail_credentials/sales1@timestravel.vn', {
    companyEmail: 'sales1@timestravel.vn',
    ownerLoginEmail: 'sales1@timestravel.vn',
    mailboxScope: 'personal',
    status: 'connected',
    active: true,
    encryptedTokens: encTok
  });

  const sales1Jwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });

  const callEmail = async (payload, jwt = sales1Jwt) => {
    const res = await emailMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-email', jwt, payload),
      env: plat.env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // 1. Upload slot 1 & slot 2 logos for NV010
  const up1 = await callEmail({ action: 'upload_signature_image', staffId: 'NV010', slot: 1, mimeType: 'image/png', dataBase64: VALID_PNG_B64 });
  const up2 = await callEmail({ action: 'upload_signature_image', staffId: 'NV010', slot: 2, mimeType: 'image/png', dataBase64: VALID_PNG_B64 });
  assert.equal(up1.status, 200);
  assert.equal(up2.status, 200);

  // 2. Raw cap > 24000 (e.g. 38000 with Gmail/Word comments stripped down to < 32000) MUST SUCCEED
  const bigCommentPrefix = `<!-- ${'x'.repeat(35000)} -->`;
  const sigWithAbsoluteAndRelativeCid = [
    bigCommentPrefix,
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0">',
    '  <tr>',
    '    <td style="border-right: 2px solid #E879AD !important; padding-right: 14px;">',
    '      <img src="https://ctv.timestravel.vn/api/media-img?v=999&amp;k=signatures%2FNV010%2Fslot_1.png" alt="Logo 1" width="110">',
    '    </td>',
    '    <td style="padding-left: 14px;">',
    '      <strong>Nguyen Lan</strong>',
    '      <img src="/api/media-img?k=signatures%2FNV010%2Fslot_2.png&v=12345" alt="Logo 2" width="100">',
    '    </td>',
    '  </tr>',
    '</table>'
  ].join('');
  assert.ok(sigWithAbsoluteAndRelativeCid.length > 35000 && sigWithAbsoluteAndRelativeCid.length < 60000);

  const saveOk = await callEmail({
    action: 'save_email_signature',
    staffId: 'NV010',
    enabled: true,
    html: sigWithAbsoluteAndRelativeCid,
    images: [
      { slot: 1, r2Key: 'signatures/NV010/slot_1.png', mimeType: 'image/png', alt: 'Logo 1' },
      { slot: 2, r2Key: 'signatures/NV010/slot_2.png', mimeType: 'image/png', alt: 'Logo 2' }
    ]
  });
  assert.equal(saveOk.status, 200);
  assert.ok(saveOk.body.signature.html.includes('border-right: 2px solid #E879AD'));
  assert.equal(saveOk.body.signature.html.includes('!important'), false);

  // 3. Raw > 60000 rejected 400; Clean > 32000 (even if raw <= 60000) rejected 400
  const rawTooLong = await callEmail({ action: 'save_email_signature', staffId: 'NV010', html: `<p>${'a'.repeat(60001)}</p>`, images: [] });
  assert.equal(rawTooLong.status, 400);
  assert.equal(rawTooLong.body.error, 'SIGNATURE_HTML_TOO_LONG');

  const cleanTooLong = await callEmail({ action: 'save_email_signature', staffId: 'NV010', html: `<p>${'b'.repeat(33000)}</p>`, images: [] });
  assert.equal(cleanTooLong.status, 400);
  assert.equal(cleanTooLong.body.error, 'SIGNATURE_HTML_TOO_LONG');

  // 4. Anti-IDOR: NV010 cannot overwrite NV011, and NV011 signature remains untouched
  const idorSave = await callEmail({ action: 'save_email_signature', staffId: 'NV011', html: '<p>Hacked</p>', images: [] });
  assert.equal(idorSave.status, 403);
  assert.equal(plat.getDoc('ops_staff_profiles/NV011').emailSignature.html, '<strong>Tran Minh Original</strong>');

  // 5. Send test email -> verify CID replacement for BOTH absolute & relative URLs, NO corrupted URL, NO duplicate <img>, NO gray border-top line!
  const testSend = await callEmail({ action: 'send_test_signature_email', staffId: 'NV010', to: 'sales1@timestravel.vn' });
  assert.equal(testSend.status, 200);
  assert.equal(testSend.body.signatureApplied, true);
  assert.equal(testSend.body.inlineImageCount, 2);

  const { html: decodedHtml } = decodeHtmlPartFromMime(plat.gmailSentRaw[0]);
  assert.ok(decodedHtml.includes('data-tt-sig="v1"'), 'Must keep data-tt-sig marker');
  assert.ok(decodedHtml.includes('<!-- tt-sig-v1 -->'), 'Must keep tt-sig-v1 marker');
  assert.ok(decodedHtml.includes('style="margin-top:16px;"'), 'Wrapper must keep margin-top:16px only');
  assert.equal(decodedHtml.includes('border-top:1px solid #e2e8f0'), false, 'Must remove extra gray border-top line');
  assert.ok(decodedHtml.includes('src="cid:tt-sig-1@timestravel.vn"'), 'Absolute URL must cleanly become cid:tt-sig-1@timestravel.vn');
  assert.ok(decodedHtml.includes('src="cid:tt-sig-2@timestravel.vn"'), 'Relative URL must cleanly become cid:tt-sig-2@timestravel.vn');
  assert.equal(decodedHtml.includes('/api/media-img'), false, 'Must not leave broken or half-replaced /api/media-img URLs');
  assert.equal((decodedHtml.match(/<img\b/gi) || []).length, 2, 'Must NOT duplicate inline signature images');
  assert.ok(decodedHtml.includes('border-right: 2px solid #E879AD'), 'Vertical pink border must survive into final sent email HTML');
});

test('M34.02 [3/6] OpsEmailSignatureView DOM: paste preserves HTML & warns data:/mail.google.com, raw HTML panel, 2-col custom accent, sizeSel, underline link, r2Key dedupe & post-save editor sync', async () => {
  const sigMod = await importEsm('src', 'views', 'ops', 'OpsEmailSignatureView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.window = win;
  globalThis.document = win.document;
  const doc = win.document;

  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const savedPayloads = [];
    const dispose = sigMod.mountOpsEmailSignatureView(host, {
      doc,
      window: win,
      actor: { email: 'founder@timestravel.vn', name: 'Lê Mỹ Linh', title: 'Founder', phone: '0912345678', staffId: 'NV001', staffRole: 'super_admin' },
      client: {
        getEmailSignature: async () => ({
          ok: true,
          staffId: 'NV001',
          signature: {
            enabled: true,
            // HTML has older ?v=111 query string while image metadata has newer ?v=999 -> MUST NOT duplicate in preview!
            html: '<table><tr><td style="border-right: 2px solid #E879AD;"><img src="/api/media-img?k=signatures%2FNV001%2Fslot_1.png&v=111" alt="Logo"></td><td><strong>Lê Mỹ Linh</strong></td></tr></table>',
            images: [{
              slot: 1,
              r2Key: 'signatures/NV001/slot_1.png',
              cid: 'tt-sig-1@timestravel.vn',
              alt: 'Logo',
              previewUrl: '/api/media-img?k=signatures%2FNV001%2Fslot_1.png&v=999'
            }]
          }
        }),
        saveEmailSignature: async (p) => {
          savedPayloads.push(p);
          return {
            ok: true,
            signature: {
              ...p,
              html: `${p.html}<!-- server-normalized -->`
            }
          };
        }
      },
      onToast: () => {}
    });
    await sleep(50);

    const editor = host.querySelector('[data-sig-editor="true"]');
    const preview = host.querySelector('[data-sig-preview="true"]');
    assert.equal(preview.querySelectorAll('img').length, 1, 'Preview must dedupe logo by r2Key even when ?v= timestamp differs');

    // 1. Paste handler: preserves Gmail table & warns on data: + mail.google.com images
    const pasteEv = new win.Event('paste', { bubbles: true, cancelable: true });
    pasteEv.clipboardData = {
      getData(type) {
        if (type === 'text/html') {
          return '<table><tr><td style="border-right: 2px solid #E879AD !important;"><img src="data:image/png;base64,AAAA"><img src="https://mail.google.com/mail/u/0?attid=0.1"></td><td><script>alert(1)</script><b>Founder</b></td></tr></table>';
        }
        return '';
      }
    };
    editor.dispatchEvent(pasteEv);
    await sleep(20);
    assert.ok(editor.innerHTML.includes('border-right: 2px solid #E879AD'), 'Paste must keep Gmail border-right');
    assert.equal(/<script|data:image/i.test(editor.innerHTML), false, 'Paste must strip script & data:image');
    const feedback = host.querySelector('.ops-alert');
    assert.ok(feedback && !feedback.hidden);
    assert.ok(feedback.textContent.includes('data:'), 'Must warn about stripped data: image');
    assert.ok(feedback.textContent.includes('mail.google.com'), 'Must warn about mail.google.com proxy image');

    // 2. 2-column template with custom accent color (not hardcoded)
    const accentInp = host.querySelector('[data-sig-tool="accentColor"]');
    accentInp.value = '#154033';
    host.querySelector('[data-sig-tool="apply-two-col-template"]').click();
    await sleep(20);
    assert.ok(editor.innerHTML.includes('border-right: 2px solid #154033') || editor.innerHTML.includes('rgb(21, 64, 51)'), '2-col template must use selected accent color');
    assert.ok(editor.innerHTML.includes('text-decoration: underline'), '2-col template links must have underline');

    // 3. sizeSel updates HTML inside editor (persists across save)
    const sizeSel = host.querySelector('[data-sig-tool="fontSize"]');
    sizeSel.value = '16px';
    sizeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(20);
    assert.ok(editor.innerHTML.includes('font-size: 16px'), 'sizeSel must write font-size into editor HTML');

    // 3b. Chèn link generates anchor with text-decoration: underline
    host.querySelector('[data-sig-tool="createLink"]').click();
    const linkUrlInp = host.querySelector('input[type="url"]');
    linkUrlInp.value = 'https://ctv.timestravel.vn';
    const linkApplyBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Chèn');
    linkApplyBtn.click();
    await sleep(20);
    assert.ok(editor.innerHTML.includes('href="https://ctv.timestravel.vn"'));
    assert.ok(editor.innerHTML.includes('text-decoration: underline'), 'Inserted link must keep underline');

    // 4. Raw HTML source toggle & apply
    host.querySelector('[data-sig-tool="toggle-html"]').click();
    const htmlArea = host.querySelector('[data-sig-html-source="true"]');
    assert.equal(host.querySelector('[data-sig-html-panel="true"]').hidden, false);
    htmlArea.value = '<table><tr><td style="border-right: 2px solid #E879AD !important;">Logo</td><td><a href="https://ctv.timestravel.vn" style="text-decoration: underline;">Web</a></td></tr></table>';
    host.querySelector('[data-sig-action="apply-html"]').click();
    await sleep(20);
    assert.ok(editor.innerHTML.includes('border-right: 2px solid #E879AD'));

    // 5. Save syncs editorEl.innerHTML from server response
    host.querySelector('[data-sig-action="save"]').click();
    await sleep(40);
    assert.equal(savedPayloads.length, 1);
    assert.ok(savedPayloads[0].html.includes('border-right: 2px solid #E879AD'));
    assert.equal(editor.innerHTML.includes('server-normalized'), false, 'Sanitizer strips HTML comments on sync');
    assert.ok(editor.innerHTML.includes('border-right: 2px solid #E879AD'));

    dispose();
  } finally {
    win.close();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('M34.02 [4/6] OpsEmailPreviewView DOM: renders sanitized HTML signature preview on BOTH Tab Gửi NCC and Tab Gửi khách', async () => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.window = win;
  globalThis.document = win.document;
  const doc = win.document;

  const sampleSigHtml = '<table><tr><td style="border-right: 2px solid #E879AD !important;">LOGO</td><td><strong>Lê Mỹ Linh</strong><script>alert(1)</script></td></tr></table>';

  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const dispose = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      window: win,
      actor: { email: 'founder@timestravel.vn', staffId: 'NV001', staffRole: 'super_admin' },
      bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } },
      client: {
        previewBookingEmail: async () => ({
          ok: true,
          to: 'ks@hotel.vn',
          cc: [],
          subject: 'KS | TIMESBK99',
          bodyText: 'Dear Team,',
          emailPurpose: 'room_inquiry',
          guestRepName: 'Nguyen Van A',
          hasSalesSignature: true,
          salesSignatureHtml: sampleSigHtml
        }),
        previewCustomerEmail: async () => ({
          ok: true,
          orderCode: 'TIMESBK99',
          to: 'khach@example.com',
          subject: 'TIMES TRAVEL | TIMESBK99',
          bodyText: 'Kính gửi Quý khách,',
          hasSalesSignature: true,
          salesSignatureHtml: sampleSigHtml
        }),
        getOrderDetail: async () => ({
          order: { orderCode: 'TIMESBK99', guestRepName: 'Nguyen Van A', totalReceivable: 3000000, remainingReceivable: 3000000, pricingStatus: 'COMPLETE' },
          items: [{ itemId: 'i1', supplierName: 'Sheraton' }]
        })
      },
      onToast: () => {},
      onOpenOrderDetail: () => {}
    }, { orderCode: 'TIMESBK99', itemId: 'i1', totalReceivable: 3000000, remainingReceivable: 3000000 });
    await sleep(70);

    // Tab Gửi NCC signature preview
    const nccSigPreview = host.querySelector('[data-sales-sig-notice="true"] [data-sales-sig-preview="true"]');
    assert.ok(nccSigPreview, 'Tab Gửi NCC must render sanitized salesSignatureHtml preview');
    assert.ok(nccSigPreview.innerHTML.includes('border-right: 2px solid #E879AD'));
    assert.ok(nccSigPreview.innerHTML.includes('Lê Mỹ Linh'));
    assert.equal(/<script/i.test(nccSigPreview.innerHTML), false, 'Preview must sanitize XSS');

    // Switch to Tab Gửi khách
    host.querySelector('[data-email-tab="customer"]').click();
    await sleep(60);
    const custSigPreview = host.querySelector('[data-customer-sig-notice="true"] [data-sales-sig-preview="true"]');
    assert.ok(custSigPreview, 'Tab Gửi khách must render sanitized salesSignatureHtml preview');
    assert.ok(custSigPreview.innerHTML.includes('border-right: 2px solid #E879AD'));
    assert.ok(custSigPreview.innerHTML.includes('Lê Mỹ Linh'));
    assert.equal(/<script/i.test(custSigPreview.innerHTML), false);

    dispose();
  } finally {
    win.close();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('M34.02 [5/6] CSS contract: ops-quick-v9.css sets overflow-x auto on .ops-sig-editor & .ops-sig-preview-frame and preserves inline borders & link underlines', () => {
  const css = read('assets/ops-quick-v9.css');
  assert.match(css, /\.ops-sig-editor\s*\{[\s\S]*?overflow-x:\s*auto;/);
  assert.match(css, /\.ops-sig-preview-frame\s*\{[\s\S]*?overflow-x:\s*auto;/);
  assert.match(css, /\.ops-sig-editor\s+a,\s*\.ops-sig-preview-frame\s+a\s*\{[\s\S]*?text-decoration:\s*underline;/);
  // Must NOT strip inline borders on table cells inside signature editor/preview
  assert.equal(/\.ops-sig-(?:editor|preview-frame)\s+td\s*\{[^}]*border\s*:\s*0/i.test(css), false);
});

test('M34.02 [6/6] Hygiene: Zero Emoji & Zero External CDN across all M34.02 owned production files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const files = [
    'src/utils/EmailSignatureSanitizer.js',
    'functions/_lib/opsSchema.js',
    'functions/api/ops-email.js',
    'src/views/ops/OpsEmailSignatureView.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'assets/ops-quick-v9.css'
  ];
  for (const rel of files) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `${rel} must contain 0 Emoji`);
    assert.equal(cdnRe.test(src), false, `${rel} must contain 0 External CDN`);
  }
});
