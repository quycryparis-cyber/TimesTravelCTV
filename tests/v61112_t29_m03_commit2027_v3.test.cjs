'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const COMMIT_2027_SHEET_ID = '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ';

function makeRsa(kid = 'kid-v61112-commit2027') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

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

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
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

function makeMockPlatform(edgeAuth, pubJwk, sheetHook = null) {
  const docs = new Map();
  const sheetRequests = [];
  const oauthScopes = [];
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
      updateTime: '2026-12-27T08:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      try {
        const bodyStr = String(init.body || '');
        const m = /assertion=([^&]+)/.exec(bodyStr);
        if (m) {
          const jwtStr = decodeURIComponent(m[1]);
          const claims = JSON.parse(Buffer.from(jwtStr.split('.')[1], 'base64url').toString('utf8'));
          if (claims.scope) oauthScopes.push(claims.scope);
        }
      } catch (_) {}
      return new Response(JSON.stringify({ access_token: 'sa-v61112-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      const parsedBody = init.body ? JSON.parse(init.body) : null;
      sheetRequests.push({ method, url, body: parsedBody });
      if (typeof sheetHook === 'function') {
        return sheetHook({ method, url, body: parsedBody });
      }
      return new Response(JSON.stringify({ valueRanges: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const reqDocs = Array.isArray(body.documents) ? body.documents : [];
      const out = reqDocs.map((full) => {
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

    const docMatch = /\/documents\/([^?]+)/.exec(url);
    if (docMatch && method === 'GET') {
      const rel = decodeURIComponent(docMatch[1]);
      if (rel.includes('/')) {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      const documents = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${rel}/`)) documents.push(toPayload(k, v));
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }
    if (docMatch && method === 'PATCH') {
      const rel = decodeURIComponent(docMatch[1]);
      const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}'));
      docs.set(rel, { ...(docs.get(rel) || {}), ...parsed });
      return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, sheetRequests, oauthScopes, fetcher };
}

async function seedActors(edgeAuth, plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffRole: 'super_admin', staffId: 'NV001', active: true
  });
  plat.setDoc('portal_admins/product@timestravel.vn', {
    email: 'product@timestravel.vn', name: 'Phòng Sản Phẩm', staffRole: 'product', staffId: 'NV010', active: true
  });
  plat.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn', name: 'Sales A', staffRole: 'sales', staffId: 'NV004', active: true
  });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn', name: 'Lan Anh', staffRole: 'accountant_general', staffId: 'NV005', active: true
  });
  return {
    founderJwt: await mintJwt(edgeAuth, { uid: 'u-f', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    productJwt: await mintJwt(edgeAuth, { uid: 'u-p', email: 'product@timestravel.vn', role: 'product' }),
    salesJwt: await mintJwt(edgeAuth, { uid: 'u-s', email: 'sales@timestravel.vn', role: 'sales' }),
    nv005Jwt: await mintJwt(edgeAuth, { uid: 'u-a', email: 'nv005@timestravel.vn', role: 'accountant_general' })
  };
}

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 844 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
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

/* ==================== (a) 1 Mã NCC duy nhất & Preview 24 NCC ==================== */

test('v6.11.12 [M03-A] 1 Mã NCC duy nhất, chặn gộp nhầm tên gần giống & Preview 24 NCC (KOI KS414/KS275, Marriott Non Nước KS394/KS289, 6 ô trống, MISSING/DUPLICATE contractFundId)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1) Strict near-duplicate property guard: MUST NOT merge Marriott Resort & Spa vs Marriott Non Nước Beach Villas, nor Prince vs Sel de Mer!
  assert.equal(
    engine.areDistinctHotelProperties('Marriott Resort & Spa', 'Marriott Non Nước Beach Villas'),
    true,
    'Marriott Resort & Spa and Marriott Non Nước Beach Villas MUST stay distinct'
  );
  assert.equal(
    engine.detectNearDuplicateNamePair('Marriott Resort & Spa', 'Marriott Non Nước Beach Villas'),
    true,
    'Near-duplicate Marriott pair must be flagged'
  );
  assert.equal(
    engine.areDistinctHotelProperties('Prince Đà Nẵng', 'Sel de Mer Hotel & Suites'),
    true,
    'Prince and Sel de Mer MUST stay distinct'
  );
  assert.equal(
    engine.detectNearDuplicateNamePair('Prince Đà Nẵng', 'Sel de Mer Hotel & Suites'),
    true,
    'Confusable Prince vs Sel de Mer pair must be flagged'
  );

  // Legacy codes are NEVER official Web supplier codes
  assert.equal(engine.isOfficialWebSupplierCode('PRC'), false);
  assert.equal(engine.isOfficialWebSupplierCode('MNN'), false);
  assert.equal(engine.isOfficialWebSupplierCode('KOI'), false);
  assert.equal(engine.isOfficialWebSupplierCode('TTKS001'), false);
  assert.equal(engine.isOfficialWebSupplierCode('KS0414'), true);
  assert.equal(engine.isOfficialWebSupplierCode('KS414'), true);
  assert.equal(engine.canonicalSupplierCodeKey('KS0414'), engine.canonicalSupplierCodeKey('KS414'));
  assert.notEqual(engine.canonicalSupplierCodeKey('KS0414'), engine.canonicalSupplierCodeKey('KS275'));

  // 2) Build realistic 24-NCC Sheet fixture:
  //    - 16 matched
  //    - 2 mismatched: KOI Resort & Residence Đà Nẵng (Web KS414 vs Sheet KS275) & Marriott Non Nước Beach Villas (Web KS394 vs Sheet KS289)
  //    - 6 empty sheetCode rows (including "Marriott Resort & Spa" & "Sel de Mer" near-duplicates!)
  //    - Plus contractFundId checks: 1 missing & 2 duplicated
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { founderJwt, productJwt, salesJwt } = await seedActors(edgeAuth, plat);

  // Seed canonical Web suppliers
  plat.setDoc('ops_suppliers/KS0414', { supplierCode: 'KS0414', shortSupplierCode: 'KS414', name: 'KOI Resort & Residence Đà Nẵng', region: 'Đà Nẵng', serviceType: 'hotel', active: true });
  plat.setDoc('ops_suppliers/KS0394', { supplierCode: 'KS0394', shortSupplierCode: 'KS394', name: 'Marriott Non Nước Beach Villas', region: 'Đà Nẵng', serviceType: 'hotel', active: true });
  plat.setDoc('ops_suppliers/KS0012', { supplierCode: 'KS0012', shortSupplierCode: 'KS012', name: 'Prince Đà Nẵng', region: 'Đà Nẵng', serviceType: 'hotel', active: true });
  for (let i = 1; i <= 16; i += 1) {
    const pad4 = String(100 + i).padStart(4, '0');
    const pad3 = String(100 + i).padStart(3, '0');
    plat.setDoc(`ops_suppliers/KS${pad4}`, {
      supplierCode: `KS${pad4}`,
      shortSupplierCode: `KS${pad3}`,
      name: `Khách sạn Chuẩn ${i}`,
      region: 'Đà Nẵng',
      serviceType: 'hotel',
      active: true
    });
  }

  const summary24 = [];
  for (let i = 1; i <= 16; i += 1) {
    const pad3 = String(100 + i).padStart(3, '0');
    summary24.push({
      rowNumber: i + 4,
      productCode: `OLD${i}`,
      hotelName: `Khách sạn Chuẩn ${i}`,
      sheetSupplierCode: `KS${pad3}`,
      contractFundId: i === 15 ? 'CF-2027-DUP' : (i === 16 ? 'CF-2027-DUP' : `CF-2027-M${pad3}`),
      category: 'commit',
      unit: 'Đêm',
      commitAmount: 500,
      soldAmount: 20
    });
  }
  // 2 Mismatches: KOI (KS414 vs KS275) & Marriott Non Nước (KS394 vs KS289)
  summary24.push({
    rowNumber: 21,
    productCode: 'KOI',
    hotelName: 'KOI Resort & Residence Đà Nẵng',
    sheetSupplierCode: 'KS275',
    contractFundId: 'CF-2027-KOI-REV',
    category: 'commit',
    unit: 'trđ',
    commitAmount: 4500,
    soldAmount: 35.14
  });
  summary24.push({
    rowNumber: 22,
    productCode: 'MNN',
    hotelName: 'Marriott Non Nước Beach Villas',
    sheetSupplierCode: 'KS289',
    contractFundId: 'CF-2027-MNN-REV',
    category: 'commit',
    unit: 'trđ',
    commitAmount: 6720,
    soldAmount: 342.73
  });
  // 6 Empty Sheet Codes (including near-duplicates that MUST NOT auto-merge!)
  const missingNames = [
    'Marriott Resort & Spa',
    'Sel de Mer Hotel & Suites',
    'InterContinental Đà Nẵng',
    'Shilla Monogram Quảng Nam',
    'Melia Vinpearl Phú Quốc',
    'Alma Resort Cam Ranh'
  ];
  missingNames.forEach((nm, idx) => {
    summary24.push({
      rowNumber: 23 + idx,
      productCode: `EMP${idx + 1}`,
      hotelName: nm,
      sheetSupplierCode: '',
      contractFundId: idx === 0 ? '' : `CF-2027-NEW-${idx + 1}`, // 1 missing contractFundId
      category: idx === 2 ? 'top_acc' : 'commit',
      unit: 'Đêm',
      commitAmount: idx === 2 ? null : 300,
      soldAmount: 10
    });
  });

  plat.setDoc('ops_system_config/commit_2027_snapshot', {
    snapshotId: 'commit_2027_snapshot',
    sourceSheetId: COMMIT_2027_SHEET_ID,
    syncedAt: '2026-12-27T08:00:00Z',
    summaryRows: summary24,
    monthlyRows: [],
    milestones: []
  });

  // Sales MUST be blocked 403 on preview_commit_2027_mapping
  const salesPrev = await supMod.onRequestPost({
    request: makeReq(salesJwt, { action: 'preview_commit_2027_mapping' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesPrev.status, 403, 'Sales MUST be blocked 403 on preview_commit_2027_mapping');

  // Founder gets complete 24-NCC Preview
  const resPrev = await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'preview_commit_2027_mapping' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resPrev.status, 200);
  const prevJson = await resPrev.json();
  assert.equal(prevJson.ok, true);
  assert.equal(prevJson.accessLevel, 'READ_ONLY');
  assert.equal(prevJson.sheetWritebackAllowed, false);

  const pv = prevJson.preview;
  assert.equal(pv.totalProfiles, 24);
  assert.equal(pv.matchedCount, 16);
  assert.equal(pv.mismatchCount, 2);
  assert.equal(pv.missingCodeCount, 6);
  assert.equal(pv.missingContractIdCount, 1);
  assert.equal(pv.duplicateContractIdCount, 2);

  const koiRow = pv.rows.find((r) => r.contractFundId === 'CF-2027-KOI-REV');
  assert.equal(koiRow.status, 'mismatch');
  assert.equal(koiRow.webCanonicalCode, 'KS0414');
  assert.equal(koiRow.webShortCode, 'KS414');
  assert.equal(koiRow.sheetCode, 'KS275');
  assert.ok(koiRow.mismatchDetail.includes('KS414') && koiRow.mismatchDetail.includes('KS275'));

  const mnnRow = pv.rows.find((r) => r.contractFundId === 'CF-2027-MNN-REV');
  assert.equal(mnnRow.status, 'mismatch');
  assert.equal(mnnRow.webCanonicalCode, 'KS0394');
  assert.equal(mnnRow.webShortCode, 'KS394');
  assert.equal(mnnRow.sheetCode, 'KS289');

  // Marriott Resort & Spa MUST NOT auto-merge to KS0394 (Marriott Non Nước Beach Villas)!
  const marriottSpaRow = pv.rows.find((r) => r.sheetHotelName === 'Marriott Resort & Spa');
  assert.equal(marriottSpaRow.status, 'missing_code');
  assert.equal(marriottSpaRow.webCanonicalCode, '', 'MUST NEVER auto-merge Marriott Resort & Spa into Marriott Non Nước Beach Villas');
  assert.ok(marriottSpaRow.blockedNearMatchWarning.includes('Marriott Non Nước'));
  assert.equal(marriottSpaRow.contractIdStatus, 'MISSING_CONTRACT_ID');

  // Sel de Mer MUST NOT auto-merge to KS0012 (Prince Đà Nẵng)!
  const selDeMerRow = pv.rows.find((r) => r.sheetHotelName === 'Sel de Mer Hotel & Suites');
  assert.equal(selDeMerRow.status, 'missing_code');
  assert.equal(selDeMerRow.webCanonicalCode, '', 'MUST NEVER auto-merge Sel de Mer into Prince Đà Nẵng');
  assert.ok(selDeMerRow.blockedNearMatchWarning.includes('Prince'));

  // Approve mapping: Sales blocked 403; Product succeeds and applies mapping WITHOUT writing Sheet
  const salesApp = await supMod.onRequestPost({
    request: makeReq(salesJwt, {
      action: 'approve_commit_2027_mapping',
      approvals: [{ contractFundId: 'CF-2027-KOI-REV', productCode: 'KOI', supplierCode: 'KS0414' }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesApp.status, 403, 'Sales MUST be blocked 403 on approve_commit_2027_mapping');

  const prodApp = await supMod.onRequestPost({
    request: makeReq(productJwt, {
      action: 'approve_commit_2027_mapping',
      approvals: [
        { contractFundId: 'CF-2027-KOI-REV', productCode: 'KOI', supplierCode: 'KS0414' },
        { contractFundId: 'CF-2027-MNN-REV', productCode: 'MNN', supplierCode: 'KS0394' }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(prodApp.status, 200);
  const appJson = await prodApp.json();
  assert.equal(appJson.approvedCount, 2);
  assert.equal(appJson.sheetWritebackAllowed, false);
  assert.equal(plat.sheetRequests.length, 0, 'Approving mapping MUST NEVER write back to Google Sheet');
});

/* ==================== (b) Đêm lưu trú 2027 nghiêm ngặt & nguồn độc lập Web | Sheet ==================== */

test('v6.11.12 [M03-B] Strict 2027 stay-date split (31/12/2026-03/01/2027 x 2 rooms = 4 nights), full 2026 = 0, dedup edit/cancel, No-show/LOCK split, 0 VC->nights, independent Web|Sheet remaining (Top ACC = null, negative over-target)', async () => {
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1) Cross-year booking: 31/12/2026 -> 03/01/2027, 2 rooms, eligible 15,000,000 VND (3 nights total -> 2 nights in 2027 -> 4 room-nights, 10,000,000 VND)
  const crossYear = engine.splitStayNightsByMonthAndQuarter('2026-12-31', '2027-01-03', 2, 2027, 15_000_000);
  assert.equal(crossYear.totalBookingNights, 6);
  assert.equal(crossYear.totalNightsInYear, 4, 'Only 01/01 & 02/01 count (2 rooms * 2 nights = 4); checkout 03/01 excluded');
  assert.equal(crossYear.byMonth.T1, 4);
  assert.equal(crossYear.byQuarter.Q1, 4);
  assert.equal(crossYear.revenueVndInYear, 10_000_000, 'Night-prorated eligible revenue (2/3 of 15M)');

  // 2) Full 2026 stay = 0 nights & 0 revenue in 2027
  const full2026 = engine.splitStayNightsByMonthAndQuarter('2026-12-20', '2026-12-31', 3, 2027, 30_000_000);
  assert.equal(full2026.totalNightsInYear, 0);
  assert.equal(full2026.revenueVndInYear, 0);

  // 3) computeOrder2027CommitContribution: cancelled = 0, No-show separated, LOCK separated, VC never converted to nights, ineligible surcharge excluded
  const cCancel = engine.computeOrder2027CommitContribution({ status: 'cancelled', checkIn: '2027-01-10', checkOut: '2027-01-15', totalRooms: 2 }, 2027);
  assert.equal(cCancel.counted, false);
  assert.equal(cCancel.nights2027, 0);

  const cNoShow = engine.computeOrder2027CommitContribution({ status: 'no_show', checkIn: '2027-02-01', checkOut: '2027-02-04', totalRooms: 1 }, 2027);
  assert.equal(cNoShow.counted, false);
  assert.equal(cNoShow.bucket, 'no_show');
  assert.equal(cNoShow.nights2027, 3);

  const cLock = engine.computeOrder2027CommitContribution({ status: 'confirmed', allotmentTag: 'LOCK', checkIn: '2027-03-01', checkOut: '2027-03-03', totalRooms: 5 }, 2027);
  assert.equal(cLock.counted, false);
  assert.equal(cLock.bucket, 'lock');
  assert.equal(cLock.nights2027, 10);

  const cVoucher = engine.computeOrder2027CommitContribution({ status: 'confirmed', allotmentTag: 'voucher', checkIn: '2027-04-01', checkOut: '2027-04-03', totalRooms: 5, voucherQty: 5 }, 2027);
  assert.equal(cVoucher.counted, true);
  assert.equal(cVoucher.vouchers2027, 5);
  assert.equal(cVoucher.nights2027, 0, 'Vouchers MUST NEVER be converted to room nights');

  const cElig = engine.computeOrder2027CommitContribution({ status: 'confirmed', checkIn: '2027-05-01', checkOut: '2027-05-03', totalRooms: 1, totalPayable: 12_000_000, ineligibleRevenueVnd: 2_000_000 }, 2027);
  assert.equal(cElig.revenueVnd2027, 10_000_000, 'Must exclude ineligible surcharges');

  // 4) Index dedup when same orderCode edited (dates/rooms shifted across shards) -> counted ONCE with latest updatedAt!
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  plat.setDoc('ops_order_index/pilot_manifest', {
    dataEnv: 'pilot',
    monthParts: { '2026-12': { activePart: 1, totalParts: 1 }, '2027-01': { activePart: 1, totalParts: 1 } }
  });
  plat.setDoc('ops_order_index/pilot_m_2026-12_p1', {
    entries: {
      TIMESBK000127: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK000127',
        status: 'confirmed',
        bookedDate: '2026-12-20',
        updatedAt: '2026-12-20T10:00:00Z',
        checkIn: '2026-12-31',
        checkOut: '2027-01-03',
        totalRooms: 2,
        primarySupplierCode: 'KS0012',
        primarySupplierCodeRef: 'CF-1'
      }),
      TIMESBK000227: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK000227',
        status: 'confirmed',
        bookedDate: '2026-12-10',
        checkIn: '2026-12-15',
        checkOut: '2026-12-20',
        totalRooms: 4,
        primarySupplierCode: 'KS0012',
        primarySupplierCodeRef: 'CF-2026'
      })
    }
  });
  plat.setDoc('ops_order_index/pilot_m_2027-01_p1', {
    entries: {
      // Same order TIMESBK000127 edited on 2026-12-25 -> changed to 3 rooms (still 01/01 & 02/01 -> 6 nights, NOT 4 + 6 = 10!)
      TIMESBK000127: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK000127',
        status: 'confirmed',
        bookedDate: '2026-12-20',
        updatedAt: '2026-12-25T10:00:00Z',
        checkIn: '2026-12-31',
        checkOut: '2027-01-03',
        totalRooms: 3,
        primarySupplierCode: 'KS0012',
        primarySupplierCodeRef: 'CF-1'
      })
    }
  });

  const idxAgg = await engine.loadCommit2027OrdersFromIndex({
    env: makeEnv(),
    saToken: 'tok',
    dataEnv: 'pilot',
    targetYear: 2027,
    fetcher: plat.fetcher
  });
  assert.equal(idxAgg.bySupplierCode.get('KS0012').nights2027, 6, 'Edited order across shards MUST NOT double-count (3 rooms * 2 nights = 6)');

  // 5) Independent Web | Sheet remaining, Top ACC = null ('—'), Negative remaining = overTargetWarning
  const board = engine.buildCommit2027EngineBoard({
    snapshot: {
      syncedAt: '2026-12-27T08:00:00Z',
      summaryRows: [
        {
          contractFundId: 'CF-2027-OVER',
          productCode: 'PRC',
          hotelName: 'Prince Đà Nẵng',
          sheetSupplierCode: 'KS0012',
          category: 'commit',
          unit: 'Đêm',
          commitAmount: 5, // Target = 5 nights; Web sold = 6 -> remainingWeb = -1 (over target!); Sheet sold = 4 -> remainingSheet = +1!
          soldAmount: 4,
          remainingAmount: null
        },
        {
          contractFundId: 'CF-2027-TOPACC',
          productCode: 'ICH',
          hotelName: 'InterContinental Đà Nẵng',
          sheetSupplierCode: 'KS0099',
          category: 'top_acc',
          unit: 'Đêm',
          commitAmount: null,
          soldAmount: 12,
          remainingAmount: null
        }
      ],
      monthlyRows: [],
      milestones: []
    },
    suppliersByCode: {
      KS0012: { supplierCode: 'KS0012', shortSupplierCode: 'KS012', name: 'Prince Đà Nẵng', region: 'Đà Nẵng' },
      KS0099: { supplierCode: 'KS0099', shortSupplierCode: 'KS099', name: 'InterContinental Đà Nẵng', region: 'Đà Nẵng' }
    },
    webIndexAggregation: idxAgg,
    actor: { isSuperAdmin: true }
  });

  const prc = board.rows.find((r) => r.contractFundId === 'CF-2027-OVER');
  assert.equal(prc.canonicalSupplierCode, 'KS0012');
  assert.equal(prc.displaySupplierCode, 'KS012');
  assert.deepEqual(prc.legacyCodes, ['PRC'], 'Legacy code PRC must stay read-only in legacyCodes');
  assert.equal(prc.webSold, 6);
  assert.equal(prc.sheetSold, 4);
  assert.equal(prc.remainingWeb, -1, 'Negative remainingWeb MUST NOT be clamped to 0');
  assert.equal(prc.remainingSheet, 1);
  assert.equal(prc.webOverTarget, true);
  assert.equal(prc.sheetOverTarget, false);
  assert.equal(prc.overTargetWarning, 'Vượt chỉ tiêu');
  assert.equal(prc.variance, 2);

  const ich = board.rows.find((r) => r.contractFundId === 'CF-2027-TOPACC');
  assert.equal(ich.commitDisplay, null, 'Top ACC target must be null (-> —)');
  assert.equal(ich.remainingWeb, null, 'Top ACC remainingWeb must be null (-> —)');
  assert.equal(ich.remainingSheet, null, 'Top ACC remainingSheet must be null (-> —)');
});

/* ==================== (c) Đồng bộ 1 chiều 3 tab A1:P250, 3 hồ sơ mới, chạy 2 lần 0 trùng, 0 ghi Sheet ==================== */

test('v6.11.12 [M03-C] sync_commit_2027_from_sheet: reads all 3 tabs A1:P250 (spreadsheets.readonly ONLY), 3 new profiles (Commit/VC/Top ACC + multi-contract 1 NCC), idempotent 2x (0 duplicates), 0 Sheet writeback, Zero-Wipe', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  let failSheet = false;
  const mockSheetValueRanges = [
    {
      // Tab 1: Tổng hợp (gid=202701) A1:P250 — headers on row 4 (index 3), trailing column L = ID hợp đồng/quỹ
      range: "'Tổng hợp'!A1:P250",
      values: [
        ['THEO DÕI COMMIT 2027'],
        ['Cập nhật: 27/12/2026'],
        [],
        ['Mã SP', 'Khách sạn / NCC', 'Mã NCC', 'Commit / Mua', 'Đã bán', 'Còn lại', '%', 'Tình trạng', 'Nguồn', 'Ghi chú', 'Đơn vị', 'ID hợp đồng/quỹ'],
        // 1 NCC (KS0012 Prince) with 2 distinct contracts (Commit Nights + Voucher VC) -> 0 second supplier code!
        ['PRC1', 'Prince Đà Nẵng', 'KS012', '1.000', '43', '957', '4,3%', 'Đã chốt', 'HĐ Commit', '', 'Đêm', 'CF-2027-PRINCE-COMMIT'],
        ['PRC2', 'Prince Đà Nẵng', 'KS012', '200', '50', '150', '25%', 'Đã mua', 'Voucher', '', 'VC', 'CF-2027-PRINCE-VC'],
        // 3rd profile: Top ACC
        ['ICH1', 'InterContinental Đà Nẵng', 'KS099', '', '12', '', '', 'Đang theo dõi', 'Top ACC', '', 'Đêm', 'CF-2027-ICH-TOPACC']
      ]
    },
    {
      // Tab 2: Theo tháng (gid=202702) A1:P250
      range: "'Theo tháng'!A1:P250",
      values: [
        ['THEO THÁNG LƯU TRÚ 2027'],
        [],
        [],
        ['Mã SP', 'Khách sạn / NCC', 'Tổng', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'Đơn vị'],
        ['PRC1', 'Prince Đà Nẵng', '43', '41', '2', '', '', '', '', '', '', '', '', '', '', 'Đêm'],
        ['ICH1', 'InterContinental Đà Nẵng', '12', '12', '', '', '', '', '', '', '', '', '', '', '', 'Đêm']
      ]
    },
    {
      // Tab 3: Mốc HĐ (gid=202706) A1:P250
      range: "'Mốc HĐ'!A1:P250",
      values: [
        ['MỐC CHỈ TIÊU HỢP ĐỒNG 2027'],
        [],
        [],
        ['Khách sạn / NCC', 'Kỳ / Mốc', 'Mục tiêu', 'Tối thiểu', 'Đã bán', 'Còn/KH', 'Còn tối thiểu'],
        ['Prince Đà Nẵng', 'Tháng 01', '83', '67', '41', '42', '26']
      ]
    }
  ];

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, () => {
    if (failSheet) {
      return new Response(JSON.stringify({ error: { code: 500, message: 'Sheet unavailable' } }), { status: 500 });
    }
    return new Response(JSON.stringify({ valueRanges: mockSheetValueRanges }), { status: 200 });
  });
  const env = makeEnv();
  const { founderJwt, salesJwt } = await seedActors(edgeAuth, plat);

  plat.setDoc('ops_suppliers/KS0012', { supplierCode: 'KS0012', shortSupplierCode: 'KS012', name: 'Prince Đà Nẵng', region: 'Đà Nẵng', serviceType: 'hotel', active: true });
  plat.setDoc('ops_suppliers/KS0099', { supplierCode: 'KS0099', shortSupplierCode: 'KS099', name: 'InterContinental Đà Nẵng', region: 'Đà Nẵng', serviceType: 'hotel', active: true });

  // Sales blocked 403
  const salesSync = await supMod.onRequestPost({
    request: makeReq(salesJwt, { action: 'sync_commit_2027_from_sheet' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesSync.status, 403);

  // Sync Run #1 -> creates 3 contracts (Commit + VC under 1 NCC KS0012, plus Top ACC)
  const run1Res = await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'sync_commit_2027_from_sheet' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(run1Res.status, 200);
  const run1 = await run1Res.json();
  assert.equal(run1.ok, true);
  assert.equal(run1.accessLevel, 'READ_ONLY');
  assert.equal(run1.sheetWritebackAllowed, false);
  assert.equal(run1.webProductionUntouched, true);
  assert.equal(run1.tabsRead.summary.gid, 202701);
  assert.equal(run1.tabsRead.monthly.gid, 202702);
  assert.equal(run1.tabsRead.milestones.gid, 202706);
  assert.equal(run1.tabsRead.summary.rowCount, 3);
  assert.equal(run1.tabsRead.monthly.rowCount, 2);
  assert.equal(run1.tabsRead.milestones.rowCount, 1);
  assert.equal(run1.syncResult.totalContracts, 3);
  assert.equal(run1.syncResult.createdCount, 3);

  // Verify Google Sheets API calls: ONLY GET with A1:P250 & spreadsheets.readonly scope (0 POST/PUT/PATCH!)
  assert.ok(plat.sheetRequests.length >= 1);
  assert.equal(plat.sheetRequests.every((r) => r.method === 'GET'), true, 'MUST NEVER write back to Google Sheet');
  assert.ok(decodeURIComponent(plat.sheetRequests[0].url).includes("'Tổng hợp'!A1:P250"));
  assert.ok(decodeURIComponent(plat.sheetRequests[0].url).includes("'Theo tháng'!A1:P250"));
  assert.ok(decodeURIComponent(plat.sheetRequests[0].url).includes("'Mốc HĐ'!A1:P250"));
  const sheetScopes = plat.oauthScopes.filter((s) => s.includes('spreadsheets'));
  assert.equal(sheetScopes.every((s) => s === 'https://www.googleapis.com/auth/spreadsheets.readonly'), true, 'Must use spreadsheets.readonly scope ONLY');

  // Sync Run #2 (idempotency check) -> 0 duplicates, createdCount = 0, unchangedCount = 3, totalContracts = 3!
  const run2Res = await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'sync_commit_2027_from_sheet' }),
    env,
    fetcher: plat.fetcher
  });
  const run2 = await run2Res.json();
  assert.equal(run2.ok, true);
  assert.equal(run2.syncResult.totalContracts, 3, 'Running sync twice MUST NOT duplicate contracts');
  assert.equal(run2.syncResult.createdCount, 0);
  assert.equal(run2.syncResult.unchangedCount, 3);
  assert.equal(plat.sheetRequests.every((r) => r.method === 'GET'), true);

  // Zero-Wipe check when Sheet returns 500 -> existing 3 contracts & snapshot preserved 100%
  failSheet = true;
  const run3Res = await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'sync_commit_2027_from_sheet' }),
    env,
    fetcher: plat.fetcher
  });
  const run3 = await run3Res.json();
  assert.equal(run3.degraded, true);
  assert.equal(run3.zeroWipeProtected, true);
  assert.equal(run3.totalContracts, 3);
  assert.equal(Object.keys(plat.getDoc('ops_system_config/commit_2027_contracts').contracts).length, 3);
});

/* ==================== (d) UI V3 Desktop (M03-01), Mobile (M03-02), Detail (M03-03), Preview 24 NCC & RBAC ==================== */

test('v6.11.12 [M03-D] UI V3 Desktop M03-01, Mobile M03-02, Detail M03-03, Preview 24 NCC modal, 0 minh họa/Xem lịch/Xem lệch & Sales RBAC', withDom(1440, async (win, doc) => {
  const { renderOpsCommit2027View } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const state = {};
  const approvedPayloads = [];

  const board = {
    schemaVersion: 'commit_2027_v3',
    syncStatus: 'synced',
    syncedAt: '2026-12-27T08:00:00Z',
    sourceSheetId: COMMIT_2027_SHEET_ID,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${COMMIT_2027_SHEET_ID}/edit`,
    tabsMeta: { summary: { gid: 202701 }, monthly: { gid: 202702 }, milestones: { gid: 202706 } },
    targetYear: 2027,
    canViewPerformanceAndMilestones: true,
    canMapProduct: true,
    canApproveMapping: true,
    unitTotals: {
      nights: { unit: 'Đêm', unitDisplay: 'Đêm', commitTotal: 9200, webSoldTotal: 148, sheetSoldTotal: 146 },
      revenue: { unit: 'VND', unitDisplay: 'trđ', commitMillion: 11220, webSoldMillion: 377.33, sheetSoldMillion: 377.87 },
      voucher: { unit: 'Voucher', unitDisplay: 'VC', commitTotal: 1001, webSoldTotal: 300, sheetSoldTotal: 300 }
    },
    rows: [
      {
        recordKey: 'CF-2027-PRINCE',
        contractFundId: 'CF-2027-PRINCE',
        productCode: 'PRC',
        legacyCodes: ['PRC'],
        canonicalSupplierCode: 'KS0012',
        displaySupplierCode: 'KS012',
        supplierCode: 'KS0012',
        shortSupplierCode: 'KS012',
        supplierName: 'Prince Đà Nẵng',
        region: 'Đà Nẵng',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitDisplay: 1000,
        webSold: 45,
        sheetSold: 43,
        remainingWeb: 955,
        remainingSheet: 957,
        variance: 2,
        hasVariance: true,
        isMapped: true,
        needsSupplierCodeMapping: false,
        webOrders: [
          { orderCode: 'TIMESBK00127', guestRepName: 'Khách A', checkIn: '2027-01-05', checkOut: '2027-01-07', rooms: 1, nights2027: 2, supplierCodeRef: 'PR-01', sheetMatched: false },
          { orderCode: 'TIMESBK00227', guestRepName: 'Khách B', checkIn: '2027-01-10', checkOut: '2027-01-12', rooms: 2, nights2027: 4, supplierCodeRef: 'PR-02', sheetMatched: true }
        ]
      },
      {
        recordKey: 'CF-2027-KOI',
        contractFundId: 'CF-2027-KOI',
        productCode: 'KOI',
        legacyCodes: ['KOI'],
        canonicalSupplierCode: 'KS0414',
        displaySupplierCode: 'KS414',
        supplierCode: 'KS0414',
        shortSupplierCode: 'KS414',
        supplierName: 'KOI Resort & Residence Đà Nẵng',
        region: 'Đà Nẵng',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'VND',
        unitDisplay: 'trđ',
        commitDisplay: 4500,
        webSold: 34.6,
        sheetSold: 35.14,
        remainingWeb: 4465.4,
        remainingSheet: 4464.86,
        variance: -0.54,
        hasVariance: true,
        isMapped: true,
        needsSupplierCodeMapping: false,
        webOrders: []
      },
      {
        recordKey: 'CF-2027-ICH',
        contractFundId: 'CF-2027-ICH',
        productCode: 'ICH',
        legacyCodes: ['ICH'],
        supplierCode: '',
        sourceHotelName: 'InterContinental Đà Nẵng',
        region: 'Đà Nẵng',
        category: 'top_acc',
        categoryLabel: 'Top ACC',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitDisplay: null,
        webSold: null,
        sheetSold: 12,
        remainingWeb: null,
        remainingSheet: null,
        variance: null,
        hasVariance: false,
        isMapped: false,
        needsSupplierCodeMapping: true,
        mappingWarning: 'Chờ ghép mã NCC',
        webOrders: []
      }
    ],
    mappingPreview: {
      totalProfiles: 24,
      matchedCount: 16,
      mismatchCount: 2,
      missingCodeCount: 6,
      missingContractIdCount: 1,
      duplicateContractIdCount: 0,
      conflictContractIdCount: 0,
      rows: [
        {
          rowIndex: 1,
          rowKey: 'CF-2027-KOI',
          supplierName: 'KOI Resort & Residence Đà Nẵng',
          webCanonicalCode: 'KS0414',
          webShortCode: 'KS414',
          sheetCode: 'KS275',
          legacyProductCode: 'KOI',
          contractFundId: 'CF-2027-KOI',
          contractIdStatus: 'OK',
          status: 'mismatch',
          mismatchDetail: 'Lệch mã: Web chuẩn KS414 ≠ Sheet KS275.'
        }
      ]
    },
    monthlyRows: [],
    milestones: []
  };

  const suppliersCatalog = [
    { supplierCode: 'KS0012', shortSupplierCode: 'KS012', name: 'Prince Đà Nẵng' },
    { supplierCode: 'KS0414', shortSupplierCode: 'KS414', name: 'KOI Resort & Residence Đà Nẵng' }
  ];

  const render = (actorOverride = null, boardOverride = null) => renderOpsCommit2027View(host, {
    doc,
    board: boardOverride || board,
    loadedOnce: true,
    suppliers: suppliersCatalog,
    actor: actorOverride || { isSuperAdmin: true, staffRole: 'super_admin' },
    state,
    onRefresh() {},
    onApproveMapping: async (payload) => { approvedPayloads.push(payload); },
    onStateChange: () => render(actorOverride, boardOverride),
    onToast() {}
  });
  render();

  // 1) Desktop M03-01 checks: 3 KPI cards split Web / Sheet, grouped Đã bán & Còn lại, ONLY "Chi tiết >", 0 "minh họa", 0 legacy PRC/KOI codes displayed
  assert.equal(host.querySelectorAll('[data-commit2027-kpi-group]').length, 3);
  assert.ok(host.querySelector('[data-commit2027-kpi="sold_web_nights"]').textContent.includes('148'));
  assert.ok(host.querySelector('[data-commit2027-kpi="sold_sheet_nights"]').textContent.includes('146'));
  assert.ok(host.querySelector('[data-commit2027-kpi="sold_web_revenue"]').textContent.includes('377,33'));
  assert.ok(host.querySelector('[data-commit2027-kpi="sold_sheet_revenue"]').textContent.includes('377,87'));

  const tbl = host.querySelector('[data-commit2027-v3-table="true"]');
  assert.ok(tbl);
  const prcRow = tbl.querySelector('[data-commit2027-row="PRC"]');
  assert.ok(prcRow.textContent.includes('KS012'));
  assert.equal(prcRow.textContent.includes('PRC'), false, 'Legacy code PRC MUST NOT be shown on V3 UI');
  assert.equal(prcRow.querySelector('[data-commit2027-rem-web]').textContent.trim(), '955');
  assert.equal(prcRow.querySelector('[data-commit2027-rem-sheet]').textContent.trim(), '957');
  assert.equal(prcRow.querySelector('[data-commit2027-variance]').textContent.trim(), '+2');
  assert.equal(prcRow.querySelector('[data-commit2027-action="view-detail"]').textContent.trim(), 'Chi tiết >');

  // Strict UI copy hygiene: 0 "minh họa", 0 "Xem lịch", 0 "Xem lệch"
  const fullTextLower = host.textContent.toLowerCase();
  assert.equal(fullTextLower.includes('minh họa'), false, 'MUST contain 0 occurrences of "minh họa"');
  assert.equal(fullTextLower.includes('xem lịch'), false, 'MUST NOT show "Xem lịch" button');
  assert.equal(fullTextLower.includes('xem lệch'), false, 'MUST NOT show "Xem lệch" button');

  // 2) Mobile M03-02 unified 1-block overview & 2-row Web/Sheet cards
  const mobOv = host.querySelector('[data-commit2027-kpis-mobile="true"]');
  assert.ok(mobOv.textContent.includes('Commit / Mua'));
  assert.ok(mobOv.textContent.includes('Đã bán Web'));
  assert.ok(mobOv.textContent.includes('Đã bán Sheet'));
  const mobCardPrc = host.querySelector('[data-commit2027-mobile-card="PRC"]');
  assert.ok(mobCardPrc.querySelector('[data-commit2027-mobile-dual-source="true"]').textContent.includes('Web'));
  assert.ok(mobCardPrc.querySelector('[data-commit2027-mobile-dual-source="true"]').textContent.includes('Sheet'));
  assert.ok(mobCardPrc.textContent.includes('955'));
  assert.ok(mobCardPrc.textContent.includes('957'));

  // 3) Detail Reconciliation M03-03: Chỉ đơn lệch | Tất cả đơn + 2 sources + link Mở file Theo dõi Commit 2027
  prcRow.querySelector('[data-commit2027-action="view-detail"]').click();
  const detail = host.querySelector('[data-commit2027-detail-modal="true"]');
  assert.ok(detail);
  assert.ok(detail.querySelector('[data-commit2027-reconcile-filter="diff"]').textContent.includes('Chỉ đơn lệch (1)'));
  assert.ok(detail.querySelector('[data-commit2027-reconcile-filter="all"]').textContent.includes('Tất cả đơn (2)'));
  assert.ok(detail.querySelector('[data-commit2027-reconcile-order="TIMESBK00127"]'), 'Default diff filter shows unmatched order TIMESBK00127');
  assert.equal(detail.querySelector('[data-commit2027-reconcile-order="TIMESBK00227"]'), null);

  detail.querySelector('[data-commit2027-reconcile-filter="all"]').click();
  assert.ok(host.querySelector('[data-commit2027-reconcile-order="TIMESBK00227"]'), 'All filter shows both orders');

  const srcBox = host.querySelector('[data-commit2027-detail-sources="true"]');
  assert.ok(srcBox.textContent.includes('Đơn hàng hệ thống'));
  assert.ok(srcBox.textContent.includes('Xác nhận NCC'));
  const sheetCta = host.querySelector('[data-commit2027-action="open-commit-sheet"]');
  assert.ok(sheetCta.textContent.includes('Mở file Theo dõi Commit 2027'));
  assert.ok(sheetCta.href.includes(COMMIT_2027_SHEET_ID));

  // Close Detail & Open Preview 24 NCC modal as Founder -> Approve mapping
  host.querySelector('[data-commit2027-action="close-detail"]').click();
  host.querySelector('[data-commit2027-action="open-mapping-preview"]').click();
  const prevModal = host.querySelector('[data-commit2027-preview-modal="true"]');
  assert.ok(prevModal);
  assert.ok(prevModal.textContent.includes('Tổng: 24 hồ sơ'));
  assert.ok(prevModal.textContent.includes('Mã lệch: 2'));
  assert.ok(prevModal.textContent.includes('Ô trống: 6'));
  prevModal.querySelector('[data-commit2027-action="approve-mapping-preview"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(approvedPayloads.length, 1);
  assert.equal(approvedPayloads[0].approvals[0].supplierCode, 'KS0414');

  // 4) Sales RBAC on UI: NO "Đối chiếu 24 NCC" button, NO "Mốc chỉ tiêu" tab
  render(
    { isSales: true, staffRole: 'sales' },
    { ...board, canViewPerformanceAndMilestones: false, canMapProduct: false, canApproveMapping: false }
  );
  assert.equal(host.querySelector('[data-commit2027-action="open-mapping-preview"]'), null, 'Sales MUST NOT see Preview 24 NCC button');
  assert.equal(host.querySelector('[data-commit2027-tab="milestones"]'), null, 'Sales MUST NOT see Mốc chỉ tiêu tab');
}));

test('v6.11.12 [M03-HYGIENE] Zero Unicode Emoji, Zero External CDN, Zero "minh họa" copy across all 3 owned source files', () => {
  for (const rel of [
    'functions/_lib/commit2027Engine.js',
    'functions/api/ops-suppliers.js',
    'src/views/ops/OpsCommit2027View.js'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero Emoji in ${rel}`);
    assert.equal(/https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i.test(src), false, `Zero CDN in ${rel}`);
  }
  const viewSrc = readRepo('src/views/ops/OpsCommit2027View.js');
  assert.equal(/minh họa/i.test(viewSrc), false, 'OpsCommit2027View.js must not contain "minh họa" in live UI');
});
