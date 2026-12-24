'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v686-shared') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v686-shared');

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
    valueBatchUpdates: [],
    forceSheetsStatus: 0
  };
  let txSeq = 1;
  let commitConflictOnce = false;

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
      updateTime: '2026-12-20T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v686-token', expires_in: 3600 }), { status: 200 });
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
        const f = { id, name: body.name || 'Booking', webViewLink: `https://docs.google.com/spreadsheets/d/${id}/edit` };
        gsheetState.files.push(f);
        gsheetState.sheetsByFile.set(id, [{ properties: { sheetId: 0, title: 'Sheet1' } }]);
        return new Response(JSON.stringify(f), { status: 200 });
      }
    }
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      if (gsheetState.forceSheetsStatus > 0) {
        return new Response(JSON.stringify({ error: { code: gsheetState.forceSheetsStatus, message: 'FORCED_ERR' } }), { status: gsheetState.forceSheetsStatus });
      }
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
      if (commitConflictOnce) {
        commitConflictOnce = false;
        return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED' } }), { status: 409 });
      }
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
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const docPrefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(docPrefix)) {
      const rest = url.slice(docPrefix.length);
      const [pathPart, qsPart = ''] = rest.split('?');
      const segs = pathPart.split('/').map((s) => decodeURIComponent(s));
      if (segs.length === 1 && method === 'GET') {
        const col = segs[0];
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) list.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        if (method === 'GET') {
          if (!docs.has(rel)) return new Response('{}', { status: 404 });
          return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
        }
        if (method === 'PATCH') {
          const body = JSON.parse(init.body || '{}');
          const parsed = edgeAuth.parseFirestoreDoc(body);
          const params = new URLSearchParams(qsPart);
          const mask = params.getAll('updateMask.fieldPaths');
          if (mask.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of mask) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
          return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
        }
      }
    }

    return new Response(JSON.stringify({ error: `UNMOCKED_URL:${method}:${url}` }), { status: 404 });
  }

  return {
    docs,
    calls,
    gsheetState,
    setDoc,
    getDoc,
    setCommitConflictOnce: (v) => { commitConflictOnce = Boolean(v); },
    fetcher
  };
}

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: 'hmac-secret-v686-test-0123456789abcdef',
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: '1LmMi5qyHJkoZUDf1hsTeUXoEObHyZfpjHT3XgjrSzj0,10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
    ...extra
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

