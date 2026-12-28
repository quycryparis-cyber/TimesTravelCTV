'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

function makeRsa(kid = 'kid-v61118-netv4') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v61118-netv4-shared');

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false, isStaff = true }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      isStaff,
      ctvApproved: true,
      approvalStatus: 'APPROVED',
      iat: now - 5,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;
  let commitCount = 0;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCollection = (col) => {
    const out = [];
    const pref = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pref) && !k.slice(pref.length).includes('/')) {
        out.push({ id: k.slice(pref.length), data: structuredClone(v) });
      }
    }
    return out;
  };
  const getCommitCount = () => commitCount;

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
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-netv4-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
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
      commitCount += 1;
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
    return new Response(JSON.stringify({ error: `UNHANDLED_${url}` }), { status: 500 });
  }

  return { docs, setDoc, getDoc, listCollection, getCommitCount, fetcher };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

function make9HotelRateLines() {
  return [
    // 4 separate Deluxe lines (Low weekday, Low weekend, Peak weekday, Peak weekend)
    {
      productId: 'RM_DELUXE',
      rateLineId: 'DLX_LOW_WD_2027',
      roomName: 'Deluxe Ocean',
      bedConfig: 'Double/Twin',
      standardGuests: '2 NL',
      programName: 'HĐ 2027',
      seasonLabel: 'Thấp điểm',
      dayType: 'weekday',
      marketCondition: 'Nội địa',
      validFrom: '2027-01-01',
      validTo: '2027-04-30',
      unit: 'phòng/đêm',
      ctvPriceVnd: 2200000,
      netVnd: 1850000
    },
    {
      productId: 'RM_DELUXE',
      rateLineId: 'DLX_LOW_WE_2027',
      roomName: 'Deluxe Ocean',
      bedConfig: 'Double/Twin',
      standardGuests: '2 NL',
      programName: 'HĐ 2027',
      seasonLabel: 'Thấp điểm',
      dayType: 'weekend',
      marketCondition: 'Nội địa',
      validFrom: '2027-01-01',
      validTo: '2027-04-30',
      unit: 'phòng/đêm',
      ctvPriceVnd: 2700000,
      netVnd: 2400000
    },
    {
      productId: 'RM_DELUXE',
      rateLineId: 'DLX_PEAK_WD_2027',
      roomName: 'Deluxe Ocean',
      bedConfig: 'Double/Twin',
      standardGuests: '2 NL',
      programName: 'HĐ 2027',
      seasonLabel: 'Cao điểm',
      dayType: 'weekday',
      marketCondition: 'Nội địa',
      validFrom: '2027-05-01',
      validTo: '2027-08-31',
      unit: 'phòng/đêm',
      ctvPriceVnd: 3000000,
      netVnd: 2600000
    },
    {
      productId: 'RM_DELUXE',
      rateLineId: 'DLX_PEAK_WE_2027',
      roomName: 'Deluxe Ocean',
      bedConfig: 'Double/Twin',
      standardGuests: '2 NL',
      programName: 'HĐ 2027',
      seasonLabel: 'Cao điểm',
      dayType: 'weekend',
      marketCondition: 'Nội địa',
      validFrom: '2027-05-01',
      validTo: '2027-08-31',
      unit: 'phòng/đêm',
      ctvPriceVnd: 3500000,
      netVnd: 3100000
    },
    // 5: Holiday / Lễ Tết
    {
      productId: 'RM_DELUXE',
      rateLineId: 'DLX_HOL_2027',
      roomName: 'Deluxe Ocean',
      bedConfig: 'Double/Twin',
      standardGuests: '2 NL',
      programName: 'HĐ 2027',
      seasonLabel: 'Lễ Tết',
      dayType: 'holiday',
      marketCondition: 'Nội địa',
      validFrom: '2027-04-30',
      validTo: '2027-05-03',
      unit: 'phòng/đêm',
      ctvPriceVnd: 4200000,
      netVnd: 3750000
    },
    // 6: Promo program on same Deluxe room (higher than HĐ to test lowest-program preference & alternativePrograms)
    {
      productId: 'RM_DELUXE',
      rateLineId: 'DLX_PROMO_ALL_2027',
      roomName: 'Deluxe Ocean',
      bedConfig: 'Double/Twin',
      standardGuests: '2 NL',
      programName: 'Promo Summer',
      seasonLabel: 'Thấp điểm',
      dayType: 'all',
      marketCondition: 'Nội địa',
      validFrom: '2027-01-01',
      validTo: '2027-04-30',
      unit: 'phòng/đêm',
      ctvPriceVnd: 2550000,
      netVnd: 2250000
    },
    // 7: Suite room only valid on Feb 19 (NOT covering Feb 20 -> must be excluded for 19-21/02/2027!)
    {
      productId: 'RM_SUITE',
      rateLineId: 'STE_SHORT_2027',
      roomName: 'Ocean Suite',
      bedConfig: 'King',
      standardGuests: '2 NL',
      programName: 'HĐ 2027',
      seasonLabel: 'Thấp điểm',
      dayType: 'all',
      marketCondition: 'Nội địa',
      validFrom: '2027-02-01',
      validTo: '2027-02-19',
      unit: 'phòng/đêm',
      ctvPriceVnd: 5000000,
      netVnd: 4300000
    },
    // 8: Extra bed surcharge
    {
      productId: 'SC_EXTRA_BED',
      rateLineId: 'SC_EB_2027',
      lineKind: 'extra_bed',
      isSurcharge: true,
      productName: 'Phụ thu giường phụ',
      programName: 'Phụ thu',
      marketCondition: 'Nội địa',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'giường/đêm',
      ctvPriceVnd: 950000,
      netVnd: 800000
    },
    // 9: Child surcharge
    {
      productId: 'SC_CHILD',
      rateLineId: 'SC_CH_6_11_2027',
      lineKind: 'child_surcharge',
      isSurcharge: true,
      productName: 'Phụ thu trẻ em 6–11 tuổi',
      programName: 'Phụ thu',
      marketCondition: 'Nội địa',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'trẻ/đêm',
      ctvPriceVnd: 450000,
      netVnd: 350000
    },
    // Gala Dinner line -> MUST stay note only, NOT exported as room rate line or added into room total!
    {
      productId: 'GALA_2027',
      rateLineId: 'GALA_NYE_2027',
      isGala: true,
      productName: 'Gala Dinner 31/12/2027',
      galaNote: 'Bắt buộc Gala Dinner 31/12 (2.500.000đ/NL, không cộng vào giá phòng)',
      validFrom: '2027-12-31',
      validTo: '2027-12-31',
      ctvPriceVnd: 2500000,
      netVnd: 2100000
    },
    // Expired 2026 rate line -> MUST NOT default into 2027!
    {
      productId: 'RM_DELUXE',
      rateLineId: 'DLX_EXPIRED_2026',
      roomName: 'Deluxe Ocean',
      bedConfig: 'Double/Twin',
      programName: 'HĐ 2026',
      seasonLabel: 'Cũ 2026',
      dayType: 'all',
      marketCondition: 'Nội địa',
      validFrom: '2026-01-01',
      validTo: '2026-12-31',
      unit: 'phòng/đêm',
      ctvPriceVnd: 1900000,
      netVnd: 1600000
    }
  ];
}

