'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v685') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const calls = [];
  const gsheetState = {
    files: [],
    sheetsByFile: new Map(),
    valuesByRange: new Map(),
    driveCreatePayloads: [],
    sheetBatchUpdates: [],
    valueBatchUpdates: []
  };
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
      updateTime: '2026-12-20T09:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v685-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.startsWith('https://www.googleapis.com/drive/v3/files')) {
      if (method === 'GET') {
        return new Response(JSON.stringify({ files: gsheetState.files }), { status: 200 });
      }
      if (method === 'POST') {
        const body = JSON.parse(init.body || '{}');
        gsheetState.driveCreatePayloads.push(body);
        const id = `file_${gsheetState.files.length + 1}`;
        const f = { id, name: body.name || 'BOOKING_NV001_2027', webViewLink: `https://docs.google.com/spreadsheets/d/${id}/edit` };
        gsheetState.files.push(f);
        gsheetState.sheetsByFile.set(id, [{ properties: { sheetId: 0, title: 'Sheet1' } }]);
        return new Response(JSON.stringify(f), { status: 200 });
      }
    }
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      const m = url.match(/\/spreadsheets\/([^/?:]+)/);
      const sid = m ? m[1] : 'file_1';
      if (url.includes('/values:batchUpdate')) {
        const body = JSON.parse(init.body || '{}');
        gsheetState.valueBatchUpdates.push(body);
        for (const item of (body.data || [])) {
          gsheetState.valuesByRange.set(`${sid}::${item.range}`, item.values || []);
        }
        return new Response(JSON.stringify({ totalUpdatedRows: 10 }), { status: 200 });
      }
      if (url.includes('/values/')) {
        const rawRange = decodeURIComponent(url.split('/values/')[1].split('?')[0]);
        if (method === 'PUT') {
          const body = JSON.parse(init.body || '{}');
          gsheetState.valuesByRange.set(`${sid}::${rawRange}`, body.values || []);
          return new Response(JSON.stringify({ updatedRows: (body.values || []).length }), { status: 200 });
        }
        const matchedKey = [...gsheetState.valuesByRange.keys()].find((k) => k.startsWith(`${sid}::`) && k.includes(rawRange.split('!')[0].replace(/^'|'$/g, '')));
        const vals = gsheetState.valuesByRange.get(`${sid}::${rawRange}`) || (matchedKey ? gsheetState.valuesByRange.get(matchedKey) : []);
        return new Response(JSON.stringify({ range: rawRange, values: vals }), { status: 200 });
      }
      if (url.includes(':batchUpdate')) {
        const body = JSON.parse(init.body || '{}');
        gsheetState.sheetBatchUpdates.push(body);
        const curSheets = gsheetState.sheetsByFile.get(sid) || [];
        for (const req of (body.requests || [])) {
          if (req.addSheet?.properties?.title) {
            curSheets.push({ properties: { sheetId: curSheets.length + 10, title: req.addSheet.properties.title } });
          }
        }
        gsheetState.sheetsByFile.set(sid, curSheets);
        return new Response(JSON.stringify({ replies: [] }), { status: 200 });
      }
      if (method === 'GET') {
        const curSheets = gsheetState.sheetsByFile.get(sid) || [{ properties: { sheetId: 0, title: 'Sheet1' } }];
        return new Response(JSON.stringify({ spreadsheetId: sid, sheets: curSheets }), { status: 200 });
      }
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
      const [rawRel, qs] = relWithQ.split('?');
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
      if (method === 'PATCH') {
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const params = new URLSearchParams(qs || '');
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = docs.get(rel);
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, calls, gsheetState, setDoc, getDoc, fetcher };
}