test('v6.8.6 [TC01] Persona accountant is strictly read-only (403) across ALL 8 write endpoints', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const invMod = await importEsm('functions', 'api', 'ops-invoices.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const cfgMod = await importEsm('functions', 'api', 'ops-config.js');
  const custMod = await importEsm('functions', 'api', 'ops-customers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_founder', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const hdrs = { 'X-TT-Pilot-Persona': 'accountant' };

  const checks = [
    [vouchersMod, 'https://ctv.timestravel.vn/api/ops-vouchers', { action: 'create', voucher: { voucherType: 'PT', amount: 1000000 } }, 'ACCOUNTANT_ONLY_MUTATION'],
    [vouchersMod, 'https://ctv.timestravel.vn/api/ops-vouchers', { action: 'convert_pending_to_order', ptcVoucherNo: 'PTC1001', allocations: [{ orderCode: 'TIMESBK0126', amount: 1000000 }] }, 'ACCOUNTANT_ONLY_MUTATION'],
    [reconcileMod, 'https://ctv.timestravel.vn/api/ops-reconcile', { action: 'import_reconcile_sheet', rows: [] }, 'ACCOUNTANT_ONLY_MUTATION'],
    [reconcileMod, 'https://ctv.timestravel.vn/api/ops-reconcile', { action: 'simulate_pilot_bank_movement', scenario: 'exact_single' }, 'ACCOUNTANT_ONLY_MUTATION'],
    [commMod, 'https://ctv.timestravel.vn/api/ops-commissions', { action: 'lock_commission_and_order', orderCode: 'TIMESBK0126' }, 'PERSONA_PREVIEW_READ_ONLY'],
    [commMod, 'https://ctv.timestravel.vn/api/ops-commissions', { action: 'set_commission_decision', orderCode: 'TIMESBK0126', decision: 'approved' }, 'PERSONA_PREVIEW_READ_ONLY'],
    [commMod, 'https://ctv.timestravel.vn/api/ops-commissions', { action: 'save_policy', policy: { notes: 'x' } }, 'PERSONA_PREVIEW_READ_ONLY'],
    [ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', { action: 'update_header', orderCode: 'TIMESBK0126', patch: { guestRepName: 'X' } }, 'PERSONA_PREVIEW_READ_ONLY'],
    [ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', { action: 'create_quick', guestRepName: 'X' }, 'PERSONA_PREVIEW_READ_ONLY'],
    [ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', { action: 'confirm_delete_order', orderCode: 'TIMESBK0126', reason: 'test' }, 'PERSONA_PREVIEW_READ_ONLY'],
    [invMod, 'https://ctv.timestravel.vn/api/ops-invoices', { action: 'verify_or_issue', reqId: 'VAT-1', patch: {} }, 'PERSONA_PREVIEW_READ_ONLY'],
    [reportsMod, 'https://ctv.timestravel.vn/api/ops-reports', { action: 'save_kpi_targets', ym: '2026-10', targets: [] }, 'PERSONA_PREVIEW_READ_ONLY'],
    [reportsMod, 'https://ctv.timestravel.vn/api/ops-reports', { action: 'export_my_orders_monthly', ym: '2026-10', mode: 'gsheet', manualNotesPatch: { TIMESBK0126: 'blocked' } }, 'PERSONA_PREVIEW_READ_ONLY'],
    [cfgMod, 'https://ctv.timestravel.vn/api/ops-config', { action: 'save_finance_live_config', financeLiveConfig: {} }, 'PERSONA_PREVIEW_READ_ONLY'],
    [custMod, 'https://ctv.timestravel.vn/api/ops-customers', { action: 'backfill_display_codes' }, 'PERSONA_PREVIEW_READ_ONLY']
  ];

  for (const [mod, url, payload, expectedErr] of checks) {
    const res = await mod.onRequestPost({ request: makeReq(url, founderJwt, payload, hdrs), env, fetcher: plat.fetcher });
    assert.equal(res.status, 403, `Expected 403 for ${url} action=${payload.action}, got ${res.status}`);
    const body = await res.json();
    assert.equal(body.error, expectedErr, `Wrong error for ${payload.action}: ${JSON.stringify(body)}`);
    assert.equal(body.reason, 'PERSONA_PREVIEW_READ_ONLY');
  }
});

test('v6.8.6 [TC02] Lan Anh (dieuhanh.timestravel@gmail.com) gets Pilot-only real Accountant role & blocked 403 on Live', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsFs = await importEsm('functions', '_lib', 'opsFirestore.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('ops_orders/TIMESBK0126', {
    orderCode: 'TIMESBK0126', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khách Pilot', totalReceivable: 5000000, actualReceived: 0, remainingReceivable: 5000000,
    totalNet: 3500000, totalPayable: 3500000, orderProfit: 1500000, netMissingCount: 0
  });

  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  // Pilot: NOT in portal_admins, still receives real strict accountant on Pilot ONLY
  const resolvedPilot = await opsFs.resolveOpsActor(makeReq('https://ctv.timestravel.vn/api/ops-config', lanAnhJwt, { action: 'bootstrap' }), env, plat.fetcher);
  assert.equal(resolvedPilot.ok, true);
  assert.equal(resolvedPilot.actor.isStrictAccountant, true);
  assert.equal(resolvedPilot.actor.canMutateFinanceVouchers, true);
  assert.equal(resolvedPilot.actor.isSuperAdmin, false);
  assert.equal(resolvedPilot.actor.canViewStaff, false);
  assert.equal(resolvedPilot.actor.name, 'Lan Anh');
  assert.equal(plat.getDoc('portal_admins/dieuhanh.timestravel@gmail.com'), null, 'Must NEVER write to portal_admins');

  // Pilot: Lan Anh CAN create PT voucher & is blocked 403 on ops-staff
  const createPt = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', lanAnhJwt, {
      action: 'create',
      voucher: { voucherType: 'PT', orderCode: 'TIMESBK0126', amount: 2000000, paymentMethod: 'bank_transfer', counterpartyName: 'Khách Pilot' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(createPt.status, 200);
  const ptJson = await createPt.json();
  assert.equal(ptJson.voucher.voucherNo, 'PT1001');

  const staffDenied = await staffMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-staff', lanAnhJwt, { action: 'list' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(staffDenied.status, 403);

  // Live: immediately blocked 403 OPS_FORBIDDEN
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'preview_only' });
  const resolvedLive = await opsFs.resolveOpsActor(makeReq('https://ctv.timestravel.vn/api/ops-config', lanAnhJwt, { action: 'bootstrap' }), env, plat.fetcher);
  assert.equal(resolvedLive.ok, false);
  assert.equal(resolvedLive.status, 403);
  assert.equal(resolvedLive.error, 'OPS_FORBIDDEN');
});

test('v6.8.6 [TC03] Independent PT1001 / PC1001 counters & 2-layer clientRequestId idempotency (no double credit)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK0226', {
    orderCode: 'TIMESBK0226', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khách A', totalReceivable: 6000000, actualReceived: 0, remainingReceivable: 6000000,
    totalNet: 4000000, totalPayable: 4000000, actualPaid: 0, orderProfit: 2000000, netMissingCount: 0
  });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  const reqPayload = {
    action: 'create',
    clientRequestId: 'vreq_dup_001',
    voucher: { voucherType: 'PT', orderCode: 'TIMESBK0226', amount: 2500000, counterpartyName: 'Khách A' }
  };
  const r1 = await (await vouchersMod.onRequestPost({ request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, reqPayload), env, fetcher: plat.fetcher })).json();
  assert.equal(r1.ok, true);
  assert.equal(r1.voucher.voucherNo, 'PT1001');

  // Replay exact same clientRequestId -> returns same PT1001, actualReceived incremented ONCE
  const r2 = await (await vouchersMod.onRequestPost({ request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, reqPayload), env, fetcher: plat.fetcher })).json();
  assert.equal(r2.ok, true);
  assert.equal(r2.idempotentReplay, true);
  assert.equal(r2.voucher.voucherNo, 'PT1001');
  assert.equal(plat.getDoc('ops_orders/TIMESBK0226').actualReceived, 2500000);

  // PC counter starts independently at PC1001
  const rPc = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      clientRequestId: 'vreq_pc_001',
      voucher: { voucherType: 'PC', orderCode: 'TIMESBK0226', amount: 1500000, counterpartyName: 'NCC KS' }
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(rPc.ok, true);
  assert.equal(rPc.voucher.voucherNo, 'PC1001');
});