function makeKkdayTicketLines() {
  return [
    // VinWonders Phú Quốc (>=140cm, 100-<140cm, >=60 tuổi)
    {
      supplierCode: 'KKDAY',
      attractionId: 'vinwonders-phu-quoc',
      attractionName: 'VinWonders Phú Quốc',
      productId: 'VWPQ_FULL_DAY',
      ticketName: 'Vé vào cổng VinWonders Phú Quốc',
      rateLineId: 'KK_VWPQ_ADULT_2027',
      sourceFamily: 'VINWONDERS',
      audienceKey: 'adult',
      audienceVariant: '>=140cm',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'vé',
      ctvPriceVnd: 850000,
      netVnd: 720000
    },
    {
      supplierCode: 'KKDAY',
      attractionId: 'vinwonders-phu-quoc',
      attractionName: 'VinWonders Phú Quốc',
      productId: 'VWPQ_FULL_DAY',
      ticketName: 'Vé vào cổng VinWonders Phú Quốc',
      rateLineId: 'KK_VWPQ_CHILD_2027',
      sourceFamily: 'VINWONDERS',
      audienceKey: 'child',
      audienceVariant: '100-<140cm',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'vé',
      ctvPriceVnd: 650000,
      netVnd: 550000
    },
    {
      supplierCode: 'KKDAY',
      attractionId: 'vinwonders-phu-quoc',
      attractionName: 'VinWonders Phú Quốc',
      productId: 'VWPQ_FULL_DAY',
      ticketName: 'Vé vào cổng VinWonders Phú Quốc',
      rateLineId: 'KK_VWPQ_SENIOR_2027',
      sourceFamily: 'VINWONDERS',
      audienceKey: 'senior',
      audienceVariant: '>=60 tuổi',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'vé',
      ctvPriceVnd: 650000,
      netVnd: null // Chờ NET
    },
    // Sun World Bà Nà Hills (NL, TE, NCT — NEVER rewrite NCT to TE/EB!)
    {
      supplierCode: 'KKDAY',
      attractionId: 'sunworld-ba-na',
      attractionName: 'Sun World Bà Nà Hills',
      productId: 'SWBN_CABLE',
      ticketName: 'Vé Cáp treo Bà Nà Hills',
      rateLineId: 'KK_SWBN_NL_2027',
      sourceFamily: 'SUNWORLD',
      audienceKey: 'adult',
      audienceVariant: 'NL',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'vé',
      ctvPriceVnd: 900000,
      netVnd: 810000
    },
    {
      supplierCode: 'KKDAY',
      attractionId: 'sunworld-ba-na',
      attractionName: 'Sun World Bà Nà Hills',
      productId: 'SWBN_CABLE',
      ticketName: 'Vé Cáp treo Bà Nà Hills',
      rateLineId: 'KK_SWBN_TE_2027',
      sourceFamily: 'SUNWORLD',
      audienceKey: 'child',
      audienceVariant: 'TE',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'vé',
      ctvPriceVnd: 750000,
      netVnd: 670000
    },
    {
      supplierCode: 'KKDAY',
      attractionId: 'sunworld-ba-na',
      attractionName: 'Sun World Bà Nà Hills',
      productId: 'SWBN_CABLE',
      ticketName: 'Vé Cáp treo Bà Nà Hills',
      rateLineId: 'KK_SWBN_NCT_2027',
      sourceFamily: 'SUNWORLD',
      audienceKey: 'senior',
      audienceVariant: 'NCT',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      unit: 'vé',
      ctvPriceVnd: 750000,
      netVnd: 680000
    },
    // 2026 expired ticket -> must NOT apply in 2027!
    {
      supplierCode: 'KKDAY',
      attractionId: 'sunworld-ba-na',
      attractionName: 'Sun World Bà Nà Hills',
      productId: 'SWBN_OLD_2026',
      ticketName: 'Vé 2026 cũ',
      rateLineId: 'KK_SWBN_OLD_2026',
      sourceFamily: 'SUNWORLD',
      audienceKey: 'adult',
      audienceVariant: 'NL',
      validFrom: '2026-01-01',
      validTo: '2026-12-31',
      unit: 'vé',
      ctvPriceVnd: 800000,
      netVnd: 700000
    }
  ];
}

