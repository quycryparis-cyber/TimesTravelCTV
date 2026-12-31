'use strict';

/**
 * Times Travel CTV v6.11.62 (Thẻ 35 Đợt 1/5 — Wave 0: Nền tảng Tài chính 2027)
 * Comprehensive Unit & Edge API Test Suite for M35.11, M35.12, M35.13, M35.14, M35.18, M35.19:
 *   TC01: opsFinanceSchema M35.11 single-code implicit + SINGLE_CODE_EXCEEDS_REMAINING hard block + multi-code :/= & ;/\n
 *   TC02: opsFinanceSchema M35.18 dynamic DP-* codes + M35.19 30-category IN/OUT/BOTH direction filter
 *   TC03: kpiSheetSync + ops-reports M35.13 2026-12 Cashflow values:batchGet (A68:E2500 + AY68:AY2500) -> 13 staff = 430M VND
 *   TC04: kpiSheetSync M35.14 Dual-Schema THONG_SO_HOA_HONG_2027 (11 live cols), NV024 split, Zero-Wipe retentionPct & direct reader
 *   TC05: reserveFund2027Engine + ops-reports M35.18 dynamic funds, period schedule, locked months, drift resolution, RBAC 403, 409 lock, 2-way Sheet
 *   TC06: OpsXlsxBuilder + ops-reports M35.12 [$-409]#,##0;-[$-409]#,##0;0 + coerceAccountingNumberCell (-250000/0/+) + gsheet locale en_US
 *   TC07: opsFirestore Fail-Closed writable sheet check, OpsClient 4 new methods & Zero-Emoji hygiene across all 7 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const SHARED_RSA = (() => {
  const kid = 'kid-v61162-t35-w0';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function makeFakeJwt({ uid = 'u1', email = 'user@timestravel.vn', name = 'User', isSuperAdmin = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    name,
    isSuperAdmin,
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), SHARED_RSA.pem);
  return `${signingInput}.${b64url(sig)}`;
}

function makeMockEnv(extra = {}) {
  return {
    FB_PROJECT_ID: 'timestravelctv',
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    FIREBASE_WEB_API_KEY: 'mock-web-api-key',
    ...extra
  };
}

function makePostReq(url, jwt, body) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform({ activeDataEnv = 'pilot', extraDocs = {}, sheetsHandler = null } = {}) {
  const store = new Map();
  const sheetRequests = [];
  const toFsVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        if (val !== undefined) fields[k] = toFsVal(val);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };
  const fromFsVal = (v) => {
    if (!v || typeof v !== 'object') return null;
    if ('nullValue' in v) return null;
    if ('booleanValue' in v) return Boolean(v.booleanValue);
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('stringValue' in v) return String(v.stringValue);
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsVal);
    if ('mapValue' in v) {
      const out = {};
      for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsVal(val);
      return out;
    }
    return null;
  };
  const fromFsFields = (fields = {}) => {
    const out = {};
    for (const [k, val] of Object.entries(fields || {})) out[k] = fromFsVal(val);
    return out;
  };
  const toFsDoc = (pathKey, data) => ({
    name: `projects/timestravelctv/databases/(default)/documents/${pathKey}`,
    fields: toFsVal(data).mapValue.fields,
    updateTime: new Date().toISOString()
  });

  const setDoc = (pathKey, data) => store.set(pathKey, JSON.parse(JSON.stringify(data)));
  const getDoc = (pathKey) => (store.has(pathKey) ? JSON.parse(JSON.stringify(store.get(pathKey))) : null);

  setDoc('ops_system_config/default', {
    activeDataEnv,
    gmailSendMode: 'preview_only',
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      killSwitchFinanceWrite: false
    }
  });
  for (const [k, v] of Object.entries(extraDocs)) setDoc(k, v);

  let txSeq = 1;
  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : String(input?.url || '');
    const method = String(init?.method || 'GET').toUpperCase();

    if (url.includes('service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') || url.includes('googleapis.com/drive/v3/')) {
      const parsedBody = init?.body ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : null;
      sheetRequests.push({ url, method, body: parsedBody });
      if (typeof sheetsHandler === 'function') {
        const res = await sheetsHandler(url, method, parsedBody);
        if (res) return res;
      }
      return new Response(JSON.stringify({ range: "'QUỸ DỰ PHÒNG'!C5:C9", values: [[''], [''], [''], [''], ['']] }), { status: 200 });
    }

    const baseMarker = '/documents';
    const docIdx = url.indexOf(baseMarker);
    if (docIdx === -1) return new Response(JSON.stringify({}), { status: 404 });
    const rest = url.slice(docIdx + baseMarker.length);

    if (rest.startsWith(':beginTransaction')) return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    if (rest.startsWith(':rollback')) return new Response('{}', { status: 200 });
    if (rest.startsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update) {
          const pk = decodeURIComponent(w.update.name.split('/documents/')[1]);
          const data = fromFsFields(w.update.fields || {});
          const prev = store.get(pk) || {};
          store.set(pk, w.updateMask ? { ...prev, ...data } : data);
        } else if (w.delete) {
          const pk = decodeURIComponent(w.delete.split('/documents/')[1]);
          store.delete(pk);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (rest.startsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((docName) => {
        const pk = decodeURIComponent(docName.split('/documents/')[1]);
        return store.has(pk) ? { found: toFsDoc(pk, store.get(pk)) } : { missing: docName };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (rest.startsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const colId = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const out = [];
      for (const [pk, data] of store.entries()) {
        if (pk.startsWith(`${colId}/`)) out.push({ document: toFsDoc(pk, data) });
      }
      return new Response(JSON.stringify(out.length ? out : [{}]), { status: 200 });
    }

    const cleanPath = decodeURIComponent(rest.replace(/^\//, '').split('?')[0]);
    const segs = cleanPath.split('/').filter(Boolean);
    if (method === 'GET' && segs.length === 1) {
      const colId = segs[0];
      const documents = [];
      for (const [pk, data] of store.entries()) {
        if (pk.startsWith(`${colId}/`)) documents.push(toFsDoc(pk, data));
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }
    if (method === 'GET' && segs.length >= 2) {
      if (!store.has(cleanPath)) return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
      return new Response(JSON.stringify(toFsDoc(cleanPath, store.get(cleanPath))), { status: 200 });
    }
    if (method === 'PATCH' && segs.length >= 2) {
      const body = JSON.parse(init.body || '{}');
      const incoming = fromFsFields(body.fields || {});
      const prev = store.get(cleanPath) || {};
      const next = { ...prev, ...incoming };
      store.set(cleanPath, next);
      return new Response(JSON.stringify(toFsDoc(cleanPath, next)), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  return { store, setDoc, getDoc, sheetRequests, fetcher };
}

test('v6.11.62 Wave 0 [TC01] M35.11: Single bare order code implicit + SINGLE_CODE_EXCEEDS_REMAINING hard block + multi-code :/= & ;/newline', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // 1. Single bare code without orderRemainingVnd -> flagged singleCodeImplicit + needsOrderRemainingCheck
  const bareNeedsCheck = mod.parseReconcile2027AllocationCell('TIMESBK4126', { expectedAmount: 3120000 });
  assert.equal(bareNeedsCheck.ok, true);
  assert.equal(bareNeedsCheck.singleCodeImplicit, true);
  assert.equal(bareNeedsCheck.needsOrderRemainingCheck, true);
  assert.equal(bareNeedsCheck.orderCode, 'TIMESBK4126');
  assert.equal(bareNeedsCheck.allocations[0].amount, 3120000);

  // 2. Single bare code where txAmount <= remaining -> PASS
  const bareOk = mod.parseMultiOrderAllocationCell('TIMESBK4126', {
    expectedAmount: 3120000,
    orderRemainingVnd: 5000000,
    allowPartialSurplus: true
  });
  assert.equal(bareOk.ok, true);
  assert.equal(bareOk.singleCodeImplicit, true);
  assert.equal(bareOk.totalAllocated, 3120000);

  // 3. Single bare code where txAmount > remaining -> HARD BLOCK SINGLE_CODE_EXCEEDS_REMAINING (Q3=A)
  const bareExceed = mod.parseMultiOrderAllocationCell('TIMESBK4126', {
    expectedAmount: 5500000,
    orderRemainingVnd: 5000000,
    allowPartialSurplus: true
  });
  assert.equal(bareExceed.ok, false);
  assert.equal(bareExceed.singleCodeImplicit, true);
  assert.equal(bareExceed.errorCode, 'SINGLE_CODE_EXCEEDS_REMAINING');
  assert.equal(bareExceed.excessAmount, 500000);
  assert.equal(bareExceed.rowColorState, 'red');

  // 4. Multiple bare codes without amounts MUST fail with INVALID_ALLOCATION_LINE
  const multiBare = mod.parseReconcile2027AllocationCell('TIMESBK4126\nTIMESBK4127', { expectedAmount: 5000000 });
  assert.equal(multiBare.ok, false);
  assert.equal(multiBare.errorCode, 'INVALID_ALLOCATION_LINE');

  // 5. Multi-code supporting both ':' and '=' separated by ';' and '\n' with partial surplus
  const multiSurplus = mod.parseReconcile2027AllocationCell('TIMESBK4126: 2,000,000; TIMESBK4127 = 1,500,000', {
    expectedAmount: 4000000
  });
  assert.equal(multiSurplus.ok, true);
  assert.equal(multiSurplus.isPartialSurplus, true);
  assert.equal(multiSurplus.surplusAmount, 500000);
  assert.equal(multiSurplus.allocations.length, 2);

  // 6. Standard 3-color palette exported
  assert.equal(mod.RECONCILE_2027_ROW_COLORS.WHITE, '#FFFFFF');
  assert.equal(mod.RECONCILE_2027_ROW_COLORS.RED, '#FCE8E6');
  assert.equal(mod.RECONCILE_2027_ROW_COLORS.GREEN, '#E6F4EA');
});

test('v6.11.62 Wave 0 [TC02] M35.18 & M35.19: Dynamic DP-* reserve fund codes + 30-category IN/OUT/BOTH direction filter', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // Dynamic DP-* opt-in preserves legacy 1-arg strictness
  assert.equal(mod.normalizeReserveFundCode('DP-UNKNOWN'), '');
  assert.equal(mod.normalizeReserveFundCode('DP-DAO-TAO-NOI-BO', { allowDynamic: true }), 'DP-DAO-TAO-NOI-BO');
  assert.equal(mod.normalizeReserveFundCode('dp_cong_tac', { allowDynamic: true }), 'DP-CONG_TAC');
  assert.equal(mod.normalizeReserveFundCode('INVALID-CODE', { allowDynamic: true }), '');
  assert.equal(mod.normalizeReserveFundCode('DP-CUSTOM', { allowedCodes: ['DP-CUSTOM'] }), 'DP-CUSTOM');
  assert.equal(mod.normalizeReserveFundCode('DP-OTHER', { allowedCodes: ['DP-CUSTOM'] }), '');

  // Name -> unique DP-* slug generator
  const code1 = mod.generateReserveFundCodeFromName('Đào tạo nội bộ 2027', []);
  assert.equal(code1, 'DP-DAO-TAO-NOI-BO-2027');
  const code2 = mod.generateReserveFundCodeFromName('Đào tạo nội bộ 2027', [code1]);
  assert.equal(code2, 'DP-DAO-TAO-NOI-BO-2027-2');
  assert.equal(mod.generateReserveFundCodeFromName('Du lịch nhân sự', ['DP-DU-LICH-NHAN-SU']), 'DP-DU-LICH-NHAN-SU-2');

  // Dynamic split validator opt-in
  assert.equal(mod.validateReserveFundSplit(5000000, [{ code: 'DP-DAO-TAO-NOI-BO', amount: 5000000 }]).ok, false);
  assert.equal(mod.validateReserveFundSplit(5000000, [{ code: 'DP-DAO-TAO-NOI-BO', amount: 5000000 }], { allowDynamic: true }).ok, true);

  // M35.19: 30 categories direction classifier
  assert.equal(mod.RECONCILE_2027_CATEGORIES_30.length, 30);
  assert.equal(mod.classifyReconcile2027CategoryDirection('Thu tiền đơn'), 'IN');
  assert.equal(mod.classifyReconcile2027CategoryDirection('Hoàn tiền NCC'), 'IN');
  assert.equal(mod.classifyReconcile2027CategoryDirection('Thanh toán NCC'), 'OUT');
  assert.equal(mod.classifyReconcile2027CategoryDirection('Công nợ Giám đốc'), 'BOTH');
  assert.equal(mod.classifyReconcile2027CategoryDirection('Quỹ dự phòng'), 'BOTH');

  const ptOpts = mod.getVoucherCategoryFilterOptions('PT');
  const pcOpts = mod.getVoucherCategoryFilterOptions('PC');
  assert.equal(ptOpts[0].id, 'THU_TIEN_DON');
  assert.equal(ptOpts[0].label, 'Thu tiền đơn');
  assert.ok(ptOpts.some((x) => x.label === 'Hoàn tiền NCC'));
  assert.ok(ptOpts.some((x) => x.label === 'Công nợ Giám đốc'));
  assert.equal(ptOpts.some((x) => x.label === 'Thanh toán NCC'), false);
  assert.ok(pcOpts.some((x) => x.label === 'Thanh toán NCC'));
  assert.ok(pcOpts.some((x) => x.label === 'Công nợ Giám đốc'));
  assert.equal(pcOpts.some((x) => x.label === 'Hoàn tiền NCC'), false);
  assert.equal(pcOpts.some((x) => x.id === 'THU_TIEN_DON'), false);

  // Dual-direction category matches ONLY PT on PT tab and ONLY PC on PC tab
  const ptDirector = { voucherType: 'PT', direction: 'IN', reconcileCategory30: 'Công nợ Giám đốc' };
  const pcDirector = { voucherType: 'PC', direction: 'OUT', reconcileCategory30: 'Công nợ Giám đốc' };
  const ptOrder = { voucherType: 'PT', direction: 'IN', orderCode: 'TIMESBK1001', businessCategory: 'ORDER_RECEIPT' };
  assert.equal(mod.matchesVoucherCategoryFilter(ptDirector, 'Công nợ Giám đốc', 'PT'), true);
  assert.equal(mod.matchesVoucherCategoryFilter(pcDirector, 'Công nợ Giám đốc', 'PT'), false);
  assert.equal(mod.matchesVoucherCategoryFilter(pcDirector, 'Công nợ Giám đốc', 'PC'), true);
  assert.equal(mod.matchesVoucherCategoryFilter(ptDirector, 'Công nợ Giám đốc', 'PC'), false);
  assert.equal(mod.matchesVoucherCategoryFilter(ptOrder, 'THU_TIEN_DON', 'PT'), true);
  assert.equal(mod.matchesVoucherCategoryFilter(ptDirector, 'THU_TIEN_DON', 'PT'), false);
});

test('v6.11.62 Wave 0 [TC03] M35.13: Cashflow KPI 2026-12 + col AY values:batchGet yields exact 13 staff = 430,000,000 VND (<= 2026-11 preserved)', async () => {
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  const repApi = await importEsm('functions', 'api', 'ops-reports.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');

  assert.equal(kpiSync.shouldUseCashflowKpiSource('2026-12'), false, 'Legacy 1-arg guard preserved for v6110');
  assert.equal(kpiSync.shouldUseCashflowKpiSource('2026-12', { includeDec2026: true }), true);
  assert.equal(kpiSync.shouldUseCashflowKpiReadSource('2026-11'), false);
  assert.equal(kpiSync.shouldUseCashflowKpiReadSource('2026-12'), true);
  assert.equal(kpiSync.shouldUseCashflowKpiReadSource('2027-01'), true);

  // Exact 13 rows from live 2026-12 Cashflow sheet including the 3 critical col C -> col AY remaps + 1 skipped 2026-11 row + 1 empty 2027-01 row
  const rangeAE = [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Sales / nhân sự', 'KPI CEO = LN KH'],
    ['2026-11', 'Hà Nội', 'NV019', 'Lịch sử T11', '50,000,000'],
    ['2026-12', 'Hà Nội', 'NV020', 'Bùi Thị Thúy Chinh', '70,000,000'],
    ['2026-12', 'Hà Nội', 'NV022', 'Hoa Hồng Trang', '40,000,000'],
    ['2026-12', 'Hà Nội', 'NV023', 'Sales HN 3', '35,000,000'],
    ['2026-12', 'Hà Nội', 'NV024', 'Nguyễn Thị Thu Hiền', '25,000,000'],
    ['2026-12', 'Đà Nẵng', 'NV011', 'Sales DN 1', '30,000,000'],
    ['2026-12', 'Đà Nẵng', 'NV012', 'Sales DN 2', '30,000,000'],
    ['2026-12', 'Đà Nẵng', 'NV013', 'Sales DN 3', '30,000,000'],
    ['2026-12', 'Đà Nẵng', 'NV014', 'Sales DN 4', '30,000,000'],
    ['2026-12', 'Đà Nẵng', 'NV016', 'Sales DN 5', '35,000,000'],
    ['2026-12', 'Đà Nẵng', 'NV017', 'Sales DN 6', '25,000,000'],
    ['2026-12', 'Đà Nẵng', 'NV019', 'Ngô Thị Minh', '20,000,000'],
    ['2026-12', 'Phan Thiết', 'NV004', 'Sales PT 1', '30,000,000'],
    ['2026-12', 'Phan Thiết', 'NV008', 'Sales PT 2', '30,000,000'],
    ['2027-01', 'Đà Nẵng', 'NV016', 'Sales DN 5', '']
  ];
  const rangeAY = [
    ['Mã NV chuẩn · Web 2027'],
    ['NV019'],
    ['NV019'], // Chinh: C=NV020 -> AY=NV019
    ['NV021'], // Trang: C=NV022 -> AY=NV021
    ['NV023'],
    ['NV024'],
    ['NV011'],
    ['NV012'],
    ['NV013'],
    ['NV014'],
    ['NV016'],
    ['NV017'],
    ['NV018'], // Minh: C=NV019 -> AY=NV018
    ['NV004'],
    ['NV008'],
    ['NV999'] // 2027-01 MUST ignore AY and use col C = NV016!
  ];

  const parsed = kpiSync.parseCashflowKpiSheetRows(rangeAE, {
    targetYear: 2026,
    startRowNumber: 68,
    includeDec2026: true,
    canonicalStaffIdColValues: rangeAY
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.monthsByYm['2026-11'], undefined, '2026-11 must be skipped');
  const decEntries = Object.values(parsed.monthsByYm['2026-12']);
  assert.equal(decEntries.length, 13);
  const sumDec = decEntries.reduce((s, r) => s + (r.kpiTargetVnd || 0), 0);
  assert.equal(sumDec, 430000000);
  assert.equal(parsed.monthsByYm['2026-12'].NV019.staffName, 'Bùi Thị Thúy Chinh');
  assert.equal(parsed.monthsByYm['2026-12'].NV019.kpiTargetVnd, 70000000);
  assert.equal(parsed.monthsByYm['2026-12'].NV019.staffIdSource, 'col_AY');
  assert.equal(parsed.monthsByYm['2026-12'].NV021.staffName, 'Hoa Hồng Trang');
  assert.equal(parsed.monthsByYm['2026-12'].NV021.kpiTargetVnd, 40000000);
  assert.equal(parsed.monthsByYm['2026-12'].NV018.staffName, 'Ngô Thị Minh');
  assert.equal(parsed.monthsByYm['2026-12'].NV018.kpiTargetVnd, 20000000);
  assert.equal(parsed.monthsByYm['2027-01'].NV016.staffIdSource, 'col_C');
  assert.equal(parsed.monthsByYm['2027-01'].NV016.kpiTargetVnd, null);
  assert.equal(parsed.monthsByYm['2027-01'].NV016.kpiStatusLabel, 'Chưa giao KPI');

  // End-to-end ops-reports handleListKpiTargets for 2026-12 via values:batchGet bypassing old v1 TTL cache
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();
  const plat = makeMockPlatform({
    activeDataEnv: 'live',
    extraDocs: {
      'portal_admins/founder@timestravel.vn': {
        email: 'founder@timestravel.vn',
        name: 'Mai Khánh Linh',
        staffId: 'NV001',
        staffRole: 'founder',
        role: 'founder',
        active: true,
        permissions: { ops_access: true, ops_orders: true }
      },
      // Old v1 fresh cache WITHOUT cacheVersion cf2027_v2_202612_ay -> MUST refresh on 2026-12!
      'ops_system_config/kpi_bg_sync_meta_cf2027_live': {
        lastSyncedAtMs: Date.now(),
        lastSyncedAt: new Date().toISOString()
      },
      // NV021 departed in 2027 roster, MUST STILL keep 40M KPI in 2026-12!
      'ops_staff_profiles/NV021': {
        staffId: 'NV021',
        fullName: 'Hoa Hồng Trang',
        staffRole: 'sales',
        branchCode: 'VPHN',
        status: 'ĐÃ NGHỈ',
        isWorking: false
      }
    },
    sheetsHandler: async (url) => {
      if (url.includes('fields=sheets.properties')) {
        return new Response(JSON.stringify({
          sheets: [{ properties: { sheetId: 2026102601, title: 'KPI và hoa hồng' } }]
        }), { status: 200 });
      }
      if (url.includes('/values:batchGet')) {
        return new Response(JSON.stringify({
          valueRanges: [
            { range: "'KPI và hoa hồng'!A68:E2500", values: rangeAE },
            { range: "'KPI và hoa hồng'!AY68:AY2500", values: rangeAY }
          ]
        }), { status: 200 });
      }
      return null;
    }
  });
  const founderJwt = makeFakeJwt({ uid: 'u_f', email: 'founder@timestravel.vn', name: 'Mai Khánh Linh' });
  const res = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, {
      action: 'list_kpi_targets',
      dataEnv: 'live',
      ym: '2026-12'
    }),
    env: makeMockEnv(),
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.bgSync.status, 'synced');
  assert.equal(data.bgSync.cacheVersion, 'cf2027_v2_202612_ay');
  assert.ok(plat.sheetRequests.some((r) => r.url.includes('/values:batchGet') && r.url.includes('AY68%3AAY2500')));
  assert.equal(data.salesKpiRows.length, 13);
  const totalSalesKpi = data.salesKpiRows.reduce((s, r) => s + (r.kpiTargetVnd || 0), 0);
  assert.equal(totalSalesKpi, 430000000);
  assert.equal(data.targets.NV019.kpiTargetVnd, 70000000);
  assert.equal(data.targets.NV021.kpiTargetVnd, 40000000);
  assert.equal(data.targets.NV018.kpiTargetVnd, 20000000);
});

test('v6.11.62 Wave 0 [TC04] M35.14: Dual-Schema THONG_SO_HOA_HONG_2027 (11 real Sheet cols), NV024 split, Zero-Wipe retentionPct & direct reader', async () => {
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const fx = sim.buildDefaultT27HistoricalLockFixtures();

  const liveSheetGrid = [
    ['staffId', 'fullName', 'role', 'effectiveFrom', 'kpiGroup', 'noPenaltyException', 'tierJson', 'mentorStartDate', 'exceptionType', 'retentionPct', 'approvedByAccountant'],
    ['NV019', 'Bùi Thị Thúy Chinh', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', JSON.stringify([{ label: '20%', minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20 }]), '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV024', 'Nguyễn Thị Thu Hiền', 'sales', '2027-01-01', 'HARD_GATE_100', 'FALSE', JSON.stringify([{ label: '20%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }]), '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV005', 'Lan Anh', 'accountant_general', '2027-01-01', 'NO_KPI', 'TRUE', '', '', 'COMPANY_NET_PROFIT_1PCT', '0', 'Founder & Lan Anh (2026-12-26)']
  ];

  const valRes = kpiSync.validateThongSoHoaHong2027Rows(liveSheetGrid, { identityMappings: fx.allRecords });
  assert.equal(valRes.ok, true, `Errors: ${JSON.stringify(valRes.errors)}`);
  assert.equal(valRes.schemaVariant, 'sheet_live_11');
  assert.equal(valRes.validCount, 3);
  const nv24 = valRes.validRows.find((r) => r.staffId === 'NV024');
  assert.ok(nv24);
  assert.equal(nv24.isApprovedCompositeSplit, true);
  assert.equal(nv24.webStaffUid, 'staff_uid_nv024_active');
  assert.equal(nv24.fullName, 'Nguyễn Thị Thu Hiền');
  assert.equal(nv24.approvedByAccountant, 'Founder & Lan Anh (2026-12-26)');
  const nv05 = valRes.validRows.find((r) => r.staffId === 'NV005');
  assert.equal(nv05.noPenaltyException, true);
  assert.equal(nv05.exceptionType, 'COMPANY_NET_PROFIT_1PCT');

  // Unauthorized NV024 MUST still be rejected
  const unauthNv24 = kpiSync.validateThongSoHoaHong2027Rows([
    liveSheetGrid[0],
    ['NV024', 'Lê Thị Bích Mai', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', '[{"minProfitVnd":0,"ratePct":20}]', '', 'NONE', '0', 'Test']
  ], { identityMappings: fx.allRecords });
  assert.equal(unauthNv24.ok, false);
  assert.equal(unauthNv24.errors[0].code, 'HISTORICAL_STAFF_ID_FORBIDDEN');

  // Zero-Wipe retentionPct preservation when Sheet J=0
  const mergedRet = kpiSync.mergeCommissionPolicyPreservingRetention(
    { staffId: 'NV019', retentionPct: 5 },
    { staffId: 'NV019', retentionPct: 0 }
  );
  assert.equal(mergedRet.retentionPct, 5);
  assert.equal(mergedRet.retentionConflictWarning, true);
  assert.equal(mergedRet.sheetRetentionPct, 0);

  // Direct Sheet reader helper
  const sheetRead = await kpiSync.readThongSoHoaHong2027FromSheet({
    googleToken: 'mock-sa-token',
    identityMappings: fx.allRecords,
    fetcher: async (url) => {
      assert.ok(url.includes(kpiSync.COMMISSION_POLICY_SHEET_ID));
      assert.ok(url.includes('THONG_SO_HOA_HONG_2027'));
      return new Response(JSON.stringify({ values: liveSheetGrid }), { status: 200 });
    }
  });
  assert.equal(sheetRead.ok, true);
  assert.equal(sheetRead.schemaVariant, 'sheet_live_11');
  assert.equal(sheetRead.validRows.length, 3);
});

test('v6.11.62 Wave 0 [TC05] M35.18: Dynamic Reserve Funds, period T03..T08 + locked T03, 3-case Drift, RBAC 403, 409 lock & 2-way Sheet sync', async () => {
  const rfMod = await importEsm('functions', '_lib', 'reserveFund2027Engine.js');
  const repApi = await importEsm('functions', 'api', 'ops-reports.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  rfMod.clearReserveFund2027CacheForTest();

  // 1. Period T03..T08 with non-divisible 100,000,000 -> remainder on T08, outside months = 0
  const sched1 = rfMod.computeReserveFundMonthlySchedule({
    annualBudget: 100000000,
    fromMonth: 3,
    toMonth: 8
  });
  assert.equal(sched1.ok, true);
  assert.equal(sched1.monthlyPlan[0], 0);
  assert.equal(sched1.monthlyPlan[1], 0);
  assert.equal(sched1.monthlyPlan[2], 16666666); // T03
  assert.equal(sched1.monthlyPlan[7], 16666670); // T08 gets remainder +4
  assert.equal(sched1.monthlyPlan[8], 0);
  assert.equal(sched1.sumPlan, 100000000);

  // 2. Lock T03 then increase budget to 130,000,000 -> T03 stays 16,666,666, remaining distributed over T04..T08
  const sched2 = rfMod.computeReserveFundMonthlySchedule({
    annualBudget: 130000000,
    fromMonth: 3,
    toMonth: 8,
    lockedMonths: [3],
    existingMonthlyPlan: sched1.monthlyPlan
  });
  assert.equal(sched2.ok, true);
  assert.equal(sched2.monthlyPlan[2], 16666666, 'Locked month T03 MUST remain immutable');
  assert.equal(sched2.sumPlan, 130000000);

  // 3. Budget below locked sum -> rejected
  const schedBad = rfMod.computeReserveFundMonthlySchedule({
    annualBudget: 10000000,
    fromMonth: 3,
    toMonth: 8,
    lockedMonths: [3],
    existingMonthlyPlan: sched1.monthlyPlan
  });
  assert.equal(schedBad.ok, false);
  assert.equal(schedBad.errorCode, 'BUDGET_BELOW_LOCKED_MONTHS_SUM');

  // 4. 3-case Non-Destructive Drift Resolution
  const driftSync = rfMod.resolveReserveFundSheetDrift({
    firestoreFund: { annualBudget: 130000000, fromMonth: 3, toMonth: 8, lockedMonths: [3], monthlyPlan: sched2.monthlyPlan },
    sheetAnnualBudget: 130000000
  });
  assert.equal(driftSync.status, 'in_sync');

  const driftRebal = rfMod.resolveReserveFundSheetDrift({
    firestoreFund: { annualBudget: 130000000, fromMonth: 3, toMonth: 8, lockedMonths: [3], monthlyPlan: sched2.monthlyPlan },
    sheetAnnualBudget: 150000000
  });
  assert.equal(driftRebal.status, 'rebalanced_from_sheet');
  assert.equal(driftRebal.monthlyPlan[2], 16666666);
  assert.equal(driftRebal.monthlyPlan.reduce((a, b) => a + b, 0), 150000000);

  const driftConflict = rfMod.resolveReserveFundSheetDrift({
    firestoreFund: { annualBudget: 130000000, fromMonth: 3, toMonth: 8, lockedMonths: [3], monthlyPlan: sched2.monthlyPlan },
    sheetAnnualBudget: 10000000
  });
  assert.equal(driftConflict.status, 'drift_conflict_preserved');
  assert.equal(driftConflict.driftConflict, true);
  assert.equal(driftConflict.annualBudget, 130000000);

  // 5. Sheet sync planner checks (0 B2 mutation, SUM expanded, COUNTIFS DP-*, _QUY_DP_PHAN_BO_2027)
  const plan = rfMod.buildReserveFundSheetSyncPlan({
    funds: [{ code: 'DP-DAO-TAO', label: 'Đào tạo nội bộ', annualBudget: 60000000, fromMonth: 1, toMonth: 6 }],
    year: 2027
  });
  assert.equal(plan.mutatedSheetB2, false);
  assert.equal(plan.fundCount, 6);
  assert.equal(plan.totalRow, 11);
  assert.equal(plan.totalSumValues[0][0], '=SUM(C5:C10)');
  assert.ok(plan.statementAmFormula.includes('COUNTIFS'));
  assert.ok(plan.statementAmFormula.includes('"DP-*"'));
  assert.equal(plan.allocTabName, '_QUY_DP_PHAN_BO_2027');

  // 6. API RBAC, create, save, optimistic lock 409, rename keeping code, and 2-way Sheet sync
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();
  const BRIDGE_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
  const plat = makeMockPlatform({
    activeDataEnv: 'pilot',
    extraDocs: {
      'portal_admins/founder@timestravel.vn': {
        email: 'founder@timestravel.vn', staffId: 'NV001', staffRole: 'founder', role: 'founder', active: true, permissions: { ops_access: true }
      },
      'portal_admins/ktth@timestravel.vn': {
        email: 'ktth@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', role: 'accountant_general', active: true, permissions: { ops_access: true, ops_finance: true }
      },
      'portal_admins/kttt@timestravel.vn': {
        email: 'kttt@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', role: 'accountant_payment', active: true, permissions: { ops_access: true, ops_payment_only: true }
      },
      'portal_admins/sales@timestravel.vn': {
        email: 'sales@timestravel.vn', staffId: 'NV016', staffRole: 'sales', role: 'sales', active: true, permissions: { ops_access: true }
      }
    },
    sheetsHandler: async (url, method) => {
      if (url.includes('fields=sheets.properties')) {
        return new Response(JSON.stringify({
          sheets: [
            { properties: { sheetId: 2026122391, title: 'QUỸ DỰ PHÒNG' } },
            { properties: { sheetId: 1503, title: 'TK công ty' } },
            { properties: { sheetId: 1504, title: 'TK PL' } },
            { properties: { sheetId: 2026122301, title: 'TK NTS' } },
            { properties: { sheetId: 2026122302, title: 'Nguồn khác' } }
          ]
        }), { status: 200 });
      }
      if (method === 'GET' && url.includes('A5%3AA100')) {
        return new Response(JSON.stringify({
          values: [['DP-DULICH'], ['DP-YEP'], ['DP-THUONG'], ['DP-PHUCLOI'], ['DP-KHAC'], ['TỔNG']]
        }), { status: 200 });
      }
      if (method === 'POST') {
        return new Response(JSON.stringify({ ok: true, totalUpdatedCells: 20 }), { status: 200 });
      }
      return null;
    }
  });

  const envWithSheet = makeMockEnv({ RECONCILE_2027_SHEET_ID: BRIDGE_ID });
  const envNoSheet = makeMockEnv();
  const ktthJwt = makeFakeJwt({ uid: 'u_ktth', email: 'ktth@timestravel.vn', name: 'Lan Anh' });
  const ktttJwt = makeFakeJwt({ uid: 'u_kttt', email: 'kttt@timestravel.vn', name: 'KTTT' });
  const salesJwt = makeFakeJwt({ uid: 'u_sales', email: 'sales@timestravel.vn', name: 'Sales' });

  // KTTT & Sales MUST get 403
  const denyKttt = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', ktttJwt, { action: 'create_reserve_fund_2027', label: 'Hack' }),
    env: envWithSheet,
    fetcher: plat.fetcher
  });
  assert.equal(denyKttt.status, 403);

  const denySales = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, { action: 'save_reserve_fund_2027', code: 'DP-DULICH', annualBudget: 1 }),
    env: envWithSheet,
    fetcher: plat.fetcher
  });
  assert.equal(denySales.status, 403);

  // KTTH creates dynamic fund WITH Sheet env configured -> 200 + 2-way synced, 0 B2 touched
  const createdRes = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', ktthJwt, {
      action: 'create_reserve_fund_2027',
      year: 2027,
      label: 'Đào tạo nội bộ 2027',
      annualBudget: 100000000,
      fromMonth: 3,
      toMonth: 8
    }),
    env: envWithSheet,
    fetcher: plat.fetcher
  });
  assert.equal(createdRes.status, 200);
  const createdJson = await createdRes.json();
  assert.equal(createdJson.code, 'DP-DAO-TAO-NOI-BO-2027');
  assert.equal(createdJson.mutatedSheetB2, false);
  assert.equal(createdJson.sheetSync.synced, true);
  assert.equal(plat.sheetRequests.some((r) => String(r.url).includes('B2')), false, 'MUST NEVER mutate B2');

  // Optimistic lock mismatch -> 409 RESERVE_FUND_VERSION_CONFLICT
  const conflictRes = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', ktthJwt, {
      action: 'save_reserve_fund_2027',
      year: 2027,
      code: 'DP-DAO-TAO-NOI-BO-2027',
      label: 'Tên mới',
      annualBudget: 120000000,
      expectedLockVersion: 99
    }),
    env: envWithSheet,
    fetcher: plat.fetcher
  });
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).error, 'RESERVE_FUND_VERSION_CONFLICT');

  // Valid save with rename & no Sheet env -> saves Firestore, Fail-Closed sheetSync errorCode
  const savedRes = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', ktthJwt, {
      action: 'save_reserve_fund_2027',
      year: 2027,
      code: 'DP-DAO-TAO-NOI-BO-2027',
      label: 'Đào tạo & Hội thảo 2027',
      annualBudget: 120000000,
      fromMonth: 3,
      toMonth: 8,
      expectedLockVersion: 1
    }),
    env: envNoSheet,
    fetcher: plat.fetcher
  });
  assert.equal(savedRes.status, 200);
  const savedJson = await savedRes.json();
  assert.equal(savedJson.fund.code, 'DP-DAO-TAO-NOI-BO-2027', 'Rename MUST keep original code');
  assert.equal(savedJson.fund.label, 'Đào tạo & Hội thảo 2027');
  assert.equal(savedJson.lockVersion, 2);
  assert.equal(savedJson.sheetSync.synced, false);
  assert.equal(savedJson.sheetSync.errorCode, 'RECONCILE_2027_SHEET_ENV_UNCONFIGURED');
});

test('v6.11.62 Wave 0 [TC06] M35.12: OpsXlsxBuilder [$-409]#,##0;-[$-409]#,##0;0 + coerceAccountingNumberCell (-250000/0/+) & ops-reports gsheet en_US', async () => {
  const xlsx = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const reportsSrc = readRepo('functions/api/ops-reports.js');

  assert.equal(xlsx.ACCOUNTING_NUMBER_FORMAT_CODE, '[$-409]#,##0;-[$-409]#,##0;0');
  assert.ok(xlsx.ACCOUNTING_NUMBER_FORMAT_CODE.includes('#,##0'));

  assert.equal(xlsx.coerceAccountingNumberCell(1500000), 1500000);
  assert.equal(xlsx.coerceAccountingNumberCell(0), 0);
  assert.equal(xlsx.coerceAccountingNumberCell(-250000), -250000);
  assert.equal(xlsx.coerceAccountingNumberCell('-250,000'), -250000);
  assert.equal(xlsx.coerceAccountingNumberCell('-250.000 đ'), -250000);
  assert.equal(xlsx.coerceAccountingNumberCell('(250,000)'), -250000);
  assert.equal(xlsx.coerceAccountingNumberCell('1,200,000'), 1200000);
  assert.equal(xlsx.coerceAccountingNumberCell(null), null);
  assert.equal(xlsx.coerceAccountingNumberCell(''), null);
  assert.equal(xlsx.coerceAccountingNumberCell('Chưa có'), null);

  // Build real XLSX bytes with positive, zero, and negative accounting adjustments
  const bytes = xlsx.buildOpsWorkbookXlsx({
    sheets: [
      {
        name: 'KeToan',
        columns: [
          { key: 'desc', header: 'Diễn giải', type: 'string' },
          { key: 'amount', header: 'Số tiền', type: 'number' }
        ],
        rows: [
          { desc: 'Thu đơn', amount: 3000000 },
          { desc: 'Không phát sinh', amount: 0 },
          { desc: 'Điều chỉnh giảm', amount: -250000 }
        ]
      }
    ]
  });
  const xmlText = Buffer.from(bytes).toString('utf8');
  assert.ok(xmlText.includes('formatCode="[$-409]#,##0;-[$-409]#,##0;0"'));
  assert.ok(xmlText.includes('<v>3000000</v>'));
  assert.ok(xmlText.includes('<v>0</v>'));
  assert.ok(xmlText.includes('<v>-250000</v>'));

  // Verify ops-reports gsheet export sets locale en_US & explicit comma format
  assert.ok(reportsSrc.includes("locale: 'en_US'"));
  assert.ok(reportsSrc.includes("pattern: '#,##0;-#,##0;0'") || reportsSrc.includes("pattern: '[$-409]#,##0;-[$-409]#,##0;0'"));
});

test('v6.11.62 Wave 0 [TC07] opsFirestore writable check, OpsClient 4 new Wave 0 methods & Zero-Emoji hygiene across all 7 owned files', async () => {
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const BRIDGE_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
  const FORBIDDEN_PRICE = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';

  assert.equal(fsLib.resolveReconcile2027WritableSheetId({}, {}).ok, false);
  assert.equal(fsLib.resolveReconcile2027WritableSheetId({ RECONCILE_2027_SHEET_ID: BRIDGE_ID }, {}).ok, true);
  assert.equal(fsLib.resolveReconcile2027WritableSheetId({ RECONCILE_2027_SHEET_ID: FORBIDDEN_PRICE }, {}).ok, false);

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok-w0',
    transport: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });
  await client.saveReserveFund2027({ code: 'DP-DULICH', annualBudget: 120000000 });
  await client.createReserveFund2027({ label: 'Đào tạo' });
  await client.syncCommissionPolicies2027({ dataEnv: 'pilot' });
  await client.syncReconcile2027Sheet({ tab: 'TK công ty' });

  assert.deepEqual(
    calls.map((c) => [c.url, c.body.action]),
    [
      ['/api/ops-reports', 'save_reserve_fund_2027'],
      ['/api/ops-reports', 'create_reserve_fund_2027'],
      ['/api/ops-commissions', 'sync_commission_policies_2027'],
      ['/api/ops-reconcile', 'sync_reconcile_2027_sheet']
    ]
  );
  assert.ok(calls[0].body.clientRequestId);
  assert.ok(calls[1].body.clientRequestId);

  // Zero Unicode Emoji audit across all 7 owned files + this test file
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    'functions/_lib/opsFinanceSchema.js',
    'functions/_lib/kpiSheetSync.js',
    'functions/_lib/reserveFund2027Engine.js',
    'functions/_lib/opsFirestore.js',
    'functions/api/ops-reports.js',
    'src/utils/OpsXlsxBuilder.js',
    'src/utils/OpsClient.js',
    'tests/v61162_t35_b1_wave0.test.cjs'
  ]) {
    assert.equal(emojiRe.test(readRepo(rel)), false, `Zero-Emoji violated in ${rel}`);
  }
});
