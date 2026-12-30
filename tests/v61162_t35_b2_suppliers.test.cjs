'use strict';

/**
 * Times Travel CTV v6.11.62 — Thẻ 35, Đợt 2/5 (`w1-suppliers`)
 * Comprehensive Acceptance & Regression Tests for:
 *  - M35.01: 3-tier Supplier Phone Sync (KS TOÀN QUỐC G -> COMMIT F separate/fallback -> KS KHÁC I coded-only),
 *            text-preserving format (+84, leading 0, multi-number, Sales notes), blank-source Zero-Wipe (`phoneNeedsReview`),
 *            100% Public CTV Isolation (`portal_public/supplier_memberships`), UI tel:/Copy & internal RBAC.
 *  - M35.02: New/Edited Hotel Web -> Nguồn hàng sync (`KS TOÀN QUỐC` B/D/G/S/T, `EMAIL NHÀ CUNG CẤP` A..D/I without overwriting To/CC,
 *            `COMMIT - VOUCHER - TOP ACCOUNT` A/B/C/V/W/X ONLY when classified Commit/Voucher/Top Account),
 *            2-phase uncoded row attach (25 rows), non-hotel block, Hoiana hidden preservation, `sheetWritebackDryRun`.
 *  - M35.03: Content Owner Col H (`PHÂN CÔNG`, ignoring Col N `PHỤ TRÁCH NGUỒN`) with strict Q1=A & Q2=A rules
 *            (`KIM MINH`/`KIỀU THẢO` -> `Chờ đối chiếu`, `VŨ LINH`/`ĐẶNG XUÂN` -> keep name + resigned/on-leave warning,
 *            blank -> `Chưa phân công`, 0 new staff IDs), GAS route fix `sync_commit_sheet_to_web`,
 *            GAS `gas_nguon_hang_autosync.gs` contract, UI `OpsSuppliersView` & `OpsCommit2027View` display + staff filter.
 *  - Hygiene: ZERO Unicode Emoji & ZERO External CDN across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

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

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

const MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
const FORBIDDEN_PRICE_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';

function makeRsa(kid = 'kid-v61162-b2-sup') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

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

function makeKsHeaderRow() {
  const r = new Array(20).fill('');
  r[0] = 'MIỀN';
  r[1] = 'KHU VỰC';
  r[2] = 'HẠNG SAO';
  r[3] = 'TÊN KHÁCH SẠN';
  r[5] = 'EMAIL ĐẶT PHÒNG / LIÊN HỆ';
  r[6] = 'SĐT / LIÊN HỆ KS';
  r[7] = 'PHỤ TRÁCH NGUỒN';
  r[13] = 'GHI CHÚ';
  r[15] = 'LINK PRODUCT GỐC';
  r[17] = 'TTKS ID';
  r[18] = 'MÃ NCC WEB';
  r[19] = 'ID WEB';
  return r;
}

function makeKsRow({
  mien = 'Miền Trung',
  region = 'ĐÀ NẴNG',
  star = '5*',
  name = 'HOTEL SAMPLE',
  email = '',
  phone = '',
  sourceOwner = 'SP Nguồn',
  note = 'Ghi chú SP',
  productLink = 'https://docs.google.com/spreadsheets/d/x#gid=1',
  colS = '',
  colT = ''
} = {}) {
  const r = new Array(20).fill('');
  r[0] = mien;
  r[1] = region;
  r[2] = star;
  r[3] = name;
  r[5] = email;
  r[6] = phone;
  r[7] = sourceOwner;
  r[13] = note;
  r[15] = productLink;
  r[18] = colS;
  r[19] = colT;
  return r;
}

function makeCommitHeaderRow() {
  const r = new Array(24).fill('');
  r[0] = 'PHÂN LOẠI';
  r[1] = 'KHU VỰC';
  r[2] = 'TÊN KHÁCH SẠN / RESORT';
  r[4] = 'EMAIL ĐẶT PHÒNG / LIÊN HỆ';
  r[5] = 'SĐT / LIÊN HỆ KS';
  r[7] = 'PHÂN CÔNG';
  r[13] = 'PHỤ TRÁCH NGUỒN';
  r[21] = 'MÃ NCC WEB';
  r[22] = 'HIỆN TRÊN CTV';
  r[23] = 'NHÓM HIỂN THỊ CTV';
  return r;
}

function makeCommitRow({
  category = 'COMMIT',
  region = 'HẠ LONG',
  name = 'DOLPHIN HA LONG CRUISE 6*',
  phoneF = '',
  contentOwnerH = '',
  sourceOwnerN = 'Ngọc Hoa',
  colV = '',
  colW = 'TRUE',
  colX = 'COMMIT'
} = {}) {
  const r = new Array(24).fill('');
  r[0] = category;
  r[1] = region;
  r[2] = name;
  r[5] = phoneF;
  r[7] = contentOwnerH;
  r[13] = sourceOwnerN;
  r[21] = colV;
  r[22] = colW;
  r[23] = colX;
  return r;
}

function makeKsKhacHeaderRow() {
  const r = new Array(10).fill('');
  r[2] = 'MÃ NCC WEB';
  r[4] = 'KHU VỰC';
  r[5] = 'TÊN KS CHUẨN';
  r[8] = 'SĐT / LIÊN HỆ';
  return r;
}

function makeKsKhacRow({ colC = '', region = 'QUẢNG BÌNH', name = 'KS KHAC', phoneI = '' } = {}) {
  const r = new Array(10).fill('');
  r[2] = colC;
  r[4] = region;
  r[5] = name;
  r[8] = phoneI;
  return r;
}

function makeEmailHeaderRow() {
  return ['Mã NCC', 'Tên cơ sở', 'Loại NCC', 'Khu vực', 'Email chính (To)', 'Email CC', 'Trạng thái email', 'TTKS ID', 'ID cơ sở CTV'];
}

function makeNccHeaderRow() {
  return ['Mã NCC', 'Nhà cung cấp', 'Loại dịch vụ', 'Phạm vi', 'Quỹ', 'Link', 'Trạng thái', 'Ghi chú', 'ID NCC'];
}

function makeMockPlatform(edgeAuth, pubJwk, {
  ksGrid = null,
  commitGrid = null,
  ksKhacGrid = null,
  emailGrid = null,
  nccGrid = null
} = {}) {
  const docs = new Map();
  const sheetsWriteCalls = [];
  const sheetsBatchUpdates = [];
  let txSeq = 1;

  const state = {
    ksGrid: ksGrid ? structuredClone(ksGrid) : [makeKsHeaderRow()],
    commitGrid: commitGrid ? structuredClone(commitGrid) : [makeCommitHeaderRow()],
    ksKhacGrid: ksKhacGrid ? structuredClone(ksKhacGrid) : [makeKsKhacHeaderRow()],
    emailGrid: emailGrid ? structuredClone(emailGrid) : [makeEmailHeaderRow()],
    nccGrid: nccGrid ? structuredClone(nccGrid) : [makeNccHeaderRow()]
  };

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

  function colLettersToIndex(letters) {
    let idx = 0;
    const up = String(letters || '').toUpperCase();
    for (let i = 0; i < up.length; i += 1) idx = idx * 26 + (up.charCodeAt(i) - 64);
    return idx - 1;
  }

  function applyRangeToGrid(rangeStr, values) {
    const m = /^'?([^'!]+)'?!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i.exec(String(rangeStr || '').trim());
    if (!m) return;
    const rawTab = m[1].replace(/''/g, "'");
    const startCol = colLettersToIndex(m[2]);
    const startRow = Number(m[3]);
    let targetGrid = null;
    let baseRow = 1;
    if (rawTab === 'KS TOÀN QUỐC') { targetGrid = state.ksGrid; baseRow = 5; }
    else if (rawTab === 'COMMIT - VOUCHER - TOP ACCOUNT') { targetGrid = state.commitGrid; baseRow = 5; }
    else if (rawTab === 'KHÁCH SẠN KHÁC') { targetGrid = state.ksKhacGrid; baseRow = 5; }
    else if (rawTab === 'EMAIL NHÀ CUNG CẤP') { targetGrid = state.emailGrid; baseRow = 3; }
    else if (rawTab === 'NCC DỊCH VỤ') { targetGrid = state.nccGrid; baseRow = 3; }
    if (!targetGrid) return;
    for (let rOff = 0; rOff < (values || []).length; rOff += 1) {
      const idx = (startRow + rOff) - baseRow;
      if (idx < 0) continue;
      while (targetGrid.length <= idx) targetGrid.push([]);
      const rowVals = Array.isArray(values[rOff]) ? values[rOff] : [];
      for (let cOff = 0; cOff < rowVals.length; cOff += 1) {
        targetGrid[idx][startCol + cOff] = rowVals[cOff];
      }
    }
  }

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-30T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61162-b2-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (method !== 'GET') sheetsWriteCalls.push({ url, method, body: init.body || '' });
      if (url.includes('fields=sheets.properties')) {
        return new Response(JSON.stringify({
          sheets: [
            { properties: { sheetId: 1901000001, title: 'KS TOÀN QUỐC' } },
            { properties: { sheetId: 1901000002, title: 'COMMIT - VOUCHER - TOP ACCOUNT' } },
            { properties: { sheetId: 1677000002, title: 'KHÁCH SẠN KHÁC' } },
            { properties: { sheetId: 2026122007, title: 'EMAIL NHÀ CUNG CẤP' } },
            { properties: { sheetId: 2026122731, title: 'NCC DỊCH VỤ' } }
          ]
        }), { status: 200 });
      }
      if (url.includes('/values:batchGet')) {
        const parsedUrl = new URL(url);
        const requestedRanges = parsedUrl.searchParams.getAll('ranges');
        const valueRanges = requestedRanges.map((rng) => {
          if (rng.includes('KS TOÀN QUỐC')) return { range: rng, values: structuredClone(state.ksGrid) };
          if (rng.includes('COMMIT - VOUCHER - TOP ACCOUNT')) return { range: rng, values: structuredClone(state.commitGrid) };
          if (rng.includes('KHÁCH SẠN KHÁC')) return { range: rng, values: structuredClone(state.ksKhacGrid) };
          if (rng.includes('NCC DỊCH VỤ')) return { range: rng, values: structuredClone(state.nccGrid) };
          return { range: rng, values: structuredClone(state.emailGrid) };
        });
        return new Response(JSON.stringify({ valueRanges }), { status: 200 });
      }
      if (url.includes('/values:batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsBatchUpdates.push({ url, payload });
        for (const item of (payload.data || [])) applyRangeToGrid(item.range, item.values);
        return new Response(JSON.stringify({ totalUpdatedCells: (payload.data || []).length }), { status: 200 });
      }
      if (url.includes('/values/')) {
        const dec = decodeURIComponent(url);
        if (dec.includes('COMMIT - VOUCHER - TOP ACCOUNT')) {
          return new Response(JSON.stringify({ values: structuredClone(state.commitGrid) }), { status: 200 });
        }
        if (dec.includes('KHÁCH SẠN KHÁC')) {
          return new Response(JSON.stringify({ values: structuredClone(state.ksKhacGrid) }), { status: 200 });
        }
        if (dec.includes('EMAIL NHÀ CUNG CẤP')) {
          return new Response(JSON.stringify({ values: structuredClone(state.emailGrid) }), { status: 200 });
        }
        return new Response(JSON.stringify({ values: structuredClone(state.ksGrid) }), { status: 200 });
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });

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

  return { docs, state, setDoc, getDoc, listCollection, fetcher, sheetsWriteCalls, sheetsBatchUpdates };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SUPPLIER_MASTER_SHEET_ID: MASTER_SHEET_ID,
    TT_BRIDGE_HMAC_SECRET: 'bridge-secret-t35-b2',
    ...extra
  };
}

function seedStaff(platform) {
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', supplierMasterSheetId: MASTER_SHEET_ID });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    name: 'Founder',
    staffRole: 'founder',
    isSuperAdmin: true,
    active: true,
    permissions: { ops_access: true, ops_suppliers: true, ops_finance: true }
  });
  platform.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    staffId: 'NV010',
    name: 'Sales User',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true }
  });
  // Real-case + arbitrary staff profiles for M35.03 (Q1=A & Q2=A)
  platform.setDoc('ops_staff_profiles/NV003', {
    staffId: 'NV003',
    fullName: 'Kiều Phương Thảo',
    status: 'ĐANG LÀM',
    active: true
  });
  platform.setDoc('ops_staff_profiles/NV018', {
    staffId: 'NV018',
    fullName: 'Ngô Thị Minh',
    status: 'ĐANG LÀM',
    active: true
  });
  platform.setDoc('ops_staff_profiles/NV021', {
    staffId: 'NV021',
    fullName: 'Hồng Trang',
    status: 'ĐANG LÀM',
    active: true
  });
  platform.setDoc('ops_staff_profiles/NV027', {
    staffId: 'NV027',
    fullName: 'Vũ Thị Linh',
    status: 'ĐÃ NGHỈ',
    stableKey: 'HIST:NV027:31',
    isHistoricalKey: true,
    active: false
  });
  platform.setDoc('ops_staff_profiles/NV028', {
    staffId: 'NV028',
    fullName: 'Đặng Thị Xuân',
    status: 'TẠM NGHỈ',
    active: true
  });
}

async function callApi(opsSuppliers, env, platform, jwt, body, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Origin: 'https://ctv.timestravel.vn',
    ...extraHeaders
  };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const res = await opsSuppliers.onRequestPost({
    request: req,
    env,
    fetcher: platform.fetcher,
    nowMs: Date.parse('2026-12-30T10:00:00Z')
  });
  const data = await res.json();
  return { status: res.status, data };
}

/* ============================================================================
 * 1. M35.01: 3-tier phone sync engine + text preservation + Zero-Wipe blank guard
 * ============================================================================ */