function seedStandardActorsAndSuppliers(platform) {
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  // Founder
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    name: 'Founder',
    staffRole: 'founder',
    isSuperAdmin: true,
    active: true,
    permissions: { ops_access: true }
  });

  // Product staff WITH K + AX (explicit)
  platform.setDoc('portal_admins/sp_kax@timestravel.vn', {
    email: 'sp_kax@timestravel.vn',
    staffId: 'NV003',
    name: 'SP Co K+AX',
    staffRole: 'product',
    isProduct: true,
    active: true,
    permissions: { ops_access: true, K: true, AX: true }
  });

  // Product staff with 75-col RBAC synced (K + AX pre-evaluated into canEditPriceMapping) & scoped to KKDAY only
  platform.setDoc('portal_admins/sp_scoped@timestravel.vn', {
    email: 'sp_scoped@timestravel.vn',
    staffId: 'NV004',
    name: 'SP Pham Vi KKDAY',
    staffRole: 'product',
    rbacSource: 'phan_quyen_75col_a_bw',
    active: true,
    assignedSupplierCodes: ['KKDAY'],
    permissions: { canLoginKlv: true, canEditPriceMapping: true, assignedSupplierCodes: ['KKDAY'] }
  });

  // Product staff WITHOUT K+AX (only role name + BR!) -> MUST be 403!
  platform.setDoc('portal_admins/sp_br_only@timestravel.vn', {
    email: 'sp_br_only@timestravel.vn',
    staffId: 'NV008',
    name: 'SP Chi Co BR',
    staffRole: 'product',
    isProduct: true,
    active: true,
    permissions: { ops_access: true, ops_suppliers: true, BR: true, canCreateEditSupplier: true }
  });

  // Product staff with ONLY AX (missing K) -> MUST be 403!
  platform.setDoc('portal_admins/sp_ax_no_k@timestravel.vn', {
    email: 'sp_ax_no_k@timestravel.vn',
    staffId: 'NV009',
    name: 'SP Thieu K',
    staffRole: 'product',
    active: true,
    permissions: { ops_access: true, AX: true }
  });

  // Sales staff -> 403 on NET tables, 200 on order_lookup_*
  platform.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    staffId: 'NV010',
    name: 'Sales Staff',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true, canCreateEditOrder: true }
  });

  // KT Thue (accountant_tax) -> 403 on EVERYTHING (0% NET leak!)
  platform.setDoc('portal_admins/ktt@timestravel.vn', {
    email: 'ktt@timestravel.vn',
    staffId: 'NV006',
    name: 'KT Thue',
    staffRole: 'accountant_tax',
    accountingSubrole: 'accountant_tax',
    active: true,
    permissions: { ops_access: true, col_BK: true }
  });

  // Suppliers: Hotel KS0001, Ticket KKDAY, and Payment Service TINGEE
  platform.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    name: 'Furama Resort Đà Nẵng',
    serviceType: 'hotel',
    active: true,
    netSourceLines: make9HotelRateLines()
  });

  platform.setDoc('ops_suppliers/KKDAY', {
    supplierCode: 'KKDAY',
    name: 'KKDAY',
    serviceType: 'ticket',
    active: true,
    netSourceLines: makeKkdayTicketLines()
  });

  platform.setDoc('ops_suppliers/TINGEE', {
    supplierCode: 'TINGEE',
    name: 'Tingee QR Payment',
    serviceType: 'payment_service',
    isPaymentServiceOnly: true,
    active: true
  });
}

async function callSuppliersApi(opsSuppliers, env, platform, jwt, body, nowMs = Date.parse('2026-12-28T03:00:00Z')) {
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
  const res = await opsSuppliers.onRequestPost({
    request: req,
    env,
    fetcher: platform.fetcher,
    nowMs
  });
  const data = await res.json();
  return { status: res.status, data };
}

/* ============================================================================
 * TEST 1: EXPORT PAYLOAD V4 (17 COLS B..R, 9 HOTEL LINES, NO MERGING, NO GALA IN RATE, NO 2026->2027)
 * ============================================================================ */
