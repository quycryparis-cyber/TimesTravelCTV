'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');
let Window;
try {
  ({ Window } = require(resolveWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function makeRsa(kid = 'kid-v6820-shared') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6820-shared');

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
  const gsheetValues = new Map();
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
      updateTime: '2026-12-20T15:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6820-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      const m = url.match(/\/spreadsheets\/([^/?:]+)/);
      const sid = m ? m[1] : '';
      if (url.includes('/values:batchGet')) {
        const parsed = new URL(url);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((r) => ({
          range: r,
          values: gsheetValues.get(`${sid}::${r}`) || []
        }));
        return new Response(JSON.stringify({ spreadsheetId: sid, valueRanges }), { status: 200 });
      }
      if (url.includes('/values/')) {
        const rawRange = decodeURIComponent(url.split('/values/')[1].split('?')[0]);
        const vals = gsheetValues.get(`${sid}::${rawRange}`) || [];
        return new Response(JSON.stringify({ range: rawRange, values: vals }), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-20T15:00:00Z' })) }), { status: 200 });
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

  return { docs, calls, gsheetValues, setDoc, getDoc, fetcher };
}

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: 'hmac-v6820-test-secret',
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
    ...extra
  };
}

function makeReq(url, jwt, bodyObj, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
}

const ORDERS_URL = 'https://ctv.timestravel.vn/api/ops-orders';
const EMAIL_URL = 'https://ctv.timestravel.vn/api/ops-email';
const vnToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);

async function setupOrders() {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Kieu Giang', branch: 'VPDN', staffId: 'NV009' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s1', email: 'sales1@timestravel.vn' });
  const call = async (mod, url, payload) => {
    const res = await mod.onRequestPost({ request: makeReq(url, salesJwt, payload), env, fetcher: plat.fetcher });
    return { status: res.status, body: await res.json() };
  };
  return { plat, ordersMod, emailMod, call };
}

function quickItem(extra = {}) {
  return {
    serviceType: 'hotel',
    supplierName: 'Khach san Bien',
    checkIn: '2027-03-01',
    checkOut: '2027-03-03',
    adults: 2,
    children: 2,
    sellingAmount: 3000000,
    roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, bedType: 'double', unitNet: 1000000 }],
    ...extra
  };
}

test('v6.8.20 [E1] #7 idempotency: create_quick & create_detailed twice with same key return the SAME order (no duplicate TIMESBK)', async () => {
  const { plat, ordersMod, call } = await setupOrders();
  const payload = { action: 'create_quick', idempotencyKey: 'idem_quick_1', guestRepName: 'Khach A', items: [quickItem()] };
  const r1 = await call(ordersMod, ORDERS_URL, payload);
  const r2 = await call(ordersMod, ORDERS_URL, payload);
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.idempotent, true);
  assert.equal(r1.body.orderCode, r2.body.orderCode);
  const orderDocs = [...plat.docs.keys()].filter((k) => /^ops_orders\/TIMESBK/.test(k));
  assert.equal(orderDocs.length, 1, 'only 1 order doc must exist after double-tap');

  const detPayload = { action: 'create_detailed', idempotencyKey: 'idem_det_1', order: { guestRepName: 'Khach B' }, items: [quickItem()] };
  const d1 = await call(ordersMod, ORDERS_URL, detPayload);
  const d2 = await call(ordersMod, ORDERS_URL, detPayload);
  assert.equal(d1.status, 201);
  assert.equal(d2.status, 200);
  assert.equal(d1.body.order.orderCode, d2.body.order.orderCode);
  assert.notEqual(d1.body.order.orderCode, r1.body.orderCode);
  assert.equal([...plat.docs.keys()].filter((k) => /^ops_orders\/TIMESBK/.test(k)).length, 2);
});

