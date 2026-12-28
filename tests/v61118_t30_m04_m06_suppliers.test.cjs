'use strict';

/**
 * v6.11.18 (Thẻ 30 Phần 1 — T30-M04 & T30-M06)
 * Comprehensive verification suite for:
 *  1. 3 boundary date cases (31/01 vs 01/02, Early Bird 14 days 23/01 vs 24/01, multi-program & confirmed booking lock)
 *  2. Pilot exclusion (340 -> 335 real NCC), 3 mutually exclusive Email groups (152 + 173 + 10 = 335, never Col J), handleList <= 12 subrequests
 *  3. 2-tier price engine + chunked refresh_supplier_price_audit (<= 24 subrequests, productJson decoding for Indochine/Iconique/BLISS vs 4 expired cases, Zero-Wipe on 5xx, < 780 KB hard guard, multi-key lookup & Fail-Closed PRICE_SOURCE_UNKNOWN)
 *  4. 11-block map (IMG_16), 4-tab Dry-run headerRow 3/4/5 fix (no more Khớp 0), Founder 403 Live gates (LIVE_SHEET_WRITE_LOCKED & MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL)
 *  5. Atomic T30 supplier creation (global_t30_<PREFIX>, KS0008 after KS0007 skipping Pilot KS9001..KS9005, 8 prefixes, idempotencyKey, immutable facilityId, manual code rejected)
 *  6. OpsSupplierPicker clean switch + '; ' CC + OpsSuppliersView UI (no 200-row slice + 100% CSV export, 2 email subgroups, Technical Price Queue, Mobile 390px no badge clipping, Zero-Emoji & Zero-CDN)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
const LIVE_SUPPLIER_MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';

function makeRsa(kid = 'kid-v61118-t30') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'super_admin', isSuperAdmin = false }) {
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

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    CTV_VAULT_KEY: 'vault_t30_test',
    SUPPLIER_MASTER_SHEET_ID: LIVE_SUPPLIER_MASTER_SHEET_ID,
    ...extra
  };
}

function makeReq(jwt, body, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk, hooks = {}) {
  const docs = new Map();
  const sheetUpdates = [];
  let txSeq = 1;
  let fetchCount = 0;

  const setDoc = (p, data) => docs.set(p, structuredClone(data));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);
  const resetFetchCount = () => { fetchCount = 0; };
  const getFetchCount = () => fetchCount;

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-28T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    fetchCount += 1;
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (typeof hooks.beforeFetch === 'function') {
      const override = await hooks.beforeFetch({ url, method, init });
      if (override) return override;
    }

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-t30-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchUpdate')) {
      const payload = JSON.parse(init.body || '{}');
      sheetUpdates.push(payload);
      return new Response(JSON.stringify({ spreadsheetId: LIVE_SUPPLIER_MASTER_SHEET_ID, totalUpdatedCells: 10 }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('fields=sheets.properties')) {
      if (hooks.sheetsMetadata) {
        return new Response(JSON.stringify(hooks.sheetsMetadata), { status: 200 });
      }
      return new Response(JSON.stringify({ sheets: [] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchGet')) {
      if (hooks.sheetsBatchGet) {
        return new Response(JSON.stringify({ valueRanges: hooks.sheetsBatchGet }), { status: 200 });
      }
      return new Response(JSON.stringify({ valueRanges: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }

    const prefix = 'projects/timestravelctv/databases/(default)/documents/';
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
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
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
      const [rawRel] = url.slice(idx + marker.length).split('?');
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

  return { docs, sheetUpdates, setDoc, getDoc, resetFetchCount, getFetchCount, fetcher };
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

/* ==================== TEST 1: 3 Ca biên ngày T30-M06 ==================== */

test('v6.11.18 [1/7] T30-M06 3 boundary date cases: 31/01 vs 01/02, Early Bird 14d (23/01 vs 24/01), multi-program & confirmed booking lock', async () => {
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const { evaluateProgramDateEligibilityT30, evaluateSupplierPriceSheetStatus } = opsSchema;

  // Case 1: Booking window boundary 2027-01-31 (eligible) vs 2027-02-01 (expired)
  const prog1 = { bookFrom: '2026-12-01', bookTo: '2027-01-31', stayFrom: '2027-01-01', stayTo: '2027-06-30' };
  assert.equal(evaluateProgramDateEligibilityT30(prog1, { bookingDateIso: '2027-01-31', stayFromIso: '2027-03-10' }).eligible, true);
  const exp1 = evaluateProgramDateEligibilityT30(prog1, { bookingDateIso: '2027-02-01', stayFromIso: '2027-03-10' });
  assert.equal(exp1.eligible, false);
  assert.equal(exp1.reason, 'BOOKING_WINDOW_EXPIRED');

  // Case 2: Early Bird 14 days (stay 2027-02-06): booking 2027-01-23 (14d) OK vs 2027-01-24 (13d) NOT MET
  const ebProg = { stayFrom: '2027-02-01', stayTo: '2027-02-06', earlyBirdMinDays: 14 };
  assert.equal(evaluateProgramDateEligibilityT30(ebProg, { bookingDateIso: '2027-01-23', stayFromIso: '2027-02-06' }).eligible, true);
  const ebFail = evaluateProgramDateEligibilityT30(ebProg, { bookingDateIso: '2027-01-24', stayFromIso: '2027-02-06' });
  assert.equal(ebFail.eligible, false);
  assert.equal(ebFail.reason, 'EARLY_BIRD_MIN_DAYS_NOT_MET');
  // Catalog-level general sellability on 2027-01-23 (max lead = 14) vs 2027-01-24 (max lead = 13 -> expired!)
  assert.equal(evaluateProgramDateEligibilityT30(ebProg, { bookingDateIso: '2027-01-23' }).eligible, true);
  assert.equal(evaluateProgramDateEligibilityT30(ebProg, { bookingDateIso: '2027-01-24' }).eligible, false);

  // Case 3: Multi-program (1 expired + 1 active -> HAS_PRICE_SHEET) AND confirmed booking never invalidated
  const sup = { supplierCode: 'KS0001', facilityId: 'fac-multi' };
  const multiEv = evaluateSupplierPriceSheetStatus(
    sup,
    {
      periods: [
        { bookTo: '2026-12-31', stayTo: '2026-12-31' },
        { bookTo: '2027-06-30', stayFrom: '2027-01-01', stayTo: '2027-12-31' }
      ],
      sheetUrl: 'https://docs.google.com/spreadsheets/d/abc#gid=111'
    },
    '2027-02-01'
  );
  assert.equal(multiEv.status, 'HAS_PRICE_SHEET');

  const confirmedLock = evaluateProgramDateEligibilityT30(
    { bookTo: '2026-01-01', stayTo: '2026-01-01' },
    { bookingDateIso: '2027-05-01', stayFromIso: '2027-05-10', isConfirmedBooking: true }
  );
  assert.equal(confirmedLock.eligible, true);
  assert.equal(confirmedLock.lockedConfirmedBooking, true);
  assert.equal(confirmedLock.reason, 'CONFIRMED_BOOKING_PRICE_LOCKED');
});