test('T30-M07 NET-V4 [1/6]: Export payload V4 has exact 17 cols B..R, NET_IMPORT_V4, 9 hotel lines unmerged, filename format', async () => {
  const [edgeAuth, opsSuppliers, engine] = await Promise.all([
    importEsm('functions', '_lib', 'edgeAuth.js'),
    importEsm('functions', 'api', 'ops-suppliers.js'),
    importEsm('functions', '_lib', 'supplierNetV4Engine.js')
  ]);

  assert.equal(engine.NET_IMPORT_V4_SCHEMA, 'NET_IMPORT_V4');
  assert.equal(engine.NET_IMPORT_V4_SHEET_NAME, 'NHAP_NET');
  assert.deepEqual([...engine.NET_IMPORT_V4_IGNORED_TABS], ['VI_DU_VE', 'VI_DU_KS']);
  assert.equal(engine.buildNetV4ExportFilename('KKDAY', 2027), 'KKDAY_NhapNET_2027.xlsx');
  assert.equal(engine.buildNetV4ExportFilename('Furama Resort Đà Nẵng', 2027), 'Furama_Resort_Da_Nang_NhapNET_2027.xlsx');

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  seedStandardActorsAndSuppliers(platform);
  const env = makeEnv();
  const founderJwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });

  const expRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'net_v4_export_payload',
    supplierCode: 'KS0001',
    periodYear: 2027,
    commonSource: 'HD Furama 2027'
  });

  assert.equal(expRes.status, 200);
  assert.equal(expRes.data.ok, true);
  assert.equal(expRes.data.schema, 'NET_IMPORT_V4');
  assert.equal(expRes.data.schemaMarker, 'NET_IMPORT_V4');
  assert.equal(expRes.data.sheetName, 'NHAP_NET');
  assert.deepEqual(expRes.data.ignoredTabs, ['VI_DU_VE', 'VI_DU_KS']);
  assert.equal(expRes.data.headerRow, 6);
  assert.equal(expRes.data.dataStartRow, 7);
  assert.equal(expRes.data.titleCell, 'B2');
  assert.equal(expRes.data.titleValue, 'NHẬP NET – FURAMA RESORT ĐÀ NẴNG');
  assert.equal(expRes.data.sourceCell, 'C3');
  assert.equal(expRes.data.commonSource, 'HD Furama 2027');
  assert.equal(expRes.data.markerCell, 'R3');
  assert.equal(expRes.data.filename, 'Furama_Resort_Da_Nang_NhapNET_2027.xlsx');
  assert.equal(expRes.data.totalColumns, 17);
  assert.deepEqual(expRes.data.visibleColumns, ['B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(expRes.data.hiddenColumns, ['G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R']);

  // Exactly 9 active 2027 rows (4 Deluxe unmerged + Holiday + Promo + Suite + ExtraBed + Child); Gala & 2026 excluded!
  assert.equal(expRes.data.rowCount, 9);
  const lineIds = expRes.data.rows.map((r) => r.rateLineId);
  assert.ok(lineIds.includes('DLX_LOW_WD_2027'));
  assert.ok(lineIds.includes('DLX_LOW_WE_2027'));
  assert.ok(lineIds.includes('DLX_PEAK_WD_2027'));
  assert.ok(lineIds.includes('DLX_PEAK_WE_2027'));
  assert.ok(lineIds.includes('DLX_HOL_2027'));
  assert.ok(lineIds.includes('SC_EB_2027'));
  assert.ok(lineIds.includes('SC_CH_6_11_2027'));
  assert.ok(!lineIds.includes('GALA_NYE_2027'), 'Gala must NOT be exported as room rate line');
  assert.ok(!lineIds.includes('DLX_EXPIRED_2026'), 'Expired 2026 price must NOT default into 2027');

  // Verify each row has 17 cells B..R with exact column positions & galaNote attached
  const firstRow = expRes.data.rows[0];
  assert.equal(firstRow.cellsBtoR.length, 17);
  assert.equal(firstRow.rowNumber, 7);
  assert.equal(firstRow.cellsBtoR[2], 2200000); // D: Giá CTV
  assert.equal(firstRow.cellsBtoR[3], 1850000); // E: NET
  assert.equal(firstRow.cellsBtoR[5], 'KS0001'); // G: Mã NCC
  assert.equal(firstRow.cellsBtoR[7], 'DLX_LOW_WD_2027'); // I: rateLineId
  assert.equal(firstRow.cellsBtoR[13], 'VND'); // O: currency
  assert.equal(firstRow.cellsBtoR[15], 1); // Q: rowVersion
  assert.equal(firstRow.cellsBtoR[16], expRes.data.exportToken); // R: exportToken
  assert.ok(firstRow.galaNote.includes('Gala Dinner'));

  // Server registered exportToken in ops_supplier_net_v4_exports
  const tokDoc = platform.getDoc(`ops_supplier_net_v4_exports/${expRes.data.exportToken}`);
  assert.ok(tokDoc);
  assert.equal(tokDoc.supplierCode, 'KS0001');
});

/* ============================================================================
 * TEST 2: IMPORT PREVIEW & COMMIT (VI_DU IGNORED, BLANK KEEPS OLD, ALL BLOCKERS -> 0 PARTIAL WRITE, NET>CTV WARNING, IDEMPOTENT)
 * ============================================================================ */