// Updated per v6.8.41 T22-M03: bookingDate immutable server GMT+7; silently ignores legacy backfillReferenceDate while preserving historical docs
test('v6.8.20 [E2] #6* & #15 bookingDate immutable server GMT+7: create stamps VN today / rejects invalid; update_header blocks mutation & silently ignores legacy backfillReferenceDate', async () => {
  const { plat, ordersMod, call } = await setupOrders();

  const def = await call(ordersMod, ORDERS_URL, { action: 'create_quick', guestRepName: 'A', items: [quickItem()] });
  assert.equal(def.status, 201);
  assert.equal(def.body.order.bookingDate, vnToday());

  const blank = await call(ordersMod, ORDERS_URL, { action: 'create_quick', guestRepName: 'A', bookingDate: '', items: [quickItem()] });
  assert.equal(blank.body.order.bookingDate, vnToday());

  // Client-supplied past/future bookingDate is overridden by immutable server GMT+7 date; legacy backfillReferenceDate is silently ignored (version-skew v6.8.40)
  const exp = await call(ordersMod, ORDERS_URL, { action: 'create_quick', guestRepName: 'A', bookingDate: '2027-01-15', backfillReferenceDate: '2027-01-15', items: [quickItem()] });
  assert.equal(exp.status, 201);
  assert.equal(exp.body.order.bookingDate, vnToday());
  assert.equal(exp.body.order.backfillReferenceDate, undefined);

  const bad = await call(ordersMod, ORDERS_URL, { action: 'create_quick', guestRepName: 'A', bookingDate: '2027-02-30', items: [quickItem()] });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'INVALID_BOOKING_DATE');

  const det = await call(ordersMod, ORDERS_URL, { action: 'create_detailed', order: { guestRepName: 'B', bookingDate: '2027-04-09', backfillReferenceDate: '2027-04-09' }, items: [quickItem()] });
  assert.equal(det.status, 201);
  assert.equal(det.body.order.bookingDate, vnToday());
  assert.equal(det.body.order.backfillReferenceDate, undefined);
  const detDef = await call(ordersMod, ORDERS_URL, { action: 'create_detailed', order: { guestRepName: 'B' }, items: [quickItem()] });
  assert.equal(detDef.body.order.bookingDate, vnToday());
  const detBad = await call(ordersMod, ORDERS_URL, { action: 'create_detailed', order: { guestRepName: 'B', bookingDate: 'abc' }, items: [quickItem()] });
  assert.equal(detBad.status, 400);

  // Legacy order with historical bookingDate "" & backfillReferenceDate must preserve BOTH untouched on update_header; modifying bookingDate is blocked 400 BOOKING_DATE_IMMUTABLE
  const code = def.body.orderCode;
  const stored = plat.getDoc(`ops_orders/${code}`);
  plat.setDoc(`ops_orders/${code}`, { ...stored, bookingDate: '', backfillReferenceDate: '2026-05-10' });
  const noKey = await call(ordersMod, ORDERS_URL, { action: 'update_header', orderCode: code, patch: { guestRepName: 'Khach Moi' } });
  assert.equal(noKey.status, 200);
  assert.equal(noKey.body.order.bookingDate, '');
  assert.equal(plat.getDoc(`ops_orders/${code}`).bookingDate, '');
  assert.equal(plat.getDoc(`ops_orders/${code}`).backfillReferenceDate, '2026-05-10', 'historical backfillReferenceDate preserved');

  const setIt = await call(ordersMod, ORDERS_URL, { action: 'update_header', orderCode: code, patch: { bookingDate: '2027-02-02' } });
  assert.equal(setIt.status, 400);
  assert.equal(setIt.body.error, 'BOOKING_DATE_IMMUTABLE');

  // Legacy v6.8.40 client sending backfillReferenceDate on update_header is silently ignored (0 error, historical value preserved)
  const setRef = await call(ordersMod, ORDERS_URL, { action: 'update_header', orderCode: code, patch: { backfillReferenceDate: '2027-02-02' } });
  assert.equal(setRef.status, 200);
  assert.equal(setRef.body.order.backfillReferenceDate, '2026-05-10');
  assert.equal(setRef.body.order.bookingDate, '');
});