test('v6.8.6 [TC04 & TC05] Multi-order reconciliation 8M -> 3M + 5M, 7-rule All-or-Nothing & 0 triple-count VIỆC CỦA TÔI', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK0127', {
    orderCode: 'TIMESBK0127', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khách 1', totalReceivable: 5000000, actualReceived: 0, remainingReceivable: 5000000, totalNet: 3000000, totalPayable: 3000000, orderProfit: 2000000
  });
  plat.setDoc('ops_orders/TIMESBK0227', {
    orderCode: 'TIMESBK0227', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khách 2', totalReceivable: 5000000, actualReceived: 0, remainingReceivable: 5000000, totalNet: 3000000, totalPayable: 3000000, orderProfit: 2000000
  });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  // TC04: Exact multi-order 8M = 3M + 5M
  const resOk = await (await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'import_reconcile_sheet',
      rows: [{
        bankTxRef: 'FT20261220_SPLIT8M',
        txDate: '2026-12-20',
        direction: 'IN',
        amount: 8000000,
        accountGroup: 'COMPANY_ACCOUNT',
        confirmedAllocationCell: 'TIMESBK0127: 3,000,000\nTIMESBK0227: 5,000,000'
      }]
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(resOk.ok, true);
  assert.equal(resOk.autoAllocatedCount, 2);
  assert.equal(resOk.createdVouchers.length, 2);
  assert.equal(plat.getDoc('ops_orders/TIMESBK0127').actualReceived, 3000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK0227').actualReceived, 5000000);

  // Replay exact same bankTxRef -> skipped duplicate
  const resDup = await (await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'import_reconcile_sheet',
      rows: [{
        bankTxRef: 'FT20261220_SPLIT8M',
        txDate: '2026-12-20',
        direction: 'IN',
        amount: 8000000,
        accountGroup: 'COMPANY_ACCOUNT',
        confirmedAllocationCell: 'TIMESBK0127: 3,000,000\nTIMESBK0227: 5,000,000'
      }]
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(resDup.skippedCount, 1);
  assert.equal(plat.getDoc('ops_orders/TIMESBK0127').actualReceived, 3000000);

  // TC05: 4 failing cases (sum mismatch, missing code, unknown order, exceeds remainingReceivable) -> 4 GD + 4 PTC, 0 PT, 0 RCQ, 0 triple-count
  const resFail4 = await (await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'import_reconcile_sheet',
      rows: [
        { bankTxRef: 'FT_MISMATCH', txDate: '2026-12-20', direction: 'IN', amount: 8000000, accountGroup: 'COMPANY_ACCOUNT', confirmedAllocationCell: 'TIMESBK0127: 7,500,000' },
        { bankTxRef: 'FT_NOCODE', txDate: '2026-12-20', direction: 'IN', amount: 2000000, accountGroup: 'COMPANY_ACCOUNT', confirmedAllocationCell: '' },
        { bankTxRef: 'FT_BADORD', txDate: '2026-12-20', direction: 'IN', amount: 1000000, accountGroup: 'COMPANY_ACCOUNT', confirmedAllocationCell: 'TIMESBK9999: 1,000,000' },
        { bankTxRef: 'FT_OVER', txDate: '2026-12-20', direction: 'IN', amount: 3000000, accountGroup: 'COMPANY_ACCOUNT', confirmedAllocationCell: 'TIMESBK0127: 3,000,000' }
      ]
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(resFail4.ok, true);
  assert.equal(resFail4.createdVouchers.length, 0);
  assert.equal(resFail4.pendingReceipts.length, 4);

  const hub = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'finance_hub_summary' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hub.ok, true);
  assert.equal(hub.summary.pendingPtcCount, 4);
  assert.equal(hub.summary.unallocatedGdCount, 0, 'GD linked to pending PTC must NOT be double-counted');
  assert.equal(hub.summary.reconcileReviewCount, 0, 'Pending IN PTC must NOT create duplicate RCQ');
});

test('v6.8.6 [TC06] convert_pending_to_order reuses GD, supports partial allocation & 2-tier overpayment confirmation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK0327', {
    orderCode: 'TIMESBK0327', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khách 3', totalReceivable: 4000000, actualReceived: 0, remainingReceivable: 4000000, totalNet: 3000000, totalPayable: 3000000, orderProfit: 1000000
  });
  plat.setDoc('ops_orders/TIMESBK0427', {
    orderCode: 'TIMESBK0427', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khách 4', totalReceivable: 3000000, actualReceived: 0, remainingReceivable: 3000000, totalNet: 2000000, totalPayable: 2000000, orderProfit: 1000000
  });
  plat.setDoc('ops_bank_transactions/GD0015', {
    txId: 'GD0015', dataEnv: 'pilot', direction: 'IN', amount: 8000000, status: 'unallocated', linkedPtcVoucherNo: 'PTC1001', accountGroup: 'COMPANY_ACCOUNT'
  });
  plat.setDoc('ops_vouchers_cash/PTC1001', {
    voucherNo: 'PTC1001', dataEnv: 'pilot', voucherType: 'PTC', amount: 8000000, allocatedAmount: 0, remainingAmount: 8000000, status: 'pending', linkedBankTxId: 'GD0015', accountGroup: 'COMPANY_ACCOUNT'
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  // (a) Partial 3M -> TIMESBK0327: PTC remains pending (remaining 5M), GD0015 reused (no GD0016 created!)
  const part1 = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'convert_pending_to_order',
      ptcVoucherNo: 'PTC1001',
      clientRequestId: 'conv_p1',
      allocations: [{ orderCode: 'TIMESBK0327', amount: 3000000 }]
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(part1.ok, true);
  assert.equal(part1.ptc.status, 'pending');
  assert.equal(part1.ptc.remainingAmount, 5000000);
  const allGds = [...plat.docs.keys()].filter((k) => k.startsWith('ops_bank_transactions/'));
  assert.deepEqual(allGds, ['ops_bank_transactions/GD0015'], 'Must reuse existing GD0015 without minting new GD');

  // (b) Layer 2 Idempotency blocks double-allocating same GD0015 to TIMESBK0327 (409 DUPLICATE_TX_ORDER_ALLOCATION)
  const dupTxOrd = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'convert_pending_to_order',
      ptcVoucherNo: 'PTC1001',
      clientRequestId: 'conv_dup_tx_ord',
      allocations: [{ orderCode: 'TIMESBK0327', amount: 1000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dupTxOrd.status, 409);
  assert.equal((await dupTxOrd.json()).error, 'DUPLICATE_TX_ORDER_ALLOCATION');

  // (c) Attempt to attach remaining 5M to TIMESBK0427 (remaining 3M) without confirmOverpayment -> 409
  const overRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'convert_pending_to_order',
      ptcVoucherNo: 'PTC1001',
      clientRequestId: 'conv_over_try',
      allocations: [{ orderCode: 'TIMESBK0427', amount: 5000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(overRes.status, 409);
  assert.equal((await overRes.json()).error, 'OVERPAYMENT_CONFIRMATION_REQUIRED');

  // (d) With confirmOverpayment: true -> succeeds, closes PTC1001 & GD0015, marks customerRefundRemaining = 2M
  const overOk = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'convert_pending_to_order',
      ptcVoucherNo: 'PTC1001',
      confirmOverpayment: true,
      clientRequestId: 'conv_over_ok',
      allocations: [{ orderCode: 'TIMESBK0427', amount: 5000000 }]
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(overOk.ok, true);
  assert.equal(overOk.ptc.status, 'approved');
  assert.equal(plat.getDoc('ops_bank_transactions/GD0015').status, 'allocated');
  assert.equal(plat.getDoc('ops_orders/TIMESBK0427').customerRefundRemaining, 2000000);
});

test('v6.8.6 [TC07] simulate_pilot_bank_movement supports all 7 scenarios on Pilot and blocks Live/Founder', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK1127', { orderCode: 'TIMESBK1127', dataEnv: 'pilot', status: 'confirmed', totalReceivable: 8000000, actualReceived: 0, remainingReceivable: 8000000, totalNet: 6000000, totalPayable: 6000000, orderProfit: 2000000 });
  plat.setDoc('ops_orders/TIMESBK1227', { orderCode: 'TIMESBK1227', dataEnv: 'pilot', status: 'confirmed', totalReceivable: 5000000, actualReceived: 0, remainingReceivable: 5000000, totalNet: 4000000, totalPayable: 4000000, orderProfit: 1000000 });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true });

  // Founder blocked 403
  const fRes = await recMod.onRequestPost({ request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, { action: 'simulate_pilot_bank_movement', scenario: 'exact_single' }), env, fetcher: plat.fetcher });
  assert.equal(fRes.status, 403);

  // All 7 scenarios succeed on Pilot
  for (const sc of ['deposit_partial', 'split_two_exact', 'split_mismatch', 'missing_code', 'invalid_code', 'duplicate_replay', 'exact_single']) {
    const r = await recMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
        action: 'simulate_pilot_bank_movement',
        scenario: sc,
        orderCodes: ['TIMESBK1127', 'TIMESBK1227']
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 200, `Scenario ${sc} failed with status ${r.status}`);
    const j = await r.json();
    assert.equal(j.ok, true);
  }

  // Live blocked 403 PILOT_ONLY_ACTION (use a live accountant in portal_admins)
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('portal_admins/kt@timestravel.vn', { active: true, staffRole: 'ops_accountant', permissions: { ops_finance: true } });
  const liveAccJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_kt', email: 'kt@timestravel.vn' });
  const liveSim = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', liveAccJwt, { action: 'simulate_pilot_bank_movement', scenario: 'exact_single' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(liveSim.status, 403);
  assert.equal((await liveSim.json()).error, 'PILOT_ONLY_ACTION');
});

