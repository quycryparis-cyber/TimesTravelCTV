'use strict';

/**
 * Times Travel CTV v6.11.70 (Worker 4 — w1-v70-acct-rbac-audit)
 * Comprehensive Shift-Left Audit & Automated Proof Suite:
 *   TC01 (Group 1A): Unified Summary Excel across Month 2026-12, Quarter 2026-Q4, Year 2027,
 *                    ALL offices + single office, Compare/Actual/Projected;
 *                    PC Chờ chuyển (approved_pending_transfer) + uncSent: true -> Đã chi = 0 (<v>0</v>)
 *                    & Còn phải chi = 32,954,000; all 7 sub-rows numeric (never '—'); Branch clamping.
 *   TC02 (Group 1B): Tax Accountant 19-Col A:S Col M strict bank statement provenance
 *                    (Đối soát 2027 Col H senderName / TK PL Col O payerName via ops_payment_allocations
 *                    & ops_bank_transactions) — all 4 mandatory edge cases + parsed XLSX XML + 0 leaks.
 *   TC03 (Group 1C): Order 4926 blank Số HĐ -> 'Chưa nhập số HĐ' + Tax Accountant update;
 *                    Agency MST History (get_buyer_vat_history) auto-fill + full editability + 0 amount/content copy.
 *   TC04 (Group 7A): 5-Role RBAC Isolation Matrix (Sales, ADOS NV007, AGM NV007, KT Thuế, KT Tổng hợp NV005 & Founder NV001)
 *                    across ops-invoices.js, ops-vouchers.js, ops-reports.js, ops-orders.js.
 *   TC05 (Group 7B): Go-Live Honest Audit (ops-config.js: G2-G5 unmet, 0 fake sign-off, 0 reset,
 *                    commission2027LiveEnabled === false) + 0 Unicode Emoji & 0 External CDN hygiene.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const readText = (...segs) => fs.readFileSync(path.join(ROOT, ...segs), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;
const FORBIDDEN_TAX_KEYS = ['totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid'];

const VALID_MST_1 = '0100109106';
const VALID_MST_2 = '0100109106-001';

const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v61170-w4-acct-rbac-audit-kid';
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v70', expires_in: 3600 }), { status: 200 });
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
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM,
    ...extra
  };
}

function seedAllFiveRolesAndFounder(db, activeDataEnv = 'pilot') {
  db.setDoc('ops_system_config/global', {
    activeDataEnv,
    crmEnabledLive: false,
    commission2027LiveEnabled: false,
    financeLiveConfig: { vatRate: 0.08, voucherPrefixPc: 'PC', commission2027LiveEnabled: false }
  });
  db.setDoc('ops_system_config/default', {
    activeDataEnv,
    crmEnabledLive: false,
    commission2027LiveEnabled: false,
    financeLiveConfig: { vatRate: 0.08, voucherPrefixPc: 'PC', commission2027LiveEnabled: false }
  });

  // 1. Sales (own scope)
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Nguyễn Văn Sales 1',
    staffId: 'NV011',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    dataScope: 'own',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BX: true, col_BK: false, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/sales2@timestravel.vn', {
    email: 'sales2@timestravel.vn',
    name: 'Trần Thị Sales 2',
    staffId: 'NV012',
    staffRole: 'sales',
    branchCode: 'VPHN',
    dataScope: 'own',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BX: true, col_BK: false, canRequestVatInvoice: true },
    active: true
  });

  // 2. ADOS (NV007, ados@timestravel.vn) — deliberately seeded with stale payment flags to prove hard strip!
  db.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'Phương Linh (ADOS)',
    staffId: 'NV007',
    staffRole: 'sales',
    accountingSubrole: 'accountant_payment',
    branchCode: 'VPHN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      col_BL: true,
      col_BX: true,
      col_BK: false,
      canManagePaymentUnc: true,
      canRequestVatInvoice: true
    },
    active: true
  });

  // 3. AGM (NV007, agm.timestravel@gmail.com) — payment accountant
  db.setDoc('portal_admins/agm.timestravel@gmail.com', {
    email: 'agm.timestravel@gmail.com',
    name: 'Phương Linh (AGM Thanh toán)',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    branchCode: 'HQ',
    canCreateDisbursementProposal: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      col_BL: true,
      col_BY: true,
      col_BK: false,
      col_AS: false,
      canManagePaymentUnc: true,
      canCreateDisbursementProposal: true
    },
    active: true
  });
  db.setDoc('ops_staff_profiles/NV007', {
    staffId: 'NV007',
    fullName: 'Phương Linh',
    email: 'agm.timestravel@gmail.com',
    staffRole: 'accountant_payment',
    branchCode: 'HQ',
    canCreateDisbursementProposal: true,
    permissions: { col_BL: true, col_BY: true },
    active: true
  });

  // 4. KT Thuế (accountant_tax)
  db.setDoc('portal_admins/ktthue@timestravel.vn', {
    email: 'ktthue@timestravel.vn',
    name: 'Kế toán Thuế',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    accountingSubrole: 'accountant_tax',
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      ops_vat_only: true,
      col_BK: true,
      col_AS: false,
      canManageVatInvoice: true
    },
    active: true
  });

  // 5. KT Tổng hợp (NV005)
  db.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh',
    staffId: 'NV005',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    isAccountant: true,
    isGeneralAccountant: true,
    isStrictAccountant: true,
    dataScope: 'all',
    branchCode: 'HQ',
    permissions: {
      canLoginKlv: true,
      col_AS: true,
      col_BD: true,
      canApproveCancel: true,
      canCreateReceiptVoucher: true,
      canCreatePaymentVoucher: true,
      canReconcileBank: true
    },
    active: true
  });

  // 6. Founder (NV001)
  db.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder Times Travel',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    isFounder: true,
    isAccountant: true,
    isGeneralAccountant: true,
    canApproveCancel: true,
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      col_N: true,
      col_O: true,
      col_AN: true,
      col_AO: true,
      col_AP: true,
      col_AS: true,
      col_BD: true,
      col_BK: true,
      canApproveCancel: true,
      canCreateReceiptVoucher: true,
      canCreatePaymentVoucher: true,
      canReconcileBank: true,
      canManageVatInvoice: true
    },
    active: true
  });

  // Branch Manager (VPĐN) for unified_summary_report branch clamping verification
  db.setDoc('portal_admins/manager.dn@timestravel.vn', {
    email: 'manager.dn@timestravel.vn',
    name: 'Trưởng VP Đà Nẵng',
    staffId: 'NV020',
    staffRole: 'manager',
    isManager: true,
    branchCode: 'VPĐN',
    dataScope: 'branch',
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

function unescapeXml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseRowXmlCells(sheetXml) {
  const rows = new Map();
  const rowRe = /<row\s+r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let m;
  while ((m = rowRe.exec(sheetXml)) !== null) {
    const rNum = Number(m[1]);
    const inner = m[2];
    const cells = {};
    const cellRe = /<c\s+r="([A-Z]+)\d+"([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(inner)) !== null) {
      const col = cm[1];
      const attrs = cm[2] || '';
      const body = cm[4] || '';
      const tMatch = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body);
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
      const sMatch = /s="(\d+)"/.exec(attrs);
      const isStr = attrs.includes('t="inlineStr"');
      cells[col] = {
        raw: isStr ? unescapeXml(tMatch ? tMatch[1] : '') : (vMatch ? vMatch[1] : ''),
        num: !isStr && vMatch ? Number(vMatch[1]) : null,
        isStr,
        style: sMatch ? Number(sMatch[1]) : null
      };
    }
    rows.set(rNum, cells);
  }
  return rows;
}

// ============================================================================
// TC01 (Group 1A): Unified Summary Excel — Month 2026-12, Quarter 2026-Q4, Year 2027
//                  ALL offices + single office, Compare/Actual/Projected,
//                  PC approved_pending_transfer + uncSent: true -> Đã chi = 0 (<v>0</v>),
//                  Còn phải chi = 32,954,000, all 7 sub-rows numeric, Branch clamping
// ============================================================================
test('v6.11.70 [TC01] Unified Summary Excel (Month 2026-12, Quarter 2026-Q4, Year 2027; ALL + single office; Compare/Actual/Projected) preserves all 7 sub-rows, PC Chờ chuyển + uncSent:true => Đã chi=0 (<v>0</v>) & Còn phải chi=32,954,000, and branch clamping', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await loadEsm('functions', 'api', 'ops-reports.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const buildPeriodDataset = (periodDateIso, priorDateIso) => {
    const orders = [
      {
        orderCode: `BK_CURR_${periodDateIso.slice(0, 4)}`,
        dataEnv: 'live',
        status: 'confirmed',
        branchCode: 'VPĐN',
        bookedDate: periodDateIso,
        totalReceivable: 40000000,
        totalNet: 32954000
      },
      {
        orderCode: `BK_PRIOR_${periodDateIso.slice(0, 4)}`,
        dataEnv: 'live',
        status: 'confirmed',
        branchCode: 'VPHN',
        bookedDate: priorDateIso,
        totalReceivable: 10000000,
        totalNet: 8000000
      }
    ];
    const vouchers = [
      // Confirmed receipt in period for current booking (15M)
      {
        voucherId: `PT_CURR_${periodDateIso}`,
        voucherNo: `PT_CURR_${periodDateIso}`,
        voucherType: 'PT',
        direction: 'IN',
        orderCode: `BK_CURR_${periodDateIso.slice(0, 4)}`,
        branchCode: 'VPĐN',
        amount: 15000000,
        voucherDate: periodDateIso,
        statementDate: periodDateIso,
        status: 'active',
        isVerified: true,
        isReconciled: true,
        accountGroup: 'COMPANY_BANK'
      },
      // Supplier PC for current booking: approved_pending_transfer + uncSent: true (NOT bank-reconciled!) -> MUST stay Đã chi = 0, Còn phải chi = 32,954,000!
      {
        voucherId: `PC_SUP_PENDING_${periodDateIso}`,
        voucherNo: `PC_SUP_PENDING_${periodDateIso}`,
        voucherType: 'PC',
        direction: 'OUT',
        voucherScope: 'order_payment',
        businessCategory: 'ORDER_SUPPLIER_PAYMENT',
        orderCode: `BK_CURR_${periodDateIso.slice(0, 4)}`,
        branchCode: 'VPĐN',
        amount: 32954000,
        approvedAmountVnd: 32954000,
        actualPaidVnd: 0,
        remainingToPayVnd: 32954000,
        voucherDate: periodDateIso,
        statementDate: '',
        status: 'approved_pending_transfer',
        disbursementStatus: 'approved_pending_transfer',
        uncSent: true,
        uncSentAt: `${periodDateIso}T10:00:00Z`,
        waitingBankStatement: true,
        isReconciled: false,
        reconcileStatus: 'pending',
        isPaid: false,
        paymentStatus: 'unpaid',
        isVerified: false,
        verificationStatus: 'pending',
        accountGroup: 'COMPANY_BANK'
      },
      // Prior booking receipt (6M before + 4M in period -> completes 100% -> prior_period_booking_profit = 2M)
      {
        voucherId: `PT_PRIOR1_${periodDateIso}`,
        voucherNo: `PT_PRIOR1_${periodDateIso}`,
        voucherType: 'PT',
        direction: 'IN',
        orderCode: `BK_PRIOR_${periodDateIso.slice(0, 4)}`,
        branchCode: 'VPHN',
        amount: 6000000,
        voucherDate: priorDateIso,
        statementDate: priorDateIso,
        status: 'active',
        isVerified: true,
        isReconciled: true,
        accountGroup: 'COMPANY_BANK'
      },
      {
        voucherId: `PT_PRIOR2_${periodDateIso}`,
        voucherNo: `PT_PRIOR2_${periodDateIso}`,
        voucherType: 'PT',
        direction: 'IN',
        orderCode: `BK_PRIOR_${periodDateIso.slice(0, 4)}`,
        branchCode: 'VPHN',
        amount: 4000000,
        voucherDate: periodDateIso,
        statementDate: periodDateIso,
        status: 'active',
        isVerified: true,
        isReconciled: true,
        accountGroup: 'COMPANY_BANK'
      },
      // Office income (VPPT 3.5M) & Other income (HQ 1.2M)
      {
        voucherId: `PT_VP_${periodDateIso}`,
        voucherNo: `PT_VP_${periodDateIso}`,
        voucherType: 'PT',
        direction: 'IN',
        businessCategory: 'OFFICE_INCOME',
        reconcileCategory30: 'THU_VAN_PHONG_PHU_THO',
        branchCode: 'VPPT',
        amount: 3500000,
        voucherDate: periodDateIso,
        statementDate: periodDateIso,
        status: 'active',
        isVerified: true,
        isReconciled: true,
        accountGroup: 'COMPANY_BANK'
      },
      {
        voucherId: `PT_OTHER_${periodDateIso}`,
        voucherNo: `PT_OTHER_${periodDateIso}`,
        voucherType: 'PT',
        direction: 'IN',
        reconcileCategory30: 'THU_KHAC',
        branchCode: 'HQ',
        amount: 1200000,
        voucherDate: periodDateIso,
        statementDate: periodDateIso,
        status: 'active',
        isVerified: true,
        isReconciled: true,
        accountGroup: 'COMPANY_BANK'
      }
    ];
    return { orders, vouchers };
  };

  const periodSpecs = [
    { periodType: 'month', periodKey: '2026-12', currIso: '2026-12-10', priorIso: '2026-11-20', expectedBanner: 'Tháng 12/2026 (VND)' },
    { periodType: 'quarter', periodKey: '2026-Q4', currIso: '2026-12-10', priorIso: '2026-09-15', expectedBanner: 'Quý 4/2026 (VND)' },
    { periodType: 'year', periodKey: '2027', currIso: '2027-03-15', priorIso: '2026-11-20', expectedBanner: 'Năm 2027 (VND)' }
  ];

  const REQUIRED_7_SUBROWS = [
    'Thu booking',
    'Thu văn phòng',
    'Thu khác',
    'Đã chi',
    'Còn phải chi',
    'Lợi nhuận booking kỳ trước',
    'Lợi nhuận sau chi phí'
  ];

  for (const spec of periodSpecs) {
    const { orders, vouchers } = buildPeriodDataset(spec.currIso, spec.priorIso);

    // 1. ALL offices across ALL 3 modes (compare, actual, projected)
    for (const mode of ['compare', 'actual', 'projected']) {
      const rep = reportsMod.computeUnifiedSummaryReport({
        periodType: spec.periodType,
        periodKey: spec.periodKey,
        office: 'ALL',
        mode,
        orders,
        vouchers
      });
      assert.equal(rep.hasData, true, `${spec.periodKey}/${mode}: hasData`);
      assert.equal(rep.kpi.actual.paidVnd, 0, `${spec.periodKey}/${mode}: KPI actual paidVnd MUST be 0 when PC is Chờ chuyển + uncSent`);

      const bytes = xlsxMod.buildUnifiedSummaryReportXlsx(rep, { mode });
      const xml = readZipEntryUtf8(bytes, 'xl/worksheets/sheet1.xml');
      assert.ok(xml.includes(spec.expectedBanner), `${spec.periodKey}/${mode}: banner includes ${spec.expectedBanner}`);

      const rows = parseRowXmlCells(xml);
      const findRow = (substr) => {
        for (const [, cells] of rows.entries()) {
          if (cells.B && String(cells.B.raw).includes(substr)) return cells;
        }
        return null;
      };

      const totalCol = mode === 'compare' ? 'L' : 'G';
      const vpdnCol = mode === 'compare' ? 'F' : 'D';

      for (const subLbl of REQUIRED_7_SUBROWS) {
        const r = findRow(subLbl);
        assert.ok(r, `${spec.periodKey}/${mode}: missing sub-row '${subLbl}'`);
        assert.equal(r[totalCol].isStr, false, `${spec.periodKey}/${mode}: sub-row '${subLbl}' TOTAL MUST be numeric, NEVER '—'`);
        assert.notEqual(r[totalCol].raw, '\u2014', `${spec.periodKey}/${mode}: sub-row '${subLbl}' MUST NOT be '—'`);
      }

      const rDaChi = findRow('Đã chi');
      const rConPhaiChi = findRow('Còn phải chi');
      assert.equal(rDaChi[totalCol].num, 0, `${spec.periodKey}/${mode}: TOTAL Đã chi MUST be <v>0</v>`);
      assert.equal(rDaChi[vpdnCol].num, 0, `${spec.periodKey}/${mode}: VPDN Đã chi MUST be <v>0</v>`);
      assert.equal(rConPhaiChi[vpdnCol].num, 32954000, `${spec.periodKey}/${mode}: VPDN Còn phải chi MUST be 32,954,000`);
      assert.equal(rConPhaiChi[totalCol].num, 40954000, `${spec.periodKey}/${mode}: TOTAL Còn phải chi = 32,954,000 + 8,000,000`);
      assert.ok(xml.includes('<v>0</v>'), `${spec.periodKey}/${mode}: XML explicitly writes <v>0</v>`);
      assert.ok(xml.includes('<v>32954000</v>'), `${spec.periodKey}/${mode}: XML explicitly writes <v>32954000</v>`);

      // Group VII individual office cells remain null -> '—'
      const rG7 = findRow('VII. Lỗ / Lãi công ty');
      assert.equal(rG7.C.isStr, true);
      assert.equal(rG7.C.raw, '\u2014');
    }

    // 2. Single-office filter (VPĐN) across Compare/Actual/Projected — exact 32,954,000 TOTAL & VPDN!
    for (const mode of ['compare', 'actual', 'projected']) {
      const repSingle = reportsMod.computeUnifiedSummaryReport({
        periodType: spec.periodType,
        periodKey: spec.periodKey,
        office: 'VPĐN',
        mode,
        orders,
        vouchers
      });
      const bytesSingle = xlsxMod.buildUnifiedSummaryReportXlsx(repSingle, {
        mode,
        unitColumns: [
          { key: 'VPDN', label: 'VP Đà Nẵng' },
          { key: 'TOTAL', label: 'Tổng cộng' }
        ]
      });
      const xmlSingle = readZipEntryUtf8(bytesSingle, 'xl/worksheets/sheet1.xml');
      const rowsSingle = parseRowXmlCells(xmlSingle);
      const findRowS = (substr) => {
        for (const [, cells] of rowsSingle.entries()) {
          if (cells.B && String(cells.B.raw).includes(substr)) return cells;
        }
        return null;
      };
      const actTotalCol = mode === 'compare' ? 'F' : 'D';
      const rDaChiS = findRowS('Đã chi');
      const rConPhaiChiS = findRowS('Còn phải chi');
      assert.equal(rDaChiS[actTotalCol].isStr, false);
      assert.equal(rDaChiS[actTotalCol].num, 0, `${spec.periodKey}/${mode}/VPĐN: Đã chi = 0`);
      assert.equal(rConPhaiChiS[actTotalCol].num, 32954000, `${spec.periodKey}/${mode}/VPĐN: Còn phải chi = 32,954,000`);
    }

    // 3. Operating-expense PC (32,954,000) in approved_pending_transfer + uncSent: true -> ALSO yields Đã chi=0, Còn phải chi=32,954,000, P&L=0!
    const repOpexPending = reportsMod.computeUnifiedSummaryReport({
      periodType: spec.periodType,
      periodKey: spec.periodKey,
      office: 'ALL',
      mode: 'compare',
      orders: [],
      vouchers: [{
        voucherId: `PC_OPEX_${spec.periodKey}`,
        voucherNo: `PC_OPEX_${spec.periodKey}`,
        voucherType: 'PC',
        direction: 'OUT',
        voucherScope: 'operating_expense',
        opexGroup: 'OPEX_OFFICE',
        reconcileCategory30: 'VAN_PHONG_DICH_VU',
        branchCode: 'VPĐN',
        amount: 32954000,
        actualPaidVnd: 0,
        remainingToPayVnd: 32954000,
        voucherDate: spec.currIso,
        statementDate: '',
        status: 'approved_pending_transfer',
        disbursementStatus: 'approved_pending_transfer',
        uncSent: true,
        waitingBankStatement: true,
        isReconciled: false,
        isPaid: false,
        isVerified: false,
        accountGroup: 'COMPANY_BANK'
      }]
    });
    const opexBytes = xlsxMod.buildUnifiedSummaryReportXlsx(repOpexPending, { mode: 'compare' });
    const opexRows = parseRowXmlCells(readZipEntryUtf8(opexBytes, 'xl/worksheets/sheet1.xml'));
    const findOpex = (s) => {
      for (const [, c] of opexRows.entries()) if (c.B && String(c.B.raw).includes(s)) return c;
      return null;
    };
    assert.equal(findOpex('Đã chi').L.num, 0, `${spec.periodKey} opex pending: Đã chi = 0`);
    assert.equal(findOpex('Còn phải chi').L.num, 32954000, `${spec.periodKey} opex pending: Còn phải chi = 32,954,000`);
    assert.equal(findOpex('VII. Lỗ / Lãi công ty').L.num, 0, `${spec.periodKey} opex pending: Actual P&L = 0`);
  }

  // 4. Verify Branch Manager clamping fix in handleUnifiedSummaryReport (clamped.branchCode)
  const db = createMockPlatform();
  seedAllFiveRolesAndFounder(db, 'live');
  db.setDoc('ops_vouchers_cash/PT_VPHN_ONLY', {
    voucherNo: 'PT_VPHN_ONLY',
    dataEnv: 'live',
    voucherType: 'PT',
    direction: 'IN',
    businessCategory: 'OFFICE_INCOME',
    reconcileCategory30: 'THU_VAN_PHONG_HA_NOI',
    branchCode: 'VPHN',
    amount: 9999000,
    voucherDate: '2026-12-10',
    statementDate: '2026-12-10',
    status: 'active',
    isVerified: true,
    isReconciled: true
  });
  db.setDoc('ops_vouchers_cash/PT_VPDN_ONLY', {
    voucherNo: 'PT_VPDN_ONLY',
    dataEnv: 'live',
    voucherType: 'PT',
    direction: 'IN',
    businessCategory: 'OFFICE_INCOME',
    reconcileCategory30: 'THU_VAN_PHONG_DA_NANG',
    branchCode: 'VPĐN',
    amount: 2500000,
    voucherDate: '2026-12-10',
    statementDate: '2026-12-10',
    status: 'active',
    isVerified: true,
    isReconciled: true
  });
  const mgrRes = await callApi(reportsMod, db, '/api/ops-reports', 'manager.dn@timestravel.vn', {
    action: 'unified_summary_report',
    dataEnv: 'live',
    periodType: 'month',
    periodKey: '2026-12',
    office: 'ALL',
    mode: 'actual'
  });
  assert.equal(mgrRes.status, 200, JSON.stringify(mgrRes.data));
  assert.equal(mgrRes.data.office, 'VPDN', 'Branch manager requesting office=ALL MUST be clamped to VPDN');
  assert.equal(mgrRes.data.kpi.actual.receivedVnd, 2500000, 'Other branch VPHN office income MUST NOT leak into VPĐN manager report');
});

// ============================================================================
// TC02 (Group 1B): Tax Accountant 19-Col A:S Col M Strict Bank Statement Provenance
//                  ALL 4 Mandatory Edge Cases + ops_payment_allocations / ops_bank_transactions
// ============================================================================
test('v6.11.70 [TC02] Tax Accountant 19-Col A:S Col M strict bank statement provenance (Col H senderName / TK PL Col O payerName via ops_payment_allocations & ops_bank_transactions): all 4 mandatory edge cases + parsed XLSX XML + 0 leaks', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedAllFiveRolesAndFounder(db, 'pilot');

  // Edge Case 1: Bank remitter (CONG TY TNHH MINH PHAT via Đối soát 2027 Col H senderName in ops_bank_transactions
  //              matched via ops_payment_allocations) != guest name (Nguyen Van A) != VAT buyer (CONG TY ABC)
  db.setDoc('ops_orders/TIMESBK7001', {
    orderCode: 'TIMESBK7001',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Văn Sales 1',
    checkIn: '2026-12-10',
    checkOut: '2026-12-12',
    orderName: 'InterContinental Đà Nẵng',
    serviceSummary: 'InterContinental Đà Nẵng',
    guestRepName: 'Nguyen Van A',
    customerName: 'Nguyen Van A',
    totalReceivable: 15000000,
    actualReceived: 15000000,
    totalNet: 11000000,
    orderProfit: 4000000,
    actualPaid: 11000000,
    commission: 800000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK7001', {
    requestId: 'VAT-TIMESBK7001',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK7001',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    companyName: 'CONG TY ABC',
    buyerName: 'CONG TY ABC',
    taxCode: VALID_MST_1,
    companyAddress: '100 Trần Phú, Đà Nẵng',
    buyerEmail: 'kt@abc.vn',
    requestedInvoiceAmount: 15000000,
    status: 'processing'
  });
  db.setDoc('ops_bank_transactions/GD7001', {
    txId: 'GD7001',
    dataEnv: 'pilot',
    direction: 'IN',
    status: 'reconciled',
    reconcileStatus: 'allocated',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    sheetTab: 'TK công ty',
    senderName: 'CONG TY TNHH MINH PHAT',
    amount: 15000000,
    txRef: 'FT261210001'
  });
  db.setDoc('ops_payment_allocations/ALLOC_7001', {
    allocationId: 'ALLOC_7001',
    dataEnv: 'pilot',
    txId: 'GD7001',
    orderCode: 'TIMESBK7001',
    direction: 'IN',
    status: 'ACTIVE',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 15000000
  });

  // Edge Case 2: Multiple bank transactions / multiple remitters on 1 order (TRAN THI B + LE VAN C)
  //              Tx1 via Col H senderName + voucher with same bankTxId (proving 1x dedup!)
  //              Tx2 via TK PL Col O payerName in ops_bank_transactions + ops_payment_allocations
  db.setDoc('ops_orders/TIMESBK7002', {
    orderCode: 'TIMESBK7002',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPHN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Văn Sales 1',
    guestRepName: 'Khách Đặt Phòng 7002',
    totalReceivable: 12000000,
    actualReceived: 12000000
  });
  db.setDoc('ops_bank_transactions/GD7002_A', {
    txId: 'GD7002_A',
    dataEnv: 'pilot',
    direction: 'IN',
    status: 'reconciled',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    sheetTab: 'TK công ty',
    senderName: 'TRAN THI B',
    amount: 5000000,
    txRef: 'FT261211001'
  });
  db.setDoc('ops_vouchers_cash/PT7002_A', {
    voucherNo: 'PT7002_A',
    dataEnv: 'pilot',
    voucherType: 'PT',
    direction: 'IN',
    orderCode: 'TIMESBK7002',
    bankTxId: 'GD7002_A',
    status: 'active',
    isVerified: true,
    isReconciled: true,
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 5000000,
    bankPayerName: '' // deliberately blank on PT to prove enrichment from GD7002_A!
  });
  // Matching allocation for same txId/voucherNo -> MUST NOT double-count 5M into 10M!
  db.setDoc('ops_payment_allocations/ALLOC_7002_A', {
    allocationId: 'ALLOC_7002_A',
    dataEnv: 'pilot',
    txId: 'GD7002_A',
    voucherNo: 'PT7002_A',
    orderCode: 'TIMESBK7002',
    direction: 'IN',
    status: 'ACTIVE',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 5000000
  });
  db.setDoc('ops_bank_transactions/GD7002_B', {
    txId: 'GD7002_B',
    dataEnv: 'pilot',
    direction: 'IN',
    status: 'reconciled',
    accountGroup: 'PERSONAL_ACCOUNT',
    fundAccountGroup: 'PL_ACCOUNT',
    sheetTab: 'TK PL',
    payerName: 'LE VAN C',
    amount: 7000000,
    txRef: 'FTPL261211002'
  });
  db.setDoc('ops_payment_allocations/ALLOC_7002_B', {
    allocationId: 'ALLOC_7002_B',
    dataEnv: 'pilot',
    txId: 'GD7002_B',
    orderCode: 'TIMESBK7002',
    direction: 'IN',
    status: 'ACTIVE',
    accountGroup: 'PERSONAL_ACCOUNT',
    fundAccountGroup: 'PL_ACCOUNT',
    amount: 7000000
  });

  // Edge Case 3: Company bank remitter (CONG TY TNHH SAO MAI) on order with NO VAT request yet -> Col M + Cần xuất VAT!
  db.setDoc('ops_orders/TIMESBK7003', {
    orderCode: 'TIMESBK7003',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Văn Sales 1',
    guestRepName: 'Anh Hoàng (Khách lẻ)',
    totalReceivable: 9500000,
    actualReceived: 9500000
  });
  db.setDoc('ops_bank_transactions/GD7003', {
    txId: 'GD7003',
    dataEnv: 'pilot',
    direction: 'IN',
    status: 'reconciled',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    sheetTab: 'TK công ty',
    senderName: 'CONG TY TNHH SAO MAI',
    amount: 9500000,
    txRef: 'FT261212003'
  });
  db.setDoc('ops_payment_allocations/ALLOC_7003', {
    allocationId: 'ALLOC_7003',
    dataEnv: 'pilot',
    txId: 'GD7003',
    orderCode: 'TIMESBK7003',
    direction: 'IN',
    status: 'ACTIVE',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 9500000
  });

  // Edge Case 4a: Order with actualReceived > 0 (reconciled signal) + unverified statement/no remitter name -> 'Chưa xác minh', NEVER guest/VAT buyer!
  db.setDoc('ops_orders/TIMESBK7004A', {
    orderCode: 'TIMESBK7004A',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Văn Sales 1',
    guestRepName: 'Khách Tuyệt Đối Không Leak 4A',
    customerName: 'Customer Tuyệt Đối Không Leak 4A',
    totalReceivable: 6000000,
    actualReceived: 6000000,
    paymentReconciled: true
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK7004A', {
    requestId: 'VAT-TIMESBK7004A',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK7004A',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    companyName: 'CONG TY KHONG DUOC LEAK 4A',
    buyerName: 'CONG TY KHONG DUOC LEAK 4A',
    taxCode: VALID_MST_1,
    requestedInvoiceAmount: 6000000,
    status: 'requested'
  });
  // Also add an UNRECONCILED receipt voucher (isReconciled: false) with guest name -> MUST be rejected by isConfirmedReceiptForTax!
  db.setDoc('ops_vouchers_cash/PT_UNREC_4A', {
    voucherNo: 'PT_UNREC_4A',
    dataEnv: 'pilot',
    voucherType: 'PT',
    direction: 'IN',
    orderCode: 'TIMESBK7004A',
    status: 'active',
    isReconciled: false,
    reconcileStatus: 'pending',
    amount: 6000000,
    payerName: 'Khách Tuyệt Đối Không Leak 4A'
  });

  // Edge Case 4b: Order with actualReceived > 0 via verified statement row WITHOUT remitter (unverified_statement) -> 'Chưa xác minh'
  db.setDoc('ops_orders/TIMESBK7004B', {
    orderCode: 'TIMESBK7004B',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    guestRepName: 'Khách Không Leak 4B',
    totalReceivable: 4000000,
    actualReceived: 4000000
  });
  db.setDoc('ops_vouchers_cash/PT_UNVER_STMT_4B', {
    voucherNo: 'PT_UNVER_STMT_4B',
    dataEnv: 'pilot',
    voucherType: 'PT',
    direction: 'IN',
    orderCode: 'TIMESBK7004B',
    status: 'active',
    isVerified: true,
    isReconciled: true,
    amount: 4000000,
    bankPayerName: '',
    payerName: 'Khách Không Leak 4B',
    payerVerificationStatus: 'unverified_statement'
  });

  // Edge Case 4c: Order with actualReceived = 0 and NO reconciled bank statement -> 'Chưa thu', NEVER guest/VAT buyer!
  db.setDoc('ops_orders/TIMESBK7004C', {
    orderCode: 'TIMESBK7004C',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    guestRepName: 'Khách Chưa Thu 4C',
    customerName: 'Khách Chưa Thu 4C',
    totalReceivable: 5000000,
    actualReceived: 0
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK7004C', {
    requestId: 'VAT-TIMESBK7004C',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK7004C',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    companyName: 'CONG TY CHUA THU 4C',
    taxCode: VALID_MST_1,
    requestedInvoiceAmount: 5000000,
    status: 'requested'
  });

  // Export via ALL Tax endpoints as Tax Accountant (accountant_tax)
  const exp2 = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'export_vat_excel_2tabs',
    periodLabel: '12/2026'
  });
  assert.equal(exp2.status, 200, JSON.stringify(exp2.data));

  const exp1 = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'export_tax_order_status_1tab',
    periodLabel: '12/2026',
    filters: { includeTestData: true }
  });
  assert.equal(exp1.status, 200, JSON.stringify(exp1.data));

  // Verify 0 forbidden keys across both Tax responses
  for (const resObj of [exp2.data, exp1.data]) {
    const keys = collectKeysDeep(resObj);
    for (const fk of FORBIDDEN_TAX_KEYS) {
      assert.equal(keys.has(fk), false, `Tax export leaked forbidden key: ${fk}`);
    }
  }

  // Build real 2-tab .xlsx & parse sheet1.xml Col M directly!
  const xlsxBytes = xlsxMod.buildVatExcel2TabsXlsx({
    periodLabel: '12/2026',
    orderStatusRows: exp2.data.orderStatusRows,
    detailRows: exp2.data.detailRows
  });
  const sheet1Xml = readZipEntryUtf8(xlsxBytes, 'xl/worksheets/sheet1.xml');
  const parsedRows = parseRowXmlCells(sheet1Xml);

  // Verify exact 19-Col A:S headers on Row 3
  const hdrRow = parsedRows.get(3);
  assert.equal(hdrRow.A.raw, 'Mã đơn');
  assert.equal(hdrRow.L.raw, 'Tên khách / đơn vị');
  assert.equal(hdrRow.M.raw, 'Tên người / đơn vị chuyển tiền');
  assert.equal(hdrRow.N.raw, 'Trạng thái VAT');
  assert.equal(hdrRow.S.raw, 'Trạng thái đơn');

  const xmlRowByCode = (code) => {
    for (const [rNum, cells] of parsedRows.entries()) {
      if (rNum >= 4 && cells.A?.raw === code) return cells;
    }
    return null;
  };
  const apiRowByCode = new Map(exp2.data.orderStatusRows.map((r) => [r.orderCode, r]));
  const tab1ApiByCode = new Map(exp1.data.rows.map((r) => [r.orderCode, r]));

  // Assert Edge Case 1 (both API + parsed XLSX Col M)
  const r1 = apiRowByCode.get('TIMESBK7001');
  const x1 = xmlRowByCode('TIMESBK7001');
  assert.equal(r1.payerEntityDisplay, 'Công ty\nCONG TY TNHH MINH PHAT');
  assert.equal(tab1ApiByCode.get('TIMESBK7001').payerEntityDisplay, 'Công ty\nCONG TY TNHH MINH PHAT');
  assert.equal(x1.M.raw, 'Công ty\nCONG TY TNHH MINH PHAT');
  assert.equal(x1.M.raw.includes('Nguyen Van A'), false, 'Col M MUST NEVER contain guest name');
  assert.equal(x1.M.raw.includes('CONG TY ABC'), false, 'Col M MUST NEVER contain VAT buyer name');
  assert.equal(x1.L.raw, 'CONG TY ABC', 'Col L still shows VAT buyer name');

  // Assert Edge Case 2 (multiple verified remitters + 1x deduplicated amount = 12M, NOT 17M!)
  const r2 = apiRowByCode.get('TIMESBK7002');
  const x2 = xmlRowByCode('TIMESBK7002');
  assert.equal(r2.actualReceived, 12000000, '5M deduped + 7M = 12M (0 double count!)');
  assert.ok(x2.M.raw.includes('TRAN THI B'), 'Col M includes verified remitter #1 TRAN THI B');
  assert.ok(x2.M.raw.includes('LE VAN C'), 'Col M includes verified remitter #2 LE VAN C');
  assert.equal(x2.M.raw.includes('Khách Đặt Phòng 7002'), false);
  assert.ok(r2.paymentSourcesLabel.includes('TK công ty') && r2.paymentSourcesLabel.includes('TK PL'));

  // Assert Edge Case 3 (Company bank remitter without VAT request -> Col M + Cần xuất VAT warning, NO auto-created VAT doc)
  const r3 = apiRowByCode.get('TIMESBK7003');
  const x3 = xmlRowByCode('TIMESBK7003');
  assert.equal(r3.payerEntityDisplay, 'Công ty\nCONG TY TNHH SAO MAI');
  assert.equal(x3.M.raw, 'Công ty\nCONG TY TNHH SAO MAI');
  assert.equal(r3.needsVatWarning, true);
  assert.ok(x3.N.raw.includes('Cần xuất VAT'), 'Col N MUST flag Cần xuất VAT');
  assert.equal(db.getDoc('ops_invoice_requests/VAT-TIMESBK7003'), null, 'MUST NOT auto-create VAT request');

  // Assert Edge Case 4a, 4b, 4c (NO reconciled bank statement remitter -> Chưa xác minh / Chưa thu, NEVER guest/VAT buyer!)
  const x4a = xmlRowByCode('TIMESBK7004A');
  assert.equal(x4a.M.raw.includes('Khách Tuyệt Đối Không Leak 4A'), false);
  assert.equal(x4a.M.raw.includes('CONG TY KHONG DUOC LEAK 4A'), false);
  assert.ok(x4a.M.raw.includes('Chưa thu') || x4a.M.raw.includes('Chưa xác minh'));

  const x4b = xmlRowByCode('TIMESBK7004B');
  assert.equal(x4b.J.num, 4000000);
  assert.ok(x4b.M.raw.includes('Chưa xác minh'), 'actualReceived > 0 with unverified_statement -> Chưa xác minh');
  assert.equal(x4b.M.raw.includes('Khách Không Leak 4B'), false, 'MUST NEVER leak guest name');

  const x4c = xmlRowByCode('TIMESBK7004C');
  assert.equal(x4c.J.num, 0);
  assert.equal(x4c.M.raw, 'Chưa thu');
  assert.equal(x4c.M.raw.includes('Khách Chưa Thu 4C'), false);
  assert.equal(x4c.M.raw.includes('CONG TY CHUA THU 4C'), false);
});

// ============================================================================
// TC03 (Group 1C): Order 4926 Blank Số HĐ + Agency MST History (get_buyer_vat_history)
// ============================================================================
test('v6.11.70 [TC03] Order 4926 blank Số HĐ renders Chưa nhập số HĐ & accepts KT update; Agency MST History auto-fills legal profile WITHOUT copying old amount/content & allows full edit before saving', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedAllFiveRolesAndFounder(db, 'pilot');

  // --- Part A: Order 4926 issued VAT with blank Số HĐ ---
  db.setDoc('ops_orders/TIMESBK4926', {
    orderCode: 'TIMESBK4926',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Văn Sales 1',
    guestRepName: 'Khách 4926',
    totalReceivable: 9000000,
    invoiceNumber: ''
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK4926', {
    requestId: 'VAT-TIMESBK4926',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK4926',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    companyName: 'CONG TY DU LICH 4926',
    taxCode: VALID_MST_1,
    requestedInvoiceAmount: 9000000,
    status: 'issued',
    invoiceNumber: ''
  });

  const beforeExp = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'export_vat_excel_2tabs',
    periodLabel: '12/2026'
  });
  assert.equal(beforeExp.status, 200);
  const row4926Before = beforeExp.data.orderStatusRows.find((r) => r.orderCode === 'TIMESBK4926');
  assert.equal(row4926Before.missingInvoiceNumber, true);
  assert.equal(row4926Before.invoiceNumberDisplay, 'Chưa nhập số HĐ');

  const bytesBefore = xlsxMod.buildVatExcel2TabsXlsx({
    periodLabel: '12/2026',
    orderStatusRows: beforeExp.data.orderStatusRows,
    detailRows: beforeExp.data.detailRows
  });
  const s1Before = parseRowXmlCells(readZipEntryUtf8(bytesBefore, 'xl/worksheets/sheet1.xml'));
  const s2Before = parseRowXmlCells(readZipEntryUtf8(bytesBefore, 'xl/worksheets/sheet2.xml'));
  let foundS1 = null;
  for (const [rn, c] of s1Before.entries()) if (rn >= 4 && c.A?.raw === 'TIMESBK4926') foundS1 = c;
  let foundS2 = null;
  for (const [rn, c] of s2Before.entries()) if (rn >= 4 && c.B?.raw === 'TIMESBK4926') foundS2 = c;
  assert.equal(foundS1.P.raw, 'Chưa nhập số HĐ', 'Tab 1 Col P renders Chưa nhập số HĐ for issued blank 4926');
  assert.equal(foundS2.M.raw, 'Chưa nhập số HĐ', 'Tab 2 Col M renders Chưa nhập số HĐ for issued blank 4926');

  // Tax Accountant updates 4926 Số HĐ cleanly
  const patch4926 = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'confirm_vat_issued',
    orderCode: 'TIMESBK4926',
    invoiceNumber: '0004926',
    invoiceSymbol: '1C26TTT'
  });
  assert.equal(patch4926.status, 200, JSON.stringify(patch4926.data));
  assert.equal(patch4926.data.request.invoiceNumber, '0004926');
  assert.equal(db.getDoc('ops_orders/TIMESBK4926').invoiceNumber, '0004926');
  assert.equal(db.getDoc('ops_invoice_requests/VAT-TIMESBK4926').invoiceNumber, '0004926');

  // --- Part B: Agency MST History (get_buyer_vat_history) ---
  db.setDoc('ops_orders/TIMESBK7101', {
    orderCode: 'TIMESBK7101',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    agencyId: 'AGENCY_SUNRISE_01',
    customerId: 'AGENCY_SUNRISE_01',
    guestRepName: 'Đại lý Sunrise',
    guestPhone: '0905111222',
    totalReceivable: 18000000
  });
  db.setDoc('ops_orders/TIMESBK7102', {
    orderCode: 'TIMESBK7102',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    agencyId: 'AGENCY_SUNRISE_01',
    customerId: 'AGENCY_SUNRISE_01',
    guestRepName: 'Đại lý Sunrise',
    guestPhone: '0905111222',
    totalReceivable: 25000000
  });

  // 1. Sales submits first VAT request for agency order 1
  const req1 = await callApi(invMod, db, '/api/ops-invoices', 'sales1@timestravel.vn', {
    action: 'request',
    orderCode: 'TIMESBK7101',
    buyerType: 'business',
    taxCode: VALID_MST_1,
    companyName: 'CONG TY TNHH LU HANH SUNRISE',
    companyAddress: '88 Bạch Đằng, Hải Châu, Đà Nẵng',
    buyerEmail: 'ketoan@sunrise.vn',
    requestedInvoiceAmount: 18000000,
    invoiceContent: 'Dịch vụ lưu trú Đà Nẵng đợt 1'
  });
  assert.equal(req1.status, 201, JSON.stringify(req1.data));
  assert.equal(req1.data.buyerVatHistorySaved, true);

  // 2. Query get_buyer_vat_history on next order for SAME agency -> auto-fill legal profile, ZERO amount/content!
  const histRes = await callApi(invMod, db, '/api/ops-invoices', 'sales1@timestravel.vn', {
    action: 'get_buyer_vat_history',
    orderCode: 'TIMESBK7102'
  });
  assert.equal(histRes.status, 200, JSON.stringify(histRes.data));
  assert.equal(histRes.data.profiles.length, 1);
  const savedProfile = histRes.data.profiles[0];
  assert.equal(savedProfile.taxCode, VALID_MST_1);
  assert.equal(savedProfile.companyName, 'CONG TY TNHH LU HANH SUNRISE');
  assert.equal(savedProfile.companyAddress, '88 Bạch Đằng, Hải Châu, Đà Nẵng');
  assert.equal(savedProfile.buyerEmail, 'ketoan@sunrise.vn');
  // STRICT: NEVER copies old amount or invoiceContent!
  assert.equal('requestedInvoiceAmount' in savedProfile, false, 'History MUST NOT copy old amount');
  assert.equal('totalAmount' in savedProfile, false, 'History MUST NOT copy old totalAmount');
  assert.equal('invoiceContent' in savedProfile, false, 'History MUST NOT copy old invoiceContent');
  assert.equal('description' in savedProfile, false, 'History MUST NOT copy old description');

  // 3. Sales edits ALL fields before saving on next order TIMESBK7102
  const req2 = await callApi(invMod, db, '/api/ops-invoices', 'sales1@timestravel.vn', {
    action: 'request',
    orderCode: 'TIMESBK7102',
    buyerType: 'business',
    taxCode: VALID_MST_2,
    companyName: 'CHI NHANH CONG TY TNHH LU HANH SUNRISE',
    companyAddress: '99 Nguyễn Văn Linh, Đà Nẵng',
    buyerEmail: 'cn.danang@sunrise.vn',
    requestedInvoiceAmount: 22000000,
    invoiceContent: 'Combo phòng Phú Quốc đợt 2'
  });
  assert.equal(req2.status, 201, JSON.stringify(req2.data));
  assert.equal(req2.data.request.taxCode, VALID_MST_2);
  assert.equal(req2.data.request.companyName, 'CHI NHANH CONG TY TNHH LU HANH SUNRISE');
  assert.equal(req2.data.request.companyAddress, '99 Nguyễn Văn Linh, Đà Nẵng');
  assert.equal(req2.data.request.buyerEmail, 'cn.danang@sunrise.vn');
  assert.equal(req2.data.request.requestedInvoiceAmount, 22000000);
  assert.equal(req2.data.request.invoiceContent, 'Combo phòng Phú Quốc đợt 2');

  // History now retains BOTH agency MST entries (most recent first) and is readable by KT Thuế too!
  const histAfter = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'get_buyer_vat_history',
    agencyId: 'AGENCY_SUNRISE_01'
  });
  assert.equal(histAfter.status, 200);
  assert.equal(histAfter.data.profiles.length, 2);
  assert.equal(histAfter.data.profiles[0].taxCode, VALID_MST_2);
  assert.equal(histAfter.data.profiles[1].taxCode, VALID_MST_1);
});

// ============================================================================
// TC04 (Group 7A): 5-Role RBAC Isolation Matrix + Founder
//                  (Sales, ADOS NV007, AGM NV007, KT Thuế, KT Tổng hợp NV005, Founder NV001)
// ============================================================================
test('v6.11.70 [TC04] 5-Role RBAC Isolation Matrix across ops-orders, ops-invoices, ops-vouchers & ops-reports (Sales, ADOS NV007, AGM NV007, KT Thuế, KT Tổng hợp NV005, Founder NV001)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const fsMod = await loadEsm('functions', '_lib', 'opsFirestore.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const vouchersMod = await loadEsm('functions', 'api', 'ops-vouchers.js');
  const reportsMod = await loadEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedAllFiveRolesAndFounder(db, 'pilot');

  // Seed 3 orders: Sales 1 own order, Sales 2 peer order, ADOS own order
  const ordS1 = {
    orderCode: 'TIMESBK_S1',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    createdBy: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Văn Sales 1',
    guestRepName: 'Khách Sales 1',
    totalReceivable: 10000000,
    actualReceived: 5000000,
    totalNet: 7000000,
    actualPaid: 7000000,
    orderProfit: 3000000,
    commission: 600000,
    updatedAtEpoch: 1767100000000
  };
  const ordS2 = {
    orderCode: 'TIMESBK_S2',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPHN',
    salesEmail: 'sales2@timestravel.vn',
    createdBy: 'sales2@timestravel.vn',
    salesName: 'Trần Thị Sales 2',
    guestRepName: 'Khách Sales 2',
    totalReceivable: 12000000,
    actualReceived: 6000000,
    totalNet: 8500000,
    actualPaid: 8500000,
    commission: 700000,
    updatedAtEpoch: 1767090000000
  };
  const ordAdos = {
    orderCode: 'TIMESBK_ADOS',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPHN',
    salesEmail: 'ados@timestravel.vn',
    createdBy: 'ados@timestravel.vn',
    salesName: 'Phương Linh (ADOS)',
    guestRepName: 'Khách ADOS',
    totalReceivable: 8000000,
    actualReceived: 4000000,
    totalNet: 5500000,
    actualPaid: 5500000,
    commission: 500000,
    updatedAtEpoch: 1767080000000
  };
  db.setDoc('ops_orders/TIMESBK_S1', ordS1);
  db.setDoc('ops_vouchers_cash/PT_S1', {
    voucherNo: 'PT_S1',
    dataEnv: 'pilot',
    voucherType: 'PT',
    direction: 'IN',
    orderCode: 'TIMESBK_S1',
    status: 'active',
    isVerified: true,
    isReconciled: true,
    amount: 5000000,
    bankPayerName: 'CONG TY TNHH KHACH S1'
  });
  db.setDoc('ops_orders/TIMESBK_S2', ordS2);
  db.setDoc('ops_orders/TIMESBK_ADOS', ordAdos);
  db.setDoc('ops_order_index/pilot_active_0', {
    dataEnv: 'pilot',
    entries: {
      TIMESBK_S1: opsSchema.encodeOrderIndexEntry(ordS1),
      TIMESBK_S2: opsSchema.encodeOrderIndexEntry(ordS2),
      TIMESBK_ADOS: opsSchema.encodeOrderIndexEntry(ordAdos)
    }
  });

  // --- ROLE 1: Sales (sales1@timestravel.vn) ---
  const s1List = await callApi(ordersMod, db, '/api/ops-orders', 'sales1@timestravel.vn', {
    action: 'list',
    dataEnv: 'pilot'
  });
  assert.equal(s1List.status, 200, JSON.stringify(s1List.data));
  const s1Codes = (s1List.data.orders || []).map((o) => o.orderCode);
  assert.deepEqual(s1Codes, ['TIMESBK_S1'], 'Sales MUST see ONLY own order');
  const s1Row = s1List.data.orders[0];
  assert.ok(s1Row.payerNamesLabel.includes('CONG TY TNHH KHACH S1'), 'Sales sees verified Người chuyển below Đã thu');
  assert.ok(s1Row.payerEntityDisplay.includes('CONG TY TNHH KHACH S1'));
  assert.equal(s1Row.actualPaid, undefined, 'Sales MUST NOT see actualPaid');
  assert.equal(s1Row.commission, undefined, 'Sales MUST NOT see commission');

  const s1DetailOwn = await callApi(ordersMod, db, '/api/ops-orders', 'sales1@timestravel.vn', {
    action: 'detail',
    orderCode: 'TIMESBK_S1'
  });
  assert.equal(s1DetailOwn.status, 200, JSON.stringify(s1DetailOwn.data));
  assert.ok(s1DetailOwn.data.order.payerNamesLabel.includes('CONG TY TNHH KHACH S1'));
  assert.equal(s1DetailOwn.data.order.actualPaid, undefined, 'Sales detail NEVER leaks actualPaid');

  const s1DetailPeer = await callApi(ordersMod, db, '/api/ops-orders', 'sales1@timestravel.vn', {
    action: 'detail',
    orderCode: 'TIMESBK_S2'
  });
  assert.equal(s1DetailPeer.status, 403, 'Sales blocked 403 from peer order_detail');

  const s1ReqVat = await callApi(invMod, db, '/api/ops-invoices', 'sales1@timestravel.vn', {
    action: 'request',
    orderCode: 'TIMESBK_S1',
    buyerType: 'business',
    taxCode: VALID_MST_1,
    companyName: 'CONG TY KHACH S1',
    companyAddress: 'Đà Nẵng',
    buyerEmail: 's1@khach.vn',
    requestedInvoiceAmount: 10000000
  });
  assert.equal(s1ReqVat.status, 201, 'Sales CAN request VAT on own order');

  const s1SelfIssue = await callApi(invMod, db, '/api/ops-invoices', 'sales1@timestravel.vn', {
    action: 'verify_or_issue',
    requestId: 'VAT-TIMESBK_S1',
    status: 'issued',
    invoiceNumber: '0099999'
  });
  assert.equal(s1SelfIssue.status, 403, 'Sales CANNOT self-issue VAT');

  // --- ROLE 2: ADOS (NV007, ados@timestravel.vn) ---
  const adosJwt = signTestJwt({ uid: 'uid_ados', email: 'ados@timestravel.vn', name: 'ADOS' });
  const adosAuth = await fsMod.resolveOpsActor(
    new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adosJwt}` }
    }),
    makeEnv(),
    db.fetcher
  );
  assert.equal(adosAuth.ok, true);
  assert.equal(adosAuth.actor.accountingSubrole, '', 'ADOS accountingSubrole MUST be empty string');
  assert.equal(adosAuth.actor.isPaymentAccountant, false, 'ADOS MUST NEVER get payment-accountant role');
  assert.equal(adosAuth.actor.dataScope, 'own', 'ADOS MUST be own scope');

  const adosList = await callApi(ordersMod, db, '/api/ops-orders', 'ados@timestravel.vn', {
    action: 'list',
    dataEnv: 'pilot'
  });
  assert.equal(adosList.status, 200);
  assert.deepEqual((adosList.data.orders || []).map((o) => o.orderCode), ['TIMESBK_ADOS'], 'ADOS sees ONLY own order');

  const adosReqVat = await callApi(invMod, db, '/api/ops-invoices', 'ados@timestravel.vn', {
    action: 'request',
    orderCode: 'TIMESBK_ADOS',
    buyerType: 'business',
    taxCode: VALID_MST_1,
    companyName: 'CONG TY KHACH ADOS',
    companyAddress: 'Hà Nội',
    buyerEmail: 'ados@khach.vn',
    requestedInvoiceAmount: 8000000
  });
  assert.equal(adosReqVat.status, 201, 'ADOS CAN request VAT on own order');

  const adosIssueBlocked = await callApi(invMod, db, '/api/ops-invoices', 'ados@timestravel.vn', {
    action: 'confirm_vat_issued',
    orderCode: 'TIMESBK_ADOS'
  });
  assert.equal(adosIssueBlocked.status, 403, 'ADOS CANNOT issue VAT');

  const adosUncBlocked = await callApi(vouchersMod, db, '/api/ops-vouchers', 'ados@timestravel.vn', {
    action: 'toggle_pc_unc_sent',
    voucherNo: 'PC0001',
    uncSent: true
  });
  assert.equal(adosUncBlocked.status, 403, 'ADOS NEVER gets payment-accountant UNC privilege');

  // --- ROLE 3: AGM (NV007, agm.timestravel@gmail.com) + ROLE 5 & 6: KT Tổng hợp (NV005) & Founder (NV001) ---
  // 3a. AGM submits DNC #1 (to be approved by Founder) & DNC #2 (to be rejected/returned by KT Tổng hợp/Founder)
  const dnc1 = await callApi(vouchersMod, db, '/api/ops-vouchers', 'agm.timestravel@gmail.com', {
    action: 'submit_disbursement_proposal',
    dataEnv: 'pilot',
    disbursementKind: 'outside_order',
    supplierName: 'NCC Khách sạn Mẫu',
    amountVnd: 32954000,
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Đề nghị chi tiền phòng đợt 1'
  });
  assert.equal(dnc1.status, 200, JSON.stringify(dnc1.data));
  const dnc1No = dnc1.data.proposalNo;

  const dnc2 = await callApi(vouchersMod, db, '/api/ops-vouchers', 'agm.timestravel@gmail.com', {
    action: 'submit_disbursement_proposal',
    dataEnv: 'pilot',
    disbursementKind: 'outside_order',
    supplierName: 'NCC Sai Chứng Từ',
    amountVnd: 5000000,
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Đề nghị chi thiếu hóa đơn'
  });
  assert.equal(dnc2.status, 200, JSON.stringify(dnc2.data));
  const dnc2No = dnc2.data.proposalNo;

  // 3b. AGM CANNOT self-approve DNC, CANNOT create general PC directly, CANNOT issue VAT, CANNOT read P&L
  const agmSelfApprove = await callApi(vouchersMod, db, '/api/ops-vouchers', 'agm.timestravel@gmail.com', {
    action: 'approve_disbursement_proposal',
    dataEnv: 'pilot',
    proposalNo: dnc1No
  });
  assert.equal(agmSelfApprove.status, 403, 'AGM CANNOT auto-approve DNC');

  const agmDirectPc = await callApi(vouchersMod, db, '/api/ops-vouchers', 'agm.timestravel@gmail.com', {
    action: 'create',
    dataEnv: 'pilot',
    voucherType: 'PC',
    amount: 1000000,
    reason: 'Tạo PC không phép'
  });
  assert.equal(agmDirectPc.status, 403, 'AGM CANNOT create general PC as General Accountant');

  const agmIssueVat = await callApi(invMod, db, '/api/ops-invoices', 'agm.timestravel@gmail.com', {
    action: 'verify_or_issue',
    requestId: 'VAT-TIMESBK_S1',
    status: 'issued',
    invoiceNumber: '0099998'
  });
  assert.equal(agmIssueVat.status, 403, 'AGM CANNOT issue VAT');

  const agmReportsBlocked = await callApi(reportsMod, db, '/api/ops-reports', 'agm.timestravel@gmail.com', {
    action: 'unified_summary_report',
    periodType: 'month',
    periodKey: '2026-12'
  });
  assert.equal(agmReportsBlocked.status, 403, 'AGM CANNOT read general P&L unified_summary_report');

  // 3c. Founder (NV001) approves DNC #1 -> exact status label & unreconciled PC
  const app1 = await callApi(vouchersMod, db, '/api/ops-vouchers', 'book.timestravel@gmail.com', {
    action: 'approve_disbursement_proposal',
    dataEnv: 'pilot',
    proposalNo: dnc1No
  });
  assert.equal(app1.status, 200, JSON.stringify(app1.data));
  const pc1No = app1.data.voucherNo;
  const pc1Doc = db.getDoc(`ops_vouchers_cash/${pc1No}`);
  const dnc1Doc = db.getDoc(`ops_disbursement_proposals/${dnc1No}`);
  assert.equal(dnc1Doc.status, 'approved_pending_transfer');
  assert.ok(String(dnc1Doc.statusLabel || '').includes('Chờ chuyển'), `Exact status label: ${dnc1Doc.statusLabel}`);
  assert.equal(pc1Doc.actualPaidVnd, 0);
  assert.equal(pc1Doc.isReconciled, false);

  // 3d. AGM updates UNC tracking on exact PC -> NEVER turns uncSent into Thực chi!
  const uncRes = await callApi(vouchersMod, db, '/api/ops-vouchers', 'agm.timestravel@gmail.com', {
    action: 'toggle_pc_unc_sent',
    dataEnv: 'pilot',
    voucherNo: pc1No,
    uncSent: true
  });
  assert.equal(uncRes.status, 200, JSON.stringify(uncRes.data));
  const pc1AfterUnc = db.getDoc(`ops_vouchers_cash/${pc1No}`);
  assert.equal(pc1AfterUnc.uncSent, true, 'UNC tracking updated on exact PC');
  assert.equal(pc1AfterUnc.isPaid, false, 'uncSent MUST NEVER turn PC into isPaid=true');
  assert.equal(pc1AfterUnc.isReconciled, false, 'uncSent MUST NEVER turn PC into isReconciled=true');
  assert.equal(pc1AfterUnc.actualPaidVnd, 0, 'uncSent MUST NEVER turn PC into Thực chi > 0');
  assert.equal(pc1AfterUnc.status, 'approved_pending_transfer');

  // 3e. Founder / KT Tổng hợp rejects/returns DNC #2 -> exact status label & no PC issued
  const ret2 = await callApi(vouchersMod, db, '/api/ops-vouchers', 'book.timestravel@gmail.com', {
    action: 'return_disbursement_proposal',
    dataEnv: 'pilot',
    proposalNo: dnc2No,
    returnReason: 'Thiếu chứng từ xác nhận NCC'
  });
  assert.equal(ret2.status, 200, JSON.stringify(ret2.data));
  const dnc2Doc = db.getDoc(`ops_disbursement_proposals/${dnc2No}`);
  assert.equal(dnc2Doc.status, 'returned');
  assert.equal(dnc2Doc.statusLabel, 'Bị trả lại', `Exact return status label: ${dnc2Doc.statusLabel}`);
  assert.equal(dnc2Doc.linkedPcVoucherNo || '', '');

  // KT Tổng hợp (NV005) CAN access unified_summary_report
  const ktthRep = await callApi(reportsMod, db, '/api/ops-reports', 'dieuhanh.timestravel@gmail.com', {
    action: 'unified_summary_report',
    dataEnv: 'pilot',
    periodType: 'month',
    periodKey: '2026-12'
  });
  assert.equal(ktthRep.status, 200, 'KT Tổng hợp (NV005) CAN access unified_summary_report');

  // --- ROLE 4: KT Thuế (accountant_tax) ---
  const ktTaxExp = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'export_vat_excel_2tabs'
  });
  assert.equal(ktTaxExp.status, 200);
  const taxKeys = collectKeysDeep(ktTaxExp.data);
  for (const fk of FORBIDDEN_TAX_KEYS) {
    assert.equal(taxKeys.has(fk), false, `KT Thuế export leaked forbidden key: ${fk}`);
  }
  const ktTaxReportsBlocked = await callApi(reportsMod, db, '/api/ops-reports', 'ktthue@timestravel.vn', {
    action: 'unified_summary_report',
    periodType: 'month',
    periodKey: '2026-12'
  });
  assert.equal(ktTaxReportsBlocked.status, 403, 'KT Thuế blocked 403 from unified_summary_report');
});

// ============================================================================
// TC05 (Group 7B): Go-Live Honest Audit (G2-G5 Unmet, 0 Fake Sign-Off, 0 Reset,
//                  commission2027LiveEnabled === false) + Zero-Emoji / Zero-CDN Hygiene
// ============================================================================
test('v6.11.70 [TC05] Go-Live Honest Audit (G2-G5 unmet, 0 fake sign-off, 0 data reset, commission2027LiveEnabled===false) & Hygiene (0 Emoji, 0 CDN)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const cfgMod = await loadEsm('functions', 'api', 'ops-config.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedAllFiveRolesAndFounder(db, 'pilot');

  // Seed pilot order to verify Go-Live status check NEVER resets/deletes pilot data
  db.setDoc('ops_orders/TIMESBK_KEEP_PILOT', {
    orderCode: 'TIMESBK_KEEP_PILOT',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 5000000
  });

  // Seed suppliers with G6 ready (emailVerified / confirmed_by_sales), while G2-G5 stay honestly unconfigured!
  db.setDoc('ops_suppliers/SUP_01', {
    supplierId: 'SUP_01',
    name: 'Pullman Danang',
    email: 'res@pullman.vn',
    emailVerified: true
  });
  db.setDoc('ops_suppliers/SUP_02', {
    supplierId: 'SUP_02',
    name: 'KOI Resort',
    email: 'booking@koiresort.vn',
    emailStatus: 'confirmed_by_sales'
  });

  // 1. Founder checks golive_status -> G2-G5 honestly unmet, 0 fake sign-off, commission2027LiveEnabled === false!
  const glRes = await callApi(cfgMod, db, '/api/ops-config', 'book.timestravel@gmail.com', {
    action: 'golive_status'
  });
  assert.equal(glRes.status, 200, JSON.stringify(glRes.data));
  const gates = glRes.data.evaluation?.gates || glRes.data.gates || [];
  const gatesById = new Map(gates.map((g) => [String(g.id || '').toUpperCase(), g]));

  assert.equal(Boolean(glRes.data.evaluation?.canGoLive || glRes.data.evaluation?.allPassed || glRes.data.evaluation?.readyToGoLive), false, 'Go-Live MUST NOT be ready while G2-G5 are unmet');
  for (const gid of ['G2_VOUCHER_CONFIG', 'G3_BANK_ACCOUNTS', 'G4_VAT_AND_LOCK_APPROVERS', 'G5_COMMISSION_FORMULA']) {
    const g = gatesById.get(gid);
    assert.ok(g, `Gate ${gid} must exist in evaluation`);
    assert.equal(g.passed, false, `Gate ${gid} MUST remain honestly unmet`);
  }
  assert.equal(glRes.data.config?.financeLiveConfig?.commission2027LiveEnabled, false, 'commission2027LiveEnabled MUST be false');
  assert.notEqual(glRes.data.config?.commission2027LiveEnabled, true, 'top-level commission2027LiveEnabled MUST NOT be true');

  // 0 fake sign-offs by default
  const signoffs = glRes.data.roleSignoffs || {};
  for (const v of Object.values(signoffs)) {
    assert.equal(v, false, 'No fake Go-Live role sign-off may be pre-checked');
  }

  // 0 data reset
  assert.ok(db.getDoc('ops_orders/TIMESBK_KEEP_PILOT'), 'Go-Live audit MUST NEVER reset existing orders');

  // Sales & ADOS blocked 403 from save_golive_role_signoff & promote_pilot_to_live
  for (const nonAcctEmail of ['sales1@timestravel.vn', 'ados@timestravel.vn']) {
    const blockedSignoff = await callApi(cfgMod, db, '/api/ops-config', nonAcctEmail, {
      action: 'save_golive_role_signoff',
      roleKey: 'sales',
      checked: true
    });
    assert.equal(blockedSignoff.status, 403, `${nonAcctEmail} MUST be blocked 403 from save_golive_role_signoff`);

    const blockedPromote = await callApi(cfgMod, db, '/api/ops-config', nonAcctEmail, {
      action: 'promote_pilot_to_live'
    });
    assert.equal(blockedPromote.status, 403, `${nonAcctEmail} MUST be blocked 403 from promote_pilot_to_live`);
  }
  // AGM & KT Thuế are strictly 403 blocked from promote_pilot_to_live (never allowed to flip env)
  for (const email of ['agm.timestravel@gmail.com', 'ktthue@timestravel.vn']) {
    const switchBlocked = await callApi(cfgMod, db, '/api/ops-config', email, {
      action: 'promote_pilot_to_live'
    });
    assert.equal(switchBlocked.status, 403, `${email} promote_pilot_to_live MUST be rejected 403`);
  }
  // Founder & KT Tổng hợp CANNOT flip to live (412 Precondition Failed) while G2-G5 remain honestly unmet!
  for (const email of ['book.timestravel@gmail.com', 'dieuhanh.timestravel@gmail.com']) {
    const switchBlocked = await callApi(cfgMod, db, '/api/ops-config', email, {
      action: 'promote_pilot_to_live'
    });
    assert.equal(switchBlocked.status, 412, `${email} promote_pilot_to_live MUST be rejected 412 while G2-G5 are unmet`);
  }
  assert.equal(db.getDoc('ops_system_config/default').activeDataEnv, 'pilot', 'activeDataEnv stays pilot (0 fake Go-Live)');

  // 2. Strict Hygiene Check: 0 Unicode Emoji & 0 External CDN across all owned files
  const ownedFiles = [
    ['src', 'utils', 'OpsXlsxBuilder.js'],
    ['functions', 'api', 'ops-invoices.js'],
    ['functions', 'api', 'ops-reports.js'],
    ['functions', '_lib', 'opsTaxReportCore.js'],
    ['tests', 'v61170_accounting_excel_tax_rbac_e2e.test.cjs']
  ];
  for (const segs of ownedFiles) {
    const content = readText(...segs);
    const rel = segs.join('/');
    // Strip our own regex literal definition line when scanning the test file itself
    const scanText = rel.endsWith('.test.cjs')
      ? content.replace(/^const (?:STRICT_EMOJI_RE|EXTERNAL_CDN_RE) = .*$/gm, '')
      : content;
    assert.equal(STRICT_EMOJI_RE.test(scanText), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(scanText), false, `External CDN URL found in ${rel}`);
  }
});