test('v6.8.20 [E3] #4 3-layer child ages saved on create_quick / create_detailed / upsert_item + compat childAgesText', async () => {
  const { plat, ordersMod, emailMod, call } = await setupOrders();

  const q = await call(ordersMod, ORDERS_URL, {
    action: 'create_quick',
    guestRepName: 'A',
    items: [quickItem({ childAgesRaw: '  4, 2-2-22  ' })]
  });
  assert.equal(q.status, 201);
  const it = q.body.items[0];
  assert.equal(it.childAgesRaw, '4, 2-2-22');
  assert.equal(it.childAgesEntries.length, 2);
  assert.deepEqual(it.childAgesPublic, [4, 5]);
  assert.equal(it.childAgesText, '4,5');
  assert.equal(JSON.stringify(it.childAgesPublic).includes('-'), false, 'public layer holds integers only');

  const tooLong = await call(ordersMod, ORDERS_URL, {
    action: 'create_quick',
    guestRepName: 'A',
    items: [quickItem({ childAgesRaw: ('4, '.repeat(120)).trim() })]
  });
  assert.equal(tooLong.status === 400 || tooLong.status === 201, true);
  if (tooLong.status === 201) assert.ok(tooLong.body.items[0].childAgesRaw.length <= 240);

  const badAge = await call(ordersMod, ORDERS_URL, {
    action: 'create_quick',
    guestRepName: 'A',
    items: [quickItem({ childAgesRaw: '25' })]
  });
  assert.equal(badAge.status, 400);

  const det = await call(ordersMod, ORDERS_URL, {
    action: 'create_detailed',
    order: { guestRepName: 'B' },
    items: [quickItem({ childAgesRaw: '3-3-23, 8' })]
  });
  assert.equal(det.status, 201);
  assert.equal(det.body.items[0].childAgesRaw, '3-3-23, 8');
  assert.deepEqual(det.body.items[0].childAgesPublic, [3, 8]);

  // Legacy payload (childAgesText only) stays compatible
  const legacy = await call(ordersMod, ORDERS_URL, {
    action: 'create_quick',
    guestRepName: 'A',
    items: [quickItem({ childAgesText: '1,4' })]
  });
  assert.equal(legacy.body.items[0].childAgesText, '1,4');
  assert.equal(legacy.body.items[0].childAgesRaw, '');
  assert.deepEqual(legacy.body.items[0].childAgesPublic, [1, 4]);

  // upsert_item stores the 3 layers
  const up = await call(ordersMod, ORDERS_URL, {
    action: 'upsert_item',
    orderCode: q.body.orderCode,
    item: quickItem({ itemId: it.itemId, childAgesRaw: '2-2-22, 4' })
  });
  assert.equal(up.status, 200);
  const upItem = (up.body.items || []).find((x) => x.itemId === it.itemId) || up.body.item;
  assert.equal(upItem.childAgesRaw, '2-2-22, 4');
  assert.deepEqual(upItem.childAgesPublic, [5, 4]);

  // Email preview uses the exact Sales typing, one single line
  const prev = await call(emailMod, EMAIL_URL, {
    action: 'preview_booking_email',
    orderCode: det.body.order.orderCode,
    itemId: det.body.items[0].itemId
  });
  assert.equal(prev.body.ok, true);
  assert.ok(prev.body.bodyText.includes('- Trẻ em: 2 bé (ngày sinh: 3-3-23 và 8 tuổi)') || prev.body.bodyText.includes('- Trẻ em: 2 bé (8 tuổi và ngày sinh: 3-3-23)'));
  assert.equal(prev.body.bodyText.includes('Tuổi trẻ em'), false);
  assert.equal(prev.body.bodyText.match(/Trẻ em:/g).length, 1);
  assert.ok(plat.docs.size > 0);
});

test('v6.8.20 [E4] #4 applyChildrenEmailLineToBody: 4 exact formats + legacy compat + single line', async () => {
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const mk = (extra) => {
    const item = { serviceType: 'hotel', supplierName: 'KS', checkIn: '2027-03-01', checkOut: '2027-03-03', adults: 2, children: 2, ...extra };
    const built = schema.buildBookingEmailPayload({ order: { orderCode: 'TIMESBK1', guestRepName: 'A' }, item });
    return emailMod.applyChildrenEmailLineToBody(built.bodyText, item);
  };
  assert.ok(mk({}).includes('\n- Trẻ em: 2 bé\n'));
  assert.ok(mk({ childAgesRaw: '4, 8' }).includes('- Trẻ em: 2 bé (4 tuổi, 8 tuổi)'));
  assert.ok(mk({ childAgesRaw: '2-2-22, 3-3-23' }).includes('- Trẻ em: 2 bé (ngày sinh: 2-2-22 và 3-3-23)'));
  assert.ok(mk({ childAgesRaw: '4, 2-2-22' }).includes('- Trẻ em: 2 bé (4 tuổi và ngày sinh: 2-2-22)'));
  const typed = mk({ childAgesRaw: '4, 8', childAgesText: '4,8' });
  assert.equal(typed.match(/Trẻ em:/g).length, 1);
  assert.equal(typed.includes('Tuổi trẻ em'), false);
  // legacy order that only has childAgesText keeps the old bullet (v6.8.7 contract)
  assert.ok(mk({ childAgesText: '0,4' }).includes('- Tuổi trẻ em: Dưới 1 tuổi, 4 tuổi'));
  // 0 children: no line at all
  assert.equal(mk({ children: 0 }).includes('Trẻ em'), false);
});

