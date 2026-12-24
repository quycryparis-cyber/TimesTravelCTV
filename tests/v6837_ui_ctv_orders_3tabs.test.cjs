'use strict';

/**
 * v6.8.37 BATCH3 (Thẻ 20) — b3-ui-ctv-orders-3tabs (#9)
 * Covers:
 *  1. Pure helpers: CTV_ORDERS_3TABS & classifyCtvProfileRowForUi (INTERNAL_STAFF_PROFILE, LEGACY_PRE_OTP_HISTORY,
 *     APPROVED, AUTO_APPROVED_REFERRAL, PENDING_APPROVAL_WITH_OTP, PENDING_OTP, REJECTED)
 *  2. Tab 1 (Duyệt CTV): default 'actionable' filter, hides Approve/Reject on APPROVED / internal / legacy profiles,
 *     never falsely marks legacy pre-OTP as verified OTP, shows Sales dropdown when approving pending CTV without 7-char code,
 *     shows Zalo OTP Fail-Closed notice
 *  3. Tab 2 (Yêu cầu CTV): calls listUnifiedCtvRequests, default 'actionable' filter, YC000001 / TT-XXXXXX / legacy search,
 *     >30 phút overdue amber badge, Tiếp nhận, 2-way Reply Modal (publicReply vs internalNote), Tạo booking inFlight lock + linkedOrderCode disabled state
 *  4. Tab 3 (Mã giới thiệu): removes bulky inline form, '+ Tạo mã riêng' opens modal dialog (data-invite-create-modal="1") and creates code
 *  5. 2-Entry Sales Parity (#9.4): SalesDashboard & prompt4.js share unified counts.actionableCount & data-sales-ctv-req-badge="1",
 *     full-page class tt-ctv-orders-fullpage & opsClient handoff
 *  6. CSS Mobile <= 767px zero-horizontal-overflow rules (.tt-ctv3-*) & Zero Unicode Emoji across all owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /\p{Extended_Pictographic}/u;

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/', width: 1280, height: 860 });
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

function makeSampleCtvAccounts() {
  return [
    {
      uid: 'ctv_pending_1',
      fullName: 'Nguyễn Minh CTV',
      email: 'minh.ctv@gmail.com',
      phone: '0905111222',
      zalo: '0905111222',
      inviteCode: '',
      otpVerified: true,
      otpChannel: 'zalo',
      approvalStatus: 'PENDING_APPROVAL'
    },
    {
      uid: 'ctv_approved_1',
      fullName: 'Trần Đã Duyệt',
      email: 'daduyet.ctv@gmail.com',
      phone: '0905333444',
      zalo: '0905333444',
      referralCode: 'NV001TT',
      otpVerified: true,
      otpChannel: 'zalo',
      approvalStatus: 'APPROVED',
      approvedBy: 'book.timestravel@gmail.com',
      assignedSalesEmail: 'sales01@timestravel.vn'
    },
    {
      uid: 'ctv_legacy_1',
      fullName: 'Lê Lịch Sử Cũ',
      email: 'legacy.ctv@gmail.com',
      phone: '0905555666',
      otpVerified: false,
      legacyPreOtp: true,
      approvalStatus: 'APPROVED'
    },
    {
      uid: 'staff_internal_1',
      fullName: 'Nhân sự Sale Nội Bộ',
      email: 'sales.internal@timestravel.vn',
      phone: '0905777888',
      isInternalStaff: true,
      approvalStatus: 'APPROVED'
    },
    {
      uid: 'ctv_pending_otp',
      fullName: 'Phạm Chưa OTP',
      email: 'chuaotp.ctv@gmail.com',
      phone: '0905999000',
      otpVerified: false,
      otpChallengeId: 'chg_123',
      approvalStatus: 'PENDING_APPROVAL'
    }
  ];
}

function makeSampleUnifiedRequests() {
  const overdueIso = new Date(Date.now() - 45 * 60 * 1000).toISOString();
  const recentIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  return {
    items: [
      {
        requestId: 'req_yc_1',
        requestCode: 'YC000001',
        legacyCode: 'ORD-OLD-88',
        category: 'booking_request',
        status: 'Mới nhận',
        isActionable: true,
        overdue30m: true,
        hotelName: 'Shilla Monogram Đà Nẵng 5*',
        roomName: 'Deluxe Ocean',
        checkIn: '2026-12-28',
        checkOut: '2026-12-30',
        ctvName: 'Nguyễn Minh CTV',
        ctvPhone: '0905111222',
        summary: 'Nhờ kiểm tra 2 phòng Deluxe cuối tuần',
        createdAt: overdueIso
      },
      {
        requestId: 'req_tt_1',
        requestCode: 'TT-202699',
        category: 'support_feedback',
        status: 'Chờ phản hồi',
        isActionable: true,
        overdue30m: false,
        hotelName: 'Cần cập nhật bảng giá năm 2027',
        ctvName: 'Trần Đã Duyệt',
        ctvPhone: '0905333444',
        summary: 'Góp ý bổ sung phụ thu lễ Tết',
        createdAt: recentIso
      },
      {
        requestId: 'req_yc_booked',
        requestCode: 'YC000002',
        category: 'booking_request',
        status: 'Đã tạo booking',
        isActionable: false,
        overdue30m: false,
        linkedOrderCode: 'TIMESBK0077',
        hotelName: 'InterContinental Đà Nẵng 5*',
        ctvName: 'Lê Lịch Sử Cũ',
        ctvPhone: '0905555666',
        createdAt: recentIso
      }
    ],
    counts: {
      actionableCount: 2,
      unassignedCount: 2,
      overdue30mCount: 1,
      ycCount: 2,
      ttCount: 1,
      totalCount: 3
    }
  };
}

test('v6.8.37 [1/7] DesignStudio pure helpers: CTV_ORDERS_3TABS & classifyCtvProfileRowForUi', async () => {
  const { CTV_ORDERS_3TABS, classifyCtvProfileRowForUi } = await importEsm('src', 'views', 'DesignStudio.js');

  assert.equal(Array.isArray(CTV_ORDERS_3TABS), true);
  assert.deepEqual(
    CTV_ORDERS_3TABS.map((t) => [t.key, t.label]),
    [
      ['approve_ctv', 'Duyệt CTV'],
      ['ctv_requests', 'Yêu cầu CTV'],
      ['referral_codes', 'Mã giới thiệu']
    ]
  );

  const staffSet = new Set(['book.timestravel@gmail.com', 'sales01@timestravel.vn']);

  // Internal staff profile -> separated, no Approve/Reject
  const staffCls = classifyCtvProfileRowForUi({ email: 'sales01@timestravel.vn', approvalStatus: 'APPROVED' }, staffSet);
  assert.equal(staffCls.classification, 'INTERNAL_STAFF_PROFILE');
  assert.equal(staffCls.showApproveRejectButtons, false);
  assert.equal(staffCls.needsAction, false);
  assert.match(staffCls.label, /Hồ sơ nội bộ/);

  // Legacy pre-OTP history -> NEVER falsely marked as OTP verified, no Approve/Reject
  const legacyCls = classifyCtvProfileRowForUi({ email: 'old@gmail.com', otpVerified: false, approvalStatus: 'APPROVED' }, staffSet);
  assert.equal(legacyCls.classification, 'LEGACY_PRE_OTP_HISTORY');
  assert.equal(legacyCls.otpValid, false);
  assert.equal(legacyCls.isLegacyPreOtp, true);
  assert.equal(legacyCls.showApproveRejectButtons, false);
  assert.match(legacyCls.label, /Lịch sử trước OTP/);

  // Approved with OTP -> hides Approve/Reject
  const appCls = classifyCtvProfileRowForUi({ email: 'ok@gmail.com', otpVerified: true, approvalStatus: 'APPROVED', approvedBy: 'book.timestravel@gmail.com' }, staffSet);
  assert.equal(appCls.classification, 'APPROVED');
  assert.equal(appCls.showApproveRejectButtons, false);

  // Auto-approved via referral + OTP -> hides Approve/Reject
  const autoCls = classifyCtvProfileRowForUi({ email: 'auto@gmail.com', otpVerified: true, referralCode: 'NV001TT', approvalStatus: 'APPROVED' }, staffSet);
  assert.equal(autoCls.classification, 'AUTO_APPROVED_REFERRAL');
  assert.equal(autoCls.showApproveRejectButtons, false);

  // Pending approval with verified OTP -> shows Approve/Reject & needsAction
  const pendCls = classifyCtvProfileRowForUi({ email: 'pend@gmail.com', otpVerified: true, approvalStatus: 'PENDING_APPROVAL' }, staffSet);
  assert.equal(pendCls.classification, 'PENDING_APPROVAL_WITH_OTP');
  assert.equal(pendCls.showApproveRejectButtons, true);
  assert.equal(pendCls.needsAction, true);

  // Pending OTP -> hides Approve/Reject
  const pendOtp = classifyCtvProfileRowForUi({ email: 'nootp@gmail.com', otpVerified: false, otpChallengeId: 'ch1', approvalStatus: 'PENDING_APPROVAL' }, staffSet);
  assert.equal(pendOtp.classification, 'PENDING_OTP');
  assert.equal(pendOtp.showApproveRejectButtons, false);
});

test('v6.8.37 [2/7] Tab 1 (Duyệt CTV): 3-tab shell, default actionable filter, hides Approve/Reject on approved/internal/legacy, separates history without false OTP', withDom(async (win, doc) => {
  const { renderDesignStudio } = await importEsm('src', 'views', 'DesignStudio.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const accounts = makeSampleCtvAccounts();
  const unified = makeSampleUnifiedRequests();
  const approveCalls = [];

  renderDesignStudio(host, {
    initialTab: 'ctv_orders',
    singleTabMode: true,
    isSuperAdmin: true,
    permissions: { approve_ctv: true, manage_requests: true },
    adminEmail: 'book.timestravel@gmail.com',
    siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} },
    hotels: [],
    getAdminToken: async () => 'tok-admin',
    firestore: {
      listCtvAccounts: async () => accounts,
      listCtvInviteCodes: async () => [],
      listAdmins: async () => [],
      updateCtvAccount: async (uid, patch) => {
        approveCalls.push({ uid, patch });
        return { uid, ...patch };
      }
    },
    opsClient: {
      listUnifiedCtvRequests: async () => unified
    },
    onCopy: () => {},
    onUpdated: () => {}
  });
  await tick(60);

  // 1-page 3-tab container
  const page = host.querySelector('[data-ctv-orders-page="v6837"]');
  assert.ok(page, 'Must render 1-page 3-tab container [data-ctv-orders-page="v6837"]');
  const subTabs = [...page.querySelectorAll('[data-ctv-subtab]')].map((b) => b.getAttribute('data-ctv-subtab'));
  assert.deepEqual(subTabs, ['approve_ctv', 'ctv_requests', 'referral_codes']);

  // Zalo OTP Fail-Closed notice present
  const otpNotice = page.querySelector('[data-zalo-otp-notice="1"]');
  assert.ok(otpNotice, 'Must display Zalo OTP Live Fail-Closed notice');
  assert.match(otpNotice.textContent, /Fail-Closed/i);
  assert.match(otpNotice.textContent, /ZALO_ZNS_NOT_CONFIGURED_ON_LIVE/);

  // Default filter is 'actionable' -> shows ONLY ctv_pending_1 (with Sales select + Duyệt/Từ chối)
  const actionableRows = [...page.querySelectorAll('tr[data-ctv-uid]')];
  assert.equal(actionableRows.length, 1);
  assert.equal(actionableRows[0].getAttribute('data-ctv-uid'), 'ctv_pending_1');
  assert.ok(actionableRows[0].querySelector('[data-ctv-sales-select="1"]'), 'Must show Sales assignment dropdown for pending CTV without 7-char referral code');
  assert.ok(actionableRows[0].querySelector('[data-ctv-action="approve"]'), 'Pending OTP-verified CTV must show Approve button');
  assert.ok(actionableRows[0].querySelector('[data-ctv-action="reject"]'), 'Pending OTP-verified CTV must show Reject button');

  // Switch to 'all' -> verify APPROVED, INTERNAL_STAFF_PROFILE, LEGACY_PRE_OTP_HISTORY all hide Approve/Reject
  host.querySelector('[data-ctv-approve-filter="all"]').click();
  await tick(30);

  const approvedRow = host.querySelector('tr[data-ctv-uid="ctv_approved_1"]');
  assert.ok(approvedRow, 'Approved row must be visible under Tất cả');
  assert.equal(approvedRow.querySelector('[data-ctv-action="approve"]'), null, 'APPROVED profile MUST hide Duyệt button');
  assert.equal(approvedRow.querySelector('[data-ctv-action="reject"]'), null, 'APPROVED profile MUST hide Từ chối button');

  const legacyRow = host.querySelector('tr[data-ctv-uid="ctv_legacy_1"]');
  assert.ok(legacyRow, 'Legacy pre-OTP history row MUST be preserved (never deleted)');
  assert.equal(legacyRow.getAttribute('data-ctv-classification'), 'LEGACY_PRE_OTP_HISTORY');
  assert.equal(legacyRow.querySelector('[data-ctv-action="approve"]'), null);
  assert.equal(legacyRow.querySelector('[data-otp-state="legacy_pre_otp"]').textContent, 'Lịch sử trước OTP');
  assert.doesNotMatch(legacyRow.querySelector('[data-col="otp"]').textContent, /Đã xác thực OTP/, 'Legacy pre-OTP MUST NEVER be falsely marked as OTP verified');

  const staffRow = host.querySelector('tr[data-ctv-uid="staff_internal_1"]');
  assert.ok(staffRow, 'Internal staff profile must be visible under Tất cả');
  assert.equal(staffRow.getAttribute('data-ctv-classification'), 'INTERNAL_STAFF_PROFILE');
  assert.equal(staffRow.querySelector('[data-ctv-action="approve"]'), null);
  assert.match(staffRow.textContent, /Hồ sơ nội bộ/);

  // Filter 'legacy_internal' cleanly separates internal + legacy pre-OTP
  host.querySelector('[data-ctv-approve-filter="legacy_internal"]').click();
  await tick(30);
  const legIntUids = [...host.querySelectorAll('tr[data-ctv-uid]')].map((r) => r.getAttribute('data-ctv-uid')).sort();
  assert.deepEqual(legIntUids, ['ctv_legacy_1', 'staff_internal_1']);
}));

test('v6.8.37 [3/7] Tab 2 (Yêu cầu CTV): unified YC/TT/legacy search, >30m overdue badge, Tiếp nhận, 2-way Reply modal & Tạo booking inFlight lock', withDom(async (win, doc) => {
  const { renderDesignStudio } = await importEsm('src', 'views', 'DesignStudio.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const unified = makeSampleUnifiedRequests();
  const claimCalls = [];
  const replyCalls = [];
  let convertCalls = 0;
  let resolveConvert;

  renderDesignStudio(host, {
    initialTab: 'ctv_orders',
    initialSubTab: 'ctv_requests',
    singleTabMode: true,
    isSuperAdmin: true,
    permissions: { approve_ctv: true, manage_requests: true },
    adminEmail: 'sales01@timestravel.vn',
    siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} },
    hotels: [],
    getAdminToken: async () => 'tok-sales',
    firestore: {
      listCtvAccounts: async () => [],
      listCtvInviteCodes: async () => [],
      listAdmins: async () => []
    },
    opsClient: {
      listUnifiedCtvRequests: async () => unified,
      claimCtvRequest: async (payload) => {
        claimCalls.push(payload);
        return { ok: true };
      },
      respondCtvRequest: async (payload) => {
        replyCalls.push(payload);
        return { ok: true };
      },
      convertCtvRequestToBooking: async (payload) => {
        convertCalls += 1;
        return new Promise((resolve) => {
          resolveConvert = () => resolve({ ok: true, orderCode: 'TIMESBK0099', requestId: payload.requestId });
        });
      }
    },
    onCopy: () => {},
    onUpdated: () => {}
  });
  await tick(60);

  // Default filter is 'actionable' -> shows YC000001 and TT-202699 (hides already-booked YC000002)
  let cards = [...host.querySelectorAll('.tt-ctv3-req-card')];
  assert.equal(cards.length, 2);
  assert.ok(host.querySelector('[data-req-id="req_yc_1"] [data-req-overdue="1"]'), 'YC000001 (>30m) must show Quá 30 phút amber badge');
  assert.equal(host.querySelector('[data-req-id="req_tt_1"] [data-req-overdue="1"]'), null, 'TT-202699 (5m) must not show overdue badge');

  // Unified search: YC000001, TT-202699, and legacy code ORD-OLD-88
  const searchInput = host.querySelector('[data-req-search="1"]');
  searchInput.value = 'TT-202699';
  searchInput.dispatchEvent(new win.Event('input'));
  assert.deepEqual([...host.querySelectorAll('.tt-ctv3-req-card')].map((c) => c.getAttribute('data-req-id')), ['req_tt_1']);

  searchInput.value = 'ORD-OLD-88';
  searchInput.dispatchEvent(new win.Event('input'));
  assert.deepEqual([...host.querySelectorAll('.tt-ctv3-req-card')].map((c) => c.getAttribute('data-req-id')), ['req_yc_1']);

  searchInput.value = 'yc1';
  searchInput.dispatchEvent(new win.Event('input'));
  assert.deepEqual([...host.querySelectorAll('.tt-ctv3-req-card')].map((c) => c.getAttribute('data-req-id')), ['req_yc_1']);

  // Clear search
  searchInput.value = '';
  searchInput.dispatchEvent(new win.Event('input'));

  // Action 1: Tiếp nhận
  host.querySelector('[data-req-id="req_yc_1"] [data-req-action="claim"]').click();
  await tick(40);
  assert.deepEqual(claimCalls, [{ requestId: 'req_yc_1', claimOnly: true }]);

  // Action 2: Phản hồi 2 chiều (publicReply vs internalNote)
  host.querySelector('[data-req-id="req_tt_1"] [data-req-action="reply"]').click();
  await tick(30);
  const replyModal = host.querySelector('[data-ctv-reply-modal="1"]');
  assert.ok(replyModal, '2-way Reply Modal must open');
  assert.match(replyModal.textContent, /Phản hồi gửi CTV/);
  assert.match(replyModal.textContent, /Ghi chú nội bộ \(CTV không thấy\)/);
  replyModal.querySelector('[data-reply-field="publicReply"]').value = 'Đã cập nhật giá 2027 cho chị ạ.';
  replyModal.querySelector('[data-reply-field="internalNote"]').value = 'Check lại NET với KS vào thứ 2.';
  replyModal.querySelector('[data-reply-field="markDone"]').checked = false;
  replyModal.querySelector('form').dispatchEvent(new win.Event('submit', { cancelable: true }));
  await tick(40);
  assert.deepEqual(replyCalls, [{
    requestId: 'req_tt_1',
    publicReply: 'Đã cập nhật giá 2027 cho chị ạ.',
    internalNote: 'Check lại NET với KS vào thứ 2.',
    markDone: false
  }]);
  assert.equal(host.querySelector('[data-ctv-reply-modal="1"]'), null, 'Reply modal must close after submit');

  // Action 3: Tạo booking with strict inFlight double-click lock
  const convertBtn = host.querySelector('[data-req-id="req_yc_1"] [data-req-action="convert"]');
  assert.ok(convertBtn, 'YC request must have Tạo booking button');
  convertBtn.click();
  convertBtn.click(); // rapid double-click while inFlight!
  assert.equal(convertBtn.disabled, true, 'Button must be disabled immediately while inFlight');
  await tick(20);
  assert.equal(convertCalls, 1, 'inFlight lock MUST prevent double-click from calling convertCtvRequestToBooking twice');

  resolveConvert();
  await tick(50);

  // Switch to 'all' to verify both booked items show disabled button + Đã tạo TIMESBK badge
  host.querySelector('[data-req-status="all"]').click();
  await tick(50);
  const bookedBadge1 = host.querySelector('[data-req-id="req_yc_1"] [data-req-linked-booking="TIMESBK0099"]');
  assert.ok(bookedBadge1, 'Converted request must display Đã tạo TIMESBK0099 badge');
  const convertBtnAfter = host.querySelector('[data-req-id="req_yc_1"] [data-req-action="convert"]');
  assert.equal(convertBtnAfter.disabled, true, 'Tạo booking button MUST stay disabled once linkedOrderCode exists');
  assert.match(convertBtnAfter.textContent, /Đã tạo TIMESBK0099/);
}));

test('v6.8.37 [4/7] Tab 3 (Mã giới thiệu): removes bulky inline form, opens + Tạo mã riêng modal and creates personal invite code', withDom(async (win, doc) => {
  const { renderDesignStudio } = await importEsm('src', 'views', 'DesignStudio.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const savedInvites = [];
  const existingInvites = [
    { code: 'VIP2026', active: true, usedCount: 2, maxUses: 10, assignedSalesEmail: 'sales01@timestravel.vn', note: 'Đối tác Đà Nẵng' }
  ];

  renderDesignStudio(host, {
    initialTab: 'ctv_orders',
    initialSubTab: 'referral_codes',
    singleTabMode: true,
    isSuperAdmin: true,
    permissions: { approve_ctv: true, manage_requests: true },
    adminEmail: 'book.timestravel@gmail.com',
    siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} },
    hotels: [],
    getAdminToken: async () => 'tok-admin',
    firestore: {
      listCtvAccounts: async () => [],
      listCtvInviteCodes: async () => existingInvites,
      listAdmins: async () => [],
      saveCtvInviteCode: async (payload) => {
        savedInvites.push(payload);
        return { ...payload, usedCount: 0 };
      }
    },
    opsClient: {
      listUnifiedCtvRequests: async () => ({ items: [], counts: { actionableCount: 0, unassignedCount: 0, overdue30mCount: 0, ycCount: 0, ttCount: 0, totalCount: 0 } })
    },
    onCopy: () => {},
    onUpdated: () => {}
  });
  await tick(60);

  // Must NOT render bulky inline create form before clicking '+ Tạo mã riêng'
  assert.equal(host.querySelector('[data-ds-form="create-invite"]'), null, 'Inline create-invite form must be removed in favor of modal');
  assert.equal(host.querySelector('[data-invite-create-modal="1"]'), null, 'Modal must stay closed initially');

  // Open '+ Tạo mã riêng' modal
  const openBtn = host.querySelector('[data-invite-open-modal="1"]');
  assert.ok(openBtn, 'Must render + Tạo mã riêng button');
  assert.match(openBtn.textContent, /\+ Tạo mã riêng/);
  openBtn.click();
  await tick(30);

  const modal = host.querySelector('[data-invite-create-modal="1"]');
  assert.ok(modal, 'Clicking + Tạo mã riêng must open [data-invite-create-modal="1"]');
  modal.querySelector('[data-invite-field="code"]').value = 'LINHVIP2027';
  modal.querySelector('[data-invite-field="maxUses"]').value = '25';
  modal.querySelector('[data-invite-field="note"]').value = 'CTV Miền Trung';
  modal.querySelector('form[data-ds-form="create-invite"]').dispatchEvent(new win.Event('submit', { cancelable: true }));
  await tick(50);

  assert.equal(savedInvites.length, 1);
  assert.equal(savedInvites[0].code, 'LINHVIP2027');
  assert.equal(savedInvites[0].maxUses, 25);
  assert.equal(host.querySelector('[data-invite-create-modal="1"]'), null, 'Modal must close after successful submit');
  assert.ok(host.querySelector('tr[data-invite-code="LINHVIP2027"]'), 'Newly created invite code must appear in table');
}));

test('v6.8.37 [5/7] 2-Entry Sales Parity (#9.4): SalesDashboard & prompt4.js share unified counts.actionableCount and badge selector', withDom(async (win, doc) => {
  const { renderSalesDashboard, extractUnifiedActionableCount } = await importEsm('src', 'views', 'SalesDashboard.js');

  assert.equal(extractUnifiedActionableCount({ counts: { actionableCount: 7 } }), 7);
  assert.equal(extractUnifiedActionableCount({ unifiedCtvRequests: { counts: { actionableCount: 4 } } }), 4);

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  let openedArgs = null;

  renderSalesDashboard(host, {
    data: { role: 'sales', requests: [], tickets: [], people: [], notifications: [] },
    actions: {
      opsClient: {
        listUnifiedCtvRequests: async () => ({
          items: [{ requestId: 'r1', requestCode: 'YC000001', hotelName: 'Melia', status: 'Mới nhận' }],
          counts: { actionableCount: 5, unassignedCount: 2, overdue30mCount: 1, ycCount: 4, ttCount: 1, totalCount: 5 }
        })
      },
      openUnifiedCtvRequests: (args) => { openedArgs = args; }
    }
  });
  await tick(50);

  const badge = host.querySelector('[data-sales-ctv-req-badge="1"]');
  assert.ok(badge, 'SalesDashboard must render [data-sales-ctv-req-badge="1"]');
  assert.equal(badge.hidden, false);
  assert.equal(badge.textContent, '5');

  // Clicking Yêu cầu CTV entry opens unified actionable queue
  host.querySelector('[data-sales-open-unified-requests="1"]').click();
  await tick(20);
  assert.equal(openedArgs?.statusFilter, 'actionable');
  assert.equal(openedArgs?.counts?.actionableCount, 5);

  // Sync event from Cổng CTV menu updates SalesDashboard badge live
  win.dispatchEvent(new win.CustomEvent('tt-ctv-requests-count-sync', {
    detail: { counts: { actionableCount: 9 }, source: 'ctv_portal_menu' }
  }));
  assert.equal(badge.textContent, '9');

  // Verify prompt4.js wiring for 2-entry parity, fullpage class & opsClient handoff
  const p4 = read('assets/prompt4.js');
  assert.match(p4, /data-sales-ctv-req-badge/);
  assert.match(p4, /listUnifiedCtvRequests\(\{statusFilter:'actionable'\}\)/);
  assert.match(p4, /tt-ctv-orders-fullpage/);
  assert.match(p4, /opsClient:cachedPortalOpsClient/);
  assert.match(p4, /getOpsClient:getPortalOpsClient/);
}));

test('v6.8.37 [6/7] CSS (.tt-ctv3-*): enforces 1-page full layout, Mobile <= 767px stacked cards zero horizontal overflow & preserves .tt-stopv2-* intact', () => {
  const css = read('assets/prompt4.css');
  const ctvStart = css.indexOf('/* ===== v6.8.37 (#9): 1-Page Full 3-Tab CTV & Orders Workspace (.tt-ctv3-*) ===== */');
  const stopStart = css.indexOf('/* #12 Stop Sales Compact Banner (.tt-stopv2-*) */');
  assert.ok(ctvStart >= 0, '.tt-ctv3-* CSS block must exist');
  assert.ok(stopStart > ctvStart, '.tt-ctv3-* block must precede .tt-stopv2-* so Stop Sales CSS block stays isolated and untouched');

  const ctvBlock = css.slice(ctvStart, stopStart);
  assert.match(ctvBlock, /\.tt-floating-ws-modal\.tt-ctv-orders-fullpage\{[^}]*width:\s*min\(1380px,\s*98vw\)/s);
  assert.match(ctvBlock, /\.tt-ctv3-page\{[^}]*overflow-x:\s*hidden/s);
  assert.match(ctvBlock, /\.tt-ctv3-page\{[^}]*max-width:\s*100%/s);
  assert.match(ctvBlock, /\.tt-ctv3-page\{[^}]*box-sizing:\s*border-box/s);

  const mobileMatch = ctvBlock.match(/@media\s*\(max-width:\s*767px\)\s*\{([\s\S]*)$/);
  assert.ok(mobileMatch, 'Must declare @media (max-width: 767px) stacked mobile card rules');
  const mob = mobileMatch[1];
  assert.match(mob, /overflow-x:\s*hidden/);
  assert.match(mob, /max-width:\s*100%/);
  assert.match(mob, /box-sizing:\s*border-box/);
  assert.match(mob, /\.tt-ctv3-table thead\{[^}]*display:\s*none/s, 'Mobile must stack table rows into cards by hiding thead');
  assert.match(mob, /\.tt-ctv3-table td::before\{[^}]*content:\s*attr\(data-label\)/s, 'Mobile stacked cards must show field labels via data-label');
});

test('v6.8.37 [7/7] Hygiene: ZERO Unicode Emoji across all owned Batch 3 UI files', () => {
  const ownedFiles = [
    'src/views/DesignStudio.js',
    'src/views/SalesDashboard.js',
    'assets/prompt4.js',
    'assets/prompt4.css',
    'tests/v6837_ui_ctv_orders_3tabs.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const content = read(rel);
    const hit = content.match(EMOJI_RE);
    assert.equal(hit, null, `Found forbidden Unicode Emoji in ${rel}: ${hit ? hit[0] : ''}`);
  }
});