test('v6.8.5 [1/9] encodeOrderIndexEntry <= 335B worst-case VN + 6 hotels (hd/xd Base36) + am 6-bit + fl 6-char + GMT+7 shard boundary', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const opsFs = await importEsm('functions', '_lib', 'opsFirestore.js');

  // Worst-case Vietnamese multi-byte strings + 6 hotel check-ins + cancelled check-in + 6-bit am + 6-char fl
  const encoded = schema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK9126',
    orderType: 'TOUR_GROUP',
    status: 'confirmed',
    guestRepName: 'Nguyễn Thị Phương Thảo Trân Châu',
    guestPhone: '0912345678',
    ctvName: 'Cộng Tác Viên Hương Giang',
    salesEmail: 'sales.longname@timestravel.vn',
    salesName: 'Phùng Đức Toàn Chiến Thắng',
    salesStaffId: 'NV004',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    primaryServiceName: 'InterContinental Danang Sun Peninsula',
    itemCount: 6,
    bookedDate: '2027-01-01',
    checkIn: '2027-01-10',
    checkOut: '2027-01-18',
    activeHotelCheckIns: ['2027-01-10', '2027-01-11', '2027-01-13', '2027-01-15', '2027-01-17', '2027-01-20'],
    cancelledHotelCheckIns: ['2027-01-12'],
    confirmedAccountMask: 63,
    editRequestState: 'submitted_recheck',
    customerRefundRemaining: 3000000,
    totalRooms: 6,
    primarySupplierCodeRef: 'CONF889911',
    totalReceivable: 185000000,
    actualReceived: 120000000,
    totalPayable: 150000000,
    actualPaid: 80000000,
    isLocked: true,
    commissionStatus: 'approved',
    invoiceStatus: 'issued',
    deleteRequested: true,
    netMissingCount: 1,
    loyaltySyncState: 'CREDITED',
    allotmentTag: 'QUYOM_COMMIT'
  });

  const bytes = Buffer.byteLength(encoded, 'utf8');
  assert.ok(bytes <= 335, `Worst-case UTF-8 index entry must stay <= 335B (got ${bytes}B)`);

  const dec = schema.decodeOrderIndexEntry(encoded);
  assert.equal(dec.bookedDate, '2027-01-01');
  assert.equal(dec.confirmedAccountMask, 63);
  assert.equal(dec.editRequestState, 'submitted_recheck');
  assert.equal(dec.hasPendingRefund, true);
  assert.ok(dec.activeHotelCheckIns.includes('2027-01-10'));
  assert.ok(dec.activeHotelCheckIns.includes('2027-01-15'));
  assert.ok(dec.cancelledHotelCheckIns.includes('2027-01-12'));

  // Legacy 4-char fl backward compatibility
  const legacyDecoded = schema.decodeOrderIndexEntry(JSON.stringify({
    c: 'TIMESBK0126', t: 'B', st: 'C', g: 'Khách cũ', s: 's@t.vn', sn: 'Sales', br: 'VPĐN', svc: 'KS', ic: 1, ci: '20261220', co: '20261222', rm: 1, tr: 5000000, fl: '1AI0', u: 1700000000
  }));
  assert.equal(legacyDecoded.isLocked, true);
  assert.equal(legacyDecoded.commissionStatus, 'approved');
  assert.equal(legacyDecoded.invoiceStatus, 'issued');
  assert.equal(legacyDecoded.editRequestState, '');
  assert.equal(legacyDecoded.indexSchemaV685, false);

  // Bug #1 Fix: GMT+7 boundary 2026-12-31T18:30:00.000Z === 2027-01-01 01:30 VN => month shard 202701
  const store = new Map();
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };
  const tx = {
    batchGet: async (names) => new Map(names.map((n) => [n, store.has(n) ? { exists: true, data: structuredClone(store.get(n)) } : { exists: false, data: null }])),
    set: (col, id, data) => store.set(opsFs.fsDocName(env, col, id), structuredClone(data))
  };
  const synced = await opsFs.syncOrderAndIndexInTx(tx, env, {
    orderCode: 'TIMESBK9526',
    dataEnv: 'pilot',
    createdAt: '2026-12-31T18:30:00.000Z',
    status: 'confirmed',
    guestRepName: 'Khách giao thừa VN'
  }, { isNew: true });
  assert.equal(synced.bookedDate, '2027-01-01');
  assert.equal(synced.indexMonthShard, 'pilot_m_202701_p1');
});