test('v6.8.6 [TC08] OpsVietQr.js CRC16-CCITT vector, Reed-Solomon zero-syndrome & Pilot mock guard', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');

  assert.equal(qrMod.computeCrc16Ccitt('123456789'), '29B1');

  const pilotBuilt = qrMod.buildVietQrPayload({
    dataEnv: 'pilot',
    bankAccount: { bankBin: '970436', accountNumber: '999988887777', accountHolder: 'REAL CO' },
    amount: 3000000,
    orderCode: 'TIMESBK0127',
    remainingReceivable: 8000000
  });
  assert.equal(pilotBuilt.ok, true);
  assert.equal(pilotBuilt.isPilotMock, true);
  assert.equal(pilotBuilt.memo, 'TIMESBK0127', 'v6.8.21 #10: QR memo must be strictly the internal order code with NO prefix');
  assert.ok(pilotBuilt.qrPayload.includes('000000000000'));
  assert.equal(pilotBuilt.qrPayload.includes('MAU TEST PILOT'), false, 'v6.8.21 #10: QR payload memo must NEVER contain MAU TEST PILOT prefix');
  assert.ok(pilotBuilt.pilotBannerText.includes('MẪU TEST PILOT'), 'Pilot warning banner outside memo must remain visible');
  assert.equal(pilotBuilt.qrPayload.includes('999988887777'), false, 'Pilot QR must NEVER embed real account number');

  const matrix = qrMod.encodeQrMatrix(pilotBuilt.qrPayload, { eccLevel: 'M' });
  assert.equal(matrix.verifySyndromesZero, true, 'Reed-Solomon syndromes must be 0 across all blocks');
  assert.ok(matrix.version >= 1 && matrix.version <= 10);
  const svg = qrMod.renderVietQrSvg(pilotBuilt.qrPayload, { sizePx: 220 });
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'));

  const over = qrMod.buildVietQrPayload({ dataEnv: 'pilot', amount: 9000000, orderCode: 'TIMESBK0127', remainingReceivable: 8000000 });
  assert.equal(over.ok, false);
  assert.equal(over.error, 'AMOUNT_EXCEEDS_REMAINING');

  const alreadyPaid = qrMod.buildVietQrPayload({ dataEnv: 'pilot', amount: 1000000, orderCode: 'TIMESBK0127', remainingReceivable: 0 });
  assert.equal(alreadyPaid.ok, false);
  assert.equal(alreadyPaid.error, 'ORDER_ALREADY_PAID');

  const quickFlex = qrMod.buildVietQrPayload({ dataEnv: 'pilot', amount: 15000000, orderCode: 'TIMESBK0127', remainingReceivable: 0, allowOverRemaining: true });
  assert.equal(quickFlex.ok, true);
  assert.equal(quickFlex.memo, 'TIMESBK0127');
});

