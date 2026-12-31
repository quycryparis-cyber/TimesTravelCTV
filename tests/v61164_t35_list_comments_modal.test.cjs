'use strict';

/**
 * Times Travel CTV v6.11.64 (w1-comments-modal-v64)
 * Covers 1:1 Approved Mockups 04 (Desktop centered modal) & 05 (Mobile bottom-sheet):
 *   - TC01: Pure helpers (ascending sort, VN date grouping Hôm nay / Hôm qua / DD/MM/YYYY, HH:mm, author+role formatting, self detection)
 *   - TC02: KTTH Desktop (1366x768) opens modal in-place (0 nav), strictly minimalist header (no guest/service/money/helper text),
 *           renders oldest->newest with date groups & self/other styling, sends comment via button & Enter, updates row badge in-place,
 *           preserves scrollTop & closes cleanly via ×
 *   - TC03: KTTH Mobile (390x844) opens bottom-sheet with drag pill, supports getOrderComments / 2-arg addOrderComment / _request fallback,
 *           updates mobile badge in-place, closes cleanly via Escape
 *   - TC04: Sales Approved Desktop & Mobile open modal in-place (0 nav), preserve Sales 7-col layout, close via backdrop click & destroy()
 *   - TC05: Responsive CSS contract (Desktop >=768px & Mobile <768px + exact colors) & Hygiene (ZERO Unicode Emoji, ZERO External CDN)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'src/views/ops/OpsOrderListView.js',
  'tests/v61164_t35_list_comments_modal.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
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

function sampleOrdersForComments() {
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
      guestRepName: 'Nguyễn Minh An',
      customerSource: 'company',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesStaffId: 'NV011',
      salesEmail: 'minh@timestravel.vn',
      salesName: 'Minh',
      totalReceivable: 15800000,
      actualReceived: 10000000,
      remainingReceivable: 5800000,
      totalPayable: 15000000,
      actualPaid: 0,
      orderProfit: 800000,
      commissionStatus: 'pending',
      commentsCount: 0,
      unreadCommentsCount: 0
    },
    {
      orderCode: 'TIMESDVL1001',
      orderName: 'Dịch vụ lẻ đặc biệt VIP',
      primaryServiceName: 'Dịch vụ lẻ đặc biệt VIP',
      orderType: 'RETAIL',
      status: 'confirmed',
      bookedDate: '2026-12-27',
      checkIn: '2026-12-27',
      checkOut: '2026-12-27',
      guestRepName: 'Khách lẻ Đăng 0909888777',
      customerSource: 'company',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesStaffId: 'NV011',
      salesEmail: 'minh@timestravel.vn',
      salesName: 'Minh',
      totalReceivable: 2500000,
      actualReceived: 0,
      remainingReceivable: 2500000,
      totalPayable: 2000000,
      actualPaid: 0,
      orderProfit: 500000,
      commissionStatus: 'pending',
      commentsCount: 3,
      unreadCommentsCount: 1,
      hasUnreadComments: true
    }
  ];
}

function makeRelativeIso(daysAgo, vnHour, vnMinute) {
  const nowVn = new Date(Date.now() + 7 * 3600_000);
  const utcMs = Date.UTC(
    nowVn.getUTCFullYear(),
    nowVn.getUTCMonth(),
    nowVn.getUTCDate() - daysAgo,
    vnHour - 7,
    vnMinute,
    0,
    0
  );
  return new Date(utcMs).toISOString();
}

// ============================================================================
// TC01: Pure Comment Formatting & Sorting Helpers
// ============================================================================

test('TC01: Pure helpers sort oldest->newest, group dates in VN UTC+7, format HH:mm & author+role cleanly', async () => {
  const mod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  // Fixed VN reference time: 2026-12-31 08:00 VN = 2026-12-31T01:00:00Z
  const refNowMs = Date.parse('2026-12-31T01:00:00.000Z');
  assert.equal(mod.formatOrderCommentDateGroupLabel('2026-12-31T00:58:00.000Z', refNowMs), 'Hôm nay, 31/12');
  assert.equal(mod.formatOrderCommentDateGroupLabel('2026-12-30T09:30:00.000Z', refNowMs), 'Hôm qua, 30/12');
  assert.equal(mod.formatOrderCommentDateGroupLabel('2026-12-25T05:15:00.000Z', refNowMs), '25/12/2026');

  assert.equal(mod.formatOrderCommentTimeHHmm('2026-12-30T09:30:00.000Z'), '16:30');
  assert.equal(mod.formatOrderCommentTimeHHmm('2026-12-31T00:58:00.000Z'), '07:58');

  const unsorted = [
    { commentId: 'c3', createdAt: '2026-12-31T00:58:00.000Z', body: 'Mới nhất' },
    { commentId: 'c1', createdAt: '2026-12-30T09:30:00.000Z', body: 'Cũ nhất' },
    { commentId: 'c2', createdAt: '2026-12-30T09:42:00.000Z', body: 'Ở giữa' }
  ];
  assert.deepEqual(
    mod.sortOrderCommentsAsc(unsorted).map((c) => c.commentId),
    ['c1', 'c2', 'c3']
  );

  assert.equal(mod.formatOrderCommentAuthorLabel({ authorName: 'Lan Anh', authorRole: 'accountant_general' }), 'Lan Anh \u00b7 Kế toán');
  assert.equal(mod.formatOrderCommentAuthorLabel({ authorName: 'Sales \u00b7 Minh', authorRole: 'sales' }), 'Sales \u00b7 Minh');
  assert.equal(mod.formatOrderCommentAuthorLabel({ authorName: 'Lan Anh (Kế toán Pilot)', authorRole: 'accountant_general' }), 'Lan Anh (Kế toán Pilot)');
  assert.equal(mod.formatOrderCommentAuthorLabel({ authorName: 'Minh', authorRole: 'sales' }), 'Minh \u00b7 Sales');

  assert.equal(
    mod.isOrderCommentFromSelf({ authorEmail: 'KTTH@timestravel.vn' }, { email: 'ktth@timestravel.vn' }),
    true
  );
  assert.equal(
    mod.isOrderCommentFromSelf({ authorEmail: 'minh@timestravel.vn' }, { email: 'ktth@timestravel.vn' }),
    false
  );
  assert.equal(
    mod.isOrderCommentFromSelf({ commentType: 'system_diff', authorEmail: 'ktth@timestravel.vn' }, { email: 'ktth@timestravel.vn' }),
    false
  );
});

// ============================================================================
// TC02: KTTH Desktop Centered Modal (Ảnh 04) — 0 Nav, Minimalist, Send & Badge Sync
// ============================================================================

test('TC02: KTTH Desktop clicking Bình luận opens centered modal in-place (0 nav), strictly minimalist, sends & updates row count', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  let navCalls = 0;
  const listCommentCalls = [];
  const addCommentCalls = [];
  const storedComments = [
    // Intentionally out-of-order to verify strict oldest -> newest sorting
    {
      commentId: 'cmt_3',
      orderCode: 'TIMESDVL1001',
      authorEmail: 'minh@timestravel.vn',
      authorName: 'Sales \u00b7 Minh',
      authorRole: 'sales',
      body: 'Dạ em đã kiểm tra xong rồi ạ.',
      createdAt: makeRelativeIso(0, 7, 58)
    },
    {
      commentId: 'cmt_1',
      orderCode: 'TIMESDVL1001',
      authorEmail: 'minh@timestravel.vn',
      authorName: 'Sales \u00b7 Minh',
      authorRole: 'sales',
      body: 'Em đã bổ sung thông tin dịch vụ.',
      createdAt: makeRelativeIso(1, 16, 30)
    },
    {
      commentId: 'cmt_2',
      orderCode: 'TIMESDVL1001',
      authorEmail: 'ktth@timestravel.vn',
      authorName: 'Lan Anh',
      authorRole: 'accountant_general',
      body: 'Em kiểm tra lại số tiền giúp chị nhé.',
      createdAt: makeRelativeIso(1, 16, 42)
    }
  ];

  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ktth@timestravel.vn',
      name: 'Lan Anh',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isGeneralAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true,
      canLockOrder: true
    },
    navigate: () => { navCalls += 1; },
    onOpenOrderDetail: () => { navCalls += 1; },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersForComments() }),
      listOrderComments: async (orderCode) => {
        listCommentCalls.push(orderCode);
        return { ok: true, comments: [...storedComments], unreadCount: 1 };
      },
      addOrderComment: async (payload = {}) => {
        addCommentCalls.push(payload);
        const created = {
          commentId: `cmt_${storedComments.length + 1}`,
          orderCode: payload.orderCode,
          authorEmail: 'ktth@timestravel.vn',
          authorName: 'Lan Anh',
          authorRole: 'accountant_general',
          body: payload.body,
          createdAt: makeRelativeIso(0, 7, 59 + addCommentCalls.length)
        };
        storedComments.push(created);
        return { ok: true, comment: created };
      },
      markOpsNotificationsRead: async () => ({ ok: true }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Simulate user scrolled down to row 2
  env.doc.documentElement.scrollTop = 240;
  const row2 = env.host.querySelector('table.tt-ol-table-ktth-t35 tbody tr[data-order-code="TIMESDVL1001"]');
  const cmtBtn = row2.querySelector('button[data-action="open-order-comments"]');
  assert.ok(cmtBtn, 'KTTH row has Bình luận button');
  assert.equal(cmtBtn.querySelector('[data-comment-badge="true"]').textContent.trim(), '3');

  cmtBtn.click();
  await tick(60);

  assert.equal(navCalls, 0, 'Clicking Bình luận MUST NOT navigate to Order Detail');
  assert.deepEqual(listCommentCalls, ['TIMESDVL1001']);

  const modal = env.doc.querySelector('[data-order-comments-modal="true"]');
  assert.ok(modal, 'Comments modal opened in place');
  assert.equal(modal.getAttribute('data-modal-layout'), 'desktop-modal');
  const dialog = modal.querySelector('[role="dialog"][aria-modal="true"]');
  assert.ok(dialog, 'Dialog has role=dialog & aria-modal=true');

  // Strict minimalism check: ONLY title "Bình luận" + order code "TIMESDVL1001"
  assert.equal(dialog.querySelector('.tt-ol-cmt-title').textContent.trim(), 'Bình luận');
  assert.equal(dialog.querySelector('[data-comments-order-code="true"]').textContent.trim(), 'TIMESDVL1001');
  const modalText = dialog.textContent || '';
  assert.equal(modalText.includes('Khách lẻ Đăng'), false, 'MUST NOT leak customer name');
  assert.equal(modalText.includes('Dịch vụ lẻ đặc biệt VIP'), false, 'MUST NOT leak service name');
  assert.equal(modalText.includes('2.500.000'), false, 'MUST NOT leak money amounts');
  assert.equal(modalText.includes('Đánh dấu Cần sửa'), false, 'MUST NOT include workflow clutter');
  assert.equal(dialog.querySelector('[data-comments-foot-note="true"]').textContent.trim(), 'Trao đổi nội bộ');

  // Verify date groups & oldest->newest ordering + self/other alignment
  const dateSeps = Array.from(dialog.querySelectorAll('[data-comments-date-group]')).map((n) => n.textContent.trim());
  assert.equal(dateSeps.length, 2);
  assert.ok(dateSeps[0].startsWith('Hôm qua, '));
  assert.ok(dateSeps[1].startsWith('Hôm nay, '));

  const items = Array.from(dialog.querySelectorAll('[data-comment-item="true"]'));
  assert.equal(items.length, 3);
  assert.deepEqual(
    items.map((el) => el.querySelector('[data-comment-body="true"]').textContent.trim()),
    [
      'Em đã bổ sung thông tin dịch vụ.',
      'Em kiểm tra lại số tiền giúp chị nhé.',
      'Dạ em đã kiểm tra xong rồi ạ.'
    ]
  );
  assert.deepEqual(
    items.map((el) => el.getAttribute('data-comment-side')),
    ['other', 'self', 'other']
  );
  assert.equal(items[1].querySelector('[data-comment-author="true"]').textContent.trim(), 'Lan Anh \u00b7 Kế toán');
  assert.equal(items[0].querySelector('[data-comment-time="true"]').textContent.trim(), '16:30');
  assert.equal(items[1].querySelector('[data-comment-time="true"]').textContent.trim(), '16:42');
  assert.equal(items[2].querySelector('[data-comment-time="true"]').textContent.trim(), '07:58');

  // Send a new comment via Gửi button -> updates feed, clears input, updates row badge to 4 in place
  const input = dialog.querySelector('[data-field="order-comment-input"]');
  const sendBtn = dialog.querySelector('[data-action="send-order-comment"]');
  assert.equal(input.placeholder, 'Nhập bình luận...');
  assert.equal(sendBtn.textContent.trim(), 'Gửi');

  input.value = 'Chị nhận được rồi nhé.';
  sendBtn.click();
  await tick(60);

  assert.equal(addCommentCalls.length, 1);
  assert.deepEqual(addCommentCalls[0], { orderCode: 'TIMESDVL1001', body: 'Chị nhận được rồi nhé.' });
  assert.equal(input.value, '', 'Input cleared after send');
  const itemsAfterSend = Array.from(dialog.querySelectorAll('[data-comment-item="true"]'));
  assert.equal(itemsAfterSend.length, 4);
  assert.equal(itemsAfterSend[3].querySelector('[data-comment-body="true"]').textContent.trim(), 'Chị nhận được rồi nhé.');
  assert.equal(itemsAfterSend[3].getAttribute('data-comment-side'), 'self');

  // Background row badge updated immediately WITHOUT re-creating the button element!
  assert.equal(cmtBtn.isConnected, true, 'Trigger button stays connected in DOM (no full list reload)');
  assert.equal(cmtBtn.querySelector('[data-comment-badge="true"]').textContent.trim(), '4');

  // Send second comment via Enter key -> badge becomes 5
  input.value = 'Cảm ơn em nhiều.';
  input.dispatchEvent(new env.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(60);
  assert.equal(addCommentCalls.length, 2);
  assert.equal(cmtBtn.querySelector('[data-comment-badge="true"]').textContent.trim(), '5');

  // Close via × -> removes modal, preserves scroll position & row stays intact
  dialog.querySelector('[data-action="close-order-comments"]').click();
  await tick(20);
  assert.equal(env.doc.querySelector('[data-order-comments-modal="true"]'), null, 'Modal closed cleanly via ×');
  assert.equal(navCalls, 0);
  assert.equal(env.doc.documentElement.scrollTop, 240, 'Scroll position preserved on close');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: KTTH Mobile Bottom-Sheet (Ảnh 05) + Fallback APIs + Escape Close
// ============================================================================

test('TC03: KTTH Mobile renders bottom-sheet with drag pill, supports getOrderComments & 2-arg addOrderComment, closes on Escape', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  let navCalls = 0;
  const getCalls = [];
  const addCalls = [];
  const env = makeDomEnv(390, 844);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ktth@timestravel.vn',
      name: 'Lan Anh',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isGeneralAccountant: true,
      isAccountant: true
    },
    navigate: () => { navCalls += 1; },
    onOpenOrderDetail: () => { navCalls += 1; },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersForComments() }),
      getOrderComments: async (orderCode) => {
        getCalls.push(orderCode);
        return {
          ok: true,
          comments: [
            {
              commentId: 'm1',
              orderCode,
              authorEmail: 'minh@timestravel.vn',
              authorName: 'Sales \u00b7 Minh',
              body: 'Em gửi lại thông tin nhé.',
              createdAt: makeRelativeIso(0, 8, 10)
            }
          ]
        };
      },
      addOrderComment: async (orderCode, content) => {
        addCalls.push([orderCode, content]);
        return {
          ok: true,
          comment: {
            commentId: 'm2',
            orderCode,
            authorEmail: 'ktth@timestravel.vn',
            authorName: 'Lan Anh',
            authorRole: 'accountant_general',
            body: content,
            createdAt: makeRelativeIso(0, 8, 12)
          }
        };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const card1 = env.host.querySelector('.tt-ol-card.is-ktth-t35[data-order-code="TIMESBK0127"]');
  const mobCmtBtn = card1.querySelector('button[data-action="open-order-comments"]');
  assert.ok(mobCmtBtn);
  assert.equal(mobCmtBtn.querySelector('[data-comment-badge="true"]'), null, 'Starts with 0 comments');

  mobCmtBtn.click();
  await tick(60);

  assert.equal(navCalls, 0);
  assert.deepEqual(getCalls, ['TIMESBK0127']);
  const modal = env.doc.querySelector('[data-order-comments-modal="true"]');
  assert.ok(modal);
  assert.equal(modal.getAttribute('data-modal-layout'), 'mobile-sheet');
  assert.equal(modal.classList.contains('is-mobile-sheet'), true);
  assert.ok(modal.querySelector('[data-comments-drag-pill="true"]'), 'Mobile bottom-sheet has drag pill');

  const input = modal.querySelector('[data-field="order-comment-input"]');
  input.value = 'Ok em nhé';
  modal.querySelector('[data-action="send-order-comment"]').click();
  await tick(60);

  assert.deepEqual(addCalls, [['TIMESBK0127', 'Ok em nhé']]);
  assert.equal(mobCmtBtn.querySelector('[data-comment-badge="true"]').textContent.trim(), '2');

  // Escape closes cleanly and keeps background card list intact
  env.doc.dispatchEvent(new env.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick(20);
  assert.equal(env.doc.querySelector('[data-order-comments-modal="true"]'), null, 'Escape closes modal');
  assert.ok(env.host.querySelector('.tt-ol-card.is-ktth-t35[data-order-code="TIMESBK0127"]'), 'List intact after Escape');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: Sales Approved Mode (Desktop + Mobile) — 0 Nav, 0 Layout Change, Backdrop & Destroy Cleanup
// ============================================================================

test('TC04: Sales Approved Desktop & Mobile open comments modal in-place (0 nav), preserve 7 cols, close on backdrop & destroy', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  let navCalls = 0;
  const reqCalls = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'minh@timestravel.vn',
      name: 'Minh',
      staffId: 'NV011',
      staffRole: 'sales',
      isSales: true
    },
    navigate: () => { navCalls += 1; },
    onOpenOrderDetail: () => { navCalls += 1; },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersForComments() }),
      _request: async (url, opts) => {
        reqCalls.push({ url, body: opts?.body });
        if (opts?.body?.action === 'list') {
          return {
            ok: true,
            comments: [
              {
                commentId: 's1',
                orderCode: opts.body.orderCode,
                authorEmail: 'ktth@timestravel.vn',
                authorName: 'Lan Anh',
                authorRole: 'accountant_general',
                body: 'Kiểm tra lại mã đặt phòng giúp chị.',
                createdAt: makeRelativeIso(0, 9, 15)
              }
            ]
          };
        }
        if (opts?.body?.action === 'add') {
          return {
            ok: true,
            comment: {
              commentId: 's2',
              orderCode: opts.body.orderCode,
              authorEmail: 'minh@timestravel.vn',
              authorName: 'Minh',
              authorRole: 'sales',
              body: opts.body.body,
              createdAt: makeRelativeIso(0, 9, 20)
            }
          };
        }
        return { ok: true };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Verify Sales Desktop 7-column approved layout is 100% untouched
  const table = env.host.querySelector('table.tt-ol-table');
  const ths = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(ths, ['Mã đơn / Dịch vụ', 'CI \u2013 CO / CODE', 'Thu khách', 'Tổng phải chi', 'Lợi nhuận', 'Trạng thái / Thao tác', '']);

  // Click Desktop Sales Bình luận link on TIMESDVL1001
  const deskRow = table.querySelector('tbody tr[data-order-code="TIMESDVL1001"]');
  const deskCmtBtn = deskRow.querySelector('button[data-action="open-order-comments"]');
  assert.ok(deskCmtBtn);
  deskCmtBtn.click();
  await tick(60);

  assert.equal(navCalls, 0);
  assert.equal(reqCalls[0].url, '/api/ops-comments');
  assert.deepEqual(reqCalls[0].body, { action: 'list', orderCode: 'TIMESDVL1001' });

  const modal = env.doc.querySelector('[data-order-comments-modal="true"]');
  assert.ok(modal);
  modal.querySelector('[data-field="order-comment-input"]').value = 'Em đã gửi code rồi chị ơi.';
  modal.querySelector('[data-action="send-order-comment"]').click();
  await tick(60);

  assert.equal(reqCalls[1].body.action, 'add');
  assert.equal(reqCalls[1].body.body, 'Em đã gửi code rồi chị ơi.');
  assert.equal(deskCmtBtn.querySelector('[data-comment-badge="true"]').textContent.trim(), '2');

  // Click outside on backdrop -> closes cleanly
  modal.click();
  await tick(20);
  assert.equal(env.doc.querySelector('[data-order-comments-modal="true"]'), null, 'Clicking backdrop closes modal');

  // Click Mobile Sales pill -> opens modal, then handle.destroy() cleans it up completely
  const mobCard = env.host.querySelector('.tt-ol-card[data-order-code="TIMESDVL1001"]');
  const mobPill = mobCard.querySelector('button[data-action="open-order-comments"]');
  assert.ok(mobPill);
  mobPill.click();
  await tick(50);
  assert.ok(env.doc.querySelector('[data-order-comments-modal="true"]'));
  assert.equal(navCalls, 0);

  handle.destroy();
  assert.equal(env.doc.querySelector('[data-order-comments-modal="true"]'), null, 'destroy() removes open comments modal');
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC05: Responsive CSS Contract & Zero Emoji / Zero CDN Hygiene
// ============================================================================

test('TC05: Modal CSS matches Ảnh 04/05 specs & owned files have ZERO Unicode Emoji and ZERO External CDN', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: { email: 'ktth@timestravel.vn', staffRole: 'accountant_general', isGeneralAccountant: true },
    client: {
      listOrders: async () => ({ ok: true, orders: [] }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(40);

  const styleEl = env.doc.getElementById('tt-ol-v61164-comments-modal-style');
  assert.ok(styleEl, 'Dedicated comments modal style element injected');
  const css = styleEl.textContent || '';
  assert.ok(css.includes('max-width:560px'), 'Desktop max-width 560px');
  assert.ok(css.includes('max-height:82vh'), 'Desktop max-height 82vh');
  assert.ok(css.includes('border-radius:18px'), 'Desktop border-radius 18px');
  assert.ok(css.includes('rgba(15,23,42,0.45)'), 'Backdrop rgba(15,23,42,0.45)');
  assert.ok(css.includes('@media (max-width:767.98px)'), 'Mobile <768px media query');
  assert.ok(css.includes('max-height:86vh'), 'Mobile max-height 86vh');
  assert.ok(css.includes('border-radius:20px 20px 0 0'), 'Mobile bottom-sheet top radius 20px');
  assert.ok(css.includes('width:44px;height:4px;border-radius:999px;background:#CBD5E1'), 'Mobile drag pill');
  assert.ok(css.includes('#134E3A'), 'Forest green header & other author color');
  assert.ok(css.includes('#64748B'), 'Slate order code & time color');
  assert.ok(css.includes('#9B1D3D'), 'Burgundy self author & Gửi button color');
  assert.ok(css.includes('#E6F4EC'), 'Mint green self bubble background');
  assert.ok(css.includes('#F3F4F6'), 'Soft gray other bubble background');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();

  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