test('M35.01 [1/8]: 3-tier phone sync preserves verbatim text (+84/0/multi/notes), separates G vs F, ignores uncoded KS KHÁC & never wipes verified Web phone on blank G', async () => {
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const suppliers = [
    { supplierCode: 'KS0007', facilityId: 'fac-voco', name: 'VOCO BA NA HILLS 5*', phone: '', active: true },
    { supplierCode: 'NCC-000054', facilityId: 'fac-dolphin', name: 'DOLPHIN HA LONG CRUISE 6*', phone: '', active: true },
    { supplierCode: 'NCC-000014', facilityId: 'fac-sig', name: 'THE SIGNATURE HOTEL', phone: '0258 352 9999 (Sales cũ)', phoneRawText: '0258 352 9999 (Sales cũ)', active: true },
    { supplierCode: 'NCC-000101', facilityId: 'fac-mt-nb', name: 'Mường Thanh Luxury Ninh Bình', phone: '', active: true },
    { supplierCode: 'KS0055', facilityId: 'fac-commit-only', name: 'KS Fallback Commit', phone: '', active: true },
    { supplierCode: 'KS0056', facilityId: 'fac-ksk-only', name: 'KS Fallback Khác', phone: '', active: true }
  ];

  const ksValues = [
    makeKsHeaderRow(),
    makeKsRow({ name: 'VOCO BA NA HILLS 5*', phone: '0236 3886 999', colS: 'KS0007', colT: 'fac-voco' }),
    makeKsRow({ name: 'DOLPHIN HA LONG CRUISE 6*', phone: '+84 203 388 8888 (Lễ tân)', colS: 'NCC-000054', colT: 'fac-dolphin' }),
    // Blank G cell (real live case NCC-000014 G297) -> MUST preserve verified Web phone & set phoneNeedsReview=true
    makeKsRow({ name: 'THE SIGNATURE HOTEL', phone: '', colS: 'NCC-000014', colT: 'fac-sig' }),
    makeKsRow({ name: 'Mường Thanh Luxury Ninh Bình', phone: '0229 3860 888 / 0338 260 495', colS: 'NCC-000101', colT: 'fac-mt-nb' }),
    makeKsRow({ name: 'KS Fallback Commit', phone: '', colS: 'KS0055', colT: 'fac-commit-only' })
  ];

  const commitValues = [
    makeCommitHeaderRow(),
    // Differs from KS col G -> MUST keep BOTH separately (phoneRawText + commitContactPhone)!
    makeCommitRow({ name: 'DOLPHIN HA LONG CRUISE 6*', phoneF: '084 32 664 8288 (Ms. Hoa)', colV: 'NCC-000054' }),
    // KS col G is blank -> fallback to COMMIT col F!
    makeCommitRow({ name: 'KS Fallback Commit', phoneF: '+84 905 777 888', colV: 'KS0055' })
  ];

  const ksKhacValues = [
    makeKsKhacHeaderRow(),
    // Coded C -> fallback when both G & F are absent
    makeKsKhacRow({ colC: 'KS0056', name: 'KS Fallback Khác', phoneI: '0859 227 199 / 0825 765 588' }),
    // Coded C with different I than G -> does NOT overwrite G!
    makeKsKhacRow({ colC: 'NCC-000101', name: 'Mường Thanh Luxury Ninh Bình', phoneI: '0338 260 495 / 0977 260 495' }),
    // Uncoded row (blank C) -> MUST be ignored, NEVER creates new supplier!
    makeKsKhacRow({ colC: '', name: 'KS CHƯA GHÉP MÃ', phoneI: '0999 000 111' })
  ];

  const plan = opsSuppliers.planSupplierPhonesThreeTierSync({
    suppliers,
    ksValues,
    commitValues,
    ksKhacValues,
    nowIso: '2026-12-30T10:00:00Z'
  });

  assert.equal(plan.ok, true);
  assert.equal(plan.summary.createdNewSuppliers, 0);
  assert.equal(plan.summary.ignoredUncodedKsKhacCount, 1);

  const byCode = new Map(plan.updates.map((u) => [u.supplierCode, u.nextDoc]));

  // 1) Verbatim leading-0 + spaces preserved
  assert.equal(byCode.get('KS0007').phoneRawText, '0236 3886 999');
  assert.equal(byCode.get('KS0007').phone, '0236 3886 999');
  assert.equal(byCode.get('KS0007').phoneNeedsReview, false);

  // 2) G vs F different -> keep BOTH separately, zero overwrite!
  assert.equal(byCode.get('NCC-000054').phoneRawText, '+84 203 388 8888 (Lễ tân)');
  assert.equal(byCode.get('NCC-000054').commitContactPhone, '084 32 664 8288 (Ms. Hoa)');
  assert.equal(plan.summary.separateCommitPhoneCount, 1);

  // 3) Blank G (NCC-000014) -> preserves verified Web phone & marks phoneNeedsReview: true
  assert.equal(byCode.get('NCC-000014').phoneRawText, '0258 352 9999 (Sales cũ)');
  assert.equal(byCode.get('NCC-000014').phone, '0258 352 9999 (Sales cũ)');
  assert.equal(byCode.get('NCC-000014').phoneNeedsReview, true);
  assert.equal(plan.summary.preservedWebPhoneCount, 1);

  // 4) Tier 1 G beats Tier 3 I (never overwrites G), stores secondary separately
  assert.equal(byCode.get('NCC-000101').phoneRawText, '0229 3860 888 / 0338 260 495');
  assert.equal(byCode.get('NCC-000101').secondaryContactPhone, '0338 260 495 / 0977 260 495');

  // 5) Fallback to Tier 2 F when G is blank
  assert.equal(byCode.get('KS0055').phoneRawText, '+84 905 777 888');
  assert.equal(byCode.get('KS0055').phoneSource, 'commit_fallback');

  // 6) Fallback to Tier 3 I when coded C matches existing Web supplier
  assert.equal(byCode.get('KS0056').phoneRawText, '0859 227 199 / 0825 765 588');
  assert.equal(byCode.get('KS0056').phoneSource, 'ks_khac_fallback');
  assert.equal(plan.summary.ksKhacFallbackCount, 1);

  // 7) Dialable tel: extraction keeps raw text intact while extracting valid numbers
  const dialables = opsSuppliers.extractDialablePhonesFromText('+84 203 388 8888 / 0905 123 456 (Ms. Hoa)');
  assert.deepEqual(dialables.map((d) => d.tel), ['+842033888888', '0905123456']);
});