test('T30-M07 NET-V4 [2/6]: Import preview/commit enforces zero partial silent write, ignores VI_DU tabs, preserves blank NET, warns NET>CTV, idempotent', async () => {
  const [edgeAuth, opsSuppliers] = await Promise.all([
    importEsm('functions', '_lib', 'edgeAuth.js'),
    importEsm('functions', 'api', 'ops-suppliers.js')
  ]);

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  seedStandardActorsAndSuppliers(platform);
  const env = makeEnv();
  const spJwt = await mintJwt(edgeAuth, { uid: 'u-sp-kax', email: 'sp_kax@timestravel.vn' });

  // Export KKDAY template first to get a valid server-issued exportToken
  const expRes = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'net_v4_export_payload',
    supplierCode: 'KKDAY',
    periodYear: 2027,
    commonSource: 'Email KKDAY 28/12/2026'
  });
  assert.equal(expRes.status, 200);
  const exportToken = expRes.data.exportToken;
  const rows = expRes.data.rows;

  // 2A. Test blocking error bundle: negative NET, CTV price tampered, NET=0 without source, wrong version, duplicate key, formula/URL
  const badRows = [
    { ...rows[0], netVnd: -50000 },                                          // NEGATIVE_NET_AMOUNT
    { ...rows[1], ctvPriceVnd: 999999, netVnd: 540000 },                     // CTV_PRICE_MODIFIED
    { ...rows[2], netVnd: 0, note: '' },                                     // ZERO_NET_REQUIRES_SOURCE_CONFIRMATION (commonSource='')
    { ...rows[3], rowVersion: 99, netVnd: 800000 },                          // ROW_VERSION_CONFLICT
    { ...rows[4], netVnd: 660000 },                                          // valid first occurrence
    { ...rows[4], netVnd: 665000 },                                          // DUPLICATE_KEY_IN_FILE
    { ...rows[5], netVnd: '=HYPERLINK("https://evil.test","x")' }            // FORMULA / URL BLOCKED
  ];

  const badPreview = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'net_v4_import_preview',
    supplierCode: 'KKDAY',
    workbook: {
      sheets: {
        NHAP_NET: { schemaMarker: 'NET_IMPORT_V4', commonSource: '', rows: badRows },
        VI_DU_VE: { rows: [{ productDisplay: 'Should be ignored' }] },
        VI_DU_KS: { rows: [{ productDisplay: 'Should be ignored' }] }
      }
    }
  });
  assert.equal(badPreview.status, 200);
  assert.equal(badPreview.data.canCommit, false);
  assert.deepEqual(badPreview.data.ignoredTabsSeen.sort(), ['VI_DU_KS', 'VI_DU_VE']);
  assert.equal(badPreview.data.ctvModifiedCount, 1);
  assert.equal(badPreview.data.ctvPriceModifiedCount, 1);
  assert.ok(badPreview.data.errorCount >= 5);
  const errCodes = new Set(badPreview.data.errors.map((e) => e.code));
  assert.ok(errCodes.has('NEGATIVE_NET_AMOUNT'));
  assert.ok(errCodes.has('CTV_PRICE_MODIFIED'));
  assert.ok(errCodes.has('ZERO_NET_REQUIRES_SOURCE_CONFIRMATION'));
  assert.ok(errCodes.has('ROW_VERSION_CONFLICT'));
  assert.ok(errCodes.has('DUPLICATE_KEY_IN_FILE'));

  // Attempt commit with errors -> MUST return 400 NET_IMPORT_HAS_ERRORS with ZERO Firestore writes!
  const commitsBefore = platform.getCommitCount();
  const badCommit = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'net_v4_import_commit',
    supplierCode: 'KKDAY',
    clientRequestId: 'req-bad-001',
    workbook: {
      sheets: {
        NHAP_NET: { schemaMarker: 'NET_IMPORT_V4', commonSource: '', rows: badRows },
        VI_DU_VE: { rows: [] },
        VI_DU_KS: { rows: [] }
      }
    }
  });
  assert.equal(badCommit.status, 400);
  assert.equal(badCommit.data.error, 'NET_IMPORT_HAS_ERRORS');
  assert.equal(badCommit.data.canCommit, false);
  assert.equal(platform.getCommitCount(), commitsBefore, 'ZERO partial writes allowed when errors exist');
  assert.equal(platform.listCollection('ops_supplier_net_v4').length, 0);

  // 2B. Test valid Excel import:
  // - Row 0 (VWPQ Adult, CTV=850k, old NET=720k): NET = 880k (> CTV -> warning ONLY, still valid & CTV stays 850k!)
  // - Row 1 (VWPQ Child, CTV=650k, old NET=550k): NET = '' (blank -> SKIPPED, keeps old NET 550k!)
  // - Row 2 (VWPQ Senior, CTV=650k, old NET=null): NET = 0 with note='FOC theo HD KKDAY' (valid with source!)
  // - Row 3 (SWBN NL, CTV=900k, old NET=810k): unchanged (810k -> not rewritten unnecessarily)
  const goodRows = [
    { ...rows[0], netVnd: 880000, note: 'Tăng mùa cao điểm' },
    { ...rows[1], netVnd: '', note: '' },
    { ...rows[2], netVnd: 0, note: 'FOC theo HD KKDAY' },
    { ...rows[3], netVnd: 810000, note: '' }
  ];

  const goodPreview = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'net_v4_import_preview',
    supplierCode: 'KKDAY',
    workbook: {
      sheets: {
        NHAP_NET: { schemaMarker: 'NET_IMPORT_V4', commonSource: 'Email KKDAY 28/12/2026', rows: goodRows },
        VI_DU_VE: { rows: [] },
        VI_DU_KS: { rows: [] }
      }
    }
  });
  assert.equal(goodPreview.status, 200);
  assert.equal(goodPreview.data.canCommit, true);
  assert.equal(goodPreview.data.validCount, 2);
  assert.equal(goodPreview.data.skippedBlankCount, 1);
  assert.equal(goodPreview.data.errorCount, 0);
  assert.equal(goodPreview.data.ctvModifiedCount, 0);
  assert.equal(goodPreview.data.warningCount, 1);
  assert.equal(goodPreview.data.warnings[0].code, 'NET_EXCEEDS_CTV');

  const commit1 = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'net_v4_import_commit',
    supplierCode: 'KKDAY',
    clientRequestId: 'req-good-001',
    workbook: {
      sheets: {
        NHAP_NET: { schemaMarker: 'NET_IMPORT_V4', commonSource: 'Email KKDAY 28/12/2026', rows: goodRows },
        VI_DU_VE: { rows: [] },
        VI_DU_KS: { rows: [] }
      }
    }
  });
  assert.equal(commit1.status, 200);
  assert.equal(commit1.data.ok, true);
  assert.equal(commit1.data.idempotentReplay, false);
  assert.equal(commit1.data.committedCount, 2);
  assert.equal(commit1.data.mutatedCtvPrice, false);
  assert.equal(commit1.data.writesFundLedger, false);
  assert.equal(commit1.data.writesCashVouchers, false);

  // Verify Firestore stored lines & audit logs (and CTV untouched, blank row untouched, 0 fund/voucher created)
  const adultDoc = platform.getDoc('ops_supplier_net_v4/live__KKDAY__KK_VWPQ_ADULT_2027');
  assert.equal(adultDoc.netVnd, 880000);
  assert.equal(adultDoc.ctvPriceVnd, 850000, 'CTV price MUST NEVER be overwritten even when NET > CTV');
  assert.equal(adultDoc.rowVersion, 2);

  const seniorDoc = platform.getDoc('ops_supplier_net_v4/live__KKDAY__KK_VWPQ_SENIOR_2027');
  assert.equal(seniorDoc.netVnd, 0);
  assert.equal(seniorDoc.note, 'FOC theo HD KKDAY');

  // Blank row was NOT overwritten or deleted
  assert.equal(platform.getDoc('ops_supplier_net_v4/live__KKDAY__KK_VWPQ_CHILD_2027'), null);
  assert.equal(platform.listCollection('ops_supplier_net_v4_logs').length, 2);
  assert.equal(platform.listCollection('ops_fund_ledgers').length, 0);
  assert.equal(platform.listCollection('ops_vouchers_cash').length, 0);

  // Idempotent replay with same clientRequestId -> 200 idempotentReplay=true, 0 duplicate writes/logs!
  const commitsAfterFirst = platform.getCommitCount();
  const commitReplay = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'net_v4_import_commit',
    supplierCode: 'KKDAY',
    clientRequestId: 'req-good-001',
    workbook: {
      sheets: {
        NHAP_NET: { schemaMarker: 'NET_IMPORT_V4', commonSource: 'Email KKDAY 28/12/2026', rows: goodRows }
      }
    }
  });
  assert.equal(commitReplay.status, 200);
  assert.equal(commitReplay.data.idempotentReplay, true);
  assert.equal(commitReplay.data.committedCount, 2);
  assert.equal(platform.getCommitCount(), commitsAfterFirst);
  assert.equal(platform.listCollection('ops_supplier_net_v4_logs').length, 2);

  // Wrong exportToken rejected
  const forgedTokenRes = await callSuppliersApi(opsSuppliers, env, platform, spJwt, {
    action: 'net_v4_import_preview',
    supplierCode: 'KKDAY',
    schemaMarker: 'NET_IMPORT_V4',
    rows: [{ ...rows[1], exportToken: 'EXPV4-FORGED-999', netVnd: 540000 }]
  });
  assert.equal(forgedTokenRes.data.canCommit, false);
  assert.ok(forgedTokenRes.data.errors.some((e) => e.code === 'INVALID_EXPORT_TOKEN'));
});

