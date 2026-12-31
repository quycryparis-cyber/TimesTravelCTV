'use strict';

/**
 * Times Travel CTV v6.11.65 (Wave 1 — w1-v65-founder-kttt-bell)
 * End-to-End Verification Suite:
 *   - TC01: Item #7  — OFFICE_INCOME in ops-vouchers.js & OpsOutsideVoucherModal.js (4 office income categories, branchCode sync, LUONG_BAO_HIEM kept, 0 Chi lỗ đơn hàng)
 *   - TC02: Item #8  — Form Tạo đề nghị chi (Chi nội bộ default, Mã đơn hidden until Chi đơn hàng + searchable autocomplete, supplier autocomplete + free-text, live amtInp.value read, single RPC submitDisbursementProposal with fixed draftClientRequestId, E05 green banner)
 *   - TC03: Full Backend + Bell E2E — Phương Linh submits DNC -> Founder Bell + stamp -> Founder approves unique PC (double-approve 409) -> AGM Bell (accountant_payment role fix) + stamp -> AGM toggle_pc_unc_sent (tracking-only: stays Chờ chuyển, 0 actualPaid, 0 ledger) -> Statement reconcile marks Đã chi
 *   - TC04: Item #11 — Founder Dashboard D03..D06 ("Chờ chị duyệt" below 4 shortcuts & before 4 filters, 0-nav D05/D06 modal approve/return, collapse at 0 pending)
 *   - TC05: Item #12 — KTTT Payment Hub E01..E03/E05 (4 tabs default Chờ chuyển, Copy PC + Xem phiếu modal, checkbox Đã gửi ủy nhiệm chi, 0 Gửi UNC / Đánh dấu đã chuyển) + Workspace Bell E04 ("Duyệt chi" tag & 0-nav deep-link before orderCode)
 *   - TC06: Hygiene  — ZERO Unicode Emoji & ZERO External CDN across all 6+1 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const OWNED_FILES = [
  'functions/api/ops-vouchers.js',
  'functions/api/ops-comments.js',
  'src/views/ops/OpsWorkspaceApp.js',
  'src/views/ops/OpsRoleDashboardV696View.js',
  'src/views/ops/OpsOutsideVoucherModal.js',
  'src/views/ops/OpsPaymentHubView.js',
  'tests/v61165_t35_founder_kttt_disbursement_e2e.test.cjs'
];

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevEvent = globalThis.Event;
    const prevCustomEvent = globalThis.CustomEvent;
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.Event = win.Event;
    globalThis.CustomEvent = win.CustomEvent;
    try {
      await fn(win, win.document);
    } finally {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.Event = prevEvent;
      globalThis.CustomEvent = prevCustomEvent;
      try { win.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// In-Memory Firestore + Auth Harness (mirrors Cloudflare Edge Firestore REST)
// ============================================================================
const SHARED_RSA = (() => {
  const kid = 'kid-v61165-w1-e2e';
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

function makeFakeJwt({ uid = 'u1', email = 'user@timestravel.vn', name = 'User' } = {}) {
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
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), SHARED_RSA.pem);
  return `${signingInput}.${b64url(sig)}`;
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

function fromFsVal(node) {
  if (!node || typeof node !== 'object') return null;
  if ('nullValue' in node) return null;
  if ('booleanValue' in node) return Boolean(node.booleanValue);
  if ('integerValue' in node) return Number(node.integerValue);
  if ('doubleValue' in node) return Number(node.doubleValue);
  if ('stringValue' in node) return String(node.stringValue);
  if ('arrayValue' in node) return (node.arrayValue?.values || []).map(fromFsVal);
  if ('mapValue' in node) {
    const out = {};
    for (const [k, v] of Object.entries(node.mapValue?.fields || {})) {
      out[k] = fromFsVal(v);
    }
    return out;
  }
  return null;
}

function fromFsFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) {
    out[k] = fromFsVal(v);
  }
  return out;
}

function createInMemoryFirestoreHarness(seedDocs = {}) {
  const store = new Map(Object.entries(seedDocs));
  const prefix = 'projects/timestravelctv/databases/(default)/documents/';
  const toFsDoc = (rel, data) => ({
    name: `${prefix}${rel}`,
    fields: toFsVal(data).mapValue.fields
  });
  const extractRel = (fullName) => {
    const idx = String(fullName || '').indexOf('/documents/');
    return idx >= 0 ? decodeURIComponent(String(fullName).slice(idx + '/documents/'.length).split('?')[0]) : '';
  };

  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : String(input?.url || '');
    const method = String(init?.method || 'GET').toUpperCase();

    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_tok', expires_in: 3600 }), { status: 200 });
    }

    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(String(init.body || '{}'));
      const docs = Array.isArray(body.documents) ? body.documents : [];
      const out = docs.map((full) => {
        const rel = extractRel(full);
        if (store.has(rel)) return { found: toFsDoc(rel, store.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(String(init.body || '{}'));
      const writes = Array.isArray(body.writes) ? body.writes : [];
      for (const w of writes) {
        if (w.update && w.update.name) {
          const rel = extractRel(w.update.name);
          const nextObj = fromFsFields(w.update.fields || {});
          const mask = w.updateMask?.fieldPaths;
          if (Array.isArray(mask) && mask.length && store.has(rel)) {
            const merged = { ...store.get(rel) };
            for (const f of mask) merged[f] = nextObj[f];
            store.set(rel, merged);
          } else {
            store.set(rel, nextObj);
          }
        } else if (w.delete) {
          store.delete(extractRel(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({ updateTime: new Date().toISOString() })) }), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(String(init.body || '{}'));
      const colId = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const filter = body?.structuredQuery?.where?.fieldFilter;
      const matches = [];
      for (const [rel, data] of store.entries()) {
        if (!rel.startsWith(`${colId}/`)) continue;
        if (filter) {
          const fp = filter.field?.fieldPath;
          const want = fromFsVal(filter.value);
          if (data?.[fp] !== want) continue;
        }
        matches.push({ document: toFsDoc(rel, data) });
      }
      return new Response(JSON.stringify(matches.length ? matches : [{}]), { status: 200 });
    }

    const idx = url.indexOf('/documents/');
    if (idx >= 0) {
      const rel = decodeURIComponent(url.slice(idx + '/documents/'.length).split('?')[0]);
      const parts = rel.split('/').filter(Boolean);
      if (method === 'GET') {
        if (parts.length === 1) {
          const col = parts[0];
          const documents = [];
          for (const [k, v] of store.entries()) {
            if (k.startsWith(`${col}/`) && k.slice(col.length + 1).indexOf('/') === -1) {
              documents.push(toFsDoc(k, v));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (store.has(rel)) {
          return new Response(JSON.stringify(toFsDoc(rel, store.get(rel))), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
      }
      if (method === 'PATCH' || method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        const nextObj = fromFsFields(body.fields || {});
        store.set(rel, nextObj);
        return new Response(JSON.stringify(toFsDoc(rel, nextObj)), { status: 200 });
      }
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  return { env, fetcher, store };
}

function buildStandardStaffSeed() {
  return {
    'ops_system_config/global': {
      activeDataEnv: 'pilot',
      financeLiveConfig: { killSwitchFinanceWrite: false, voucherPrefixPt: 'PT', voucherPrefixPc: 'PC' }
    },
    'portal_admins/book.timestravel@gmail.com': {
      staffId: 'NV001',
      name: 'Founder Times Travel',
      email: 'book.timestravel@gmail.com',
      role: 'super_admin',
      staffRole: 'founder',
      active: true,
      isSuperAdmin: true,
      isFounder: true,
      isFounderViewer: true,
      permissions: {
        ops_access: true,
        canViewAllBranches: true,
        canApproveDisbursement: true,
        canCreateDisbursementProposal: true,
        canCreatePaymentVoucher: true,
        col_BY: true,
        col_BT: true,
        col_AO: true,
        col_BZ: true
      },
      branch: 'HQ',
      status: 'active'
    },
    'portal_admins/dieuhanh.timestravel@gmail.com': {
      staffId: 'NV005',
      name: 'Lan Anh KTTH',
      email: 'dieuhanh.timestravel@gmail.com',
      role: 'ops_accountant',
      staffRole: 'ops_accountant',
      accountingSubrole: 'accountant_general',
      active: true,
      isAccountant: true,
      isStrictAccountant: true,
      isGeneralAccountant: true,
      permissions: {
        ops_access: true,
        ops_finance: true,
        canCreatePaymentVoucher: true,
        canClassifyCashflow: true,
        col_AO: true,
        col_BZ: true
      },
      branch: 'HQ',
      status: 'active'
    },
    'portal_admins/ketoanthue@timestravel.vn': {
      staffId: 'NV006',
      name: 'Ke Toan Thue',
      email: 'ketoanthue@timestravel.vn',
      role: 'accountant_tax',
      staffRole: 'accountant_tax',
      accountingSubrole: 'accountant_tax',
      active: true,
      isTaxAccountant: true,
      permissions: {
        ops_access: true,
        ops_vat_only: true,
        col_BK: true
      },
      branch: 'HQ',
      status: 'active'
    },
    'portal_admins/agm.timestravel@gmail.com': {
      staffId: 'NV007',
      name: 'Phương Linh',
      email: 'agm.timestravel@gmail.com',
      role: 'accountant_payment',
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      active: true,
      isPaymentAccountant: true,
      canCreateDisbursementProposal: true,
      canManagePaymentUnc: true,
      canExecutePayment: true,
      permissions: {
        ops_access: true,
        ops_payment_only: true,
        col_BY: true,
        col_BL: true,
        canCreateDisbursementProposal: true,
        canManagePaymentUnc: true
      },
      branch: 'HQ',
      status: 'active'
    },
    'portal_admins/sales16@timestravel.vn': {
      staffId: 'NV016',
      name: 'Sales Test',
      email: 'sales16@timestravel.vn',
      role: 'sales',
      staffRole: 'sales',
      active: true,
      permissions: {
        ops_access: true
      },
      branch: 'VPDN',
      status: 'active'
    },
    'ops_orders/TIMESBK0127': {
      orderCode: 'TIMESBK0127',
      dataEnv: 'pilot',
      status: 'confirmed',
      guestRepName: 'Khách mẫu A',
      totalReceivable: 10000000,
      actualReceived: 10000000,
      totalPayable: 8000000,
      actualPaid: 0,
      primarySupplierCode: 'KS0001',
      primarySupplierName: 'Khách sạn mẫu A',
      branch: 'VPDN'
    }
  };
}

// ============================================================================
// TC01: Hạng mục 7 — OFFICE_INCOME in ops-vouchers.js & OpsOutsideVoucherModal.js
// ============================================================================
test('v6.11.65 W1 [TC01] Item #7: OFFICE_INCOME categories in OpsOutsideVoucherModal + ops-vouchers.js assigns businessCategory=OFFICE_INCOME & branchCode=officeBranchCode', withDom(async (win, doc) => {
  const modalMod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1. UI category checks
  const cats = modalMod.OUTSIDE_VOUCHER_CATEGORIES_30;
  assert.ok(cats.some((c) => c.id === 'LUONG_BAO_HIEM' && c.label === 'Lương & bảo hiểm'));
  assert.equal(cats.some((c) => /chi.*lo.*don/i.test(c.id) || /chi lỗ đơn hàng/i.test(c.label)), false);

  const officeMap = [
    { id: 'THU_VAN_PHONG_TRU_SO', label: 'Thu văn phòng - Trụ sở', branch: 'HQ' },
    { id: 'THU_VAN_PHONG_HA_NOI', label: 'Thu văn phòng - Hà Nội', branch: 'VPHN' },
    { id: 'THU_VAN_PHONG_DA_NANG', label: 'Thu văn phòng - Đà Nẵng', branch: 'VPDN' },
    { id: 'THU_VAN_PHONG_PHU_THO', label: 'Thu văn phòng - Phú Thọ', branch: 'VPPT' }
  ];
  for (const exp of officeMap) {
    const found = cats.find((c) => c.id === exp.id);
    assert.ok(found, `Missing ${exp.id} in OUTSIDE_VOUCHER_CATEGORIES_30`);
    assert.equal(found.label, exp.label);
    assert.equal(found.officeBranchCode, exp.branch);
    assert.equal(found.businessCategory, 'OFFICE_INCOME');
    assert.deepEqual([...found.directions], ['IN']);
  }

  // 2. UI openOutsideVoucherModal syncs office branch & sends OFFICE_INCOME
  const createPayloads = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const modal = modalMod.openOutsideVoucherModal({
    voucherType: 'PT',
    doc,
    hostEl: host,
    actor: { staffId: 'NV005', email: 'dieuhanh.timestravel@gmail.com', isAccountant: true, isGeneralAccountant: true },
    client: {
      createVoucher: async (p) => {
        createPayloads.push(p);
        return { ok: true, voucherNo: 'PT0099', voucher: { ...p, voucherNo: 'PT0099' } };
      }
    }
  });
  const form = host.querySelector('[data-outside-voucher-form="true"]');
  form.querySelector('[data-field="amount"]').value = '15.000.000';
  const catSel = form.querySelector('[data-field="category30"]');
  catSel.value = 'THU_VAN_PHONG_DA_NANG';
  catSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const officeNote = form.querySelector('[data-office-income-branch-note="true"]');
  assert.equal(officeNote.hidden, false);
  assert.equal(officeNote.getAttribute('data-office-branch-code'), 'VPDN');

  form.querySelector('[data-field="partyName"]').value = 'VP Đà Nẵng';
  form.querySelector('[data-field="reason"]').value = 'Thu hoạt động văn phòng Đà Nẵng tháng 12';
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  assert.equal(createPayloads.length, 1);
  assert.equal(createPayloads[0].businessCategory, 'OFFICE_INCOME');
  assert.equal(createPayloads[0].branchCode, 'VPDN');
  assert.equal(createPayloads[0].officeBranchCode, 'VPDN');
  modal.close();

  // 3. Backend ops-vouchers.js accepts OFFICE_INCOME without falling back to ORDER_RECEIPT
  const { env, fetcher, store } = createInMemoryFirestoreHarness(buildStandardStaffSeed());
  const lanAnhJwt = makeFakeJwt({ uid: 'u-la', email: 'dieuhanh.timestravel@gmail.com', name: 'Lan Anh' });
  const req = new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lanAnhJwt}` },
    body: JSON.stringify({
      action: 'create',
      voucher: {
        voucherType: 'PT',
        isOutsideOrder: true,
        amount: 12000000,
        accountGroup: 'COMPANY_BANK',
        category30: 'THU_VAN_PHONG_HA_NOI',
        partyName: 'VP Hà Nội',
        reason: 'Thu nội bộ văn phòng Hà Nội',
        paymentMethod: 'cash',
        dataEnv: 'pilot'
      }
    })
  });
  const res = await vouchersMod.onRequestPost({ request: req, env, fetcher });
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  assert.equal(json.ok, true);
  assert.equal(json.voucher.businessCategory, 'OFFICE_INCOME');
  assert.equal(json.voucher.branchCode, 'VPHN');
  assert.equal(json.voucher.officeBranchCode, 'VPHN');
  const savedDoc = store.get(`ops_vouchers_cash/${json.voucherNo}`);
  assert.equal(savedDoc.businessCategory, 'OFFICE_INCOME');
  assert.equal(savedDoc.branchCode, 'VPHN');
}));

// ============================================================================
// TC02: Hạng mục 8 — Form Tạo đề nghị chi (Chi nội bộ default, autocomplete, 0 false amount error, single RPC, E05 banner)
// ============================================================================
test('v6.11.65 W1 [TC02] Item #8: Form defaults to Chi nội bộ, hides Mã đơn until Chi đơn hàng (searchable), reads live amtInp.value (0 false error), single RPC submitDisbursementProposal & E05 banner', withDom(async (win, doc) => {
  const modalMod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  const saveCalls = [];
  const submitCalls = [];
  const proposalsStore = [];

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const actorPL = {
    staffId: 'NV007',
    email: 'agm.timestravel@gmail.com',
    name: 'Phương Linh',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true,
    canCreateDisbursementProposal: true,
    canManagePaymentUnc: true,
    permissions: { col_BY: true, col_BL: true }
  };

  const cleanup = await modalMod.mountOpsDisbursementSection(host, {
    doc,
    actor: actorPL,
    suppliers: [
      { supplierCode: 'KS0001', name: 'Khách sạn mẫu A' },
      { supplierCode: 'DV0002', name: 'Công ty mẫu' }
    ],
    client: {
      listDisbursementProposals: async () => ({
        ok: true,
        proposals: proposalsStore,
        orderOptions: [
          {
            orderCode: 'TIMESBK0127',
            totalReceivable: 10000000,
            customerPaidVnd: 10000000,
            suppliers: [{ supplierCode: 'KS0001', supplierName: 'Khách sạn mẫu A', totalPayableVnd: 8000000, paidBeforeVnd: 0, remainingToPayVnd: 8000000 }]
          }
        ]
      }),
      saveDisbursementProposal: async (p) => { saveCalls.push(p); return { ok: true, proposalNo: 'DNC0099' }; },
      submitDisbursementProposal: async (p) => {
        submitCalls.push(p);
        const created = {
          proposalNo: 'DNC0002',
          dncNo: 'DNC0002',
          status: 'pending_approval',
          kind: p.kind,
          supplierName: p.supplierName,
          amountVnd: p.amountVnd,
          fundAccountGroup: p.fundAccountGroup,
          content: p.content,
          createdByName: 'Phương Linh'
        };
        proposalsStore.push(created);
        return { ok: true, proposalNo: 'DNC0002', dncNo: 'DNC0002', proposal: created };
      }
    }
  });
  await tick();

  // Default kind is Chi nội bộ ('outside_order') and Mã đơn field is NOT shown!
  const kindSel = host.querySelector('[data-dnc-field="kind"]');
  assert.equal(kindSel.value, 'outside_order');
  assert.ok(Array.from(kindSel.options).some((o) => o.value === 'outside_order' && o.textContent.includes('Chi nội bộ')));
  assert.equal(host.querySelector('[data-dnc-order-field-wrap="true"]'), null, 'Mã đơn must be hidden for Chi nội bộ');

  // Switch to Chi đơn hàng -> searchable autocomplete input appears & filters suggestions
  kindSel.value = 'order';
  kindSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick();
  const ordSearch = host.querySelector('[data-dnc-order-search="true"]');
  assert.ok(ordSearch, 'Searchable orderCode input must appear when Chi đơn hàng is selected');
  ordSearch.dispatchEvent(new win.Event('focus', { bubbles: true }));
  ordSearch.value = '0127';
  ordSearch.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.ok(host.querySelector('[data-dnc-order-option="TIMESBK0127"]'), 'Order autocomplete must suggest TIMESBK0127');

  // Switch back to Chi nội bộ -> Mã đơn hidden again; supplier supports autocomplete + free-text
  kindSel.value = 'outside_order';
  kindSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick();
  assert.equal(host.querySelector('[data-dnc-order-field-wrap="true"]'), null);

  const supInp = host.querySelector('[data-dnc-field="supplierName"]');
  supInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
  assert.ok(host.querySelector('[data-dnc-supplier-option="Công ty mẫu"]'), 'Supplier autocomplete must show suggestions');
  // Free-text recipient not in supplier directory
  supInp.value = 'Đơn vị tự do ABC';

  // Simulate paste into amtInp WITHOUT firing 'input' event -> MUST read amtInp.value directly and NOT fail!
  const amtInp = host.querySelector('[data-dnc-field="amount"]');
  amtInp.value = '2,000';
  const contentInp = host.querySelector('[data-dnc-field="content"]');
  contentInp.value = 'Chi phí văn phòng';

  host.querySelector('[data-action="dnc-submit-proposal"]').click();
  await tick(40);

  // STRICT INVARIANTS:
  // 1) NO false amount error
  assert.equal(host.querySelector('[data-dnc-form-error="true"]'), null, 'Must NOT show false amount error after paste');
  // 2) ONLY 1 RPC submitDisbursementProposal (0 redundant saveDisbursementProposal)
  assert.equal(saveCalls.length, 0, 'Submit must NOT call redundant saveDisbursementProposal');
  assert.equal(submitCalls.length, 1, 'Submit must call submitDisbursementProposal exactly once');
  assert.equal(submitCalls[0].amountVnd, 2000);
  assert.equal(submitCalls[0].kind, 'outside_order');
  assert.ok(submitCalls[0].clientRequestId, 'Must include fixed draftClientRequestId');
  // 3) E05 confirmation banner "Đã gửi duyệt DNC0002" & newly created DNC appears in Chờ duyệt
  const okBanner = host.querySelector('[data-dnc-submit-success-banner="true"]');
  assert.ok(okBanner, 'Must render E05 green confirmation banner');
  assert.ok(okBanner.textContent.includes('Đã gửi duyệt DNC0002'));
  assert.ok(host.querySelector('[data-dnc-my-item="DNC0002"]'), 'Newly submitted DNC0002 must appear in Chờ duyệt list');

  cleanup();
}));

// ============================================================================
// TC03: Full Backend + Bell E2E Lifecycle
//   Phương Linh submits DNC -> Founder Bell + stamp -> Founder approves unique PC ->
//   AGM Bell (accountant_payment fix) + stamp -> AGM toggle_pc_unc_sent (tracking-only!) ->
//   Statement reconcile marks Đã chi
// ============================================================================
test('v6.11.65 W1 [TC03] Full E2E Backend + Bell: PL submit DNC -> Founder bell & approve unique PC -> AGM bell (accountant_payment fix) -> toggle_pc_unc_sent tracking-only -> reconcile Paid', async () => {
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const { env, fetcher, store } = createInMemoryFirestoreHarness(buildStandardStaffSeed());
  const plJwt = makeFakeJwt({ uid: 'u-pl', email: 'agm.timestravel@gmail.com', name: 'Phương Linh' });
  const founderJwt = makeFakeJwt({ uid: 'u-fd', email: 'book.timestravel@gmail.com', name: 'Founder' });
  const taxJwt = makeFakeJwt({ uid: 'u-tx', email: 'ketoanthue@timestravel.vn', name: 'KTT' });
  const salesJwt = makeFakeJwt({ uid: 'u-sl', email: 'sales16@timestravel.vn', name: 'Sales' });

  const postVouchers = async (jwt, body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify(body)
    });
    const res = await vouchersMod.onRequestPost({ request: req, env, fetcher });
    return { status: res.status, json: await res.json() };
  };

  const postComments = async (jwt, body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify(body)
    });
    const res = await commentsMod.onRequestPost({ request: req, env, fetcher });
    return { status: res.status, json: await res.json() };
  };

  // Step 1: Phương Linh submits DNC (Chi nội bộ)
  const submitRes = await postVouchers(plJwt, {
    action: 'submit_disbursement_proposal',
    dataEnv: 'pilot',
    clientRequestId: 'req_pl_e2e_001',
    disbursementKind: 'outside_order',
    supplierName: 'Công ty mẫu',
    amountVnd: 2000,
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Chi phí văn phòng'
  });
  assert.equal(submitRes.status, 200, JSON.stringify(submitRes.json));
  assert.equal(submitRes.json.ok, true);
  const dncNo = submitRes.json.proposalNo;
  assert.match(dncNo, /^DNC\d{4,}$/);

  // Idempotent replay with same clientRequestId returns same DNC (0 duplicate)
  const replayRes = await postVouchers(plJwt, {
    action: 'submit_disbursement_proposal',
    dataEnv: 'pilot',
    clientRequestId: 'req_pl_e2e_001',
    disbursementKind: 'outside_order',
    supplierName: 'Công ty mẫu',
    amountVnd: 2000,
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Chi phí văn phòng'
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.json.idempotentReplay, true);
  assert.equal(replayRes.json.proposalNo, dncNo);

  // Verify notif_stamp_pilot was bumped after submit
  const stampAfterSubmit = store.get('ops_system_config/notif_stamp_pilot');
  assert.ok(stampAfterSubmit && Number(stampAfterSubmit.rev) > 0, 'bumpNotifStamp must bump notif_stamp_pilot after submit');

  // Step 2: Founder checks bell -> receives disbursement_proposal_submitted with full payload
  const founderBell = await postComments(founderJwt, { action: 'list_notifications', dataEnv: 'pilot' });
  assert.equal(founderBell.status, 200);
  const subNoti = (founderBell.json.notifications || []).find((n) => n.type === 'disbursement_proposal_submitted' && n.proposalNo === dncNo);
  assert.ok(subNoti, 'Founder bell MUST receive disbursement_proposal_submitted');
  assert.equal(subNoti.proposalId, dncNo);
  assert.equal(subNoti.amountVnd, 2000);
  assert.equal(subNoti.groupLabel, 'Duyệt chi');

  // Step 3: Founder approves DNC -> issues unique PCxxxx
  const approveRes = await postVouchers(founderJwt, {
    action: 'approve_disbursement_proposal',
    dataEnv: 'pilot',
    proposalNo: dncNo,
    clientRequestId: 'req_fd_approve_001'
  });
  assert.equal(approveRes.status, 200, JSON.stringify(approveRes.json));
  assert.equal(approveRes.json.ok, true);
  const pcNo = approveRes.json.voucherNo;
  assert.match(pcNo, /^PC\d{4,}$/);
  assert.equal(approveRes.json.status, 'approved_pending_transfer');
  assert.equal(approveRes.json.paidRecorded, false);

  // Second approval with different clientRequestId MUST be rejected 409 DNC_ALREADY_ISSUED_PC (unique PC!)
  const dupApproveRes = await postVouchers(founderJwt, {
    action: 'approve_disbursement_proposal',
    dataEnv: 'pilot',
    proposalNo: dncNo,
    clientRequestId: 'req_fd_approve_002'
  });
  assert.equal(dupApproveRes.status, 409);
  assert.equal(dupApproveRes.json.error, 'DNC_ALREADY_ISSUED_PC');

  // Step 4: Phương Linh (agm.timestravel@gmail.com, role=accountant_payment) checks bell -> MUST receive PC notification!
  const plBell = await postComments(plJwt, { action: 'list_notifications', dataEnv: 'pilot' });
  assert.equal(plBell.status, 200);
  const approvedNoti = (plBell.json.notifications || []).find((n) => n.type === 'disbursement_proposal_approved' && n.voucherNo === pcNo);
  assert.ok(approvedNoti, 'AGM Phương Linh bell MUST receive disbursement_proposal_approved notification');
  assert.equal(approvedNoti.voucherId, pcNo);
  assert.equal(approvedNoti.proposalId, dncNo);
  assert.equal(approvedNoti.amountVnd, 2000);
  assert.equal(approvedNoti.transferCopyText, pcNo);
  assert.equal(approvedNoti.groupLabel, 'Duyệt chi');

  // Also test role-based matching directly for accountant_payment when targetEmail is empty
  const roleOnlyNotif = {
    dataEnv: 'pilot',
    type: 'disbursement_pc_issued',
    targetRole: 'accountant_payment',
    audience: 'internal'
  };
  assert.equal(
    commentsMod.isNotificationTargetedToActor(roleOnlyNotif, { email: 'agm.timestravel@gmail.com', staffRole: 'accountant_payment', isPaymentAccountant: true }, 'pilot'),
    true,
    'targetRole=accountant_payment must match accountant_payment actor'
  );
  assert.equal(
    commentsMod.isNotificationTargetedToActor(roleOnlyNotif, { email: 'pl@timestravel.vn', staffRole: 'payment_accountant' }, 'pilot'),
    true,
    'targetRole=accountant_payment must also match payment_accountant actor'
  );

  // Step 5: Phương Linh checks "Đã gửi ủy nhiệm chi" via toggle_pc_unc_sent
  const uncOn = await postVouchers(plJwt, {
    action: 'toggle_pc_unc_sent',
    dataEnv: 'pilot',
    voucherNo: pcNo,
    proposalNo: dncNo,
    uncSent: true
  });
  assert.equal(uncOn.status, 200, JSON.stringify(uncOn.json));
  assert.equal(uncOn.json.ok, true);
  assert.equal(uncOn.json.uncSent, true);
  assert.ok(uncOn.json.uncSentAt);
  assert.equal(uncOn.json.uncSentBy, 'agm.timestravel@gmail.com');
  assert.equal(uncOn.json.status, 'approved_pending_transfer', 'toggle_pc_unc_sent MUST NOT change status to paid/confirmed');
  assert.equal(uncOn.json.actualPaidUpdated, false);
  assert.equal(uncOn.json.ledgerWritten, false);

  // Verify persisted voucher & proposal stay in Chờ chuyển with 0 actualPaid and 0 ledger writes
  const storedPc = store.get(`ops_vouchers_cash/${pcNo}`);
  const storedDnc = store.get(`ops_disbursement_proposals/${dncNo}`);
  assert.equal(storedPc.status, 'approved_pending_transfer');
  assert.equal(storedPc.actualPaidVnd, 0);
  assert.equal(storedPc.appliedToOrderCash, false);
  assert.equal(storedPc.uncSent, true);
  assert.equal(storedDnc.status, 'approved_pending_transfer');
  assert.equal(storedDnc.uncSent, true);
  const ledgerKeys = Array.from(store.keys()).filter((k) => k.startsWith('ops_fund_ledgers/'));
  assert.equal(ledgerKeys.length, 0, 'toggle_pc_unc_sent MUST NOT write any fund ledger entry');

  // Verify list_disbursement_proposals still classifies it in approved_pending_transfer (Chờ chuyển)
  const listAfterUnc = await postVouchers(plJwt, { action: 'list_disbursement_proposals', dataEnv: 'pilot', status: 'all' });
  const listedItem = (listAfterUnc.json.proposals || []).find((x) => x.proposalNo === dncNo);
  assert.ok(listedItem);
  assert.equal(listedItem.mainTab, 'approved_pending_transfer');
  assert.equal(listedItem.uncSent, true);

  // RBAC: Tax Accountant & Sales are blocked 403 on toggle_pc_unc_sent
  assert.equal((await postVouchers(taxJwt, { action: 'toggle_pc_unc_sent', dataEnv: 'pilot', voucherNo: pcNo, uncSent: false })).status, 403);
  assert.equal((await postVouchers(salesJwt, { action: 'toggle_pc_unc_sent', dataEnv: 'pilot', voucherNo: pcNo, uncSent: false })).status, 403);

  // Step 6: Only after bank statement reconciliation matches does PC become 'paid' (Đã chi), after which toggle_pc_unc_sent is locked 409
  store.set(`ops_vouchers_cash/${pcNo}`, { ...storedPc, status: 'paid', disbursementStatus: 'matched_paid', actualPaidVnd: 2000, statementDate: '2026-12-31' });
  store.set(`ops_disbursement_proposals/${dncNo}`, { ...storedDnc, status: 'paid', actualPaidVnd: 2000, statementDate: '2026-12-31' });
  const listAfterReconcile = await postVouchers(plJwt, { action: 'list_disbursement_proposals', dataEnv: 'pilot', status: 'all' });
  const paidItem = (listAfterReconcile.json.proposals || []).find((x) => x.proposalNo === dncNo);
  assert.equal(paidItem.mainTab, 'paid');
  assert.equal(paidItem.status, 'paid');
  const toggleAfterPaid = await postVouchers(plJwt, { action: 'toggle_pc_unc_sent', dataEnv: 'pilot', voucherNo: pcNo, uncSent: false });
  assert.equal(toggleAfterPaid.status, 409);
  assert.equal(toggleAfterPaid.json.error, 'PC_ALREADY_PAID');
});

// ============================================================================
// TC04: Hạng mục 11 — Founder Dashboard D03..D06 Direct Approval Modal
// ============================================================================
test('v6.11.65 W1 [TC04] Item #11: Founder Dashboard renders Chờ chị duyệt below 4 shortcuts & before 4 filters, opens D05/D06 modal with 0 navigation, approves & collapses at 0 pending', withDom(async (win, doc) => {
  const dashMod = await importEsm('src', 'views', 'ops', 'OpsRoleDashboardV696View.js');
  assert.equal(typeof dashMod.openDisbursementApprovalModal, 'function', 'OpsRoleDashboardV696View must export openDisbursementApprovalModal');

  let pendingQueue = [
    {
      proposalNo: 'DNC0002',
      status: 'pending_approval',
      disbursementKind: 'outside_order',
      createdByName: 'Phương Linh',
      createdAt: '2026-12-31T09:21:00Z',
      supplierName: 'Công ty mẫu',
      fundAccountGroup: 'COMPANY_BANK',
      dueDate: '2026-12-31',
      content: 'Chi phí văn phòng',
      amountVnd: 2000,
      attachments: [{ fileName: 'hoa-don-vp.pdf' }]
    }
  ];
  const navCalls = [];
  const approveCalls = [];
  let bellRefreshes = 0;

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await dashMod.renderOpsRoleDashboardV696View(host, {
    doc,
    actor: {
      staffId: 'NV001',
      email: 'book.timestravel@gmail.com',
      isSuperAdmin: true,
      isFounder: true,
      canApproveDisbursement: true
    },
    onNavigate: (r, p) => navCalls.push({ r, p }),
    onRefreshNotifications: () => { bellRefreshes += 1; },
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'founder',
        financialSummary: { totalReceivable: 100000000, actualReceived: 20000000, remainingReceivable: 80000000, totalNet: 70000000, actualPaid: 0, remainingPayable: 70000000 },
        profitSummary: { projectedProfit: 30000000, realizedProfit: 0, operatingExpense: 0, realizedProfitAfterOpEx: 0 },
        monthlyTrend: [],
        branchNetProfits: [],
        actionQueue: {},
        serviceCalendar: { ym: '2026-12', days: [] },
        topSales: [],
        topLoyalCustomers: []
      }),
      listDisbursementProposals: async () => ({ ok: true, proposals: pendingQueue }),
      approveDisbursementProposal: async (p) => {
        approveCalls.push(p);
        pendingQueue = pendingQueue.filter((x) => x.proposalNo !== p.proposalNo);
        return { ok: true, proposalNo: p.proposalNo, voucherNo: 'PC0001' };
      }
    }
  });
  await tick(30);

  // Verify DOM order: 4 shortcuts -> Chờ chị duyệt -> 4 filter dropdowns
  const page = host.querySelector('.ops-r696-page');
  const children = Array.from(page.children);
  const idxShortcuts = children.findIndex((c) => c.getAttribute('data-v696-shortcuts') === '4');
  const idxPending = children.findIndex((c) => c.getAttribute('data-founder-pending-disbursements') === 'true');
  const idxFilters = children.findIndex((c) => c.classList.contains('ops-r696-filters'));
  assert.ok(idxShortcuts >= 0 && idxPending > idxShortcuts && idxFilters > idxPending, `Expected shortcuts(${idxShortcuts}) < pending(${idxPending}) < filters(${idxFilters})`);

  const pendingRow = host.querySelector('[data-founder-pending-item="DNC0002"]');
  assert.ok(pendingRow);
  assert.ok(pendingRow.textContent.includes('Phương Linh'));
  assert.ok(pendingRow.textContent.includes('2,000đ'));

  // Click Duyệt › -> opens D05/D06 modal with 0 navigation
  pendingRow.querySelector('[data-action="founder-dash-approve-dnc"]').click();
  await tick();
  assert.equal(navCalls.length, 0, 'Opening approval modal must NOT navigate away from Dashboard');
  const modal = doc.querySelector('[data-disbursement-approval-modal="true"]');
  assert.ok(modal, 'D05/D06 approval modal must open on Dashboard');
  assert.ok(modal.textContent.includes('DNC0002'));
  assert.ok(modal.textContent.includes('Chi nội bộ'));
  assert.ok(modal.textContent.includes('Công ty mẫu'));
  assert.ok(modal.querySelector('[data-approval-field="returnReason"]'));

  // Click Duyệt chi -> approves, closes modal, refreshes bell & collapses row to 0 pending
  modal.querySelector('[data-action="modal-dnc-approve"]').click();
  await tick(40);
  assert.equal(approveCalls.length, 1);
  assert.equal(approveCalls[0].proposalNo, 'DNC0002');
  assert.equal(doc.querySelector('[data-disbursement-approval-modal="true"]'), null, 'Modal must close after approval');
  assert.ok(bellRefreshes >= 1, 'Approval must refresh notification bell');
  assert.ok(host.querySelector('[data-founder-pending-collapsed="true"]'), 'Chờ chị duyệt strip must collapse when 0 proposals remain');

  cleanup();
}));

// ============================================================================
// TC05: Hạng mục 12 — KTTT Payment Hub E01..E03/E05 & Bell E04 Deep-Link
// ============================================================================
test('v6.11.65 W1 [TC05] Item #12: PaymentHub 4 tabs (default Chờ chuyển), Copy PC, Xem phiếu modal + checkbox Đã gửi ủy nhiệm chi (0 Gửi UNC button) & Workspace Bell Duyệt chi 0-nav deep-link', withDom(async (win, doc) => {
  const payMod = await importEsm('src', 'views', 'ops', 'OpsPaymentHubView.js');
  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const uncToggleCalls = [];
  let pcItem = {
    proposalNo: 'DNC0001',
    linkedPcVoucherNo: 'PC0001',
    voucherNo: 'PC0001',
    status: 'approved_pending_transfer',
    mainTab: 'approved_pending_transfer',
    disbursementKind: 'order',
    orderCode: 'TIMESBK0127',
    supplierName: 'Khách sạn mẫu A',
    content: 'Tiền phòng',
    fundAccountGroup: 'COMPANY_BANK',
    dueDate: '2026-12-31',
    amountVnd: 2000,
    transferCopyText: 'PC0001 TIMESBK0127',
    uncSent: false,
    isMine: true
  };

  const payHost = doc.createElement('div');
  doc.body.appendChild(payHost);
  const cleanupPay = await payMod.mountOpsPaymentHubView(payHost, {
    doc,
    actor: {
      staffId: 'NV007',
      email: 'agm.timestravel@gmail.com',
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      isPaymentAccountant: true,
      canCreateDisbursementProposal: true,
      canManagePaymentUnc: true
    },
    client: {
      listDisbursementProposals: async () => ({ ok: true, proposals: [pcItem], myProposals: [pcItem] }),
      listPaymentHub: async () => ({ ok: true, pendingTransfer: [], transferredWaitingStatement: [], reconciledOnStatement: [] }),
      togglePcUncSent: async (p) => {
        uncToggleCalls.push(p);
        pcItem = { ...pcItem, uncSent: Boolean(p.uncSent) };
        return { ok: true, voucherNo: p.voucherNo, uncSent: pcItem.uncSent, status: 'approved_pending_transfer', actualPaidUpdated: false };
      }
    }
  });
  await tick(30);

  // 4 tabs rendered & Chờ chuyển active by default
  const tabBtns = Array.from(payHost.querySelectorAll('[data-workflow-tab]'));
  assert.deepEqual(tabBtns.map((b) => b.getAttribute('data-workflow-tab')), ['pending_transfer', 'waiting_reconcile', 'paid', 'my_proposals']);
  assert.equal(tabBtns[0].getAttribute('aria-selected'), 'true');
  assert.ok(payHost.querySelector('[data-action="open-create-disbursement-modal"]'), '+ Đề nghị chi button must exist');

  // NO "Gửi UNC" or "Đánh dấu đã chuyển" buttons
  const allButtonsText = Array.from(payHost.querySelectorAll('button')).map((b) => b.textContent.trim()).join(' | ');
  assert.equal(/Gửi UNC|Đánh dấu đã chuyển/i.test(allButtonsText), false, 'Must NOT render legacy Gửi UNC / Đánh dấu đã chuyển buttons');

  // Row has inline copy PC button & Xem phiếu button
  const row = payHost.querySelector('[data-payment-voucher-row="PC0001"]');
  assert.ok(row);
  assert.ok(row.querySelector('[data-action="copy-pc-code"]'));
  row.querySelector('[data-action="view-pc-detail"]').click();
  await tick();

  // E02/E03 PC modal opens with tracking-only checkbox "Đã gửi ủy nhiệm chi"
  const pcModal = doc.querySelector('[data-pc-detail-modal="true"]');
  assert.ok(pcModal, 'E02/E03 PC detail modal must open');
  assert.ok(pcModal.textContent.includes('Phiếu chi PC0001'));
  assert.ok(pcModal.textContent.includes('PC0001 TIMESBK0127'));
  assert.ok(pcModal.querySelector('[data-action="modal-pc-copy-code"]'));
  assert.ok(pcModal.querySelector('[data-action="modal-pc-copy-transfer"]'));
  assert.ok(pcModal.querySelector('[data-action="modal-pc-view-order"]'));
  assert.ok(pcModal.textContent.includes('Chỉ dùng để theo dõi'));

  const uncChk = pcModal.querySelector('[data-action="modal-pc-toggle-unc"]');
  assert.ok(uncChk);
  assert.equal(uncChk.checked, false);
  uncChk.checked = true;
  uncChk.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(40);

  assert.equal(uncToggleCalls.length, 1);
  assert.equal(uncToggleCalls[0].voucherNo, 'PC0001');
  assert.equal(uncToggleCalls[0].uncSent, true);
  // Status stays Chờ chuyển (NOT Đã chi!)
  assert.equal(pcModal.querySelector('[data-pc-modal-status]').getAttribute('data-pc-modal-status'), 'approved_pending_transfer');
  assert.ok(payHost.querySelector('[data-payment-voucher-row="PC0001"]'), 'PC0001 must remain in Chờ chuyển table after toggling UNC checkbox');

  // Verify OpsWorkspaceApp.js Bell tag + 0-nav deep-link source invariants
  const wsSrc = readRepo('src/views/ops/OpsWorkspaceApp.js');
  assert.ok(wsSrc.includes("k === 'disbursement_proposal_submitted'"));
  assert.ok(wsSrc.includes("k === 'disbursement_pc_issued'"));
  assert.ok(wsSrc.includes("label: 'Duyệt chi'"));
  assert.ok(wsSrc.includes('openDisbursementApprovalModal'));
  assert.ok(wsSrc.includes('openPaymentVoucherDetailModal'));
  // Ensure disbursement_* routing appears BEFORE `if (orderCode)` in routeNotificationDeepLink
  const fnIdx = wsSrc.indexOf('function routeNotificationDeepLink');
  const disbIdx = wsSrc.indexOf("kindLower === 'disbursement_proposal_submitted'", fnIdx);
  const ordIdx = wsSrc.indexOf("navigate('order-detail'", fnIdx);
  assert.ok(fnIdx > 0 && disbIdx > fnIdx && ordIdx > disbIdx, 'disbursement_* deep-link MUST intercept BEFORE orderCode navigation');

  // Close modal & cleanup
  if (pcModal.parentNode) pcModal.parentNode.removeChild(pcModal);
  cleanupPay();
  assert.ok(wsMod.OPS_UI_CONTRACT_VER);
}));

// ============================================================================
// TC06: Hygiene Gate — 0 Unicode Emoji & 0 External CDN
// ============================================================================
test('v6.11.65 W1 [TC06] Hygiene: ZERO Unicode Emoji & ZERO External CDN across all 6+1 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
