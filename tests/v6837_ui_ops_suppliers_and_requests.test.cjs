'use strict';

/**
 * v6.8.37 BATCH3 (Thẻ 20) — b3-ui-ops-suppliers-ctv
 * Covers:
 *  - #3 OpsSuppliersView:
 *    * Prefix Audit button & panel ([data-supplier-prefix-audit="1"]) calling exportSupplierPrefixAudit({}),
 *      proving KS001 (no dash) & live codes are preserved (never auto-renumbered) + 1-click Copy summary for Chị Linh
 *    * 2-Way 4-Tab Sheet Sync panel ([data-supplier-4tab-sync="1"]) showing all 4 tabs
 *      (KS TOÀN QUỐC, COMMIT - VOUCHER - TOP ACCOUNT, EMAIL NHÀ CUNG CẤP, NCC CHƯA CÓ GIÁ),
 *      safety notice, Preview dryRun=true per-tab matchedCount/updateCount,
 *      Sync dryRun=false enabled for Admin/Product/Manager and DISABLED for Sales & Read-Only Persona
 *    * catalogHidden === true renders neutral badge "Đang ẩn trên File Chuẩn" while preserving code,
 *      Commit/Allotment funds & internal night history 100% intact
 *  - #9 OpsOrderListView:
 *    * Yêu cầu CTV tab calls listUnifiedCtvRequests({ statusFilter: 'actionable', category, search }) by default
 *    * Unified search matches YC000001, TT-XXXXXX, and legacy IDs; code kind badges (YC vs TT) & "Quá 30 phút" amber badge
 *    * Working Tiếp nhận (claimCtvRequest({ requestId })), Phản hồi 2 chiều modal (respondCtvRequest({ requestId, publicReply, internalNote, markDone })
 *      with distinct publicReply vs internalNote fields), and Tạo booking (convertCtvRequestToBooking({ requestId }) with inFlight double-click lock & disabled state once linkedOrderCode exists)
 *  - #9 OpsWorkspaceApp:
 *    * /KLV topbar Yêu cầu CTV badge ([data-klv-ctv-req-badge="1"]) synced from counts.actionableCount & formatUnifiedCtvReqBadgeCount(counts)
 *    * 30-minute overdue Manager escalation Bell indicator (checkOverdueCtvRequests30m for Manager/Admin/Founder, blocked for Sales/CTV)
 *    * Preserves resolveFinanceDeepLink & canAccessDirectorDebtRoute from v6.8.36
 *  - Policy hygiene: Zero Unicode Emoji across all owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 860 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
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

test('v6.8.37 [1/7] OpsSuppliersView #3: Prefix Audit preserves KS001 (no dash) & copies summary + 4-Tab Sheet Sync Preview & Persona/Sales Read-Only Lock', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const apiCalls = [];
  let copiedText = '';
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      clipboard: {
        async writeText(txt) { copiedText = String(txt || ''); }
      }
    },
    configurable: true,
    writable: true
  });

  const makeSuppliersClient = () => ({
    async listSuppliers() {
      return {
        ok: true,
        suppliers: [
          {
            supplierCode: 'KS001',
            shortSupplierCode: 'KS001',
            facilityId: 'fac-ks001',
            name: 'An Hải Riverside Resort',
            serviceType: 'hotel',
            region: 'Đà Nẵng',
            bookingEmail: 'rsvn@anhai.vn',
            emailVerified: true,
            fundGroups: ['commit', 'quy_om'],
            hasCommit: true,
            hasQuyOm: true
          }
        ],
        totalFacilities: 1,
        codedCount: 1,
        missingBookingEmailCount: 0
      };
    },
    async exportSupplierPrefixAudit(payload) {
      apiCalls.push({ fn: 'exportSupplierPrefixAudit', payload });
      return {
        ok: true,
        totalSuppliers: 328,
        preserveNoDashCodes: true,
        prefixes: [
          { prefix: 'KS', count: 290, noDashCount: 290, sampleCodes: ['KS001', 'KS002'], sampleNames: ['An Hải Riverside Resort', 'Silk Path Huế'] },
          { prefix: 'XE', count: 20, noDashCount: 20, sampleCodes: ['XE001'], sampleNames: ['Nhà xe Miền Trung'] }
        ],
        summaryText: 'Tổng 328 NCC — Giữ nguyên KS001 không gạch ngang cho Chị Linh đối chiếu.'
      };
    },
    async previewSupplier4TabSync(payload) {
      apiCalls.push({ fn: 'previewSupplier4TabSync', payload });
      return {
        ok: true,
        dryRun: true,
        tabs: [
          { tabName: 'KS TOÀN QUỐC', matchedCount: 280, updateCount: 12 },
          { tabName: 'COMMIT - VOUCHER - TOP ACCOUNT', matchedCount: 42, updateCount: 5 },
          { tabName: 'EMAIL NHÀ CUNG CẤP', matchedCount: 310, updateCount: 9 },
          { tabName: 'NCC CHƯA CÓ GIÁ', matchedCount: 18, updateCount: 3 }
        ]
      };
    },
    async syncSupplier4TabToSheet(payload) {
      apiCalls.push({ fn: 'syncSupplier4TabToSheet', payload });
      return {
        ok: true,
        dryRun: false,
        tabs: [
          { tabName: 'KS TOÀN QUỐC', matchedCount: 280, updateCount: 12 },
          { tabName: 'COMMIT - VOUCHER - TOP ACCOUNT', matchedCount: 42, updateCount: 5 },
          { tabName: 'EMAIL NHÀ CUNG CẤP', matchedCount: 310, updateCount: 9 },
          { tabName: 'NCC CHƯA CÓ GIÁ', matchedCount: 18, updateCount: 3 }
        ]
      };
    }
  });

  try {
    // Part A: Admin actor -> Prefix Audit + 4-Tab Preview + 4-Tab Live Sync
    const hostAdmin = doc.createElement('div');
    doc.body.appendChild(hostAdmin);
    const adminHandle = await renderOpsSuppliersView(hostAdmin, {
      doc,
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com' },
      client: makeSuppliersClient(),
      onToast() {}
    });

    // Prefix audit button & panel
    const prefixBtn = hostAdmin.querySelector('[data-sup-action="prefix-audit"]');
    assert.ok(prefixBtn, 'Đối chiếu tiền tố Mã NCC button must render');
    prefixBtn.click();

    const auditPanel = await waitFor(
      () => {
        const p = hostAdmin.querySelector('[data-supplier-prefix-audit="1"]');
        return p && !p.hidden && p.querySelector('[data-prefix-audit-table="1"]') ? p : null;
      },
      { label: 'prefix audit table' }
    );
    assert.ok(apiCalls.some((c) => c.fn === 'exportSupplierPrefixAudit'));
    assert.ok(auditPanel.textContent.includes('KS001'));
    assert.ok(auditPanel.textContent.includes('Bảo toàn 100% mã không gạch ngang'));
    assert.equal(auditPanel.querySelector('[data-prefix-audit-preserve-proof="1"]') !== null, true);

    // 1-click Copy summary for Chị Linh
    const copyBtn = auditPanel.querySelector('[data-action="copy-prefix-audit-summary"]');
    assert.ok(copyBtn, 'Copy summary button for Chị Linh must render');
    copyBtn.click();
    await tick(20);
    assert.match(copiedText, /KS001/);
    assert.match(copiedText, /Chị Linh/);

    // 4-Tab Sheet Sync panel shows all 4 target tabs & explicit safety notice
    const syncPanel = hostAdmin.querySelector('[data-supplier-4tab-sync="1"]');
    assert.ok(syncPanel, '4-Tab Sheet Sync panel must render');
    for (const tabName of [
      'KS TOÀN QUỐC',
      'COMMIT - VOUCHER - TOP ACCOUNT',
      'EMAIL NHÀ CUNG CẤP',
      'NCC CHƯA CÓ GIÁ'
    ]) {
      assert.ok(syncPanel.querySelector(`[data-4tab-target="${tabName}"]`), `Missing target tab: ${tabName}`);
    }
    const safetyNotice = syncPanel.querySelector('[data-4tab-safety-notice="1"]');
    assert.ok(safetyNotice);
    assert.match(safetyNotice.textContent, /Không ghi đè cột To\/CC\/Trạng thái, link hay công thức/);

    // Click Xem trước đồng bộ 4 tab -> dryRun: true + renders per-tab matchedCount / updateCount
    const preview4Btn = syncPanel.querySelector('[data-sup-action="preview-4tab-sync"]');
    const sync4Btn = syncPanel.querySelector('[data-sup-action="sync-4tab-sheet"]');
    assert.equal(sync4Btn.disabled, false, 'Admin can run syncSupplier4TabToSheet');

    preview4Btn.click();
    await waitFor(() => syncPanel.querySelector('[data-4tab-sync-status="preview"]'), { label: 'preview 4-tab metrics' });
    const prevCall = apiCalls.find((c) => c.fn === 'previewSupplier4TabSync');
    assert.deepEqual(prevCall.payload, { dryRun: true });
    const ksChip = syncPanel.querySelector('[data-4tab-target="KS TOÀN QUỐC"] [data-tab-matched="280"][data-tab-updated="12"]');
    assert.ok(ksChip, 'Must render per-tab matchedCount=280 and updateCount=12');

    // Click Đồng bộ lên Sheet 4 tab -> dryRun: false
    syncPanel.querySelector('[data-sup-action="sync-4tab-sheet"]').click();
    await waitFor(() => syncPanel.querySelector('[data-4tab-sync-status="sync"]'), { label: 'live 4-tab sync result' });
    const syncCall = apiCalls.find((c) => c.fn === 'syncSupplier4TabToSheet');
    assert.deepEqual(syncCall.payload, { dryRun: false });
    adminHandle.destroy();

    // Part B (v6.10.4 T24-M07 [7.1 A] Supersede): Sales actor -> 'Đồng bộ & kiểm tra' accordion & sync/audit tools MUST NOT be rendered in DOM (=== null)!
    const hostSales = doc.createElement('div');
    doc.body.appendChild(hostSales);
    const salesHandle = await renderOpsSuppliersView(hostSales, {
      doc,
      actor: { staffRole: 'sales', isSales: true, isSuperAdmin: false, isProduct: false, isManager: false },
      client: makeSuppliersClient(),
      onToast() {}
    });
    assert.equal(
      hostSales.querySelector('[data-supplier-sync-accordion="1"]'),
      null,
      'Sales must NOT see Đồng bộ & kiểm tra accordion in DOM'
    );
    assert.equal(
      hostSales.querySelector('[data-supplier-4tab-sync="1"]'),
      null,
      'Sales must NOT see 4-Tab Sheet Sync panel in DOM'
    );
    assert.equal(
      hostSales.querySelector('[data-supplier-prefix-audit="1"]'),
      null,
      'Sales must NOT see Prefix Audit panel in DOM'
    );
    assert.equal(
      hostSales.querySelector('[data-sup-action="preview-code-mapping"]'),
      null,
      'Sales must NOT see preview-code-mapping button in DOM'
    );
    assert.equal(
      hostSales.querySelector('[data-sup-action="prefix-audit"]'),
      null,
      'Sales must NOT see prefix-audit button in DOM'
    );
    salesHandle.destroy();

    // Part C: Read-only Pilot Persona (even with isSuperAdmin: true) -> Sync button MUST be disabled!
    const hostRo = doc.createElement('div');
    doc.body.appendChild(hostRo);
    const roHandle = await renderOpsSuppliersView(hostRo, {
      doc,
      actor: { isSuperAdmin: true, isPilotPersonaReadOnly: true, pilotPersonaActive: 'founder' },
      client: makeSuppliersClient(),
      onToast() {}
    });
    const roSyncBtn = hostRo.querySelector('[data-supplier-4tab-sync="1"] [data-sup-action="sync-4tab-sheet"]');
    assert.equal(roSyncBtn.disabled, true, 'Read-only Persona must NOT be allowed to sync to Sheet 4 tab');
    roHandle.destroy();
  } finally {
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
  }
}));

test('v6.8.37 [2/7] OpsSuppliersView #3.6: catalogHidden === true renders "Đang ẩn trên File Chuẩn" badge while keeping code, Commit/Allotment funds & history 100% intact', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true },
    client: {
      async listSuppliers() {
        return {
          ok: true,
          suppliers: [
            {
              supplierCode: 'KS099',
              shortSupplierCode: 'KS099',
              facilityId: 'fac-hidden-099',
              name: 'Khách sạn Đang Tạm Ẩn',
              serviceType: 'hotel',
              region: 'Phú Quốc',
              bookingEmail: 'book@hidden99.vn',
              emailVerified: true,
              catalogHidden: true,
              fundGroups: ['commit', 'quy_om'],
              hasCommit: true,
              hasQuyOm: true
            }
          ]
        };
      },
      async getSupplierCommitBoard() {
        return {
          ok: true,
          contract: { hasCommitContract: true, totalCommitQuota: 60, unit: 'room', validFrom: '2027-01-01', validTo: '2027-12-31', lockBatches: [] },
          reconciliation: { hasCommitContract: true, totalCommitQuota: 60, actualSoldNights: 14, remainingCommitNights: 46 },
          nightTrackingOrders: [
            {
              itemId: 'H_01',
              orderCode: 'TIMESBK9901',
              roomName: 'Ocean Villa',
              rooms: 2,
              nights: 2,
              roomNights: 4,
              checkIn: '2027-05-01',
              checkOut: '2027-05-03',
              bookingDate: '2027-04-10',
              supplierCodeRef: 'HID-CONF-99',
              hasCode: true,
              status: 'confirmed'
            }
          ]
        };
      }
    },
    onToast() {}
  });

  // Visible in both card and table with "Đang ẩn trên File Chuẩn" badge, KS099 code, and fund pills intact
  const card = host.querySelector('.tt-sup-card[data-short-code="KS099"]');
  assert.ok(card, 'Hidden supplier must remain visible in KLV directory cards');
  assert.equal(card.querySelector('[data-catalog-hidden-badge="1"]').textContent.trim(), 'Đang ẩn trên File Chuẩn');
  assert.ok(card.textContent.includes('Commit'));
  assert.ok(card.textContent.includes('Quỹ Ôm'));

  const row = host.querySelector('.tt-sup-table-wrap tr[data-short-code="KS099"]');
  assert.ok(row, 'Hidden supplier must remain visible in KLV directory table');
  assert.equal(row.querySelector('[data-catalog-hidden-badge="1"]').textContent.trim(), 'Đang ẩn trên File Chuẩn');

  // Open detail modal -> badge + Commit fund quota + internal order history TIMESBK9901 preserved 100%
  card.querySelector('.tt-sup-name-btn').click();
  const modal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'hidden supplier detail modal' });
  await waitFor(() => modal.querySelector('[data-fund-3col="true"]'), { label: 'commit fund block preserved' });
  assert.equal(modal.querySelector('[data-catalog-hidden-badge="1"]').textContent.trim(), 'Đang ẩn trên File Chuẩn');
  assert.equal(modal.querySelector('[data-sup-short-code]').textContent.trim(), 'KS099');
  assert.ok(modal.textContent.includes('TIMESBK9901'), 'Internal order history must stay intact');

  handle.destroy();
}));

test('v6.8.37 [3/7] OpsOrderListView #9: default "actionable" filter, unified YC000001 / TT-XXXXXX / legacy search, code kind & "Quá 30 phút" badges', withDom(async (win, doc) => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const unifiedCalls = [];
  const sampleItems = [
    {
      requestId: 'req_yc_1',
      requestCode: 'YC000001',
      legacyId: 'LEGACY-9001',
      requestCategory: 'BOOKING',
      requestKind: 'CONFIRM_BOOKING',
      hotelName: 'Silk Path Grand Sapa',
      ctvName: 'CTV Minh Anh',
      isOverdue30m: true,
      status: 'Mới nhận'
    },
    {
      requestId: 'req_tt_1',
      requestCode: 'TT-880022',
      legacyId: 'SUP-OLD-22',
      requestCategory: 'SUPPORT',
      supportTypeLabel: 'Hỗ trợ xuất hóa đơn VAT',
      ctvName: 'CTV Thảo',
      isOverdue30m: false,
      status: 'Mới nhận'
    }
  ];

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsOrderListView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      listOrders: async () => ({ ok: true, orders: [] }),
      listUnifiedCtvRequests: async (q) => {
        unifiedCalls.push(q);
        return {
          ok: true,
          items: sampleItems,
          counts: { actionableCount: 2, unassignedCount: 2, overdue30mCount: 1, ycCount: 1, ttCount: 1, totalCount: 2 }
        };
      }
    },
    onToast() {}
  }, { tab: 'ctv_requests' });

  await waitFor(() => host.querySelector('[data-ctv-request-id="req_yc_1"]'), { label: 'unified CTV requests rendered' });

  // Default filter is 'actionable' ("Cần xử lý")
  assert.equal(unifiedCalls[0].statusFilter, 'actionable');
  const actionableBtn = host.querySelector('[data-ctv-req-filter="actionable"]');
  assert.ok(actionableBtn.classList.contains('tt-ol-btn-primary'));
  assert.match(actionableBtn.textContent, /Cần xử lý \(2\)/);

  // Code kind badges (YC vs TT) & "Quá 30 phút" amber badge
  const ycCard = host.querySelector('[data-ctv-request-id="req_yc_1"]');
  const ttCard = host.querySelector('[data-ctv-request-id="req_tt_1"]');
  assert.equal(ycCard.querySelector('[data-ctv-kind-badge="YC"]').textContent.trim(), 'YC · Hỏi giá/Booking');
  assert.equal(ttCard.querySelector('[data-ctv-kind-badge="TT"]').textContent.trim(), 'TT · Góp ý/Hỗ trợ');
  assert.equal(ycCard.querySelector('[data-ctv-overdue-30m="1"]').textContent.trim(), 'Quá 30 phút');
  assert.equal(ttCard.querySelector('[data-ctv-overdue-30m="1"]'), null);

  // Unified search matches YC000001, TT-880022, and legacy IDs
  const searchInp = host.querySelector('[data-ctv-unified-search="1"]');
  assert.ok(searchInp);

  searchInp.value = 'YC000001';
  searchInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.ok(host.querySelector('[data-ctv-request-id="req_yc_1"]'));
  assert.equal(host.querySelector('[data-ctv-request-id="req_tt_1"]'), null);

  searchInp.value = 'TT-880022';
  searchInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(host.querySelector('[data-ctv-request-id="req_yc_1"]'), null);
  assert.ok(host.querySelector('[data-ctv-request-id="req_tt_1"]'));

  searchInp.value = 'LEGACY-9001';
  searchInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.ok(host.querySelector('[data-ctv-request-id="req_yc_1"]'));
  assert.equal(host.querySelector('[data-ctv-request-id="req_tt_1"]'), null);

  handle.destroy();
}));

test('v6.8.37 [4/7] OpsOrderListView #9: Tiếp nhận, Phản hồi 2 chiều modal (publicReply vs internalNote) & Tạo booking with inFlight double-click lock + disabled once linkedOrderCode exists', withDom(async (win, doc) => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const calls = [];
  let resolveBooking = null;
  let currentItem = {
    requestId: 'req_yc_100',
    requestCode: 'YC000100',
    requestCategory: 'BOOKING',
    requestKind: 'CONFIRM_BOOKING',
    hotelName: 'InterContinental Danang',
    ctvName: 'CTV Hùng',
    status: 'Mới nhận'
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsOrderListView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      listOrders: async () => ({ ok: true, orders: [] }),
      listUnifiedCtvRequests: async () => ({
        ok: true,
        items: [{ ...currentItem }],
        counts: { actionableCount: 1, unassignedCount: currentItem.claimedBySalesEmail ? 0 : 1, overdue30mCount: 0, ycCount: 1, ttCount: 0, totalCount: 1 }
      }),
      claimCtvRequest: async (payload) => {
        calls.push({ fn: 'claimCtvRequest', payload });
        currentItem.claimedBySalesEmail = 'sales1@timestravel.vn';
        currentItem.status = 'Đang xử lý';
        return { ok: true, status: 'Đang xử lý', claimedBySalesEmail: 'sales1@timestravel.vn' };
      },
      respondCtvRequest: async (payload) => {
        calls.push({ fn: 'respondCtvRequest', payload });
        currentItem.publicReplies = [{ text: payload.publicReply }];
        currentItem.internalNotes = [{ text: payload.internalNote }];
        return { ok: true, status: 'Đã phản hồi' };
      },
      convertCtvRequestToBooking: async (payload) => {
        calls.push({ fn: 'convertCtvRequestToBooking', payload });
        await new Promise((r) => { resolveBooking = r; });
        currentItem.linkedOrderCode = 'TIMESBK7788';
        return { ok: true, linkedOrderCode: 'TIMESBK7788', orderCode: 'TIMESBK7788' };
      }
    },
    onToast() {}
  }, { tab: 'ctv_requests' });

  await waitFor(() => host.querySelector('[data-ctv-request-id="req_yc_100"]'), { label: 'request card' });

  // 1. Tiếp nhận calls claimCtvRequest({ requestId })
  host.querySelector('[data-action="claim-ctv-request"][data-request-id="req_yc_100"]').click();
  await waitFor(
    () => calls.some((c) => c.fn === 'claimCtvRequest')
      && host.querySelector('[data-action="open-ctv-reply-modal"][data-request-id="req_yc_100"]')?.disabled === false,
    { label: 'claim finished & reply button enabled' }
  );
  assert.deepEqual(calls.find((c) => c.fn === 'claimCtvRequest').payload, { requestId: 'req_yc_100', claimOnly: true });

  // 2. Phản hồi 2 chiều modal with distinct publicReply & internalNote fields + markDone
  host.querySelector('[data-action="open-ctv-reply-modal"][data-request-id="req_yc_100"]').click();
  const modal = await waitFor(() => host.querySelector('[data-ctv-reply-modal="req_yc_100"]'), { label: '2-way reply modal' });
  const pubTa = modal.querySelector('[data-field="publicReply"]');
  const intTa = modal.querySelector('[data-field="internalNote"]');
  const doneCb = modal.querySelector('[data-field="markDone"]');
  assert.ok(pubTa && intTa && doneCb, 'Modal must expose separate publicReply, internalNote, and markDone fields');

  pubTa.value = 'Phòng Deluxe còn trống giá ưu đãi cho CTV nhé.';
  intTa.value = 'Ghi chú nội bộ: đã kiểm tra quỹ Commit với NCC.';
  doneCb.checked = true;
  modal.querySelector('[data-action="submit-ctv-reply"]').click();

  await waitFor(() => calls.some((c) => c.fn === 'respondCtvRequest'), { label: 'respondCtvRequest called' });
  assert.deepEqual(calls.find((c) => c.fn === 'respondCtvRequest').payload, {
    requestId: 'req_yc_100',
    publicReply: 'Phòng Deluxe còn trống giá ưu đãi cho CTV nhé.',
    internalNote: 'Ghi chú nội bộ: đã kiểm tra quỹ Commit với NCC.',
    markDone: true
  });

  // 3. Tạo booking with inFlight double-click lock & permanent disabled state once linkedOrderCode exists
  const bookBtn = host.querySelector('[data-action="convert-ctv-to-booking"][data-request-id="req_yc_100"]');
  assert.equal(bookBtn.disabled, false);
  bookBtn.click();
  bookBtn.click(); // Second rapid click MUST be ignored by inFlight lock!
  await tick(20);
  const convertCalls = calls.filter((c) => c.fn === 'convertCtvRequestToBooking');
  assert.equal(convertCalls.length, 1, 'inFlight lock must block duplicate convertCtvRequestToBooking calls');
  assert.deepEqual(convertCalls[0].payload, { requestId: 'req_yc_100' });

  resolveBooking();
  await waitFor(
    () => host.querySelector('[data-action="convert-ctv-to-booking"][data-booking-linked="TIMESBK7788"]'),
    { label: 'booking linked disabled button' }
  );
  const linkedBtn = host.querySelector('[data-action="convert-ctv-to-booking"][data-booking-linked="TIMESBK7788"]');
  assert.equal(linkedBtn.disabled, true, 'Tạo booking must stay disabled once linkedOrderCode exists');
  assert.match(linkedBtn.textContent, /TIMESBK7788/);

  handle.destroy();
}));

test('v6.8.37 [5/7] OpsWorkspaceApp #9: formatUnifiedCtvReqBadgeCount, synced /KLV topbar badge & 30m overdue Manager escalation Bell indicator', withDom(async (win, doc) => {
  const {
    openOpsWorkspace,
    formatUnifiedCtvReqBadgeCount,
    resolveFinanceDeepLink,
    canAccessDirectorDebtRoute
  } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // Helper unit checks
  assert.equal(formatUnifiedCtvReqBadgeCount({ actionableCount: 0 }), '');
  assert.equal(formatUnifiedCtvReqBadgeCount({ actionableCount: 6 }), '6');
  assert.equal(formatUnifiedCtvReqBadgeCount({ actionableCount: 150 }), '99+');
  assert.equal(formatUnifiedCtvReqBadgeCount(null), '');

  // Preserve v6.8.36 Finance helpers 100%
  assert.equal(resolveFinanceDeepLink('director_debt', {}).subTab, 'director_debt');
  assert.equal(canAccessDirectorDebtRoute({ isSales: true, staffRole: 'sales' }), false);
  assert.equal(canAccessDirectorDebtRoute({ isAccountant: true }), true);

  // Part A: Manager/Admin actor -> badge synced from counts.actionableCount & checkOverdueCtvRequests30m triggered
  let overdueCheckCallsMgr = 0;
  const mgrActor = { email: 'manager@timestravel.vn', name: 'Quản lý A', staffRole: 'manager', isManager: true };
  const mgrHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: mgrActor,
    client: {
      async getBootstrap() { return { ok: true, actor: mgrActor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }; },
      async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
      async fetchCatalogIndex() { return []; },
      async getWorkspaceDashboard() { return { ok: true, viewRole: 'manager', heroOrderProfit: {}, finance4Groups: {} }; },
      async listUnifiedCtvRequests() {
        return {
          ok: true,
          items: [],
          counts: { actionableCount: 7, unassignedCount: 4, overdue30mCount: 2, ycCount: 5, ttCount: 2, totalCount: 10 }
        };
      },
      async checkOverdueCtvRequests30m() {
        overdueCheckCallsMgr += 1;
        return { ok: true, overdueCount: 2, escalatedCount: 1 };
      }
    }
  });

  await waitFor(
    () => mgrHandle.rootEl.querySelector('[data-klv-ctv-req-badge="1"]')?.textContent.trim() === '7',
    { label: 'KLV unified CTV req badge = 7' }
  );
  const badge = mgrHandle.rootEl.querySelector('[data-klv-ctv-req-badge="1"]');
  assert.equal(badge.hidden, false);
  assert.equal(badge.getAttribute('data-actionable-count'), '7');

  await waitFor(() => overdueCheckCallsMgr >= 1, { label: 'Manager checkOverdueCtvRequests30m called' });
  const overdueInd = mgrHandle.rootEl.querySelector('[data-ops-overdue-30m-indicator="1"]');
  assert.ok(overdueInd && !overdueInd.hidden, 'Manager must see 30m overdue escalation indicator');
  assert.match(overdueInd.textContent, /Quá 30p: 2/);

  const overdueBanner = mgrHandle.rootEl.querySelector('[data-ops-overdue-30m-banner="1"]');
  assert.ok(overdueBanner && !overdueBanner.hidden, 'Bell popover must show Manager 30m escalation banner');
  assert.match(overdueBanner.textContent, /2 yêu cầu CTV quá 30 phút/);
  mgrHandle.close();

  // Part B: Sales actor -> still sees unified actionableCount badge = 7, but MUST NOT trigger Manager 30m escalation indicator
  let overdueCheckCallsSales = 0;
  const salesActor = { email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', isSales: true };
  const salesHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: salesActor,
    client: {
      async getBootstrap() { return { ok: true, actor: salesActor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }; },
      async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
      async fetchCatalogIndex() { return []; },
      async getWorkspaceDashboard() { return { ok: true, viewRole: 'sales', todoCounts: {} }; },
      async listUnifiedCtvRequests() {
        return {
          ok: true,
          items: [],
          counts: { actionableCount: 7, unassignedCount: 4, overdue30mCount: 2, ycCount: 5, ttCount: 2, totalCount: 10 }
        };
      },
      async checkOverdueCtvRequests30m() {
        overdueCheckCallsSales += 1;
        return { ok: true, overdueCount: 2 };
      }
    }
  });

  await waitFor(
    () => salesHandle.rootEl.querySelector('[data-klv-ctv-req-badge="1"]')?.textContent.trim() === '7',
    { label: 'Sales unified CTV req badge = 7' }
  );
  await tick(50);
  assert.equal(overdueCheckCallsSales, 0, 'Sales must NOT invoke Manager checkOverdueCtvRequests30m');
  assert.equal(salesHandle.rootEl.querySelector('[data-ops-overdue-30m-indicator="1"]').hidden, true);
  salesHandle.close();
}));

test('v6.8.37 [6/7] Real-time badge sync: OpsOrderListView dispatches tt-ops-ctv-req-counts-sync updating /KLV topbar badge', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const actor = { email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', isSales: true };
  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor,
    client: {
      async getBootstrap() { return { ok: true, actor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }; },
      async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
      async fetchCatalogIndex() { return []; },
      async getWorkspaceDashboard() { return { ok: true, viewRole: 'sales', todoCounts: {} }; },
      async listUnifiedCtvRequests() {
        return { ok: true, items: [], counts: { actionableCount: 3, unassignedCount: 1, overdue30mCount: 0, ycCount: 2, ttCount: 1, totalCount: 3 } };
      }
    }
  });

  await waitFor(() => handle.rootEl.querySelector('[data-klv-ctv-req-badge="1"]')?.textContent.trim() === '3', { label: 'initial badge 3' });

  win.dispatchEvent(new win.CustomEvent('tt-ops-ctv-req-counts-sync', {
    detail: { counts: { actionableCount: 9, unassignedCount: 2, overdue30mCount: 0, ycCount: 6, ttCount: 3, totalCount: 9 } }
  }));
  assert.equal(handle.rootEl.querySelector('[data-klv-ctv-req-badge="1"]').textContent.trim(), '9');

  handle.close();
}));

test('v6.8.37 [7/7] Policy hygiene: Zero Unicode Emoji across all Batch 3 owned UI & test files', () => {
  const ownedFiles = [
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'tests/v6837_ui_ops_suppliers_and_requests.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Disallowed Unicode Emoji found in ${rel}`);
  }
});