/* ============================================================================
 * 2. M35.01: API sync_supplier_phones_from_sheet + text-preserving create/update + 0 CTV Leak
 * ============================================================================ */
test('M35.01 [2/8]: API phone sync (JWT + Bridge secret), create/update preserve text format & 100% blocked from portal_public/supplier_memberships', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const syncEngine = await importEsm('functions', '_lib', 'serviceSuppliersSyncEngine.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: [
      makeKsHeaderRow(),
      makeKsRow({ name: 'VOCO BA NA HILLS 5*', phone: '0236 3886 999 / +84 905 888 999 (Ms. Lan)', colS: 'KS0007', colT: 'fac-voco' })
    ],
    commitGrid: [
      makeCommitHeaderRow(),
      makeCommitRow({ name: 'VOCO BA NA HILLS 5*', phoneF: '0911 222 333 (Commit)', colV: 'KS0007', contentOwnerH: 'Hồng Trang' })
    ]
  });
  const env = makeEnv();
  seedStaff(platform);
  platform.setDoc('ops_suppliers/KS0007', {
    supplierCode: 'KS0007',
    facilityId: 'fac-voco',
    serviceType: 'hotel',
    name: 'VOCO BA NA HILLS 5*',
    region: 'ĐÀ NẴNG',
    hasCommit: true,
    fundGroups: ['commit'],
    active: true
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-f-p1', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'uid-s-p1', email: 'sales@timestravel.vn', role: 'sales' });

  // Sales blocked 403
  const salesRes = await callApi(opsSuppliers, env, platform, salesJwt, { action: 'sync_supplier_phones_from_sheet' });
  assert.equal(salesRes.status, 403);

  // Forbidden price sheet blocked 403
  const forbRes = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_supplier_phones_from_sheet',
    sheetId: FORBIDDEN_PRICE_SHEET_ID
  });
  assert.equal(forbRes.status, 403);

  // GAS Bridge call succeeds 200 and writes verbatim phones
  const bridgeRes = await callApi(
    opsSuppliers,
    env,
    platform,
    '',
    { action: 'sync_supplier_phones_from_sheet', dryRun: false },
    { 'X-TT-Bridge-Secret': 'bridge-secret-t35-b2' }
  );
  assert.equal(bridgeRes.status, 200);
  assert.equal(bridgeRes.data.ok, true);
  assert.equal(bridgeRes.data.summary.updatedCount, 1);

  const savedVoco = platform.getDoc('ops_suppliers/KS0007');
  assert.equal(savedVoco.phone, '0236 3886 999 / +84 905 888 999 (Ms. Lan)');
  assert.equal(savedVoco.phoneRawText, '0236 3886 999 / +84 905 888 999 (Ms. Lan)');
  assert.equal(savedVoco.commitContactPhone, '0911 222 333 (Commit)');

  // Public CTV projection MUST strip 100% of phone* & contentOwner* fields!
  const proj = syncEngine.buildPublicSupplierMembershipsProjection({}, {
    ...savedVoco,
    contentOwnerRaw: 'Hồng Trang',
    contentOwnerStaffId: 'NV021',
    contentOwnerName: 'Hồng Trang',
    contentOwnerStatus: 'matched',
    contentOwnerWarning: ''
  });
  const leaked = syncEngine.findLeakedSensitiveKeysInPublicDoc(proj.membershipsDoc);
  assert.deepEqual(leaked, [], 'Zero phone* or contentOwner* fields may leak to portal_public/supplier_memberships');
  const pubEntry = proj.membershipsDoc.bySupplierCode.KS0007;
  assert.equal(pubEntry.phone, undefined);
  assert.equal(pubEntry.phoneRawText, undefined);
  assert.equal(pubEntry.commitContactPhone, undefined);
  assert.equal(pubEntry.phoneNeedsReview, undefined);
  assert.equal(pubEntry.contentOwnerRaw, undefined);
  assert.equal(pubEntry.contentOwnerStaffId, undefined);
  assert.equal(pubEntry.contentOwnerName, undefined);

  // Manual update preserves verbatim text phone format
  const updRes = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'update',
    supplierCode: 'KS0007',
    skipSheetWriteback: true,
    patch: { phone: '+84 236 3886 999 (Hotline 24/7)' }
  });
  assert.equal(updRes.status, 200);
  assert.equal(updRes.data.supplier.phone, '+84 236 3886 999 (Hotline 24/7)');
  assert.equal(updRes.data.supplier.phoneRawText, '+84 236 3886 999 (Hotline 24/7)');
});