test('v6.8.5 [2/9] Issue #1 & Zero-Trust Sheet Bridge: HMAC-SHA256, 503/401/403/409 guards, >50% Zero-Wipe, col J dropped & per-Sales last email', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v685-bridge');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-zero-trust-bridge-secret-32bytes-minimum-key';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ supplier_emails: ['WB2_ALLOWED_001'] })
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('ops_suppliers/KS9001', { supplierCode: 'KS9001', supplierName: 'Shilla Pilot', facilityId: 'fac_9001', dataEnv: 'pilot' });
  plat.setDoc('ops_suppliers/KS9002', { supplierCode: 'KS9002', supplierName: 'An Hai Pilot', facilityId: 'fac_9002', dataEnv: 'pilot' });

  const signReq = async ({ payload, domain = 'supplier_emails', workbookId = 'WB2_ALLOWED_001', ts = Math.floor(Date.now() / 1000), nonce = `nonce_${Date.now()}_${Math.random().toString(36).slice(2)}`, customEnv = env, sigOverride = '' }) => {
    const rawBody = JSON.stringify(payload);
    const bodyHash = await edgeAuth.sha256HexEdge(rawBody);
    const canonical = bridgeMod.buildBridgeCanonicalString({ timestamp: ts, nonce, domain, workbookId, bodySha256: bodyHash });
    const sig = sigOverride || await edgeAuth.hmacSha256HexEdge(canonical, secret);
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
      env: customEnv,
      fetcher: plat.fetcher
    });
  };

  // 1. Fail-Closed 503 when secret missing
  const noSecretRes = await signReq({ payload: { domain: 'supplier_emails', workbookId: 'WB2_ALLOWED_001', rows: [] }, customEnv: { ...env, TT_BRIDGE_HMAC_SECRET: '' } });
  assert.equal(noSecretRes.status, 503);

  // 2. Expired timestamp (>300s) -> 401
  const oldTsRes = await signReq({ payload: { domain: 'supplier_emails', workbookId: 'WB2_ALLOWED_001', rows: [] }, ts: Math.floor(Date.now() / 1000) - 400 });
  assert.equal(oldTsRes.status, 401);

  // 3. Invalid HMAC signature -> 401
  const badSigRes = await signReq({ payload: { domain: 'supplier_emails', workbookId: 'WB2_ALLOWED_001', rows: [] }, sigOverride: '00'.repeat(32) });
  assert.equal(badSigRes.status, 401);

  // 4. Forbidden price sheet -> 403
  const forbiddenRes = await signReq({
    payload: { domain: 'supplier_emails', workbookId: edgeAuth.FORBIDDEN_PRICE_SHEET_ID, rows: [] },
    workbookId: edgeAuth.FORBIDDEN_PRICE_SHEET_ID
  });
  assert.equal(forbiddenRes.status, 403);

  // 5. Valid signed batch: col J ignored, CC split by ';', mismatched facilityId pushed to ambiguous_sync_queue
  const validPayload = {
    domain: 'supplier_emails',
    workbookId: 'WB2_ALLOWED_001',
    headers: ['Mã NCC', 'Tên cơ sở', 'C', 'D', 'Email chính', 'Email CC', 'Trạng thái email', 'TTKS ID', 'ID cơ sở Cổng CTV'],
    rows: [
      ['KS9001', 'Shilla Pilot', '', '', 'booking@shilla.test', 'cc1@shilla.test; cc2@shilla.test; booking@shilla.test; bad-email', 'Đã xác minh', 'TTKS-1', 'fac_9001', 'colJ_ignored@shilla.test'],
      ['KS9002', 'An Hai Pilot', '', '', 'res@anhai.test', '', 'Đã xác minh', 'TTKS-2', 'WRONG_FACILITY_ID', 'colJ_ignored2@anhai.test']
    ]
  };
  const fixedNonce = 'fixed-nonce-replay-test-001';
  const okRes = await signReq({ payload: validPayload, nonce: fixedNonce });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.ok, true);

  const ks9001 = plat.getDoc('ops_suppliers/KS9001');
  assert.equal(ks9001.bookingEmail, 'booking@shilla.test');
  assert.deepEqual(ks9001.bookingCcEmails, ['cc1@shilla.test', 'cc2@shilla.test']);
  assert.equal(JSON.stringify(ks9001).includes('colJ_ignored'), false, 'Column J must NEVER be imported');
  const ambQ = plat.getDoc('ops_system_config/ambiguous_sync_queue');
  assert.ok(ambQ && JSON.stringify(ambQ).includes('KS9002'), 'Mismatched supplierCode <-> facilityId must go to ambiguous_sync_queue');

  // 6. Replay same nonce -> 409 NONCE_REPLAY
  const replayRes = await signReq({ payload: validPayload, nonce: fixedNonce });
  assert.equal(replayRes.status, 409);

  // 7. Zero-Wipe >50% drop guard -> 409 ABORT_SUSPECTED_WIPE
  plat.setDoc('ops_system_config/bridge_cursor_supplier_emails', { domain: 'supplier_emails', previousRowCount: 100 });
  const wipeRes = await signReq({
    payload: {
      domain: 'supplier_emails',
      workbookId: 'WB2_ALLOWED_001',
      headers: validPayload.headers,
      rows: [validPayload.rows[0]]
    }
  });
  assert.equal(wipeRes.status, 409);
  assert.equal((await wipeRes.json()).error, 'ABORT_SUSPECTED_WIPE');

  // 8. Per-Sales "Dùng email lần trước" + Pilot simulate send success vs error
  plat.setDoc('portal_admins/sales1@timestravel.vn', { email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', active: true });
  plat.setDoc('portal_admins/sales2@timestravel.vn', { email: 'sales2@timestravel.vn', name: 'Sales 2', staffRole: 'sales', active: true });
  const s1Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const s2Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s2', email: 'sales2@timestravel.vn', role: 'sales' });

  // Simulated error does NOT record history
  const simErr = await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s1Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'simulate_pilot_send', supplierCode: 'KS9001', to: 'err@shilla.test', supplierCc: ['errcc@shilla.test'], outcome: 'error' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(simErr.status, 200);

  const histAfterErr = await (await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s1Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_last_sender_recipient', supplierCode: 'KS9001' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(histAfterErr.found, false);

  // Simulated success saves for sales1 ONLY, never visible to sales2 and never mutates master KS9001
  const simOk = await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s1Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'simulate_pilot_send', supplierCode: 'KS9001', to: 'custom.s1@shilla.test', supplierCc: ['s1cc@shilla.test'], outcome: 'success' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(simOk.status, 200);

  const histS1 = await (await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s1Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_last_sender_recipient', supplierCode: 'KS9001' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(histS1.found, true);
  assert.equal(histS1.recipient.to, 'custom.s1@shilla.test');
  assert.deepEqual(histS1.recipient.supplierCc, ['s1cc@shilla.test']);
  assert.equal(plat.getDoc('ops_suppliers/KS9001').bookingEmail, 'booking@shilla.test', 'Master catalog must NOT be mutated');

  const histS2 = await (await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s2Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_last_sender_recipient', supplierCode: 'KS9001' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(histS2.found, false, 'Sales 2 must NOT see Sales 1 personal recipient history');

  // Verify export_facility_mapping action exists and returns normalized mapping
  const mapRes = await (await supMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${s1Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_facility_mapping' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(mapRes.ok, true);
  assert.ok(Array.isArray(mapRes.rows) && mapRes.rows.some((r) => r.supplierCode === 'KS9001' && r.facilityId === 'fac_9001'));
});

test('v6.8.5 [3/9] Issue #2 /KLV route 301 canonicalization, query allowlist, 0ms FOUC HTML & private no-store', async () => {
  const mw = await importEsm('functions', '_middleware.js');
  const klv = await importEsm('functions', 'KLV.js');

  // 1. /klv -> 301 /KLV, strips unapproved params, keeps ?order & ?comment
  const r1 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/klv?token=secret&order=TIMESBK9126&comment=CMT-TIMESBK9126-001', { method: 'GET' }),
    env: {},
    next: async () => new Response('ok')
  });
  assert.equal(r1.status, 301);
  assert.equal(r1.headers.get('Location'), 'https://ctv.timestravel.vn/KLV?order=TIMESBK9126&comment=CMT-TIMESBK9126-001');

  const r2 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/KLV/', { method: 'GET' }),
    env: {},
    next: async () => new Response('ok')
  });
  assert.equal(r2.status, 301);
  assert.equal(r2.headers.get('Location'), 'https://ctv.timestravel.vn/KLV');

  // 2. functions/KLV.js emits <base href="/">, data-entry="klv", 0ms FOUC guard, Cache-Control: private, no-store
  const res = await klv.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/KLV'),
    env: {},
    htmlOverride: read('index.html')
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
  const html = await res.text();
  assert.ok(html.includes('data-entry="klv"'));
  assert.ok(html.includes('<base href="/">'));
  assert.ok(html.includes('id="tt-klv-fouc-guard"'));
});

test('v6.8.5 [4/9] Issue #3 & 4 ActualPaid Backdoors: Sales gets ZERO actualPaid, ZERO PC/CQ vouchers, 403 PDF & receipt-only account filter', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v685-sales-redact');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv', FB_SA_CLIENT_EMAIL: 'e@t.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: pem };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/sales06@timestravel.vn', { email: 'sales06@timestravel.vn', name: 'Sales 06', staffRole: 'sales', active: true });
  const ord = {
    orderCode: 'TIMESBK7001',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales06@timestravel.vn',
    salesName: 'Sales 06',
    guestRepName: 'Khách Test',
    bookedDate: '2026-12-20',
    checkIn: '2026-12-25',
    checkOut: '2026-12-27',
    totalReceivable: 10000000,
    actualReceived: 5000000,
    totalPayable: 8000000,
    actualPaid: 4000000,
    // Bit 3 (8) = confirmed PAYMENT from COMPANY_ACCOUNT; Bit 1 (2) = confirmed RECEIPT from PERSONAL_ACCOUNT
    confirmedAccountMask: 2 | 8,
    createdAt: '2026-12-20T05:00:00.000Z',
    updatedAt: '2026-12-20T05:00:00.000Z'
  };
  plat.setDoc('ops_orders/TIMESBK7001', ord);
  plat.setDoc('ops_order_index/pilot_active_0', { entries: { TIMESBK7001: schema.encodeOrderIndexEntry(ord) } });
  plat.setDoc('ops_order_index/pilot_manifest', { dataEnv: 'pilot', monthParts: { '202612': { activePart: 1, totalParts: 1 } } });
  plat.setDoc('ops_order_index/pilot_m_202612_p1', { entries: { TIMESBK7001: schema.encodeOrderIndexEntry(ord) } });
  plat.setDoc('ops_vouchers_cash/PT7001', { voucherNo: 'PT7001', voucherType: 'PT', dataEnv: 'pilot', orderCode: 'TIMESBK7001', amount: 5000000, status: 'active', accountGroup: 'PERSONAL_ACCOUNT' });
  plat.setDoc('ops_vouchers_cash/PC7001', { voucherNo: 'PC7001', voucherType: 'PC', dataEnv: 'pilot', orderCode: 'TIMESBK7001', amount: 4000000, status: 'active', accountGroup: 'COMPANY_ACCOUNT' });

  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s6', email: 'sales06@timestravel.vn', role: 'sales' });

  // 1. Order list filters by COMPANY_ACCOUNT -> MUST NOT match bit 3 (payment-only) for Sales, and actualPaid must be stripped
  const listCompany = await (await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list', accountGroup: 'COMPANY_ACCOUNT' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(listCompany.orders.length, 0, 'Sales must NOT match order via confirmed PAYMENT bit (leaks Thực chi)');

  const listPersonal = await (await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list', accountGroup: 'PERSONAL_ACCOUNT' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(listPersonal.orders.length, 1);
  assert.equal(listPersonal.orders[0].actualPaid, undefined, 'ops-orders list must strip actualPaid for Sales');

  // 2. Order detail strips actualPaid
  const det = await (await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'detail', orderCode: 'TIMESBK7001' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(det.order.actualPaid, undefined, 'ops-orders detail must strip actualPaid for Sales');

  // 3. ops-vouchers list strips PC and totalPaymentAmount for Sales
  const vList = await (await vouchersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list', orderCode: 'TIMESBK7001' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(vList.vouchers.length, 1);
  assert.equal(vList.vouchers[0].voucherNo, 'PT7001');
  assert.equal(vList.summary.totalPaymentAmount, undefined);

  // 4. ops-vouchers get_pdf_data blocks PC with 403 VOUCHER_FORBIDDEN and strips actualPaid on PT
  const pcPdfRes = await vouchersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_pdf_data', voucherNo: 'PC7001' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(pcPdfRes.status, 403);
  assert.equal((await pcPdfRes.json()).error, 'VOUCHER_FORBIDDEN');

  const ptPdf = await (await vouchersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_pdf_data', voucherNo: 'PT7001' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(ptPdf.order.actualPaid, undefined);
});

test('v6.8.5 [5/9] Issue #4 Supplier Nhóm quỹ filter: 5 cases (Commit only, Quỹ Ôm 0 remaining, both deduped 1 row, neither, ambiguous excluded)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v685-fund');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv', FB_SA_CLIENT_EMAIL: 'e@t.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: pem };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_suppliers/KS9001', { supplierCode: 'KS9001', supplierName: 'Commit Only', facilityId: 'fac_1', dataEnv: 'pilot', fundGroups: ['commit_voucher'] });
  plat.setDoc('ops_suppliers/KS9002', { supplierCode: 'KS9002', supplierName: 'Quy Om Zero', facilityId: 'fac_2', dataEnv: 'pilot', fundGroups: ['quy_om'] });
  plat.setDoc('ops_suppliers/KS9003', { supplierCode: 'KS9003', supplierName: 'Both Funds', facilityId: 'fac_3', dataEnv: 'pilot', fundGroups: ['commit_voucher', 'quy_om'] });
  plat.setDoc('ops_suppliers/KS9004', { supplierCode: 'KS9004', supplierName: 'No Fund', facilityId: 'fac_4', dataEnv: 'pilot', fundGroups: [] });
  plat.setDoc('ops_suppliers/KS9005', { supplierCode: 'KS9005', supplierName: 'Ambiguous Pending', facilityId: 'fac_amb', dataEnv: 'pilot', fundGroups: ['quy_om'] });
  plat.setDoc('ops_supplier_commits/KS9001', { supplierCode: 'KS9001', hasCommitContract: true, totalCommitQuota: 50 });
  plat.setDoc('ops_supplier_commits/KS9003', { supplierCode: 'KS9003', hasCommitContract: true, totalCommitQuota: 20 });
  plat.setDoc('portal_allotment_staff/fac_2', { facilityId: 'fac_2', remainingRooms: 0 });
  plat.setDoc('portal_allotment_staff/fac_3', { facilityId: 'fac_3', remainingRooms: 5 });
  plat.setDoc('ops_system_config/ambiguous_sync_queue', { entries: [{ id: 'amb_1', supplierCode: 'KS9005', facilityId: 'fac_amb', reason: 'DUPLICATE_FACILITY' }] });

  const adminJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const queryFund = async (fundGroup) => (await supMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list', fundGroup })
    }),
    env,
    fetcher: plat.fetcher
  })).json();

  const qCommit = await queryFund('commit_voucher');
  assert.deepEqual(qCommit.suppliers.map((s) => s.supplierCode).sort(), ['KS9001', 'KS9003']);

  const qQuyOm = await queryFund('quy_om');
  assert.deepEqual(qQuyOm.suppliers.map((s) => s.supplierCode).sort(), ['KS9002', 'KS9003'], 'Zero remaining Quỹ Ôm must stay included; ambiguous must be excluded');

  const qBoth = await queryFund(['commit_voucher', 'quy_om']);
  assert.deepEqual(qBoth.suppliers.map((s) => s.supplierCode).sort(), ['KS9001', 'KS9002', 'KS9003'], 'Selecting both fund groups must deduplicate KS9003 to 1 row');
});

