'use strict';

/**
 * Times Travel CTV v6.11.11 (Thẻ 29 Đợt 1 — Worker w2-orders-kttt: #4 Desktop 3 mẫu & #6 Menu KTTT 3 mục)
 * End-to-end tests covering:
 *   1. Desktop 1366x768 3 approved layouts (1316px exact column widths):
 *      - M04-02 KTTH (NV005) & Founder: 224|166|110|215|215|145|241 = 1316px, inline Duyệt/Không duyệt
 *      - M04-03 Sales & CEO (NV002): 260|196|246|185|188|241 = 1316px, no VP/Sales, 1-line Tổng phải chi
 *      - M04-04 KTTT (NV007): 224|166|116|226|226|155|203 = 1316px, Hạn thanh toán, badge "Chờ duyệt cấn trừ", ZERO profit/HH
 *   2. 2-line stay dates (Nhận DD/MM/YYYY / Trả DD/MM/YYYY), 30x30 #FFF4D5/#AE7200 lock icon (NO "Đã khóa" text),
 *      inline CODE AI edit + confirm via Enter/check button (turns green confirmed), no redundant "Chưa gửi"/"Chờ giá bán" in status column,
 *      CTV priority customer display, deduplicated VP Đà Nẵng dropdown + Trụ sở for NV001/NV002
 *   3. KTTT NV007 3-dot menu on BOTH Desktop & Mobile: STRICTLY 3 items (Đặt lịch thanh toán | Đề xuất cấn trừ | Xem chứng từ),
 *      ZERO "Gửi UNC đã chuyển", in-place modals for multi-installment schedule & credit offset proposal (no premature balance deduction)
 *   4. OpsOrderDetailView: displays paymentSchedules list + pending NV005 credit offset status, hides UNC upload/Gửi UNC & NET for NV007
 *   5. OpsPaymentHubView: 4 standard cash sources (TK Công ty | TK PL | TK NTS | Nguồn khác), Cấn trừ NCC separated,
 *      no "Gửi UNC đã chuyển" / mandatory UNC upload for NV007 orders, zero NET/LN/HH leak
 *   6. Backend ops-orders.js:
 *      - save_payment_schedule: multi-installment FIFO -> nextPaymentDueDate -> compressed index pd (<= 335B)
 *      - normalize_order_branch_hq: Founder-only, dryRun=true default, verifies NV001 owner, updates 6 collections preserving prices/NET/history
 *      - Server-side RBAC: CEO NV002 blocked from editing other staff's order; KTTT NV007 blocked from editing/locking/creating orders
 *   7. Hygiene: Zero Unicode Emoji & Zero external CDN across all 6 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsOrderDetailView.js',
  'src/views/ops/OpsPaymentHubView.js',
  'functions/api/ops-orders.js',
  'tests/v61111_t29_m04_m06_orders_kttt.test.cjs',
  'tests/v695_order_list_desktop_compact.test.cjs'
];

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function makeRsa(kid = 'kid-v61111-w2') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-27T12:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-w2-token', expires_in: 3600 }), { status: 200 });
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
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const colId = sq.from?.[0]?.collectionId || '';
      const fieldPath = sq.where?.fieldFilter?.field?.fieldPath || '';
      const valObj = sq.where?.fieldFilter?.value || {};
      const targetVal = valObj.stringValue ?? valObj.integerValue ?? valObj.booleanValue;
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${colId}/`)) continue;
        if (!fieldPath || String(v?.[fieldPath] ?? '') === String(targetVal ?? '')) {
          out.push({ document: toPayload(k, v) });
        }
      }
      if (!out.length) out.push({ readTime: '2026-12-27T12:00:00Z' });
      return new Response(JSON.stringify(out), { status: 200 });
    }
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
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-27T12:00:00Z' })) }), { status: 200 });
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
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

function makeReq(jwt, bodyObj) {
  return new Request('https://ctv.timestravel.vn/api/ops-orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  });
}

function sampleT29Orders() {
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
      guestRepName: 'Khách An',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'sales.a@timestravel.vn',
      salesName: 'Sales mẫu A',
      totalReceivable: 9999999999,
      actualReceived: 1234567890,
      remainingReceivable: 8765432109,
      totalPayable: 8888888888,
      actualPaid: 0,
      orderProfit: 1111111111,
      nextPaymentDueDate: '2026-12-28',
      hasPendingCreditOffset: true,
      pendingCreditOffsetCount: 1,
      commissionStatus: 'pending',
      itemCount: 1,
      serviceCodeSummaries: [{
        itemId: 'TIMESBK0127_i1',
        supplierName: 'Shilla Monogram Đà Nẵng',
        checkIn: '2026-12-29',
        checkOut: '2026-12-31',
        supplierCodes: [],
        supplierCodeRef: '',
        aiSuggestion: { code: 'HCN12345', suggestionId: 'msg_ai_12345' }
      }],
      unreadCommentsCount: 1,
      hasUnreadComments: true,
      commentsCount: 1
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
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'sales.b@timestravel.vn',
      salesName: 'Sales mẫu B',
      totalReceivable: 9876543210,
      actualReceived: 9876543210,
      remainingReceivable: 0,
      totalPayable: 8765432099,
      actualPaid: 8765432099,
      orderProfit: 1111111111,
      isLocked: true,
      primarySupplierCodeRef: 'HCN67890',
      commissionStatus: 'approved',
      commentsCount: 0
    },
    {
      orderCode: 'TIMESBK0327',
      orderName: 'Resort mẫu',
      primaryServiceName: 'Resort mẫu',
      orderType: 'BOOKING',
      status: 'draft_unsent',
      pricingStatus: 'PENDING_PRICE',
      isPendingPrice: true,
      netMissingCount: 1,
      bookedDate: '2026-12-24',
      checkIn: '2026-12-30',
      checkOut: '2027-01-01',
      ctvName: 'Bình Travel',
      guestRepName: 'Khách Bình',
      branch: '',
      branchCode: '',
      salesStaffId: 'NV001',
      salesEmail: 'book.timestravel@gmail.com',
      salesName: 'Sales mẫu C',
      totalReceivable: null,
      actualReceived: 0,
      remainingReceivable: null,
      totalPayable: 0,
      actualPaid: 0,
      orderProfit: null,
      commissionStatus: 'rejected',
      commentsCount: 2,
      unreadCommentsCount: 2,
      hasUnreadComments: true
    }
  ];
}

// ============================================================================
// 1. DESKTOP 3 PRESETS (1316PX) + INLINE CODE ENTER/CONFIRM + DEDUPE BRANCH + NO REDUNDANT LABELS
// ============================================================================

test('v6.11.11 [TC01] M04-02 KTTH/Founder 1316px layout: 2-line full-year dates, 30x30 lock icon (no text), inline CODE AI Enter confirm -> green, no redundant status, deduped VP Đà Nẵng & Trụ sở', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const savedCodes = [];
  const commDecisions = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'dieuhanh.timestravel@gmail.com',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isGeneralAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleT29Orders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      quickSaveSupplierCode: async (pl) => {
        savedCodes.push(pl);
        return { ok: true };
      },
      setCommissionDecision: async (orderCode, decision) => {
        commDecisions.push({ orderCode, decision });
        return { ok: true, order: { orderCode, commissionStatus: decision, isLocked: false } };
      }
    },
    onToast: () => {}
  });
  await tick(60);

  // Exact 1316px width specs
  const cols = Array.from(env.host.querySelectorAll('table.tt-ol-table colgroup col')).map((c) => Number(c.getAttribute('data-width-px')));
  assert.deepEqual(cols, [224, 166, 110, 215, 215, 145, 241]);
  assert.equal(cols.reduce((a, b) => a + b, 0), 1316);

  // 10-digit VND amount formatted cleanly without clipping
  const row1 = env.host.querySelector('tr[data-order-code="TIMESBK0127"]');
  assert.equal(row1.querySelector('[data-fin-val="total_receivable"]').textContent.trim(), '9.999.999.999');
  assert.equal(row1.querySelector('[data-fin-val="remaining_receivable"]').textContent.trim(), '8.765.432.109');
  assert.equal(row1.querySelector('td[data-col-key="profit"]').textContent.trim(), '1.111.111.111');

  // CTV name prioritized over guest name
  assert.equal(row1.querySelector('.tt-ol-td-guest').textContent.trim(), 'CTV \u00b7 An Travel');
  const row2 = env.host.querySelector('tr[data-order-code="TIMESBK0227"]');
  assert.equal(row2.querySelector('.tt-ol-td-guest').textContent.trim(), 'Khách lẻ \u00b7 Minh Anh');

  // Lock icon on row2: 30x30px, #FFF4D5, #AE7200, border-radius 9px, NO "Đã khóa" text
  const lockEl = row2.querySelector('.tt-ol-lock-icon[data-order-locked="true"]');
  assert.ok(lockEl);
  assert.equal(lockEl.style.width, '30px');
  assert.equal(lockEl.style.height, '30px');
  assert.equal(lockEl.style.borderRadius, '9px');
  assert.match(lockEl.style.background, /#fff4d5|rgb\(255,\s*244,\s*213\)/i);
  assert.match(lockEl.style.color, /#ae7200|rgb\(174,\s*114,\s*0\)/i);
  assert.equal(lockEl.textContent.trim(), '');
  assert.equal(row2.textContent.includes('Đã khóa'), false);

  // Row 3: NV001 shows "Trụ sở"; NO redundant "Chưa gửi" or "Chờ giá bán" in status column, while money cells keep "Chờ giá bán" & "Chờ NET"
  const row3 = env.host.querySelector('tr[data-order-code="TIMESBK0327"]');
  assert.equal(row3.querySelector('.tt-ol-td-office').textContent.trim(), 'Trụ sở');
  assert.equal(row3.querySelector('[data-fin-val="total_receivable"]').textContent.trim(), 'Chờ giá bán');
  assert.equal(row3.querySelector('[data-fin-val="total_payable"]').textContent.trim(), 'Chờ NET');
  const row3ActText = row3.querySelector('td[data-col-key="status_actions"]').textContent || '';
  assert.equal(row3ActText.includes('Chưa gửi'), false, 'Status column must NOT repeat Chưa gửi');
  assert.equal(row3ActText.includes('Chờ giá bán'), false, 'Status column must NOT repeat Chờ giá bán');

  // Branch filter dropdown has NO duplicate "VP Đà Nẵng"
  const brOptions = Array.from(env.host.querySelectorAll('select[data-action="quick-branch-filter"] option')).map((o) => o.textContent.trim());
  const dnCount = brOptions.filter((t) => t === 'VP Đà Nẵng').length;
  assert.equal(dnCount, 1, `VP Đà Nẵng must appear exactly once, got ${dnCount}: ${brOptions.join(', ')}`);
  assert.ok(brOptions.includes('Trụ sở'));

  // Inline CODE AI edit + confirm via Enter -> turns green confirmed
  const aiPill = row1.querySelector('[data-action="quick-code-open"][data-code-state="ai_suggested"]');
  assert.ok(aiPill && aiPill.textContent.includes('AI HCN12345'));
  aiPill.click();
  await tick(20);
  const codeInp = row1.querySelector('[data-field="quick-code-input"]');
  assert.ok(codeInp);
  assert.equal(codeInp.value, 'HCN12345');
  codeInp.dispatchEvent(new env.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(40);
  assert.equal(savedCodes.length, 1);
  assert.equal(savedCodes[0].supplierCodeRef, 'HCN12345');
  assert.equal(savedCodes[0].source, 'ai_accepted');
  const confirmedRow1 = env.host.querySelector('tr[data-order-code="TIMESBK0127"]');
  assert.ok(confirmedRow1.querySelector('.tt-ol-code-pill.is-ready[data-code-confirmed="true"]'), 'CODE pill turns green confirmed after Enter');

  // Inline Duyệt hoa hồng button works independently of lock
  confirmedRow1.querySelector('[data-comm-action="approved"]').click();
  await tick(40);
  assert.equal(commDecisions.length, 1);
  assert.deepEqual(commDecisions[0], { orderCode: 'TIMESBK0127', decision: 'approved' });
  const approvedRow1 = env.host.querySelector('tr[data-order-code="TIMESBK0127"]');
  assert.equal(approvedRow1.querySelector('[data-comm-action="approved"]').classList.contains('is-active'), true);

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// 2. CEO NV002 (M04-03) & KTTT NV007 (M04-04) + STRICT 3-ITEM MENU ON DESKTOP & MOBILE
// ============================================================================

test('v6.11.11 [TC02] CEO NV002 uses M04-03 (6 cols 1316px, 1-line Tổng phải chi, read-only comm) & NV007 M04-04 has strictly 3-item menu (NO Gửi UNC) + in-place modals', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  // 2a. CEO NV002 -> M04-03
  resetOpsOrderListState();
  const envCeo = makeDomEnv(1366, 768);
  const hCeo = await renderOpsOrderListView(envCeo.host, {
    doc: envCeo.doc,
    actor: {
      email: 'ceo@timestravel.vn',
      staffId: 'NV002',
      staffRole: 'ceo',
      isCeo: true,
      orderListMode: 'sales',
      canViewAllBranches: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleT29Orders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const ceoCols = Array.from(envCeo.host.querySelectorAll('table.tt-ol-table colgroup col')).map((c) => Number(c.getAttribute('data-width-px')));
  assert.deepEqual(ceoCols, [260, 196, 246, 185, 188, 241]);
  const ceoHeaders = Array.from(envCeo.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(ceoHeaders, ['Mã đơn / Dịch vụ', 'Nhận – trả / CODE', 'Thu khách', 'Tổng phải chi', 'Lợi nhuận', 'Trạng thái / Thao tác']);
  assert.equal(envCeo.host.querySelectorAll('[data-comm-action]').length, 0, 'CEO sees read-only commission badge only');
  assert.ok(envCeo.host.querySelector('[data-comm-status="pending"]'));
  hCeo.destroy();
  await envCeo.win.happyDOM.close();

  // 2b. NV007 KTTT -> M04-04 + 3-item menu on Desktop & Mobile + in-place modals
  resetOpsOrderListState();
  const savedSchedules = [];
  const proposedOffsets = [];
  const envKttt = makeDomEnv(1366, 768);
  const hKttt = await renderOpsOrderListView(envKttt.host, {
    doc: envKttt.doc,
    actor: {
      email: 'kttt@timestravel.vn',
      staffId: 'NV007',
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      isPaymentAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleT29Orders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      savePaymentSchedule: async (orderCode, payload) => {
        savedSchedules.push({ orderCode, ...payload });
        return { ok: true, paymentSchedules: payload.schedules, nextPaymentDueDate: payload.schedules[0].dueDate };
      },
      proposeCreditOffset: async (payload) => {
        proposedOffsets.push(payload);
        return { ok: true, proposalId: 'CTOFF000001', status: 'pending_approval', deductedFromBankPayable: false };
      },
      listVouchers: async () => ({ ok: true, vouchers: [{ voucherNo: 'PT0001', voucherType: 'PT', amount: 1234567890 }] })
    },
    onToast: () => {}
  });
  await tick(60);

  const ktttCols = Array.from(envKttt.host.querySelectorAll('table.tt-ol-table colgroup col')).map((c) => Number(c.getAttribute('data-width-px')));
  assert.deepEqual(ktttCols, [224, 166, 116, 226, 226, 155, 203]);
  assert.equal(ktttCols.reduce((a, b) => a + b, 0), 1316);

  const r1 = envKttt.host.querySelector('table tr[data-order-code="TIMESBK0127"]');
  const r2 = envKttt.host.querySelector('table tr[data-order-code="TIMESBK0227"]');
  const r3 = envKttt.host.querySelector('table tr[data-order-code="TIMESBK0327"]');
  assert.equal(r1.querySelector('td[data-col-key="payment_due"]').textContent.trim(), '28/12/2026');
  assert.equal(r2.querySelector('td[data-col-key="payment_due"]').textContent.trim(), 'Đã đủ');
  assert.equal(r3.querySelector('td[data-col-key="payment_due"]').textContent.trim(), 'Chưa có hạn');
  assert.ok(r1.querySelector('[data-pending-credit-offset-badge="true"]'), 'Badge Chờ duyệt cấn trừ rendered compactly in M04-04');

  // Desktop 3-dot menu: STRICTLY 3 items, ZERO "Gửi UNC đã chuyển"
  r1.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  const deskMenuItems = Array.from(envKttt.host.querySelectorAll('[data-kttt-menu="true"] [data-kttt-menu-item]'));
  assert.deepEqual(
    deskMenuItems.map((b) => b.getAttribute('data-kttt-menu-item')),
    ['schedule_payment', 'propose_credit_offset', 'view_documents']
  );
  const deskMenuText = envKttt.host.querySelector('[data-kttt-menu="true"]').textContent || '';
  assert.equal(deskMenuText.includes('Gửi UNC'), false, 'KTTT menu MUST NOT include Gửi UNC đã chuyển');

  // Click item 1 (Đặt lịch thanh toán) -> add 2nd installment -> save in place
  deskMenuItems[0].click();
  await tick(20);
  const schedModal = envKttt.root.querySelector('[data-modal="kttt-payment-schedule"]');
  assert.ok(schedModal);
  schedModal.querySelector('[data-action="kttt-add-schedule-row"]').click();
  await tick(10);
  const dateInputs = schedModal.querySelectorAll('[data-field="kttt-schedule-date"]');
  const amtInputs = schedModal.querySelectorAll('[data-field="kttt-schedule-amount"]');
  assert.equal(dateInputs.length, 2);
  dateInputs[0].value = '2026-12-28';
  dateInputs[0].dispatchEvent(new envKttt.win.Event('input', { bubbles: true }));
  amtInputs[0].value = '4000000000';
  amtInputs[0].dispatchEvent(new envKttt.win.Event('input', { bubbles: true }));
  dateInputs[1].value = '2027-01-05';
  dateInputs[1].dispatchEvent(new envKttt.win.Event('input', { bubbles: true }));
  amtInputs[1].value = '4888888888';
  amtInputs[1].dispatchEvent(new envKttt.win.Event('input', { bubbles: true }));
  schedModal.querySelector('[data-action="kttt-save-schedule"]').click();
  await tick(40);
  assert.equal(savedSchedules.length, 1);
  assert.equal(savedSchedules[0].schedules.length, 2);

  // Mobile card 3-dot menu also has STRICTLY 3 items (NO Gửi UNC) -> click Đề xuất cấn trừ
  const mobCard = envKttt.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0127"]');
  mobCard.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  const mobMenuItems = Array.from(envKttt.host.querySelectorAll('[data-kttt-menu="true"] [data-kttt-menu-item]'));
  assert.deepEqual(
    mobMenuItems.map((b) => b.getAttribute('data-kttt-menu-item')),
    ['schedule_payment', 'propose_credit_offset', 'view_documents']
  );
  mobMenuItems[1].click();
  await tick(20);
  const offModal = envKttt.root.querySelector('[data-modal="kttt-propose-credit-offset"]');
  assert.ok(offModal);
  offModal.querySelector('[data-field="kttt-offset-credit-id"]').value = 'CT000001';
  offModal.querySelector('[data-field="kttt-offset-amount"]').value = '500000';
  offModal.querySelector('[data-action="kttt-submit-credit-offset"]').click();
  await tick(40);
  assert.equal(proposedOffsets.length, 1);
  assert.equal(proposedOffsets[0].creditId, 'CT000001');
  assert.equal(proposedOffsets[0].targetOrderCode, 'TIMESBK0127');

  hKttt.destroy();
  resetOpsOrderListState();
  await envKttt.win.happyDOM.close();
});

// ============================================================================
// 3. OPSORDERDETAILVIEW & OPSPAYMENTHUBVIEW (NV007 NO-UNC, 4 SOURCES, SCHEDULES + OFFSET)
// ============================================================================

test('v6.11.11 [TC03] OpsOrderDetailView shows paymentSchedules + pending NV005 credit offsets and hides UNC upload/NET for NV007; OpsPaymentHubView exposes 4 standard sources', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { mountOpsPaymentHubView, PAYMENT_SOURCE_OPTIONS } = await loadEsm('src', 'views', 'ops', 'OpsPaymentHubView.js');

  // 3a. OpsPaymentHubView 4 standard sources (no grouped TK Cá nhân, no Cấn trừ NCC inside cash dropdown)
  assert.deepEqual(
    PAYMENT_SOURCE_OPTIONS.map((o) => o.label),
    ['Tất cả nguồn tiền', 'TK Công ty', 'TK PL', 'TK NTS', 'Nguồn khác']
  );

  const envPay = makeDomEnv(1366, 768);
  const cleanupPay = await mountOpsPaymentHubView(envPay.host, {
    doc: envPay.doc,
    actor: { email: 'kttt@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, canExecutePayment: true },
    client: {
      listPaymentHub: async () => ({
        ok: true,
        pendingTransfer: [{
          requestId: 'PAYREQ0001',
          orderCode: 'TIMESBK0127',
          orderCodes: ['TIMESBK0127'],
          supplierName: 'Shilla',
          amountVnd: 2000000,
          sourceGroup: 'PERSONAL_PL',
          workflowStatus: 'pending_transfer',
          orderProfit: 999999,
          totalNet: 2000000
        }],
        transferredWaitingStatement: [],
        reconciledOnStatement: [],
        codBuckets: { overdue: [], today: [], next_7_days: [], future: [] },
        codSummary: {},
        advanceSummary: {},
        advances: []
      })
    },
    onToast: () => {}
  });
  await tick(40);
  // NV007 order-linked row shows auto-PC waiting badge instead of forcing "Đánh dấu đã chuyển" / UNC upload
  assert.ok(envPay.host.querySelector('[data-auto-pc-waiting="true"]'));
  assert.equal(envPay.host.querySelector('[data-action="mark-payment-transferred"]'), null);
  assert.equal((envPay.host.textContent || '').includes('Gửi UNC đã chuyển'), false);
  cleanupPay();
  await envPay.win.happyDOM.close();

  // 3b. OpsOrderDetailView as NV007
  const envDet = makeDomEnv(1366, 768);
  const cleanupDet = await renderOpsOrderDetailView(envDet.host, {
    doc: envDet.doc,
    actor: {
      email: 'kttt@timestravel.vn',
      staffId: 'NV007',
      staffRole: 'accountant_payment',
      isPaymentAccountant: true,
      canSeeActualPaid: true
    },
    client: {
      getOrderDetail: async () => ({
        ok: true,
        order: {
          orderCode: 'TIMESBK0127',
          orderName: 'Shilla Monogram',
          status: 'confirmed',
          guestRepName: 'Khách A',
          totalReceivable: 10000000,
          actualReceived: 5000000,
          totalPayable: 8000000,
          actualPaid: 3000000,
          nextPaymentDueDate: '2027-01-15',
          bookingDate: '2026-12-26'
        },
        items: [{
          itemId: 'TIMESBK0127_i1',
          serviceType: 'hotel',
          supplierName: 'Shilla Monogram',
          checkIn: '2027-01-10',
          checkOut: '2027-01-12',
          nights: 2
        }],
        uncAlerts: [{ itemId: 'TIMESBK0127_i1', supplierName: 'Shilla', tier: '2h_urgent', hoursLeft: 1 }],
        paymentSchedules: [
          { id: 'ps_1', label: 'Đợt 1', dueDate: '2027-01-05', amountVnd: 3000000, status: 'paid' },
          { id: 'ps_2', label: 'Đợt 2', dueDate: '2027-01-15', amountVnd: 5000000, status: 'pending' }
        ],
        creditOffsetProposals: [
          { proposalId: 'CTOFF000001', creditCode: 'CT000001', amountVnd: 1000000, status: 'pending_approval', note: 'Cấn trừ quỹ dư' }
        ]
      }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK0127' });
  await tick(60);

  assert.ok(envDet.host.querySelector('[data-ops-payment-schedules-section="true"]'));
  assert.equal(envDet.host.querySelectorAll('[data-payment-schedule-row]').length, 2);
  assert.ok(envDet.host.querySelector('[data-ops-credit-offset-section="true"]'));
  assert.ok(envDet.host.querySelector('[data-credit-offset-proposal-row="CTOFF000001"][data-credit-offset-status="pending_approval"]'));
  assert.equal(envDet.host.querySelector('[data-ops-net-col="true"]'), null, 'NV007 must NOT see NET columns in Detail');
  assert.equal((envDet.host.textContent || '').includes('Nhắc chứng từ UNC'), false, 'NV007 must NOT see mandatory UNC alert on order');
  assert.equal(envDet.host.querySelector('[data-action="add-service"]'), null, 'NV007 cannot add services');
  if (typeof cleanupDet === 'function') cleanupDet();
  await envDet.win.happyDOM.close();
});

// ============================================================================
// 4. BACKEND OPS-ORDERS.JS: SAVE_PAYMENT_SCHEDULE (FIFO + PD), NORMALIZE_ORDER_BRANCH_HQ (6 COLS), RBAC
// ============================================================================

test('v6.11.11 [TC04] Backend ops-orders.js: save_payment_schedule FIFO -> index pd, normalize_order_branch_hq (dryRun=true default & 6 collections), CEO/KTTT RBAC', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, branch: 'Trụ sở', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/ceo@timestravel.vn', {
    email: 'ceo@timestravel.vn', name: 'CEO', staffId: 'NV002', staffRole: 'ceo', branch: 'Trụ sở', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/kttt@timestravel.vn', {
    email: 'kttt@timestravel.vn', name: 'KTTT NV007', staffId: 'NV007', staffRole: 'accountant_payment', branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true,
    permissions: { ops_access: true, col_BL: true, ops_payment_only: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn', name: 'Sales 1', staffId: 'NV010', staffRole: 'sales', branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_f', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const ceoJwt = await mintJwt(edgeAuth, { uid: 'u_ceo', email: 'ceo@timestravel.vn', role: 'ceo' });
  const ktttJwt = await mintJwt(edgeAuth, { uid: 'u_kttt', email: 'kttt@timestravel.vn', role: 'accountant_payment' });
  const sales1Jwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });

  const call = async (jwt, body) => {
    const res = await ordersMod.onRequestPost({ request: makeReq(jwt, body), env, fetcher: plat.fetcher });
    return { status: res.status, body: await res.json() };
  };

  // Seed order owned by sales1 (for RBAC & payment schedule tests)
  plat.setDoc('ops_orders/TIMESBK9001', {
    orderCode: 'TIMESBK9001',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Sales 1',
    salesEmail: 'sales1@timestravel.vn',
    salesStaffId: 'NV010',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 10000000,
    actualReceived: 10000000,
    totalPayable: 8000000,
    totalNet: 8000000,
    actualPaid: 3000000,
    indexMonthShard: 'pilot_m_202612_p0',
    indexActiveBucket: 'pilot_active_0',
    itemIds: []
  });

  // 4a. Server-side RBAC: CEO NV002 CANNOT edit Sales1's order; KTTT NV007 CANNOT edit/lock/create
  const ceoEditOther = await call(ceoJwt, { action: 'update_header', orderCode: 'TIMESBK9001', patch: { guestRepName: 'Hack CEO' } });
  assert.equal(ceoEditOther.status, 403, 'CEO NV002 must be blocked 403 editing another sales order');

  const ktttEdit = await call(ktttJwt, { action: 'update_header', orderCode: 'TIMESBK9001', patch: { guestRepName: 'Hack KTTT' } });
  assert.equal(ktttEdit.status, 403, 'KTTT NV007 must be blocked 403 editing orders');

  const ktttLock = await call(ktttJwt, { action: 'lock_order', orderCode: 'TIMESBK9001' });
  assert.equal(ktttLock.status, 403, 'KTTT NV007 must be blocked 403 locking orders');

  const ktttCreate = await call(ktttJwt, { action: 'create_quick', guestRepName: 'Hack' });
  assert.equal(ktttCreate.status, 403, 'KTTT NV007 must be blocked 403 creating orders');

  // 4b. save_payment_schedule by NV007 -> FIFO Waterfall (actualPaid=3M covers installment 1=3M -> nextPaymentDueDate = installment 2 = 2027-01-15 -> index pd='20270115')
  const salesBlockedSched = await call(sales1Jwt, {
    action: 'save_payment_schedule',
    orderCode: 'TIMESBK9001',
    schedules: [{ dueDate: '2027-01-05', amountVnd: 3000000 }]
  });
  assert.equal(salesBlockedSched.status, 403, 'Sales cannot save payment schedule');

  const ktttSched = await call(ktttJwt, {
    action: 'save_payment_schedule',
    orderCode: 'TIMESBK9001',
    schedules: [
      { label: 'Đợt 1', dueDate: '2027-01-05', amountVnd: 3000000 },
      { label: 'Đợt 2', dueDate: '2027-01-15', amountVnd: 5000000 }
    ]
  });
  assert.equal(ktttSched.status, 200);
  assert.equal(ktttSched.body.nextPaymentDueDate, '2027-01-15');
  assert.equal(ktttSched.body.pd, '20270115');
  assert.equal(ktttSched.body.paymentSchedules[0].status, 'paid');
  assert.equal(ktttSched.body.paymentSchedules[1].status, 'pending');

  const indexDoc = plat.getDoc('ops_order_index/pilot_active_0');
  assert.ok(indexDoc?.entries?.TIMESBK9001);
  const decodedIdx = opsSchema.decodeOrderIndexEntry(indexDoc.entries.TIMESBK9001);
  assert.equal(decodedIdx.nextPaymentDueDate, '2027-01-15', 'Compressed index field pd must decode back to 2027-01-15');

  // 4c. normalize_order_branch_hq: seed TIMESBK2226 (NV001) & TIMESBK2126 (NV001) across 6 collections + 1 non-NV001 order
  for (const oc of ['TIMESBK2226', 'TIMESBK2126']) {
    plat.setDoc(`ops_orders/${oc}`, {
      orderCode: oc,
      dataEnv: 'live',
      status: 'confirmed',
      guestRepName: `Khách ${oc}`,
      salesStaffId: 'NV001',
      salesEmail: 'book.timestravel@gmail.com',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      totalReceivable: 15000000,
      totalNet: 12000000,
      totalPayable: 12000000,
      actualReceived: 15000000,
      actualPaid: 12000000,
      indexMonthShard: 'live_m_202612_p0',
      indexActiveBucket: 'live_active_0',
      itemIds: []
    });
    plat.setDoc(`ops_vouchers_cash/PT_${oc}`, { orderCode: oc, branch: 'Đà Nẵng', branchCode: 'VPĐN', amount: 15000000 });
    plat.setDoc(`ops_commissions/COMM_${oc}`, { orderCode: oc, branch: 'Đà Nẵng', branchCode: 'VPĐN', commissionAmount: 300000 });
    plat.setDoc(`ops_invoice_requests/VAT_${oc}`, { orderCode: oc, branch: 'Đà Nẵng', branchCode: 'VPĐN' });
    plat.setDoc(`ops_sales_points_ledger/SP_${oc}`, { orderCode: oc, branch: 'Đà Nẵng', branchCode: 'VPĐN', points: 1 });
  }

  // Non-Founder (CEO & KTTT) rejected 403
  assert.equal((await call(ceoJwt, { action: 'normalize_order_branch_hq' })).status, 403);
  assert.equal((await call(ktttJwt, { action: 'normalize_order_branch_hq' })).status, 403);

  // Default dryRun=true: returns full 6-collection diff WITHOUT mutating any doc
  const dryRes = await call(founderJwt, { action: 'normalize_order_branch_hq' });
  assert.equal(dryRes.status, 200);
  assert.equal(dryRes.body.dryRun, true);
  assert.equal(dryRes.body.collectionsScanned.length, 6);
  assert.equal(dryRes.body.totalDocsUpdated, 0);
  assert.ok(dryRes.body.totalDocsToUpdate >= 12);
  assert.equal(plat.getDoc('ops_orders/TIMESBK2226').branchCode, 'VPĐN', 'dryRun=true must NOT mutate Firestore');

  // Non-NV001 order rejected with OWNER_MISMATCH even when dryRun=false
  const mismatchRes = await call(founderJwt, { action: 'normalize_order_branch_hq', orderCodes: ['TIMESBK9001'], dryRun: false });
  assert.equal(mismatchRes.status, 200);
  assert.equal(mismatchRes.body.results[0].status, 'OWNER_MISMATCH');
  assert.equal(plat.getDoc('ops_orders/TIMESBK9001').branchCode, 'VPĐN');

  // Apply dryRun=false for TIMESBK2226 & TIMESBK2126 -> updates all 6 collections while preserving prices/NET/orderCode
  const applyRes = await call(founderJwt, { action: 'normalize_order_branch_hq', dryRun: false });
  assert.equal(applyRes.status, 200);
  assert.equal(applyRes.body.dryRun, false);
  assert.ok(applyRes.body.totalDocsUpdated >= 12);
  for (const oc of ['TIMESBK2226', 'TIMESBK2126']) {
    const oDoc = plat.getDoc(`ops_orders/${oc}`);
    assert.equal(oDoc.branch, 'Trụ sở');
    assert.equal(oDoc.branchCode, 'HQ');
    assert.equal(oDoc.totalReceivable, 15000000);
    assert.equal(oDoc.totalNet, 12000000);
    assert.equal(plat.getDoc(`ops_vouchers_cash/PT_${oc}`).branchCode, 'HQ');
    assert.equal(plat.getDoc(`ops_commissions/COMM_${oc}`).branchCode, 'HQ');
    assert.equal(plat.getDoc(`ops_invoice_requests/VAT_${oc}`).branchCode, 'HQ');
    assert.equal(plat.getDoc(`ops_sales_points_ledger/SP_${oc}`).branchCode, 'HQ');
    const liveIdx = plat.getDoc('ops_order_index/live_active_0');
    assert.equal(opsSchema.decodeOrderIndexEntry(liveIdx.entries[oc]).branchCode, 'HQ');
  }
});

// ============================================================================
// 5. HYGIENE: ZERO EMOJI & ZERO EXTERNAL CDN
// ============================================================================

test('v6.11.11 [TC05] Hygiene: Zero Unicode Emoji & Zero External CDN across all 6 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