/* ============================================================================
 * 3. M35.02: Create/Update hotel -> KS TOÀN QUỐC + EMAIL NCC + conditional COMMIT;
 *            non-hotel blocked; sheetWritebackDryRun=true makes 0 Sheets writes
 * ============================================================================ */
test('M35.02 [3/8]: Create/Update hotel syncs 1 row KS (B/D/G/S/T preserving P/H/N), EMAIL (preserving To/CC), COMMIT (only when classified), blocks non-hotel & supports dry-run', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: [
      makeKsHeaderRow(),
      makeKsRow({
        region: 'ĐÀ NẴNG',
        name: 'EXISTING HOTEL A',
        phone: '0236 111 2222',
        sourceOwner: 'Ngọc Hoa',
        note: 'Ghi chú SP bảo toàn',
        productLink: 'https://docs.google.com/spreadsheets/d/prod#gid=99',
        colS: 'KS0001',
        colT: 'fac-exist-a'
      })
    ],
    emailGrid: [
      makeEmailHeaderRow(),
      ['KS0001', 'EXISTING HOTEL A', 'Khách sạn', 'ĐÀ NẴNG', 'rsvn@exist-a.vn', 'sales@exist-a.vn', 'Đã xác minh', '', 'fac-exist-a']
    ],
    commitGrid: [
      makeCommitHeaderRow(),
      makeCommitRow({
        category: 'VOUCHER',
        region: 'ĐÀ NẴNG',
        name: 'EXISTING HOTEL A',
        contentOwnerH: 'HỒNG TRANG',
        sourceOwnerN: 'Ngọc Hoa',
        colV: 'KS0001',
        colW: 'TRUE',
        colX: 'VOUCHER'
      })
    ]
  });
  const env = makeEnv();
  seedStaff(platform);
  platform.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    facilityId: 'fac-exist-a',
    serviceType: 'hotel',
    name: 'EXISTING HOTEL A',
    region: 'ĐÀ NẴNG',
    phone: '0236 111 2222',
    phoneRawText: '0236 111 2222',
    bookingEmail: 'rsvn@exist-a.vn',
    bookingCcEmails: ['sales@exist-a.vn'],
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh',
    hasVoucher: true,
    fundGroups: ['voucher'],
    active: true
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-f-m02', email: 'founder@timestravel.vn', isSuperAdmin: true });

  // 3a) Dry-run create new Commit hotel -> 0 HTTP writes to Sheets!
  const dryCreate = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'create',
    name: 'DRY RUN RESORT 5*',
    serviceType: 'hotel',
    region: 'PHÚ QUỐC',
    phone: '+84 297 399 8888 (Ms. Chi)',
    hasCommit: true,
    fundGroups: ['commit'],
    sheetWritebackDryRun: true
  });
  assert.equal(dryCreate.status, 201);
  assert.equal(dryCreate.data.masterSheetWriteback.dryRun, true);
  assert.equal(dryCreate.data.commitSheetWriteback.dryRun, true);
  assert.equal(dryCreate.data.commitSheetWriteback.action, 'appended_vwx');
  assert.equal(platform.sheetsWriteCalls.length, 0, 'sheetWritebackDryRun=true must execute strictly 0 Sheets writes');

  // 3b) Live create standard hotel (NO Commit/Voucher/Top Account) -> 1 row KS (with Col G), 1 row EMAIL (no phone col), 0 row COMMIT
  const createNormal = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'create',
    name: 'SUNRISE BEACH HOTEL',
    serviceType: 'hotel',
    region: 'NHA TRANG',
    phone: '0258 388 9999',
    facilityId: 'fac-sunrise-nt'
  });
  assert.equal(createNormal.status, 201);
  assert.equal(createNormal.data.masterSheetWriteback.syncedKsToanQuocTab, true);
  assert.equal(createNormal.data.masterSheetWriteback.syncedEmailTab, true);
  assert.equal(createNormal.data.commitSheetWriteback, undefined, 'Standard hotel must NOT write to COMMIT tab');
  const ksAppended = platform.state.ksGrid[2];
  assert.equal(ksAppended[1], 'NHA TRANG');
  assert.equal(ksAppended[3], 'SUNRISE BEACH HOTEL');
  assert.equal(ksAppended[6], '0258 388 9999', 'Col G must contain confirmed text phone');
  assert.equal(ksAppended[18], createNormal.data.supplier.supplierCode);
  assert.equal(ksAppended[19], 'fac-sunrise-nt');
  // EMAIL tab has exactly 9 cols A..I (NO phone column added!)
  assert.equal(platform.state.emailGrid[2].length, 9);
  assert.equal(platform.state.commitGrid.length, 2, 'COMMIT tab must remain untouched for standard hotel');

  // 3c) Live create Commit hotel -> writes KS + EMAIL + 1 new row COMMIT (A/B/C + V/W/X only, H/N untouched)
  const createCommit = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'create',
    name: 'PREMIER VILLAGE COMMIT 5*',
    serviceType: 'hotel',
    region: 'PHÚ QUỐC',
    phone: '0297 354 6666',
    hasCommit: true,
    fundGroups: ['commit'],
    facilityId: 'fac-premier-pq'
  });
  assert.equal(createCommit.status, 201);
  assert.equal(createCommit.data.commitSheetWriteback.ok, true);
  assert.equal(createCommit.data.commitSheetWriteback.action, 'appended_vwx');
  const newCommitRow = platform.state.commitGrid[2];
  assert.equal(newCommitRow[0], 'COMMIT');
  assert.equal(newCommitRow[1], 'PHÚ QUỐC');
  assert.equal(newCommitRow[2], 'PREMIER VILLAGE COMMIT 5*');
  assert.equal(newCommitRow[7], undefined, 'Must NOT touch Col H');
  assert.equal(newCommitRow[13], undefined, 'Must NOT touch Col N');
  assert.equal(newCommitRow[21], createCommit.data.supplier.supplierCode);
  assert.equal(newCommitRow[22], true);
  assert.equal(newCommitRow[23], 'COMMIT');

  // 3d) Update existing hotel name/region/phone & commit groups -> updates B/D/G preserving P/H/N, preserves EMAIL E/F/G, preserves COMMIT Col A/H/N
  const updExist = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'update',
    supplierCode: 'KS0001',
    patch: {
      name: 'EXISTING HOTEL A RENAMED',
      region: 'HỘI AN',
      phone: '+84 235 111 2222 (Mới)',
      hasCommit: true,
      hasVoucher: true,
      fundGroups: ['commit', 'voucher']
    }
  });
  assert.equal(updExist.status, 200);
  // KS row 6 (index 1): B, D, G updated; P, H, N 100% preserved!
  assert.equal(platform.state.ksGrid[1][1], 'HỘI AN');
  assert.equal(platform.state.ksGrid[1][3], 'EXISTING HOTEL A RENAMED');
  assert.equal(platform.state.ksGrid[1][6], '+84 235 111 2222 (Mới)');
  assert.equal(platform.state.ksGrid[1][7], 'Ngọc Hoa', 'Col H PHỤ TRÁCH NGUỒN must stay untouched');
  assert.equal(platform.state.ksGrid[1][13], 'Ghi chú SP bảo toàn', 'Col N GHI CHÚ must stay untouched');
  assert.equal(platform.state.ksGrid[1][15], 'https://docs.google.com/spreadsheets/d/prod#gid=99', 'Col P LINK PRODUCT must stay untouched');
  // EMAIL row 4 (index 1): To/CC/Status (E/F/G) preserved!
  assert.equal(platform.state.emailGrid[1][4], 'rsvn@exist-a.vn');
  assert.equal(platform.state.emailGrid[1][5], 'sales@exist-a.vn');
  assert.equal(platform.state.emailGrid[1][6], 'Đã xác minh');
  // COMMIT row 6 (index 1): Col A, H, N preserved; ONLY W/X updated!
  assert.equal(platform.state.commitGrid[1][0], 'VOUCHER', 'Existing COMMIT row Col A must NOT be overwritten');
  assert.equal(platform.state.commitGrid[1][7], 'HỒNG TRANG', 'Existing COMMIT row Col H must NOT be overwritten');
  assert.equal(platform.state.commitGrid[1][13], 'Ngọc Hoa', 'Existing COMMIT row Col N must NOT be overwritten');
  assert.equal(platform.state.commitGrid[1][23], 'COMMIT + VOUCHER');

  // 3e) Non-hotel service supplier (ticket) -> BLOCKED from KS TOÀN QUỐC & COMMIT, syncs EMAIL + NCC DỊCH VỤ
  const ksLenBefore = platform.state.ksGrid.length;
  const commitLenBefore = platform.state.commitGrid.length;
  const createTicket = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'create',
    name: 'VE VUI CHOI BA NA',
    serviceType: 'ticket',
    region: 'ĐÀ NẴNG',
    phone: '0236 379 1999'
  });
  assert.equal(createTicket.status, 201);
  assert.equal(createTicket.data.masterSheetWriteback.syncedKsToanQuocTab, false);
  assert.equal(createTicket.data.masterSheetWriteback.syncedNccDichVuTab, true);
  assert.equal(createTicket.data.masterSheetWriteback.syncedEmailTab, true);
  assert.equal(platform.state.ksGrid.length, ksLenBefore, 'Non-hotel MUST NOT append to KS TOÀN QUỐC');
  assert.equal(platform.state.commitGrid.length, commitLenBefore, 'Non-hotel MUST NOT append to COMMIT');
});

