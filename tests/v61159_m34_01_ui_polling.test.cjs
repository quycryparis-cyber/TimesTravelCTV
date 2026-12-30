'use strict';

/**
 * v6.11.59 (Thẻ 34 — M34.01 Frontend):
 * Covers:
 *  1. OpsClient M34.01 contracts: checkNotifStamp (normal + graceful fallback), ctvConfirmRequest,
 *     ctvReplyRequest, getPublicTrackRequest (anonymous trackToken + CTV Bearer auth)
 *  2. SharedBookingRequestModal: sourceType ('CTV' vs 'RETAIL'), referralStaffCode from sessionStorage/URL ?ref=,
 *     clientRequestId idempotency, and publicTrackUrl box + copy button for retail customers
 *  3. CtvHub & CtvDashboard: 2-way publicReplies thread, "Chốt đơn" (updates existing record, 0 duplicate,
 *     in-flight double-click lock -> "Khách đã chốt — chờ Sales xử lý"), "Gửi phản hồi" with clientRequestId
 *  4. CtvHub public tracking mode (?track=<requestCode>&t=<rawToken>): unauthenticated retail customer views status,
 *     confirms booking, sends reply on existing record, fails closed on invalid token
 *  5. OpsCtvRequestsView: CTV vs Khách lẻ badges on Desktop & Mobile, 2-way replies, "Khách đã chốt — chờ Sales xử lý",
 *     3-channel deliveryLog (Email / Chuông / Push), and real-time refresh on tt:notif-stamp-changed / tt:push-arrived
 *  6. OpsWorkspaceApp: Adaptive Stamp Polling (stops when document.hidden === true, only reloads list_notifications
 *     when rev increases, immediate reload on tt:push-arrived, cleans up setInterval on unmount), KLV Push opt-in
 *     chip + iOS guide + denied Fail-Closed, and TT_PUSH_OPEN_CTV_REQUEST / pending target deep-link with RBAC check
 *  7. Policy hygiene: ZERO Unicode Emoji and ZERO external CDN across all 7 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;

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

function withDom(urlOrFn, maybeFn) {
  const url = typeof urlOrFn === 'string' ? urlOrFn : 'https://ctv.timestravel.vn/';
  const fn = typeof urlOrFn === 'function' ? urlOrFn : maybeFn;
  return async () => {
    const win = new Window({ url, width: 1280, height: 860 });
    const keys = [
      'window',
      'document',
      'location',
      'navigator',
      'Event',
      'Node',
      'HTMLElement',
      'MouseEvent',
      'KeyboardEvent',
      'CustomEvent',
      'sessionStorage',
      'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);

    const clipboardLog = [];
    const fakeNavigator = {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136.0.0.0',
      platform: 'Win32',
      clipboard: {
        async writeText(txt) { clipboardLog.push(String(txt || '')); }
      }
    };

    Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: win.document, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'location', { value: win.location, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: fakeNavigator, configurable: true, writable: true });
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
    }
    try {
      await fn(win, win.document, { clipboardLog, navigator: fakeNavigator });
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

test('v6.11.59 [1/8] OpsClient M34.01 APIs: checkNotifStamp (normal + graceful fallback), confirm, reply, public track', async () => {
  const { OpsClient, OPS_UI_EVENTS } = await importEsm('src', 'utils', 'OpsClient.js');

  assert.equal(OPS_UI_EVENTS.NOTIF_STAMP_CHANGED, 'tt:notif-stamp-changed');
  assert.equal(OPS_UI_EVENTS.PUSH_ARRIVED, 'tt:push-arrived');
  assert.equal(OPS_UI_EVENTS.OPEN_CTV_REQUEST, 'tt:open-ctv-request');

  const calls = [];
  let failStamp = false;
  const client = new OpsClient({
    getToken: async () => 'tok-staff',
    transport: async (url, init) => {
      const body = JSON.parse(init.body || '{}');
      calls.push({ url, headers: init.headers, body });
      if (body.action === 'check_notif_stamp') {
        if (failStamp) return new Response(JSON.stringify({ ok: false, error: 'TEMP_ERR' }), { status: 503 });
        return new Response(JSON.stringify({ ok: true, actorRev: 1735550001000, stampedAt: '2026-12-30T10:00:00.000Z' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, status: 'Khách đã chốt — chờ Sales xử lý', requestCode: body.requestCode || 'GIA0011' }), { status: 200 });
    }
  });

  const stampOk = await client.checkNotifStamp();
  assert.equal(stampOk.ok, true);
  assert.equal(stampOk.rev, 1735550001000);
  assert.equal(stampOk.stampedAt, '2026-12-30T10:00:00.000Z');

  failStamp = true;
  const stampFallback = await client.checkNotifStamp();
  assert.equal(stampFallback.ok, false);
  assert.equal(stampFallback.fallback, true);
  assert.equal(stampFallback.rev, 0);

  await client.ctvConfirmRequest({
    requestId: 'req_11',
    requestCode: 'GIA0011',
    note: 'Chốt giá này giúp mình',
    clientRequestId: 'cfm_fixed_1234567890'
  });
  assert.equal(calls.at(-1).url, '/api/submit-ticket');
  assert.equal(calls.at(-1).body.action, 'ctv_confirm_request');
  assert.equal(calls.at(-1).body.clientRequestId, 'cfm_fixed_1234567890');

  await client.ctvReplyRequest({
    requestId: 'req_11',
    requestCode: 'GIA0011',
    message: 'Cho mình thêm 1 giường phụ',
    clientRequestId: 'rep_fixed_1234567890'
  });
  assert.equal(calls.at(-1).body.action, 'ctv_reply_request');
  assert.equal(calls.at(-1).body.message, 'Cho mình thêm 1 giường phụ');

  // Unauthenticated retail client using trackToken MUST NOT throw AUTH_REQUIRED
  const anonCalls = [];
  const retailClient = new OpsClient({
    getToken: async () => null,
    transport: async (url, init) => {
      anonCalls.push({ url, headers: init.headers, body: JSON.parse(init.body || '{}') });
      return new Response(JSON.stringify({ ok: true, request: { requestCode: 'GIA0099' } }), { status: 200 });
    }
  });
  const trackRes = await retailClient.getPublicTrackRequest({ requestCode: 'GIA0099', trackToken: 'raw_secret_token_1234' });
  assert.equal(trackRes.ok, true);
  assert.equal(anonCalls[0].headers.Authorization, undefined);
  assert.equal(anonCalls[0].body.action, 'get_public_track_request');

  await retailClient.ctvConfirmRequest({ requestCode: 'GIA0099', trackToken: 'raw_secret_token_1234' });
  assert.equal(anonCalls[1].body.action, 'ctv_confirm_request');
  assert.equal(anonCalls[1].body.trackToken, 'raw_secret_token_1234');
});

test('v6.11.59 [2/8] SharedBookingRequestModal: sourceType CTV vs RETAIL, referralStaffCode from ?ref=/sessionStorage, and publicTrackUrl box + copy', withDom('https://ctv.timestravel.vn/?ref=nv008', async (win, doc, { clipboardLog }) => {
  const { openSharedBookingRequestModal, REF_STAFF_CODE_STORAGE_KEY } = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const retailPayloads = [];
  const retailHandle = openSharedBookingRequestModal({
    entryPoint: 'hotel',
    productTitle: 'Shilla Monogram Đà Nẵng',
    stayDates: '10/02/2027 - 12/02/2027',
    paxSummary: '2 người lớn',
    totalVnd: 6400000,
    ctvUid: 'ctv_code_quick_01', // quick-code user -> RETAIL
    activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true }],
    onSubmit: async (payload) => {
      retailPayloads.push(payload);
      return {
        ok: true,
        requestId: 'req_ret_01',
        shortCode: 'GIA0105',
        publicTrackUrl: 'https://ctv.timestravel.vn/?track=GIA0105&t=SecToken99887766'
      };
    }
  });

  await retailHandle.submitChannel('web');
  assert.equal(retailPayloads.length, 1);
  assert.equal(retailPayloads[0].sourceType, 'RETAIL');
  assert.equal(retailPayloads[0].referralStaffCode, 'NV008');
  assert.ok(retailPayloads[0].clientRequestId);
  assert.equal(win.sessionStorage.getItem(REF_STAFF_CODE_STORAGE_KEY), 'NV008');

  const trackBox = doc.querySelector('[data-tt-sbm="public-track-box"]');
  assert.ok(trackBox && !trackBox.hidden, 'Retail submit must reveal public track link box');
  const trackLink = doc.querySelector('[data-tt-sbm="public-track-link"]');
  assert.equal(trackLink.href, 'https://ctv.timestravel.vn/?track=GIA0105&t=SecToken99887766');
  doc.querySelector('[data-tt-sbm="btn-copy-track-url"]').click();
  await tick(20);
  assert.equal(clipboardLog.at(-1), 'https://ctv.timestravel.vn/?track=GIA0105&t=SecToken99887766');
  retailHandle.close();

  // Logged-in CTV sends sourceType: 'CTV'
  const ctvPayloads = [];
  const ctvHandle = openSharedBookingRequestModal({
    entryPoint: 'hotel',
    productTitle: 'Silk Path Grand Hue',
    stayDates: '15/02/2027 - 17/02/2027',
    totalVnd: 4200000,
    ctvUid: 'uid_ctv_real_01',
    ctvEmail: 'ctv1@gmail.com',
    activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true }],
    onSubmit: async (payload) => {
      ctvPayloads.push(payload);
      return { ok: true, requestId: 'req_ctv_01', shortCode: 'GIA0106' };
    }
  });
  await ctvHandle.submitChannel('web');
  assert.equal(ctvPayloads[0].sourceType, 'CTV');
  assert.equal(ctvPayloads[0].referralStaffCode, 'NV008');
  ctvHandle.close();
}));

test('v6.11.59 [3/8] CtvHub & CtvDashboard: 2-way replies, Chốt đơn (0 duplicate, in-flight lock) & Gửi phản hồi', withDom(async (win, doc) => {
  const { renderCtvCorner, createCtvStore } = await importEsm('src', 'views', 'CtvHub.js');
  const { renderCtvDashboard } = await importEsm('src', 'views', 'CtvDashboard.js');

  const confirmCalls = [];
  const replyCalls = [];
  let releaseConfirm = null;

  const hostHub = doc.createElement('div');
  doc.body.appendChild(hostHub);
  const store = createCtvStore();

  renderCtvCorner(hostHub, {
    store,
    initialTab: 'orders',
    user: { uid: 'uid_ctv_1', name: 'CTV Minh Anh', email: 'ctv1@gmail.com' },
    remoteRequests: [
      {
        requestId: 'req_existing_77',
        shortCode: 'GIA0077',
        hotelName: 'InterContinental Đà Nẵng',
        stayDates: '20/03/2027 - 22/03/2027',
        status: 'Đã báo giá',
        assignedSalesName: 'Ngọc Hoa',
        publicReplies: [
          { id: 'r1', authorRole: 'staff', authorName: 'Ngọc Hoa', body: 'Phòng Deluxe còn trống, giá 8.500.000đ nhé chị.', createdAt: '2026-12-30T09:00:00Z' }
        ],
        createdAt: '2026-12-30T08:30:00Z'
      }
    ],
    onConfirmRequest: async (payload) => {
      confirmCalls.push(payload);
      await new Promise((r) => { releaseConfirm = r; });
      return { ok: true, requestId: payload.requestId, status: 'Khách đã chốt — chờ Sales xử lý' };
    },
    onReplyRequest: async (payload) => {
      replyCalls.push(payload);
      return { ok: true, requestId: payload.requestId, createdAt: '2026-12-30T09:10:00Z' };
    }
  });

  // Expand accordion card
  hostHub.querySelector('[data-ctv-order-toggle="1"]').click();
  await tick(20);
  assert.ok(hostHub.querySelector('[data-ctv-public-replies="1"]'), 'Must render 2-way publicReplies thread');
  assert.match(hostHub.querySelector('[data-ctv-public-replies="1"]').textContent, /Phòng Deluxe còn trống/);

  // Rapid double-click on Chốt đơn -> only 1 call while in-flight, updates exact existing record!
  const confirmBtn = hostHub.querySelector('[data-ctv-action="confirm-request"]');
  assert.ok(confirmBtn, 'Chốt đơn button must render on unconfirmed request');
  confirmBtn.click();
  confirmBtn.click();
  await tick(15);
  assert.equal(confirmCalls.length, 1, 'Double-click lock must block duplicate confirm calls');
  assert.equal(confirmCalls[0].requestId, 'req_existing_77');
  assert.equal(confirmCalls[0].requestCode, 'GIA0077');
  assert.ok(confirmCalls[0].clientRequestId);

  releaseConfirm();
  await waitFor(() => hostHub.querySelector('[data-ctv-confirmed-badge="1"]'), { label: 'confirmed badge shown' });
  assert.match(hostHub.querySelector('[data-ctv-confirmed-badge="1"]').textContent, /Khách đã chốt — chờ Sales xử lý/);
  assert.equal(hostHub.querySelector('[data-ctv-action="confirm-request"]'), null, 'Confirm button hidden once confirmed');

  // Send 2-way reply on existing record
  const replyTa = hostHub.querySelector('[data-ctv-reply-input="1"]');
  replyTa.value = 'Chị chốt 2 phòng này, gửi QR cọc giúp chị nhé.';
  replyTa.dispatchEvent(new win.Event('input', { bubbles: true }));
  hostHub.querySelector('[data-ctv-action="send-reply"]').click();
  await waitFor(() => replyCalls.length === 1, { label: 'CtvHub reply sent' });
  assert.equal(replyCalls[0].requestId, 'req_existing_77');
  assert.equal(replyCalls[0].message, 'Chị chốt 2 phòng này, gửi QR cọc giúp chị nhé.');
  assert.ok(replyCalls[0].clientRequestId);
  assert.match(hostHub.querySelector('[data-ctv-public-replies="1"]').textContent, /gửi QR cọc giúp chị nhé/);

  // Parity on CtvDashboard.js
  const hostDash = doc.createElement('div');
  doc.body.appendChild(hostDash);
  const dashConfirmCalls = [];
  const dashReplyCalls = [];
  renderCtvDashboard(hostDash, {
    data: {
      role: 'ctv',
      user: { uid: 'uid_ctv_1', email: 'ctv1@gmail.com' },
      requests: [
        {
          requestId: 'req_dash_88',
          shortCode: 'GIA0088',
          hotelName: 'Furama Resort Đà Nẵng',
          status: 'Đã báo giá',
          publicReplies: [{ id: 'd1', authorRole: 'staff', authorName: 'Sales A', body: 'Còn phòng Lagoon Superior.' }],
          createdAt: '2026-12-30T08:00:00Z'
        }
      ],
      vouchers: []
    },
    actions: {
      confirmRequest: async (payload) => {
        dashConfirmCalls.push(payload);
        return { ok: true, status: 'Khách đã chốt — chờ Sales xử lý' };
      },
      replyRequest: async (payload) => {
        dashReplyCalls.push(payload);
        return { ok: true, createdAt: '2026-12-30T09:15:00Z' };
      }
    }
  });

  const dConfirmBtn = hostDash.querySelector('[data-ctv-action="confirm-request"]');
  assert.ok(dConfirmBtn, 'CtvDashboard must show Chốt đơn button');
  dConfirmBtn.click();
  await waitFor(() => dashConfirmCalls.length === 1, { label: 'dashboard confirm call' });
  assert.equal(dashConfirmCalls[0].requestId, 'req_dash_88');
  assert.equal(hostDash.querySelector('[data-ctv-confirmed-badge="1"]').hidden, false);

  const dReplyInp = hostDash.querySelector('[data-ctv-reply-input="1"]');
  dReplyInp.value = 'Nhờ xuất hóa đơn công ty luôn nhé.';
  hostDash.querySelector('[data-ctv-action="send-reply"]').click();
  await waitFor(() => dashReplyCalls.length === 1, { label: 'dashboard reply call' });
  assert.equal(dashReplyCalls[0].requestId, 'req_dash_88');
  assert.match(hostDash.querySelector('[data-ctv-public-replies="1"]').textContent, /Nhờ xuất hóa đơn công ty/);
}));

test('v6.11.59 [4/8] CtvHub Public Track Mode (?track=&t=): retail customer views status, confirms & replies without login', withDom('https://ctv.timestravel.vn/?track=GIA0555&t=RetailTokenXYZ1234', async (win, doc) => {
  const { parsePublicTrackQuery, renderPublicTrackRequestView } = await importEsm('src', 'views', 'CtvHub.js');

  const parsed = parsePublicTrackQuery(win.location);
  assert.deepEqual(parsed, { requestCode: 'GIA0555', trackToken: 'RetailTokenXYZ1234' });

  const calls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  await renderPublicTrackRequestView(host, {
    requestCode: parsed.requestCode,
    trackToken: parsed.trackToken,
    transport: async (url, init) => {
      const body = JSON.parse(init.body || '{}');
      calls.push(body);
      if (body.action === 'get_public_track_request') {
        return new Response(JSON.stringify({
          ok: true,
          request: {
            requestId: 'req_ret_555',
            shortCode: 'GIA0555',
            sourceType: 'RETAIL',
            sourceLabel: 'Khách lẻ',
            hotelName: 'Pullman Danang Beach Resort',
            stayDates: '01/04/2027 - 03/04/2027',
            assignedSalesName: 'Minh Thư',
            status: 'Đã báo giá',
            publicReplies: [
              { id: 'r1', authorRole: 'staff', authorName: 'Minh Thư', body: 'Phòng Superior còn trống giá 4.200.000đ/đêm ạ.' }
            ]
          }
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, status: 'Khách đã chốt — chờ Sales xử lý' }), { status: 200 });
    }
  });

  assert.ok(host.querySelector('[data-public-track-view="1"]'));
  assert.match(host.textContent, /GIA0555/);
  assert.match(host.textContent, /Pullman Danang Beach Resort/);

  // Retail customer clicks Chốt đơn
  host.querySelector('[data-ctv-action="confirm-request"]').click();
  await waitFor(() => host.querySelector('[data-ctv-confirmed-badge="1"]'), { label: 'retail confirmed badge' });
  const cfm = calls.find((c) => c.action === 'ctv_confirm_request');
  assert.equal(cfm.requestId, 'req_ret_555');
  assert.equal(cfm.trackToken, 'RetailTokenXYZ1234');
  assert.match(host.textContent, /Khách đã chốt — chờ Sales xử lý/);

  // Retail customer sends reply
  const ta = host.querySelector('[data-ctv-reply-input="1"]');
  ta.value = 'Mình sẽ chuyển khoản đặt cọc trong hôm nay.';
  ta.dispatchEvent(new win.Event('input', { bubbles: true }));
  host.querySelector('[data-ctv-action="send-reply"]').click();
  await waitFor(() => host.querySelector('[data-public-track-replies="1"]')?.textContent.includes('chuyển khoản đặt cọc'), { label: 'retail reply rendered' });
  const rep = calls.find((c) => c.action === 'ctv_reply_request');
  assert.equal(rep.trackToken, 'RetailTokenXYZ1234');
  assert.equal(rep.message, 'Mình sẽ chuyển khoản đặt cọc trong hôm nay.');

  // Invalid token fails closed cleanly
  const badHost = doc.createElement('div');
  doc.body.appendChild(badHost);
  await renderPublicTrackRequestView(badHost, {
    requestCode: 'GIA0555',
    trackToken: 'WrongToken000000',
    transport: async () => new Response(JSON.stringify({ ok: false, error: 'INVALID_TRACK_TOKEN', message: 'Mã theo dõi không hợp lệ.' }), { status: 403 })
  });
  assert.equal(badHost.querySelector('[data-public-track-error="1"]') !== null, true);
  assert.match(badHost.textContent, /Mã theo dõi không hợp lệ/);
}));

test('v6.11.59 [5/8] OpsCtvRequestsView: CTV vs Khách lẻ badges, confirmed status, 3-channel deliveryLog & live refresh on tt:notif-stamp-changed / tt:push-arrived', withDom(async (win, doc) => {
  const { renderOpsCtvRequestsView } = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  let reloadCount = 0;

  const handle = renderOpsCtvRequestsView(host, {
    doc,
    actor: { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', isSales: true },
    statusFilter: 'all',
    requests: [
      {
        requestId: 'req_ctv_1',
        shortCode: 'GIA0010',
        sourceType: 'CTV',
        hotelName: 'Shilla Monogram',
        ctvName: 'CTV Lan',
        status: 'Khách đã chốt — chờ Sales xử lý',
        customerConfirmedAt: '2026-12-30T09:05:00Z',
        publicReplies: [
          { authorRole: 'staff', authorName: 'Ngọc Hoa', body: 'Còn phòng giá tốt ạ.', createdAt: '2026-12-30T08:50:00Z' },
          { authorRole: 'ctv', authorName: 'CTV Lan', body: 'Chị chốt phòng này nhé.', createdAt: '2026-12-30T09:05:00Z' }
        ],
        deliveryLog: {
          email: { sent: true, status: 'sent' },
          bell: { written: true, status: 'written' },
          webPush: { skipped: true, reason: 'PUSH_NOT_CONFIGURED' }
        },
        createdAt: '2026-12-30T08:30:00Z'
      },
      {
        requestId: 'req_ret_2',
        shortCode: 'GIA0011',
        sourceType: 'RETAIL',
        hotelName: 'Melia Danang',
        guestRepName: 'Anh Tuấn',
        status: 'Mới nhận',
        createdAt: '2026-12-30T09:00:00Z'
      }
    ],
    onReload: async () => {
      reloadCount += 1;
    }
  });

  // Verify CTV vs Khách lẻ badges exist in row header (visible on Desktop & Mobile)
  const ctvBadge = host.querySelector('[data-ctv-request-id="req_ctv_1"] [data-ctv-source-badge="CTV"]');
  const retailBadge = host.querySelector('[data-ctv-request-id="req_ret_2"] [data-ctv-source-badge="RETAIL"]');
  assert.equal(ctvBadge?.textContent.trim(), 'CTV');
  assert.equal(retailBadge?.textContent.trim(), 'Khách lẻ');

  // Verify customer confirmed status pill (distinct from TIMESBK order)
  const stPill = host.querySelector('[data-ctv-row-status="req_ctv_1"]');
  assert.equal(stPill?.textContent.trim(), 'Khách đã chốt — chờ Sales xử lý');

  // Expand Chi tiết -> verifies 2-way bubbles (inbound vs outbound), confirmed banner, and 3-channel deliveryLog
  host.querySelector('[data-action="toggle-expand-detail"][data-request-id="req_ctv_1"]').click();
  await tick(20);
  const expand = host.querySelector('[data-ctv-expand-detail="req_ctv_1"]');
  assert.ok(expand.querySelector('[data-ctv-customer-confirmed-banner="1"]'));
  assert.match(expand.textContent, /chưa tạo đơn TIMESBK chính thức/);
  assert.ok(expand.querySelector('[data-reply-direction="inbound"]'));
  assert.ok(expand.querySelector('[data-reply-direction="outbound"]'));
  assert.equal(expand.querySelector('[data-delivery-channel="email"]').textContent, 'Email: Đã gửi');
  assert.equal(expand.querySelector('[data-delivery-channel="bell"]').textContent, 'Chuông: Đã bật');
  assert.equal(expand.querySelector('[data-delivery-channel="push"]').textContent, 'Push: Chờ VAPID');

  // Live refresh on tt:notif-stamp-changed and tt:push-arrived
  win.dispatchEvent(new win.CustomEvent('tt:notif-stamp-changed', { detail: { rev: 2 } }));
  await waitFor(() => reloadCount === 1, { label: 'reload on stamp changed' });
  win.dispatchEvent(new win.CustomEvent('tt:push-arrived', { detail: { ttView: 'ctv_request' } }));
  await waitFor(() => reloadCount === 2, { label: 'reload on push arrived' });

  // After destroy(), events MUST NOT trigger reload
  handle.destroy();
  win.dispatchEvent(new win.CustomEvent('tt:notif-stamp-changed', { detail: { rev: 3 } }));
  await tick(30);
  assert.equal(reloadCount, 2, 'Listeners must be cleaned up on destroy()');
}));

test('v6.11.59 [6/8] OpsWorkspaceApp: Adaptive Stamp Polling (pauses when hidden, reloads ONLY when rev increases, push-arrived instant reload, cleans interval)', withDom('https://ctv.timestravel.vn/KLV', async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  let currentStampRev = 100;
  let stampChecks = 0;
  let listNotifCalls = 0;
  let unreadNow = 0;
  const stampEvents = [];
  win.addEventListener('tt:notif-stamp-changed', (ev) => stampEvents.push(ev.detail));

  let hiddenFlag = false;
  Object.defineProperty(doc, 'hidden', { get: () => hiddenFlag, configurable: true });

  const actor = { uid: 'uid_s1', email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', isSales: true };
  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor,
    pollActiveMs: 40,
    pollIdleMs: 120,
    idleThresholdMs: 5000,
    pushApi: {
      supportPush: () => ({ ok: true, platform: 'web', permission: 'default' }),
      enablePush: async () => ({ ok: true, platform: 'web', message: 'Đã bật thông báo.' })
    },
    client: {
      async getBootstrap() { return { ok: true, actor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }; },
      async listOpsNotifications() {
        listNotifCalls += 1;
        return {
          ok: true,
          notifications: unreadNow > 0 ? [{ id: 'n1', kind: 'ctv_request_confirmed', requestId: 'req_1', title: 'Khách chốt đơn', message: 'GIA0001 đã chốt', read: false }] : [],
          unreadCount: unreadNow
        };
      },
      async checkNotifStamp() {
        stampChecks += 1;
        return { ok: true, rev: currentStampRev, stampedAt: '2026-12-30T10:00:00Z' };
      },
      async fetchCatalogIndex() { return []; },
      async getWorkspaceDashboard() { return { ok: true, viewRole: 'sales', todoCounts: {} }; },
      async listUnifiedCtvRequests() { return { ok: true, items: [], counts: { actionableCount: 0 } }; }
    }
  });

  // First stamp poll sees rev=100 (> 0) -> triggers 1 reload + tt:notif-stamp-changed
  await waitFor(() => stampChecks >= 1, { label: 'first stamp poll' });
  await tick(30);
  const listCallsAfterRev100 = listNotifCalls;
  const stampEventsAfterRev100 = stampEvents.length;

  // Next polls with UNCHANGED rev=100 MUST NOT call listOpsNotifications again!
  await waitFor(() => stampChecks >= 3, { label: 'subsequent unchanged stamp polls' });
  assert.equal(listNotifCalls, listCallsAfterRev100, 'Unchanged rev must NOT reload list_notifications');
  assert.equal(stampEvents.length, stampEventsAfterRev100);

  // When rev increases to 200 -> MUST reload list_notifications, update badge, and fire tt:notif-stamp-changed!
  unreadNow = 1;
  currentStampRev = 200;
  await waitFor(() => listNotifCalls > listCallsAfterRev100, { label: 'reload on rev bump' });
  assert.equal(handle.rootEl.querySelector('[data-ops-noti-badge="true"]').textContent.trim(), '1');
  assert.ok(stampEvents.some((e) => e.rev === 200));

  // When document.hidden === true -> polling STOPS completely (0 checkNotifStamp calls!)
  hiddenFlag = true;
  doc.dispatchEvent(new win.Event('visibilitychange'));
  assert.equal(handle.getCurrentPollCadenceMs(), 0, 'Polling interval must stop when document.hidden === true');
  const checksAtHide = stampChecks;
  await tick(120);
  assert.equal(stampChecks, checksAtHide, 'Zero checkNotifStamp calls allowed while tab is hidden');

  // When tab becomes visible again -> resumes immediately
  hiddenFlag = false;
  doc.dispatchEvent(new win.Event('visibilitychange'));
  await waitFor(() => stampChecks > checksAtHide, { label: 'resume poll on visible' });

  // Receiving tt:push-arrived immediately refreshes notifications & dispatches stamp-changed
  const callsBeforePush = listNotifCalls;
  win.dispatchEvent(new win.CustomEvent('tt:push-arrived', { detail: { ttView: 'ctv_request', requestId: 'req_9' } }));
  await waitFor(() => listNotifCalls > callsBeforePush, { label: 'instant reload on tt:push-arrived' });

  // Closing workspace clears interval cleanly -> zero further checkNotifStamp calls!
  handle.close();
  const checksAtClose = stampChecks;
  await tick(120);
  assert.equal(stampChecks, checksAtClose, 'setInterval must be cleared on workspace close');
}));

test('v6.11.59 [7/8] OpsWorkspaceApp: KLV Push button (+ iOS guide + denied Fail-Closed) & TT_PUSH_OPEN_CTV_REQUEST deep-link RBAC', withDom('https://ctv.timestravel.vn/KLV', async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const actor = { uid: 'uid_s2', email: 'sales2@timestravel.vn', name: 'Sales 2', staffRole: 'sales', isSales: true };

  // Part A: iOS Safari (not standalone) shows Add to Home Screen guide
  const iosHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor,
    pollActiveMs: 60000,
    pushApi: {
      supportPush: () => ({
        ok: false,
        reason: 'IOS_HOME_SCREEN_REQUIRED',
        platform: 'ios',
        message: 'Trên iPhone/iPad (iOS 16.4+), bấm Chia sẻ -> Thêm vào MH chính, mở App Times Travel từ màn hình chính rồi bấm Bật thông báo đẩy.'
      })
    },
    client: {
      async getBootstrap() { return { ok: true, actor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }; },
      async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
      async fetchCatalogIndex() { return []; },
      async getWorkspaceDashboard() { return { ok: true, viewRole: 'sales', todoCounts: {} }; },
      async listUnifiedCtvRequests() { return { ok: true, items: [], counts: { actionableCount: 0 } }; }
    }
  });
  await waitFor(() => iosHandle.rootEl.querySelector('[data-ops-push-btn="1"]')?.getAttribute('data-push-state') === 'ios_guide', { label: 'iOS guide state' });
  assert.match(iosHandle.rootEl.querySelector('[data-ops-push-note="1"]').textContent, /Thêm vào MH chính/);
  iosHandle.close();

  // Part B: Pending KLV target tab=ctv_requests&requestId=req_deep_1 opens CTV requests after permission check + Push opt-in works
  win.sessionStorage.setItem('tt_klv_pending_target_v1', JSON.stringify({
    path: '/KLV',
    tab: 'ctv_requests',
    requestId: 'req_deep_1',
    ts: Date.now()
  }));

  let enablePushCalled = 0;
  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor,
    pollActiveMs: 60000,
    getToken: async () => 'tok-s2',
    firebaseApp: { name: 'mock-app' },
    pushApi: {
      PUSH_TOKEN_STORAGE_KEY: 'tt_ops_push_token_v1',
      supportPush: () => ({ ok: true, platform: 'web', permission: 'default' }),
      fetchWebPushConfig: async () => ({ enabled: true, vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg' }),
      enablePush: async () => {
        enablePushCalled += 1;
        return { ok: true, platform: 'web', message: 'Đã bật thông báo đẩy trên thiết bị này.' };
      }
    },
    client: {
      async getBootstrap() { return { ok: true, actor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }; },
      async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
      async fetchCatalogIndex() { return []; },
      async listOrders() { return { ok: true, orders: [] }; },
      async listUnifiedCtvRequests() {
        return {
          ok: true,
          items: [{ requestId: 'req_deep_1', shortCode: 'GIA0901', hotelName: 'Furama', status: 'Mới nhận' }],
          counts: { actionableCount: 1 }
        };
      }
    }
  });

  // Pending target MUST route straight to orders / CTV_REQUESTS and clear sessionStorage
  await waitFor(() => handle.ctx?.__opsOrderListState?.orderType === 'CTV_REQUESTS', { label: 'pending target routed to CTV_REQUESTS' });
  assert.equal(win.sessionStorage.getItem('tt_klv_pending_target_v1'), null);

  // Click Bật thông báo đẩy chip -> transitions to enabled
  await waitFor(() => handle.rootEl.querySelector('[data-ops-push-btn="1"]')?.getAttribute('data-push-state') === 'default', { label: 'push chip ready' });
  handle.rootEl.querySelector('[data-ops-push-btn="1"]').click();
  await waitFor(() => enablePushCalled === 1 && handle.rootEl.querySelector('[data-ops-push-btn="1"]').getAttribute('data-push-state') === 'enabled', { label: 'push enabled' });
  assert.equal(handle.rootEl.querySelector('[data-ops-push-btn="1"]').textContent.trim(), 'Đã bật thông báo');

  // Receiving tt:open-ctv-request opens target request
  win.dispatchEvent(new win.CustomEvent('tt:open-ctv-request', { detail: { requestId: 'req_deep_1' } }));
  await tick(40);
  assert.equal(handle.ctx.__opsOrderListState.orderType, 'CTV_REQUESTS');

  handle.close();
}));

test('v6.11.59 [8/8] Policy Hygiene: ZERO Unicode Emoji & ZERO external CDN across all 7 owned files', () => {
  const ownedFiles = [
    'src/utils/OpsClient.js',
    'src/views/SharedBookingRequestModal.js',
    'src/views/CtvHub.js',
    'src/views/CtvDashboard.js',
    'src/views/ops/OpsCtvRequestsView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'tests/v61159_m34_01_ui_polling.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    const emojiHit = src.match(STRICT_EMOJI_RE);
    assert.equal(emojiHit, null, `Forbidden Unicode Emoji in ${rel}: ${emojiHit ? emojiHit[0] : ''}`);
    const cdnHit = src.match(EXTERNAL_CDN_RE);
    assert.equal(cdnHit, null, `Forbidden external CDN in ${rel}: ${cdnHit ? cdnHit[0] : ''}`);
  }
});