/* ==================== TEST 2: Pilot Exclusion (340->335), 3 Email Groups (152+173+10=335), <=12 Subrequests ==================== */

test('v6.11.18 [2/7] T30-M06 handleList excludes 5 Pilot (340->335), exact 3 Email groups (152+173+10=335, never Col J), multi-key lookup & <=12 subrequests', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });

  // Seed 335 real NCC (328 NCC-000xxx + 7 KS0001..KS0007) with exact 152 verified + 173 needs_review + 10 missing_to (with Col J referenceEmail)
  for (let i = 1; i <= 335; i += 1) {
    const code = i <= 7 ? `KS${String(i).padStart(4, '0')}` : `NCC-${String(i).padStart(6, '0')}`;
    let emailFields;
    if (i <= 152) {
      emailFields = { bookingEmail: `rsvn${i}@hotel.vn`, emailVerified: true, emailVerifiedStatus: 'Đã xác minh' };
    } else if (i <= 325) {
      emailFields = { bookingEmail: `book${i}@hotel.vn`, emailVerified: false, emailVerifiedStatus: 'Chờ xác minh' };
    } else {
      // 10 missing_to records that DO have a Col J reference/quote email (MUST NOT count as booking To!)
      emailFields = { bookingEmail: '', referenceEmail: `quote_col_j_${i}@hotel.vn`, emailVerified: false, emailVerifiedStatus: 'Chưa có email' };
    }
    plat.setDoc(`ops_suppliers/${code}`, {
      supplierCode: code,
      facilityId: i === 1 ? 'fac-ks1' : (i === 2 ? '' : `fac-${i}`),
      priceSheetUrl: i === 2 ? 'https://docs.google.com/spreadsheets/d/xyz#gid=888777' : '',
      name: `Cơ sở Thật ${i}`,
      serviceType: i === 3 ? 'ticket' : (i === 4 ? 'landtour' : 'hotel'),
      region: 'Đà Nẵng',
      active: true,
      ...emailFields
    });
  }
  // Seed 5 Pilot records KS9001..KS9005 (total in Firestore = 340, real Live = 335)
  for (let p = 1; p <= 5; p += 1) {
    const pCode = `KS900${p}`;
    plat.setDoc(`ops_suppliers/${pCode}`, {
      supplierCode: pCode,
      facilityId: `fac-pilot-${p}`,
      name: `Pilot Hotel ${p}`,
      serviceType: 'hotel',
      bookingEmail: '',
      active: true
    });
  }

  // Seed Tier-1 catalog sources: meta/index (matched by facilityId & gid=888777), tickets_index (by code KS0003), landtours_index (by facilityId fac-4)
  plat.setDoc('portal_vault/vault_t30_test/meta/index', {
    itemsJson: JSON.stringify([
      { id: 'fac-ks1', gid: '111222', hotelName: 'Cơ sở Thật 1', effectiveRateWindows: [{ f: '2026-01-01', t: '2027-12-31', p: 2500000 }] },
      { id: 'hotel-by-gid', gid: '888777', hotelName: 'Cơ sở Thật 2', effectiveRateWindows: [{ f: '2026-01-01', t: '2027-12-31', p: 1800000 }] }
    ])
  });
  plat.setDoc('portal_public/tickets_index', {
    itemsJson: JSON.stringify([
      { id: 'tk-1', supplierCode: 'KS0003', title: 'Vé Bà Nà', minPrice: 900000, validTo: '2027-12-31' }
    ])
  });
  plat.setDoc('portal_public/landtours_index', {
    itemsJson: JSON.stringify([
      { id: 'fac-4', title: 'Tour Cù Lao Chàm', minPrice: 650000, validTo: '2027-12-31' }
    ])
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });
  plat.resetFetchCount();
  const res = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'list', nowIso: '2026-12-28' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.equal(body.totalFacilities, 335, 'Must exclude 5 Pilot KS9001..KS9005 from 340 -> 335');
  assert.equal(body.pilotExcludedCount, 5);
  assert.equal(body.suppliers.length, 335);
  assert.equal(body.suppliers.some((s) => /^KS9\d{3}$/.test(s.supplierCode)), false, 'No Pilot record in default Live list');

  // Exact 3 mutually exclusive Email groups: 152 + 173 + 10 = 335
  assert.equal(body.verifiedEmailCount, 152);
  assert.equal(body.needsReviewEmailCount, 173);
  assert.equal(body.missingBookingEmailCount, 10);
  assert.equal(
    body.emailGroupCounts.verified + body.emailGroupCounts.needs_review + body.emailGroupCounts.missing_to,
    335
  );

  // Multi-key lookup verification:
  // KS0001 matched by facilityId -> HAS_PRICE_SHEET
  // KS0002 has empty facilityId but matched by sheetGid=888777 -> PRICED_UNLINKED (has catalog price but unlinked facilityId!)
  // KS0003 matched by supplierCode in tickets_index -> HAS_PRICE_SHEET
  // KS0004 matched by facilityId in landtours_index -> HAS_PRICE_SHEET
  // KS0005 unmatched in catalog -> Fail-Closed PRICE_SOURCE_UNKNOWN (NEVER default NOT_PRICED_YET!)
  const byCode = new Map(body.suppliers.map((s) => [s.supplierCode, s]));
  assert.equal(byCode.get('KS0001').priceSheetStatus, 'HAS_PRICE_SHEET');
  assert.equal(byCode.get('KS0002').priceSheetStatus, 'PRICED_UNLINKED');
  assert.equal(byCode.get('KS0003').priceSheetStatus, 'HAS_PRICE_SHEET');
  assert.equal(byCode.get('KS0004').priceSheetStatus, 'HAS_PRICE_SHEET');
  assert.equal(byCode.get('KS0005').priceSheetStatus, 'PRICE_SOURCE_UNKNOWN');
  assert.equal(body.priceSheetStatusCounts.NOT_PRICED_YET, 0, 'Unmatched suppliers in Live auto-catalog must NEVER default to NOT_PRICED_YET');

  // Subrequest budget <= 12
  assert.ok(body.catalogSourcesMeta.subrequestCount <= 12, `handleList subrequests (${body.catalogSourcesMeta.subrequestCount}) must be <= 12`);
  assert.ok(plat.getFetchCount() <= 12, `Total fetch calls (${plat.getFetchCount()}) must be <= 12`);
});

