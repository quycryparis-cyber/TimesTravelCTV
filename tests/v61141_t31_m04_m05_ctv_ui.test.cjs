'use strict';

/**
 * Times Travel CTV v6.11.41 (Thẻ 31 — Worker w41-m04-m05-ctv)
 * Verifies sister Linh Khanh's acceptance fixes for M04 & M05:
 *  1. M04 Backend (`ops-orders.js`):
 *     - Tab "Cần xử lý" (`actionable`/`pending`) strictly EXCLUDES "Đang xử lý" (`in_progress`) & "Đã xong" (`done`).
 *     - `actionableCount` counts ONLY unclaimed pending items.
 *     - Tab "Tất cả" deduplicates by canonical requestId.
 *     - `backfill_ctv_request_short_codes` & `list_ctv_requests` map legacy TT-07B387 / TT-A6C06A / ORD_... to HT/BS/GIA
 *       while preserving original ID & legacyRequestId.
 *     - Sales RBAC isolation, Founder sees all, zero auto-route IT/Product.
 *  2. M04 Ops UI (`OpsCtvRequestsView.js`):
 *     - "Cần xử lý" excludes "Đang xử lý", header badge === pendingLocal, "Tất cả" dedupes duplicates.
 *     - Legacy TT-07B387 -> HT-07B387, TT-A6C06A -> BS-A6C06A.
 *     - Claiming updates badge immediately, closing inline panel removes from "Cần xử lý" -> visible in "Đang xử lý".
 *     - Booking allocates TIMESBK only on Save and reopens without duplicate.
 *  3. M04 CTV Mobile & Cards (`CtvHub.js` + `assets/prompt4.css`):
 *     - Vé Cáp Treo Sapa Sun World Fansipan Legend (25/12/2026, 2 vé, 1.328.000đ, even with legacy rooms: 1) shows "2 vé", NEVER "1 phòng".
 *     - "Góp ý để web tiện hơn" (23/12, TT-07B387 without shortCode) shows "HT-07B387", 0 duplicate title/subtitle, 0 loose "Yêu cầu".
 *     - Mobile CSS (@media max-width: 768px) resets `.tt-ctv-orders-search-row` flex to `0 0 auto` (eliminating ~200px blank gap).
 *  4. M05 Mobile 2 Fixed Blocks + 2 Preserved Blocks (`CtvHub.js` + `assets/prompt4.css`):
 *     - Preserves Hero card (with `#FFFFFF` title contrast fix) & 2027 Đặc quyền thành viên table.
 *     - Block 1: 4 point tiles in 2x2 grid showing ONLY Label + Value; long explanations moved into `?` popover.
 *     - Block 2: "Kho ưu đãi CTV" + `?` on 1 single nowrap row; 2 repetitive paragraphs moved into `?` popover;
 *       each voucher program card compact (Name, Value, Expiry, Status) with full conditions collapsed behind "Chi tiết".
 *  5. Hygiene: 0 Unicode Emoji, 0 External CDN, 0 static `src/views/ops/*` import in `CtvHub.js`.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readSrc = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

function makeRsa(kid = 'kid-v61141-m04m05') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, name = '', role = 'sales', isSuperAdmin = false }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      name,
      role,
      isSuperAdmin,
      iat: now - 10,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeOccFirestore(edgeAuth, pubJwk) {
  const docs = new Map();
  const versions = new Map();
  const txReads = new Map();
  let txSeq = 1;

  const setDoc = (rel, data) => {
    docs.set(rel, structuredClone(data));
    versions.set(rel, (versions.get(rel) || 0) + 1);
  };
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);
  const listCol = (colName) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${colName}/`) && !k.slice(colName.length + 1).includes('/')) {
        out.push({ id: k.slice(colName.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  };

  function toDocPayload(rel, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${rel}`,
      fields,
      updateTime: '2026-12-28T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-w41-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      const txId = `tx_${txSeq++}`;
      txReads.set(txId, new Map());
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      const body = JSON.parse(init.body || '{}');
      if (body.transaction) txReads.delete(body.transaction);
      return new Response('{}', { status: 200 });
    }
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const txId = body.transaction || '';
      const readMap = txId ? txReads.get(txId) : null;
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (readMap && !readMap.has(rel)) readMap.set(rel, versions.get(rel) || 0);
        if (docs.has(rel)) return { found: toDocPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const txId = body.transaction || '';
      const readMap = txId ? txReads.get(txId) : null;
      if (readMap) {
        for (const [rel, snapVer] of readMap.entries()) {
          if ((versions.get(rel) || 0) !== snapVer) {
            txReads.delete(txId);
            return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED' } }), { status: 409 });
          }
        }
      }
      for (const w of (body.writes || [])) {
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
          versions.set(rel, (versions.get(rel) || 0) + 1);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = structuredClone(docs.get(rel));
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
          versions.set(rel, (versions.get(rel) || 0) + 1);
        }
      }
      if (txId) txReads.delete(txId);
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const u = new URL(url);
      const after = u.pathname.split('/documents/')[1] || '';
      const segs = after.split('/').filter(Boolean).map(decodeURIComponent);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = listCol(col).map((entry) => toDocPayload(`${col}/${entry.id}`, entry.data));
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toDocPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const prev = docs.has(rel) ? structuredClone(docs.get(rel)) : {};
        setDoc(rel, { ...prev, ...parsed });
        return new Response(JSON.stringify(toDocPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(kv = makeMockKv()) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SESSION_HMAC_SECRET: 'w41-sess-secret',
    TT_SEC_KV: kv,
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };
}

async function withDom(url = 'https://ctv.timestravel.vn/#hub', width = 390, height = 844, fn) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  for (const k of keys) {
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : win[k],
      configurable: true,
      writable: true
    });
  }
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    return await fn({ win, doc: win.document, host });
  } finally {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  }
}

test('v6.11.41 [TC01] ops-orders.js: Cần xử lý excludes Đang xử lý, actionableCount === pending, backfill TT-07B387/TT-A6C06A preserves original IDs', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const baseNow = Date.UTC(2026, 11, 28, 10, 0, 0);

  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  db.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Linh Khánh',
    staffRole: 'super_admin',
    staffId: 'NV001',
    active: true
  });
  db.setDoc('portal_admins/salesa@timestravel.vn', {
    email: 'salesa@timestravel.vn',
    name: 'Sales A',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    active: true
  });

  // 1) Pending unclaimed booking request (ORD_...) assigned to Sales A -> MUST be in Cần xử lý
  db.setDoc('portal_orders/ORD_SAPA_FANSIPAN_01', {
    requestId: 'ORD_SAPA_FANSIPAN_01',
    requestCode: 'ORD_SAPA_FANSIPAN_01',
    dataEnv: 'live',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Mới nhận',
    hotelName: 'Vé Cáp Treo Sapa Sun World Fansipan Legend',
    assignedSalesEmail: 'salesa@timestravel.vn',
    ctvName: 'CTV Minh',
    createdAt: '2026-12-25T08:00:00Z'
  });

  // 2) Claimed / Đang xử lý booking request -> MUST NOT be in Cần xử lý; MUST be in Đang xử lý!
  db.setDoc('portal_orders/ORD_IN_PROGRESS_02', {
    requestId: 'ORD_IN_PROGRESS_02',
    requestCode: 'ORD_IN_PROGRESS_02',
    dataEnv: 'live',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Đang xử lý',
    hotelName: 'Shilla Monogram Đà Nẵng',
    assignedSalesEmail: 'salesa@timestravel.vn',
    claimedBySalesEmail: 'salesa@timestravel.vn',
    claimedBySalesName: 'Sales A',
    ctvName: 'CTV Minh',
    createdAt: '2026-12-26T08:00:00Z'
  });

  // 3) Converted / Đã xong booking request -> MUST be in Đã xong
  db.setDoc('portal_orders/ORD_DONE_03', {
    requestId: 'ORD_DONE_03',
    requestCode: 'ORD_DONE_03',
    dataEnv: 'live',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Đã tạo đơn',
    linkedOrderCode: 'TIMESBK2801',
    hotelName: 'Furama Resort Đà Nẵng',
    assignedSalesEmail: 'salesa@timestravel.vn',
    claimedBySalesEmail: 'salesa@timestravel.vn',
    ctvName: 'CTV Minh',
    createdAt: '2026-12-24T08:00:00Z'
  });

  // 4) Legacy support ticket TT-07B387 ("Góp ý để web tiện hơn", unclaimed, stale web_admin team) -> HT & Cần xử lý & ownerTeam -> founder
  db.setDoc('portal_support_requests/TT-07B387', {
    id: 'TT-07B387',
    requestId: 'TT-07B387',
    requestCode: 'TT-07B387',
    dataEnv: 'live',
    status: 'NEW',
    title: 'Góp ý để web tiện hơn',
    ownerTeam: 'web_admin',
    ctvName: 'CTV Lan',
    createdAt: '2026-12-23T08:00:00Z'
  });

  // 5) Legacy support ticket TT-A6C06A ("Bổ sung bảng giá khách sạn", claimed/in_progress) -> BS & Đang xử lý!
  db.setDoc('portal_support_requests/TT-A6C06A', {
    id: 'TT-A6C06A',
    requestId: 'TT-A6C06A',
    requestCode: 'TT-A6C06A',
    dataEnv: 'live',
    status: 'IN_PROGRESS',
    title: 'Bổ sung bảng giá Wyndham Hội An',
    claimedByEmail: 'salesa@timestravel.vn',
    assignedOwnerEmail: 'salesa@timestravel.vn',
    ctvName: 'CTV Lan',
    createdAt: '2026-12-23T09:00:00Z'
  });

  const tokFounder = await mintJwt(edgeAuth, {
    uid: 'u-founder',
    email: 'book.timestravel@gmail.com',
    name: 'Linh Khánh',
    role: 'super_admin',
    isSuperAdmin: true
  });
  const tokSalesA = await mintJwt(edgeAuth, {
    uid: 'u-salesa',
    email: 'salesa@timestravel.vn',
    name: 'Sales A',
    role: 'sales'
  });

  const call = (tok, payload) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher,
    nowMs: baseNow
  });

  // 1. Founder checks "Cần xử lý" (actionable): MUST return ONLY the 2 unclaimed pending items (ORD_SAPA_FANSIPAN_01 & TT-07B387)!
  const fActionable = await (await call(tokFounder, { action: 'list_ctv_requests', unified: true, statusFilter: 'actionable' })).json();
  assert.equal(fActionable.ok, true);
  assert.deepEqual(
    fActionable.items.map((x) => x.requestId).sort(),
    ['ORD_SAPA_FANSIPAN_01', 'TT-07B387'],
    'Tab Cần xử lý MUST exclude Đang xử lý (ORD_IN_PROGRESS_02, TT-A6C06A) and Đã xong (ORD_DONE_03)'
  );
  assert.equal(fActionable.counts.actionableCount, 2, 'actionableCount MUST count ONLY unclaimed pending items');
  assert.equal(fActionable.inProgressCount, 2);
  assert.equal(fActionable.doneCount, 1);
  assert.equal(fActionable.counts.totalCount, 5);
  assert.equal(fActionable.shortPrefixCounts.GIA, 3);
  assert.equal(fActionable.shortPrefixCounts.HT, 1);
  assert.equal(fActionable.shortPrefixCounts.BS, 1);

  const htPending = fActionable.items.find((x) => x.requestId === 'TT-07B387');
  assert.equal(htPending.shortPrefix, 'HT');
  assert.equal(htPending.displayShortCode, 'HT-07B387');
  assert.equal(htPending.ownerTeam, 'founder', 'Unassigned support request must route to founder, never IT/web_admin');

  // 2. Founder checks "Đang xử lý": MUST return ONLY ORD_IN_PROGRESS_02 & TT-A6C06A
  const fInProgress = await (await call(tokFounder, { action: 'list_ctv_requests', unified: true, statusFilter: 'in_progress' })).json();
  assert.deepEqual(fInProgress.items.map((x) => x.requestId).sort(), ['ORD_IN_PROGRESS_02', 'TT-A6C06A']);
  assert.equal(fInProgress.items.find((x) => x.requestId === 'TT-A6C06A').shortPrefix, 'BS');
  assert.equal(fInProgress.items.find((x) => x.requestId === 'TT-A6C06A').displayShortCode, 'BS-A6C06A');

  // 3. Founder checks "Đã xong": MUST return ONLY ORD_DONE_03
  const fDone = await (await call(tokFounder, { action: 'list_ctv_requests', unified: true, statusFilter: 'done' })).json();
  assert.deepEqual(fDone.items.map((x) => x.requestId), ['ORD_DONE_03']);

  // 4. Sales A sees ONLY their assigned/claimed items (never unassigned TT-07B387!), and actionable === 1 (ORD_SAPA_FANSIPAN_01)
  const sActionable = await (await call(tokSalesA, { action: 'list_ctv_requests', unified: true, statusFilter: 'actionable' })).json();
  assert.deepEqual(sActionable.items.map((x) => x.requestId), ['ORD_SAPA_FANSIPAN_01']);
  assert.equal(sActionable.counts.actionableCount, 1);

  // 5. Backfill short codes (dryRun: false) assigns GIA/HT/BS accurately while keeping original IDs & legacyRequestId!
  const bfRes = await (await call(tokFounder, { action: 'backfill_ctv_request_short_codes', dryRun: false, dataEnv: 'live' })).json();
  assert.equal(bfRes.ok, true);
  assert.equal(bfRes.processedCount, 5);
  const byId = new Map(bfRes.assignments.map((a) => [a.requestId, a]));
  assert.equal(byId.get('TT-07B387').shortPrefix, 'HT');
  assert.equal(byId.get('TT-07B387').shortCode, 'HT0001');
  assert.equal(byId.get('TT-07B387').legacyRequestId, 'TT-07B387');
  assert.equal(byId.get('TT-A6C06A').shortPrefix, 'BS');
  assert.equal(byId.get('TT-A6C06A').shortCode, 'BS0001');
  assert.equal(byId.get('TT-A6C06A').legacyRequestId, 'TT-A6C06A');
  assert.equal(byId.get('ORD_SAPA_FANSIPAN_01').shortPrefix, 'GIA');
  assert.match(byId.get('ORD_SAPA_FANSIPAN_01').shortCode, /^GIA\d{4}$/);

  // Verify Firestore docs still live under original IDs with shortCode + legacyRequestId persisted
  assert.equal(db.getDoc('portal_support_requests/TT-07B387').shortCode, 'HT0001');
  assert.equal(db.getDoc('portal_support_requests/TT-07B387').legacyRequestId, 'TT-07B387');
  assert.equal(db.getDoc('portal_support_requests/TT-A6C06A').shortCode, 'BS0001');
  assert.equal(db.getDoc('portal_support_requests/TT-A6C06A').legacyRequestId, 'TT-A6C06A');
});

test('v6.11.41 [TC02] OpsCtvRequestsView: Cần xử lý excludes Đang xử lý, dedupes Tất cả, maps legacy TT-07B387/TT-A6C06A', async () => {
  const { renderOpsCtvRequestsView, computeCtvRequestTypeCounts } = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');

  const rawItems = [
    {
      requestId: 'TT-07B387',
      requestCode: 'TT-07B387',
      title: 'Góp ý để web tiện hơn',
      status: 'NEW',
      createdAt: '2026-12-23T08:00:00Z'
    },
    // Intentional duplicate of TT-07B387 to prove dedupe on Tất cả & counts!
    {
      requestId: 'TT-07B387',
      requestCode: 'TT-07B387',
      title: 'Góp ý để web tiện hơn',
      status: 'NEW',
      createdAt: '2026-12-23T08:00:00Z'
    },
    {
      requestId: 'TT-A6C06A',
      requestCode: 'TT-A6C06A',
      title: 'Bổ sung bảng giá Wyndham',
      status: 'Đang xử lý',
      claimedByEmail: 'sales1@timestravel.vn',
      claimedByName: 'Sales 1',
      createdAt: '2026-12-24T08:00:00Z'
    },
    {
      requestId: 'ORD_DONE_01',
      shortCode: 'GIA0009',
      hotelName: 'Furama Resort',
      linkedOrderCode: 'TIMESBK2809',
      status: 'Đã tạo đơn',
      createdAt: '2026-12-22T08:00:00Z'
    }
  ];

  const counts = computeCtvRequestTypeCounts(rawItems);
  assert.equal(counts.all, 3, 'Duplicate IDs must be deduplicated');
  assert.equal(counts.pendingCount, 1);
  assert.equal(counts.inProgressCount, 1);
  assert.equal(counts.doneCount, 1);
  assert.equal(counts.actionableCount, 1, 'actionableCount MUST equal pendingCount (1), NOT pending+inProgress (2)');

  await withDom('https://ctv.timestravel.vn/KLV', 1280, 900, async ({ doc, host }) => {
    const handle = renderOpsCtvRequestsView(host, {
      doc,
      actor: { email: 'book.timestravel@gmail.com', name: 'Linh Khánh', staffRole: 'super_admin', isSuperAdmin: true },
      requests: rawItems,
      client: {
        async claimCtvRequest() {
          return { ok: true, claimedByEmail: 'book.timestravel@gmail.com', claimedByName: 'Linh Khánh', status: 'Đang xử lý' };
        }
      }
    });

    // Default tab "Cần xử lý": ONLY TT-07B387 (display HT-07B387), badge === 1!
    assert.equal(host.querySelector('[data-ctv-header-count="1"]').textContent.trim(), '1');
    const pendingRows = [...host.querySelectorAll('[data-ctv-request-id]')];
    assert.equal(pendingRows.length, 1);
    assert.equal(pendingRows[0].getAttribute('data-ctv-request-id'), 'TT-07B387');
    assert.equal(pendingRows[0].querySelector('[data-ctv-display-code]').textContent.trim(), 'HT-07B387');

    // Tab "Đang xử lý": ONLY TT-A6C06A (display BS-A6C06A)
    host.querySelector('[data-ctv-status-tab="in_progress"]').click();
    const progRows = [...host.querySelectorAll('[data-ctv-request-id]')];
    assert.equal(progRows.length, 1);
    assert.equal(progRows[0].getAttribute('data-ctv-request-id'), 'TT-A6C06A');
    assert.equal(progRows[0].querySelector('[data-ctv-display-code]').textContent.trim(), 'BS-A6C06A');

    // Tab "Đã xong": ONLY ORD_DONE_01 (with Mở booking TIMESBK2809 button, 0 duplicate creation)
    host.querySelector('[data-ctv-status-tab="done"]').click();
    const doneRows = [...host.querySelectorAll('[data-ctv-request-id]')];
    assert.equal(doneRows.length, 1);
    assert.equal(doneRows[0].getAttribute('data-ctv-request-id'), 'ORD_DONE_01');
    assert.ok(doneRows[0].querySelector('[data-booking-linked="TIMESBK2809"]'));

    // Tab "Tất cả": strictly 3 unique rows (deduped)
    host.querySelector('[data-ctv-status-tab="all"]').click();
    assert.equal(host.querySelectorAll('[data-ctv-request-id]').length, 3);

    // Claiming TT-07B387 on "Cần xử lý" drops badge to 0, keeps inline Screen 2 open, then Đóng removes it from Cần xử lý!
    host.querySelector('[data-ctv-status-tab="actionable"]').click();
    host.querySelector('[data-ctv-request-id="TT-07B387"] [data-action="claim-ctv-request"]').click();
    await tick(30);
    assert.equal(host.querySelector('[data-ctv-header-count="1"]').textContent.trim(), '0');
    assert.ok(host.querySelector('[data-ctv-inline-reply-panel="TT-07B387"]'));
    host.querySelector('[data-action="close-inline-reply"]').click();
    assert.equal(host.querySelectorAll('[data-ctv-request-id]').length, 0, 'Claimed row leaves Cần xử lý once inline panel closes');

    host.querySelector('[data-ctv-status-tab="in_progress"]').click();
    assert.equal(host.querySelectorAll('[data-ctv-request-id]').length, 2, 'Claimed row now appears cleanly in Đang xử lý');

    handle.destroy();
  });
});

test('v6.11.41 [TC03] CtvHub M04 Mobile & Cards: Vé Cáp Treo Sapa = 2 vé (0 "1 phòng"), Góp ý = HT (0 duplicate title, 0 loose "Yêu cầu"), mobile gap CSS fixed', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const css = readSrc('assets', 'prompt4.css');

  // Verify mobile CSS fix for ~200px blank gap (desktop flex: 1 1 280px reset to flex: 0 0 auto in column toolbar!)
  const mobileBlock = css.slice(css.indexOf('@media (max-width: 768px)'));
  assert.match(mobileBlock, /\.tt-ctv-orders-search-row\{[\s\S]*?flex:\s*0\s+0\s+auto;/);
  assert.match(mobileBlock, /\.tt-ctv-orders-search-row\{[\s\S]*?flex-basis:\s*auto;/);

  await withDom('https://ctv.timestravel.vn/#hub', 390, 844, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'orders',
      user: { uid: 'ctv-linh', email: 'linh@ctv.vn' },
      remoteRequests: [
        {
          // Real bug case from T31-M04-the-yeu-cau-chua-dung.png: ticket order with legacy rooms: 1 defaulted!
          requestId: 'ORD_FANSIPAN_2512',
          hotelName: 'Vé Cáp Treo Sapa Sun World Fansipan Legend',
          visitDate: '2026-12-25',
          rooms: 1,
          roomsCount: 1,
          totalVnd: 1328000,
          status: 'Mới nhận',
          ctvUid: 'ctv-linh',
          ctvEmail: 'linh@ctv.vn',
          items: [
            { name: 'Vé cáp treo người lớn', qtyLabel: '1 vé', amount: 802000 },
            { name: 'Vé cáp treo trẻ em', qtyLabel: '1 vé', amount: 526000 }
          ],
          createdAt: '2026-12-25T09:00:00Z'
        },
        {
          // Real bug case: "Góp ý để web tiện hơn" 23/12 with legacy TT-07B387, NO shortCode, subtitle repeating title!
          id: 'TT-07B387',
          requestId: 'TT-07B387',
          requestCode: 'TT-07B387',
          title: 'Góp ý để web tiện hơn',
          typeLabel: 'Góp ý để web tiện hơn',
          subtitle: 'Góp ý để web tiện hơn',
          rooms: 1,
          status: 'NEW',
          ctvUid: 'ctv-linh',
          ctvEmail: 'linh@ctv.vn',
          createdAt: '2026-12-23T08:00:00Z'
        }
      ]
    });

    const rows = [...host.querySelectorAll('[data-ctv-order-row="1"]')];
    assert.equal(rows.length, 2);

    // 1. Vé Cáp Treo Sapa: MUST show "2 vé" + GIA code, NEVER "1 phòng"!
    const sapaRow = rows.find((r) => r.textContent.includes('Fansipan Legend'));
    assert.ok(sapaRow);
    const sapaSub = sapaRow.querySelector('.tt-ctv-ord-sub')?.textContent || '';
    assert.match(sapaSub, /25\/12\/2026/);
    assert.match(sapaSub, /2 vé/);
    assert.doesNotMatch(sapaRow.textContent, /\b1 phòng\b/, 'Ticket request MUST NEVER fallback to "1 phòng"');
    const sapaCode = sapaRow.querySelector('[data-ctv-primary-code]')?.textContent.trim() || '';
    assert.match(sapaCode, /^GIA/, 'Unbackfilled ticket request must infer stable GIA code');

    // 2. Góp ý để web tiện hơn 23/12: MUST show HT code, 0 duplicate title, 0 loose "Yêu cầu", 0 "1 phòng"!
    const gopYRow = rows.find((r) => r.textContent.includes('Góp ý để web tiện hơn'));
    assert.ok(gopYRow);
    const gopYCode = gopYRow.querySelector('[data-ctv-primary-code]')?.textContent.trim() || '';
    assert.equal(gopYCode, 'HT-07B387', 'Unbackfilled feedback ticket TT-07B387 must render HT-07B387');
    assert.equal(gopYRow.querySelector('.tt-ctv-ord-sub'), null, 'Duplicate subtitle matching title MUST NOT render');
    const titleMatches = gopYRow.textContent.match(/Góp ý để web tiện hơn/g) || [];
    assert.equal(titleMatches.length, 1, '"Góp ý để web tiện hơn" must appear ONCE, not repeated on 2 consecutive lines');
    assert.doesNotMatch(gopYRow.textContent, /\b1 phòng\b/, 'Feedback request must not show 1 phòng');
    assert.notEqual(gopYCode, 'Yêu cầu', 'Must never show loose "Yêu cầu" text as code');
  });
});

test('v6.11.41 [TC04] CtvHub M05 Mobile: 2 blocks preserved (Hero #FFF contrast + Đặc quyền 2027) & 2 blocks fixed (4 stats 2x2 + Kho ưu đãi single-row ? + Chi tiết)', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const css = readSrc('assets', 'prompt4.css');

  // CSS guards: Hero title white specificity, 2x2 stats grid, single-row Kho ưu đãi nowrap
  assert.match(css, /\.p4block\s+\.tt-loy-hero-card\s+\.tt-loy-hero-title[\s\S]*?color:#FFFFFF;/);
  assert.match(css, /\.tt-loy-stats-grid-2x2\{[\s\S]*?grid-template-columns:repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
  assert.match(css, /\.tt-vault-head-row\{[\s\S]*?flex-wrap:nowrap;/);

  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: Date.parse('2026-12-28T06:00:00Z'),
      loyaltyDetail: {
        summary: { tierKey: 'SILVER', tierLabel: 'Hạng Bạc', tierPoints: 0, usablePoints: 0, pendingPoints: 0, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });

    // Preserved blocks: Hero card & 2027 Đặc quyền thành viên table
    assert.ok(host.querySelector('.tt-loy-hero-card .tt-loy-hero-title'));
    assert.equal(host.querySelector('.tt-loy-hero-card .tt-loy-hero-title').textContent.trim(), 'Hạng Bạc');
    const privTable = host.querySelector('[data-ctv-privileges-2027="1"]');
    assert.ok(privTable);
    assert.match(privTable.textContent, /Bạc[\s\S]*0 điểm[\s\S]*5 điểm\/đêm[\s\S]*50\.000đ/);
    assert.match(privTable.textContent, /Vàng[\s\S]*200 điểm[\s\S]*6 điểm\/đêm[\s\S]*100\.000đ/);
    assert.match(privTable.textContent, /Kim cương[\s\S]*1\.000 điểm[\s\S]*7 điểm\/đêm[\s\S]*200\.000đ/);

    // Fixed Block 1: 4 stat tiles in 2x2 grid with ONLY Label + Value (0 long explanation inside tiles!)
    const statsGrid = host.querySelector('[data-ctv-stats-grid-2x2="1"]');
    assert.ok(statsGrid, 'Must render 2x2 stats grid');
    const tiles = [...statsGrid.querySelectorAll('[data-ctv-loyalty-stat]')];
    assert.equal(tiles.length, 4);
    assert.deepEqual(
      tiles.map((t) => [
        t.querySelector('.tt-loy-stat-lbl').textContent.trim(),
        t.querySelector('.tt-loy-stat-val').textContent.trim()
      ]),
      [
        ['Điểm khả dụng', '0'],
        ['Điểm chờ', '0'],
        ['Điểm xếp hạng', '0'],
        ['Hạng hiện tại', 'Hạng Bạc']
      ]
    );
    for (const t of tiles) {
      assert.equal(t.querySelector('small'), null, '4 stat tiles MUST NOT contain long <small> explanations');
      assert.doesNotMatch(t.textContent, /Cộng sau check-out|Không giảm khi đổi điểm|Sắp ra mắt|Đổi voucher/);
    }

    // Clicking stats `?` button opens popover containing all 4 explanations
    const statsHelpBtn = host.querySelector('[data-ctv-stats-help-btn="1"]');
    const statsHelpPop = host.querySelector('[data-ctv-stats-help-popover="1"]');
    assert.ok(statsHelpBtn && statsHelpPop);
    assert.equal(statsHelpPop.hidden, true);
    statsHelpBtn.click();
    assert.equal(statsHelpPop.hidden, false);
    assert.match(statsHelpPop.textContent, /50\.000\/100\.000\/150\.000\/200\.000đ/);
    assert.match(statsHelpPop.textContent, /Cộng sau check-out/);
    assert.match(statsHelpPop.textContent, /Không giảm khi đổi điểm/);
    assert.match(statsHelpPop.textContent, /Platinum: Sắp ra mắt/);

    // Fixed Block 2: Kho ưu đãi CTV header single-row nowrap + 0 repetitive paragraphs outside `?`
    const vault = host.querySelector('[data-ctv-voucher-vault="1"]');
    assert.ok(vault);
    const headRow = vault.querySelector('.tt-vault-head-row');
    assert.equal(headRow.style.flexWrap, 'nowrap');
    assert.equal(headRow.querySelector('h3').textContent.trim(), 'Kho ưu đãi CTV');
    assert.ok(headRow.querySelector('[data-ctv-vault-help-btn="1"]'));

    const vaultPop = vault.querySelector('[data-ctv-vault-help-popover="1"]');
    assert.equal(vaultPop.hidden, true);
    // The Web-only rules paragraph lives INSIDE the hidden `?` popover, NOT above the cards!
    const rulesInPop = vaultPop.querySelector('[data-ctv-voucher-rules="1"]');
    assert.ok(rulesInPop, 'Web-only rules paragraph must be moved inside `?` popover');
    assert.equal(vault.querySelector('.tt-vault-head > p'), null, 'No long summary paragraph directly under vault head');

    // Each of the 3 voucher program cards starts collapsed with Chi tiết toggle; clicking Chi tiết expands full conditions
    for (const srcKey of ['BIRTHDAY', 'WELCOME', 'POINT_REDEEM']) {
      const card = vault.querySelector(`[data-voucher-source="${srcKey}"]`);
      assert.ok(card, `Card ${srcKey} must exist`);
      const toggle = card.querySelector(`[data-voucher-detail-toggle="${srcKey}"]`);
      const body = card.querySelector(`[data-voucher-detail-body="${srcKey}"]`);
      assert.ok(toggle && body, `Card ${srcKey} must have Chi tiết toggle and collapsible detail body`);
      assert.equal(toggle.textContent.trim(), 'Chi tiết');
      assert.equal(body.hidden, true, `Card ${srcKey} full conditions must be collapsed by default`);
      toggle.click();
      assert.equal(body.hidden, false, `Clicking Chi tiết on ${srcKey} must expand full conditions`);
      assert.equal(toggle.textContent.trim(), 'Thu gọn');
    }
  });
});

test('v6.11.41 [TC05] Hygiene across all 5 owned files: 0 Unicode Emoji, 0 External CDN, 0 static ops import in CtvHub.js', () => {
  const owned = [
    ['functions', 'api', 'ops-orders.js'],
    ['src', 'views', 'ops', 'OpsCtvRequestsView.js'],
    ['src', 'views', 'CtvHub.js'],
    ['assets', 'prompt4.css'],
    ['tests', 'v61141_t31_m04_m05_ctv_ui.test.cjs']
  ];
  for (const parts of owned) {
    const rel = parts.join('/');
    const src = readSrc(...parts);
    const em = src.match(STRICT_EMOJI_RE);
    assert.equal(em, null, `Unicode Emoji "${em?.[0]}" forbidden in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN forbidden in ${rel}`);
  }
  const hubSrc = readSrc('src', 'views', 'CtvHub.js');
  assert.equal(/^\s*import\s+[^;]*from\s+['"][^'"]*\/ops\//m.test(hubSrc), false, 'CtvHub.js must have 0 static ops imports');
});