/* ============================================================================
 * 4. M35.02: 2-Phase Uncoded Row Attach (25 rows) + Hoiana Hidden Preservation
 * ============================================================================ */
test('M35.02 [4/8]: 2-phase attach matches uncoded KS TOÀN QUỐC row (attaching S/T without creating duplicate or touching P/H/N) & preserves Hoiana KS0008 hidden', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: [
      makeKsHeaderRow(),
      makeKsRow({
        region: 'HỘI AN',
        name: 'HOIANA RESIDENCES 5*',
        phone: '0235 3950 777',
        colS: 'KS0008',
        colT: 'fac-t30-ks0008'
      }),
      [], // blank interior row (like R209)
      // Uncoded Sheet row (Row 8 = header 5 + index 3): S & T both blank, Product link & note already exist!
      makeKsRow({
        region: 'ĐÀ LẠT',
        name: 'ANA MANDARA VILLAS DALAT',
        phone: '',
        sourceOwner: 'Minh Anh',
        note: 'Hợp đồng cũ 2026',
        productLink: 'https://docs.google.com/spreadsheets/d/dalat#gid=88',
        colS: '',
        colT: ''
      })
    ]
  });
  const env = makeEnv();
  seedStaff(platform);
  platform.setDoc('ops_suppliers/KS0008', {
    supplierCode: 'KS0008',
    facilityId: 'fac-t30-ks0008',
    serviceType: 'hotel',
    name: 'HOIANA RESIDENCES 5*',
    region: 'HỘI AN',
    catalogHidden: true,
    active: true
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-f-2p', email: 'founder@timestravel.vn', isSuperAdmin: true });

  // Phase 1: lookup uncoded Sheet candidates
  const lookup = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'find_ks_toan_quoc_uncoded_matches',
    name: 'Ana Mandara Villas Dalat',
    region: 'Đà Lạt'
  });
  assert.equal(lookup.status, 200);
  assert.equal(lookup.data.candidates.length, 1);
  assert.equal(lookup.data.candidates[0].rowNumber, 8);
  assert.equal(lookup.data.candidates[0].exactNameAndRegion, true);

  // Phase 2: create hotel with attachKsSheetRowNumber=8 -> attaches S/T (and fills blank G) without appending a duplicate row!
  const ksLenBefore = platform.state.ksGrid.length;
  const created = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'create',
    name: 'ANA MANDARA VILLAS DALAT',
    serviceType: 'hotel',
    region: 'ĐÀ LẠT',
    phone: '0263 3555 888',
    attachKsSheetRowNumber: 8,
    facilityId: 'fac-ana-dalat'
  });
  assert.equal(created.status, 201);
  assert.equal(platform.state.ksGrid.length, ksLenBefore, '2-phase attach MUST NOT append a duplicate row');
  assert.equal(created.data.masterSheetWriteback.ksToanQuocSync.plannedAttachments.length, 1);
  assert.equal(created.data.masterSheetWriteback.ksToanQuocSync.plannedAttachments[0].rowNumber, 8);
  assert.equal(platform.state.ksGrid[3][18], created.data.supplier.supplierCode);
  assert.equal(platform.state.ksGrid[3][19], 'fac-ana-dalat');
  assert.equal(platform.state.ksGrid[3][6], '0263 3555 888', 'Blank G filled on attach');
  assert.equal(platform.state.ksGrid[3][7], 'Minh Anh', 'Col H preserved');
  assert.equal(platform.state.ksGrid[3][13], 'Hợp đồng cũ 2026', 'Col N preserved');
  assert.equal(platform.state.ksGrid[3][15], 'https://docs.google.com/spreadsheets/d/dalat#gid=88', 'Col P preserved');

  // Occupied row guard: attempting to attach onto already-coded Row 6 (Hoiana KS0008) -> Fail-Closed CONFLICT!
  const occPlan = opsSuppliers.planKsToanQuocSync({
    suppliers: [{
      supplierCode: 'KS0099',
      facilityId: 'fac-other-99',
      serviceType: 'hotel',
      name: 'OTHER HOTEL',
      region: 'HỘI AN',
      attachKsSheetRowNumber: 6,
      active: true
    }],
    ksValues: platform.state.ksGrid
  });
  assert.equal(occPlan.conflicts.length, 1);
  assert.equal(occPlan.conflicts[0].status, 'CONFLICT_ATTACH_ROW_OCCUPIED');
  assert.equal(occPlan.batchUpdates.length, 0);
  // Hoiana hidden flag intact
  assert.equal(platform.getDoc('ops_suppliers/KS0008').catalogHidden, true);
});

