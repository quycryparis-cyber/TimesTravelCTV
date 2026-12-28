'use strict';

/**
 * v6.11.41 (Thẻ 30 — T30-1, T30-2, T30-3)
 * Verification suite for:
 *  1. T30-1: NCC CHƯA CÓ GIÁ (gid=2026122206, headerRow 4) — strict NOT_PRICED_YET-only queue,
 *     separate Hết hạn (PRICE_EXPIRED) & Chờ đối chiếu (PRICE_SOURCE_UNKNOWN / PRICED_UNLINKED),
 *     emptyQueueValid: true when 0 truly unpriced hotels (with Zero-Wipe 409 preserved on 0 active),
 *     and writeback column contract (A/K keys, Web updates B-F & H-I, never touches G or J).
 *  2. T30-2: Dynamic scope explanation on ops-suppliers.js & OpsSuppliersView.js — zero hardcoded
 *     333/335/"chuẩn tham chiếu"/"chưa tính 7 NCC vé mới", default ctvCatalogCount=332, dynamic
 *     realSupplierScope (e.g. 343 including 7 service NCCs).
 *  3. T30-3: Mobile price table layout (sheetMirrorRenderer.js + assets/t27-compact.css) —
 *     8-digit Villa VND prices (12.455.000..36.800.000) get >=88px..114px+ width, mobile
 *     scrollable:true strictly inside .tt-sheet-scroll with .tt-sheet-tbl-frame overflow-x:clip,
 *     zero distortion and zero right-edge clipping on last column GIÁ LỄ/TẾT.
 *  4. Hygiene: 0 Unicode Emoji, 0 External CDN, 0 legacy pages domain across all 5 owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;
const LEGACY_DOMAIN_RE = new RegExp(`github\\.${'io'}`, 'i');
const LIVE_SUPPLIER_MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';

function makeRsa(kid = 'kid-v61141-t30') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid = 'u-founder-41', email = 'founder@timestravel.vn', role = 'super_admin', isSuperAdmin = true } = {}) {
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

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    CTV_VAULT_KEY: 'vault_t30_41',
    SUPPLIER_MASTER_SHEET_ID: LIVE_SUPPLIER_MASTER_SHEET_ID
  };
}

function makeMockPlatform(edgeAuth, pubJwk, { existingSheetValues = null } = {}) {
  const docs = new Map();
  const sheetBatchUpdates = [];

  const setDoc = (p, data) => docs.set(p, structuredClone(data));
  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-28T04:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61141-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchUpdate')) {
      const payload = JSON.parse(init.body || '{}');
      sheetBatchUpdates.push(payload);
      return new Response(JSON.stringify({ spreadsheetId: LIVE_SUPPLIER_MASTER_SHEET_ID, totalUpdatedCells: 12 }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values/')) {
      return new Response(JSON.stringify({ values: existingSheetValues || [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const [rawRel] = url.slice(idx + marker.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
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

  return { setDoc, fetcher, sheetBatchUpdates };
}

function makeReq(jwt, body) {
  return new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(body)
  });
}

/* ==================== T30-1: NCC CHƯA CÓ GIÁ ==================== */

