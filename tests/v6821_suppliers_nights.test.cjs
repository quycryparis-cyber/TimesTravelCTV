'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6821') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6821-shared');

async function mintJwt(edgeAuth, { uid, email, role = 'super_admin', isSuperAdmin = false }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat: now - 5,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockFirestore(edgeAuth, pubJwk, { supportRunQuery = true } = {}) {
  const docs = new Map();
  const calls = [];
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
      updateTime: '2026-12-21T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6821-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      if (!supportRunQuery) return new Response('{}', { status: 404 });
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const ff = sq.where?.fieldFilter || {};
      const fieldPath = ff.field?.fieldPath || '';
      const op = ff.op || '';
      const wantedVals = op === 'IN'
        ? (ff.value?.arrayValue?.values || []).map((v) => v.stringValue ?? v.integerValue ?? '')
        : [ff.value?.stringValue ?? ff.value?.integerValue ?? ''];
      const wantedSet = new Set(wantedVals.map(String));
      const rows = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${col}/`) || k.slice(col.length + 1).includes('/')) continue;
        const actual = v?.[fieldPath];
        const hit = op === 'IN' ? wantedSet.has(String(actual ?? '')) : String(actual ?? '') === String(wantedVals[0] ?? '');
        if (hit) rows.push({ document: toPayload(k, v) });
      }
      return new Response(JSON.stringify(rows), { status: 200 });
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
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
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
    const base = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(base)) {
      const [rawRel] = url.slice(base.length).split('?');
      const rel = decodeURIComponent(rawRel);
      const segs = rel.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
            documents.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, calls, setDoc, getDoc, fetcher };
}

function makeReq(jwt, bodyObj) {
  return new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  });
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

test('v6.8.21 [TC01] #5 4 independent fund groups + legacyCommitVoucherPending + commit_voucher alias + zero-reset portal_public/design sync', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  db.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffRole: 'super_admin', active: true });

  // Pre-existing portal_public/design with a legacy hotel already in voucherCatalog (MUST NOT be reset or fake-labeled!)
  db.setDoc('portal_public/design', {
    updatedAt: '2026-12-20T00:00:00Z',
    json: JSON.stringify({
      heroEnabled: true,
      voucherCatalog: { includedIds: ['h_legacy_old'], excludedIds: [] }
    })
  });

  // Legacy supplier with ambiguous commit_voucher
  db.setDoc('ops_suppliers/NCC-000070', {
    supplierCode: 'NCC-000070',
    facilityId: 'h_legacy_old',
    name: 'Legacy Resort',
    serviceType: 'hotel',
    fundGroups: ['commit_voucher'],
    hasCommitVoucher: true,
    active: true
  });
  // Hotel to update with Voucher + Top Account
  db.setDoc('ops_suppliers/KS0010', {
    supplierCode: 'KS0010',
    facilityId: 'h_new_multi',
    catalogHotelId: 'h_new_multi',
    name: 'Multi Badge Resort',
    serviceType: 'hotel',
    active: true
  });
  // Quy Om only hotel -> MUST NOT enter Commit/Voucher catalog
  db.setDoc('ops_suppliers/KS0011', {
    supplierCode: 'KS0011',
    facilityId: 'h_quyom_only',
    catalogHotelId: 'h_quyom_only',
    name: 'Quy Om Only Hotel',
    serviceType: 'hotel',
    active: true
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u_admin', email: 'book.timestravel@gmail.com', isSuperAdmin: true });

  // 1) Update KS0010 with independent Voucher + Top Account -> syncs to portal_public/design WITHOUT wiping h_legacy_old
  const u1 = await (await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'update',
      supplierCode: 'KS0010',
      patch: { fundGroups: ['voucher', 'top_account'], fundGroupsExplicit: true }
    }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(u1.ok, true);
  assert.deepEqual(u1.supplier.fundGroups, ['voucher', 'top_account']);
  assert.equal(u1.supplier.hasVoucher, true);
  assert.equal(u1.supplier.hasTopAccount, true);
  assert.equal(u1.supplier.hasCommit, false);
  assert.equal(db.getDoc('ops_supplier_commits/KS0010'), null, 'Ticking fund group must NEVER auto-create Commit ledger');

  // 2) Update KS0011 with ONLY quy_om -> must NOT be added to portal_public/design voucherCatalog
  const u2 = await (await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'update',
      supplierCode: 'KS0011',
      patch: { fundGroups: ['quy_om'], fundGroupsExplicit: true }
    }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(u2.ok, true);
  assert.deepEqual(u2.supplier.fundGroups, ['quy_om']);
  assert.equal(u2.supplier.hasCommitVoucher, false);

  // Verify portal_public/design preserved h_legacy_old as legacyCommitVoucherPending (0 fake labels), added h_new_multi, excluded h_quyom_only
  const designAfter = JSON.parse(db.getDoc('portal_public/design').json);
  assert.equal(designAfter.heroEnabled, true);
  assert.ok(designAfter.voucherCatalog.includedIds.includes('h_legacy_old'), 'Legacy catalog entry must NOT be reset');
  assert.ok(designAfter.voucherCatalog.includedIds.includes('h_new_multi'));
  assert.equal(designAfter.voucherCatalog.includedIds.includes('h_quyom_only'), false, 'Quy Om only must NOT enter Commit/Voucher');
  assert.equal(designAfter.fundBadgesByHotelId.h_legacy_old.legacyCommitVoucherPending, true);
  assert.deepEqual(designAfter.fundBadgesByHotelId.h_legacy_old.fundGroups, [], 'Legacy hotel must NOT receive fake Commit/Voucher/Top Account labels');
  assert.deepEqual(designAfter.fundBadgesByHotelId.h_new_multi.fundGroups, ['voucher', 'top_account']);

  // 3) List filters: commit_voucher alias matches BOTH NCC-000070 (legacy) & KS0010 (explicit), excludes KS0011 (quy_om)
  const listLegacyAlias = await (await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'list', fundGroup: 'commit_voucher' }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.deepEqual(listLegacyAlias.suppliers.map((s) => s.supplierCode).sort(), ['KS0010', 'NCC-000070']);

  const listTopAcc = await (await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'list', fundGroup: 'top_account' }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.deepEqual(listTopAcc.suppliers.map((s) => s.supplierCode), ['KS0010'], 'Legacy hotel must NOT falsely match top_account');

  const listQuyOm = await (await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'list', fundGroup: 'quy_om' }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.deepEqual(listQuyOm.suppliers.map((s) => s.supplierCode), ['KS0011']);
});

test('v6.8.21 [TC02] #5.1 Auto-generated codes (6 prefixes), idempotency, unlinked duplicate guard, cross-region safety & To/CC validation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/prod@timestravel.vn', { email: 'prod@timestravel.vn', name: 'Sản phẩm', staffRole: 'product', active: true });
  const jwt = await mintJwt(edgeAuth, { uid: 'u_prod', email: 'prod@timestravel.vn', role: 'product' });

  // 1) Auto-allocate across all 6 prefixes without manual supplierCode or facilityId -> facilityLinkStatus: 'unlinked'
  const specs = [
    ['hotel', 'KS0001', 'Vinpearl Resort', 'Phú Quốc'],
    ['car', 'XE0001', 'Nhà xe miền Trung', 'Đà Nẵng'],
    ['ticket', 'VE0001', 'Sun World Bà Nà', 'Đà Nẵng'],
    ['flight', 'MB0001', 'Đại lý vé máy bay A', 'Hà Nội'],
    ['landtour', 'LT0001', 'Landtour Miền Bắc', 'Hà Nội'],
    ['other', 'KHAC0001', 'Dịch vụ bổ trợ', 'Đà Nẵng']
  ];
  for (const [serviceType, expectedCode, name, region] of specs) {
    const res = await supMod.onRequestPost({
      request: makeReq(jwt, {
        action: 'create',
        idempotencyKey: `idem_${expectedCode}`,
        supplier: {
          name,
          serviceType,
          region,
          bookingEmail: 'booking@test.vn',
          bookingCcEmails: 'cc1@test.vn, cc2@test.vn;\nbooking@test.vn; cc1@test.vn',
          fundGroups: serviceType === 'hotel' ? ['commit'] : ['commit'] // non-hotel must clear fundGroups!
        }
      }),
      env,
      fetcher: db.fetcher
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.supplier.supplierCode, expectedCode);
    assert.equal(body.supplier.facilityLinkStatus, 'unlinked');
    assert.deepEqual(body.supplier.bookingCcEmails, ['cc1@test.vn', 'cc2@test.vn']);
    if (serviceType === 'hotel') {
      assert.deepEqual(body.supplier.fundGroups, ['commit']);
    } else {
      assert.deepEqual(body.supplier.fundGroups, [], 'Non-hotel service types must NOT keep hotel fund groups');
    }
  }

  // 2) Idempotent replay on double-click save -> returns KS0001 without incrementing counter!
  const replay = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create',
      idempotencyKey: 'idem_KS0001',
      supplier: { name: 'Vinpearl Resort', serviceType: 'hotel', region: 'Phú Quốc' }
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(replay.status, 409, 'Duplicate unlinked name+region blocked before counter allocation');

  // Verify idempotency replay when linked to a facility (or brand new name)
  const linked1 = await (await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create',
      idempotencyKey: 'idem_linked_01',
      supplier: { name: 'Silk Path Huế', serviceType: 'hotel', region: 'Huế', facilityId: 'fac_silk_hue' }
    }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(linked1.supplier.supplierCode, 'KS0002');
  assert.equal(linked1.supplier.facilityLinkStatus, 'linked');

  const linkedReplay = await (await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create',
      idempotencyKey: 'idem_linked_01',
      supplier: { name: 'Silk Path Huế', serviceType: 'hotel', region: 'Huế', facilityId: 'fac_silk_hue' }
    }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(linkedReplay.idempotentReplay, true);
  assert.equal(linkedReplay.supplier.supplierCode, 'KS0002');

  // 3) Same hotel name in a DIFFERENT region -> ALLOWED as separate unlinked supplier (NEVER auto-merged!)
  const diffReg = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create',
      supplier: { name: 'Vinpearl Resort', serviceType: 'hotel', region: 'Nha Trang' }
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(diffReg.status, 201);
  const diffRegJson = await diffReg.json();
  assert.equal(diffRegJson.supplier.supplierCode, 'KS0003');
  assert.equal(diffRegJson.sameNameDifferentRegionWarning, true);

  // 4) Email To rejects multiple addresses; CC rejects invalid RFC email
  const badTo = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create',
      supplier: { name: 'Bad To Hotel', serviceType: 'hotel', region: 'Đà Nẵng', bookingEmail: 'a@x.vn, b@x.vn' }
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(badTo.status, 400);
  assert.equal((await badTo.json()).error, 'INVALID_BOOKING_EMAIL');

  const badCc = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'create',
      supplier: { name: 'Bad CC Hotel', serviceType: 'hotel', region: 'Đà Nẵng', bookingEmail: 'a@x.vn', bookingCcEmails: 'ok@x.vn, invalid-email' }
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(badCc.status, 400);
  assert.equal((await badCc.json()).error, 'INVALID_CC_EMAIL');
});

test('v6.8.21 [TC03] #5.2 sync_catalog_to_suppliers_pilot: 403 on Live, diff-hash 0-write on Pilot, preserves legacy NCC & manual edits, Reconciliation Report', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffRole: 'super_admin', active: true });
  const jwt = await mintJwt(edgeAuth, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true });

  // 1) Hard-blocked on LIVE (403 PILOT_ONLY_SYNC_BLOCKED)
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  const liveRes = await supMod.onRequestPost({
    request: makeReq(jwt, {
      action: 'sync_catalog_to_suppliers_pilot',
      dryRun: false,
      catalogHotels: [{ id: 'fac_1', hotelName: 'Resort A', region: 'Đà Nẵng' }]
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(liveRes.status, 403);
  assert.equal((await liveRes.json()).error, 'PILOT_ONLY_SYNC_BLOCKED');

  // 2) Switch to PILOT and seed existing suppliers (legacy NCC with manual edits, unlinked same-name collision, unlinked unrelated)
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('ops_suppliers/NCC-000070', {
    supplierCode: 'NCC-000070',
    facilityId: 'fac_shilla',
    name: 'Shilla Monogram Manual Name',
    serviceType: 'hotel',
    region: 'Quảng Nam',
    bookingEmail: 'rsvn@shilla.vn',
    bookingCcEmails: ['dos@shilla.vn'],
    emailVerified: true,
    fundGroups: ['commit', 'top_account'],
    hasCommit: true,
    hasTopAccount: true,
    notes: 'Ghi chú sửa tay không được mất',
    active: true
  });
  db.setDoc('ops_suppliers/KS0050', {
    supplierCode: 'KS0050',
    facilityId: '',
    name: 'Collision Resort',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    active: true
  });
  db.setDoc('ops_suppliers/KS0051', {
    supplierCode: 'KS0051',
    facilityId: '',
    name: 'Unmatched Manual Hotel',
    serviceType: 'hotel',
    region: 'Hà Nội',
    active: true
  });

  const catalogHotels = [
    { id: 'fac_shilla', hotelName: 'Shilla Monogram 5*', region: 'Quảng Nam' },
    { id: 'fac_collision_new', hotelName: 'Collision Resort 5*', region: 'Đà Nẵng' },
    { id: 'fac_brand_new', hotelName: 'Brand New Pilot Hotel', region: 'Phú Quốc' }
  ];

  // Run Pilot apply (dryRun: false)
  const sync1 = await (await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'sync_catalog_to_suppliers_pilot', dryRun: false, catalogHotels }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(sync1.ok, true);
  assert.equal(sync1.dataEnv, 'pilot');
  assert.equal(sync1.totalCatalogHotels, 3);
  assert.equal(sync1.matchedCount, 1);
  assert.equal(sync1.createdCount, 1);
  assert.equal(sync1.ambiguousNeedReviewCount, 1);
  assert.equal(sync1.unmatchedCount, 2, 'KS0050 and KS0051 are unmatched active hotels');
  assert.equal(sync1.verifiedBookingToCcEligibleCount, 1);

  // Verify legacy NCC-000070 preserved 100% of code, manual edits, To/CC, fundGroups & notes!
  const legacyAfter = db.getDoc('ops_suppliers/NCC-000070');
  assert.equal(legacyAfter.supplierCode, 'NCC-000070');
  assert.equal(legacyAfter.bookingEmail, 'rsvn@shilla.vn');
  assert.deepEqual(legacyAfter.bookingCcEmails, ['dos@shilla.vn']);
  assert.deepEqual(legacyAfter.fundGroups, ['commit', 'top_account']);
  assert.equal(legacyAfter.notes, 'Ghi chú sửa tay không được mất');

  // Verify ambiguous collision moved into ambiguous_sync_queue (Cần ghép cơ sở)
  const ambQ = db.getDoc('ops_system_config/ambiguous_sync_queue');
  assert.ok(ambQ && ambQ.entries.some((e) => e.facilityId === 'fac_collision_new' && e.candidateIds.includes('KS0050')));

  // Verify second run with unchanged catalog skips via diff-hash (0 unnecessary writes!)
  const commitsBefore = db.calls.filter((c) => c.url.endsWith(':commit')).length;
  const sync2 = await (await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'sync_catalog_to_suppliers_pilot', dryRun: false, catalogHotels: [catalogHotels[0]] }),
    env,
    fetcher: db.fetcher
  })).json();
  const commitsAfter = db.calls.filter((c) => c.url.endsWith(':commit')).length;
  assert.equal(sync2.matchedCount, 1);
  assert.equal(sync2.unchangedSkippedCount, 1);
  assert.equal(sync2.updatedMetadataCount, 0);
  assert.equal(commitsAfter, commitsBefore, 'Diff-hash unchanged must perform ZERO Firestore commits');
});

test('v6.8.21 [TC04] #6 fsRunQuery single-field quota guard + canonical 31/03-02/04 cross-quarter test + Thiếu ngày isolation + Commit/LOCK invariance', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk, { supportRunQuery: true });
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffRole: 'super_admin', active: true });
  db.setDoc('ops_suppliers/KS0100', { supplierCode: 'KS0100', name: 'Canonical Test Resort', serviceType: 'hotel', active: true });
  db.setDoc('ops_supplier_commits/KS0100', {
    supplierCode: 'KS0100',
    hasCommitContract: true,
    totalCommitQuota: 100,
    unit: 'room',
    approvalStatus: 'approved',
    lockBatches: [
      { lockId: 'LK_1', codeRef: 'LOCK-MAR', roomName: 'Deluxe', rooms: 2, checkIn: '2027-03-31', checkOut: '2027-04-02', status: 'active', confirmed: true }
    ]
  });

  // Order 1 (Canonical #6 case): booked 20/03/2027, check-in 31/03/2027, check-out 02/04/2027, 1 room x 2 nights, confirmed CODE
  db.setDoc('ops_orders/TIMESBK0127', { orderCode: 'TIMESBK0127', dataEnv: 'pilot', status: 'confirmed', guestRepName: 'Khách Chuẩn', bookingDate: '2027-03-20' });
  db.setDoc('ops_order_items/TIMESBK0127_i1', {
    itemId: 'TIMESBK0127_i1', orderCode: 'TIMESBK0127', dataEnv: 'pilot', serviceType: 'hotel', supplierCode: 'KS0100',
    checkIn: '2027-03-31', checkOut: '2027-04-02', bookingDate: '2027-03-20', nights: 2, roomsCount: 1, totalRoomNights: 2,
    supplierCodeRef: 'CONF-01', itemStatus: 'confirmed',
    roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, checkIn: '2027-03-31', checkOut: '2027-04-02' }]
  });

  // Order 2 (Legacy missing bookingDate — has createdAt & bookedDate which MUST NEVER be substituted!)
  db.setDoc('ops_orders/TIMESBK0227', {
    orderCode: 'TIMESBK0227', dataEnv: 'pilot', status: 'confirmed', guestRepName: 'Khách Đơn Cũ',
    bookedDate: '2027-03-15', createdAt: '2027-03-15T10:00:00Z'
  });
  db.setDoc('ops_order_items/TIMESBK0227_i1', {
    itemId: 'TIMESBK0227_i1', orderCode: 'TIMESBK0227', dataEnv: 'pilot', serviceType: 'hotel', supplierCode: 'KS0100',
    checkIn: '2027-03-10', checkOut: '2027-03-12', nights: 2, roomsCount: 1, totalRoomNights: 2,
    supplierCodeRef: 'CONF-02', itemStatus: 'confirmed',
    roomLines: [{ roomName: 'Superior', qty: 1, nights: 2, checkIn: '2027-03-10', checkOut: '2027-03-12' }]
  });

  // Order 3 (Pending no CODE — must NOT enter actualSoldNights or deduct Commit!)
  db.setDoc('ops_orders/TIMESBK0327', { orderCode: 'TIMESBK0327', dataEnv: 'pilot', status: 'waiting_supplier', guestRepName: 'Khách Chờ CODE', bookingDate: '2027-03-25' });
  db.setDoc('ops_order_items/TIMESBK0327_i1', {
    itemId: 'TIMESBK0327_i1', orderCode: 'TIMESBK0327', dataEnv: 'pilot', serviceType: 'hotel', supplierCode: 'KS0100',
    checkIn: '2027-03-28', checkOut: '2027-03-30', bookingDate: '2027-03-25', nights: 2, roomsCount: 1, totalRoomNights: 2,
    supplierCodeRef: '', itemStatus: 'waiting_supplier',
    roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, checkIn: '2027-03-28', checkOut: '2027-03-30' }]
  });

  // Unrelated supplier item (must NOT be scanned by fsRunQuery!)
  db.setDoc('ops_order_items/OTHER_i1', {
    itemId: 'OTHER_i1', orderCode: 'TIMESBK9927', dataEnv: 'pilot', serviceType: 'hotel', supplierCode: 'KS9999',
    checkIn: '2027-03-01', checkOut: '2027-03-05', roomsCount: 5, totalRoomNights: 20, supplierCodeRef: 'OTH-1', itemStatus: 'confirmed'
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const board = await (await supMod.onRequestPost({
    request: makeReq(jwt, { action: 'get_commit_board', supplierCode: 'KS0100' }),
    env,
    fetcher: db.fetcher
  })).json();

  assert.equal(board.ok, true);
  assert.equal(board.itemsQueryDriver, 'run_query', 'Must use single-field fsRunQuery to save Firestore Spark reads');
  assert.equal(db.calls.some((c) => c.url.endsWith(':runQuery')), true);
  assert.equal(board.nightTrackingOrders.length, 3);

  // Verify legacy order has empty bookingDate (NEVER substituted with createdAt / bookedDate!)
  const ord2 = board.nightTrackingOrders.find((o) => o.orderCode === 'TIMESBK0227');
  assert.equal(ord2.bookingDate, '');

  // Test BOTH backend computeSupplierNightStats & frontend computeClientNightStats on all 3 dateBasis modes
  for (const calc of [supMod.computeSupplierNightStats, viewMod.computeClientNightStats]) {
    // 1) Canonical single-order check (31/03 -> 02/04, booked 20/03, 1 room x 2 nights)
    const canonicalOnly = [board.nightTrackingOrders.find((o) => o.orderCode === 'TIMESBK0127')];

    const ciQ1 = calc(canonicalOnly, { periodMode: 'quarter', year: '2027', quarter: 1, dateBasis: 'check_in' });
    assert.equal(ciQ1.periodBoundsLabel, 'Quý I/2027 = 01/01–31/03/2027');
    assert.equal(ciQ1.confirmedOrdersCount, 1);
    assert.equal(ciQ1.confirmedCodeNights, 2);
    assert.equal(ciQ1.byMonth['2027-03'].confirmedCodeNights, 2);

    const bkQ1 = calc(canonicalOnly, { periodMode: 'quarter', year: '2027', quarter: 1, dateBasis: 'booking_date' });
    assert.equal(bkQ1.confirmedOrdersCount, 1);
    assert.equal(bkQ1.confirmedCodeNights, 2);

    const coQ1 = calc(canonicalOnly, { periodMode: 'quarter', year: '2027', quarter: 1, dateBasis: 'check_out' });
    assert.equal(coQ1.confirmedOrdersCount, 0);
    assert.equal(coQ1.confirmedCodeNights, 0);

    const coQ2 = calc(canonicalOnly, { periodMode: 'quarter', year: '2027', quarter: 2, dateBasis: 'check_out' });
    assert.equal(coQ2.periodBoundsLabel, 'Quý II/2027 = 01/04–30/06/2027');
    assert.equal(coQ2.confirmedOrdersCount, 1);
    assert.equal(coQ2.confirmedCodeNights, 2);
    assert.equal(coQ2.byMonth['2027-04'].confirmedCodeNights, 2);

    // 2) All 3 orders under booking_date -> Order 2 isolated into missingDateOrders (Thiếu ngày)!
    const bkAllQ1 = calc(board.nightTrackingOrders, { periodMode: 'quarter', year: '2027', quarter: 1, dateBasis: 'booking_date' });
    assert.equal(bkAllQ1.confirmedOrdersCount, 1, 'Only TIMESBK0127 has bookingDate in Q1');
    assert.equal(bkAllQ1.confirmedCodeNights, 2);
    assert.equal(bkAllQ1.pendingOrdersCount, 1, 'TIMESBK0327 is pending CODE in Q1');
    assert.equal(bkAllQ1.pendingNights, 2);
    assert.equal(bkAllQ1.missingDateOrdersCount, 1, 'Legacy TIMESBK0227 must be isolated into Thiếu ngày');
    assert.equal(bkAllQ1.missingDateOrders[0].orderCode, 'TIMESBK0227');
  }

  // 3) Commit / LOCK Ledger strict stay-night split & invariance:
  // Order 1 (31/03-02/04) -> 1 night on 31/03 (2027-03) + 1 night on 01/04 (2027-04); checkout night 02/04 NOT counted!
  // Order 2 (10/03-12/03) -> 2 nights in 2027-03.
  // Order 3 (pending no CODE) -> 0 actualSoldNights!
  // LOCK batch (2 rooms x 2 nights = 4 reserved): 2 nights sold from LOCK (Order 1), 2 nights unsold (NOT in actualSoldNights!).
  const rec = board.reconciliation;
  assert.equal(rec.actualSoldNights, 4, 'Order 1 (2) + Order 2 (2) = 4 actual sold nights (pending & unsold LOCK excluded)');
  assert.equal(rec.soldFromLockNights, 2);
  assert.equal(rec.lockUnsoldNights, 2);
  assert.equal(rec.byMonth['2027-03'].actualSoldNights, 3, '2 nights Order 2 + 1 night (31/03) Order 1');
  assert.equal(rec.byMonth['2027-04'].actualSoldNights, 1, '1 night (01/04) Order 1 ONLY — checkout night 02/04 excluded');
  assert.equal(rec.commitDeductedNights, 6, 'LOCK reserved (4) + direct confirmed Order 2 (2) = 6');
  assert.equal(rec.remainingCommitNights, 94);
});

test('v6.8.21 [TC05] UI contracts & Zero-Emoji / Zero-CDN hygiene on OpsSuppliersView.js', () => {
  const viewSrc = read('src/views/ops/OpsSuppliersView.js');
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

  assert.equal(strictEmojiRe.test(viewSrc), false, 'Zero-Emoji violation in OpsSuppliersView.js');
  assert.equal(cdnRe.test(viewSrc), false, 'Zero-CDN violation in OpsSuppliersView.js');

  // #5.1 Manual code & facilityId inputs removed from normal form; replaced by hotel lookup + 4 fund group checkboxes
  assert.equal(viewSrc.includes('Mã NCC (để trống để tự cấp không trùng)'), false, 'Manual Mã NCC input must be removed');
  assert.equal(viewSrc.includes('ID cơ sở (tùy chọn)'), false, 'Manual ID cơ sở input must be removed');
  assert.ok(viewSrc.includes('data-sup-fund-groups-box'));
  assert.ok(viewSrc.includes('data-fund-cb'));
  assert.ok(viewSrc.includes('data-sup-hotel-lookup'));
  assert.ok(viewSrc.includes('Email chính (To)'));
  assert.ok(viewSrc.includes('CC (tùy chọn'));
  assert.ok(viewSrc.includes('Đồng bộ thử NCC từ Danh mục (Pilot)'));

  // #6 Top-level visible Period & DateBasis filters + Thiếu ngày + separate Commit/LOCK ledger
  assert.ok(viewSrc.includes("data-night-filter', 'periodMode'"));
  assert.ok(viewSrc.includes("data-night-filter', 'dateBasis'"));
  assert.ok(viewSrc.includes('data-night-missing-section'));
  assert.ok(viewSrc.includes('data-commit-ledger-section'));
});