test('v6.8.6 [TC09] A4 Receipt PDF preserves historical remainingReceivableAfter snapshot & strips internal note/NET/profit', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const pdfMod = await importEsm('src', 'views', 'ops', 'OpsVoucherPdf.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK0927', {
    orderCode: 'TIMESBK0927', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Nguyễn Minh Anh', totalReceivable: 8000000, actualReceived: 0, remainingReceivable: 8000000,
    totalNet: 6200000, totalPayable: 6200000, actualPaid: 5000000, orderProfit: 1800000, netMissingCount: 0
  });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  // PT1001 = 3M -> remainingReceivableAfter snapshot = 5M (payerName distinct from order.guestRepName to prove v.payerName priority)
  const p1 = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: { voucherType: 'PT', orderCode: 'TIMESBK0927', amount: 3000000, bankTxId: 'GD0927_1', payerName: 'Trần Thị Thu Hương (Người nộp)', reason: 'Đặt cọc đợt 1 TIMESBK0927', note: 'BI_MAT_DOI_SOAT_NOI_BO_XYZ' }
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(p1.voucher.voucherNo, 'PT1001');
  assert.equal(p1.voucher.remainingReceivableAfter, 5000000);

  // PT1002 = 5M -> order remaining now 0
  await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: { voucherType: 'PT', orderCode: 'TIMESBK0927', amount: 5000000, payerName: 'Nguyễn Minh Anh', reason: 'Thanh toán đợt 2' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(plat.getDoc('ops_orders/TIMESBK0927').remainingReceivable, 0);

  // get_pdf_data for PT1001 MUST return historical snapshot 5M, preserve actual payerName & leak 0 internal fields
  const pdfData = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'get_pdf_data', voucherNo: 'PT1001' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(pdfData.ok, true);
  assert.equal(pdfData.receiptPdf.payerName, 'Trần Thị Thu Hương (Người nộp)');
  assert.equal(pdfData.receiptPdf.remainingReceivableAfter, 5000000);
  const serialized = JSON.stringify(pdfData);
  assert.equal(serialized.includes('BI_MAT_DOI_SOAT_NOI_BO_XYZ'), false);
  assert.equal(serialized.includes('totalNet'), false);
  assert.equal(serialized.includes('orderProfit'), false);
  assert.equal(serialized.includes('actualPaid'), false);

  const html = pdfMod.buildOpsVoucherPrintHtml(pdfData);
  assert.ok(html.includes('@page') && html.includes('A4'));
  assert.ok(html.includes('<svg'));
  assert.ok(html.includes('Ba triệu đồng chẵn'));
  assert.ok(html.includes('5.000.000'));
  assert.ok(html.includes('hóa đơn GTGT') || html.includes('Hóa đơn giá trị gia tăng'));
  assert.equal(html.includes('BI_MAT_DOI_SOAT_NOI_BO_XYZ'), false);
  assert.equal(read('src/views/ops/OpsVoucherPdf.js').includes('fetch('), false, 'OpsVoucherPdf must remain 0 fetch()');
});