/* ============================================================================
 * 5. M35.03: Content Owner Col H (Q1=A & Q2=A), ignores Col N, fixes GAS route `sync_commit_sheet_to_web`
 * ============================================================================ */
test('M35.03 [5/8]: Content Owner Col H enforces Q1=A & Q2=A (KIM MINH/KIỀU THẢO -> Chờ đối chiếu; VŨ LINH/ĐẶNG XUÂN -> warning; blank -> Chưa phân công), ignores Col N & fixes GAS route sync_commit_sheet_to_web', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const syncEngine = await importEsm('functions', '_lib', 'serviceSuppliersSyncEngine.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    commitGrid: [
      makeCommitHeaderRow(),
      makeCommitRow({ colV: 'NCC-000054', name: 'DOLPHIN HA LONG', contentOwnerH: 'HỒNG TRANG', sourceOwnerN: 'Ngọc Hoa', colW: 'TRUE', colX: 'VOUCHER' }),
      makeCommitRow({ colV: 'NCC-000277', name: 'MOIRE HỘI AN', contentOwnerH: 'KIM MINH', sourceOwnerN: 'Ngọc Hoa', colW: 'TRUE', colX: 'COMMIT' }),
      makeCommitRow({ colV: 'NCC-000153', name: 'THE EMPYREAN NHA TRANG', contentOwnerH: 'KIỀU THẢO', sourceOwnerN: 'Ngọc Hoa', colW: 'TRUE', colX: 'COMMIT' }),
      makeCommitRow({ colV: 'NCC-000087', name: 'INTERCONTINENTAL HA LONG', contentOwnerH: 'VŨ LINH', sourceOwnerN: 'Ngọc Hoa', colW: 'TRUE', colX: 'COMMIT' }),
      makeCommitRow({ colV: 'NCC-000139', name: 'DREAM DRAGON RESORT 5*', contentOwnerH: 'ĐẶNG XUÂN', sourceOwnerN: 'Ngọc Hoa', colW: 'TRUE', colX: 'COMMIT' }),
      makeCommitRow({ colV: 'KS0008', name: 'HOIANA RESIDENCES 5*', contentOwnerH: '', sourceOwnerN: 'Ngọc Hoa', colW: 'TRUE', colX: 'TOP ACCOUNT' })
    ]
  });
  const env = makeEnv();
  seedStaff(platform);

  for (const [code, name, extra] of [
    ['NCC-000054', 'DOLPHIN HA LONG', {}],
    ['NCC-000277', 'MOIRE HỘI AN', {}],
    ['NCC-000153', 'THE EMPYREAN NHA TRANG', {}],
    ['NCC-000087', 'INTERCONTINENTAL HA LONG', {}],
    ['NCC-000139', 'DREAM DRAGON RESORT 5*', {}],
    ['KS0008', 'HOIANA RESIDENCES 5*', { catalogHidden: true }]
  ]) {
    platform.setDoc(`ops_suppliers/${code}`, {
      supplierCode: code,
      facilityId: `fac-${code.toLowerCase()}`,
      serviceType: 'hotel',
      name,
      region: 'VN',
      active: true,
      ...extra
    });
  }

  const staffCountBefore = platform.listCollection('ops_staff_profiles').length;

  // GAS Bug Fix verification: calling action `sync_commit_sheet_to_web` with Bridge secret MUST return 200 (NOT 400 UNKNOWN_ACTION!)
  const res = await callApi(
    opsSuppliers,
    env,
    platform,
    '',
    { action: 'sync_commit_sheet_to_web', dryRun: false },
    { 'X-TT-Bridge-Secret': 'bridge-secret-t35-b2' }
  );
  assert.equal(res.status, 200, 'GAS action sync_commit_sheet_to_web must route to handleSyncCommitVoucherTopAccSheet (200 OK)');
  assert.equal(res.data.ok, true);
  assert.equal(res.data.createdNewSuppliers, 0);
  assert.equal(res.data.createdStaffProfiles, 0);
  assert.equal(platform.listCollection('ops_staff_profiles').length, staffCountBefore, 'Must NEVER create new NV staff profiles');

  // 1) Exact match: HỒNG TRANG -> NV021 matched
  const dolphin = platform.getDoc('ops_suppliers/NCC-000054');
  assert.equal(dolphin.contentOwnerStatus, 'matched');
  assert.equal(dolphin.contentOwnerStaffId, 'NV021');
  assert.equal(dolphin.contentOwnerName, 'Hồng Trang');

  // 2) Q1=A: KIM MINH (not in PHÂN QUYỀN) -> Chờ đối chiếu, NO auto-assign to NV018 Ngô Thị Minh!
  const moire = platform.getDoc('ops_suppliers/NCC-000277');
  assert.equal(moire.contentOwnerStatus, 'pending_verification');
  assert.equal(moire.contentOwnerLabel, 'Chờ đối chiếu');
  assert.equal(moire.contentOwnerStaffId, '');
  assert.equal(moire.contentOwnerRaw, 'KIM MINH');

  // 3) Q1=A: KIỀU THẢO (abbreviated active NV003 Kiều Phương Thảo) -> Chờ đối chiếu, NO auto-assign!
  const empyrean = platform.getDoc('ops_suppliers/NCC-000153');
  assert.equal(empyrean.contentOwnerStatus, 'pending_verification');
  assert.equal(empyrean.contentOwnerLabel, 'Chờ đối chiếu');
  assert.equal(empyrean.contentOwnerStaffId, '');
  assert.equal(empyrean.contentOwnerRaw, 'KIỀU THẢO');

  // 4) Q2=A: VŨ LINH (NV027 ĐÃ NGHỈ) -> keeps Sheet name + 'Nhân viên đã nghỉ' warning!
  const icHl = platform.getDoc('ops_suppliers/NCC-000087');
  assert.equal(icHl.contentOwnerStatus, 'staff_inactive_warning');
  assert.equal(icHl.contentOwnerStaffStatus, 'resigned');
  assert.equal(icHl.contentOwnerStaffId, 'NV027');
  assert.equal(icHl.contentOwnerRaw, 'VŨ LINH');
  assert.equal(icHl.contentOwnerWarning, 'Nhân viên đã nghỉ');

  // 5) Q2=A: ĐẶNG XUÂN (NV028 TẠM NGHỈ) -> keeps Sheet name + 'Nhân viên tạm nghỉ' warning!
  const dream = platform.getDoc('ops_suppliers/NCC-000139');
  assert.equal(dream.contentOwnerStatus, 'staff_inactive_warning');
  assert.equal(dream.contentOwnerStaffStatus, 'on_leave');
  assert.equal(dream.contentOwnerStaffId, 'NV028');
  assert.equal(dream.contentOwnerRaw, 'ĐẶNG XUÂN');
  assert.equal(dream.contentOwnerWarning, 'Nhân viên tạm nghỉ');

  // 6) Blank Col H -> Chưa phân công (STRICTLY ignores Col N 'Ngọc Hoa'!) + Hoiana catalogHidden preserved!
  const hoiana = platform.getDoc('ops_suppliers/KS0008');
  assert.equal(hoiana.contentOwnerStatus, 'unassigned');
  assert.equal(hoiana.contentOwnerLabel, 'Chưa phân công');
  assert.equal(hoiana.contentOwnerRaw, '');
  assert.equal(hoiana.catalogHidden, true);

  // 7) Verify portal_public/supplier_memberships leaked ZERO sensitive phone/contentOwner keys
  const pubMem = platform.getDoc('portal_public/supplier_memberships');
  assert.deepEqual(syncEngine.findLeakedSensitiveKeysInPublicDoc(pubMem), []);
});