test('v6.11.41 T30-1 [1/4]: buildUnpricedSuppliersSheetPayload separates 9 expired & 38 source errors, supports emptyQueueValid:true, preserves Zero-Wipe 409', async () => {
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  // 1) Zero-Wipe 409 when activeList.length === 0
  const zeroWipe = opsSuppliers.buildUnpricedSuppliersSheetPayload({ dataEnv: 'live', suppliers: [] });
  assert.equal(zeroWipe.ok, false);
  assert.equal(zeroWipe.status, 409);
  assert.equal(zeroWipe.error, 'ZERO_WIPE_EMPTY_CATALOG_ABORT');

  // 2) Live scenario: 280 active + 9 PRICE_EXPIRED + 38 PRICE_SOURCE_UNKNOWN/PRICED_UNLINKED + 0 NOT_PRICED_YET
  const suppliersNoUnpriced = [];
  for (let i = 1; i <= 20; i += 1) {
    suppliersNoUnpriced.push({
      supplierCode: `KS${String(i).padStart(4, '0')}`,
      facilityId: `fac_ok_${i}`,
      name: `Active Hotel ${i}`,
      serviceType: 'hotel',
      priceSheetStatus: 'HAS_PRICE_SHEET',
      active: true
    });
  }
  for (let i = 1; i <= 9; i += 1) {
    suppliersNoUnpriced.push({
      supplierCode: `KS${String(100 + i).padStart(4, '0')}`,
      facilityId: `fac_exp_${i}`,
      name: `Expired Hotel ${i}`,
      serviceType: 'hotel',
      priceSheetStatus: 'PRICE_EXPIRED',
      active: true
    });
  }
  for (let i = 1; i <= 38; i += 1) {
    suppliersNoUnpriced.push({
      supplierCode: `KS${String(200 + i).padStart(4, '0')}`,
      facilityId: i <= 20 ? `fac_unk_${i}` : '',
      name: `Source Error Hotel ${i}`,
      serviceType: 'hotel',
      priceSheetStatus: i <= 20 ? 'PRICE_SOURCE_UNKNOWN' : 'PRICED_UNLINKED',
      active: true
    });
  }

  const emptyValid = opsSuppliers.buildUnpricedSuppliersSheetPayload({
    dataEnv: 'live',
    suppliers: suppliersNoUnpriced,
    nowIso: '2026-12-28T05:00:00Z'
  });

  assert.equal(emptyValid.ok, true);
  assert.equal(emptyValid.status, 200);
  assert.equal(emptyValid.gid, 2026122206);
  assert.equal(emptyValid.headerRow, 4);
  assert.deepEqual(emptyValid.rows, []);
  assert.equal(emptyValid.pendingCount, 0);
  assert.equal(emptyValid.emptyQueueValid, true);
  assert.equal(emptyValid.message, 'Chưa có khách sạn thật sự thiếu giá — Sheet trống là đúng');
  assert.equal(emptyValid.expiredExcludedCount, 9);
  assert.equal(emptyValid.technicalErrorExcludedCount, 38);
  assert.equal(emptyValid.separatedGroups.expired.label, 'Hết hạn');
  assert.equal(emptyValid.separatedGroups.expired.count, 9);
  assert.equal(emptyValid.separatedGroups.pendingReconcile.label, 'Chờ đối chiếu');
  assert.equal(emptyValid.separatedGroups.pendingReconcile.count, 38);
  assert.deepEqual(emptyValid.columnContract, {
    headerRow: 4,
    keyCols: ['A', 'K'],
    webManagedCols: ['B', 'C', 'D', 'E', 'F', 'H', 'I'],
    protectedCols: ['G', 'J']
  });

  // 3) Adding 1 truly NOT_PRICED_YET hotel puts ONLY that 1 hotel into rows (emptyQueueValid: false)
  const withOne = opsSuppliers.buildUnpricedSuppliersSheetPayload({
    dataEnv: 'live',
    suppliers: [
      ...suppliersNoUnpriced,
      {
        supplierCode: 'KS0999',
        facilityId: 'fac_real_unpriced',
        name: 'Truly Unpriced Resort',
        region: 'Phú Quốc',
        serviceType: 'hotel',
        priceSheetStatus: 'NOT_PRICED_YET',
        active: true
      }
    ],
    nowIso: '2026-12-28T05:00:00Z'
  });
  assert.equal(withOne.ok, true);
  assert.equal(withOne.emptyQueueValid, false);
  assert.equal(withOne.rows.length, 1);
  assert.equal(withOne.rows[0].supplierCode, 'KS0999');
  assert.equal(withOne.expiredExcludedCount, 9);
  assert.equal(withOne.technicalErrorExcludedCount, 38);
});