test('v6.8.6 [TC10 & TC11] 23/22-col Kiều Giang export, Column 13 Note blank-delete, Pilot Firewall & iPhone solid modal CSS', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const xlsxMod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem, { OPS_EXPORT_DRIVE_FOLDER_ID: 'drv_real_folder' });
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/giang@timestravel.vn', { active: true, staffRole: 'sales', name: 'Kiều Giang', staffId: 'NV009', branch: 'Đà Nẵng' });
  plat.setDoc('ops_orders/TIMESBK2227', {
    orderCode: 'TIMESBK2227', dataEnv: 'pilot', status: 'confirmed', salesEmail: 'giang@timestravel.vn', salesName: 'Kiều Giang',
    bookedDate: '2027-11-05', checkIn: '2027-11-20', checkOut: '2027-11-22', guestRepName: 'Anh Hải',
    totalReceivable: 10000000, actualReceived: 4000000, remainingReceivable: 6000000, totalPayable: 8000000, actualPaid: 5000000, orderProfit: 2000000, netMissingCount: 0
  });
  plat.setDoc('ops_order_items/TIMESBK2227_i1', { orderCode: 'TIMESBK2227', itemId: 'i1', itemStatus: 'confirmed', supplierName: 'Sheraton', supplierCodeRef: 'SH-8899' });

  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_g', email: 'giang@timestravel.vn' });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  // Sales export on Pilot (even WITH OPS_EXPORT_DRIVE_FOLDER_ID!) MUST stay pilot_sheet_mirror, 22 cols, exact file names
  const sExp = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, {
      action: 'export_my_orders_monthly',
      ym: '2027-11',
      mode: 'gsheet',
      manualNotesPatch: { TIMESBK2227: 'Ghi chú cột 13' }
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(sExp.ok, true);
  assert.equal(sExp.driver, 'pilot_sheet_mirror', 'Pilot Firewall must block real Drive API even when folder ID is set');
  assert.equal(sExp.isPreviewOnly, true);
  assert.equal(sExp.fileName, 'Booking _ Kiều Giang _ 2027');
  assert.equal(sExp.xlsxFileName, 'Booking_Kieu_Giang_2027_T11.xlsx');
  assert.equal(sExp.spec.columns.length, 22);
  assert.equal(sExp.spec.columns[12].header, 'Note');
  assert.equal(sExp.spec.columns.some((c) => c.header === 'Thực chi'), false);
  assert.equal(sExp.spec.rows[0].manualPrivateNote, 'Ghi chú cột 13');
  assert.ok(sExp.spec.rows[0].combinedCodeCell.includes('Mã nội bộ: TIMESBK2227'));
  assert.ok(sExp.spec.rows[0].combinedCodeCell.includes('SH-8899'));

  // Explicit empty string deletes Note and does NOT resurrect on 3rd export
  await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, {
      action: 'export_my_orders_monthly', ym: '2027-11', mode: 'gsheet', manualNotesPatch: { TIMESBK2227: '' }
    }),
    env,
    fetcher: plat.fetcher
  });
  const sExp3 = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, { action: 'export_my_orders_monthly', ym: '2027-11', mode: 'gsheet' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(sExp3.spec.rows[0].manualPrivateNote, '', 'Cleared Note must stay empty on subsequent re-export');

  // Accountant gets full 23 columns with Thực chi at index 17
  const aExp = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, { action: 'export_my_orders_monthly', ym: '2027-11', mode: 'xlsx_data' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(aExp.ok, true);
  assert.equal(aExp.spec.columns.length, 23);
  assert.equal(aExp.spec.columns[17].header, 'Thực chi');

  // XLSX styles & freeze 2 rows
  const bytes = xlsxMod.buildOpsWorkbookXlsx({
    sheets: [{ name: 'T11 EXPORT 2027', columns: aExp.spec.columns, rows: aExp.spec.rows, summaryTopRow: aExp.spec.summaryTopRow }],
    canViewFinancialColumns: true,
    canViewActualPaid: true
  });
  const xml = Buffer.from(bytes).toString('utf8');
  assert.ok(xml.includes('ySplit="2"') && xml.includes('state="frozen"'));
  assert.ok(xml.includes('wrapText="1"'));
  assert.ok(xml.includes('#,##0'));

  // TC11: iPhone solid modal CSS checks
  const css = read('assets/ops-list-suppliers.css');
  assert.ok(css.includes('#FFFFFF') || css.includes('#ffffff'));
  assert.ok(css.includes('100dvh'));
  assert.ok(css.includes('env(safe-area-inset-'));
  assert.ok(css.includes('99990'));
});