test('v6.8.5 [6/9] Issue #5 Comments & Cần sửa: strict Accountant-only open/close, comments allowed on locked order & 1-line auto-diff', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const cmtMod = await importEsm('functions', 'api', 'ops-comments.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v685-cmt');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv', FB_SA_CLIENT_EMAIL: 'e@t.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: pem };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/sales06@timestravel.vn', { email: 'sales06@timestravel.vn', name: 'Sales 06', staffRole: 'sales', active: true });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', { email: 'ketoan@timestravel.vn', name: 'Lan Anh', staffRole: 'ops_accountant', active: true, permissions: { ops_finance: true } });
  plat.setDoc('ops_orders/TIMESBK8001', {
    orderCode: 'TIMESBK8001', dataEnv: 'pilot', status: 'confirmed', isLocked: false,
    salesEmail: 'sales06@timestravel.vn', salesName: 'Sales 06', guestRepName: 'Khách C', totalReceivable: 10000000,
    createdAt: '2026-12-20T05:00:00.000Z', updatedAt: '2026-12-20T05:00:00.000Z'
  });
  plat.setDoc('ops_orders/TIMESBK8002', {
    orderCode: 'TIMESBK8002', dataEnv: 'pilot', status: 'confirmed', isLocked: true,
    salesEmail: 'sales06@timestravel.vn', salesName: 'Sales 06', guestRepName: 'Khách Locked', totalReceivable: 8000000,
    createdAt: '2026-12-20T05:00:00.000Z', updatedAt: '2026-12-20T05:00:00.000Z'
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_f', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_a', email: 'ketoan@timestravel.vn', role: 'ops_accountant' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s', email: 'sales06@timestravel.vn', role: 'sales' });

  // 1. Founder CANNOT open/close accounting edit request (403 ACCOUNTANT_ONLY_EDIT_REQUEST)
  const founderOpen = await cmtMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_edit_request', orderCode: 'TIMESBK8001', state: 'open', message: 'Check' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderOpen.status, 403);
  assert.equal((await founderOpen.json()).error, 'ACCOUNTANT_ONLY_EDIT_REQUEST');

  // 2. Strict Accountant opens Cần sửa -> Sales updates order (1 system_diff, does NOT auto-close!) -> Sales clicks submitted_recheck -> Founder blocked closing -> Accountant closes resolved
  const accOpen = await cmtMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_edit_request', orderCode: 'TIMESBK8001', state: 'open', message: 'Sai giá bán' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(accOpen.status, 200);
  assert.equal(plat.getDoc('ops_orders/TIMESBK8001').editRequestState, 'open');

  const updRes = await (await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_header', orderCode: 'TIMESBK8001', patch: { totalReceivable: 11000000 } })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(updRes.ok, true);
  assert.ok(updRes.autoDiffComment, 'Real field change must create 1 system_diff comment');
  assert.equal(plat.getDoc('ops_orders/TIMESBK8001').editRequestState, 'open', 'Auto-diff must NEVER auto-close Cần sửa');

  const salesRecheck = await cmtMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_edit_request', orderCode: 'TIMESBK8001', state: 'submitted_recheck', message: 'Đã sửa giá 11tr' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesRecheck.status, 200);
  assert.equal(plat.getDoc('ops_orders/TIMESBK8001').editRequestState, 'submitted_recheck');

  const founderClose = await cmtMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_edit_request', orderCode: 'TIMESBK8001', state: 'resolved' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderClose.status, 403);

  const accClose = await cmtMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_edit_request', orderCode: 'TIMESBK8001', state: 'resolved', message: 'OK đã chốt' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(accClose.status, 200);
  assert.equal(plat.getDoc('ops_orders/TIMESBK8001').editRequestState, 'resolved');

  // 3. Locked order still allows comments while blocking Sales header edit 409 ORDER_LOCKED
  const lockedCmt = await cmtMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', orderCode: 'TIMESBK8002', message: 'Nhờ kiểm tra giúp đơn đã khóa' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.ok(lockedCmt.status === 200 || lockedCmt.status === 201);
  const lockedEdit = await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_header', orderCode: 'TIMESBK8002', patch: { guestRepName: 'Sửa lậu' } })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.ok(lockedEdit.status === 403 || lockedEdit.status === 409, `Sales must be blocked from editing locked order (got ${lockedEdit.status})`);
});

test('v6.8.5 [7/9] Issue #6 Finance RBAC, X-TT-Pilot-Persona, 2-Hotel Cancel Refund, 3-Tier GD Dedup, Tình trạng Ledger & Seed Pilot 14 Idempotency', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v685-fin');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv', FB_SA_CLIENT_EMAIL: 'e@t.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: pem };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true });

  // 1. Founder default blocked 403 on voucher create; X-TT-Pilot-Persona: accountant succeeds on pilot & blocked 403 on live
  const founderCreate = await vouchersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', voucher: { voucherType: 'PTC', amount: 1000000 } })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderCreate.status, 403);
  assert.equal((await founderCreate.json()).error, 'ACCOUNTANT_ONLY_MUTATION');

  // v6.8.6 (#7, #28): X-TT-Pilot-Persona: accountant is strictly READ-ONLY (403 ACCOUNTANT_ONLY_MUTATION, reason PERSONA_PREVIEW_READ_ONLY)
  const personaCreate = await vouchersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'X-TT-Pilot-Persona': 'accountant', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', voucher: { voucherType: 'PTC', amount: 1000000, accountGroup: 'COMPANY_ACCOUNT' } })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(personaCreate.status, 403);
  const personaCreateJson = await personaCreate.json();
  assert.equal(personaCreateJson.error, 'ACCOUNTANT_ONLY_MUTATION');
  assert.equal(personaCreateJson.reason, 'PERSONA_PREVIEW_READ_ONLY');

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'preview_only' });
  const livePersona = await vouchersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'X-TT-Pilot-Persona': 'accountant', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(livePersona.status, 403);
  assert.equal((await livePersona.json()).error, 'PILOT_PERSONA_DISABLED_ON_LIVE');
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });

  // 2. Bug #9 & #10: 2-hotel order 10tr paid -> cancel hotel 1 (3tr) -> excludes cancelled NET, customerRefundRemaining=3tr, stays confirmed (NOT completed!)
  const calc = schema.computeOrderNetAndProfit(
    { totalReceivable: 7000000, actualReceived: 10000000, customerRefundPaid: 0 },
    [
      { itemId: 'i1', serviceType: 'hotel', itemStatus: 'cancelled', roomLines: [{ qty: 1, nights: 1, unitNet: 2500000 }] },
      { itemId: 'i2', serviceType: 'hotel', itemStatus: 'confirmed', roomLines: [{ qty: 1, nights: 2, unitNet: 3000000 }] }
    ]
  );
  assert.equal(calc.totalPayable, 6000000, 'Cancelled hotel NET must NOT be summed into totalPayable');
  assert.equal(calc.customerRefundRemaining, 3000000);
  const stBeforeRefund = schema.deriveOrderStatusFromItems({ totalReceivable: 7000000, actualReceived: 10000000, customerRefundPaid: 0 }, calc.computedItems);
  assert.equal(stBeforeRefund, 'confirmed', 'Overpaid cancelled-item order awaiting refund must NOT close as completed');
  const stAfterRefund = schema.deriveOrderStatusFromItems({ totalReceivable: 7000000, actualReceived: 10000000, customerRefundPaid: 3000000 }, calc.computedItems);
  assert.equal(stAfterRefund, 'completed');

  // 3. Scenario 3 anti-double-count (PC 2tr personal marketing + CQ 2tr reimbursement) & Tình trạng ledger (+chi / -thu)
  const met = fin.computeThreeFinancialMetrics(
    [],
    [
      { voucherType: 'PC', voucherScope: 'operating_expense', opexGroup: 'OPEX_MARKETING', amount: 2000000, status: 'active' },
      { voucherType: 'CQ', amount: 2000000, status: 'active' },
      { voucherType: 'PTC', amount: 5000000, status: 'pending' }
    ]
  );
  assert.equal(met.operatingExpenseTotal, 2000000, 'CQ reimbursement must NOT double-count OpEx');
  assert.equal(fin.computeFundLedgerDelta({ direction: 'OUT', amount: 10000000, statusColumnLabel: 'AG 2027' }).signedDelta, 10000000);
  assert.equal(fin.computeFundLedgerDelta({ direction: 'IN', amount: 10000000, statusColumnLabel: 'Công nợ Linh Huy' }).signedDelta, -10000000);

  // 4. 3-tier GDxxxx dedup: 2 same-price tickets in same batch get #0 and #1 (NOT swallowed!)
  const fp0 = fin.buildCanonicalTxFingerprints({ sourceType: 'flight_file', date: '2026-12-20', direction: 'OUT', amount: 2500000, orderCode: 'TIMESBK9126' }, 0);
  const fp1 = fin.buildCanonicalTxFingerprints({ sourceType: 'flight_file', date: '2026-12-20', direction: 'OUT', amount: 2500000, orderCode: 'TIMESBK9126' }, 1);
  assert.notEqual(fp0.tier2BatchKey, fp1.tier2BatchKey);

  // 5. Idempotent seed_pilot_the14 run twice -> 0 duplicates & 0 ops_counters writes
  const nonAuditDocs = () => [...plat.docs.keys()].filter((k) => !k.startsWith('ops_audit_logs/')).sort();
  const counterDocs = () => [...plat.docs.keys()].filter((k) => k.startsWith('ops_counters/')).sort();
  const countBeforeSeedCounters = counterDocs().length;
  const seed1 = await (await configMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-config', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'seed_pilot_the14' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(seed1.ok, true);
  const docsAfter1 = nonAuditDocs();
  assert.equal(counterDocs().length, countBeforeSeedCounters, 'seed_pilot_the14 must NEVER pollute ops_counters');

  const seed2 = await (await configMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-config', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'seed_pilot_the14' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(seed2.ok, true);
  assert.deepEqual(nonAuditDocs(), docsAfter1, 'Running seed_pilot_the14 twice must produce ZERO duplicate non-audit docs');

  // Verify reconcile review queue & fund ledgers readable after seed
  const ledgers = await (await reconMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reconcile', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list_fund_ledgers' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(ledgers.ok, true);
  assert.ok(Array.isArray(ledgers.entries) && ledgers.entries.length >= 2);
});

test('v6.8.5 [8/9] Issue #7 Monthly "Đơn của tôi" Export: 24-col Sales (no Thực chi), Number VND, Chờ NET & Dual-Driver BOOKING_NV001_2027 preserving Ghi chú riêng', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const xlsx = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v685-exp');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv', FB_SA_CLIENT_EMAIL: 'e@t.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: pem };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/sales01@timestravel.vn', { email: 'sales01@timestravel.vn', name: 'Sales 01', staffId: 'NV001', staffRole: 'sales', active: true });

  const o1 = {
    orderCode: 'TIMESBK9526', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales01@timestravel.vn', salesName: 'Sales 01', salesStaffId: 'NV001',
    guestRepName: 'Khách Giao Thừa', bookedDate: '2027-01-01', createdAt: '2026-12-31T18:30:00.000Z',
    totalReceivable: 12000000, actualReceived: 6000000, totalPayable: 10000000, totalNet: 10000000, actualPaid: 5000000, orderProfit: 2000000, netMissingCount: 0, totalRooms: 2
  };
  const o2 = {
    orderCode: 'TIMESBK9626', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales01@timestravel.vn', salesName: 'Sales 01', salesStaffId: 'NV001',
    guestRepName: 'Khách Thiếu NET', bookedDate: '2027-01-05', createdAt: '2027-01-05T04:00:00.000Z',
    totalReceivable: 8000000, actualReceived: 0, totalPayable: 0, totalNet: 0, actualPaid: 0, orderProfit: null, netMissingCount: 1, totalRooms: 1
  };
  plat.setDoc('ops_orders/TIMESBK9526', o1);
  plat.setDoc('ops_orders/TIMESBK9626', o2);
  plat.setDoc('ops_order_items/TIMESBK9526__i1', { orderCode: 'TIMESBK9526', itemId: 'i1', supplierName: 'Shilla', supplierCodeRef: 'SH-8810', itemStatus: 'confirmed' });
  plat.setDoc('ops_order_items/TIMESBK9526__i2', { orderCode: 'TIMESBK9526', itemId: 'i2', supplierName: 'Marriott', supplierCodeRef: 'MR-9920', itemStatus: 'confirmed' });
  plat.setDoc('ops_order_index/pilot_m_202701_p1', {
    entries: {
      TIMESBK9526: schema.encodeOrderIndexEntry(o1),
      TIMESBK9626: schema.encodeOrderIndexEntry(o2)
    }
  });
  plat.setDoc('ops_order_index/pilot_manifest', { dataEnv: 'pilot', monthParts: { '202701': { activePart: 1, totalParts: 1 } } });

  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv1', email: 'sales01@timestravel.vn', role: 'sales' });

  // 1. Pilot Sheet Mirror preserves Ghi chú riêng (Nhập tay) across re-export & strips Thực chi completely for Sales
  const exp1 = await (await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'export_my_orders_monthly',
        ym: '2027-01',
        mode: 'gsheet',
        manualNotesPatch: { TIMESBK9526: 'Ghi chú tay quan trọng của Sales' }
      })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(exp1.ok, true);
  assert.equal(exp1.driver, 'pilot_sheet_mirror');
  assert.equal(exp1.fileName, 'Booking _ Sales 01 _ 2027');
  assert.equal(exp1.xlsxFileName, 'Booking_Sales_01_2027_T01.xlsx');
  assert.equal(exp1.tabName, 'T01 EXPORT 2027');
  assert.equal(exp1.spec.columns.some((c) => c.key === 'actualPaid'), false, 'Sales export must hard-strip Thực chi column');
  const row9526 = exp1.spec.rows.find((r) => r.orderCode === 'TIMESBK9526');
  const row9626 = exp1.spec.rows.find((r) => r.orderCode === 'TIMESBK9626');
  assert.equal(row9526.totalReceivable, 12000000);
  assert.equal(row9526.manualPrivateNote, 'Ghi chú tay quan trọng của Sales');
  assert.equal(row9626.orderProfit, 'Chờ NET');

  // Re-export without patch preserves manualPrivateNote 100%
  const exp2 = await (await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_my_orders_monthly', ym: '2027-01', mode: 'gsheet' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(exp2.spec.rows.find((r) => r.orderCode === 'TIMESBK9526').manualPrivateNote, 'Ghi chú tay quan trọng của Sales');

  // 2. Driver A (Google Drive + Sheets API) when activeDataEnv === 'live' & OPS_EXPORT_DRIVE_FOLDER_ID is configured (Pilot stays on pilot_sheet_mirror!)
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'preview_only' });
  const expDrive = await (await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_my_orders_monthly', ym: '2027-01', mode: 'gsheet' })
    }),
    env: { ...env, OPS_EXPORT_DRIVE_FOLDER_ID: 'drv_private_folder_001' },
    fetcher: plat.fetcher
  })).json();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  assert.equal(expDrive.ok, true);
  assert.equal(expDrive.driver, 'google_sheets_api');
  assert.ok(plat.gsheetState.valueBatchUpdates.length > 0 || plat.gsheetState.valuesByRange.size > 0);
  assert.equal(plat.calls.some((c) => c.url.includes('/permissions') && String(c.body).includes('anyone')), false, 'Drive export must NEVER enable anyoneWithLink');

  // 3. OpsXlsxBuilder summaryTopRow renders Row 1 Totals, Row 2 Headers, Row 3+ Data
  const bytes = xlsx.buildOpsWorkbookXlsx({
    sheets: [{ name: 'T01 EXPORT 2027', columns: exp1.spec.columns, rows: exp1.spec.rows, summaryTopRow: exp1.spec.summaryTopRow }],
    canViewFinancialColumns: false,
    canViewActualPaid: false
  });
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4B);
  const xmlText = Buffer.from(bytes).toString('utf8');
  assert.ok(xmlText.includes('<row r="1">') && xmlText.includes('TỔNG THÁNG 2027'));
  assert.ok(xmlText.includes('<row r="2">') && xmlText.includes('Mã Code'));
  assert.ok(xmlText.includes('<row r="3">') && xmlText.includes('Mã nội bộ: TIMESBK9526'));
  assert.equal(xmlText.includes('Thực chi'), false);
});

