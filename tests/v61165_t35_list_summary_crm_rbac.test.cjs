'use strict';

/**
 * Times Travel CTV v6.11.65 (Wave 1 — w1-v65-list-summary)
 * Covers:
 *   - TC01: Item #4 — Comments modal z-index 10020 (> 9992), 86dvh, overscroll-behavior:contain, visualViewport resize,
 *           Mobile Sales & Manager see/click Bình luận when commentCount === 0, isPersonaReadOnly disables composer
 *   - TC02: Item #9 Backend — ops-orders.js filterSummary across FULL filtered set BEFORE pagination slice,
 *           excludes cancelled/deleted, pendingPriceOrNetCount (never treats pending as 0), 8 metrics matching D01,
 *           page/pageSize/totalPages, Sales strips actualPaid & remainingPayable from list/summary/export, Tax strips payable/profit
 *   - TC03: Item #9 Frontend Desktop (D01) — Floating Tourkit bottom summary bar, 8 metrics for KTTH, real pagination
 *           Trang X / Y + < 1 2 3 > calling listOrders with exact offset, Sales hides Thực chi & Còn chi, Chờ giá/NET label
 *   - TC04: Item #9 Frontend Mobile (D02) — Floating bar z-index 9995, 3 collapsed metrics + ^ detail drawer toggle,
 *           ZERO "Trang" text & ZERO pagination controls, full scroll of all mobile cards
 *   - TC05: Item #13 — Hard RBAC split ados@timestravel.vn (sales own-only) vs agm.timestravel@gmail.com (accountant_payment)
 *           across list, detail, lookup_order_or_quote, export, and normalizeOrderFilterV2
 *   - TC06: Item #14 — ops-customers.js Live gate allows ONLY action search/create in scope='self' for canCreateEditOrder=true
 *           (crm_list / company CRM stay 403 blocked on Live), 409 CUSTOMER_ALREADY_IN_YOUR_LIST returns sanitized existingCustomer,
 *           strict required customerType/name/phone/customerSource validation
 *   - TC07: Hygiene — ZERO Unicode Emoji & ZERO External CDN across all 3 owned files + this test file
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
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'functions/api/ops-orders.js',
  'functions/api/ops-customers.js',
  'src/views/ops/OpsOrderListView.js',
  'tests/v61165_t35_list_summary_crm_rbac.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

const SHARED_RSA = (() => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privKey: pair.privateKey,
    pubJwk: { ...pair.publicKey.export({ format: 'jwk' }), kid: 'kid_v61165_w1', alg: 'RS256', use: 'sig' }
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

function makeReq(jwt, body, url = 'https://ctv.timestravel.vn/api/ops-orders') {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(body)
  });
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
      return new Response(JSON.stringify({ access_token: 'mock_sa_tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_w1' }), { status: 200 });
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

function sampleD01Orders() {
  return [
    {
      orderCode: 'TIMESBK0127',
      orderName: 'Shilla Monogram Đà Nẵng',
      primaryServiceName: 'Shilla Monogram Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-26',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      ctvName: 'An Travel',
      customerSource: 'company',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Sales mẫu A',
      totalReceivable: 15800000,
      actualReceived: 10000000,
      remainingReceivable: 5800000,
      totalPayable: 15000000,
      actualPaid: 0,
      orderProfit: 800000,
      commentsCount: 0,
      updatedAtEpoch: 1735600300000
    },
    {
      orderCode: 'TIMESBK0227',
      orderName: 'Sheraton Grand Đà Nẵng',
      primaryServiceName: 'Sheraton Grand Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-25',
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      guestRepName: 'Minh Anh',
      customerSource: 'online_web',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'salesb@timestravel.vn',
      salesName: 'Sales mẫu B',
      totalReceivable: 8000000,
      actualReceived: 8000000,
      remainingReceivable: 0,
      totalPayable: 7200000,
      actualPaid: 7200000,
      orderProfit: 800000,
      realizedProfit: 800000,
      commentsCount: 0,
      updatedAtEpoch: 1735600200000
    },
    {
      orderCode: 'TIMESBK0327',
      orderName: 'Wyndham Hội An Royal Beach',
      primaryServiceName: 'Wyndham Hội An Royal Beach',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-24',
      checkIn: '2026-12-30',
      checkOut: '2027-01-01',
      ctvName: 'Bình Travel',
      customerSource: 'fanpage',
      branch: 'VP Hà Nội',
      branchCode: 'VPHN',
      salesEmail: 'salesc@timestravel.vn',
      salesName: 'Sales mẫu C',
      pricingStatus: 'PENDING_PRICE',
      isPendingPrice: true,
      totalReceivable: null,
      actualReceived: 0,
      remainingReceivable: null,
      totalPayable: null,
      actualPaid: 0,
      netMissingCount: 1,
      hasCompleteNet: false,
      commentsCount: 2,
      updatedAtEpoch: 1735600100000
    }
  ];
}

// ============================================================================
// TC01: Item #4 — Comments Modal z-index/dvh/visualViewport + Mobile Sales/Mgr 0-comment + ReadOnly
// ============================================================================

test('TC01: Item #4 Comments modal z-index 10020, 86dvh, overscroll-behavior:contain, visualViewport, Mobile 0-comment & ReadOnly', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeDomEnv(390, 844);
  const vvListeners = { resize: [], scroll: [] };
  const fakeVisualViewport = {
    height: 844,
    offsetTop: 0,
    addEventListener(type, fn) { if (vvListeners[type]) vvListeners[type].push(fn); },
    removeEventListener(type, fn) {
      if (vvListeners[type]) vvListeners[type] = vvListeners[type].filter((x) => x !== fn);
    }
  };
  env.win.visualViewport = fakeVisualViewport;

  const added = [];
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'salesa@timestravel.vn',
      name: 'Sales mẫu A',
      staffId: 'NV011',
      staffRole: 'sales',
      isSales: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleD01Orders() }),
      listOrderComments: async () => ({ ok: true, comments: [] }),
      addOrderComment: async (payload) => {
        added.push(payload);
        return {
          ok: true,
          comment: {
            commentId: 'c_first',
            orderCode: payload.orderCode,
            authorEmail: 'salesa@timestravel.vn',
            authorName: 'Sales mẫu A',
            authorRole: 'sales',
            body: payload.body,
            createdAt: new Date().toISOString()
          }
        };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Verify CSS contract: z-index 10020 (> .ops-bottom-nav 9992), max-height:86dvh, overscroll-behavior:contain
  const styleEl = env.doc.getElementById('tt-ol-v61164-comments-modal-style');
  const css = styleEl?.textContent || '';
  assert.ok(css.includes('z-index:10020'), 'Backdrop z-index must be 10020 (> 9992)');
  assert.ok(css.includes('max-height:86dvh'), 'Mobile dialog must use max-height:86dvh');
  assert.ok(css.includes('overscroll-behavior:contain'), 'Feed must have overscroll-behavior:contain');

  // Mobile Sales sees & clicks Bình luận even when commentsCount === 0!
  const card1 = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0127"]');
  const zeroBtn = card1?.querySelector('button[data-action="open-order-comments"]');
  assert.ok(zeroBtn, 'Mobile Sales MUST see Bình luận button even when commentCount === 0');
  assert.equal(zeroBtn.textContent.trim(), 'Bình luận');

  zeroBtn.click();
  await tick(50);

  const modal = env.doc.querySelector('[data-order-comments-modal="true"]');
  const dialog = modal?.querySelector('[data-comments-dialog="true"]');
  assert.ok(modal && dialog, 'Modal opens on Mobile Sales 0-comment click');
  assert.equal(vvListeners.resize.length, 1, 'visualViewport resize listener attached');

  // Simulate virtual keyboard shrinking visualViewport from 844 -> 500
  fakeVisualViewport.height = 500;
  vvListeners.resize.forEach((fn) => fn());
  assert.equal(dialog.style.bottom, '344px', 'Dialog shifts up above virtual keyboard');
  assert.equal(dialog.style.maxHeight, '430px', 'Dialog maxHeight capped to 86% of visualViewport');

  // Send first comment -> updates button label in-place to Bình luận · 1
  const inp = dialog.querySelector('[data-field="order-comment-input"]');
  inp.value = 'Bình luận đầu tiên từ Mobile Sales';
  dialog.querySelector('[data-action="send-order-comment"]').click();
  await tick(50);
  assert.equal(added.length, 1);
  assert.equal(zeroBtn.textContent.trim(), 'Bình luận \u00b7 1');

  // Close modal -> cleans up visualViewport listeners
  dialog.querySelector('[data-action="close-order-comments"]').click();
  await tick(20);
  assert.equal(vvListeners.resize.length, 0, 'visualViewport resize listener cleaned up on close');

  handle.destroy();
  resetOpsOrderListState();

  // Verify Manager Mobile also sees 0-comment button & isPersonaReadOnly disables composer + blocks submit
  let roSendCalls = 0;
  const roHandle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'managerdn@timestravel.vn',
      name: 'Quản lý ĐN',
      staffId: 'NV010',
      staffRole: 'manager',
      isManager: true,
      branchCode: 'VPĐN',
      isPersonaReadOnly: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleD01Orders() }),
      listOrderComments: async () => ({ ok: true, comments: [] }),
      addOrderComment: async () => { roSendCalls += 1; return { ok: true }; },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const mgrCard = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0127"]');
  const mgrBtn = mgrCard?.querySelector('button[data-action="open-order-comments"]');
  assert.ok(mgrBtn, 'Mobile Manager MUST see Bình luận button even when commentCount === 0');
  mgrBtn.click();
  await tick(50);

  const roModal = env.doc.querySelector('[data-order-comments-modal="true"]');
  const roInp = roModal.querySelector('[data-field="order-comment-input"]');
  const roSend = roModal.querySelector('[data-action="send-order-comment"]');
  const roNote = roModal.querySelector('[data-readonly-comment-note="true"]');
  assert.equal(roInp.disabled, true, 'Read-only persona disables comment input');
  assert.equal(roSend.disabled, true, 'Read-only persona disables Gửi button');
  assert.ok(roNote && roNote.textContent.includes('chỉ xem'), 'Read-only notice displayed');

  roInp.value = 'Should not send';
  roInp.dispatchEvent(new env.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(30);
  assert.equal(roSendCalls, 0, 'Read-only persona MUST NOT dispatch addOrderComment');

  roHandle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC02: Item #9 Backend — Full-Set filterSummary BEFORE Pagination, Cancelled Exclusion, Sales Strip
// ============================================================================

test('TC02: Item #9 Backend computeOrderListFilterSummary & ops-orders list/export pagination + Sales protection', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Direct unit verification: ALL pending price/NET orders NEVER produce fake 0
  const allPendingSummary = ordersMod.computeOrderListFilterSummary([
    { orderCode: 'TIMESBK801', status: 'confirmed', pricingStatus: 'PENDING_PRICE', totalReceivable: null, totalPayable: null, netMissingCount: 1, actualReceived: 0, actualPaid: 0 },
    { orderCode: 'TIMESBK802', status: 'cancelled', totalReceivable: 99000000, actualReceived: 50000000, totalPayable: 80000000, actualPaid: 40000000 }
  ], { isSuperAdmin: true, canSeeActualPaid: true });
  assert.equal(allPendingSummary.activeOrderCount, 1);
  assert.equal(allPendingSummary.cancelledExcludedCount, 1);
  assert.equal(allPendingSummary.pendingPriceOrNetCount, 1);
  assert.equal(allPendingSummary.hasPendingPrice, true);
  assert.equal(allPendingSummary.hasPendingNet, true);
  assert.equal(allPendingSummary.totalReceivable, null, 'Pending price MUST NOT be treated as 0');
  assert.equal(allPendingSummary.totalPayable, null, 'Pending NET MUST NOT be treated as 0');
  assert.equal(allPendingSummary.remainingPayable, null, 'Pending NET remainingPayable MUST NOT be 0');
  assert.equal(allPendingSummary.projectedProfit, null, 'Pending projectedProfit MUST NOT be 0');
  assert.equal(allPendingSummary.actualProfit, null, 'Pending actualProfit MUST NOT be 0');

  // Full HTTP handler test across multiple pages
  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', crmEnabledLive: false });
  plat.setDoc('portal_admins/ktth@timestravel.vn', {
    email: 'ktth@timestravel.vn', name: 'Lan Anh', staffId: 'NV005', staffRole: 'accountant_general', active: true
  });
  plat.setDoc('portal_admins/salesa@timestravel.vn', {
    email: 'salesa@timestravel.vn', name: 'Sales A', staffId: 'NV011', staffRole: 'sales', active: true, branchCode: 'VPĐN',
    canCreateEditOrder: true, canExportReports: true
  });
  plat.setDoc('portal_admins/tax@timestravel.vn', {
    email: 'tax@timestravel.vn', name: 'KT Thuế', staffId: 'NV006', staffRole: 'accountant_tax', active: true
  });

  const seededOrders = [
    ...sampleD01Orders().map((o) => ({ ...o, salesEmail: 'salesa@timestravel.vn', salesStaffId: 'NV011', dataEnv: 'pilot' })),
    {
      orderCode: 'TIMESBK0427',
      orderName: 'Đơn Đã Hủy Không Tính Tổng',
      primaryServiceName: 'Đơn Đã Hủy Không Tính Tổng',
      orderType: 'BOOKING',
      status: 'cancelled',
      bookedDate: '2026-12-23',
      salesEmail: 'salesa@timestravel.vn',
      salesStaffId: 'NV011',
      branchCode: 'VPĐN',
      totalReceivable: 50000000,
      actualReceived: 20000000,
      remainingReceivable: 30000000,
      totalPayable: 40000000,
      actualPaid: 15000000,
      orderProfit: 10000000,
      dataEnv: 'pilot',
      updatedAtEpoch: 1735600050000
    }
  ];

  const activeEntries = {};
  for (const o of seededOrders) {
    plat.setDoc(`ops_orders/${o.orderCode}`, o);
    activeEntries[o.orderCode] = opsSchema.encodeOrderIndexEntry(o);
  }
  plat.setDoc('ops_order_index/pilot_active_0', { entries: activeEntries });

  const ktthJwt = await mintJwt({ uid: 'u_ktth', email: 'ktth@timestravel.vn', role: 'accountant' });
  const salesJwt = await mintJwt({ uid: 'u_salesa', email: 'salesa@timestravel.vn', role: 'sales' });
  const taxJwt = await mintJwt({ uid: 'u_tax', email: 'tax@timestravel.vn', role: 'accountant' });

  const callOrders = async (jwt, body) => {
    const res = await ordersMod.onRequestPost({
      request: makeReq(jwt, body, 'https://ctv.timestravel.vn/api/ops-orders'),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // Page 1 (limit=2, offset=0) & Page 2 (limit=2, offset=2) MUST return IDENTICAL full-set filterSummary!
  const p1 = await callOrders(ktthJwt, { action: 'list', limit: 2, offset: 0 });
  const p2 = await callOrders(ktthJwt, { action: 'list', limit: 2, offset: 2 });
  assert.equal(p1.status, 200);
  assert.equal(p1.body.orders.length, 2);
  assert.equal(p1.body.total, 4);
  assert.equal(p1.body.page, 1);
  assert.equal(p1.body.pageSize, 2);
  assert.equal(p1.body.totalPages, 2);
  assert.equal(p2.body.orders.length, 2);
  assert.equal(p2.body.page, 2);
  assert.deepEqual(p1.body.filterSummary, p2.body.filterSummary, 'filterSummary MUST cover full filtered set before slicing');

  const fsKtth = p1.body.filterSummary;
  assert.equal(fsKtth.activeOrderCount, 3, 'Cancelled order excluded from active count');
  assert.equal(fsKtth.cancelledExcludedCount, 1, 'Cancelled order counted in cancelledExcludedCount');
  assert.equal(fsKtth.pendingPriceOrNetCount, 1);
  assert.equal(fsKtth.totalReceivable, 23800000);
  assert.equal(fsKtth.actualReceived, 18000000);
  assert.equal(fsKtth.remainingReceivable, 5800000);
  assert.equal(fsKtth.totalPayable, 22200000);
  assert.equal(fsKtth.actualPaid, 7200000);
  assert.equal(fsKtth.remainingPayable, 15000000);
  assert.equal(fsKtth.projectedProfit, 1600000);
  assert.equal(fsKtth.actualProfit, 800000);

  // Sales MUST NOT see actualPaid OR remainingPayable in filterSummary, orders[], OR export!
  const salesList = await callOrders(salesJwt, { action: 'list', limit: 10, offset: 0 });
  assert.equal(salesList.status, 200);
  assert.equal('actualPaid' in salesList.body.filterSummary, false, 'Sales filterSummary MUST strip actualPaid');
  assert.equal('remainingPayable' in salesList.body.filterSummary, false, 'Sales filterSummary MUST strip remainingPayable');
  assert.equal(salesList.body.filterSummary.totalReceivable, 23800000);
  assert.equal(salesList.body.filterSummary.totalPayable, 22200000);
  for (const row of salesList.body.orders) {
    assert.equal('actualPaid' in row, false, 'Sales order row MUST strip actualPaid');
    assert.equal('remainingPayable' in row, false, 'Sales order row MUST strip remainingPayable');
  }

  const salesExport = await callOrders(salesJwt, { action: 'export' });
  assert.equal(salesExport.status, 200);
  assert.equal('actualPaid' in salesExport.body.filterSummary, false, 'Sales export filterSummary MUST strip actualPaid');
  assert.equal('remainingPayable' in salesExport.body.filterSummary, false, 'Sales export filterSummary MUST strip remainingPayable');
  for (const row of salesExport.body.orders) {
    assert.equal('actualPaid' in row, false, 'Sales export row MUST strip actualPaid');
    assert.equal('remainingPayable' in row, false, 'Sales export row MUST strip remainingPayable');
  }

  // Tax Accountant MUST NOT see payable or profit in filterSummary
  const taxList = await callOrders(taxJwt, { action: 'list', limit: 10, offset: 0 });
  assert.equal(taxList.status, 200);
  assert.equal('totalPayable' in taxList.body.filterSummary, false);
  assert.equal('actualPaid' in taxList.body.filterSummary, false);
  assert.equal('remainingPayable' in taxList.body.filterSummary, false);
  assert.equal('projectedProfit' in taxList.body.filterSummary, false);
  assert.equal('actualProfit' in taxList.body.filterSummary, false);
});

// ============================================================================
// TC03: Item #9 Frontend Desktop (D01) — 8 Metrics, Real Pagination Offset & Sales Masking
// ============================================================================

test('TC03: Item #9 Frontend Desktop (D01) floating summary bar renders 8 metrics, real pagination offsets & masks Sales actualPaid/remainingPayable', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const calls = [];
  const d01Summary = {
    activeOrderCount: 25,
    cancelledExcludedCount: 2,
    pendingPriceOrNetCount: 1,
    hasPendingPrice: true,
    hasPendingNet: true,
    totalReceivable: 23800000,
    actualReceived: 18000000,
    remainingReceivable: 5800000,
    totalPayable: 22200000,
    actualPaid: 7200000,
    remainingPayable: 15000000,
    projectedProfit: 1600000,
    actualProfit: 800000
  };

  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ktth@timestravel.vn',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isGeneralAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async (filter) => {
        calls.push(filter);
        const page = Number(filter.page) || 1;
        return {
          ok: true,
          orders: sampleD01Orders(),
          total: 25,
          page,
          pageSize: 10,
          totalPages: 3,
          filterSummary: d01Summary
        };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const bar = env.host.querySelector('[data-order-list-summary-bar="true"]');
  assert.ok(bar, 'Desktop summary bar rendered');
  assert.equal(bar.getAttribute('data-summary-layout'), 'desktop');
  assert.ok(bar.textContent.includes('TỔNG THEO BỘ LỌC'));
  assert.ok(bar.textContent.includes('25 đơn'));
  assert.equal(bar.querySelector('[data-summary-pending-badge="true"]').textContent.trim(), '1 chờ giá/NET');
  assert.equal(bar.querySelector('[data-summary-page-indicator="true"]').textContent.trim(), 'Trang 1 / 3');

  // Verify exact 8 metrics for KTTH matching D01
  assert.equal(bar.querySelector('[data-summary-metric-val="totalReceivable"]').textContent.trim(), '23,800,000');
  assert.equal(bar.querySelector('[data-summary-metric-val="actualReceived"]').textContent.trim(), '18,000,000');
  assert.equal(bar.querySelector('[data-summary-metric-val="remainingReceivable"]').textContent.trim(), '5,800,000');
  assert.equal(bar.querySelector('[data-summary-metric-val="totalPayable"]').textContent.trim(), '22,200,000');
  assert.equal(bar.querySelector('[data-summary-metric-val="actualPaid"]').textContent.trim(), '7,200,000');
  assert.equal(bar.querySelector('[data-summary-metric-val="remainingPayable"]').textContent.trim(), '15,000,000');
  assert.equal(bar.querySelector('[data-summary-metric-val="projectedProfit"]').textContent.trim(), '1,600,000');
  assert.equal(bar.querySelector('[data-summary-metric-val="actualProfit"]').textContent.trim(), '800,000');

  // Click page 2 -> calls listOrders with offset=10, limit=10, page=2
  bar.querySelector('[data-page-num="2"]').click();
  await tick(60);
  const call2 = calls[calls.length - 1];
  assert.equal(call2.offset, 10, 'Page 2 sends offset=10');
  assert.equal(call2.limit, 10, 'Page 2 sends limit=10');
  assert.equal(call2.page, 2);
  assert.equal(env.host.querySelector('[data-summary-page-indicator="true"]').textContent.trim(), 'Trang 2 / 3');

  // Click next > -> calls listOrders with offset=20, limit=10, page=3
  env.host.querySelector('[data-page-action="next"]').click();
  await tick(60);
  const call3 = calls[calls.length - 1];
  assert.equal(call3.offset, 20, 'Page 3 sends offset=20');
  assert.equal(call3.page, 3);
  assert.equal(env.host.querySelector('[data-summary-page-indicator="true"]').textContent.trim(), 'Trang 3 / 3');

  handle.destroy();
  resetOpsOrderListState();

  // Sales Desktop: hides Thực chi & Còn chi completely + preserves pending Chờ giá/NET label
  const salesHandle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'salesa@timestravel.vn',
      staffId: 'NV011',
      staffRole: 'sales',
      isSales: true
    },
    client: {
      listOrders: async () => ({
        ok: true,
        orders: [sampleD01Orders()[2]], // only pending price/NET order
        total: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1
      }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const salesBar = env.host.querySelector('[data-order-list-summary-bar="true"]');
  assert.ok(salesBar);
  assert.equal(salesBar.querySelector('[data-summary-metric="actualPaid"]'), null, 'Sales hides Thực chi');
  assert.equal(salesBar.querySelector('[data-summary-metric="remainingPayable"]'), null, 'Sales hides Còn chi');
  assert.equal(salesBar.textContent.includes('Thực chi'), false);
  assert.equal(salesBar.textContent.includes('Còn chi'), false);
  assert.equal(salesBar.querySelector('[data-summary-metric-val="totalPayable"]').textContent.trim(), 'Chờ NET', 'Never shows fake 0đ');
  assert.equal(salesBar.querySelector('[data-summary-metric-val="projectedProfit"]').textContent.trim(), 'Chờ giá/NET');

  salesHandle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: Item #9 Frontend Mobile (D02) — 3 Metrics + ^ Toggle, ZERO "Trang" / Pagination, Full Scroll
// ============================================================================

test('TC04: Item #9 Frontend Mobile (D02) renders 3 metrics + ^ detail drawer, ZERO Trang/pagination, scrolls all 15 cards', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const fifteenOrders = Array.from({ length: 15 }, (_, i) => ({
    ...sampleD01Orders()[i % 3],
    orderCode: `TIMESBK${String(1001 + i)}`,
    updatedAtEpoch: 1735600000000 + (15 - i) * 1000
  }));

  const env = makeDomEnv(390, 844);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ktth@timestravel.vn',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isGeneralAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: fifteenOrders }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Mobile MUST scroll through ALL 15 cards (no desktop 10-row pagination cut)
  const mobCards = env.host.querySelectorAll('.tt-ol-cards .tt-ol-card');
  assert.equal(mobCards.length, 15, 'Mobile must render all 15 orders for continuous scroll');

  const styleEl = env.doc.getElementById('tt-ol-v61165-summary-bar-style');
  assert.ok((styleEl?.textContent || '').includes('z-index:9995'), 'Mobile summary bar z-index is 9995 (> 9992 bottom nav)');

  const bar = env.host.querySelector('[data-order-list-summary-bar="true"]');
  assert.ok(bar, 'Mobile summary bar rendered');
  assert.equal(bar.getAttribute('data-summary-layout'), 'mobile');
  assert.equal(bar.textContent.includes('Trang'), false, 'Mobile summary bar MUST NOT contain "Trang"');
  assert.equal(bar.querySelector('[data-summary-pagination="true"]'), null, 'Mobile summary bar MUST have ZERO pagination controls');
  assert.equal(bar.querySelector('[data-page-action]'), null);
  assert.equal(bar.querySelector('[data-page-num]'), null);

  // Collapsed default: ONLY 3 metrics (Tổng thu, Tổng chi, LN thực tế) + ^ toggle
  const collapsedCells = Array.from(bar.querySelectorAll('[data-mobile-collapsed-metric]')).map((n) => n.getAttribute('data-mobile-collapsed-metric'));
  assert.deepEqual(collapsedCells, ['totalReceivable', 'totalPayable', 'actualProfit']);
  assert.equal(bar.querySelector('[data-mobile-summary-detail="true"]'), null, 'Detail drawer starts collapsed');

  // Toggle ^ -> opens detail drawer with all 8 metrics (still ZERO "Trang")
  const toggleBtn = bar.querySelector('[data-action="toggle-mobile-summary-detail"]');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  toggleBtn.click();
  await tick(20);

  const expandedBar = env.host.querySelector('[data-order-list-summary-bar="true"]');
  const detailPanel = expandedBar.querySelector('[data-mobile-summary-detail="true"]');
  assert.ok(detailPanel, 'Detail drawer opened on ^ click');
  assert.equal(expandedBar.querySelector('[data-action="toggle-mobile-summary-detail"]').getAttribute('aria-expanded'), 'true');
  assert.equal(detailPanel.querySelectorAll('[data-summary-metric]').length, 8, 'KTTH expanded drawer shows all 8 metrics');
  assert.equal(expandedBar.textContent.includes('Trang'), false, 'Expanded Mobile drawer STILL has ZERO "Trang"');

  handle.destroy();
  resetOpsOrderListState();

  // Sales Mobile: collapsed 3 metrics + expanded 6 metrics (NO Thực chi / Còn chi) + ZERO "Trang"
  const salesMobHandle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: { email: 'salesa@timestravel.vn', staffId: 'NV011', staffRole: 'sales', isSales: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleD01Orders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const sBar = env.host.querySelector('[data-order-list-summary-bar="true"]');
  assert.equal(sBar.textContent.includes('Trang'), false);
  sBar.querySelector('[data-action="toggle-mobile-summary-detail"]').click();
  await tick(20);
  const sExpanded = env.host.querySelector('[data-order-list-summary-bar="true"]');
  assert.equal(sExpanded.querySelector('[data-summary-metric="actualPaid"]'), null, 'Sales mobile hides Thực chi');
  assert.equal(sExpanded.querySelector('[data-summary-metric="remainingPayable"]'), null, 'Sales mobile hides Còn chi');
  assert.equal(sExpanded.textContent.includes('Thực chi'), false);
  assert.equal(sExpanded.textContent.includes('Còn chi'), false);

  salesMobHandle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC05: Item #13 — Hard RBAC Split ados@timestravel.vn vs agm.timestravel@gmail.com in ops-orders.js
// ============================================================================

test('TC05: Item #13 ops-orders.js isolates ados@timestravel.vn (sales own-only) & agm.timestravel@gmail.com (accountant_payment) across list/detail/lookup/export', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', crmEnabledLive: false });
  // Intentionally include noisy legacy flags on ados & agm to prove hard RBAC split cannot be bypassed
  plat.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'Nguyễn Thị Phương Linh',
    staffId: 'NV019',
    staffRole: 'sales',
    isManager: true,
    canViewAllBranches: true,
    canExportReports: true,
    active: true
  });
  plat.setDoc('portal_admins/agm.timestravel@gmail.com', {
    email: 'agm.timestravel@gmail.com',
    name: 'Nguyễn Thị Phương Linh (AGM)',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    isAccountant: true,
    isPaymentAccountant: true,
    active: true
  });

  const ordersSeed = [
    {
      orderCode: 'TIMESBK5001',
      orderName: 'Đơn Của Phương Linh ADOS',
      orderType: 'BOOKING',
      status: 'confirmed',
      salesEmail: 'ados@timestravel.vn',
      createdBy: 'ados@timestravel.vn',
      salesStaffId: 'NV019',
      branchCode: 'VPĐN',
      totalReceivable: 10000000,
      actualReceived: 5000000,
      totalPayable: 8000000,
      actualPaid: 4000000,
      dataEnv: 'pilot',
      updatedAtEpoch: 1735600300000
    },
    {
      orderCode: 'TIMESBK5002',
      orderName: 'Đơn Của Sales Khác',
      orderType: 'BOOKING',
      status: 'confirmed',
      salesEmail: 'salesb@timestravel.vn',
      createdBy: 'salesb@timestravel.vn',
      salesStaffId: 'NV012',
      branchCode: 'VPĐN',
      totalReceivable: 12000000,
      actualReceived: 6000000,
      totalPayable: 9000000,
      actualPaid: 3000000,
      dataEnv: 'pilot',
      updatedAtEpoch: 1735600200000
    },
    {
      orderCode: 'TIMESBK5003',
      orderName: 'Đơn Tự Tạo Của AGM',
      orderType: 'BOOKING',
      status: 'confirmed',
      salesEmail: 'agm.timestravel@gmail.com',
      createdBy: 'agm.timestravel@gmail.com',
      salesStaffId: 'NV007',
      branchCode: 'HQ',
      totalReceivable: 7000000,
      actualReceived: 7000000,
      totalPayable: 6000000,
      actualPaid: 6000000,
      dataEnv: 'pilot',
      updatedAtEpoch: 1735600100000
    }
  ];

  const entries = {};
  for (const o of ordersSeed) {
    plat.setDoc(`ops_orders/${o.orderCode}`, o);
    entries[o.orderCode] = opsSchema.encodeOrderIndexEntry(o);
  }
  plat.setDoc('ops_order_index/pilot_active_0', { entries });

  const adosJwt = await mintJwt({ uid: 'u_ados', email: 'ados@timestravel.vn', role: 'sales' });
  const agmJwt = await mintJwt({ uid: 'u_agm', email: 'agm.timestravel@gmail.com', role: 'accountant' });

  const callOrders = async (jwt, body) => {
    const res = await ordersMod.onRequestPost({
      request: makeReq(jwt, body, 'https://ctv.timestravel.vn/api/ops-orders'),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // 1. ados@timestravel.vn: list/search/filter/export ONLY sees TIMESBK5001 (own order)
  const adosList = await callOrders(adosJwt, { action: 'list', salesEmail: 'salesb@timestravel.vn', branch: 'VPĐN' });
  assert.equal(adosList.status, 200);
  assert.deepEqual(adosList.body.orders.map((o) => o.orderCode), ['TIMESBK5001']);
  assert.equal('actualPaid' in adosList.body.filterSummary, false, 'ados MUST NOT see actualPaid');
  assert.equal('remainingPayable' in adosList.body.filterSummary, false, 'ados MUST NOT see remainingPayable');

  const adosDetailOther = await callOrders(adosJwt, { action: 'detail', orderCode: 'TIMESBK5002' });
  assert.equal(adosDetailOther.status, 403, 'ados detail on other Sales order MUST be 403');

  const adosLookupOther = await callOrders(adosJwt, { action: 'lookup_order_or_quote', orderCode: 'TIMESBK5002' });
  assert.equal(adosLookupOther.status, 403, 'ados lookup on other Sales order MUST be 403');

  const adosExport = await callOrders(adosJwt, { action: 'export' });
  assert.equal(adosExport.status, 200);
  assert.deepEqual(adosExport.body.orders.map((o) => o.orderCode), ['TIMESBK5001']);

  // 2. agm.timestravel@gmail.com: NEVER sees other Sales' unassigned order TIMESBK5002 or TIMESBK5001!
  const agmList = await callOrders(agmJwt, { action: 'list' });
  assert.equal(agmList.status, 200);
  assert.deepEqual(agmList.body.orders.map((o) => o.orderCode), ['TIMESBK5003']);

  const agmDetailOther = await callOrders(agmJwt, { action: 'detail', orderCode: 'TIMESBK5002' });
  assert.equal(agmDetailOther.status, 403, 'agm detail on other Sales order MUST be 403');

  const agmLookupOther = await callOrders(agmJwt, { action: 'lookup_order_or_quote', orderCode: 'TIMESBK5002' });
  assert.equal(agmLookupOther.status, 403, 'agm lookup on other Sales order MUST be 403');

  // Pure normalizeOrderFilterV2 check for both accounts
  const adosFilter = ordersMod.normalizeOrderFilterV2({ salesEmail: 'salesb@timestravel.vn' }, { email: 'ados@timestravel.vn', isManager: true });
  assert.equal(adosFilter.enforcedScope.mode, 'own');
  const agmFilter = ordersMod.normalizeOrderFilterV2({}, { email: 'agm.timestravel@gmail.com', staffRole: 'agm', isAccountant: true });
  assert.equal(agmFilter.enforcedScope.mode, 'own_or_payment_assigned');
});

// ============================================================================
// TC06: Item #14 — ops-customers.js Live Gate (self-only search/create), 409 + existingCustomer, Required Source
// ============================================================================

test('TC06: Item #14 ops-customers.js allows Sales order-flow search/create on Live (crmEnabledLive=false), blocks crm_list, returns existingCustomer on 409 & enforces customerSource', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const custMod = await loadEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  // Live environment with crmEnabledLive === false!
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', crmEnabledLive: false });
  plat.setDoc('portal_admins/saleslive1@timestravel.vn', {
    email: 'saleslive1@timestravel.vn',
    name: 'Sales Live 1',
    staffId: 'NV031',
    staffRole: 'sales',
    active: true,
    rbacSource: 'phan_quyen_75',
    canCreateEditOrder: true,
    canUsePersonalCrm: false,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    permissions: { canCreateEditOrder: true, col_BO: false, col_BP: false, col_BW: false }
  });
  plat.setDoc('portal_admins/saleslive2@timestravel.vn', {
    email: 'saleslive2@timestravel.vn',
    name: 'Sales Live 2',
    staffId: 'NV032',
    staffRole: 'sales',
    active: true,
    rbacSource: 'phan_quyen_75',
    canCreateEditOrder: true,
    canUsePersonalCrm: false,
    permissions: { canCreateEditOrder: true, col_BO: false }
  });

  const s1Jwt = await mintJwt({ uid: 'u_sl1', email: 'saleslive1@timestravel.vn', role: 'sales' });
  const s2Jwt = await mintJwt({ uid: 'u_sl2', email: 'saleslive2@timestravel.vn', role: 'sales' });

  const callCust = async (jwt, body) => {
    const res = await custMod.onRequestPost({
      request: makeReq(jwt, body, 'https://ctv.timestravel.vn/api/ops-customers'),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // 1. Company CRM actions MUST stay 403 CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF on Live!
  for (const blockedAction of [{ action: 'crm_list' }, { action: 'crm_detail', customerId: 'CUS_1' }, { action: 'create_crm_customer', customerType: 'RETAIL', name: 'X', phone: '0901234567' }]) {
    const blocked = await callCust(s1Jwt, blockedAction);
    assert.equal(blocked.status, 403, `${blockedAction.action} MUST remain 403 on Live`);
    assert.equal(blocked.body.error, 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF');
  }

  // 2. Order-flow action: 'create' on Live enforces customerType & customerSource automatically!
  const missingSource = await callCust(s1Jwt, {
    action: 'create',
    customer: { customerType: 'RETAIL', name: 'Khách Thiếu Nguồn', phone: '0908111222' }
  });
  assert.equal(missingSource.status, 400);
  assert.equal(missingSource.body.error, 'CUSTOMER_SOURCE_REQUIRED');

  const missingType = await callCust(s1Jwt, {
    action: 'create',
    customer: { name: 'Khách Thiếu Loại', phone: '0908111222', customerSource: 'zalo_oa' }
  });
  assert.equal(missingType.status, 400);
  assert.equal(missingType.body.error, 'CUSTOMER_TYPE_REQUIRED');

  // 3. Valid order-flow create on Live succeeds in scope='self'
  const created = await callCust(s1Jwt, {
    action: 'create',
    customer: { customerType: 'RETAIL', name: 'Nguyễn Văn Live', phone: '0908111222', customerSource: 'zalo_oa' }
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.ok, true);
  assert.equal(created.body.customer.customerSource, 'zalo_oa');
  assert.equal(created.body.customer.customerSourceLabel, 'Nguồn Zalo OA');
  const createdId = created.body.customer.customerId;

  // 4. Search on Live returns ONLY own customers (scope='self') — Sales 2 CANNOT see Sales 1's customer!
  const searchOwn = await callCust(s1Jwt, { action: 'search', q: '0908111222' });
  assert.equal(searchOwn.status, 200);
  assert.equal(searchOwn.body.scope, 'self');
  assert.equal(searchOwn.body.customers.length, 1);
  assert.equal(searchOwn.body.customers[0].customerId, createdId);

  const searchOther = await callCust(s2Jwt, { action: 'search', q: '0908111222' });
  assert.equal(searchOther.status, 200);
  assert.equal(searchOther.body.scope, 'self');
  assert.equal(searchOther.body.customers.length, 0, 'Sales 2 MUST NOT see Sales 1 customer on Live');

  // 5. Duplicate phone in Sales 1's own list -> 409 CUSTOMER_ALREADY_IN_YOUR_LIST WITH sanitized existingCustomer!
  const dupOwn = await callCust(s1Jwt, {
    action: 'create',
    customer: { customerType: 'RETAIL', name: 'Trùng Số Live', phone: '+84 908.111.222', customerSource: 'fanpage' }
  });
  assert.equal(dupOwn.status, 409);
  assert.equal(dupOwn.body.error, 'CUSTOMER_ALREADY_IN_YOUR_LIST');
  assert.equal(dupOwn.body.existingCustomerId, createdId);
  assert.ok(dupOwn.body.existingCustomer, '409 MUST include sanitized existingCustomer for UI "Dùng hồ sơ này"');
  assert.equal(dupOwn.body.existingCustomer.customerId, createdId);
  assert.equal(dupOwn.body.existingCustomer.displayName, 'Nguyễn Văn Live');
  assert.equal(dupOwn.body.existingCustomer.customerSourceLabel, 'Nguồn Zalo OA');
  assert.equal(dupOwn.body.existingCustomer.quarantineStatus, '', 'Scope=self sanitization strips internal quarantine fields');
});

// ============================================================================
// TC07: Hygiene — ZERO Unicode Emoji & ZERO External CDN across all owned files
// ============================================================================

test('TC07: Hygiene — ZERO Unicode Emoji and ZERO External CDN across all 4 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