/* ==================== TEST 3: Tier-2 refresh_supplier_price_audit (productJson, Zero-Wipe, <780KB) ==================== */

test('v6.11.18 [3/7] T30-M06 refresh_supplier_price_audit decodes productJson (Indochine/Iconique/BLISS active vs 4 expired), <=24 subrequests, Zero-Wipe on 5xx & <780KB guard', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  let forceUpstream500 = false;
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    beforeFetch: ({ url }) => {
      if (forceUpstream500 && url.includes('portal_vault/vault_t30_test/meta/index')) {
        return new Response('Upstream Error', { status: 500 });
      }
      return null;
    }
  });
  const env = makeEnv();
  plat.setDoc('portal_admins/prod@timestravel.vn', {
    email: 'prod@timestravel.vn',
    name: 'Product',
    staffRole: 'product',
    active: true
  });

  // Seed 7 real-world representative hotels in portal_vault/{vaultKey}/hotels/{id} with productJson
  const hotelFixtures = [
    // 3 ACTIVE hotels (programs beyond B6/B7 prelude!)
    {
      id: 'indochine-palace',
      gid: '100101',
      product: {
        id: 'indochine-palace',
        gid: '100101',
        hotelName: 'Indochine Palace',
        prelude: [{ row: 6, items: [{ text: 'Hiệu lực cũ 01/01/2025 - 31/12/2025' }] }],
        programs: [
          {
            id: 'p1',
            label: 'KHUYẾN MÃI HÈ 2027',
            prices: [{
              columns: [{ column: 'B', labels: ['01/01/2027 - 31/10/2027'] }],
              rows: [{ room: 'Palace Deluxe', cells: [{ column: 'B', amount: 2200000 }] }]
            }]
          }
        ]
      }
    },
    {
      id: 'iconique-hotel',
      gid: '100102',
      product: {
        id: 'iconique-hotel',
        gid: '100102',
        hotelName: 'Iconique',
        programs: [
          {
            id: 'p1',
            label: 'EARLY BIRD 14 NGÀY (đặt trước ít nhất 14 ngày)',
            stayPeriod: '01/01/2027 - 30/06/2027',
            prices: [{ columns: [], rows: [{ room: 'Deluxe', cells: [{ column: 'B', amount: 1800000 }] }] }]
          }
        ]
      }
    },
    {
      id: 'bliss-hoian',
      gid: '100103',
      product: {
        id: 'bliss-hoian',
        gid: '100103',
        hotelName: 'BLISS Hội An',
        programs: [
          { id: 'old', label: 'Hợp đồng 2025', stayFrom: '2025-01-01', stayTo: '2025-12-31' },
          { id: 'cur', label: 'Promo 2027', bookFrom: '2026-11-01', bookTo: '2027-06-30', stayFrom: '2027-01-01', stayTo: '2027-12-31' }
        ]
      }
    },
    // 4 EXPIRED hotels
    {
      id: 'paradise-delight',
      gid: '100201',
      product: {
        id: 'paradise-delight',
        gid: '100201',
        hotelName: 'Paradise Delight',
        programs: [{ id: 'p1', label: 'Hợp đồng 2026', stayFrom: '2026-01-01', stayTo: '2026-11-30' }]
      }
    },
    {
      id: 'wyndham-soleil',
      gid: '100202',
      product: {
        id: 'wyndham-soleil',
        gid: '100202',
        hotelName: 'Wyndham Soleil',
        programs: [{ id: 'p1', label: 'Flash Sale', bookTo: '2026-12-01', stayTo: '2027-03-31' }]
      }
    },
    {
      id: 'anio-boutique',
      gid: '100203',
      product: {
        id: 'anio-boutique',
        gid: '100203',
        hotelName: 'Anio Boutique',
        programs: [{ id: 'p1', label: 'EB 30 ngày', stayTo: '2027-01-10', earlyBirdMinDays: 30 }]
      }
    },
    {
      id: 'lazure-phuquoc',
      gid: '100204',
      product: {
        id: 'lazure-phuquoc',
        gid: '100204',
        hotelName: "L'Azure",
        programs: [{ id: 'p1', label: 'Mùa đông 2026', stayTo: '2026-12-20' }]
      }
    }
  ];

  plat.setDoc('portal_vault/vault_t30_test/meta/index', {
    itemsJson: JSON.stringify(hotelFixtures.map((h) => ({ id: h.id, gid: h.gid, hotelName: h.product.hotelName })))
  });
  for (const h of hotelFixtures) {
    plat.setDoc(`portal_vault/vault_t30_test/hotels/${h.id}`, {
      productJson: JSON.stringify(h.product)
    });
    plat.setDoc(`ops_suppliers/KS_${h.gid}`, {
      supplierCode: `KS_${h.gid}`,
      facilityId: h.id,
      name: h.product.hotelName,
      serviceType: 'hotel',
      active: true
    });
  }

  const jwt = await mintJwt(edgeAuth, { uid: 'u-prod', email: 'prod@timestravel.vn', role: 'product' });
  const auditRes = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'refresh_supplier_price_audit', offset: 0, chunkSize: 20, nowIso: '2026-12-28' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(auditRes.status, 200);
  const auditBody = await auditRes.json();

  assert.equal(auditBody.ok, true);
  assert.equal(auditBody.processedCount, 7);
  assert.equal(auditBody.zeroWipeProtected, true);
  assert.ok(auditBody.subrequestCount <= 24, `Chunk audit subrequests (${auditBody.subrequestCount}) must be <= 24`);
  assert.ok(auditBody.byteSize < 780 * 1024, 'Audit snapshot must stay strictly below 780 KB');

  const statusByHotel = Object.fromEntries(auditBody.auditedHotels.map((h) => [h.hotelId, h.evaluatedStatus]));
  assert.equal(statusByHotel['indochine-palace'], 'HAS_PRICE_SHEET');
  assert.equal(statusByHotel['iconique-hotel'], 'HAS_PRICE_SHEET');
  assert.equal(statusByHotel['bliss-hoian'], 'HAS_PRICE_SHEET');
  assert.equal(statusByHotel['paradise-delight'], 'PRICE_EXPIRED');
  assert.equal(statusByHotel['wyndham-soleil'], 'PRICE_EXPIRED');
  assert.equal(statusByHotel['anio-boutique'], 'PRICE_EXPIRED');
  assert.equal(statusByHotel['lazure-phuquoc'], 'PRICE_EXPIRED');

  // Verify handleList reads the persisted Tier-2 audit snapshot accurately!
  const listRes = await (await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'list', nowIso: '2026-12-28' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(listRes.priceSheetStatusCounts.HAS_PRICE_SHEET, 3);
  assert.equal(listRes.priceSheetStatusCounts.PRICE_EXPIRED, 4);

  // Zero-Wipe proof: simulate 500 error on meta/index -> MUST return 502 and preserve all 7 audited hotels untouched!
  forceUpstream500 = true;
  const failRes = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'refresh_supplier_price_audit', offset: 0, chunkSize: 20 }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(failRes.status, 502);
  const failBody = await failRes.json();
  assert.equal(failBody.zeroWipePreserved, true);
  const preservedDoc = plat.getDoc('ops_system_config/supplier_price_audit_v1');
  assert.equal(preservedDoc.hotelCount, 7, 'Existing supplier_price_audit_v1 MUST NOT be wiped on upstream 500');
  forceUpstream500 = false;

  // Hard guard < 780 KB proof: seed oversized existing snapshot -> must abort 413 without wiping!
  const bigMap = {};
  for (let i = 0; i < 4500; i += 1) {
    bigMap[`hotel_huge_${i}_${'x'.repeat(30)}`] = {
      g: String(100000 + i),
      pr: [
        { bf: '2026-01-01', bt: '2027-01-31', sf: '2026-01-01', st: '2027-12-31', eb: 14 },
        { bf: '2026-02-01', bt: '2027-02-28', sf: '2026-02-01', st: '2027-12-31', eb: 21 }
      ]
    };
  }
  plat.setDoc('ops_system_config/supplier_price_audit_v1', {
    version: 1,
    hotelCount: 4500,
    entriesJson: JSON.stringify(bigMap)
  });
  const bigRes = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'refresh_supplier_price_audit', hotelIds: ['indochine-palace'] }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(bigRes.status, 413);
  const bigBody = await bigRes.json();
  assert.equal(bigBody.error, 'AUDIT_SNAPSHOT_SIZE_LIMIT_EXCEEDED');
  assert.equal(bigBody.zeroWipePreserved, true);
});