/* ============================================================================
 * TEST 3: DIRECT SAVE EQUIVALENCE WITH EXCEL COMMIT + "+ THÊM KỲ NET" OVERLAP CHECK
 * ============================================================================ */
test('T30-M07 NET-V4 [3/6]: Direct save shares exact core invariants with Excel commit & blocks overlapping NET periods', async () => {
  const [edgeAuth, opsSuppliers] = await Promise.all([
    importEsm('functions', '_lib', 'edgeAuth.js'),
    importEsm('functions', 'api', 'ops-suppliers.js')
  ]);

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  seedStandardActorsAndSuppliers(platform);
  const env = makeEnv();
  const founderJwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });

  // Direct update on Deluxe low weekday (NET 1.850.000 -> 1.800.000) + add non-overlapping Sep-Dec 2027 period
  const directRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'net_v4_save_direct',
    supplierCode: 'KS0001',
    clientRequestId: 'direct-ks-001',
    commonSource: 'HD Furama bổ sung Q4/2027',
    changes: [
      { rateLineId: 'DLX_LOW_WD_2027', rowVersion: 1, netVnd: 1800000, note: 'Giảm 50k theo phụ lục 1' }
    ],
    newPeriods: [
      {
        baseRateLineId: 'DLX_LOW_WD_2027',
        dayType: 'weekday',
        netValidFrom: '2027-09-01',
        netValidTo: '2027-12-30',
        netVnd: 1900000,
        note: 'Kỳ Thu Đông 2027'
      }
    ]
  });

  assert.equal(directRes.status, 200);
  assert.equal(directRes.data.ok, true);
  assert.equal(directRes.data.channel, 'direct');
  assert.equal(directRes.data.committedCount, 2);
  assert.equal(directRes.data.updatedLinesCount, 1);
  assert.equal(directRes.data.addedPeriodsCount, 1);
  assert.equal(directRes.data.mutatedCtvPrice, false);
  assert.equal(platform.listCollection('ops_supplier_net_v4_logs').length, 2);

  // Overlapping new period (2027-02-01..2027-03-15 overlaps DLX_LOW_WD_2027 2027-01-01..2027-04-30) -> 400 NET_PERIOD_OVERLAP!
  const overlapRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, {
    action: 'net_v4_save_direct',
    supplierCode: 'KS0001',
    clientRequestId: 'direct-ks-overlap',
    newPeriods: [
      {
        baseRateLineId: 'DLX_LOW_WD_2027',
        dayType: 'weekday',
        netValidFrom: '2027-02-01',
        netValidTo: '2027-03-15',
        netVnd: 1750000
      }
    ]
  });
  assert.equal(overlapRes.status, 400);
  assert.equal(overlapRes.data.error, 'NET_PERIOD_OVERLAP');
  assert.equal(platform.listCollection('ops_supplier_net_v4_logs').length, 2, 'Zero write on overlap error');
});

/* ============================================================================
 * TEST 4: STRICT SERVER-SIDE RBAC & TINGEE 400 GUARD
 * ============================================================================ */