test('v6.8.20 [E5] #9 server: exactly one [GẤP] prefix (normalizeUrgentSubject)', async () => {
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const f = emailMod.normalizeUrgentSubject;
  assert.equal(f('[GẤP] [GẤP]  KS | A', true), '[GẤP] KS | A');
  assert.equal(f('KS | A', true), '[GẤP] KS | A');
  assert.equal(f('[GẤP] [GẤP] KS | A', false), 'KS | A');
  assert.equal(f('[GẤP] [GẤP] KS | A'), '[GẤP] KS | A');
  assert.equal(f('KS | A'), 'KS | A');
});

function makeEmailCtx(doc, extra = {}) {
  const calls = { preview: [], send: [], sim: [] };
  const mkPreview = (args) => {
    const base = args.itemId === 'i2' ? 'KS Hai | TIMESBK9 | A' : 'KS Mot | TIMESBK9 | A';
    return {
      preview: {
        subject: args.itemId === 'i1' && args.urgent ? `[GẤP] [GẤP] ${base}` : (args.urgent ? `[GẤP] ${base}` : base),
        bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK9\n- Trẻ em: 2 bé (4 tuổi, 8 tuổi)',
        to: 'ks@example.com',
        itemStatus: 'draft_unsent',
        dataEnv: 'pilot',
        cc: [],
        supplierCode: 'KS0001'
      }
    };
  };
  const client = {
    previewBookingEmail: async (args) => { calls.preview.push(args); return mkPreview(args); },
    getEmailThread: async () => null,
    getOrderDetail: async () => ({ order: { orderCode: 'TIMESBK9', totalReceivable: 5000000, actualReceived: 0 }, items: [{ itemId: 'i1' }, { itemId: 'i2' }] }),
    sendItemEmail: async (args) => { calls.send.push(args); return { ok: true, sendStatus: 'preview_blocked', previewOnly: true }; },
    simulatePilotEmailSend: async (args) => { calls.sim.push(args); return { ok: true }; }
  };
  return {
    calls,
    ctx: {
      doc,
      client,
      bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } },
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {},
      ...extra
    }
  };
}