/* ==================== TEST 4: 11-Block Map (IMG_16), 4-Tab headerRow 3/4/5 Fix & 403 Live Gates ==================== */

test('v6.11.18 [4/7] T30-M04 4-tab Dry-run headerRow 3/4/5 fixes Khớp 0, 11-block preview & 403 Live Founder approval gates', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', liveAccountingStartDate: '2027-01-01' });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });
  plat.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    facilityId: 'fac-four-points',
    ttksId: 'TTKS001',
    priceSheetUrl: 'https://docs.google.com/spreadsheets/d/abc#gid=555001',
    name: 'Four Points Đà Nẵng',
    serviceType: 'hotel',
    active: true
  });
  plat.setDoc('ops_suppliers/VE001', {
    supplierCode: 'VE001',
    facilityId: 'fac-sunworld',
    name: 'SunWorld Bà Nà',
    serviceType: 'ticket',
    active: true
  });
  plat.setDoc('ops_suppliers/KS9001', {
    supplierCode: 'KS9001',
    facilityId: 'fac-pilot-1',
    name: 'Pilot Hotel',
    serviceType: 'hotel',
    active: true
  });

  // Realistic Google Sheets 2D arrays where row 1-2/4 are banners and real headers sit on row 3 / 4 / 5!
  const emailNccValues = [
    ['DANH SÁCH EMAIL NHÀ CUNG CẤP'],
    ['Cập nhật mới nhất'],
    ['Mã NCC', 'Tên', 'KV', 'Loại', 'To', 'CC', 'Status', 'TTKS', 'ID cơ sở', 'Email xin giá'],
    ['KS0001', 'Four Points', 'ĐN', 'KS', 'rsvn@fp.vn', 'cc@fp.vn', 'Đã xác minh', 'TTKS001', 'fac-four-points', 'quote@fp.vn']
  ];
  const makeRow = (len, entries) => {
    const arr = Array(len).fill('');
    for (const [idx, val] of Object.entries(entries)) arr[Number(idx)] = val;
    return arr;
  };
  const ksToanQuocValues = [
    ['BẢNG NGUỒN HÀNG KHÁCH SẠN TOÀN QUỐC'],
    [], [], [],
    makeRow(20, { 0: 'STT', 12: 'Mã Tourkit cũ', 15: 'Link sản phẩm', 17: 'TTKS', 18: 'Mã NCC Web' }),
    makeRow(20, { 0: '1', 12: 'TK_OLD', 15: 'https://docs.google.com/spreadsheets/d/abc#gid=555001', 17: 'TTKS001', 18: '' })
  ];
  const commitTabValues = [
    ['COMMIT - VOUCHER - TOP ACCOUNT'],
    [], [], [],
    makeRow(23, { 6: 'Link Product', 9: 'Tourkit cũ', 20: 'Mã nội bộ', 21: 'Mã NCC Web' }),
    makeRow(23, { 6: 'https://docs.google.com/spreadsheets/d/abc#gid=555001', 9: 'TK_OLD', 20: 'KS0001', 21: '' })
  ];
  const nccChuaGiaValues = [
    ['NCC CHƯA CÓ GIÁ'],
    [], [],
    makeRow(12, { 0: 'Mã NCC', 6: 'Phụ trách (G)', 9: 'Ghi chú (J)', 10: 'ID cơ sở (K)' }),
    makeRow(12, { 0: 'VE001', 6: 'Chị Linh', 9: 'Đang chờ HĐ', 10: 'fac-sunworld' })
  ];

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });

  // 1) 4-Tab Dry-run with real headerRow 3/4/5 arrays -> MUST match > 0 on ALL 4 tabs (fixes Khớp 0!)
  const prev4Res = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'preview_4tab_sheet_sync',
      sheetRowsByTab: {
        email_ncc: { values: emailNccValues },
        ks_toan_quoc: { values: ksToanQuocValues },
        commit_voucher_top_account: { values: commitTabValues },
        ncc_chua_co_gia: { values: nccChuaGiaValues }
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(prev4Res.status, 200);
  const prev4 = await prev4Res.json();
  assert.equal(prev4.dryRun, true);
  assert.equal(prev4.pushed, false);
  for (const tab of prev4.tabs) {
    assert.equal(tab.matchedCount, 1, `Tab ${tab.key} (headerRow ${tab.headerRow}) must match 1 instead of Khớp 0`);
  }

  // 2) 11-Block Preview (IMG_16): verifies all 11 blocks, exact target columns, 0 protected col writes, 0 read-only writes
  const prev11Res = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'preview_11blocks_sheet_sync',
      sheetRowsByBlock: {
        email_ncc: { values: emailNccValues },
        ks_toan_quoc: { values: ksToanQuocValues },
        commit_voucher_top_account: { values: commitTabValues },
        ncc_chua_co_gia: { values: nccChuaGiaValues },
        commit_2027_tong_hop: {
          values: [
            ['COMMIT 2027'], [], [],
            ['A', 'B', 'Mã NCC'],
            ['1', 'Four Points', 'KS0001']
          ]
        }
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(prev11Res.status, 200);
  const prev11 = await prev11Res.json();
  assert.equal(prev11.dryRun, true);
  assert.equal(prev11.pushed, false);
  assert.equal(prev11.totalBlocks, 11);
  const blkByKey = Object.fromEntries(prev11.blocks.map((b) => [b.key, b]));
  assert.equal(blkByKey.ks_toan_quoc.matchedCount, 1);
  assert.deepEqual(blkByKey.ks_toan_quoc.batchUpdates.map((u) => u.column), ['S']);
  assert.equal(blkByKey.commit_voucher_top_account.matchedCount, 1);
  assert.deepEqual(blkByKey.commit_voucher_top_account.batchUpdates.map((u) => u.column), ['V']);
  assert.equal(blkByKey.ncc_chua_co_gia.matchedCount, 1);
  assert.deepEqual(blkByKey.ncc_chua_co_gia.batchUpdates.map((u) => u.column), ['A', 'K']);
  assert.equal(blkByKey.ncc_chua_co_gia.batchUpdates.some((u) => u.column === 'G' || u.column === 'J'), false, 'Protected cols G/J MUST NOT be touched');
  assert.equal(blkByKey.commit_2027_tong_hop.matchedCount, 1);
  assert.equal(blkByKey.commit_2027_tong_hop.updateCount, 0, 'Read-only Commit 2027 block must plan 0 writes');

  // 3) Hard 403 Gate on Live Sheet Write (LIVE_SHEET_WRITE_LOCKED)
  const lockedSheetWrite = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'sync_4tab_sheet',
      dryRun: false,
      sheetRowsByTab: { email_ncc: { values: emailNccValues } }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(lockedSheetWrite.status, 403);
  assert.equal((await lockedSheetWrite.json()).error, 'LIVE_SHEET_WRITE_LOCKED');
  assert.equal(plat.sheetUpdates.length, 0);

  // Unlock via Founder approval in ops_system_config/default (NO Cloudflare env var required!)
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', founderApprovedLiveSheetWrite: true });
  const unlockedSheetWrite = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'sync_4tab_sheet',
      dryRun: false,
      sheetRowsByTab: { email_ncc: { values: emailNccValues } }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(unlockedSheetWrite.status, 200);
  assert.equal((await unlockedSheetWrite.json()).pushed, true);

  // 4) Hard 403 Gate on Live Code Migration (MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL)
  plat.setDoc('ops_suppliers/NCC-000100', { supplierCode: 'NCC-000100', name: 'Legacy Hotel', serviceType: 'hotel', active: true });
  const lockedAssign = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'assign_short_codes_v6826', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(lockedAssign.status, 403);
  assert.equal((await lockedAssign.json()).error, 'MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL');

  const lockedMigrate = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'migrate_codes_v684', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(lockedMigrate.status, 403);
  assert.equal((await lockedMigrate.json()).error, 'MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL');

  // Unlock migration via ops_system_config/default founderApprovedCodeMigration=true -> 200
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', founderApprovedCodeMigration: true });
  const unlockedAssign = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'assign_short_codes_v6826', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(unlockedAssign.status, 200);
  assert.equal((await unlockedAssign.json()).ok, true);
});