test('T30-M07 NET-V4 [4/6]: Strict RBAC (Founder & SP K+AX OK; SP without K+AX / BR-only 403; Sales 403 on NET table but 200 on order lookup; CTV & KTT 403; Tingee 400)', async () => {
  const [edgeAuth, opsSuppliers, engine] = await Promise.all([
    importEsm('functions', '_lib', 'edgeAuth.js'),
    importEsm('functions', 'api', 'ops-suppliers.js'),
    importEsm('functions', '_lib', 'supplierNetV4Engine.js')
  ]);

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  seedStandardActorsAndSuppliers(platform);
  const env = makeEnv();

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const spKaxJwt = await mintJwt(edgeAuth, { uid: 'u-sp-kax', email: 'sp_kax@timestravel.vn' });
  const spScopedJwt = await mintJwt(edgeAuth, { uid: 'u-sp-scoped', email: 'sp_scoped@timestravel.vn' });
  const spBrOnlyJwt = await mintJwt(edgeAuth, { uid: 'u-sp-br', email: 'sp_br_only@timestravel.vn' });
  const spAxNoKJwt = await mintJwt(edgeAuth, { uid: 'u-sp-ax', email: 'sp_ax_no_k@timestravel.vn' });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u-sales', email: 'sales@timestravel.vn' });
  const kttJwt = await mintJwt(edgeAuth, { uid: 'u-ktt', email: 'ktt@timestravel.vn' });
  const ctvJwt = await mintJwt(edgeAuth, { uid: 'u-ctv', email: 'ctv@gmail.com', role: 'ctv', isStaff: false });

  // Founder & SP K+AX -> 200 on net_v4_list
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, founderJwt, { action: 'net_v4_list', supplierCode: 'KKDAY' })).status, 200);
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, spKaxJwt, { action: 'net_v4_list', supplierCode: 'KKDAY' })).status, 200);

  // Scoped 75-col SP (assignedSupplierCodes: ['KKDAY']) -> 200 on KKDAY, 403 on KS0001!
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, spScopedJwt, { action: 'net_v4_list', supplierCode: 'KKDAY' })).status, 200);
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, spScopedJwt, { action: 'net_v4_list', supplierCode: 'KS0001' })).status, 403);

  // SP with ONLY role/BR (no K+AX) or ONLY AX (no K) -> 403!
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, spBrOnlyJwt, { action: 'net_v4_list', supplierCode: 'KKDAY' })).status, 403);
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, spAxNoKJwt, { action: 'net_v4_list', supplierCode: 'KKDAY' })).status, 403);

  // Sales -> 403 on ALL 5 NET management actions
  for (const act of ['net_v4_list', 'net_v4_export_payload', 'net_v4_save_direct', 'net_v4_import_preview', 'net_v4_import_commit']) {
    const r = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, { action: act, supplierCode: 'KKDAY' });
    assert.equal(r.status, 403, `Sales must receive 403 on ${act}`);
  }
  // Sales -> 200 on scoped order_lookup_ticket_net & order_lookup_hotel_net!
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_ticket_net',
    supplierCode: 'KKDAY',
    attractionName: 'VinWonders Phú Quốc',
    useDate: '2027-02-20',
    guestCounts: { adult: 2, child: 1 }
  })).status, 200);
  assert.equal((await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_hotel_net',
    supplierCode: 'KS0001',
    checkIn: '2027-02-19',
    checkOut: '2027-02-21',
    roomsCount: 1
  })).status, 200);

  // KT Thue (accountant_tax) & CTV -> 403 on ALL 7 actions (0% NET leak!)
  const all7 = ['net_v4_list', 'net_v4_export_payload', 'net_v4_save_direct', 'net_v4_import_preview', 'net_v4_import_commit', 'order_lookup_ticket_net', 'order_lookup_hotel_net'];
  for (const act of all7) {
    assert.equal((await callSuppliersApi(opsSuppliers, env, platform, kttJwt, { action: act, supplierCode: 'KKDAY' })).status, 403, `KTT must get 403 on ${act}`);
    assert.equal((await callSuppliersApi(opsSuppliers, env, platform, ctvJwt, { action: act, supplierCode: 'KKDAY' })).status, 403, `CTV must get 403 on ${act}`);
  }
  assert.equal(engine.canManageSupplierNetV4({ staffRole: 'ctv' }), false);
  assert.equal(engine.canLookupOrderNetForSales({ staffRole: 'ctv' }), false);
  assert.equal(engine.canLookupOrderNetForSales({ staffRole: 'accountant_tax', isTaxAccountant: true }), false);

  // Tingee -> 400 TINGEE_NO_PRODUCT_NET
  for (const act of ['net_v4_list', 'net_v4_export_payload', 'order_lookup_ticket_net', 'order_lookup_hotel_net']) {
    const tRes = await callSuppliersApi(opsSuppliers, env, platform, founderJwt, { action: act, supplierCode: 'TINGEE' });
    assert.equal(tRes.status, 400, `Tingee must return 400 on ${act}`);
    assert.equal(tRes.data.error, 'TINGEE_NO_PRODUCT_NET');
  }
});

/* ============================================================================
 * TEST 5: ORDER LOOKUP TICKET & HOTEL PRICING + NET CALCULATIONS
 * ============================================================================ */
