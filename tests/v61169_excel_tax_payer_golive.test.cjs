'use strict';

/**
 * Times Travel CTV v6.11.69 (Worker 1 — w1-v69-excel-tax-payer)
 * Verification Suite:
 *   TC01: Unified Summary Report Excel (OpsXlsxBuilder.js + computeUnifiedSummaryReport):
 *         subRows read FIRST over skeleton subItems across Compare/Actual/Projected,
 *         Month/Quarter/Year, single-office & ALL; numeric 0 writes <v>0</v> (NEVER '—'),
 *         null writes '—' (NEVER fakes 0); Group II 'II. Chi phí (tổng gồm chưa chi)' vs Đã chi & Còn phải chi.
 *   TC02: Tax Accountant 19-Column A:S (Tình trạng đơn) & VAT 2-Tab Export
 *         (ops-invoices.js + opsTaxReportCore.js + OpsXlsxBuilder.js + OpsInvoiceView.js):
 *         cancel before/after issue (TIMESBK3726/3727), multi-service/multi-CODE,
 *         multi-funding source, payer != VAT buyer, requested VAT != Total Receivable,
 *         multi-payer + allocation match, unverified QR, Company paid w/o VAT -> Cần xuất VAT,
 *         4926 blank Số HĐ -> 'Chưa nhập số HĐ' & editable by KT, 0 forbidden keys.
 *   TC03: Sales Đã thu Payer Name Backend (ops-orders.js):
 *         list_orders & order_detail return payerNames, payerNamesLabel & payerEntityDisplay
 *         for Sales/ADOS/Manager/Accountant from verified credits ONLY (0 NET/actualPaid/commission leak).
 *   TC04: Go-Live Checklist G6 & 4-Role Sign-Off Persistence (ops-config.js + OpsGoLiveSettingsView.js):
 *         G6 counts emailVerified===true || isAutoFillEligibleSupplierEmailStatus(emailStatus) (Chốt theo Sales),
 *         G2-G5 stay honestly unmet, save_golive_role_signoff persists on ops_system_config/default,
 *         get_config / golive_status / get_golive_readiness read back & UI survives reload without resetting to 0/4.
 *   TC05: Hygiene — 0 Unicode Emoji & 0 External CDN across all 8 owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const readText = (...segs) => fs.readFileSync(path.join(ROOT, ...segs), 'utf8');
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;
const FORBIDDEN_TAX_KEYS = ['totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid'];

const VALID_MST_1 = '0100109106';
const VALID_MST_2 = '0100109106-001';

const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v61169-w1-excel-tax-payer-kid';
const TEST_JWK = { ...TEST_PUB_KEY.export({ format: 'jwk' }), kid: TEST_KID, alg: 'RS256', use: 'sig' };
const TEST_SA_PRIV_PEM = TEST_PRIV_KEY.export({ type: 'pkcs8', format: 'pem' });

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signTestJwt({ uid = 'u1', email = 'sales1@timestravel.vn', name = 'Sales 1' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const hdr = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: TEST_KID }));
  const pl = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    name,
    iat: now - 10,
    exp: now + 3600
  }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${hdr}.${pl}`), TEST_PRIV_KEY);
  return `${hdr}.${pl}.${b64url(sig)}`;
}

function toFsVal(v) {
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
}

function fromFsVal(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsVal);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsVal(val);
    return out;
  }
  return null;
}

function encodeDoc(fullName, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFsVal(v);
  }
  return { name: fullName, fields };
}

function decodeDoc(docObj) {
  const out = {};
  for (const [k, v] of Object.entries(docObj?.fields || {})) out[k] = fromFsVal(v);
  return out;
}

function createMockPlatform() {
  const store = new Map();
  const basePrefix = 'projects/timestravelctv/databases/(default)/documents/';

  const toRel = (fullName) => {
    const s = String(fullName || '');
    const idx = s.indexOf('/documents/');
    return idx >= 0 ? s.slice(idx + '/documents/'.length) : s.replace(/^\/+/, '');
  };

  function setDoc(relPath, data) {
    store.set(relPath, JSON.parse(JSON.stringify(data)));
  }
  function getDoc(relPath) {
    const d = store.get(relPath);
    return d ? JSON.parse(JSON.stringify(d)) : null;
  }
  function listCol(colName) {
    const prefix = `${colName}/`;
    const out = [];
    for (const [k, v] of store.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
        out.push({ id: k.slice(prefix.length), data: JSON.parse(JSON.stringify(v)) });
      }
    }
    return out;
  }

  async function fetcher(url, init = {}) {
    const u = String(url || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [TEST_JWK] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v69', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }), { status: 200 });
    }
    if (u.includes(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const results = (body.documents || []).map((name) => {
        const rel = toRel(name);
        if (store.has(rel)) return { found: encodeDoc(name, store.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(results), { status: 200 });
    }
    if (u.includes(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const colId = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const docs = listCol(colId).map((d) => ({
        document: encodeDoc(`${basePrefix}${colId}/${d.id}`, d.data)
      }));
      return new Response(JSON.stringify(docs.length ? docs : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }
    if (u.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = toRel(w.update.name);
          const nextObj = decodeDoc(w.update);
          if (Array.isArray(w.updateMask?.fieldPaths) && w.updateMask.fieldPaths.length > 0 && store.has(rel)) {
            const prev = store.get(rel) || {};
            for (const fp of w.updateMask.fieldPaths) prev[fp] = nextObj[fp];
            store.set(rel, prev);
          } else {
            store.set(rel, nextObj);
          }
        } else if (w.delete) {
          store.delete(toRel(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.includes('/databases/(default)/documents/')) {
      const cleanUrl = u.split('?')[0];
      const rel = decodeURIComponent(cleanUrl.split('/databases/(default)/documents/')[1] || '');
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const docs = listCol(rel).map((d) => encodeDoc(`${basePrefix}${rel}/${d.id}`, d.data));
          return new Response(JSON.stringify({ documents: docs }), { status: 200 });
        }
        if (!store.has(rel)) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
        return new Response(JSON.stringify(encodeDoc(`${basePrefix}${rel}`, store.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const nextObj = decodeDoc(body);
        const prev = store.get(rel) || {};
        store.set(rel, { ...prev, ...nextObj });
        return new Response(JSON.stringify(encodeDoc(`${basePrefix}${rel}`, store.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED_${method}_${u}` }), { status: 404 });
  }

  return { store, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM,
    ...extra
  };
}

function seedBaseUsers(db) {
  db.setDoc('ops_system_config/global', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales Mẫu A',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BX: true, col_BK: false, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'ADOS Times Travel',
    staffRole: 'sales',
    accountingSubrole: 'accountant_payment',
    branchCode: 'VPHN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BL: true, col_BX: true, col_BK: false, canManagePaymentUnc: true, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/ktthue@timestravel.vn', {
    email: 'ktthue@timestravel.vn',
    name: 'Kế toán Thuế',
    staffRole: 'accountant_tax',
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, ops_vat_only: true, col_BK: true, col_AS: false, canManageVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Times Travel',
    role: 'super_admin',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    isAccountant: true,
    isGeneralAccountant: true,
    canApproveCancel: true,
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_AS: true, col_BK: true, col_BD: true, canApproveCancel: true, canReconcileBank: true, canManageVatInvoice: true },
    active: true
  });
}

async function callApi(mod, db, endpointPath, email, body) {
  const token = signTestJwt({ uid: `uid_${email}`, email, name: email });
  const req = new Request(`https://ctv.timestravel.vn${endpointPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
  const res = await mod.onRequestPost({ request: req, env: makeEnv(), fetcher: db.fetcher });
  return { status: res.status, data: await res.json() };
}

function collectKeysDeep(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectKeysDeep(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    out.add(k);
    if (v && typeof v === 'object') collectKeysDeep(v, out);
  }
  return out;
}

function readZipEntryUtf8(zipBytes, targetName) {
  const buf = Buffer.from(zipBytes);
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034B50) break;
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    if (name === targetName) {
      return buf.slice(dataStart, dataStart + compSize).toString('utf8');
    }
    offset = dataStart + compSize;
  }
  return null;
}

function parseRowXmlCells(sheetXml) {
  const rows = new Map();
  const rowRe = /<row\s+r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let m;
  while ((m = rowRe.exec(sheetXml)) !== null) {
    const rNum = Number(m[1]);
    const inner = m[2];
    const cells = {};
    const cellRe = /<c\s+r="([A-Z]+)\d+"([^>]*)>([\s\S]*?)<\/c>/g;
    let cm;
    while ((cm = cellRe.exec(inner)) !== null) {
      const col = cm[1];
      const attrs = cm[2];
      const body = cm[3];
      const tMatch = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body);
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
      const sMatch = /s="(\d+)"/.exec(attrs);
      const isStr = attrs.includes('t="inlineStr"');
      cells[col] = {
        raw: isStr ? (tMatch ? tMatch[1] : '') : (vMatch ? vMatch[1] : ''),
        num: !isStr && vMatch ? Number(vMatch[1]) : null,
        isStr,
        style: sMatch ? Number(sMatch[1]) : null
      };
    }
    rows.set(rNum, cells);
  }
  return rows;
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 800 });
    const doc = win.document;
    const root = doc.createElement('div');
    root.id = 'tt-ops-root';
    const host = doc.createElement('div');
    root.appendChild(host);
    doc.body.appendChild(root);

    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = doc;
    for (const k of keys.slice(2)) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, doc, host, root);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// TC01: Priority #1A — Unified Summary Report Excel Sub-rows Fix
// ============================================================================
test('v6.11.69 [TC01] Unified Summary Report Excel reads subRows FIRST over skeleton subItems: Đã chi=0 (<v>0</v>), Còn phải chi=32,954,000, all 7 sub-rows numeric matching Web, null=em-dash across Compare/Actual/Projected, Month/Quarter/Year, single-office & ALL', async () => {
  const reportsMod = await loadEsm('functions', 'api', 'ops-reports.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const orders = [
    // Current period Dec 2026 booking: 40M sell, 32,954,000 NET (unpaid supplier payable), 15M received in Dec
    {
      orderCode: 'TIMESBK6901',
      dataEnv: 'live',
      status: 'confirmed',
      branchCode: 'VPĐN',
      bookedDate: '2026-12-10',
      totalReceivable: 40000000,
      totalNet: 32954000
    },
    // Prior period Nov 2026 carryover order that completes 100% receipt in Dec 2026 -> prior_period_booking_profit = 2,000,000!
    {
      orderCode: 'TIMESBK6890',
      dataEnv: 'live',
      status: 'confirmed',
      branchCode: 'VPHN',
      bookedDate: '2026-11-20',
      totalReceivable: 10000000,
      totalNet: 8000000
    }
  ];

  const vouchers = [
    // Confirmed receipt for TIMESBK6901 (15M)
    {
      voucherId: 'PT6901',
      voucherNo: 'PT6901',
      voucherType: 'PT',
      direction: 'IN',
      orderCode: 'TIMESBK6901',
      branchCode: 'VPĐN',
      amount: 15000000,
      voucherDate: '2026-12-12',
      statementDate: '2026-12-12',
      status: 'active',
      isVerified: true,
      accountGroup: 'COMPANY_BANK'
    },
    // Prior period receipt for TIMESBK6890 in Nov (6M) + final receipt in Dec (4M)
    {
      voucherId: 'PT6890_1',
      voucherNo: 'PT6890_1',
      voucherType: 'PT',
      direction: 'IN',
      orderCode: 'TIMESBK6890',
      branchCode: 'VPHN',
      amount: 6000000,
      voucherDate: '2026-11-22',
      statementDate: '2026-11-22',
      status: 'active',
      isVerified: true,
      accountGroup: 'COMPANY_BANK'
    },
    {
      voucherId: 'PT6890_2',
      voucherNo: 'PT6890_2',
      voucherType: 'PT',
      direction: 'IN',
      orderCode: 'TIMESBK6890',
      branchCode: 'VPHN',
      amount: 4000000,
      voucherDate: '2026-12-05',
      statementDate: '2026-12-05',
      status: 'active',
      isVerified: true,
      accountGroup: 'COMPANY_BANK'
    },
    // Office income (Thu văn phòng) 3,500,000 at VPPT
    {
      voucherId: 'PT6902',
      voucherNo: 'PT6902',
      voucherType: 'PT',
      direction: 'IN',
      businessCategory: 'OFFICE_INCOME',
      reconcileCategory30: 'THU_VAN_PHONG_PT',
      branchCode: 'VPPT',
      amount: 3500000,
      voucherDate: '2026-12-15',
      statementDate: '2026-12-15',
      status: 'active',
      isVerified: true,
      accountGroup: 'COMPANY_BANK'
    },
    // Other income (Thu khác) 1,200,000 at HQ
    {
      voucherId: 'PT6903',
      voucherNo: 'PT6903',
      voucherType: 'PT',
      direction: 'IN',
      reconcileCategory30: 'THU_KHAC',
      branchCode: 'HQ',
      amount: 1200000,
      voucherDate: '2026-12-18',
      statementDate: '2026-12-18',
      status: 'active',
      isVerified: true,
      accountGroup: 'COMPANY_BANK'
    }
  ];

  // 1a. Compute real unified report (which contains BOTH skeleton subItems AND real subRows!)
  const repMonth = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-12',
    office: 'ALL',
    mode: 'compare',
    orders,
    vouchers
  });

  // Confirm skeleton subItems + populated subRows co-exist on repMonth (the exact root cause!)
  assert.ok(Array.isArray(repMonth.groups[0].subItems) && repMonth.groups[0].subItems.length > 0);
  assert.ok(Array.isArray(repMonth.groups[0].subRows) && repMonth.groups[0].subRows.length === 3);

  // Verify ALL 3 modes (compare, actual, projected) export real numeric sub-rows (ZERO '—' on populated numbers!)
  for (const mode of ['compare', 'actual', 'projected']) {
    const bytes = xlsxMod.buildUnifiedSummaryReportXlsx(repMonth, { mode });
    const xml = readZipEntryUtf8(bytes, 'xl/worksheets/sheet1.xml');
    const parsedRows = parseRowXmlCells(xml);

    const findRowByLabel = (substr) => {
      for (const [, cells] of parsedRows.entries()) {
        if (cells.B && String(cells.B.raw).includes(substr)) return cells;
      }
      return null;
    };

    const totalCol = mode === 'compare' ? 'L' : 'G'; // L = TOTAL Thực tế in compare; G = TOTAL in single mode
    const projTotalCol = mode === 'compare' ? 'K' : 'G';

    const rThuBooking = findRowByLabel('Thu booking');
    const rThuVp = findRowByLabel('Thu văn phòng');
    const rThuKhac = findRowByLabel('Thu khác');
    const rGroupII = findRowByLabel('II. Chi phí (tổng gồm chưa chi)');
    const rDaChi = findRowByLabel('Đã chi');
    const rConPhaiChi = findRowByLabel('Còn phải chi');
    const rLnKyTruoc = findRowByLabel('Lợi nhuận booking kỳ trước');
    const rLnSauCp = findRowByLabel('Lợi nhuận sau chi phí');

    assert.ok(rGroupII, `${mode}: Group II label must distinguish (tổng gồm chưa chi)`);
    assert.ok(rThuBooking && rThuVp && rThuKhac && rDaChi && rConPhaiChi && rLnKyTruoc && rLnSauCp, `${mode}: all 7 sub-rows must exist`);

    // CRITICAL: Đã chi = 0 MUST be numeric <v>0</v>, NEVER em-dash '—'!
    assert.equal(rDaChi[totalCol].isStr, false, `${mode}: Đã chi = 0 MUST be numeric, NOT string '—'`);
    assert.equal(rDaChi[totalCol].num, 0, `${mode}: Đã chi = 0`);

    // CRITICAL: Còn phải chi = 32,954,000 + 8,000,000 carryover = 40,954,000 (and VPDN = 32,954,000!)
    const vpdnActCol = mode === 'compare' ? 'F' : 'D';
    assert.equal(rConPhaiChi[vpdnActCol].num, 32954000, `${mode}: VPDN Còn phải chi MUST be 32,954,000`);
    const expectedVpdnGroupII = mode === 'projected' ? 32954000 : 0;
    assert.equal(rGroupII[vpdnActCol].num, expectedVpdnGroupII, `${mode}: VPDN Group II actual excludes unpaid (0), projected=32,954,000`);
    if (mode === 'compare') {
      assert.equal(rGroupII.E.num, 32954000, 'compare: VPDN Group II Dự kiến = 32,954,000');
    }
    assert.equal(rDaChi[vpdnActCol].num, 0, `${mode}: VPDN Đã chi = 0 (<v>0</v>)`);

    // All other sub-rows MUST match Web numbers 100%!
    assert.equal(rThuVp[totalCol].num, 3500000, `${mode}: Thu văn phòng = 3,500,000`);
    assert.equal(rThuKhac[totalCol].num, 1200000, `${mode}: Thu khác = 1,200,000`);
    assert.equal(rLnKyTruoc[totalCol].num, 2000000, `${mode}: LN booking kỳ trước = 2,000,000`);
    if (mode !== 'projected') {
      assert.equal(rThuBooking[totalCol].num, 19000000, `${mode}: Actual Thu booking = 15M + 4M = 19M`);
      assert.equal(rLnSauCp[totalCol].num, 6700000, `${mode}: Actual LN sau chi phí = 2M + 3.5M + 1.2M = 6.7M`);
    }
    if (mode !== 'actual') {
      assert.equal(rThuBooking[projTotalCol].num, 44000000, `${mode}: Projected Thu booking = 40M + 4M = 44M`);
    }

    // Group VII individual offices MUST stay null -> '—' (NEVER fake 0!)
    const rGroupVII = findRowByLabel('VII. Lỗ / Lãi công ty');
    assert.ok(rGroupVII);
    assert.equal(rGroupVII.C.isStr, true);
    assert.equal(rGroupVII.C.raw, '\u2014', `${mode}: Group VII office cell null MUST render '—'`);
  }

  // 1b. Single-office filter (VPĐN + TOTAL) & Quarter / Year periods
  const repQuarter = reportsMod.computeUnifiedSummaryReport({
    periodType: 'quarter',
    periodKey: '2026-Q4',
    office: 'VPĐN',
    mode: 'compare',
    orders,
    vouchers
  });
  const qBytes = xlsxMod.buildUnifiedSummaryReportXlsx(repQuarter, {
    mode: 'compare',
    unitColumns: [
      { key: 'VPDN', label: 'VP Đà Nẵng' },
      { key: 'TOTAL', label: 'Tổng cộng' }
    ]
  });
  const qXml = readZipEntryUtf8(qBytes, 'xl/worksheets/sheet1.xml');
  assert.ok(qXml.includes('Quý 4/2026 (VND)'), 'Quarter period banner cleanly formatted without double prefix');
  assert.ok(qXml.includes('<v>32954000</v>'));
  assert.ok(qXml.includes('<v>0</v>'));

  const repYear = reportsMod.computeUnifiedSummaryReport({
    periodType: 'year',
    periodKey: '2026',
    office: 'ALL',
    mode: 'actual',
    orders,
    vouchers
  });
  const yBytes = xlsxMod.buildUnifiedSummaryReportXlsx(repYear, { mode: 'actual' });
  const yXml = readZipEntryUtf8(yBytes, 'xl/worksheets/sheet1.xml');
  assert.ok(yXml.includes('Năm 2026 (VND)'), 'Year period banner cleanly formatted');
  assert.ok(yXml.includes('<v>32954000</v>'));

  // 1c. Empty period (hasData=false -> ALL numeric cells null -> '—', NEVER fake 0!)
  const repEmpty = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-01',
    office: 'ALL',
    mode: 'compare',
    orders,
    vouchers
  });
  assert.equal(repEmpty.hasData, false);
  const eBytes = xlsxMod.buildUnifiedSummaryReportXlsx(repEmpty, { mode: 'compare' });
  const eXml = readZipEntryUtf8(eBytes, 'xl/worksheets/sheet1.xml');
  assert.equal(eXml.includes('<v>0</v>'), false, 'Empty period MUST NOT fake numeric 0');
  assert.ok(eXml.includes('\u2014'), 'Empty period MUST render em-dash —');
});

// ============================================================================
// TC02: Priority #1B — Tax Accountant 19-Col A:S + VAT 2-Tab + 4926 Blank Số HĐ
// ============================================================================
test('v6.11.69 [TC02] Tax Accountant VAT 2-Tab Export: exact 19-col A:S Tình trạng đơn + 13-col CHI TIẾT XUẤT HÓA ĐƠN covering cancel before/after, multi-service/CODE, multi-source, payer!=buyer, VAT!=Receivable, multi-payer, allocation match, 4926 blank Số HĐ, 0 leaks & OpsInvoiceView wiring', withDom(async (win, doc, host) => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const invView = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBaseUsers(db);

  // Case A: TIMESBK3726 — Cancelled BEFORE issue (red Đã hủy, excluded from Tab 2)
  db.setDoc('ops_orders/TIMESBK3726', {
    orderCode: 'TIMESBK3726', dataEnv: 'pilot', status: 'cancelled', branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn', salesName: 'Sales Mẫu A',
    checkIn: '2026-12-31', checkOut: '2027-01-01', orderName: 'Regent Phú Quốc',
    serviceSummary: 'Regent Phú Quốc', roomSummary: 'Ocean Suite', totalRooms: 1,
    guestRepName: 'Khách Hủy 3726', totalReceivable: 6500000, totalNet: 5000000, orderProfit: 1500000, actualPaid: 0, commission: 300000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3726', {
    requestId: 'VAT-TIMESBK3726', dataEnv: 'pilot', orderCode: 'TIMESBK3726',
    salesEmail: 'sales1@timestravel.vn', branchCode: 'VPĐN',
    companyName: 'CÔNG TY ĐƠN HỦY 3726', taxCode: VALID_MST_1,
    requestedInvoiceAmount: 6500000, status: 'cancelled_order', orderCancelled: true
  });

  // Case B: TIMESBK3727 — Cancelled AFTER issue (kept in Tab 1 & Tab 2 with warning)
  db.setDoc('ops_orders/TIMESBK3727', {
    orderCode: 'TIMESBK3727', dataEnv: 'pilot', status: 'cancelled', branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn', salesName: 'Sales Mẫu A',
    checkIn: '2026-12-20', checkOut: '2026-12-22', orderName: 'Furama Đà Nẵng',
    guestRepName: 'Khách Hủy Sau Xuất', totalReceivable: 8000000, invoiceNumber: '0003727'
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3727', {
    requestId: 'VAT-TIMESBK3727', dataEnv: 'pilot', orderCode: 'TIMESBK3727',
    salesEmail: 'sales1@timestravel.vn', branchCode: 'VPĐN',
    companyName: 'CÔNG TY ĐÃ XUẤT 3727', taxCode: VALID_MST_1,
    requestedInvoiceAmount: 8000000, status: 'issued', invoiceNumber: '0003727',
    orderCancelled: true, orderCancelledAfterIssue: true
  });

  // Case C: TIMESBK6910 — Multi-service / multi-CODE + Multi-funding source + Multi-payer (1 via direct voucher + 1 via split allocation!)
  //         + Payer != VAT buyer + Requested VAT (6M) != Total Receivable (10M)
  db.setDoc('ops_orders/TIMESBK6910', {
    orderCode: 'TIMESBK6910', dataEnv: 'pilot', status: 'confirmed', branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn', salesName: 'Nguyễn Thị Ngọc',
    checkIn: '2027-01-10', checkOut: '2027-01-13', orderName: 'Combo Đà Nẵng 2 KS',
    guestRepName: 'Chị Hương (Khách đặt)', totalReceivable: 10000000,
    totalNet: 7200000, orderProfit: 2800000, actualPaid: 7200000, commission: 560000
  });
  db.setDoc('ops_order_items/ITEM_6910_1', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6910', serviceType: 'hotel',
    supplierName: 'Pullman Danang Beach Resort', supplierCodeRef: 'HCN101',
    roomName: 'Superior Twin', roomQty: 1, checkIn: '2027-01-10', checkOut: '2027-01-12'
  });
  db.setDoc('ops_order_items/ITEM_6910_2', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6910', serviceType: 'hotel',
    supplierName: 'KOI Resort Hoi An', supplierCodeRef: 'HCN102',
    roomName: 'Deluxe Garden', roomQty: 1, checkIn: '2027-01-12', checkOut: '2027-01-13'
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK6910', {
    requestId: 'VAT-TIMESBK6910', dataEnv: 'pilot', orderCode: 'TIMESBK6910',
    salesEmail: 'sales1@timestravel.vn', branchCode: 'VPĐN',
    companyName: 'CÔNG TY TNHH MUA HÀNG ABC', taxCode: VALID_MST_1,
    companyAddress: '10 Lê Duẩn, Đà Nẵng', buyerEmail: 'vat@abc.vn',
    requestedInvoiceAmount: 6000000, status: 'processing', vatRateApplied: 8
  });
  db.setDoc('ops_vouchers_cash/PT6910_PL', {
    voucherNo: 'PT6910_PL', dataEnv: 'pilot', voucherType: 'PT', direction: 'IN',
    orderCode: 'TIMESBK6910', status: 'active', isVerified: true, amount: 3000000,
    fundAccountGroup: 'PL_ACCOUNT', accountGroup: 'PERSONAL_ACCOUNT',
    bankPayerName: 'NGUYEN VAN B'
  });
  db.setDoc('ops_vouchers_cash/PT6910_SPLIT', {
    voucherNo: 'PT6910_SPLIT', dataEnv: 'pilot', voucherType: 'PT', direction: 'IN',
    status: 'active', isVerified: true, amount: 9000000,
    fundAccountGroup: 'COMPANY_BANK', accountGroup: 'COMPANY_ACCOUNT',
    bankPayerName: 'CONG TY TNHH CHUYEN KHOAN Z',
    allocations: [
      { orderCode: 'TIMESBK6910', amount: 4000000, status: 'ACTIVE' },
      { orderCode: 'TIMESBK6999', amount: 5000000, status: 'ACTIVE' }
    ]
  });

  // Case D: TIMESBK6911 — Company paid WITHOUT VAT request -> Cần xuất VAT warning (NO auto-create VAT)
  db.setDoc('ops_orders/TIMESBK6911', {
    orderCode: 'TIMESBK6911', dataEnv: 'pilot', status: 'confirmed', branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn', salesName: 'Sales Mẫu A',
    checkIn: '2027-01-02', checkOut: '2027-01-04', orderName: 'KOI Resort - 2 đêm',
    serviceSummary: 'KOI Resort', roomSummary: 'Deluxe Studio', totalRooms: 1,
    guestRepName: 'Minh Anh', totalReceivable: 2800000
  });
  db.setDoc('ops_vouchers_cash/PT6911', {
    voucherNo: 'PT6911', dataEnv: 'pilot', voucherType: 'PT', direction: 'IN',
    orderCode: 'TIMESBK6911', status: 'active', isVerified: true, amount: 2800000,
    fundAccountGroup: 'COMPANY_BANK', accountGroup: 'COMPANY_ACCOUNT',
    bankPayerName: 'CÔNG TY TNHH MẪU A'
  });

  // Case E: TIMESBK4926 — Issued VAT with BLANK invoiceNumber on BOTH order and request -> 'Chưa nhập số HĐ' + editable by KT!
  db.setDoc('ops_orders/TIMESBK4926', {
    orderCode: 'TIMESBK4926', dataEnv: 'pilot', status: 'confirmed', branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn', salesName: 'Sales Mẫu A',
    checkIn: '2027-01-05', checkOut: '2027-01-07', orderName: 'Sheraton Grand',
    guestRepName: 'Hà Anh', totalReceivable: 9000000, invoiceNumber: ''
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK4926', {
    requestId: 'VAT-TIMESBK4926', dataEnv: 'pilot', orderCode: 'TIMESBK4926',
    salesEmail: 'sales1@timestravel.vn', branchCode: 'VPĐN',
    companyName: 'CÔNG TY 4926', taxCode: VALID_MST_2,
    requestedInvoiceAmount: 9000000, status: 'issued', invoiceNumber: ''
  });

  // Case F: TIMESBK6912 — Paid via QR with NO bankPayerName -> 'Chưa xác minh' (NEVER substitutes guestRepName!)
  db.setDoc('ops_orders/TIMESBK6912', {
    orderCode: 'TIMESBK6912', dataEnv: 'pilot', status: 'confirmed', branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn', salesName: 'Sales Mẫu B',
    guestRepName: 'Khách Mẫu F (KHÔNG ĐƯỢC GÁN LÀ NGƯỜI CK)', totalReceivable: 4460000
  });
  db.setDoc('ops_vouchers_cash/PT6912_QR', {
    voucherNo: 'PT6912_QR', dataEnv: 'pilot', voucherType: 'PT', direction: 'IN',
    orderCode: 'TIMESBK6912', status: 'active', isVerified: true, amount: 2000000,
    fundAccountGroup: 'COMPANY_BANK', accountGroup: 'COMPANY_ACCOUNT',
    isVerifiedDynamicQr: true, payerVerificationStatus: 'unverified_qr', bankPayerName: '', bankRef: 'MBQR999'
  });

  // Call export_vat_excel_2tabs as Tax Accountant
  const expRes = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'export_vat_excel_2tabs',
    periodLabel: '12/2026'
  });
  assert.equal(expRes.status, 200, JSON.stringify(expRes.data));
  assert.equal(expRes.data.ok, true);

  // Exact 19-column A:S Tab 1 + 13-column Tab 2
  const expected19Headers = [
    'Mã đơn', 'CODE NCC', 'Nhân viên phụ trách', 'Check-in', 'Check-out',
    'Dịch vụ / NCC', 'Hạng phòng', 'Số phòng', 'Tổng thu khách', 'Đã thu',
    'Nguồn thu', 'Tên khách / đơn vị', 'Tên người / đơn vị chuyển tiền',
    'Trạng thái VAT', 'Tiền yêu cầu VAT', 'Số hóa đơn', 'Ghi chú',
    'Tên đơn hàng', 'Trạng thái đơn'
  ];
  assert.equal(expRes.data.tab1.name, 'Tình trạng đơn');
  assert.deepEqual(expRes.data.tab1.columns.map((c) => c.header), expected19Headers);
  assert.equal(expRes.data.tab1.columns.some((c) => c.header === 'Chi nhánh' || c.header === 'Ngày đặt'), false);
  assert.equal(expRes.data.tab2.name, 'CHI TIẾT XUẤT HÓA ĐƠN');
  assert.equal(expRes.data.tab2.columns.length, 13);

  // 0 forbidden keys anywhere in export payload
  const allKeys = collectKeysDeep(expRes.data);
  for (const fk of FORBIDDEN_TAX_KEYS) {
    assert.equal(allKeys.has(fk), false, `Tax export leaked forbidden key: ${fk}`);
  }

  // Verify each scenario on Tab 1 orderStatusRows
  const byCode = new Map(expRes.data.orderStatusRows.map((r) => [r.orderCode, r]));

  const r3726 = byCode.get('TIMESBK3726');
  assert.equal(r3726.orderStatusLabelVi, 'Đã hủy');
  assert.equal(r3726.vatStatusLabel, 'Chưa yêu cầu\nDừng xuất');

  const r6910 = byCode.get('TIMESBK6910');
  assert.equal(r6910.supplierCodeDisplay, 'HCN101\nHCN102');
  assert.ok(r6910.serviceSummaryMultiline.includes('Pullman Danang Beach Resort') && r6910.serviceSummaryMultiline.includes('KOI Resort Hoi An'));
  assert.equal(r6910.roomCountDisplay, 2);
  assert.equal(r6910.totalReceivable, 10000000);
  assert.equal(r6910.actualReceived, 7000000, '3M direct + 4M split allocation = 7M');
  assert.equal(r6910.requestedInvoiceAmount, 6000000, 'Requested VAT 6M strictly separate from 10M totalReceivable');
  assert.ok(r6910.paymentSourcesLabel.includes('TK PL') && r6910.paymentSourcesLabel.includes('TK công ty'));
  assert.equal(r6910.customerOrCompanyName, 'CÔNG TY TNHH MUA HÀNG ABC');
  assert.ok(r6910.payerEntityDisplay.includes('Cá nhân: NGUYEN VAN B'), 'Real bank remitter #1 preserved');
  assert.ok(r6910.payerEntityDisplay.includes('Công ty: CONG TY TNHH CHUYEN KHOAN Z'), 'Real bank remitter #2 from split allocation preserved');
  assert.equal(r6910.payerEntityDisplay.includes('MUA HÀNG ABC'), false, 'NEVER substitutes VAT buyer name in Col M');
  assert.equal(r6910.payerEntityDisplay.includes('Chị Hương'), false, 'NEVER substitutes guest name in Col M');

  const r6911 = byCode.get('TIMESBK6911');
  assert.equal(r6911.needsVatWarning, true);
  assert.equal(r6911.vatStatusLabel, 'Chưa yêu cầu\nCần xuất VAT');
  assert.equal(r6911.payerEntityDisplay, 'Công ty\nCÔNG TY TNHH MẪU A');

  const r4926 = byCode.get('TIMESBK4926');
  assert.equal(r4926.vatStatus, 'issued');
  assert.equal(r4926.invoiceNumber, '');
  assert.equal(r4926.missingInvoiceNumber, true);
  assert.equal(r4926.invoiceNumberDisplay, 'Chưa nhập số HĐ');

  const r6912 = byCode.get('TIMESBK6912');
  assert.ok(r6912.payerEntityDisplay.includes('Chưa xác minh người chuyển'));
  assert.ok(r6912.payerEntityDisplay.includes('MBQR999'));
  assert.equal(r6912.payerEntityDisplay.includes('Khách Mẫu F'), false, 'Unverified QR MUST NEVER substitute guestRepName');

  // Tab 2 excludes unissued cancelled TIMESBK3726, keeps TIMESBK3727 (with warning), TIMESBK6910 (6M), TIMESBK4926 (missingInvoiceNumber:true)
  const tab2Codes = expRes.data.detailRows.map((r) => r.orderCode);
  assert.equal(tab2Codes.includes('TIMESBK3726'), false);
  assert.equal(tab2Codes.includes('TIMESBK3727'), true);
  assert.equal(tab2Codes.includes('TIMESBK6910'), true);
  assert.equal(tab2Codes.includes('TIMESBK4926'), true);
  assert.equal(expRes.data.detailRows.find((r) => r.orderCode === 'TIMESBK6910').totalAmount, 6000000);
  assert.equal(expRes.data.detailRows.find((r) => r.orderCode === 'TIMESBK4926').missingInvoiceNumber, true);

  // Build actual XLSX via buildVatExcel2TabsXlsx and verify XML contents
  const xlsxBytes = xlsxMod.buildVatExcel2TabsXlsx({
    periodLabel: expRes.data.periodLabel,
    orderStatusRows: expRes.data.orderStatusRows,
    detailRows: expRes.data.detailRows
  });
  const s1Xml = readZipEntryUtf8(xlsxBytes, 'xl/worksheets/sheet1.xml');
  const s2Xml = readZipEntryUtf8(xlsxBytes, 'xl/worksheets/sheet2.xml');
  assert.ok(s1Xml.includes('<autoFilter ref="A3:S9"/>'));
  assert.ok(s1Xml.includes('Chưa nhập số HĐ'), 'Tab 1 Col P shows Chưa nhập số HĐ for issued 4926 with blank Số HĐ');
  assert.ok(s2Xml.includes('Chưa nhập số HĐ'), 'Tab 2 Col M shows Chưa nhập số HĐ for issued 4926 with blank Số HĐ');
  assert.ok(s1Xml.includes('Chưa yêu cầu\nCần xuất VAT'));
  assert.ok(s1Xml.includes('Đã hủy'));

  // 4926 remains editable by KT via confirm_vat_issued!
  const patch4926 = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'confirm_vat_issued',
    orderCode: 'TIMESBK4926',
    invoiceNumber: '0004926'
  });
  assert.equal(patch4926.status, 200);
  assert.equal(patch4926.data.request.invoiceNumber, '0004926');

  // Verify OpsInvoiceView.js wires handleExportVatExcel2Tabs -> buildVatExcel2TabsXlsx
  const viewSrc = readText('src', 'views', 'ops', 'OpsInvoiceView.js');
  assert.ok(viewSrc.includes('buildVatExcel2TabsXlsx'), 'OpsInvoiceView must import & call buildVatExcel2TabsXlsx');

  // DOM check: OpsInvoiceView calls exportVatExcel2Tabs on button click cleanly
  let exportCalls = 0;
  const cleanup = await invView.renderOpsInvoiceView(host, {
    doc,
    actor: {
      email: 'ktthue@timestravel.vn',
      staffRole: 'accountant_tax',
      permissions: { col_BK: true, col_AS: false, canManageVatInvoice: true }
    },
    client: {
      listVatQueues: async () => ({ ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }),
      listOrders: async () => ({ ok: true, orders: [] }),
      exportVatExcel2Tabs: async () => {
        exportCalls += 1;
        return expRes.data;
      }
    }
  });
  await tick(40);
  const expBtn = Array.from(host.querySelectorAll('button')).find((b) => /Xuất Excel VAT 2 tab/i.test(b.textContent || ''));
  assert.ok(expBtn, 'Export VAT 2 tabs button rendered for Tax Accountant');
  expBtn.click();
  await tick(40);
  assert.equal(exportCalls, 1);
  cleanup();
}));

// ============================================================================
// TC03: Sales Đã thu Payer Name Backend (ops-orders.js)
// ============================================================================
test('v6.11.69 [TC03] ops-orders.js list_orders & order_detail attach verified payerNames/payerNamesLabel/payerEntityDisplay for Sales/ADOS/Manager/Accountant without leaking actualPaid/commission', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBaseUsers(db);

  const ord6920 = {
    orderCode: 'TIMESBK6920',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    createdBy: 'sales1@timestravel.vn',
    salesName: 'Sales Mẫu A',
    guestRepName: 'Khách Đại Diện (KHÔNG PHẢI NGƯỜI CK)',
    totalReceivable: 12000000,
    actualReceived: 8000000,
    totalNet: 9000000,
    actualPaid: 5000000,
    remainingPayable: 4000000,
    orderProfit: 3000000,
    salesCommissionAmount: 450000,
    updatedAtEpoch: 1767100000000
  };
  db.setDoc('ops_orders/TIMESBK6920', ord6920);
  db.setDoc('ops_vouchers_cash/PT6920_1', {
    voucherNo: 'PT6920_1', dataEnv: 'pilot', voucherType: 'PT', direction: 'IN',
    orderCode: 'TIMESBK6920', status: 'active', isVerified: true, amount: 5000000,
    fundAccountGroup: 'COMPANY_BANK', accountGroup: 'COMPANY_ACCOUNT',
    bankPayerName: 'CONG TY TNHH AN PHAT'
  });
  db.setDoc('ops_vouchers_cash/PT6920_2', {
    voucherNo: 'PT6920_2', dataEnv: 'pilot', voucherType: 'PT', direction: 'IN',
    status: 'active', isVerified: true, amount: 6000000,
    fundAccountGroup: 'PL_ACCOUNT', accountGroup: 'PERSONAL_ACCOUNT',
    bankPayerName: 'TRAN THI MINH',
    allocations: [
      { orderCode: 'TIMESBK6920', amount: 3000000, status: 'ACTIVE' }
    ]
  });
  // Unverified PTC -> MUST be ignored!
  db.setDoc('ops_vouchers_cash/PTC6920_PENDING', {
    voucherNo: 'PTC6920_PENDING', dataEnv: 'pilot', voucherType: 'PTC', direction: 'IN',
    orderCode: 'TIMESBK6920', status: 'pending', isVerified: false, amount: 4000000,
    bankPayerName: 'NGUOI CHUA XAC MINH PTC'
  });

  // Order 2: Sales's own order paid via QR with blank remitter -> Chưa xác minh (NEVER guestRepName)
  const ord6921 = {
    orderCode: 'TIMESBK6921',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    createdBy: 'sales1@timestravel.vn',
    salesName: 'Sales Mẫu A',
    guestRepName: 'Anh Tuấn QR',
    totalReceivable: 4000000,
    actualReceived: 2000000,
    actualPaid: 1000000,
    updatedAtEpoch: 1767090000000
  };
  db.setDoc('ops_orders/TIMESBK6921', ord6921);
  db.setDoc('ops_vouchers_cash/PT6921_QR', {
    voucherNo: 'PT6921_QR', dataEnv: 'pilot', voucherType: 'PT', direction: 'IN',
    orderCode: 'TIMESBK6921', status: 'active', isVerified: true, amount: 2000000,
    isVerifiedDynamicQr: true, payerVerificationStatus: 'unverified_qr', bankPayerName: '', bankRef: 'QR6921REF'
  });

  // Seed ops_order_index active shard matching syncOrderAndIndexInTx
  db.setDoc('ops_order_index/pilot_active_0', {
    dataEnv: 'pilot',
    entries: {
      TIMESBK6920: opsSchema.encodeOrderIndexEntry(ord6920),
      TIMESBK6921: opsSchema.encodeOrderIndexEntry(ord6921)
    }
  });

  // 3a. list as Sales
  const listRes = await callApi(ordersMod, db, '/api/ops-orders', 'sales1@timestravel.vn', {
    action: 'list',
    dataEnv: 'pilot'
  });
  assert.equal(listRes.status, 200, JSON.stringify(listRes.data));
  const row6920 = listRes.data.orders.find((o) => o.orderCode === 'TIMESBK6920');
  assert.ok(row6920, 'Sales sees own order TIMESBK6920');
  assert.deepEqual(row6920.payerNames, ['CONG TY TNHH AN PHAT', 'TRAN THI MINH']);
  assert.equal(row6920.payerNamesLabel, 'CONG TY TNHH AN PHAT, TRAN THI MINH');
  assert.ok(row6920.payerEntityDisplay.includes('Công ty: CONG TY TNHH AN PHAT'));
  assert.ok(row6920.payerEntityDisplay.includes('Cá nhân: TRAN THI MINH'));
  assert.equal(row6920.payerNamesLabel.includes('PTC'), false, 'Pending PTC remitter ignored');
  assert.equal(row6920.actualPaid, undefined, 'NEVER leaks actualPaid to Sales');
  assert.equal(row6920.remainingPayable, undefined, 'NEVER leaks remainingPayable to Sales');

  const row6921 = listRes.data.orders.find((o) => o.orderCode === 'TIMESBK6921');
  assert.ok(row6921);
  assert.deepEqual(row6921.payerNames, []);
  assert.equal(row6921.payerNamesLabel, '');
  assert.ok(row6921.payerEntityDisplay.includes('Chưa xác minh'));
  assert.equal(row6921.payerEntityDisplay.includes('Anh Tuấn'), false, 'NEVER fabricates guestRepName');

  // 3b. detail as Sales
  const detRes = await callApi(ordersMod, db, '/api/ops-orders', 'sales1@timestravel.vn', {
    action: 'detail',
    orderCode: 'TIMESBK6920'
  });
  assert.equal(detRes.status, 200, JSON.stringify(detRes.data));
  assert.deepEqual(detRes.data.order.payerNames, ['CONG TY TNHH AN PHAT', 'TRAN THI MINH']);
  assert.equal(detRes.data.order.payerNamesLabel, 'CONG TY TNHH AN PHAT, TRAN THI MINH');
  assert.ok(detRes.data.order.payerEntityDisplay.includes('CONG TY TNHH AN PHAT'));
  assert.equal(detRes.data.order.actualPaid, undefined, 'order_detail NEVER leaks actualPaid to Sales');

  // 3c. Founder / Accountant also sees payerNamesLabel on list & detail
  const founderList = await callApi(ordersMod, db, '/api/ops-orders', 'founder@timestravel.vn', {
    action: 'list',
    dataEnv: 'pilot'
  });
  assert.equal(founderList.status, 200);
  const fRow = founderList.data.orders.find((o) => o.orderCode === 'TIMESBK6920');
  assert.equal(fRow.payerNamesLabel, 'CONG TY TNHH AN PHAT, TRAN THI MINH');
});

// ============================================================================
// TC04: Go-Live Checklist G6 & 4-Role Sign-Off Persistence
// ============================================================================
test('v6.11.69 [TC04] Go-Live G6 counts emailVerified || Chốt theo Sales (keeping G2-G5 honestly unmet) + save_golive_role_signoff persists across get_config/golive_status/get_golive_readiness & OpsGoLiveSettingsView reload', withDom(async (win, doc, host) => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const cfgMod = await loadEsm('functions', 'api', 'ops-config.js');
  const glView = await loadEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBaseUsers(db);

  // Seed 4 suppliers: 1 emailVerified:true, 2 emailStatus:'Chốt theo Sales' (emailVerified:false), 1 unverified -> MUST count 3/4!
  db.setDoc('ops_suppliers/SUP_1', { supplierId: 'SUP_1', name: 'KS A', bookingEmail: 'a@hotel.vn', emailVerified: true, emailStatus: 'Đã xác minh' });
  db.setDoc('ops_suppliers/SUP_2', { supplierId: 'SUP_2', name: 'KS B', bookingEmail: 'b@hotel.vn', emailVerified: false, emailStatus: 'Chốt theo Sales' });
  db.setDoc('ops_suppliers/SUP_3', { supplierId: 'SUP_3', name: 'KS C', bookingEmail: 'c@hotel.vn', emailVerified: false, emailStatus: 'CHỐT THEO SALES' });
  db.setDoc('ops_suppliers/SUP_4', { supplierId: 'SUP_4', name: 'KS D', bookingEmail: 'd@hotel.vn', emailVerified: false, emailStatus: 'Chờ xác minh' });

  // 4a. Check golive_status & alias get_golive_readiness
  const glRes = await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', {
    action: 'get_golive_readiness'
  });
  assert.equal(glRes.status, 200, JSON.stringify(glRes.data));
  assert.equal(glRes.data.metrics.suppliersCount, 4);
  assert.equal(glRes.data.metrics.verifiedSupplierEmailsCount, 3, 'Counts emailVerified===true + Chốt theo Sales (3/4)');

  // G2-G5 MUST stay honestly unmet (NEVER auto-passed!)
  const gatesById = new Map((glRes.data.evaluation?.gates || []).map((g) => [g.id, g]));
  for (const gId of ['G2_VOUCHER_CONFIG', 'G3_BANK_ACCOUNTS', 'G4_VAT_AND_LOCK_APPROVERS', 'G5_COMMISSION_FORMULA']) {
    const gate = gatesById.get(gId);
    assert.ok(gate, `Gate ${gId} present`);
    assert.equal(gate.passed, false, `Gate ${gId} MUST stay honestly unmet until configured`);
  }

  // 4b. save_golive_role_signoff persists on ops_system_config/default
  const save1 = await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', {
    action: 'save_golive_role_signoff',
    roleKey: 'sales',
    checked: true
  });
  assert.equal(save1.status, 200, JSON.stringify(save1.data));
  assert.equal(save1.data.roleSignoffs.sales, true);
  assert.equal(save1.data.checkedCount, 1);

  const save2 = await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', {
    action: 'save_golive_role_signoff',
    roleSignoffs: { ctv_real: true, payment_accountant_lan_anh: true }
  });
  assert.equal(save2.status, 200);
  assert.equal(save2.data.checkedCount, 3);

  // Verify read-back in ops_system_config/default, get_config, and golive_status
  const rawCfg = db.getDoc('ops_system_config/default');
  assert.equal(rawCfg.roleSignoffs.sales, true);
  assert.equal(rawCfg.roleSignoffs.ctv_real, true);
  assert.equal(rawCfg.roleSignoffs.payment_accountant_lan_anh, true);
  assert.equal(rawCfg.roleSignoffs.branch_manager, false);

  const getCfgRes = await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', { action: 'get_config' });
  assert.equal(getCfgRes.status, 200);
  assert.deepEqual(getCfgRes.data.roleSignoffs, {
    ctv_real: true,
    sales: true,
    payment_accountant_lan_anh: true,
    branch_manager: false
  });
  assert.deepEqual(getCfgRes.data.config.roleSignoffs, getCfgRes.data.roleSignoffs);

  const glResAfter = await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', { action: 'golive_status' });
  assert.equal(glResAfter.status, 200);
  assert.deepEqual(glResAfter.data.roleSignoffs, getCfgRes.data.roleSignoffs);

  // 4c. Non-authorized Sales role blocked 403 from save_golive_role_signoff
  const salesBlocked = await callApi(cfgMod, db, '/api/ops-config', 'sales1@timestravel.vn', {
    action: 'save_golive_role_signoff',
    roleKey: 'sales',
    checked: false
  });
  assert.equal(salesBlocked.status, 403);

  // 4d. OpsGoLiveSettingsView UI: loads persisted 3/4, toggles 4th checkbox -> persists 4/4, and survives full re-mount/reload!
  const makeUiClient = () => ({
    getGoLiveStatus: async () => (await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', { action: 'golive_status' })).data,
    getBootstrap: async () => (await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', { action: 'bootstrap' })).data,
    _request: async (urlPath, opts) => {
      if (urlPath === '/api/ops-config') {
        const res = await callApi(cfgMod, db, '/api/ops-config', 'founder@timestravel.vn', opts.body);
        if (res.status >= 400) throw new Error(res.data?.message || res.data?.error || 'ERR');
        return res.data;
      }
      return { ok: true };
    }
  });

  const actorFounder = { email: 'founder@timestravel.vn', isSuperAdmin: true, isAccountant: true, staffRole: 'super_admin' };
  const unmount1 = await glView.renderOpsGoLiveSettingsView(host, { doc, actor: actorFounder, client: makeUiClient() });
  await tick(50);

  assert.ok(host.textContent.includes('3/4 đã xác nhận'), 'Initial render loads persisted 3/4 sign-offs');
  const chkBranch = host.querySelector('[data-golive-role-check="branch_manager"]');
  assert.ok(chkBranch && chkBranch.checked === false);
  chkBranch.checked = true;
  chkBranch.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);

  assert.ok(host.textContent.includes('4/4 đã xác nhận'), 'Toggling branch_manager persists 4/4');
  unmount1();

  // Simulate full page reload by mounting a fresh view instance!
  const unmount2 = await glView.renderOpsGoLiveSettingsView(host, { doc, actor: actorFounder, client: makeUiClient() });
  await tick(50);
  assert.ok(host.textContent.includes('4/4 đã xác nhận'), 'After reload, 4/4 sign-offs MUST persist (never reset to 0/4)');
  assert.equal(host.querySelector('[data-golive-role-check="branch_manager"]').checked, true);
  unmount2();
}));

// ============================================================================
// TC05: Strict Hygiene — 0 Unicode Emoji & 0 External CDN across all 8 owned files
// ============================================================================
test('v6.11.69 [TC05] Hygiene: 0 Unicode Emoji & 0 External CDN across all 8 owned files', () => {
  const ownedFiles = [
    'src/utils/OpsXlsxBuilder.js',
    'functions/api/ops-invoices.js',
    'functions/_lib/opsTaxReportCore.js',
    'src/views/ops/OpsInvoiceView.js',
    'functions/api/ops-orders.js',
    'functions/api/ops-config.js',
    'src/views/ops/OpsGoLiveSettingsView.js',
    'tests/v61169_excel_tax_payer_golive.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readText(...rel.split('/'));
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain 0 external CDN URLs`);
  }
});