/* ==================== TEST 5: Atomic T30 Creation (KS0008 skipping Pilot, 8 Prefixes, Idempotency) ==================== */

test('v6.11.18 [5/7] T30-M04 atomic T30 supplier creation: KS0008 after KS0007 skipping Pilot KS9001..KS9005, 8 prefixes, idempotencyKey & manual code blocked', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('portal_admins/prod@timestravel.vn', {
    email: 'prod@timestravel.vn',
    name: 'Product',
    staffRole: 'product',
    active: true
  });

  // Existing KS0001..KS0007 + Pilot KS9001..KS9005 -> next T30 hotel MUST be KS0008 (NEVER KS9006!)
  for (let i = 1; i <= 7; i += 1) {
    const code = `KS${String(i).padStart(4, '0')}`;
    plat.setDoc(`ops_suppliers/${code}`, { supplierCode: code, name: `Hotel ${i}`, serviceType: 'hotel', active: true });
  }
  for (let p = 1; p <= 5; p += 1) {
    const code = `KS900${p}`;
    plat.setDoc(`ops_suppliers/${code}`, { supplierCode: code, name: `Pilot ${p}`, serviceType: 'hotel', active: true });
  }

  const jwt = await mintJwt(edgeAuth, { uid: 'u-prod', email: 'prod@timestravel.vn', role: 'product' });

  // Manual code rejected in T30 flow
  const manualRes = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create_supplier',
      codeFormat: 't30',
      supplierCode: 'KS0099',
      name: 'Manual Blocked',
      serviceType: 'hotel'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(manualRes.status, 400);
  assert.equal((await manualRes.json()).error, 'MANUAL_SUPPLIER_CODE_DISABLED_T30');

  // Create hotel with T30 atomic counter + idempotencyKey -> KS0008 + immutable facilityId
  const c1 = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create_supplier',
      codeFormat: 't30',
      idempotencyKey: 'idem_ks8_test',
      name: 'New Ocean Resort',
      serviceType: 'hotel',
      region: 'Đà Nẵng',
      bookingEmail: 'rsvn@newocean.vn',
      bookingCcEmails: 'sales@newocean.vn, dos@newocean.vn'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(c1.status, 201);
  const b1 = await c1.json();
  assert.equal(b1.supplier.supplierCode, 'KS0008', 'Next hotel after KS0007 + Pilot KS9001..KS9005 MUST be KS0008');
  assert.ok(b1.supplier.facilityId.startsWith('fac-t30-ks0008'), 'Must allocate immutable facilityId');
  assert.equal(b1.supplier.bookingCcText, 'sales@newocean.vn; dos@newocean.vn', 'CC must be normalized with semicolon-space');
  assert.equal(plat.getDoc('ops_counters/global_t30_KS').currentSeq, 8);

  // Replay with SAME idempotencyKey -> returns 200 idempotentReplay=true with exact KS0008!
  const c1Replay = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create_supplier',
      codeFormat: 't30',
      idempotencyKey: 'idem_ks8_test',
      name: 'New Ocean Resort',
      serviceType: 'hotel',
      region: 'Đà Nẵng'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(c1Replay.status, 200);
  const b1Replay = await c1Replay.json();
  assert.equal(b1Replay.idempotentReplay, true);
  assert.equal(b1Replay.supplier.supplierCode, 'KS0008');
  assert.equal(plat.getDoc('ops_counters/global_t30_KS').currentSeq, 8);

  // Verify remaining 7 T30 prefixes (VE001, VMB01, XE01, NH01, TOUR001, DT01, TT01)
  const expectedPrefixes = [
    ['ticket', 'VE001'],
    ['flight', 'VMB01'],
    ['car', 'XE01'],
    ['restaurant', 'NH01'],
    ['landtour', 'TOUR001'],
    ['cruise', 'DT01'],
    ['payment_partner', 'TT01']
  ];
  for (const [svcType, expectedCode] of expectedPrefixes) {
    const r = await supMod.onRequestPost({
      request: makeReq(jwt, {
        action: 'create_supplier',
        codeFormat: 't30',
        name: `NCC ${svcType} Test`,
        serviceType: svcType,
        region: 'Hà Nội'
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 201, `Failed creating ${svcType}`);
    const body = await r.json();
    assert.equal(body.supplier.supplierCode, expectedCode, `${svcType} must allocate ${expectedCode}`);
  }
});

/* ==================== TEST 6: OpsSupplierPicker Clean Switch & Semicolon CC ==================== */

test('v6.11.18 [6/7] OpsSupplierPicker wipes old email/CC on switch, joins CC with "; ", ignores Col J & unverified emails', withDom(1280, 860, async (win, doc) => {
  const pickerMod = await importEsm('src', 'utils', 'OpsSupplierPicker.js');
  const { extractVerifiedSupplierEmails, normalizeSupplierCcText, buildCleanSupplierSwitchPatch, mountOpsSupplierPicker } = pickerMod;

  // Normalize CC with '; '
  assert.equal(normalizeSupplierCcText('a@x.vn, b@x.vn; a@x.vn; to@x.vn; bad-email', 'to@x.vn'), 'a@x.vn; b@x.vn');

  // Col J reference email MUST NEVER be used as To
  const colJOnly = extractVerifiedSupplierEmails({
    supplierCode: 'KS0010',
    bookingEmail: '',
    referenceEmail: 'quote_col_j@hotel.vn',
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh'
  });
  assert.equal(colJOnly.verified, false);
  assert.equal(colJOnly.to, '');
  assert.equal(colJOnly.emailGroup, 'missing_to');

  // Needs-review status MUST NOT auto-fill even if emailVerified flag was stale true
  const needsRev = extractVerifiedSupplierEmails({
    supplierCode: 'KS0011',
    bookingEmail: 'rsvn@review.vn',
    emailVerified: true,
    emailVerifiedStatus: 'Cần rà lại'
  });
  assert.equal(needsRev.verified, false);
  assert.equal(needsRev.to, '');
  assert.equal(needsRev.emailGroup, 'needs_review');

  // Verified supplier returns '; ' joined ccText
  const supA = {
    supplierCode: 'KS0001',
    name: 'Alpha Resort',
    region: 'Đà Nẵng',
    bookingEmail: 'rsvn@alpha.vn',
    bookingCcEmails: ['dos@alpha.vn', 'sales@alpha.vn'],
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh'
  };
  const supB = {
    supplierCode: 'KS0002',
    name: 'Beta Hotel',
    region: 'Huế',
    bookingEmail: '',
    referenceEmail: 'quote@beta.vn',
    bookingCcEmails: ['old@beta.vn'],
    emailVerified: false,
    emailVerifiedStatus: 'Chưa có email'
  };
  const patchA = buildCleanSupplierSwitchPatch(supA);
  assert.equal(patchA.bookingEmail, 'rsvn@alpha.vn');
  assert.equal(patchA.bookingCcText, 'dos@alpha.vn; sales@alpha.vn');
  const patchB = buildCleanSupplierSwitchPatch(supB);
  assert.equal(patchB.bookingEmail, '');
  assert.equal(patchB.bookingCcText, '');
  assert.equal(patchB.clearedPreviousSupplierData, true);

  // Interactive picker switch A -> B MUST trigger onClear BEFORE onSelectSupplier
  const events = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = mountOpsSupplierPicker(host, {
    doc,
    getSuppliers: () => [supA, supB],
    initialSupplier: supA,
    onClear: () => events.push('clear'),
    onSelectSupplier: (s, info) => events.push(`select:${s.supplierCode}:${info.to}:${info.ccText}`)
  });
  handle.input.value = 'Beta';
  handle.input.dispatchEvent(new win.Event('focus', { bubbles: true }));
  const betaBtn = host.querySelector('.ops-sup-picker-item');
  assert.ok(betaBtn);
  betaBtn.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  assert.deepEqual(events, ['clear', 'select:KS0002::']);
  handle.destroy();
}));

/* ==================== TEST 7: OpsSuppliersView UI (No 200-Row Slice, 100% CSV, Email Subgroups, Tech Queue, Mobile 390px) ==================== */

test('v6.11.18 [7/7] OpsSuppliersView UI: removes 200-row cap (335 rows + CSV 100%), splits missing_email (missing_to vs needs_review), Technical Price Queue, Mobile 390px no clipping & Hygiene', withDom(390, 844, async (win, doc) => {
  const supView = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const { renderOpsSuppliersView, classifyUnpricedSupplierBuckets, buildSupplierFullDirectoryCsv } = supView;

  // Build 335 real NCC + 5 Pilot (340 total)
  const list340 = [];
  for (let i = 1; i <= 335; i += 1) {
    const code = `KS${String(i).padStart(4, '0')}`;
    list340.push({
      supplierCode: code,
      shortSupplierCode: `KS${String(i).padStart(3, '0')}`,
      facilityId: `fac-${i}`,
      name: `Khách sạn Thật ${i}`,
      serviceType: 'hotel',
      region: 'Đà Nẵng',
      bookingEmail: i <= 152 ? `v${i}@h.vn` : (i <= 325 ? `r${i}@h.vn` : ''),
      emailVerified: i <= 152,
      emailVerifiedStatus: i <= 152 ? 'Đã xác minh' : (i <= 325 ? 'Chờ xác minh' : 'Chưa có email'),
      priceSheetStatus: i === 1 ? 'PRICE_EXPIRED' : (i === 2 ? 'NOT_PRICED_YET' : (i === 3 ? 'PRICE_SOURCE_UNKNOWN' : (i === 4 ? 'NO_PRICE_NEEDED' : 'HAS_PRICE_SHEET'))),
      noPriceNeeded: i === 4,
      priceSheetUrl: i > 4 ? `https://docs.google.com/spreadsheets/d/abc#gid=${1000 + i}` : ''
    });
  }
  for (let p = 1; p <= 5; p += 1) {
    list340.push({
      supplierCode: `KS900${p}`,
      facilityId: `fac-pilot-${p}`,
      name: `Pilot ${p}`,
      serviceType: 'hotel',
      bookingEmail: '',
      priceSheetStatus: 'NOT_PRICED_YET'
    });
  }

  // Pure bucket & CSV checks
  const buckets = classifyUnpricedSupplierBuckets(list340);
  assert.equal(buckets.pilotExcludedCount, 5);
  assert.equal(buckets.verifiedEmail.length, 152);
  assert.equal(buckets.needsReviewEmail.length, 173);
  assert.equal(buckets.missingEmailTo.length, 10);
  assert.equal(buckets.verifiedEmail.length + buckets.needsReviewEmail.length + buckets.missingEmailTo.length, 335);
  assert.deepEqual(buckets.technicalReviewQueue.map((s) => s.supplierCode), ['KS0003']);

  const csvBuilt = buildSupplierFullDirectoryCsv(list340, { includePilot: false });
  assert.equal(csvBuilt.rowCount, 335);
  const csvLines = csvBuilt.csv.split('\n');
  assert.equal(csvLines.length, 336, 'Header + 335 real NCC rows (no 200-row truncation!)');
  assert.ok(csvLines[0].includes('facilityId,supplierCode,shortSupplierCode,serviceType,name,region,productLink'));

  // Mount view & test Modal (335 rows rendered without 200 slice!), missing_email 2 subgroups, Technical Price Queue & Mobile CSS
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  let auditCalled = 0;
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    client: {
      async listSuppliers() {
        return {
          ok: true,
          suppliers: list340,
          totalFacilities: 335,
          pilotExcludedCount: 5,
          codedCount: 335,
          verifiedEmailCount: 152,
          needsReviewEmailCount: 173,
          missingBookingEmailCount: 10,
          ambiguousSyncQueue: []
        };
      },
      async refreshSupplierPriceAudit() {
        auditCalled += 1;
        return { ok: true, processedCount: 20, totalHotels: 20, hasMore: false };
      }
    },
    onToast() {}
  });

  // 1) Code Mapping Preview Modal -> renders ALL 335 real rows (no .slice(0, 200)!) + Export CSV button
  host.querySelector('[data-sup-action="preview-code-mapping"]').click();
  await tick(30);
  const mappingTbl = doc.querySelector('[data-code-mapping-table="true"]');
  assert.ok(mappingTbl);
  assert.equal(mappingTbl.querySelectorAll('tbody tr').length, 335, 'Mapping modal must display ALL 335 real NCC without cutting at 200');
  const exportBtn = doc.querySelector('[data-action="export-code-mapping-csv"]');
  assert.ok(exportBtn && exportBtn.textContent.includes('335 NCC thật'));
  doc.querySelector('[data-sup-modal-close="true"]').click();

  // 2) Switch to Tab "Chưa làm giá" -> verify Technical Price Queue, Quét đối chiếu giá Catalog button, and 2 email subgroups
  host.querySelector('[data-sup-mode="unpriced"]').click();
  await tick(20);
  const auditBtn = host.querySelector('[data-sup-action="refresh-price-audit"]');
  assert.ok(auditBtn, 'Must show Quét đối chiếu giá Catalog button');
  auditBtn.click();
  await tick(40);
  assert.ok(auditCalled >= 1, 'Clicking Quét đối chiếu giá Catalog must call refreshSupplierPriceAudit');

  const techQueue = host.querySelector('[data-technical-price-queue="true"]');
  assert.ok(techQueue, 'Must render dedicated Hàng chờ đối chiếu kỹ thuật section');
  assert.equal(techQueue.querySelectorAll('[data-unpriced-row]').length, 1);
  assert.equal(techQueue.querySelector('[data-unpriced-row]').getAttribute('data-unpriced-row'), 'KS0003');

  // Click missing_email subtab -> 2 distinct subgroups: 10 missing_to + 173 needs_review (0 verified!)
  host.querySelector('[data-unpriced-group="missing_email"]').click();
  await tick(20);
  const subMissing = host.querySelector('[data-email-subgroup="missing_to"]');
  const subReview = host.querySelector('[data-email-subgroup="needs_review"]');
  assert.ok(subMissing && subReview);
  assert.equal(subMissing.querySelectorAll('tbody tr').length, 10);
  assert.equal(subReview.querySelectorAll('tbody tr').length, 173);
  assert.equal(subMissing.textContent.includes('v1@h.vn'), false, 'Verified email must NEVER appear in missing_to');
  assert.equal(subReview.textContent.includes('v1@h.vn'), false, 'Verified email must NEVER appear in needs_review');

  // 3) Mobile <=640px responsive card CSS guarantees badge text ("Không cần bảng giá" / "Chưa làm giá") never clips
  const styleEl = doc.head.querySelector('style[data-tt-ops-inline-style="ops-suppliers-6grid-v695"]');
  assert.ok(styleEl);
  assert.match(styleEl.textContent, /@media\s*\(max-width:\s*640px\)[\s\S]*\.tt-sup-unpriced-table\s+tbody\s+tr/);
  assert.match(styleEl.textContent, /\.tt-sup-unpriced-table\s+\.tt-price-badge[\s\S]*white-space:\s*normal/);
  assert.match(styleEl.textContent, /\.tt-sup-unpriced-table\s+\.tt-price-badge[\s\S]*text-overflow:\s*clip/);
  assert.ok(subMissing.querySelector('td[data-label="Bảng giá"]'), 'Each mobile cell must carry data-label for stacked card view');

  handle.destroy();

  // 4) Zero-Emoji, Zero-CDN & Zero legacy domain hygiene across all owned files
  for (const rel of [
    'functions/api/ops-suppliers.js',
    'src/views/ops/OpsSuppliersView.js',
    'src/utils/OpsSupplierPicker.js',
    'tests/v61118_t30_m04_m06_suppliers.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violated in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violated in ${rel}`);
  }
}));

test('v6.11.18 [8/8] Verifier Security Gate: body.dataEnv="pilot" CANNOT downgrade server activeDataEnv="live" and config read error Fails-Closed (503)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('ops_suppliers/NCC-000100', { supplierCode: 'NCC-000100', facilityId: 'fac_100', name: 'Legacy Hotel', serviceType: 'hotel', active: true });
  const jwt = await mintJwt(edgeAuth, { uid: 'u-f', email: 'founder@timestravel.vn', role: 'superadmin' });

  // 1) Downgrade attack: sending dataEnv:'pilot' when server activeDataEnv==='live' MUST STILL return 403!
  const resSync = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'sync_4tab_sheet',
      dryRun: false,
      dataEnv: 'pilot',
      sheetRowsByTab: { email_ncc: { values: [['', ''], ['', ''], ['Mã NCC', 'Tên cơ sở', '', '', '', '', '', '', 'ID cơ sở CTV'], ['NCC-000100', 'Legacy Hotel', '', '', '', '', '', '', 'fac_100']] } }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resSync.status, 403);
  assert.equal((await resSync.json()).error, 'LIVE_SHEET_WRITE_LOCKED');

  const resAssign = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'assign_short_codes_v6826', dryRun: false, dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resAssign.status, 403);
  assert.equal((await resAssign.json()).error, 'MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL');

  const resMigrate = await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'migrate_codes_v684', dryRun: false, dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resMigrate.status, 403);
  assert.equal((await resMigrate.json()).error, 'MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL');

  // 2) Fail-Closed: HTTP 500 reading ops_system_config/default on !dryRun MUST return 503 CONFIG_UNAVAILABLE_FAIL_CLOSED
  const failCfgFetcher = async (url, init) => {
    if (String(url).includes('/documents/ops_system_config/default')) {
      return new Response(JSON.stringify({ error: { message: 'Injected 500' } }), { status: 500 });
    }
    return plat.fetcher(url, init);
  };
  for (const act of ['sync_4tab_sheet', 'assign_short_codes_v6826', 'migrate_codes_v684']) {
    const r = await supMod.onRequestPost({
      request: makeReq(jwt, { action: act, dryRun: false, dataEnv: 'pilot' }),
      env,
      fetcher: failCfgFetcher
    });
    assert.equal(r.status, 503, `${act} must Fail-Closed 503 on system_config error`);
    assert.equal((await r.json()).error, 'CONFIG_UNAVAILABLE_FAIL_CLOSED');
  }
});