test('v6.8.20 [E6] #9 view: single GẤP switch right before Gửi email, isolated per itemId, never doubles [GẤP]', async () => {
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const { ctx, calls } = makeEmailCtx(doc);
  const dispose = viewMod.renderOpsEmailPreviewView(host, ctx, {
    orderCode: 'TIMESBK9',
    itemId: 'i1',
    items: [{ itemId: 'i1', supplierName: 'KS Mot' }, { itemId: 'i2', supplierName: 'KS Hai' }],
    urgent: true
  });
  await sleep(60);

  assert.equal(host.querySelectorAll('[data-urgent-toggle]').length, 1, 'exactly one GẤP switch');
  let toggleWrap = host.querySelector('[data-urgent-toggle]');
  let sendBtn = host.querySelector('[data-email-action="send"]');
  assert.equal(toggleWrap.nextElementSibling, sendBtn, 'switch sits right before Gửi email');
  assert.ok(toggleWrap.textContent.includes('Đánh dấu booking GẤP'));
  let chk = toggleWrap.querySelector('input');
  let subj = host.querySelector('.ops-subject-input');
  assert.equal(chk.checked, true);
  assert.equal(subj.value, '[GẤP] KS Mot | TIMESBK9 | A', 'opening a draft with repeated prefix collapses to one');
  assert.equal(calls.preview[0].urgent, true);

  chk.checked = false;
  chk.dispatchEvent(new win.Event('change'));
  assert.equal(subj.value, 'KS Mot | TIMESBK9 | A');
  chk.checked = true;
  chk.dispatchEvent(new win.Event('change'));
  chk.dispatchEvent(new win.Event('change'));
  assert.equal(subj.value, '[GẤP] KS Mot | TIMESBK9 | A');
  assert.equal((subj.value.match(/\[GẤP\]/g) || []).length, 1);

  // Switch to supplier 2 -> its own state (off), no leakage
  host.querySelector('[data-switch-item-id="i2"]').click();
  await sleep(60);
  assert.equal(calls.preview[calls.preview.length - 1].itemId, 'i2');
  assert.equal(calls.preview[calls.preview.length - 1].urgent, false);
  chk = host.querySelector('[data-urgent-toggle] input');
  subj = host.querySelector('.ops-subject-input');
  assert.equal(chk.checked, false);
  assert.equal(subj.value.includes('[GẤP]'), false);

  // Back to supplier 1 -> still urgent
  host.querySelector('[data-switch-item-id="i1"]').click();
  await sleep(60);
  assert.equal(host.querySelector('[data-urgent-toggle] input').checked, true);
  assert.equal(host.querySelector('.ops-subject-input').value, '[GẤP] KS Mot | TIMESBK9 | A');

  // Send passes the isolated flag and a single-prefix subject
  host.querySelector('[data-email-action="send"]').click();
  await sleep(60);
  assert.equal(calls.send.length, 1);
  assert.equal(calls.send[0].itemId, 'i1');
  assert.equal(calls.send[0].urgent, true);
  assert.equal(calls.send[0].subject.startsWith('[GẤP] [GẤP]'), false);
  dispose();
});

test('v6.8.20 [E7] #10 view: inline QR block directly below email preview (Quick Order only), pending-attach blocks QR but not email', async () => {
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  const mount = async (params) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const { ctx, calls } = makeEmailCtx(doc);
    const dispose = viewMod.renderOpsEmailPreviewView(host, ctx, {
      orderCode: 'TIMESBK9',
      itemId: 'i1',
      items: [{ itemId: 'i1', supplierName: 'KS Mot' }],
      ...params
    });
    await sleep(60);
    return { host, calls, dispose };
  };

  const normal = await mount({});
  assert.equal(normal.host.querySelector('[data-quick-order-qr-host]'), null, 'no QR outside Quick Order flow');
  normal.dispose();

  const quick = await mount({ fromQuickOrder: true });
  const qrHost = quick.host.querySelector('[data-quick-order-qr-host]');
  assert.ok(qrHost, 'QR host present');
  const wrap = qrHost.parentElement;
  assert.equal(wrap.lastElementChild, qrHost, 'QR is the LAST block (below the email preview card)');
  assert.equal(qrHost.previousElementSibling.classList.contains('ops-card'), true);
  assert.ok(qrHost.querySelector('[data-qr-block="order-payment-qr"]'));
  assert.ok(qrHost.textContent.includes('QR thu tiền khách'));
  assert.ok(qrHost.textContent.includes('TIMESBK9'), 'transfer memo is the orderCode');
  assert.ok(qrHost.querySelector('[data-qr-pilot-banner="1"]'), 'red Pilot banner kept');
  const topArea = quick.host.querySelector('.ops-page-title').parentElement;
  assert.equal(/QR/.test(topArea.textContent), false, 'no QR jump button at the top');
  // QR never leaks into the supplier email body
  assert.equal(/VietQR|QR thu tiền/.test(quick.host.querySelector('[data-email-field="bodyText"]').value), false);
  quick.dispose();

  const pending = await mount({ allowOverRemainingQr: true, pendingAttach: true });
  const pq = pending.host.querySelector('[data-quick-order-qr-host]');
  assert.ok(pq.textContent.includes('Gắn mã nội bộ để tạo QR'));
  assert.ok(pq.querySelector('[data-qr-pending-blocked="1"]'));
  const send = pending.host.querySelector('[data-email-action="send"]');
  assert.equal(send.disabled, false, 'supplier email can still be sent');
  send.click();
  await sleep(60);
  assert.equal(pending.calls.send.length, 1);
  assert.equal(/QR/.test(pending.calls.send[0].bodyText), false);
  pending.dispose();
});