test('v6.8.6 [TC12] Strict VND money parser & bindVndMoneyInput (empty vs 0, ambiguous rejection, inp.oninput compat)', async () => {
  const cmi = await importEsm('src', 'utils', 'CurrencyMarkupInput.js');

  assert.equal(cmi.formatVndNumberDots(2000000), '2.000.000');
  assert.equal(cmi.formatVndNumberDots(0), '0');
  assert.equal(cmi.formatVndNumberDots(null), '');

  assert.deepEqual(cmi.parseStrictVndInput('2000000'), { ok: true, value: 2000000, isEmpty: false, error: '', message: '' });
  assert.deepEqual(cmi.parseStrictVndInput('2.000.000'), { ok: true, value: 2000000, isEmpty: false, error: '', message: '' });
  assert.deepEqual(cmi.parseStrictVndInput('2,000,000'), { ok: true, value: 2000000, isEmpty: false, error: '', message: '' });
  assert.equal(cmi.parseStrictVndInput('').isEmpty, true);
  assert.equal(cmi.parseStrictVndInput('').value, null);
  assert.equal(cmi.parseStrictVndInput('0').isEmpty, false);
  assert.equal(cmi.parseStrictVndInput('0').value, 0);

  for (const bad of ['2.5', '1.500,50', '1.20.000', '2tr']) {
    const res = cmi.parseStrictVndInput(bad);
    assert.equal(res.ok, false, `Must reject ambiguous VND '${bad}'`);
    assert.equal(res.error, 'AMBIGUOUS_VND_FORMAT');
  }
});