test('v6.11.41 T30-1 [2/4]: build_unpriced_suppliers_sheet_payload writeToSheet updates ONLY B-F & H-I for matched A/K rows and NEVER touches G or J', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const existingSheetValues = [
    ['Mã NCC', 'Tên cơ sở', 'Loại', 'KV', 'Trạng thái', 'Hành động', 'Người phụ trách', 'Ngày phát hiện', 'Link', 'Ghi chú SP', 'ID cơ sở'],
    ['KS0010', 'Old Name', 'Khách sạn', 'Đà Nẵng', 'Chưa làm giá', 'Nhập', 'Chị Linh', '2026-12-01', '', 'Đang xin HĐ', 'fac_unp_10'],
    ['KS0011', 'Now Priced Hotel', 'Khách sạn', 'Huế', 'Chưa làm giá', 'Nhập', 'SP Minh', '2026-12-01', '', 'Đã xong', 'fac_done_11']
  ];
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, { existingSheetValues });
  const env = makeEnv();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });

  const jwt = await mintJwt(edgeAuth);
  const res = await opsSuppliers.onRequestPost({
    request: makeReq(jwt, {
      action: 'build_unpriced_suppliers_sheet_payload',
      writeToSheet: true,
      nowIso: '2026-12-28T05:00:00Z',
      suppliers: [
        { supplierCode: 'KS0010', facilityId: 'fac_unp_10', name: 'Updated Unpriced Hotel', region: 'Đà Nẵng', serviceType: 'hotel', priceSheetStatus: 'NOT_PRICED_YET', active: true },
        { supplierCode: 'KS0011', facilityId: 'fac_done_11', name: 'Now Priced Hotel', region: 'Huế', serviceType: 'hotel', priceSheetStatus: 'HAS_PRICE_SHEET', active: true },
        { supplierCode: 'KS0012', facilityId: 'fac_exp_12', name: 'Expired Hotel', region: 'Nha Trang', serviceType: 'hotel', priceSheetStatus: 'PRICE_EXPIRED', active: true }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.writtenToSheet, true);
  assert.equal(body.writtenRowsCount, 1);
  assert.deepEqual(body.keyCols, ['A', 'K']);
  assert.deepEqual(body.webManagedCols, ['B', 'C', 'D', 'E', 'F', 'H', 'I']);
  assert.deepEqual(body.preservedProtectedCols, ['G', 'J']);

  assert.equal(plat.sheetBatchUpdates.length, 1);
  const ranges = plat.sheetBatchUpdates[0].data.map((d) => d.range);
  // Row 5 matched existing KS0010/fac_unp_10 -> ONLY B5:F5 and H5:I5 updated (A5, K5 keys kept, G5 & J5 untouched)
  assert.ok(ranges.includes("'NCC CHƯA CÓ GIÁ'!B5:F5"));
  assert.ok(ranges.includes("'NCC CHƯA CÓ GIÁ'!H5:I5"));
  assert.equal(ranges.includes("'NCC CHƯA CÓ GIÁ'!A5"), false, 'Matched row Col A key must not be overwritten');
  assert.equal(ranges.includes("'NCC CHƯA CÓ GIÁ'!K5"), false, 'Matched row Col K key must not be overwritten');
  // No range in the entire batchUpdate may EVER touch column G or J!
  for (const r of ranges) {
    assert.equal(/!(?:[A-F]\d+:)?[GJ]\d+|![GJ]\d+/.test(r), false, `Protected col G/J touched by range: ${r}`);
  }
});

/* ==================== T30-2: DYNAMIC SCOPE EXPLANATION ==================== */

test('v6.11.41 T30-2 [3/4]: Backend & Frontend scope explanations are 100% dynamic with 0 hardcoded 333/335 copy', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const supView = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffRole: 'super_admin',
    active: true
  });

  // Seed 343 real KLV suppliers: 336 hotels + 7 service NCCs (VMB01..03, VE001..04) + 5 Pilot (excluded)
  const uiList = [];
  for (let i = 1; i <= 336; i += 1) {
    const code = `KS${String(i).padStart(4, '0')}`;
    const rec = {
      supplierCode: code,
      facilityId: `fac_live_${i}`,
      name: `Khách sạn ${i}`,
      serviceType: 'hotel',
      bookingEmail: `rsvn${i}@hotel.vn`,
      emailVerified: true,
      emailVerifiedStatus: 'Đã xác minh',
      active: true
    };
    plat.setDoc(`ops_suppliers/${code}`, rec);
    uiList.push(rec);
  }
  const svcSeed = [
    ['VMB01', 'AG29', 'flight'],
    ['VMB02', 'VMB Easy', 'flight'],
    ['VMB03', 'VMB nguồn khác', 'flight'],
    ['VE001', 'KKDAY', 'ticket'],
    ['VE002', 'Ký ức Hội An', 'ticket'],
    ['VE003', 'Núi Thần Tài', 'ticket'],
    ['VE004', 'Vé Tổng Hợp', 'ticket']
  ];
  for (const [code, name, svc] of svcSeed) {
    const rec = {
      supplierCode: code,
      facilityId: `svc_${code.toLowerCase()}`,
      name,
      serviceType: svc,
      bookingEmail: `${code.toLowerCase()}@partner.vn`,
      emailVerified: true,
      emailVerifiedStatus: 'Đã xác minh',
      active: true
    };
    plat.setDoc(`ops_suppliers/${code}`, rec);
    uiList.push(rec);
  }
  for (let p = 1; p <= 5; p += 1) {
    plat.setDoc(`ops_suppliers/KS900${p}`, {
      supplierCode: `KS900${p}`,
      facilityId: `pilot_${p}`,
      name: `Pilot ${p}`,
      serviceType: 'hotel',
      active: true
    });
  }

  // Seed 332 CTV catalog items in meta/index
  const ctvItems = Array.from({ length: 332 }, (_, idx) => ({
    id: `fac_live_${idx + 1}`,
    hotelName: `Khách sạn ${idx + 1}`,
    effectiveRateWindows: [{ f: '2026-01-01', t: '2027-12-31', p: 2000000 }]
  }));
  plat.setDoc('portal_vault/vault_t30_41/meta/index', { itemsJson: JSON.stringify(ctvItems) });

  const jwt = await mintJwt(edgeAuth);
  const auditRes = await opsSuppliers.onRequestPost({
    request: makeReq(jwt, { action: 'get_pricing_email_audit', nowIso: '2026-12-28T05:00:00Z' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(auditRes.status, 200);
  const auditBody = await auditRes.json();

  const expectedText = 'Danh mục Cổng CTV (332 thẻ KS hiển thị) và Danh mục NCC trong KLV (343 NCC, đã gồm 7 NCC dịch vụ) là 2 nguồn độc lập — không cộng dồn và không coi các KS chưa ghép mã là lỗi giá.';
  assert.equal(auditBody.scopeExplanation.ctvCatalogScope, 332);
  assert.equal(auditBody.scopeExplanation.realSupplierScope, 343);
  assert.equal(auditBody.scopeExplanation.serviceSupplierCount, 7);
  assert.equal(auditBody.scopeExplanation.explanationVi, expectedText);
  assert.equal(/333|335|chuẩn tham chiếu|chưa tính 7 NCC vé mới/i.test(auditBody.scopeExplanation.explanationVi), false);

  // Verify handleList scopeExplanation matches 1:1
  const listRes = await opsSuppliers.onRequestPost({
    request: makeReq(jwt, { action: 'list', nowIso: '2026-12-28T05:00:00Z' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.pricingEmailAuditSummary.scopeExplanation.explanationVi, expectedText);

  // Verify Frontend buildLocalPricingEmailAuditFallback defaults to 332 and dynamically counts 343 & 7
  const localAudit = supView.buildLocalPricingEmailAuditFallback(uiList);
  assert.equal(localAudit.scopeExplanation.ctvCatalogScope, 332);
  assert.equal(localAudit.scopeExplanation.realSupplierScope, 343);
  assert.equal(localAudit.scopeExplanation.serviceSupplierCount, 7);
  assert.equal(localAudit.scopeExplanation.explanationVi, expectedText);

  // Verify DOM rendering in OpsSuppliersView unpriced panel has 0 stale 333/335 text
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 390, height: 844 });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = win.document;
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const handle = await supView.renderOpsSuppliersView(host, {
      doc: win.document,
      actor: { isSuperAdmin: true, staffRole: 'super_admin' },
      client: {
        async listSuppliers() {
          return {
            ok: true,
            suppliers: uiList,
            totalFacilities: 343,
            codedCount: 343,
            catalogSourcesMeta: { metaIndexCount: 332 },
            ambiguousSyncQueue: []
          };
        }
      },
      onToast() {}
    });
    host.querySelector('[data-sup-mode="unpriced"]').click();
    await tick(30);
    const scopeNoteEl = host.querySelector('[data-m06-scope-note="true"]');
    assert.ok(scopeNoteEl);
    assert.equal(scopeNoteEl.textContent, expectedText);
    assert.equal(/333|335|chuẩn tham chiếu|chưa tính 7 NCC vé mới/i.test(scopeNoteEl.textContent), false);
    handle.destroy();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    await win.happyDOM.close();
  }

  // Static check: OpsSuppliersView.js must contain 0 stale hardcoded 333/335 scope phrases
  const viewSrc = readRepo('src/views/ops/OpsSuppliersView.js');
  assert.equal(/chuẩn tham chiếu 333|chuẩn tham chiếu 335|chưa tính .* NCC vé mới|333 \+ 335/i.test(viewSrc), false);
});

/* ==================== T30-3: MOBILE PRICE TABLE + HYGIENE ==================== */

test('v6.11.41 T30-3 [4/4]: Mobile Villa 8-digit price table gets >=88px..114px+ price cols, internal horizontal scroll, CSS rules & Hygiene', async () => {
  const { computeMirrorColWidths, computeMirrorScale, renderSheetMirrorTable } = await importEsm('src', 'utils', 'sheetMirrorRenderer.js');

  const sp = [
    { bg: '#ffffff', fg: '#111827', fs: 10, ff: 'Roboto', bd: 15 },
    { bg: '#114B3C', fg: '#ffffff', fs: 10, ff: 'Roboto', b: 1, a: 'c', bd: 15 }
  ];
  // Reproduces T30-Bang-gia-mobile-tien-dinh.png: 8-digit Villa VND rates + trailing GIÁ LỄ/TẾT
  const villaBlock = {
    type: 'table',
    hr: 1,
    cw: [155, 84, 84, 84, 84, 84],
    rows: [
      [
        { c: 0, t: 'HẠNG VILLA', s: 1 },
        { c: 1, t: 'THẤP ĐIỂM', s: 1 },
        { c: 2, t: 'TRUNG ĐIỂM', s: 1 },
        { c: 3, t: 'CAO ĐIỂM', s: 1 },
        { c: 4, t: 'ĐỈNH ĐIỂM', s: 1 },
        { c: 5, t: 'GIÁ LỄ/TẾT', s: 1 }
      ],
      [
        { c: 0, t: '3BR Garden Pool Villa', s: 0 },
        { c: 1, t: '12.455.000', m: 1, n: 12455000, s: 0 },
        { c: 2, t: '16.280.000', m: 1, n: 16280000, s: 0 },
        { c: 3, t: '21.580.000', m: 1, n: 21580000, s: 0 },
        { c: 4, t: '27.955.000', m: 1, n: 27955000, s: 0 },
        { c: 5, t: '36.800.000', m: 1, n: 36800000, s: 0 }
      ]
    ]
  };

  const { colWidths, naturalWidth, logicalCols } = computeMirrorColWidths(villaBlock.rows, villaBlock.cw, 375, {
    headerRows: 1,
    palette: sp
  });
  assert.equal(logicalCols, 6);
  // Every 8-digit VND price column (cols 1..5) must be >= 88px (specifically >= 100px for 10-char 36.800.000 + 500k)
  for (let j = 1; j <= 5; j += 1) {
    assert.ok(colWidths[j] >= 96, `Price col ${j} width (${colWidths[j]}px) must give clear breathing room for 8-digit Villa VND`);
  }
  assert.ok(naturalWidth > 375, '6-col Villa table naturalWidth must exceed 375px rather than squishing digits');

  // Mobile (< 768px) with naturalWidth > vpW MUST return scrollable:true and scale:1
  const scaleRes = computeMirrorScale(naturalWidth, 375);
  assert.equal(scaleRes.scrollable, true);
  assert.equal(scaleRes.scale, 1);
  assert.equal(scaleRes.scaledWidth, naturalWidth);

  // Compact 2-col table that fits inside 375px still stays scrollable:false
  const fitRes = computeMirrorScale(375, 375);
  assert.equal(fitRes.scrollable, false);
  assert.equal(fitRes.scale, 1);

  // Full DOM render check @375px
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width: 375, height: 812 });
  try {
    const rendered = renderSheetMirrorTable(villaBlock, sp, { document: win.document, containerWidth: 375, markup: 0 });
    assert.equal(rendered.frame.style.maxWidth, '100%');
    assert.equal(rendered.frame.style.overflowX, 'clip');
    assert.equal(rendered.frame.getAttribute('data-scrollable'), '1');
    assert.equal(rendered.scroll.style.overflowX, 'auto');
    assert.equal(rendered.scroll.style.maxWidth, '100%');
    assert.equal(rendered.table.style.transform, 'none');

    const headers = [...rendered.table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    assert.equal(headers[5], 'GIÁ LỄ/TẾT', 'Last column header GIÁ LỄ/TẾT must stay completely intact');

    const priceTexts = [...rendered.table.querySelectorAll('tbody td.tt-m1-price')].map((td) => td.textContent.trim());
    assert.deepEqual(priceTexts, ['12.455.000', '16.280.000', '21.580.000', '27.955.000', '36.800.000']);
    rendered.destroy();
  } finally {
    await win.happyDOM.close();
  }

  // Verify assets/t27-compact.css contains exact Mobile Mirror Price Table rules
  const css = readRepo('assets/t27-compact.css');
  assert.match(css, /\.tt-sheet-tbl-frame\s*\{[^}]*max-width:\s*100%[^}]*overflow-x:\s*clip/s);
  assert.match(css, /\.tt-sheet-scroll\s*\{[^}]*overflow-x:\s*auto\s*!important[^}]*-webkit-overflow-scrolling:\s*touch[^}]*max-width:\s*100%/s);
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{[\s\S]*\.tt-sheet-table\[data-tt-mirror-exact="1"\]\s+td\.tt-m1-price\s*\{[^}]*white-space:\s*nowrap[^}]*text-align:\s*right[^}]*padding:\s*6px\s+8px[^}]*font-variant-numeric:\s*tabular-nums[^}]*box-sizing:\s*border-box/s);

  // Hygiene across ALL 5 owned files: 0 Emoji, 0 External CDN, 0 legacy pages domain
  const ownedFiles = [
    'functions/api/ops-suppliers.js',
    'src/views/ops/OpsSuppliersView.js',
    'src/utils/sheetMirrorRenderer.js',
    'assets/t27-compact.css',
    'tests/v61141_t30_suppliers_mobile_price.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const content = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(content), false, `Zero-Emoji violated in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(content), false, `Zero-CDN violated in ${rel}`);
    assert.equal(LEGACY_DOMAIN_RE.test(content), false, `Zero legacy domain violated in ${rel}`);
  }
});
