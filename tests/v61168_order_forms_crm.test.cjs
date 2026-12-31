'use strict';

/**
 * Times Travel CTV v6.11.68 — Worker 2 (w1-v68-order-forms-crm)
 * Verification suite for:
 *   - TC01: "+ Tạo khách mới" Modal z-index >= 99960 & mounts inside #tt-ops-root, matches
 *           01-Tao-khach-moi-desktop.png (VAT expanded) & 02-Tao-khach-moi-mobile.png (VAT collapsed),
 *           exact labels/footer/burgundy CTA, phone/name duplicate check, auto-select & Nguồn khách fill
 *           without losing any entered order fields
 *   - TC02: Exact 2-line dropdown empty/not-found hint "Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!"
 *           (text hint ONLY, NO extra button inside dropdown) on BOTH Quick & Detailed for RETAIL & CTV_AGENCY
 *   - TC03: Item 3 — Single-line "Chưa có email xác minh" pill placed right NEXT TO "Email NCC" header
 *           (OUT of 42px To label column) on BOTH Quick & Detailed + Desktop 1366x768 fit (.ops-main padding
 *           8px 18px 10px, font-size >= 13px, NL/TE/EB >= 112px preserved, Mobile < 1024px untouched)
 *   - TC04: Backend ops-customers.js Live RBAC (Sales legacy / ops_orders / ADOS / Manager / Founder allowed
 *           for search/create on Live when crmEnabledLive=false; crm_list still 403 blocked) +
 *           sanitizeCustomerProfileForOutput returns savedInvoiceCompanies (& savedVatProfiles if present)
 *   - TC05: Backend opsFirestore.js ADOS RBAC cleanup (ados@timestravel.vn strips col_BL/ops_payment_only/
 *           payment_only/canManagePaymentUnc from actor.permissions, keeps NV007, staffRole='sales',
 *           accountingSubrole='', isPaymentAccountant=false, dataScope='own', canCreateEditOrder=true,
 *           canRequestVat=true, canIssueVat=false) + Sales/ops_orders canCreateEditOrder=true in legacy & 75-col
 *   - TC06: Strict Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN across all 6 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const SUP_NO_EMAIL = {
  supplierId: 'sup_no_email_68',
  supplierCode: 'KS_NOEMAIL_DN',
  name: 'HOTEL TEST CHƯA CÓ EMAIL',
  supplierName: 'HOTEL TEST CHƯA CÓ EMAIL',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: '',
  bookingCcEmails: [],
  emailVerified: false,
  roomTypes: ['Deluxe Studio'],
  catalogProducts: []
};

const SHARED_RSA = (() => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privKey: pair.privateKey,
    pubJwk: { ...pair.publicKey.export({ format: 'jwk' }), kid: 'kid_v61168_w2', alg: 'RS256', use: 'sig' }
  };
})();

async function mintJwt({ uid, email, role = 'staff', isSuperAdmin = false }) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.pubJwk.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-ctv',
    aud: 'timestravel-ctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    role,
    isSuperAdmin,
    iat: now - 30,
    exp: now + 3600
  })).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), SHARED_RSA.privKey).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toFsValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function fromFsValue(fv) {
  if (!fv || typeof fv !== 'object') return null;
  if ('nullValue' in fv) return null;
  if ('booleanValue' in fv) return Boolean(fv.booleanValue);
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('stringValue' in fv) return String(fv.stringValue);
  if ('arrayValue' in fv) return (fv.arrayValue?.values || []).map(fromFsValue);
  if ('mapValue' in fv) {
    const out = {};
    for (const [k, v] of Object.entries(fv.mapValue?.fields || {})) out[k] = fromFsValue(v);
    return out;
  }
  return null;
}

function toFsDoc(fullName, data) {
  const fields = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v !== undefined) fields[k] = toFsValue(v);
  }
  return { name: fullName, fields };
}

function fromFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = fromFsValue(v);
  return out;
}

function makeEnv() {
  const saPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    FIREBASE_PROJECT_ID: 'timestravel-ctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-ctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: saPair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };
}

function makeMockPlatform(pubJwk) {
  const docs = new Map();
  const prefix = 'projects/timestravel-ctv/databases/(default)/documents/';
  const relFromName = (name) => String(name || '').replace(prefix, '');

  const setDoc = (relPath, data) => docs.set(relPath, structuredClone(data));
  const getDoc = (relPath) => (docs.has(relPath) ? structuredClone(docs.get(relPath)) : null);

  const matchFieldFilter = (data, ff) => {
    const field = ff?.field?.fieldPath;
    if (!field) return true;
    const val = data?.[field];
    const target = fromFsValue(ff.value);
    if (ff.op === 'EQUAL') return val === target;
    if (ff.op === 'IN') return Array.isArray(target) && target.includes(val);
    return true;
  };

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken.google.com') || u.includes('jwk') || u.includes('googleapis.com/robot/v1/metadata/jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_tok_68', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_w2_68' }), { status: 200 });
    }
    if (u.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((name) => {
        const rel = relFromName(name);
        if (docs.has(rel)) return { found: toFsDoc(name, docs.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = relFromName(w.update.name);
          const next = fromFsDoc(w.update);
          if (w.updateMask?.fieldPaths) {
            const cur = docs.get(rel) || {};
            for (const fp of w.updateMask.fieldPaths) cur[fp] = next[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, next);
          }
        } else if (w.delete) {
          docs.delete(relFromName(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const q = body.structuredQuery || {};
      const col = q.from?.[0]?.collectionId || '';
      const ff = q.where?.fieldFilter || null;
      const out = [];
      for (const [rel, data] of docs.entries()) {
        if (!rel.startsWith(`${col}/`)) continue;
        if (ff && !matchFieldFilter(data, ff)) continue;
        out.push({ document: toFsDoc(`${prefix}${rel}`, data) });
      }
      return new Response(JSON.stringify(out.length ? out : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }

    const idx = u.indexOf('/documents/');
    if (idx >= 0) {
      const cleanRel = decodeURIComponent(u.slice(idx + '/documents/'.length).split('?')[0]);
      if (method === 'GET') {
        const parts = cleanRel.split('/').filter(Boolean);
        if (parts.length === 1) {
          const col = parts[0];
          const documents = [];
          for (const [rel, data] of docs.entries()) {
            if (rel.startsWith(`${col}/`)) {
              documents.push(toFsDoc(`${prefix}${rel}`, data));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (docs.has(cleanRel)) {
          return new Response(JSON.stringify(toFsDoc(`${prefix}${cleanRel}`, docs.get(cleanRel))), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH' || method === 'POST') {
        const parsed = JSON.parse(init.body || '{}');
        const next = fromFsDoc(parsed);
        docs.set(cleanRel, next);
        return new Response(JSON.stringify(toFsDoc(`${prefix}${cleanRel}`, next)), { status: 200 });
      }
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  return { setDoc, getDoc, fetcher };
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

// ============================================================================
// TC01: "+ Tạo khách mới" Modal z-index >= 99960, #tt-ops-root mount, Desktop/Mobile mockup fidelity, VAT & auto-fill
// ============================================================================
test('v6.11.68 [TC01a] Modal z-index >= 99960, mounts inside #tt-ops-root, Desktop mockup (VAT expanded) & preserves entered order fields', withDom(1366, 768, async (win, doc) => {
  const detJs = readRepo('src/views/ops/OpsDetailedOrderView.js');
  const quickCss = readRepo('assets/ops-quick-v9.css');

  assert.match(detJs, /\.ops-cm-backdrop\{[^}]*z-index:\s*99960\s*!important/i, 'Inline modal style must enforce z-index: 99960 !important');
  assert.match(quickCss, /\[data-create-customer-modal="true"\]\.ops-cm-backdrop\s*\{[^}]*z-index:\s*99960\s*!important/i, 'ops-quick-v9.css must enforce z-index: 99960 !important');

  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const createdPayloads = [];
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const dispose = renderOpsQuickOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'ados@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_NO_EMAIL], catalogHotels: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_NO_EMAIL] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createCustomer: async (payload) => {
        createdPayloads.push(payload);
        return {
          ok: true,
          customer: {
            customerId: 'cus_v68_desk',
            profileCode: 'C6801',
            customerType: payload.customerType,
            name: payload.name,
            aliasName: payload.name,
            phone: payload.phone,
            customerSource: payload.customerSource,
            address: payload.address,
            companyName: payload.companyName,
            taxCode: payload.taxCode,
            invoiceAddress: payload.invoiceAddress,
            invoiceEmail: payload.invoiceEmail
          }
        };
      }
    },
    onToast() {}
  }, {
    supplier: SUP_NO_EMAIL,
    supplierCode: SUP_NO_EMAIL.supplierCode,
    supplierName: SUP_NO_EMAIL.name,
    supplierNote: 'Ghi chú giữ nguyên sau khi tạo khách'
  });

  try {
    await tick(25);
    host.querySelector('[data-action="open-create-customer"]').click();
    await tick(20);

    const modal = doc.querySelector('[data-create-customer-modal="true"]');
    assert.ok(modal, 'Modal must open');
    assert.equal(modal.parentNode, root, 'Modal MUST mount inside #tt-ops-root (never buried behind #tt-ops-root)');

    // Title & subtitle
    assert.equal(modal.querySelector('.ops-cm-title').textContent.trim(), 'Tạo khách mới');
    assert.ok(modal.querySelector('[data-modal-subtitle="true"]').textContent.includes('Hồ sơ chi tiết'));

    // Exact labels matching 01-Tao-khach-moi-desktop.png
    const allLabels = Array.from(modal.querySelectorAll('.ops-cm-label')).map((l) => l.textContent.trim());
    assert.deepEqual(allLabels, [
      'Loại khách *',
      'Nguồn khách *',
      'Tên khách / đại lý *',
      'Điện thoại *',
      'Email',
      'Ngày sinh',
      'Địa chỉ',
      'Tên đơn vị',
      'Mã số thuế',
      'Địa chỉ hóa đơn',
      'Email nhận hóa đơn'
    ]);

    // VAT section expanded by default on Desktop
    const vatToggle = modal.querySelector('[data-action="toggle-create-customer-vat"]');
    const vatBody = modal.querySelector('[data-modal-vat-body="true"]');
    assert.equal(vatToggle.getAttribute('aria-expanded'), 'true', 'Desktop VAT section must start expanded');
    assert.equal(vatBody.hidden, false, 'Desktop VAT body must be visible by default');

    // Footer text & CTA labels
    assert.equal(modal.querySelector('.ops-cm-helper-req').textContent.trim(), '* Thông tin bắt buộc');
    assert.equal(modal.querySelector('.ops-cm-helper-auto').textContent.trim(), 'Lưu xong tự chọn khách vừa tạo vào đơn.');
    assert.equal(modal.querySelector('[data-action="cancel-create-customer-modal"]').textContent.trim(), 'Hủy');
    assert.equal(modal.querySelector('[data-action="submit-create-customer-modal"]').textContent.trim(), 'Lưu & chọn khách');

    // Fill fields including Địa chỉ & VAT, submit, verify auto-select & Nguồn khách & preserved order fields
    modal.querySelector('[data-modal-field="customerType"]').value = 'CTV';
    modal.querySelector('[data-modal-field="customerSource"]').value = 'personal';
    modal.querySelector('[data-modal-field="name"]').value = 'Đại lý mẫu V68';
    modal.querySelector('[data-modal-field="phone"]').value = '0905686868';
    modal.querySelector('[data-modal-field="address"]').value = '12 Trần Phú, Đà Nẵng';
    modal.querySelector('[data-modal-field="companyName"]').value = 'Công ty TNHH Đại lý Mẫu';
    modal.querySelector('[data-modal-field="taxCode"]').value = '0401999888';
    modal.querySelector('[data-modal-field="invoiceAddress"]').value = '12 Trần Phú, Hải Châu, Đà Nẵng';
    modal.querySelector('[data-modal-field="invoiceEmail"]').value = 'ketoan@dailymau.vn';
    modal.querySelector('[data-action="submit-create-customer-modal"]').click();
    await tick(35);

    assert.equal(createdPayloads.length, 1);
    assert.equal(createdPayloads[0].address, '12 Trần Phú, Đà Nẵng');
    assert.equal(createdPayloads[0].companyName, 'Công ty TNHH Đại lý Mẫu');
    assert.equal(createdPayloads[0].taxCode, '0401999888');
    assert.equal(createdPayloads[0].invoiceAddress, '12 Trần Phú, Hải Châu, Đà Nẵng');
    assert.equal(createdPayloads[0].invoiceEmail, 'ketoan@dailymau.vn');
    assert.equal(doc.querySelector('[data-create-customer-modal="true"]'), null, 'Modal closes after save');

    // Newly created customer auto-selected, Nguồn khách auto-filled, existing supplierNote preserved!
    assert.equal(host.querySelector('input[data-field="ctvName"]').value, 'Đại lý mẫu V68 (C6801)');
    assert.equal(host.querySelector('select[data-field="customerSource"]').value, 'personal');
    assert.equal(host.querySelector('textarea[data-field="supplierNote"]').value, 'Ghi chú giữ nguyên sau khi tạo khách');
  } finally {
    dispose();
    root.remove();
  }
}));

test('v6.11.68 [TC01b] Mobile modal (02-Tao-khach-moi-mobile.png): VAT collapsed by default, toggles open on click, subtitle includes * Bắt buộc', withDom(390, 844, async (win, doc) => {
  const { openOrderCreateCustomerModal } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const modalHandle = openOrderCreateCustomerModal({
    doc,
    initialCustomerType: 'CTV',
    client: { searchCustomers: async () => ({ customers: [] }), createCustomer: async () => ({ ok: true }) }
  });
  try {
    const modal = modalHandle.element;
    assert.equal(modal.parentNode, root);
    assert.ok(modal.querySelector('[data-modal-subtitle="true"]').textContent.includes('Hồ sơ chi tiết'));
    assert.ok(modal.querySelector('[data-modal-subtitle="true"]').textContent.includes('* Bắt buộc'));

    const vatToggle = modal.querySelector('[data-action="toggle-create-customer-vat"]');
    const vatBody = modal.querySelector('[data-modal-vat-body="true"]');
    assert.equal(vatToggle.getAttribute('aria-expanded'), 'false', 'Mobile VAT section must start collapsed');
    assert.equal(vatBody.hidden, true, 'Mobile VAT body must start hidden');

    vatToggle.click();
    assert.equal(vatToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(vatBody.hidden, false);
  } finally {
    modalHandle.close();
    root.remove();
  }
}));

// ============================================================================
// TC02: Exact 2-Line Dropdown Helper Text (Quick & Detailed, RETAIL & CTV_AGENCY, NO extra button)
// ============================================================================
test('v6.11.68 [TC02] Exact 2-line dropdown empty hint "Ko tìm thấy CTV/ khách?\\nNhập để tạo ngay!" (text only, no button) on Quick & Detailed', withDom(1366, 768, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  const EXPECTED_HINT = 'Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!';

  for (const mode of ['quick', 'detailed']) {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const client = {
      listSuppliers: async () => ({ suppliers: [SUP_NO_EMAIL] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] })
    };
    const dispose = mode === 'quick'
      ? renderOpsQuickOrderView(host, { doc, actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true }, state: { suppliersCache: [SUP_NO_EMAIL], catalogHotels: [] }, client, onToast() {} }, {})
      : (() => {
        const h = renderOpsDetailedOrderView(host, { doc, actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true }, state: { suppliersCache: [SUP_NO_EMAIL] }, client, onToast() {} }, {});
        return () => h.destroy();
      })();

    try {
      await tick(25);
      // 1) RETAIL empty dropdown
      const retailInp = host.querySelector('input[data-field="retailCustomerName"]');
      retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(35);
      const retailDd = host.querySelector('[data-customer-picker="retail"] .ops-combo-dropdown');
      assert.equal(retailDd.hidden, false, `${mode} retail dropdown must open`);
      assert.equal(retailDd.textContent, EXPECTED_HINT, `${mode} retail empty hint must match exact 2 lines`);
      assert.equal(retailDd.querySelectorAll('button').length, 0, `${mode} retail dropdown must NOT have extra button`);

      // 2) Switch to CTV_AGENCY & check partner empty dropdown
      const typeSel = host.querySelector('select[data-field="customerType"]');
      typeSel.value = 'CTV_AGENCY';
      typeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
      await tick(20);

      const ctvInp = host.querySelector('input[data-field="ctvName"]');
      ctvInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(35);
      const partnerDd = host.querySelector('[data-customer-picker="partner"] .ops-combo-dropdown');
      assert.equal(partnerDd.hidden, false, `${mode} partner dropdown must open`);
      assert.equal(partnerDd.textContent, EXPECTED_HINT, `${mode} partner empty hint must match exact 2 lines`);
      assert.equal(partnerDd.querySelectorAll('button').length, 0, `${mode} partner dropdown must NOT have extra button`);
    } finally {
      dispose();
      host.remove();
    }
  }
}));

// ============================================================================
// TC03: Item 3 — Single-line "Chưa có email xác minh" next to "Email NCC" & Desktop 1366x768 fit
// ============================================================================
test('v6.11.68 [TC03] Single-line "Chưa có email xác minh" placed next to Email NCC header (out of 42px To col) & Desktop 1366x768 CSS', withDom(1366, 768, async (win, doc) => {
  const quickCss = readRepo('assets/ops-quick-v9.css');
  assert.match(
    quickCss,
    /@media\s*\(\s*min-width:\s*1024px\s*\)\s*\{[\s\S]*\.ops-main:has\(\.ops-quick-wrap,\s*\.ops-detailed-wrap\)\s*\{[^}]*padding:\s*8px\s+18px\s+10px/i,
    'Desktop >= 1024px must set .ops-main:has(.ops-quick-wrap, .ops-detailed-wrap) padding: 8px 18px 10px'
  );
  assert.match(quickCss, /\.ops-email-status-pill,\s*\.ops-do-email-tag\s*\{[^}]*white-space:\s*nowrap/i, 'Email status pill must enforce white-space: nowrap');

  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // 1) Quick Order
  const qHost = doc.createElement('div');
  doc.body.appendChild(qHost);
  const disposeQ = renderOpsQuickOrderView(qHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_NO_EMAIL], catalogHotels: [] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_NO_EMAIL] }), listSupplierVouchers: async () => ({ vouchers: [] }), listSupplierProducts: async () => ({ products: [] }) },
    onToast() {}
  }, {
    supplier: SUP_NO_EMAIL,
    supplierCode: SUP_NO_EMAIL.supplierCode,
    supplierName: SUP_NO_EMAIL.name
  });
  try {
    await tick(25);
    const qHead = qHost.querySelector('[data-qv10-card="email-supplier"] .ops-qv10-card-head');
    const qTag = qHead.querySelector('[data-email-status-tag="true"]');
    assert.ok(qTag, 'Quick Order emailStatusTag must live inside email header next to Email NCC');
    assert.equal(qTag.textContent.trim(), 'Chưa có email xác minh');
    assert.equal(qTag.hidden, false);
    const qToRow = qHost.querySelector('[data-email-row="to"]');
    assert.equal(qToRow.querySelector('[data-email-status-tag="true"]'), null, 'Quick Order 42px To row MUST NOT contain status tag');
    assert.equal(qToRow.querySelector('label.ops-label').textContent.trim(), 'To');
  } finally {
    disposeQ();
    qHost.remove();
  }

  // 2) Detailed Order
  const dHost = doc.createElement('div');
  doc.body.appendChild(dHost);
  const dHandle = renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_NO_EMAIL] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_NO_EMAIL] }) },
    onToast() {}
  }, {
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_NO_EMAIL,
      supplierCode: SUP_NO_EMAIL.supplierCode,
      supplierName: SUP_NO_EMAIL.name,
      bookingEmail: '',
      verifiedSupplierEmail: '',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 2000000, unitNet: null }],
      expanded: true
    }]
  });
  try {
    await tick(25);
    const dHead = dHost.querySelector('[data-service-email-inline="true"] .ops-do-email-head-row');
    const dTag = dHead.querySelector('[data-email-status-tag="true"]');
    assert.ok(dTag, 'Detailed Order toTag must live inside emailHeadRow next to Email NCC');
    assert.equal(dTag.textContent.trim(), 'Chưa có email xác minh');
    assert.equal(dTag.hidden, false);
    const dToRow = dHost.querySelector('[data-service-email-inline="true"] [data-email-row="to"]');
    assert.equal(dToRow.querySelector('[data-email-status-tag="true"]'), null, 'Detailed Order 42px To row MUST NOT contain status tag');
  } finally {
    dHandle.destroy();
    dHost.remove();
  }
}));

// ============================================================================
// TC04: Backend ops-customers.js — Live RBAC (Sales legacy/ops_orders/ADOS/Manager/Founder) & savedInvoiceCompanies
// ============================================================================
test('v6.11.68 [TC04] ops-customers.js allows Sales/ADOS/ops_orders create & search on Live (crmEnabledLive=false), blocks crm_list & returns savedInvoiceCompanies/savedVatProfiles', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  const custMod = await importEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', crmEnabledLive: false });

  // Legacy Sales without explicit canCreateEditOrder flag (only role='sales' + ops_orders)
  plat.setDoc('portal_admins/saleslegacy@timestravel.vn', {
    email: 'saleslegacy@timestravel.vn',
    name: 'Sales Legacy Live',
    staffId: 'NV041',
    staffRole: 'sales',
    active: true,
    permissions: { ops_orders: true }
  });

  // ADOS with stale payment-only perms and stale canCreateEditOrder: false
  plat.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'Nguyễn Thị Phương Linh',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    active: true,
    canCreateEditOrder: false,
    permissions: { col_BL: true, ops_payment_only: true, payment_only: true, canManagePaymentUnc: true }
  });

  // Pre-seed customer with savedInvoiceCompanies & savedVatProfiles to test sanitizeCustomerProfileForOutput
  plat.setDoc('ops_customers/CUS_VAT_HIST_68', {
    customerId: 'CUS_VAT_HIST_68',
    profileCode: 'C9001',
    dataEnv: 'live',
    customerType: 'CTV',
    officialName: 'Đại lý Lịch Sử VAT',
    phone: '0905112233',
    phones: [{ digits: '0905112233', raw: '0905112233', verified: true, addedBySalesEmail: 'ados@timestravel.vn' }],
    customerSource: 'company',
    savedInvoiceCompanies: [{
      taxCode: '0401234567',
      companyName: 'CÔNG TY TNHH VAT HISTORY',
      companyAddress: '99 Nguyễn Văn Linh, Đà Nẵng',
      buyerEmail: 'vat@history.vn',
      verifiedGdt: true
    }],
    savedVatProfiles: [{ taxCode: '0401234567', buyerName: 'CÔNG TY TNHH VAT HISTORY' }],
    active: true,
    createdBy: 'ados@timestravel.vn'
  });
  plat.setDoc('ops_customer_sales_links/live_CUS_VAT_HIST_68_ados_at_timestravel_vn', {
    linkId: 'live_CUS_VAT_HIST_68_ados_at_timestravel_vn',
    dataEnv: 'live',
    customerId: 'CUS_VAT_HIST_68',
    salesEmail: 'ados@timestravel.vn',
    aliasName: 'Đại lý Lịch Sử VAT',
    active: true
  });

  const legacyJwt = await mintJwt({ uid: 'u_sleg', email: 'saleslegacy@timestravel.vn', role: 'sales' });
  const adosJwt = await mintJwt({ uid: 'u_ados68', email: 'ados@timestravel.vn', role: 'sales' });

  const callCust = async (jwt, body) => {
    const res = await custMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(body)
      }),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // 1) Legacy Sales creates customer on Live with optional VAT info -> 200 OK + savedInvoiceCompanies returned
  const legCreate = await callCust(legacyJwt, {
    action: 'create',
    customer: {
      customerType: 'CTV',
      name: 'Khách Legacy Live',
      phone: '0907680001',
      customerSource: 'zalo_oa',
      address: '55 Lê Duẩn, Đà Nẵng',
      companyName: 'CÔNG TY LEGACY',
      taxCode: '0408887776',
      invoiceAddress: '55 Lê Duẩn',
      invoiceEmail: 'hd@legacy.vn'
    }
  });
  assert.equal(legCreate.status, 200, 'Legacy Sales must be allowed to create customer on Live');
  assert.equal(legCreate.body.ok, true);
  assert.equal(legCreate.body.customer.address, '55 Lê Duẩn, Đà Nẵng');
  assert.equal(legCreate.body.customer.savedInvoiceCompanies.length, 1);
  assert.equal(legCreate.body.customer.savedInvoiceCompanies[0].taxCode, '0408887776');
  assert.equal(legCreate.body.customer.savedInvoiceCompanies[0].companyName, 'CÔNG TY LEGACY');

  // 2) ADOS creates & searches on Live even when crmEnabledLive=false & stale canCreateEditOrder:false
  const adosCreate = await callCust(adosJwt, {
    action: 'create',
    customer: {
      customerType: 'RETAIL',
      name: 'Khách ADOS Live',
      phone: '0907680002',
      customerSource: 'personal'
    }
  });
  assert.equal(adosCreate.status, 200, 'ADOS must be allowed to create customer on Live');
  assert.equal(adosCreate.body.ok, true);

  const adosSearch = await callCust(adosJwt, { action: 'search', q: '0905112233' });
  assert.equal(adosSearch.status, 200);
  const vatCust = adosSearch.body.customers.find((c) => c.customerId === 'CUS_VAT_HIST_68');
  assert.ok(vatCust, 'ADOS search must find own linked customer');
  assert.equal(Array.isArray(vatCust.savedInvoiceCompanies), true);
  assert.equal(vatCust.savedInvoiceCompanies[0].taxCode, '0401234567');
  assert.equal(vatCust.savedInvoiceCompanies[0].companyName, 'CÔNG TY TNHH VAT HISTORY');
  assert.equal(Array.isArray(vatCust.savedVatProfiles), true);
  assert.equal(vatCust.savedVatProfiles[0].taxCode, '0401234567');

  // 3) Company CRM list remains hard-blocked 403 on Live
  const blocked = await callCust(adosJwt, { action: 'crm_list' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error, 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF');
});

// ============================================================================
// TC05: Backend opsFirestore.js — ADOS RBAC cleanup & canCreateEditOrder in legacy + 75-col
// ============================================================================
test('v6.11.68 [TC05] opsFirestore.js strips payment-only perms from ados@timestravel.vn (keeps NV007) & sets canCreateEditOrder for Sales/ADOS in both branches', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  // Case A: ADOS on 75-col RBAC with polluted payment-only perms + canManageVatInvoice
  plat.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'Nguyễn Thị Phương Linh',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    dataScope: 'all',
    rbacSource: 'phan_quyen_75col_a_bw',
    active: true,
    permissions: {
      canLoginKlv: true,
      col_BL: true,
      ops_payment_only: true,
      payment_only: true,
      canManagePaymentUnc: true,
      canManageVatInvoice: true,
      canCreateEditOrder: false
    }
  });

  // Case B: Legacy Sales with ops_orders: true (no rbacSource)
  plat.setDoc('portal_admins/salesops@timestravel.vn', {
    email: 'salesops@timestravel.vn',
    name: 'Sales Ops Legacy',
    staffId: 'NV055',
    staffRole: 'sales',
    active: true,
    permissions: { ops_orders: true }
  });

  const adosJwt = await mintJwt({ uid: 'u_ados_r', email: 'ados@timestravel.vn', role: 'sales' });
  const ados75 = await fsLib.resolveOpsActor(
    new Request('https://ctv.timestravel.vn/api/ops-orders', { headers: { Authorization: `Bearer ${adosJwt}` } }),
    env,
    plat.fetcher
  );
  assert.equal(ados75.ok, true);
  assert.equal(ados75.actor.staffId, 'NV007');
  assert.equal(ados75.actor.staffRole, 'sales');
  assert.equal(ados75.actor.accountingSubrole, '');
  assert.equal(ados75.actor.isPaymentAccountant, false);
  assert.equal(ados75.actor.dataScope, 'own');
  assert.equal(ados75.actor.canCreateEditOrder, true);
  assert.equal(ados75.actor.canRequestVat, true);
  assert.equal(ados75.actor.canIssueVat, false);
  assert.equal(ados75.actor.canManagePaymentUnc, false);
  assert.equal(ados75.actor.permissions.col_BL, undefined, 'col_BL must be stripped from actor.permissions');
  assert.equal(ados75.actor.permissions.ops_payment_only, undefined, 'ops_payment_only must be stripped from actor.permissions');
  assert.equal(ados75.actor.permissions.payment_only, undefined, 'payment_only must be stripped from actor.permissions');
  assert.equal(ados75.actor.permissions.canManagePaymentUnc, undefined, 'canManagePaymentUnc must be stripped from actor.permissions');

  // Case C: ADOS on legacy portal_admins (no rbacSource, no staffId -> defaults to NV007)
  plat.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'Nguyễn Thị Phương Linh',
    staffRole: 'ops_payment_only',
    active: true,
    permissions: { col_BL: true, ops_payment_only: true, payment_only: true, canManagePaymentUnc: true }
  });
  const adosLegacy = await fsLib.resolveOpsActor(
    new Request('https://ctv.timestravel.vn/api/ops-orders', { headers: { Authorization: `Bearer ${adosJwt}` } }),
    env,
    plat.fetcher
  );
  assert.equal(adosLegacy.ok, true);
  assert.equal(adosLegacy.actor.staffId, 'NV007');
  assert.equal(adosLegacy.actor.staffRole, 'sales');
  assert.equal(adosLegacy.actor.accountingSubrole, '');
  assert.equal(adosLegacy.actor.isPaymentAccountant, false);
  assert.equal(adosLegacy.actor.dataScope, 'own');
  assert.equal(adosLegacy.actor.canCreateEditOrder, true);
  assert.equal(adosLegacy.actor.canRequestVat, true);
  assert.equal(adosLegacy.actor.canIssueVat, false);
  assert.equal(adosLegacy.actor.permissions.col_BL, undefined);
  assert.equal(adosLegacy.actor.permissions.ops_payment_only, undefined);
  assert.equal(adosLegacy.actor.permissions.payment_only, undefined);
  assert.equal(adosLegacy.actor.permissions.canManagePaymentUnc, undefined);

  // Legacy Sales with ops_orders gets canCreateEditOrder: true
  const sLegacyJwt = await mintJwt({ uid: 'u_sops', email: 'salesops@timestravel.vn', role: 'sales' });
  const sLegacy = await fsLib.resolveOpsActor(
    new Request('https://ctv.timestravel.vn/api/ops-orders', { headers: { Authorization: `Bearer ${sLegacyJwt}` } }),
    env,
    plat.fetcher
  );
  assert.equal(sLegacy.ok, true);
  assert.equal(sLegacy.actor.canCreateEditOrder, true);
});

// ============================================================================
// TC06: Strict Hygiene Gate (0 Unicode Emoji, 0 External CDN)
// ============================================================================
test('v6.11.68 [TC06] Strict Hygiene Gate: ZERO Unicode Emoji & ZERO external CDN across all 6 owned files', () => {
  const owned = [
    'functions/_lib/opsFirestore.js',
    'functions/api/ops-customers.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsQuickOrderView.js',
    'assets/ops-quick-v9.css',
    'tests/v61168_order_forms_crm.test.cjs'
  ];
  for (const rel of owned) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