test('v6.8.6 [TC13 & TC14] KPI 170-row Lazy Read-Through (leading zeros, Zero-Wipe, 10/2026 vs 12/2026, 0 UI sync btn) & Subrequest cap', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/mgr_dn@timestravel.vn', { active: true, staffRole: 'manager', name: 'QL ĐN', staffId: 'NV005', branch: 'Đà Nẵng', branchCode: 'VPĐN' });

  // Populate mock Google Sheet KPI with 170 rows across 2026-01..2026-10 (16 rows in 2026-10 including leading-zero '003', '012')
  const sheetRows = [['Kỳ', 'Mã nhân viên', 'Văn phòng', 'KPI được giao (VND)']];
  for (let m = 1; m <= 9; m++) {
    const ym = `2026-0${m}`;
    for (let s = 1; s <= 17; s++) {
      sheetRows.push([ym, String(s).padStart(3, '0'), s % 2 === 0 ? 'VPĐN' : 'VPHN', String(50000000 + s * 1000000)]);
    }
  }
  // 2026-10: exact 16 keys (8 VPĐN, 8 VPHN) -> total 9*17 + 16 = 169 + 1 extra in 2026-01 = 170
  sheetRows.push(['2026-01', '099', 'VPPT', '45000000']);
  for (let s = 1; s <= 16; s++) {
    sheetRows.push(['2026-10', String(s).padStart(3, '0'), s <= 8 ? 'VPĐN' : 'VPHN', String(80000000 + s * 500000)]);
  }
  plat.gsheetState.valuesByRange.set("1LmMi5qyHJkoZUDf1hsTeUXoEObHyZfpjHT3XgjrSzj0::'KPI giao theo tháng'!A1:D1000", sheetRows);

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_f', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const mgrJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_m', email: 'mgr_dn@timestravel.vn' });

  const callsBefore = plat.calls.length;
  const kpi10 = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, { action: 'list_kpi_targets', ym: '2026-10' }),
    env,
    fetcher: plat.fetcher
  })).json();
  const coldSubreqs = plat.calls.length - callsBefore;
  assert.equal(kpi10.ok, true);
  assert.equal(kpi10.periodHasData, true);
  assert.equal(kpi10.targetCount, 16);
  assert.equal(kpi10.targets['003']?.kpiTargetVnd, 81500000, 'Must preserve leading zero 003');
  assert.ok(coldSubreqs <= 18, `Cold KPI sync subrequests (${coldSubreqs}) should stay well under Cloudflare 50 limit`);

  // Manager VPĐN only sees VPĐN branch (8 rows)
  const kpiMgr = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', mgrJwt, { action: 'list_kpi_targets', ym: '2026-10' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(kpiMgr.targetCount, 8);
  assert.ok(Object.values(kpiMgr.targets).every((t) => t.branchCode === 'VPĐN'));

  // Missing month 2026-12 -> periodHasData: false, exact Vietnamese message, 0 re-fetch during TTL
  const sheetsCallsBefore12 = plat.calls.filter((c) => c.url.includes('sheets.googleapis.com')).length;
  const kpi12 = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, { action: 'list_kpi_targets', ym: '2026-12' }),
    env,
    fetcher: plat.fetcher
  })).json();
  const sheetsCallsAfter12 = plat.calls.filter((c) => c.url.includes('sheets.googleapis.com')).length;
  assert.equal(kpi12.periodHasData, false);
  assert.equal(kpi12.periodMessage, 'Chưa có dữ liệu KPI kỳ này');
  assert.equal(kpi12.targetCount, 0);
  assert.equal(sheetsCallsAfter12, sheetsCallsBefore12, 'TTL must prevent redundant Sheets API calls');

  // Verify 0 manual Sync KPI button in OpsFinanceDrawer.js
  assert.equal(read('src/views/ops/OpsFinanceDrawer.js').includes('Đồng bộ từ File KPI'), false);

  // TC14: Batch limit enforcement (> 10 transactions rejected 400 BATCH_LIMIT_EXCEEDED)
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });
  const tooMany = Array.from({ length: 11 }, (_, i) => ({ bankTxRef: `FT_${i}`, txDate: '2026-12-20', direction: 'IN', amount: 1000000, confirmedAllocationCell: '' }));
  const capRes = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, { action: 'import_reconcile_sheet', rows: tooMany }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(capRes.status, 400);
  assert.equal((await capRes.json()).error, 'BATCH_LIMIT_EXCEEDED');
});

test('v6.8.6 [TC15] Hygiene: Zero-Emoji Ops, Zero-CDN, Zero-KB CTV Isolation (OpsVietQr) & 4-file v6.8.6 version parity', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of ['src/utils/OpsVietQr.js', 'src/utils/OpsXlsxBuilder.js', 'functions/_lib/opsFirestore.js', 'functions/_lib/opsFinanceSchema.js']) {
    const txt = read(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
  const staticOpsRe = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:OpsVietQr\.js|views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js)['"]/m;
  for (const entry of ['assets/prompt4.js', 'assets/pilot5.js', 'assets/pwa.js']) {
    assert.doesNotMatch(read(entry), staticOpsRe);
  }
  const curVer = JSON.parse(read('version.json')).version;
  assert.ok(/^6\.8\.\d+$/.test(curVer));
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${curVer}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${curVer}'`));
  assert.ok(read('sw.js').includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${curVer}'`));
});