/* ============================================================================
 * 6. GAS Script Contract Check (`scripts/gas_nguon_hang_autosync.gs`)
 * ============================================================================ */
test('M35.01-03 [6/8]: GAS gas_nguon_hang_autosync.gs watches Col G (KS), Col F & H (COMMIT), KHÁCH SẠN KHÁC, runs PHONES + COMMIT in hourlySync with Isolated-Lock 15s/25s/60s', () => {
  const gs = readText('scripts/gas_nguon_hang_autosync.gs');
  assert.match(gs, /DEBOUNCE_SEC:\s*15/);
  assert.match(gs, /LOCK_WAIT_MS:\s*25000/);
  assert.match(gs, /after\(60 \* 1000\)/);
  assert.match(gs, /sync_supplier_phones_from_sheet/);
  assert.match(gs, /sync_commit_sheet_to_web/);
  assert.match(gs, /col === 7/);
  assert.match(gs, /col === 6/);
  assert.match(gs, /col === 8/);
  assert.match(gs, /KHÁCH SẠN KHÁC/);
  assert.match(gs, /ttNguonHangRunLane_\('PHONES',\s*'hourly_reconcile'\)/);
  assert.match(gs, /ttNguonHangRunLane_\('COMMIT',\s*'hourly_reconcile'\)/);
});

/* ============================================================================
 * 7. UI DOM Tests: OpsSuppliersView & OpsCommit2027View (tel:/Copy, RBAC, Content Owner filter)
 * ============================================================================ */