test('v6.8.20 [E8] static contracts + hygiene (0 emoji, 0 CDN) on the 3 owned source files', () => {
  const view = read('src/views/ops/OpsEmailPreviewView.js');
  const email = read('functions/api/ops-email.js');
  const orders = read('functions/api/ops-orders.js');
  assert.ok(view.includes('urgentByItemId'));
  assert.ok(view.includes('Đánh dấu booking GẤP'));
  assert.ok(view.includes('/^(?:\\[GẤP\\]\\s*)+/u'));
  assert.ok(view.includes("from '../../utils/OpsVietQr.js'"));
  assert.ok(view.includes('allowOverRemaining: true'));
  assert.ok(email.includes('formatChildrenEmailLine'));
  assert.ok(orders.includes("Object.prototype.hasOwnProperty.call(patch, 'bookingDate')"));
  assert.ok(orders.includes('childAgesRaw') && orders.includes('childAgesEntries') && orders.includes('childAgesPublic'));
  assert.ok(orders.includes('idempotencyKey'));

  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const [name, src] of [['view', view], ['email', email], ['orders', orders]]) {
    assert.equal(emojiRe.test(src), false, `${name} must have 0 emoji`);
    assert.equal(cdnRe.test(src), false, `${name} must have 0 external CDN`);
  }
});

test('v6.8.20 [E9] claim_ctv_request carries childAgesRaw (re-derives entries/public) and tolerates stale invalid raw', async () => {
  const { plat, ordersMod, call } = await setupOrders();
  plat.setDoc('portal_orders/REQ_CA_1', {
    requestId: 'REQ_CA_1', hotelName: 'Khach san Bien', checkIn: '2027-03-01', checkOut: '2027-03-03',
    adults: 2, children: 2, childAgesRaw: '4, 2-2-22', childAgesPublic: [4, 5], guestName: 'Khach CTV'
  });
  const ok = await call(ordersMod, ORDERS_URL, { action: 'claim_ctv_request', requestId: 'REQ_CA_1', guestRepName: 'Khach CTV' });
  assert.equal(ok.status === 200 || ok.status === 201, true, JSON.stringify(ok.body).slice(0, 300));
  const it = ok.body.items[0];
  assert.equal(it.childAgesRaw, '4, 2-2-22');
  assert.equal(it.childAgesEntries.length, 2);
  assert.deepEqual(it.childAgesPublic, [4, 5]);

  plat.setDoc('portal_orders/REQ_CA_2', {
    requestId: 'REQ_CA_2', hotelName: 'Khach san Bien', checkIn: '2027-03-01', checkOut: '2027-03-03',
    adults: 2, children: 1, childAgesRaw: '31-2-22', childAgesPublic: [3], guestName: 'Khach CTV 2'
  });
  const stale = await call(ordersMod, ORDERS_URL, { action: 'claim_ctv_request', requestId: 'REQ_CA_2', guestRepName: 'Khach CTV 2' });
  assert.equal(stale.status === 200 || stale.status === 201, true, 'invalid CTV raw must not block conversion');
  assert.equal(stale.body.items[0].childAgesRaw, '');
  assert.deepEqual(stale.body.items[0].childAgesPublic, [3]);
});

test('v6.8.20 [E10] #10 QR remaining reads params.remainingReceivable (fallback order total - received)', async () => {
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const { ctx } = makeEmailCtx(doc);
  ctx.client.getOrderDetail = async () => ({ order: { orderCode: 'TIMESBK9' }, items: [{ itemId: 'i1' }] });
  viewMod.renderOpsEmailPreviewView(host, ctx, {
    orderCode: 'TIMESBK9', itemId: 'i1', items: [{ itemId: 'i1' }],
    fromQuickOrder: true, totalReceivable: 5000000, remainingReceivable: 1200000
  });
  await sleep(60);
  const qr = host.querySelector('[data-quick-order-qr-host]');
  assert.ok(qr.textContent.includes('1.200.000'), qr.textContent.slice(0, 300));
});
