'use strict';

/**
 * Times Travel CTV v6.11.70 — Worker 3 (w1-v70-orders-crm-ados)
 * Verification suite for:
 *   - TC01: Order List -> Supplier Reply & Customer CODE Modal Full Hydration (TIMESBK5126 / CODE 669766)
 *           with ALL code fields (supplierCodeRef, primarySupplierCodeRef, supplierCodes) + getOrderDetail items
 *   - TC02: Mobile (390x844) Order List — h1.tt-ol-title hidden, outside quickSourceSel hidden,
 *           2-col balanced Filter Sheet floating above sticky summary bar (z-index: 99950) with
 *           Xóa lọc / Hủy / Áp dụng fitting 390px, and last-row '...' menu flipping UPWARD unobstructed
 *   - TC03: ADOS Real Actor (NV007, ados@timestravel.vn, staffRole='sales', accountingSubrole='', dataScope='own'):
 *           sees own orders, Nguồn khách filter & card badge, Yêu cầu xuất VAT opens OpsInvoiceView standalone
 *           on exact order (NEVER redirects to Reconcile!)
 *   - TC04: Sales & ADOS '+ Tạo khách mới' Modal (inside #tt-ops-root, z-index >= 99960), auto-select customer,
 *           auto-sync Nguồn khách, duplicate phone (409) reuse without losing form data, AND inline quick-create
 *           search hint ("Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!") intact in BOTH Quick & Detailed Order views
 *   - TC05: Backend functions/api/ops-customers.js RBAC for Sales & ADOS across Live (crmEnabledLive=false & true)
 *           and Pilot, plus 409 duplicate phone returning sanitized existingCustomer
 *   - TC06: Strict Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN across all 6 owned files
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
const readRepo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsQuickOrderView.js',
  'src/views/ops/OpsDetailedOrderView.js',
  'functions/api/ops-customers.js',
  'assets/ops-list-suppliers.css',
  'tests/v61170_orders_mobile_ados_crm_create.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

const SUP_SHILLA = {
  supplierId: 'sup_shilla_70',
  supplierCode: 'SHILLA_DN',
  name: 'Shilla Monogram Đà Nẵng',
  supplierName: 'Shilla Monogram Đà Nẵng',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'rsvn@shillamonogram.vn',
  bookingCcEmails: [],
  emailVerified: true,
  roomTypes: ['Superior Garden View', 'Deluxe Ocean View'],
  catalogProducts: []
};

const ADOS_REAL_ACTOR = Object.freeze({
  uid: 'uid_ados_nv007',
  email: 'ados@timestravel.vn',
  name: 'Nguyễn Thị Phương Linh',
  staffId: 'NV007',
  role: 'sales',
  staffRole: 'sales',
  accountingSubrole: '',
  dataScope: 'own',
  isSales: true,
  isPaymentAccountant: false,
  canCreateEditOrder: true,
  canRequestVat: true,
  canIssueVat: false,
  canManagePaymentUnc: false,
  permissions: {
    ops_orders: true,
    canCreateEditOrder: true,
    canRequestVat: true
  }
});

const SALES_ACTOR = Object.freeze({
  uid: 'uid_sales_nv011',
  email: 'salesa@timestravel.vn',
  name: 'Sales mẫu A',
  staffId: 'NV011',
  role: 'sales',
  staffRole: 'sales',
  accountingSubrole: '',
  dataScope: 'own',
  isSales: true,
  canCreateEditOrder: true,
  canRequestVat: true,
  permissions: {
    ops_orders: true,
    canCreateEditOrder: true
  }
});

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const main = doc.createElement('main');
  main.className = 'ops-main';
  const host = doc.createElement('div');
  host.className = 'ops-view-host';
  main.appendChild(host);
  root.appendChild(main);
  doc.body.appendChild(root);
  return { win, doc, root, main, host };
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
// Mock Firestore & JWT helpers for ops-customers.js backend RBAC tests
// ============================================================================
const SHARED_RSA = (() => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privKey: pair.privateKey,
    pubJwk: { ...pair.publicKey.export({ format: 'jwk' }), kid: 'kid_v61170_w3', alg: 'RS256', use: 'sig' }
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
      return new Response(JSON.stringify({ access_token: 'mock_sa_tok_70', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_w3_70' }), { status: 200 });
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
            if (rel.startsWith(`${col}/`)) documents.push(toFsDoc(`${prefix}${rel}`, data));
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

  return { setDoc, fetcher };
}

// ============================================================================
// TC01: Order List -> Supplier Reply & Customer CODE Modal Full Hydration (TIMESBK5126 / 669766)
// ============================================================================

test('v6.11.70 [TC01] Order List ... menu hydrates full order + items & ALL code fields (TIMESBK5126 / 669766) into real Supplier Reply & Customer CODE modals', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const emailModReal = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  resetOpsOrderListState();

  const detailCalls = [];
  const replySpyCalls = [];
  const customerSpyCalls = [];

  const listOrder5126 = {
    orderCode: 'TIMESBK5126',
    orderName: 'InterContinental Danang Sun Peninsula Resort',
    primaryServiceName: 'InterContinental Danang Sun Peninsula Resort',
    orderType: 'BOOKING',
    status: 'confirmed',
    bookedDate: '2026-12-27',
    checkIn: '2027-01-15',
    checkOut: '2027-01-17',
    guestRepName: 'Nguyễn Minh Quân',
    customerSource: 'company',
    salesStaffId: 'NV007',
    salesEmail: 'ados@timestravel.vn',
    salesName: 'Nguyễn Thị Phương Linh',
    // List summary only carries supplierCodes array (no items yet)
    supplierCodes: ['669766'],
    totalReceivable: 18500000,
    actualReceived: 5000000,
    remainingReceivable: 13500000,
    totalPayable: 16800000,
    orderProfit: 1700000,
    updatedAtEpoch: 1735600500000
  };

  const fullDetail5126 = {
    ok: true,
    order: {
      ...listOrder5126,
      primarySupplierCodeRef: '669766',
      supplierCodeRef: '669766',
      supplierCodes: ['669766'],
      customerEmail: 'quan.nguyen@example.com'
    },
    items: [
      {
        itemId: 'item_5126_1',
        supplierCode: 'IC_DN',
        supplierName: 'InterContinental Danang Sun Peninsula Resort',
        serviceType: 'hotel',
        checkIn: '2027-01-15',
        checkOut: '2027-01-17',
        nights: 2,
        roomsCount: 1,
        adults: 2,
        children: 0,
        supplierCodeRef: '669766',
        supplierCodes: ['669766'],
        supplierCodeSource: 'manual_confirmed',
        verifiedSupplierEmail: 'rsvn@icdanang.com',
        roomLines: [
          { roomName: 'Resort Classic Ocean View', qty: 1, nights: 2, bedType: 'Double', unitSell: 9250000, unitNet: 8400000 }
        ]
      }
    ]
  };

  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: ADOS_REAL_ACTOR,
    loadEmailPreviewModule: async () => ({
      openSupplierReplyModal: (ctxArg, opts) => {
        replySpyCalls.push(opts);
        return emailModReal.openSupplierReplyModal(ctxArg, opts);
      },
      openCustomerEmailModal: (ctxArg, opts) => {
        customerSpyCalls.push(opts);
        return emailModReal.openCustomerEmailModal(ctxArg, opts);
      }
    }),
    client: {
      listOrders: async () => ({ ok: true, orders: [listOrder5126] }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      getOrderDetail: async (code) => {
        detailCalls.push(code);
        return fullDetail5126;
      },
      getEmailThread: async () => ({
        ok: true,
        subject: 'Re: InterContinental Danang | TIMESBK5126',
        messages: [{
          direction: 'inbound',
          from: 'rsvn@icdanang.com',
          subject: 'Re: InterContinental Danang | TIMESBK5126',
          bodyText: 'Xác nhận đặt phòng, CODE: 669766.'
        }]
      })
    },
    onToast: () => {}
  });
  await tick(60);

  // 1) Open '...' -> 'Xem mail / Phản hồi NCC'
  const moreBtn = env.host.querySelector('table tbody tr[data-order-code="TIMESBK5126"] .tt-ol-more-btn');
  assert.ok(moreBtn, 'More button rendered for TIMESBK5126');
  moreBtn.click();
  await tick(20);
  env.doc.querySelector('.tt-ol-action-menu-portal [data-menu-action="open-supplier-reply-modal"]').click();
  await tick(60);

  assert.equal(detailCalls[0], 'TIMESBK5126', 'getOrderDetail called for TIMESBK5126');
  assert.equal(replySpyCalls.length, 1);
  assert.equal(replySpyCalls[0].supplierCodeRef, '669766');
  assert.equal(replySpyCalls[0].primarySupplierCodeRef, '669766');
  assert.deepEqual(replySpyCalls[0].supplierCodes, ['669766']);
  assert.equal(replySpyCalls[0].items.length, 1);
  assert.equal(replySpyCalls[0].itemId, 'item_5126_1');

  // Verify real Supplier Reply modal displays confirmed CODE 669766 immediately
  const replyModal = env.doc.querySelector('[data-ops-modal="supplier-reply"]');
  assert.ok(replyModal, 'Real Supplier Reply modal mounted inside #tt-ops-root');
  assert.equal(replyModal.querySelector('[data-reply-code-value="true"]').textContent.trim(), '669766');
  assert.ok(replyModal.querySelector('[data-reply-code-status-label="true"]').textContent.includes('ĐÃ XÁC NHẬN'));
  replyModal.querySelector('[data-action="close-supplier-reply-modal"]').click();
  await tick(20);

  // 2) Open '...' -> 'Gửi CODE cho khách'
  env.host.querySelector('table tbody tr[data-order-code="TIMESBK5126"] .tt-ol-more-btn').click();
  await tick(20);
  env.doc.querySelector('.tt-ol-action-menu-portal [data-menu-action="open-customer-email-modal"]').click();
  await tick(60);

  assert.equal(customerSpyCalls.length, 1);
  assert.equal(customerSpyCalls[0].supplierCodeRef, '669766');
  assert.equal(customerSpyCalls[0].primarySupplierCodeRef, '669766');
  assert.deepEqual(customerSpyCalls[0].supplierCodes, ['669766']);
  assert.equal(customerSpyCalls[0].defaultMode, 'confirm');
  assert.equal(customerSpyCalls[0].items.length, 1);
  assert.equal(customerSpyCalls[0].order.customerEmail, 'quan.nguyen@example.com');

  // Verify real Customer Email modal displays CODE 669766 & room item in HTML preview
  const custModal = env.doc.querySelector('[data-ops-modal="customer-email"]');
  assert.ok(custModal, 'Real Customer Email modal mounted inside #tt-ops-root');
  assert.equal(custModal.querySelector('[data-customer-modal-code-pill="true"]').textContent.trim(), '669766');
  const previewText = custModal.querySelector('[data-cust-html-preview="true"]').textContent || '';
  assert.ok(previewText.includes('669766'), 'Customer email preview displays exact CODE 669766');
  assert.ok(previewText.includes('Resort Classic Ocean View'), 'Customer email preview displays exact service room item');
  custModal.querySelector('[data-action="close-customer-email-modal"]').click();

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC02: Mobile (390x844) Order List — Hidden Title/Source, Floating Filter Sheet (z-index 99950) & Upward '...' Popover
// ============================================================================

test('v6.11.70 [TC02] Mobile (390x844) hides h1 title & outside quickSourceSel, floats filter sheet at z-index 99950 above summary bar, and flips last-row ... menu upward', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const orders = [
    {
      orderCode: 'TIMESBK7001',
      orderName: 'Shilla Monogram Đà Nẵng',
      primaryServiceName: 'Shilla Monogram Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-27',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      guestRepName: 'Khách A',
      customerSource: 'company',
      salesStaffId: 'NV007',
      salesEmail: 'ados@timestravel.vn',
      totalReceivable: 10000000,
      actualReceived: 5000000,
      remainingReceivable: 5000000,
      totalPayable: 9000000,
      orderProfit: 1000000,
      updatedAtEpoch: 1735600500000
    },
    {
      orderCode: 'TIMESBK7002',
      orderName: 'Furama Resort Đà Nẵng',
      primaryServiceName: 'Furama Resort Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-26',
      checkIn: '2027-01-18',
      checkOut: '2027-01-20',
      guestRepName: 'Khách B',
      customerSource: 'zalo_oa',
      salesStaffId: 'NV007',
      salesEmail: 'ados@timestravel.vn',
      totalReceivable: 12000000,
      actualReceived: 0,
      remainingReceivable: 12000000,
      totalPayable: 10800000,
      orderProfit: 1200000,
      updatedAtEpoch: 1735600400000
    }
  ];

  const env = makeDomEnv(390, 844);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: ADOS_REAL_ACTOR,
    client: {
      listOrders: async () => ({ ok: true, orders }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // 1) Verify Mobile CSS rules in both injected <style> and external assets/ops-list-suppliers.css
  const headerCss = env.doc.getElementById('tt-ol-v6104-header-style')?.textContent || '';
  const compactCss = env.doc.getElementById('tt-ol-v695-compact-style')?.textContent || '';
  const extCss = readRepo('assets/ops-list-suppliers.css');

  assert.ok(headerCss.includes('.tt-ops-ls-wrap .tt-ol-title,.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{display:none !important;}'));
  assert.ok(headerCss.includes('.tt-ops-ls-wrap .tt-ol-source-quick-select{display:none !important;}'));
  assert.ok(compactCss.includes('z-index:99950'), 'Inline compact CSS floats mobile filter sheet at z-index: 99950 above sticky summary bar (9995)');
  assert.match(extCss, /@media \(max-width:\s*1023\.98px\)[\s\S]*?\.tt-ops-ls-wrap\.tt-ol-root \.tt-ol-filter-panel\.is-v2:not\(\[hidden\]\)\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?z-index:\s*99950;/);

  // 2) Open Mobile Filter Sheet -> verify 2-col balanced grid + inside Nguồn khách + Xóa lọc / Hủy / Áp dụng
  env.host.querySelector('[data-action="toggle-order-filter"]').click();
  await tick(25);
  const panel = env.host.querySelector('.tt-ol-filter-panel[data-filter-viewport="mobile"]');
  assert.ok(panel, 'Mobile filter sheet rendered');
  const grid = panel.querySelector('.tt-ol-filter-grid-v2');
  assert.ok(grid.querySelector('[data-filter-row="1"]'), '2-col row 1 present');
  assert.ok(grid.querySelector('[data-filter-row="2"] select[data-mobile-customer-source-select="1"]'), 'Inside green Nguồn khách present');
  const actions = grid.querySelector(':scope > .tt-ol-filter-actions');
  assert.ok(actions, 'Footer actions sits directly inside grid');
  assert.equal(actions.querySelector('[data-action="clear-filter-panel"]').textContent.trim(), 'Xóa lọc');
  assert.equal(actions.querySelector('[data-action="cancel-order-filter"]').textContent.trim(), 'Hủy');
  assert.equal(actions.querySelector('[data-action="apply-order-filter"]').textContent.trim(), 'Áp dụng');
  actions.querySelector('[data-action="cancel-order-filter"]').click();
  await tick(20);

  // 3) Last mobile card '...' button near sticky summary bar flips UPWARD unobstructed
  const summarySlot = env.host.querySelector('.tt-ol-summary-bar-slot');
  assert.ok(summarySlot);
  summarySlot.getBoundingClientRect = () => ({ top: 760, bottom: 840, left: 0, right: 390, width: 390, height: 80 });

  const lastCardMoreBtn = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK7002"] .tt-ol-more-btn');
  assert.ok(lastCardMoreBtn, 'Last mobile card more button present');
  lastCardMoreBtn.getBoundingClientRect = () => ({ top: 706, bottom: 738, left: 342, right: 374, width: 32, height: 32 });
  lastCardMoreBtn.click();
  await tick(25);

  const menu = env.root.querySelector(':scope > .tt-ol-action-menu.tt-ol-action-menu-portal[data-menu-order="TIMESBK7002"]');
  assert.ok(menu, 'Last-row menu portaled into #tt-ops-root');
  assert.equal(menu.getAttribute('data-popover-placement'), 'up', 'Last-row menu MUST flip upward');
  assert.ok(menu.classList.contains('is-flipped-up'), 'Flipped-up class set');
  assert.equal(menu.style.zIndex, '99940');
  const topPx = Number.parseInt(menu.style.top, 10);
  assert.ok(Number.isFinite(topPx) && topPx < 706, `Menu top (${topPx}px) sits cleanly above anchor (706px) and summary bar (760px)`);
  const leftPx = Number.parseInt(menu.style.left, 10);
  assert.ok(Number.isFinite(leftPx) && leftPx >= 8 && leftPx + 186 <= 390, `Menu left (${leftPx}px) stays within 390px mobile viewport`);

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: ADOS Real Scope (NV007, ados@timestravel.vn) — Own Orders, Nguồn khách & VAT -> OpsInvoiceView (NEVER Reconcile!)
// ============================================================================

test('v6.11.70 [TC03] ADOS real actor (NV007, ados@timestravel.vn) sees own orders, Nguồn khách badge/filter, and Yêu cầu VAT opens OpsInvoiceView standalone (NEVER Reconcile)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState, resolveOrderListDesktopPreset } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const { resolveFinanceDeepLink, canAccessOpsRoute } = await loadEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  resetOpsOrderListState();

  // Even if stale payment-only perms lingered on ADOS actor, OrderList MUST classify ADOS as sales!
  const pollutedAdos = {
    ...ADOS_REAL_ACTOR,
    permissions: { ...ADOS_REAL_ACTOR.permissions, col_BL: true, ops_payment_only: true }
  };
  assert.equal(resolveOrderListDesktopPreset(pollutedAdos), 'sales', 'ADOS (NV007) MUST resolve to sales preset even if stale payment flags appear');

  const navCalls = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: pollutedAdos,
    navigate: (route, params) => navCalls.push({ route, params }),
    client: {
      listOrders: async () => ({
        ok: true,
        orders: [{
          orderCode: 'TIMESBK5126',
          orderName: 'Shilla Monogram Đà Nẵng',
          primaryServiceName: 'Shilla Monogram Đà Nẵng',
          orderType: 'BOOKING',
          status: 'confirmed',
          bookedDate: '2026-12-27',
          checkIn: '2027-01-15',
          checkOut: '2027-01-17',
          guestRepName: 'Khách ADOS',
          customerSource: 'tiktok',
          salesStaffId: 'NV007',
          salesEmail: 'ados@timestravel.vn',
          salesName: 'Nguyễn Thị Phương Linh',
          totalReceivable: 15000000,
          actualReceived: 3000000,
          remainingReceivable: 12000000,
          totalPayable: 13500000,
          orderProfit: 1500000,
          updatedAtEpoch: 1735600500000
        }]
      }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Sees own order, Nguồn khách dropdown & card source badge
  assert.ok(env.host.querySelector('table tbody tr[data-order-code="TIMESBK5126"]'), 'ADOS sees own order in desktop table');
  assert.ok(env.host.querySelector('select[data-action="quick-customer-source-filter"]'), 'ADOS sees Nguồn khách filter');
  const cardBadge = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK5126"] .tt-ol-src-pill');
  assert.ok(cardBadge && cardBadge.textContent.trim() === 'Nguồn TikTok', 'ADOS sees Nguồn khách badge on card');

  // Click '...' -> 'Yêu cầu xuất VAT'
  env.host.querySelector('table tbody tr[data-order-code="TIMESBK5126"] .tt-ol-more-btn').click();
  await tick(20);
  const menu = env.doc.querySelector('.tt-ol-action-menu-portal[data-menu-order="TIMESBK5126"]');
  assert.ok(menu);
  assert.equal(menu.getAttribute('data-kttt-menu'), null, 'ADOS MUST NOT get KTTT 3-item payment-only menu');
  const vatBtn = menu.querySelector('[data-menu-action="request-vat"]');
  assert.ok(vatBtn, 'ADOS sees Yêu cầu xuất VAT action');
  vatBtn.click();
  await tick(20);

  assert.equal(navCalls.length, 1);
  assert.equal(navCalls[0].route, 'invoices');
  assert.deepEqual(navCalls[0].params, {
    orderCode: 'TIMESBK5126',
    mode: 'sales_form',
    forceSalesForm: true,
    standalone: true
  });

  // Verify OpsWorkspaceApp routes ADOS to standalone OpsInvoiceView (NEVER redirects to reconcile!)
  assert.equal(canAccessOpsRoute('invoices', ADOS_REAL_ACTOR), true, 'ADOS has access to invoices route');
  const routeTarget = resolveFinanceDeepLink(navCalls[0].route, navCalls[0].params);
  assert.equal(routeTarget.kind, 'standalone_subview', 'Opens standalone OpsInvoiceView, NOT reconcile hub');
  assert.equal(routeTarget.subTab, 'invoices');
  assert.equal(routeTarget.params.orderCode, 'TIMESBK5126');
  assert.notEqual(routeTarget.section, 'reconcile');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: Sales & ADOS '+ Tạo khách mới' Modal, 409 Duplicate Reuse & Inline Quick-Create (Quick + Detailed)
// ============================================================================

test('v6.11.70 [TC04] Sales & ADOS open + save + Tạo khách mới, reuse 409 duplicate without losing form data, and keep inline quick-create hint in BOTH Quick & Detailed', withDom(1366, 768, async (win, doc) => {
  const { renderOpsQuickOrderView } = await loadEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await loadEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  for (const actor of [SALES_ACTOR, ADOS_REAL_ACTOR]) {
    for (const mode of ['quick', 'detailed']) {
      const root = doc.createElement('div');
      root.id = 'tt-ops-root';
      const host = doc.createElement('div');
      root.appendChild(host);
      doc.body.appendChild(root);

      const createCalls = [];
      const mockClient = {
        listSuppliers: async () => ({ suppliers: [SUP_SHILLA] }),
        listSupplierVouchers: async () => ({ vouchers: [] }),
        listSupplierProducts: async () => ({ products: [] }),
        searchCustomers: async () => ({ customers: [] }),
        createCustomer: async (payload) => {
          createCalls.push(payload);
          if (payload.phone === '0905409409') {
            const existingCustomer = {
              customerId: 'CUS_EXIST_409',
              profileCode: 'C4090',
              customerType: 'CTV',
              aliasName: 'Đại lý Trùng 409',
              ctvName: 'Đại lý Trùng 409',
              phone: '0905409409',
              customerSource: 'fanpage'
            };
            throw Object.assign(new Error('Khách hàng đã có trong danh sách'), {
              status: 409,
              code: 'CUSTOMER_ALREADY_IN_YOUR_LIST',
              payload: {
                ok: false,
                error: 'CUSTOMER_ALREADY_IN_YOUR_LIST',
                existingCustomerId: existingCustomer.customerId,
                existingProfileCode: existingCustomer.profileCode,
                existingCustomer,
                existingCustomers: [existingCustomer]
              }
            });
          }
          return {
            ok: true,
            customer: {
              customerId: `CUS_NEW_${mode}_${actor.staffId}`,
              profileCode: payload.customerType === 'RETAIL' ? 'K7001' : 'C7001',
              customerType: payload.customerType,
              aliasName: payload.name,
              defaultGuestRepName: payload.name,
              ctvName: payload.customerType === 'RETAIL' ? '' : payload.name,
              phone: payload.phone,
              customerSource: payload.customerSource
            }
          };
        }
      };

      const dispose = mode === 'quick'
        ? renderOpsQuickOrderView(host, {
          doc,
          actor,
          state: { suppliersCache: [SUP_SHILLA], catalogHotels: [] },
          client: mockClient,
          onToast: () => {}
        }, {
          supplier: SUP_SHILLA,
          supplierCode: SUP_SHILLA.supplierCode,
          supplierName: SUP_SHILLA.name,
          supplierNote: 'Giữ nguyên ghi chú Quick'
        })
        : (() => {
          const h = renderOpsDetailedOrderView(host, {
            doc,
            actor,
            state: { suppliersCache: [SUP_SHILLA] },
            client: mockClient,
            onToast: () => {}
          }, {
            internalNote: 'Giữ nguyên ghi chú Detailed',
            guestRepName: 'Khách Lưu Trú Giữ Nguyên',
            items: [{
              serviceType: 'hotel',
              selectedSupplier: SUP_SHILLA,
              supplierCode: SUP_SHILLA.supplierCode,
              supplierName: SUP_SHILLA.name,
              checkIn: '2027-01-10',
              checkOut: '2027-01-12',
              roomLines: [{ roomName: 'Superior Garden View', qty: 1, nights: 2, bedType: 'Double', unitSell: 3500000, unitNet: 3000000 }],
              expanded: true
            }]
          });
          return () => h.destroy();
        })();

      try {
        await tick(25);
        const openBtn = host.querySelector('[data-action="open-create-customer"], [data-action="quick-create-customer"]');
        assert.ok(openBtn, `${actor.staffId}/${mode}: + Tạo khách mới button exists`);
        assert.equal(openBtn.disabled, false, `${actor.staffId}/${mode}: + Tạo khách mới enabled`);

        // 1) Create brand-new RETAIL customer -> mounts inside #tt-ops-root (z-index >= 99960), auto-selects & syncs Nguồn khách
        openBtn.click();
        await tick(20);
        const modal1 = doc.querySelector('[data-create-customer-modal="true"]');
        assert.ok(modal1, `${actor.staffId}/${mode}: modal opened`);
        assert.equal(modal1.parentNode, root, `${actor.staffId}/${mode}: mounted inside #tt-ops-root`);
        assert.ok(Number(modal1.style.zIndex) >= 99960, `${actor.staffId}/${mode}: z-index >= 99960`);

        modal1.querySelector('[data-modal-field="customerType"]').value = 'RETAIL';
        modal1.querySelector('[data-modal-field="customerSource"]').value = 'zalo_oa';
        modal1.querySelector('[data-modal-field="name"]').value = 'Nguyễn Văn Mới';
        modal1.querySelector('[data-modal-field="phone"]').value = '0905707070';
        modal1.querySelector('[data-action="submit-create-customer-modal"]').click();
        await tick(35);

        assert.equal(doc.querySelector('[data-create-customer-modal="true"]'), null, `${actor.staffId}/${mode}: modal closed after save`);
        assert.equal(host.querySelector('input[data-field="retailCustomerName"]').value, 'Nguyễn Văn Mới (K7001)');
        assert.equal(host.querySelector('select[data-field="customerSource"]').value, 'zalo_oa');

        // 2) Duplicate phone (409) -> offers 'Dùng hồ sơ này', reuses existing CTV, syncs Nguồn khách, preserves form note!
        openBtn.click();
        await tick(20);
        const modal2 = doc.querySelector('[data-create-customer-modal="true"]');
        assert.ok(modal2);
        modal2.querySelector('[data-modal-field="customerType"]').value = 'CTV';
        modal2.querySelector('[data-modal-field="customerSource"]').value = 'personal';
        modal2.querySelector('[data-modal-field="name"]').value = 'Đại lý Trùng 409';
        modal2.querySelector('[data-modal-field="phone"]').value = '0905409409';
        modal2.querySelector('[data-action="submit-create-customer-modal"]').click();
        await tick(35);

        const dupReview = modal2.querySelector('[data-modal-duplicate-review="true"]');
        assert.equal(dupReview.hidden, false, `${actor.staffId}/${mode}: 409 duplicate panel shown`);
        const reuseBtn = dupReview.querySelector('[data-action="use-existing-modal-customer"]');
        assert.ok(reuseBtn, `${actor.staffId}/${mode}: Dùng hồ sơ này button rendered`);
        reuseBtn.click();
        await tick(25);

        assert.equal(doc.querySelector('[data-create-customer-modal="true"]'), null, `${actor.staffId}/${mode}: modal closed after reusing 409 profile`);
        assert.equal(host.querySelector('input[data-field="ctvName"]').value, 'Đại lý Trùng 409 (C4090)');
        assert.equal(host.querySelector('select[data-field="customerSource"]').value, 'fanpage');
        if (mode === 'quick') {
          assert.equal(host.querySelector('textarea[data-field="supplierNote"]').value, 'Giữ nguyên ghi chú Quick');
        } else {
          assert.equal(host.querySelector('textarea[data-field="internalNote"]').value, 'Giữ nguyên ghi chú Detailed');
        }

        // 3) Inline quick-create at the search input still works & displays exact 2-line hint!
        const ctvInp = host.querySelector('input[data-field="ctvName"]');
        ctvInp.value = 'Đối tác nhập nhanh tại chỗ';
        ctvInp.dispatchEvent(new win.Event('input', { bubbles: true }));
        ctvInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
        await tick(220);
        const partnerDd = host.querySelector('[data-customer-picker="partner"] .ops-combo-dropdown');
        assert.equal(partnerDd.hidden, false, `${actor.staffId}/${mode}: inline search dropdown opens`);
        assert.equal(partnerDd.textContent, 'Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!');
        assert.equal(ctvInp.value, 'Đối tác nhập nhanh tại chỗ', `${actor.staffId}/${mode}: typed inline name preserved`);
      } finally {
        dispose();
        root.remove();
      }
    }
  }
}));

// ============================================================================
// TC05: Backend functions/api/ops-customers.js — Sales & ADOS Create/Search across Live (crmEnabledLive false/true) & Pilot + 409 Duplicate
// ============================================================================

test('v6.11.70 [TC05] ops-customers.js allows Sales & ADOS create/search cleanly when crmEnabledLive=false, crmEnabledLive=true, and pilot, and returns 409 existingCustomer on duplicate', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await loadEsm('functions', '_lib', 'opsFirestore.js');
  const custMod = await loadEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();

  // Sales with stale canCreateEditOrder: false in portal_admins while col_G: true in 75-col permissions
  plat.setDoc('portal_admins/sales70@timestravel.vn', {
    email: 'sales70@timestravel.vn',
    name: 'Sales V70',
    staffId: 'NV042',
    staffRole: 'sales',
    rbacSource: 'phan_quyen_75col_a_bw',
    active: true,
    canCreateEditOrder: false,
    permissions: { canLoginKlv: true, col_G: true, ops_orders: true }
  });

  // ADOS (NV007) with NO col_BO and polluted payment-only flags
  plat.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'Nguyễn Thị Phương Linh',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    rbacSource: 'phan_quyen_75col_a_bw',
    active: true,
    canCreateEditOrder: false,
    canUsePersonalCrm: false,
    permissions: { canLoginKlv: true, col_BL: true, ops_payment_only: true, payment_only: true, canManagePaymentUnc: true }
  });

  const salesJwt = await mintJwt({ uid: 'u_s70', email: 'sales70@timestravel.vn', role: 'sales' });
  const adosJwt = await mintJwt({ uid: 'u_ados70', email: 'ados@timestravel.vn', role: 'sales' });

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

  // Phase A: Live with crmEnabledLive === false
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', crmEnabledLive: false });

  const salesLiveCreate = await callCust(salesJwt, {
    action: 'create',
    customer: { customerType: 'CTV', name: 'CTV Sales Live', phone: '0908700001', customerSource: 'company' }
  });
  assert.equal(salesLiveCreate.status, 200, 'Sales with col_G must create customer on Live even when crmEnabledLive=false');
  assert.equal(salesLiveCreate.body.ok, true);

  const adosLiveCreate = await callCust(adosJwt, {
    action: 'create',
    customer: { customerType: 'RETAIL', name: 'Khách ADOS Live 70', phone: '0908700002', customerSource: 'tiktok' }
  });
  assert.equal(adosLiveCreate.status, 200, 'ADOS (NV007) must create customer on Live even when crmEnabledLive=false');
  assert.equal(adosLiveCreate.body.ok, true);

  // Duplicate phone by ADOS -> 409 with sanitized existingCustomer for smooth reuse
  const adosDup = await callCust(adosJwt, {
    action: 'create',
    customer: { customerType: 'RETAIL', name: 'Khách ADOS Trùng', phone: '0908700002', customerSource: 'tiktok' }
  });
  assert.equal(adosDup.status, 409);
  assert.equal(adosDup.body.error, 'CUSTOMER_ALREADY_IN_YOUR_LIST');
  assert.ok(adosDup.body.existingCustomer && adosDup.body.existingCustomer.phone === '0908700002');
  assert.equal(adosDup.body.existingCustomer.customerSource, 'tiktok');

  // crm_list remains blocked 403 on Live when crmEnabledLive=false
  const adosListBlocked = await callCust(adosJwt, { action: 'crm_list' });
  assert.equal(adosListBlocked.status, 403);
  assert.equal(adosListBlocked.body.error, 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF');

  // Phase B: Live with crmEnabledLive === true -> ADOS (NV007) MUST NOT hit legacy NV007 accountant 403!
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', crmEnabledLive: true });
  const adosLiveCrmOn = await callCust(adosJwt, {
    action: 'create',
    customer: { customerType: 'CTV', name: 'CTV ADOS Live CRM On', phone: '0908700003', customerSource: 'zalo_oa' }
  });
  assert.equal(adosLiveCrmOn.status, 200, 'ADOS (NV007) must create customer when crmEnabledLive=true (no legacy NV007 accountant block)');
  assert.equal(adosLiveCrmOn.body.ok, true);

  // Phase C: Pilot -> ADOS (NV007) MUST create & search cleanly
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', crmEnabledLive: false });
  const adosPilotCreate = await callCust(adosJwt, {
    action: 'create',
    customer: { customerType: 'RETAIL', name: 'Khách ADOS Pilot 70', phone: '0908700004', customerSource: 'personal' }
  });
  assert.equal(adosPilotCreate.status, 200, 'ADOS (NV007) must create customer on Pilot');
  assert.equal(adosPilotCreate.body.ok, true);
});

// ============================================================================
// TC06: Strict Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN
// ============================================================================

test('v6.11.70 [TC06] Hygiene — ZERO Unicode Emoji & ZERO External CDN across all 6 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