test('M35.01-03 [7/8]: UI OpsSuppliersView & OpsCommit2027View render internal phone (tel:/Copy/Cần rà, blocked for CTV), Người phụ trách content & staff filters', withDom(1366, 900, async (win, doc) => {
  const supView = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const commitView = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');

  const host = doc.createElement('div');
  const c27Host = doc.createElement('div');
  doc.body.appendChild(host);
  doc.body.appendChild(c27Host);

  const mockSuppliers = [
    {
      supplierCode: 'NCC-000054',
      shortSupplierCode: 'KS054',
      facilityId: 'fac-dolphin',
      serviceType: 'hotel',
      name: 'DOLPHIN HA LONG CRUISE 6*',
      region: 'HẠ LONG',
      phone: '+84 203 388 8888 / 0905 123 456 (Ms. Hoa)',
      phoneRawText: '+84 203 388 8888 / 0905 123 456 (Ms. Hoa)',
      commitContactPhone: '084 32 664 8288',
      phoneNeedsReview: true,
      hasVoucher: true,
      fundGroups: ['voucher'],
      contentOwnerRaw: 'HỒNG TRANG',
      contentOwnerStaffId: 'NV021',
      contentOwnerName: 'Hồng Trang',
      contentOwnerStatus: 'matched',
      contentOwnerLabel: 'Hồng Trang',
      active: true
    },
    {
      supplierCode: 'NCC-000277',
      shortSupplierCode: 'KS277',
      facilityId: 'fac-moire',
      serviceType: 'hotel',
      name: 'MOIRE HỘI AN',
      region: 'HỘI AN',
      hasCommit: true,
      fundGroups: ['commit'],
      contentOwnerRaw: 'KIM MINH',
      contentOwnerStatus: 'pending_verification',
      contentOwnerLabel: 'Chờ đối chiếu',
      active: true
    },
    {
      supplierCode: 'NCC-000087',
      shortSupplierCode: 'KS087',
      facilityId: 'fac-ic',
      serviceType: 'hotel',
      name: 'INTERCONTINENTAL HA LONG',
      region: 'HẠ LONG',
      hasCommit: true,
      fundGroups: ['commit'],
      contentOwnerRaw: 'VŨ LINH',
      contentOwnerStaffId: 'NV027',
      contentOwnerName: 'VŨ LINH',
      contentOwnerStatus: 'staff_inactive_warning',
      contentOwnerStaffStatus: 'resigned',
      contentOwnerWarning: 'Nhân viên đã nghỉ',
      active: true
    },
    {
      supplierCode: 'KS0008',
      shortSupplierCode: 'KS0008',
      facilityId: 'fac-hoiana',
      serviceType: 'hotel',
      name: 'HOIANA RESIDENCES 5*',
      region: 'HỘI AN',
      hasTopAccount: true,
      fundGroups: ['top_account'],
      contentOwnerStatus: 'unassigned',
      contentOwnerLabel: 'Chưa phân công',
      active: true
    }
  ];

  let lastCreatedPayload = null;
  const mockClient = {
    async listSuppliers() { return { ok: true, suppliers: mockSuppliers, totalFacilities: 4, codedCount: 4, missingBookingEmailCount: 4 }; },
    async createSupplier(p) { lastCreatedPayload = p; return { ok: true, supplier: { supplierCode: p.supplierCode || 'KS0999', ...p } }; },
    async syncSupplierPhonesFromSheet() { return { ok: true, summary: { updatedCount: 4, preservedWebPhoneCount: 1 } }; },
    async findKsToanQuocUncodedMatches() { return { ok: true, candidates: [] }; }
  };

  // 7a) Mount as Founder -> inspect content owner filter + detail modal phone tel:/Copy + contentOwner display
  await supView.renderOpsSuppliersView(host, {
    doc,
    client: mockClient,
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true },
    onToast: () => {}
  });
  await new Promise((r) => setTimeout(r, 30));

  // Filter by staff NV021 (Hồng Trang) -> shows ONLY NCC-000054
  const ownerFilter = host.querySelector('[data-content-owner-filter="true"]');
  assert.ok(ownerFilter, 'OpsSuppliersView must render Người phụ trách content filter');
  ownerFilter.value = 'staff:NV021';
  ownerFilter.dispatchEvent(new win.Event('change', { bubbles: true }));
  let visibleRows = host.querySelectorAll('tbody tr[data-supplier-code]');
  assert.equal(visibleRows.length, 1);
  assert.equal(visibleRows[0].getAttribute('data-supplier-code'), 'NCC-000054');

  // Filter by Chờ đối chiếu -> shows ONLY MOIRE HỘI AN
  const ownerFilter2 = host.querySelector('[data-content-owner-filter="true"]');
  ownerFilter2.value = '__pending_verification__';
  ownerFilter2.dispatchEvent(new win.Event('change', { bubbles: true }));
  visibleRows = host.querySelectorAll('tbody tr[data-supplier-code]');
  assert.equal(visibleRows.length, 1);
  assert.equal(visibleRows[0].getAttribute('data-supplier-code'), 'NCC-000277');

  // Filter by NV đã nghỉ / tạm nghỉ -> shows ONLY INTERCONTINENTAL HA LONG
  const ownerFilter3 = host.querySelector('[data-content-owner-filter="true"]');
  ownerFilter3.value = '__staff_inactive__';
  ownerFilter3.dispatchEvent(new win.Event('change', { bubbles: true }));
  visibleRows = host.querySelectorAll('tbody tr[data-supplier-code]');
  assert.equal(visibleRows.length, 1);
  assert.equal(visibleRows[0].getAttribute('data-supplier-code'), 'NCC-000087');

  // Reset filter to all & open detail modal for NCC-000054
  const ownerFilter4 = host.querySelector('[data-content-owner-filter="true"]');
  ownerFilter4.value = 'all';
  ownerFilter4.dispatchEvent(new win.Event('change', { bubbles: true }));

  const firstNameBtn = host.querySelector('tbody tr[data-supplier-code="NCC-000054"] .tt-sup-name-btn');
  firstNameBtn.click();
  const primaryPhoneLine = doc.querySelector('[data-sup-detail-phone-line="primary"]');
  assert.ok(primaryPhoneLine, 'Internal staff detail modal must show SĐT liên hệ');
  assert.ok(primaryPhoneLine.textContent.includes('+84 203 388 8888 / 0905 123 456 (Ms. Hoa)'));
  const telLinks = Array.from(primaryPhoneLine.querySelectorAll('[data-sup-phone-tel]')).map((a) => a.getAttribute('href'));
  assert.deepEqual(telLinks, ['tel:+842033888888', 'tel:0905123456']);
  assert.ok(primaryPhoneLine.querySelector('[data-sup-phone-copy="primary"]'), 'Must render Sao chép button');
  assert.ok(primaryPhoneLine.querySelector('[data-sup-phone-needs-review="true"]'), 'Must render Cần rà SĐT badge');
  const commitPhoneLine = doc.querySelector('[data-sup-detail-phone-line="commit"]');
  assert.ok(commitPhoneLine && commitPhoneLine.textContent.includes('084 32 664 8288'), 'Must display separate Commit contact phone');
  const ownerLine = doc.querySelector('[data-sup-content-owner-line="true"]');
  assert.ok(ownerLine && ownerLine.textContent.includes('Người phụ trách content:') && ownerLine.textContent.includes('Hồng Trang'));

  // Close modal and check Create Modal customCode + phoneRawText fix (no forced codeFormat: 't30' overwrite!)
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' }));
  host.querySelector('[data-sup-action="create"]').click();
  const nameInp = doc.querySelector('.tt-ol-modal input[placeholder*="An Hải"]');
  const codeInp = doc.querySelector('[data-sup-field="supplierCode"]');
  const phoneInp = doc.querySelector('[data-sup-field="phoneRawText"]');
  assert.ok(phoneInp, 'Create modal must include verbatim phoneRawText input');
  nameInp.value = 'CUSTOM CODE HOTEL';
  codeInp.value = 'KS0888';
  phoneInp.value = '+84 236 888 9999 (Sales)';
  const saveCreateBtn = Array.from(doc.querySelectorAll('.tt-ol-modal button')).find((b) => b.textContent.includes('Tạo nhà cung cấp'));
  saveCreateBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(lastCreatedPayload.supplierCode, 'KS0888');
  assert.equal(lastCreatedPayload.codeFormat, undefined, 'Manual custom supplierCode must NOT be overwritten by codeFormat: t30');
  assert.equal(lastCreatedPayload.phoneRawText, '+84 236 888 9999 (Sales)');

  // 7b) Mount OpsSuppliersView as CTV persona -> internal phone block MUST NOT render!
  await supView.renderOpsSuppliersView(host, {
    doc,
    client: mockClient,
    actor: { email: 'ctv@gmail.com', staffRole: 'ctv', isCtv: true },
    onToast: () => {}
  });
  await new Promise((r) => setTimeout(r, 30));
  const ctvNameBtn = host.querySelector('tbody tr[data-supplier-code="NCC-000054"] .tt-sup-name-btn');
  ctvNameBtn.click();
  assert.equal(doc.querySelector('[data-sup-detail-phone-line="primary"]'), null, 'CTV MUST NOT see internal supplier phone block');

  // 7c) OpsCommit2027View: content owner filter + detail modal display
  const c27State = { commitSubTab: 'summary', commitYear: '2027' };
  const c27Board = {
    syncStatus: 'synced',
    targetYear: 2027,
    rows: [
      { productCode: 'DOLPHIN', supplierCode: 'NCC-000054', supplierName: 'DOLPHIN HA LONG', category: 'voucher', categoryLabel: 'Voucher', region: 'HẠ LONG', commitAmount: 100, soldAmount: 20, webSold: 20, unit: 'voucher', contentOwnerRaw: 'HỒNG TRANG', contentOwnerStaffId: 'NV021', contentOwnerName: 'Hồng Trang', contentOwnerStatus: 'matched' },
      { productCode: 'IC_HL', supplierCode: 'NCC-000087', supplierName: 'INTERCONTINENTAL HA LONG', category: 'commit', categoryLabel: 'Commit', region: 'HẠ LONG', commitAmount: 200, soldAmount: 50, webSold: 50, unit: 'room', contentOwnerRaw: 'VŨ LINH', contentOwnerStaffId: 'NV027', contentOwnerName: 'VŨ LINH', contentOwnerStatus: 'staff_inactive_warning', contentOwnerStaffStatus: 'resigned', contentOwnerWarning: 'Nhân viên đã nghỉ' }
    ]
  };
  const renderC27 = () => commitView.renderOpsCommit2027View(c27Host, {
    doc,
    board: c27Board,
    loadedOnce: true,
    suppliers: mockSuppliers,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    state: c27State,
    onStateChange: renderC27
  });
  renderC27();

  const c27OwnerFilter = c27Host.querySelector('[data-commit2027-filter="content-owner"]');
  assert.ok(c27OwnerFilter, 'OpsCommit2027View must render Người phụ trách content filter');
  c27OwnerFilter.value = '__staff_inactive__';
  c27OwnerFilter.dispatchEvent(new win.Event('change', { bubbles: true }));
  const c27Rows = c27Host.querySelectorAll('tbody tr[data-commit2027-row]');
  assert.equal(c27Rows.length, 1);
  assert.equal(c27Rows[0].getAttribute('data-commit2027-row'), 'IC_HL');

  // Open Commit 2027 detail modal for IC_HL -> displays Người phụ trách content + 'Nhân viên đã nghỉ'
  c27Rows[0].querySelector('[data-commit2027-action="view-detail"]').click();
  const c27DetailOwner = c27Host.querySelector('[data-commit2027-content-owner="true"]');
  assert.ok(c27DetailOwner, 'Commit 2027 detail modal must display Người phụ trách content');
  assert.ok(c27DetailOwner.textContent.includes('Người phụ trách content:'));
  assert.ok(c27DetailOwner.textContent.includes('VŨ LINH'));
  assert.ok(c27DetailOwner.textContent.includes('Nhân viên đã nghỉ'));
}));

/* ============================================================================
 * 8. Hygiene Gate: ZERO Unicode Emoji & ZERO External CDN across ALL owned files
 * ============================================================================ */
test('M35.01-03 [8/8]: Hygiene — ZERO Unicode Emoji & ZERO External CDN across all owned files', () => {
  const ownedFiles = [
    'functions/api/ops-suppliers.js',
    'functions/_lib/serviceSuppliersSyncEngine.js',
    'scripts/gas_nguon_hang_autosync.gs',
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsCommit2027View.js',
    'src/utils/OpsClient.js',
    'tests/v61162_t35_b2_suppliers.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readText(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${rel} must contain ZERO Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain ZERO External CDN links`);
  }
});