test('T30-M07 NET-V4 [5/6]: order_lookup_ticket_net (VinWonders 2.35M/1.99M/360k, needsDate, Cho NET, Sun World NCT) & order_lookup_hotel_net (19-21/02/2027 4.9M/4.25M, missing night Cho NET)', async () => {
  const [edgeAuth, opsSuppliers] = await Promise.all([
    importEsm('functions', '_lib', 'edgeAuth.js'),
    importEsm('functions', 'api', 'ops-suppliers.js')
  ]);

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  seedStandardActorsAndSuppliers(platform);
  const env = makeEnv();
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u-sales', email: 'sales@timestravel.vn' });

  // 5A. Ticket lookup missing useDate -> needsDate=true, NEVER 0
  const noDateTicket = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_ticket_net',
    supplierCode: 'KKDAY',
    attractionId: 'vinwonders-phu-quoc'
  });
  assert.equal(noDateTicket.status, 200);
  assert.equal(noDateTicket.data.needsDate, true);
  assert.deepEqual(noDateTicket.data.items, []);

  // 5B. VinWonders Phu Quoc: 2x850k + 1x650k = 2.350.000 CTV, NET 2x720k + 550k = 1.990.000, profit = 360.000
  const vwpqRes = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_ticket_net',
    supplierCode: 'KKDAY',
    attractionId: 'vinwonders-phu-quoc',
    useDate: '2027-03-15',
    guestCounts: { adult: 2, child: 1, senior: 0 }
  });
  assert.equal(vwpqRes.status, 200);
  assert.equal(vwpqRes.data.needsDate, false);
  assert.equal(vwpqRes.data.items.length, 1);
  const vwItem = vwpqRes.data.items[0];
  assert.deepEqual(vwItem.audiences.map((a) => a.audienceLabel), ['>=140cm', '100-<140cm', '>=60 tuổi']);
  assert.equal(vwItem.totalCtvVnd, 2350000);
  assert.equal(vwItem.totalNetVnd, 1990000);
  assert.equal(vwItem.profitVnd, 360000);
  assert.equal(vwItem.waitingNet, false);

  // 5C. VinWonders Phu Quoc including 1 senior (missing NET) -> totalNetVnd=null, profitVnd=null, waitingNet=true (Chờ NET)
  const vwpqWaitNet = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_ticket_net',
    supplierCode: 'KKDAY',
    attractionId: 'vinwonders-phu-quoc',
    useDate: '2027-03-15',
    guestCounts: { adult: 2, child: 1, senior: 1 }
  });
  assert.equal(vwpqWaitNet.data.items[0].totalCtvVnd, 3000000);
  assert.equal(vwpqWaitNet.data.items[0].totalNetVnd, null);
  assert.equal(vwpqWaitNet.data.items[0].profitVnd, null);
  assert.equal(vwpqWaitNet.data.items[0].waitingNet, true);
  assert.equal(vwpqWaitNet.data.items[0].netStatusLabel, 'Chờ NET');

  // 5D. Sun World preserves NL / TE / NCT (never rewrites NCT to TE/EB) & excludes expired 2026 ticket
  const swRes = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_ticket_net',
    supplierCode: 'KKDAY',
    attractionId: 'sunworld-ba-na',
    useDate: '2027-04-10',
    guestCounts: { nl: 1, te: 1, nct: 1 }
  });
  assert.equal(swRes.data.items.length, 1);
  assert.deepEqual(swRes.data.items[0].audiences.map((a) => a.audienceLabel), ['NL', 'TE', 'NCT']);
  assert.equal(swRes.data.items[0].totalCtvVnd, 2400000);
  assert.equal(swRes.data.items[0].totalNetVnd, 2160000);

  // 5E. Hotel lookup: 19-21/02/2027 (2 nights: 19/02 Fri weekday 2.2M/1.85M + 20/02 Sat weekend 2.7M/2.4M = 4.9M CTV / 4.25M NET)
  const hotelRes = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_hotel_net',
    supplierCode: 'KS0001',
    checkIn: '2027-02-19',
    checkOut: '2027-02-21',
    roomsCount: 1,
    adults: 2,
    children: 0,
    market: 'Nội địa'
  });
  assert.equal(hotelRes.status, 200);
  assert.equal(hotelRes.data.needsDate, false);
  assert.equal(hotelRes.data.nights, 2);
  // Ocean Suite only covers up to 2027-02-19 -> MUST NOT appear in eligible rooms!
  assert.equal(hotelRes.data.rooms.length, 1);
  const dlx = hotelRes.data.rooms[0];
  assert.equal(dlx.roomName, 'Deluxe Ocean');
  assert.equal(dlx.programName, 'HĐ 2027'); // Lowest eligible program (4.9M < Promo 5.1M)
  assert.equal(dlx.perRoomCtvTotalVnd, 4900000);
  assert.equal(dlx.perRoomNetTotalVnd, 4250000);
  assert.equal(dlx.totalCtvVnd, 4900000);
  assert.equal(dlx.totalNetVnd, 4250000);
  assert.equal(dlx.profitVnd, 650000);
  assert.equal(dlx.waitingNet, false);
  assert.equal(dlx.nightlyBreakdown.length, 2);
  assert.equal(dlx.nightlyBreakdown[0].date, '2027-02-19');
  assert.equal(dlx.nightlyBreakdown[0].dayType, 'weekday');
  assert.equal(dlx.nightlyBreakdown[0].ctvUnitVnd, 2200000);
  assert.equal(dlx.nightlyBreakdown[0].netUnitVnd, 1850000);
  assert.equal(dlx.nightlyBreakdown[1].date, '2027-02-20');
  assert.equal(dlx.nightlyBreakdown[1].dayType, 'weekend');
  assert.equal(dlx.nightlyBreakdown[1].ctvUnitVnd, 2700000);
  assert.equal(dlx.nightlyBreakdown[1].netUnitVnd, 2400000);
  // Promo Summer attached inside alternativePrograms
  assert.equal(dlx.alternativePrograms.length, 1);
  assert.equal(dlx.alternativePrograms[0].programName, 'Promo Summer');
  assert.equal(dlx.alternativePrograms[0].perRoomCtvTotalVnd, 5100000);
  assert.ok(dlx.galaNote.includes('Gala Dinner'));

  // 5F. Hotel missing NET on 1 night (20/02) -> totalNetVnd=null, waitingNet=true (Chờ NET), NEVER 0!
  const linesWithOneMissingNet = make9HotelRateLines().map((l) => (
    l.rateLineId === 'DLX_LOW_WE_2027' ? { ...l, netVnd: null } : l
  ));
  const hotelWaitNet = await callSuppliersApi(opsSuppliers, env, platform, salesJwt, {
    action: 'order_lookup_hotel_net',
    supplierCode: 'KS0001',
    checkIn: '2027-02-19',
    checkOut: '2027-02-21',
    roomsCount: 2,
    hotelRateLines: linesWithOneMissingNet
  });
  const dlxWait = hotelWaitNet.data.rooms[0];
  assert.equal(dlxWait.perRoomCtvTotalVnd, 4900000);
  assert.equal(dlxWait.totalCtvVnd, 9800000);
  assert.equal(dlxWait.perRoomNetTotalVnd, null);
  assert.equal(dlxWait.totalNetVnd, null);
  assert.equal(dlxWait.profitVnd, null);
  assert.equal(dlxWait.waitingNet, true);
  assert.equal(dlxWait.netStatusLabel, 'Chờ NET');
});

/* ============================================================================
 * TEST 6: HYGIENE (0 EMOJI, 0 EXTERNAL CDN)
 * ============================================================================ */
test('T30-M07 NET-V4 [6/6]: Hygiene — 0 Emoji & 0 external CDN across owned files', () => {
  const files = [
    'functions/_lib/supplierNetV4Engine.js',
    'functions/api/ops-suppliers.js'
  ];
  for (const rel of files) {
    const content = readText(rel);
    assert.equal(STRICT_EMOJI_RE.test(content), false, `Found emoji in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(content), false, `Found external CDN in ${rel}`);
  }
});