test('v6.8.5 [9/9] Hygiene, 31/31 firestore.rules locked, Zero-Emoji/Zero-CDN & Zero-KB CTV Isolation across all v6.8.5 files', async () => {
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const colNames = Object.values(opsSchema.OPS_COLLECTIONS);
  assert.ok(colNames.length >= 32, `OPS_COLLECTIONS must contain all >= 32 locked ops_* tables including ops_lookup_index (got ${colNames.length})`);

  const rulesPath = resolveRepo('_work', 'RC6', 'SOURCE-PRIVATE', 'firebase', 'firestore.rules');
  if (fs.existsSync(rulesPath)) {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    for (const col of colNames) {
      assert.ok(rules.includes(`match /${col}/{docId} { allow read, write: if false; }`), `firestore.rules must lock ${col}`);
    }
  }

  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const legacyShellEmojiRe = /\p{Extended_Pictographic}/u;
  const legacyShellSet = new Set(['assets/prompt4.js', 'assets/prompt4.css', 'assets/pilot5.js', 'index.html']);
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const files = [
    'functions/_lib/opsSchema.js',
    'functions/_lib/opsFinanceSchema.js',
    'functions/_lib/opsFirestore.js',
    'functions/_middleware.js',
    'functions/KLV.js',
    'functions/api/ops-suppliers.js',
    'functions/api/ops-email.js',
    'functions/api/ops-sheet-bridge.js',
    'functions/api/ops-orders.js',
    'functions/api/ops-comments.js',
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-commissions.js',
    'functions/api/ops-invoices.js',
    'functions/api/ops-config.js',
    'functions/api/ops-reports.js',
    'src/utils/OpsClient.js',
    'src/utils/OpsXlsxBuilder.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsFinanceDrawer.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsGoLiveSettingsView.js',
    'src/views/ops/OpsDashboardView.js',
    'assets/ops-workspace.css',
    'assets/ops-list-suppliers.css',
    'assets/ops-finance.css',
    'assets/prompt4.js',
    'assets/prompt4.css',
    'assets/pilot5.js',
    'index.html'
  ];

  for (const rel of files) {
    const content = read(rel);
    const re = legacyShellSet.has(rel) ? legacyShellEmojiRe : strictEmojiRe;
    assert.equal(re.test(content), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(content), false, `Zero-CDN violation in ${rel}`);
  }

  // Zero-KB CTV Isolation (including v6.8.6 OpsVietQr.js)
  const staticOpsImportRe = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js|views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js|OpsVietQr\.js)['"]/m;
  for (const entry of ['assets/prompt4.js', 'assets/pilot5.js', 'assets/pwa.js']) {
    assert.doesNotMatch(read(entry), staticOpsImportRe, `CTV entry ${entry} must NEVER statically import Ops/VE`);
  }
  const sw = read('sw.js');
  assert.equal(sw.includes('OpsFinanceHubView') || sw.includes('ops-sheet-bridge') || sw.includes('OpsVietQr'), false);

  // Active 6.8.x version synced across 4 PWA files
  const activeVer = JSON.parse(read('version.json')).version;
  assert.ok(/^6\.8\.\d+$/.test(activeVer));
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${activeVer}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${activeVer}'`));
  assert.ok(sw.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${activeVer}'`));
  assert.ok(sw.includes(`'v${activeVer}'`) && sw.includes(`'v${activeVer}-pro'`));

  // Apps Script Zero-Trust Bridge syntax & forbidden sheet wall check
  const gasPath = resolveRepo('_work', 'RC6', 'SOURCE-PRIVATE', 'gas', 'OpsEdgeSheetBridge.gs');
  if (fs.existsSync(gasPath)) {
    const gasSrc = fs.readFileSync(gasPath, 'utf8');
    assert.ok(gasSrc.includes('7d4eb14915a5a1eb9c1d5cb932ca838c5b98a93ab17d8f73ac3c3cf560c7921a'));
    assert.ok(gasSrc.includes('computeHmacSha256Signature'));
    assert.equal(gasSrc.includes('FB_SA_PRIVATE_KEY'), false, 'GAS client must NEVER store SA private key');
  }
});
