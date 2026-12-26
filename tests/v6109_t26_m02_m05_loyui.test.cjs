'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loadHappyDom, repoFileUrl, resolveRepo } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

const EXACT_CTV_MUC_E =
  'Tích điểm: đơn đủ điều kiện checkout, thanh toán đủ; Web 5–7 điểm/đêm theo hạng, ngoài Web 1 điểm/đêm. Đổi điểm: 1 điểm = 1.000đ. Dùng ưu đãi: đăng nhập đúng tài khoản, tự chọn voucher hoặc đổi điểm khi chốt dịch vụ và gửi đơn trên Web. Xem điểm/voucher trong Kho ưu đãi.';

const EXACT_SALES_MUC_E =
  'Đơn từ Web: CTV tự chọn ưu đãi, Sales nhận và kiểm tra hợp lệ. Đơn Zalo: muốn dùng ưu đãi, CTV đăng nhập Web và tự gửi đơn. Sales không chọn, đổi điểm hoặc sửa voucher thay CTV.';

const EXACT_PRE_2027_NOTICE =
  'Ngưỡng hiện hành đến 31/12/2026: Vàng 100 điểm · Kim cương 500 điểm. Từ 01/01/2027 áp dụng ngưỡng mới: Vàng 200 điểm · Kim cương 1.000 điểm (không hạ hạng đã công nhận).';

function settle(ms = 35) {
  return new Promise((r) => setTimeout(r, ms));
}

async function withDom(url, fn) {
  const win = new Window({ url, width: 1280, height: 900 });
  const keys = ['window', 'document', 'Node', 'HTMLElement', 'Element', 'Event', 'CustomEvent', 'localStorage'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('Node', win.Node);
  setG('HTMLElement', win.HTMLElement);
  setG('Element', win.Element);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('localStorage', win.localStorage);

  try {
    const root = win.document.createElement('div');
    root.id = 'tt-ops-root';
    const host = win.document.createElement('div');
    root.appendChild(host);
    win.document.body.appendChild(root);
    return await fn({ win, doc: win.document, host, root });
  } finally {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  }
}

test('T26-M05 TC01 (FirestoreCatalog boundary 2027-01-01T00:00:00+07:00): exact VN UTC+7 transition, stale legacy 100/500 config auto-upgrades on 2027-01-01, recognizedMinTierKey preserved across 0/99/100/199/200/999/1000', async () => {
  const cat = await importEsm('src', 'FirestoreCatalog.js');

  const preBoundaryMs = Date.parse('2026-12-31T16:59:59Z'); // 2026-12-31 23:59:59 VN
  const postBoundaryMs = Date.parse('2026-12-31T17:00:00Z'); // 2027-01-01 00:00:00 VN

  // Stale Firestore config saved with legacy 100/500
  const staleLegacyConfig = {
    pointValueVnd: 1000,
    tiers: [
      { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, configured: true },
      { key: 'GOLD', label: 'Hạng Vàng', minPoints: 100, configured: true },
      { key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500, configured: true }
    ]
  };

  // Before 01/01/2027 (2026-12-31T16:59:59Z) -> 100 / 500 + explicit transition notice
  const preSched = cat.resolveEffectiveLoyaltyTiersClient(staleLegacyConfig, preBoundaryMs);
  assert.equal(preSched.todayVnIso, '2026-12-31');
  assert.equal(preSched.isPostEffectiveDate, false);
  assert.equal(preSched.activeSchedule, 'LEGACY_2026');
  assert.equal(preSched.activeTiers.find((t) => t.key === 'GOLD').minPoints, 100);
  assert.equal(preSched.activeTiers.find((t) => t.key === 'DIAMOND').minPoints, 500);
  assert.equal(preSched.activeTiers.find((t) => t.key === 'PLATINUM').locked, true);
  assert.equal(preSched.transitionBannerVi, EXACT_PRE_2027_NOTICE);

  // Matrix before 01/01/2027: 0/99 -> SILVER, 100/199 -> GOLD, 500 -> DIAMOND
  assert.equal(cat.resolveCtvTier(0, staleLegacyConfig, { nowMs: preBoundaryMs }).key, 'SILVER');
  assert.equal(cat.resolveCtvTier(99, staleLegacyConfig, { nowMs: preBoundaryMs }).key, 'SILVER');
  assert.equal(cat.resolveCtvTier(99, staleLegacyConfig, { nowMs: preBoundaryMs }).pointsToNextTier, 1);
  assert.equal(cat.resolveCtvTier(100, staleLegacyConfig, { nowMs: preBoundaryMs }).key, 'GOLD');
  assert.equal(cat.resolveCtvTier(199, staleLegacyConfig, { nowMs: preBoundaryMs }).key, 'GOLD');
  assert.equal(cat.resolveCtvTier(500, staleLegacyConfig, { nowMs: preBoundaryMs }).key, 'DIAMOND');

  // On/After 01/01/2027 (2026-12-31T17:00:00Z) -> auto-upgrades to 200 / 1.000 even with stale 100/500 config
  const postSched = cat.resolveEffectiveLoyaltyTiersClient(staleLegacyConfig, postBoundaryMs);
  assert.equal(postSched.todayVnIso, '2027-01-01');
  assert.equal(postSched.isPostEffectiveDate, true);
  assert.equal(postSched.activeSchedule, 'POLICY_2027');
  assert.equal(postSched.activeTiers.find((t) => t.key === 'GOLD').minPoints, 200);
  assert.equal(postSched.activeTiers.find((t) => t.key === 'DIAMOND').minPoints, 1000);
  assert.equal(postSched.activeTiers.find((t) => t.key === 'PLATINUM').locked, true);
  assert.equal(postSched.transitionBannerVi, '');

  // Matrix on/after 01/01/2027: 0/199 -> SILVER, 200/999 -> GOLD, 1000 -> DIAMOND
  assert.equal(cat.resolveCtvTier(0, staleLegacyConfig, { nowMs: postBoundaryMs }).key, 'SILVER');
  assert.equal(cat.resolveCtvTier(199, staleLegacyConfig, { nowMs: postBoundaryMs }).key, 'SILVER');
  assert.equal(cat.resolveCtvTier(199, staleLegacyConfig, { nowMs: postBoundaryMs }).pointsToNextTier, 1);
  assert.equal(cat.resolveCtvTier(200, staleLegacyConfig, { nowMs: postBoundaryMs }).key, 'GOLD');
  assert.equal(cat.resolveCtvTier(999, staleLegacyConfig, { nowMs: postBoundaryMs }).key, 'GOLD');
  assert.equal(cat.resolveCtvTier(999, staleLegacyConfig, { nowMs: postBoundaryMs }).pointsToNextTier, 1);
  assert.equal(cat.resolveCtvTier(1000, staleLegacyConfig, { nowMs: postBoundaryMs }).key, 'DIAMOND');

  // Protected recognizedMinTierKey: CTV with 140 pts recognized as GOLD before 2027 stays GOLD after 2027 (no downgrade, no point mutation)
  const protectedGold = cat.resolveCtvTier(140, staleLegacyConfig, { nowMs: postBoundaryMs, recognizedMinTierKey: 'GOLD' });
  assert.equal(protectedGold.key, 'GOLD');
  assert.equal(protectedGold.protectedByRecognizedFloor, true);
  assert.equal(protectedGold.nextTier.key, 'DIAMOND');
  assert.equal(protectedGold.pointsToNextTier, 860);
});

test('T26-M05 TC02 (CtvHub & CtvDashboard): Before 01/01/2027 table & progress BOTH show 100/500 + transition notice; From 01/01/2027 BOTH show 200/1.000 with Platinum locked & recognized floor preserved', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const ctvDash = await importEsm('src', 'views', 'CtvDashboard.js');

  const preMs = Date.parse('2026-12-26T05:00:00Z');
  const postMs = Date.parse('2027-01-01T00:00:00+07:00');

  // 1) CtvHub BEFORE 01/01/2027: 60 points -> table GOLD=100, DIAMOND=500 AND progress says còn 40 điểm lên Hạng Vàng + transition notice
  await withDom('https://ctv.timestravel.vn/#hub', async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: preMs,
      loyaltyDetail: {
        summary: { tierKey: 'SILVER', tierPoints: 60, usablePoints: 60, pendingPoints: 0, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });

    const table = host.querySelector('[data-ctv-tier-benefits-table="1"]');
    assert.equal(table.getAttribute('data-tier-active-schedule'), 'LEGACY_2026');
    assert.equal(table.querySelector('[data-tier-col="GOLD"]').getAttribute('data-tier-min-points'), '100');
    assert.match(table.querySelector('[data-tier-col="GOLD"]').textContent, /100 điểm/);
    assert.equal(table.querySelector('[data-tier-col="DIAMOND"]').getAttribute('data-tier-min-points'), '500');
    assert.match(table.querySelector('[data-tier-col="DIAMOND"]').textContent, /500 điểm/);

    // Progress strictly matches table threshold (100 - 60 = 40, NEVER contradictory 200 vs 100)
    const progWrap = host.querySelector('[data-ctv-tier-progress-bar="1"]');
    assert.equal(progWrap.getAttribute('data-tier-progress-target'), '100');
    assert.equal(progWrap.getAttribute('data-tier-points-to-next'), '40');
    assert.match(host.querySelector('[data-ctv-loyalty-progress="1"]').textContent, /Còn 40 điểm/);

    // Explicit transition notice visible before 01/01/2027
    const transEl = host.querySelector('[data-ctv-tier-transition-note="1"]');
    assert.ok(transEl);
    assert.equal(transEl.textContent, EXACT_PRE_2027_NOTICE);
  });

  // 2) CtvHub ON/AFTER 01/01/2027: 140 pts with recognizedMinTierKey=GOLD -> stays GOLD, table 200/1.000, progress target 1000 (860 left), 0 transition notice
  await withDom('https://ctv.timestravel.vn/#hub', async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: postMs,
      loyaltyDetail: {
        summary: { tierKey: 'GOLD', recognizedMinTierKey: 'GOLD', tierPoints: 140, usablePoints: 140, pendingPoints: 0, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });

    const table = host.querySelector('[data-ctv-tier-benefits-table="1"]');
    assert.equal(table.getAttribute('data-tier-active-schedule'), 'POLICY_2027');
    assert.equal(table.querySelector('[data-tier-col="GOLD"]').getAttribute('data-tier-min-points'), '200');
    assert.equal(table.querySelector('[data-tier-col="DIAMOND"]').getAttribute('data-tier-min-points'), '1000');
    assert.equal(table.querySelector('[data-tier-col="PLATINUM"]').getAttribute('data-tier-locked'), 'true');
    assert.equal(host.querySelector('[data-ctv-tier-transition-note="1"]'), null);
    assert.ok(host.querySelector('[data-ctv-recognized-floor-note="1"]'));
    assert.equal(host.querySelector('[data-ctv-tier-progress-bar="1"]').getAttribute('data-tier-progress-target'), '1000');
    assert.equal(host.querySelector('[data-ctv-tier-progress-bar="1"]').getAttribute('data-tier-points-to-next'), '860');
  });

  // 3) CtvDashboard Kho ưu đãi tab matches the exact same activeTiers + Mục E `?` popover + "Xem quy chế điểm & hạng"
  await withDom('https://ctv.timestravel.vn/#ctv', async ({ host }) => {
    ctvDash.renderCtvDashboard(host, {
      data: {
        role: 'ctv',
        nowMs: preMs,
        loyaltySummary: { tierPoints: 60, usablePoints: 60, pendingPoints: 10, pointDebt: 0 },
        vouchers: [
          { id: 'vc-pend', voucherCode: 'PTS-100K-99', sourceType: 'POINT_REDEEM', valueVnd: 100000, status: 'PENDING_REFUND_REVIEW' }
        ],
        notifications: []
      }
    });

    const khoTab = [...host.querySelectorAll('[role="group"] button')].find((b) => b.textContent.includes('Kho ưu đãi'));
    khoTab.click();

    const vault = host.querySelector('[data-ctv-voucher-vault="1"]');
    assert.ok(vault);
    assert.equal(vault.querySelector('[data-tier-col="GOLD"]').getAttribute('data-tier-min-points'), '100');
    assert.equal(vault.querySelector('[data-ctv-tier-progress-bar="1"]').getAttribute('data-tier-points-to-next'), '40');
    assert.equal(vault.querySelector('[data-ctv-tier-transition-note="1"]').textContent, EXACT_PRE_2027_NOTICE);

    // PENDING_REFUND_REVIEW voucher label shown cleanly
    const pendItem = vault.querySelector('[data-voucher-id="vc-pend"]');
    assert.equal(pendItem.getAttribute('data-voucher-status'), 'PENDING_REFUND_REVIEW');
    assert.match(pendItem.textContent, /Chờ duyệt hoàn\/thu hồi/);

    // `?` help button closed by default, toggles inline with exact Mục E copy + "Xem quy chế điểm & hạng"
    const helpBtn = vault.querySelector('[data-ctv-vault-help-btn="1"]');
    const helpPop = vault.querySelector('[data-ctv-vault-help-popover="1"]');
    assert.ok(helpBtn && helpPop);
    assert.equal(helpPop.hidden, true);
    helpBtn.click();
    assert.equal(helpPop.hidden, false);
    assert.equal(helpPop.querySelector('[data-offer-help-copy="1"]').textContent, EXACT_CTV_MUC_E);
    const rulesLink = helpPop.querySelector('[data-loyalty-rules-link="1"]');
    assert.equal(rulesLink.textContent, 'Xem quy chế điểm & hạng');
  });
});

test('T26-M02 TC03 (SharedBookingRequestModal, OpsCtvRequestsView, OpsOrderDetailView): exact Mục E inline `?` guides + "Xem quy chế điểm & hạng", preserves form state, Sales strictly read-only', async () => {
  const modalMod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');
  const reqView = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');
  const ordDetail = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // 1) CTV SharedBookingRequestModal `?` guide (closed by default, toggles inline, preserves form inputs)
  await withDom('https://ctv.timestravel.vn/#hotel', async ({ doc }) => {
    const handle = modalMod.openSharedBookingRequestModal({
      entryPoint: 'hotel',
      productTitle: 'Furama Resort Đà Nẵng',
      totalVnd: 4500000,
      ctvUid: 'ctv_1',
      ctvCode: 'C0001',
      usablePoints: 120,
      availableVouchers: [{ voucherCode: 'BDAY2027-C0001', sourceType: 'BIRTHDAY', valueVnd: 100000, status: 'AVAILABLE' }],
      activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', active: true }]
    });
    handle.setGuestName('Anh Hoàng Minh');
    handle.selectVoucher('voucher:BDAY2027-C0001');

    const btn = doc.querySelector('[data-tt-sbm="voucher-help-btn"]');
    const pop = doc.querySelector('[data-tt-sbm="voucher-help-popover"]');
    assert.equal(pop.hidden, true);
    btn.click();
    assert.equal(pop.hidden, false);
    assert.equal(pop.querySelector('[data-offer-help-copy="1"]').textContent, EXACT_CTV_MUC_E);
    assert.equal(pop.querySelector('[data-loyalty-rules-link="1"]').textContent, 'Xem quy chế điểm & hạng');

    // Form state untouched after toggling `?` and rules link
    pop.querySelector('[data-loyalty-rules-link="1"]').click();
    assert.equal(handle.getState().guestName, 'Anh Hoàng Minh');
    assert.equal(handle.getState().appliedVoucherCode, 'BDAY2027-C0001');
    handle.close();
  });

  // 2) Sales OpsCtvRequestsView `?` guide (list & detail, read-only, 0 edit/select buttons)
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const handle = reqView.renderOpsCtvRequestsView(host, {
      doc,
      actor: { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', staffRole: 'sales', isSales: true },
      roleFlags: { isSalesOnly: true },
      statusFilter: 'all',
      requests: [
        {
          requestId: 'req_1',
          requestCode: 'YC000901',
          requestType: 'booking_inquiry',
          channel: 'Web',
          sourceChannel: 'web',
          hotelName: 'Bliss Hội An',
          ctvName: 'CTV Lan',
          claimedByEmail: 'sales08@timestravel.vn',
          appliedVoucherCode: 'PTS-100K',
          appliedVoucherValueVnd: 100000,
          status: 'Đang xử lý'
        }
      ]
    });

    handle.openDetail('req_1');
    const detail = host.querySelector('[data-ctv-detail-view="req_1"]');
    const pubTa = detail.querySelector('textarea[data-field="detailPublicReply"]');
    pubTa.value = 'Đang kiểm phòng cho CTV...';
    const helpBtn = detail.querySelector('[data-ctv-voucher-help-btn="1"]');
    const helpPop = detail.querySelector('[data-ctv-voucher-help-popover="1"]');
    assert.equal(helpPop.hidden, true);
    helpBtn.click();
    assert.equal(helpPop.hidden, false);
    assert.equal(helpPop.querySelector('[data-offer-help-copy="1"]').textContent, EXACT_SALES_MUC_E);
    assert.equal(helpPop.querySelector('[data-loyalty-rules-link="1"]').textContent, 'Xem quy chế điểm & hạng');
    // Composer text preserved after opening `?`
    assert.equal(pubTa.value, 'Đang kiểm phòng cho CTV...');
    assert.equal(detail.querySelectorAll('button[data-action*="voucher"], select[data-field*="voucher"]').length, 0);
    assert.doesNotMatch(detail.textContent, /Chọn voucher hộ|Đổi điểm hộ|Gửi link xác nhận voucher/i);
    handle.destroy();
  });

  // 3) Sales OpsOrderDetailView read-only Ưu đãi CTV strip + `?` inline popover + PENDING_REFUND_REVIEW badge
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const ord = {
      orderCode: 'TIMESBK2799',
      status: 'cancelled',
      isLocked: false,
      guestRepName: 'Chị Thu Hà',
      sourceChannel: 'web',
      ctvVoucherCode: 'BDAY2027-C0012',
      ctvVoucherValueVnd: 100000,
      ctvVoucherStatus: 'PENDING_REFUND_REVIEW',
      totalReceivable: 5000000,
      actualReceived: 5000000,
      items: []
    };
    const cleanup = ordDetail.renderOpsOrderDetailView(host, {
      doc,
      actor: { staffId: 'NV008', email: 'sales08@timestravel.vn', staffRole: 'sales', isSales: true },
      client: {
        getOrderDetail: async () => ({ ok: true, order: ord, items: [] }),
        listOrderComments: async () => ({ ok: true, comments: [] }),
        listSuppliers: async () => ({ ok: true, suppliers: [] })
      },
      onToast: () => {},
      navigate: () => {}
    }, { orderCode: ord.orderCode });
    await settle(50);

    const offerBox = host.querySelector('[data-ops-order-ctv-offer="1"]');
    assert.ok(offerBox, 'OpsOrderDetailView must render read-only Ưu đãi CTV strip');
    assert.match(offerBox.textContent, /BDAY2027-C0012/);
    assert.ok(offerBox.querySelector('[data-voucher-refund-status="PENDING_REFUND_REVIEW"]'));
    assert.match(offerBox.textContent, /Chờ duyệt hoàn\/thu hồi/);

    const hBtn = offerBox.querySelector('[data-ops-offer-help-btn="1"]');
    const hPop = offerBox.querySelector('[data-ops-offer-help-popover="1"]');
    assert.equal(hPop.hidden, true);
    hBtn.click();
    assert.equal(hPop.hidden, false);
    assert.equal(hPop.querySelector('[data-offer-help-copy="1"]').textContent, EXACT_SALES_MUC_E);
    assert.equal(hPop.querySelector('[data-loyalty-rules-link="1"]').textContent, 'Xem quy chế điểm & hạng');
    // Sales has ZERO buttons to select/redeem/edit voucher
    assert.equal(offerBox.querySelectorAll('select, input').length, 0);
    assert.doesNotMatch(offerBox.textContent, /Chọn voucher hộ|Đổi điểm hộ|Gửi link xác nhận voucher/i);
    cleanup();
  });
});

test('T26-M02 & T26-M05 TC04 (OpsLoyaltyView): activeTiers schedule sync + PENDING_REFUND_REVIEW badge & review_voucher_refund RBAC (Founder & NV005 Lan Anh ONLY, mandatory reason, 0 cash refund)', async () => {
  const opsLoy = await importEsm('src', 'views', 'ops', 'OpsLoyaltyView.js');
  const preMs = Date.parse('2026-12-26T05:00:00Z');
  const postMs = Date.parse('2027-01-01T00:00:00+07:00');

  const samplePendingVouchers = [
    {
      voucherId: 'vc_bday_1',
      voucherCode: 'BDAY2027-C0012',
      orderCode: 'TIMESBK2709',
      ctvUid: 'ctv_12',
      ctvShortCode: 'C0012',
      ctvName: 'Nguyễn Minh Anh',
      valueVnd: 100000,
      status: 'PENDING_REFUND_REVIEW',
      pendingRefundReason: 'Khách hủy đơn đã xác nhận'
    }
  ];

  // 1) Founder before 01/01/2027 sees transition notice + 100/500 progress + can submit review_voucher_refund (mandatory reason!)
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const rpcCalls = [];
    const handle = await opsLoy.renderOpsLoyaltyView(host, {
      doc,
      nowMs: preMs,
      actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true },
      client: {
        getOpsLoyaltyBoard: async () => ({
          ok: true,
          actorRole: 'founder_admin',
          actorRoleLabel: 'Founder / Admin',
          scope: 'all',
          permissions: { canSaveConfig: true, canApprove: true, canPropose: true },
          totals: { ctvCount: 1 },
          ctvs: [{ ctvUid: 'ctv_12', ctvShortCode: 'C0012', fullName: 'Nguyễn Minh Anh', tierPoints: 60, usablePoints: 60, pendingPoints: 0, tierKey: 'SILVER' }],
          orders: [{ orderCode: 'TIMESBK2709', ctvUid: 'ctv_12', ctvVoucherCode: 'BDAY2027-C0012', ctvVoucherStatus: 'PENDING_REFUND_REVIEW', status: 'pending_refund_review', statusLabel: 'Chờ duyệt hoàn/thu hồi' }],
          pendingRefundVouchers: samplePendingVouchers,
          proposals: [],
          config: { pointValueVnd: 1000, tiers: [{ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 }, { key: 'GOLD', label: 'Hạng Vàng', minPoints: 100 }] }
        }),
        _request: async (url, init) => {
          rpcCalls.push({ url, body: init.body });
          return { ok: true };
        }
      }
    }, { tab: 'ctv' });
    await settle(40);

    // Pre-2027 schedule banner + CTV progress = 40 pts to Gold (100)
    const schedBanner = host.querySelector('[data-ops-tier-schedule-banner="1"]');
    assert.equal(schedBanner.textContent, EXACT_PRE_2027_NOTICE);
    assert.match(host.querySelector('tr[data-ctv-uid="ctv_12"]').textContent, /Còn 40 điểm lên Hạng Vàng \(ngưỡng 100 điểm\)/);

    // Switch to orders tab -> sees Chờ duyệt hoàn/thu hồi badge + review_voucher_refund button
    host.querySelector('[data-loy-tab="orders"]').click();
    await settle(20);
    const revBtn = host.querySelector('button[data-loy-action="review_voucher_refund"][data-voucher-code="BDAY2027-C0012"]');
    assert.ok(revBtn, 'Founder must see Xử lý hoàn/thu hồi button');
    revBtn.click();
    await settle(20);

    // Empty reason must block submission
    const confirmBtn = host.querySelector('.ops-loy-modal .ops-loy-btn.is-primary');
    confirmBtn.click();
    await settle(20);
    assert.equal(
      rpcCalls.filter((c) => c.body?.action === 'review_voucher_refund').length,
      0,
      'Empty reason must NOT call review_voucher_refund'
    );

    // Valid reason submits review_voucher_refund with refundCashVnd = 0
    const reasonTa = host.querySelector('.ops-loy-modal textarea[data-field="refundReason"]');
    reasonTa.value = 'Khách hủy do bão, duyệt hoàn lại mã cho CTV';
    confirmBtn.click();
    await settle(30);

    const revCall = rpcCalls.find((c) => c.body?.action === 'review_voucher_refund');
    assert.ok(revCall);
    assert.equal(revCall.body.voucherCode, 'BDAY2027-C0012');
    assert.equal(revCall.body.orderCode, 'TIMESBK2709');
    assert.equal(revCall.body.decision, 'APPROVE_RETURN_VOUCHER');
    assert.equal(revCall.body.refundCashVnd, 0);
    assert.equal(revCall.body.reason, 'Khách hủy do bão, duyệt hoàn lại mã cho CTV');
    handle.destroy();
  });

  // 2) NV005 Lan Anh (Kế toán tổng hợp) CAN process review_voucher_refund; Post-2027 progress uses 200/1.000
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const handle = await opsLoy.renderOpsLoyaltyView(host, {
      doc,
      nowMs: postMs,
      actor: { staffId: 'NV005', email: 'dieuhanh.timestravel@gmail.com', staffRole: 'accountant', isAccountant: true },
      client: {
        getOpsLoyaltyBoard: async () => ({
          ok: true,
          actorRole: 'accountant',
          actorRoleLabel: 'Kế toán tổng hợp',
          scope: 'all',
          permissions: { canSaveConfig: false },
          totals: {},
          ctvs: [{ ctvUid: 'ctv_12', ctvShortCode: 'C0012', fullName: 'Nguyễn Minh Anh', tierPoints: 60, usablePoints: 60, pendingPoints: 0, tierKey: 'SILVER' }],
          orders: [],
          pendingRefundVouchers: samplePendingVouchers,
          proposals: [],
          config: { pointValueVnd: 1000, tiers: [{ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 }, { key: 'GOLD', label: 'Hạng Vàng', minPoints: 100 }] }
        })
      }
    }, { tab: 'ctv' });
    await settle(40);

    assert.match(host.querySelector('tr[data-ctv-uid="ctv_12"]').textContent, /Còn 140 điểm lên Hạng Vàng \(ngưỡng 200 điểm\)/);
    host.querySelector('[data-loy-tab="orders"]').click();
    await settle(20);
    assert.ok(host.querySelector('button[data-loy-action="review_voucher_refund"]'), 'NV005 Lan Anh must see review_voucher_refund action');
    handle.destroy();
  });

  // 3) Sales & Manager MUST NOT see review_voucher_refund action button (read-only badge only)
  for (const [roleLabel, actor, actorRole] of [
    ['Sales', { staffId: 'NV008', email: 'sales08@timestravel.vn', staffRole: 'sales', isSales: true }, 'sales'],
    ['Manager', { staffId: 'NV013', email: 'smdn@timestravel.vn', staffRole: 'manager', isManager: true }, 'manager']
  ]) {
    await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
      const handle = await opsLoy.renderOpsLoyaltyView(host, {
        doc,
        nowMs: postMs,
        actor,
        client: {
          getOpsLoyaltyBoard: async () => ({
            ok: true,
            actorRole,
            actorRoleLabel: roleLabel,
            scope: actorRole === 'sales' ? 'self' : 'branch',
            permissions: { canSaveConfig: false },
            totals: {},
            ctvs: [],
            orders: [{ orderCode: 'TIMESBK2709', ctvUid: 'ctv_12', ctvVoucherCode: 'BDAY2027-C0012', ctvVoucherStatus: 'PENDING_REFUND_REVIEW', status: 'pending_refund_review', statusLabel: 'Chờ duyệt hoàn/thu hồi' }],
            pendingRefundVouchers: samplePendingVouchers,
            proposals: [],
            config: { tiers: [] }
          })
        }
      }, { tab: 'orders' });
      await settle(40);

      assert.ok(host.querySelector('[data-voucher-refund-status="PENDING_REFUND_REVIEW"]'), `${roleLabel} sees read-only status badge`);
      assert.equal(host.querySelector('button[data-loy-action="review_voucher_refund"]'), null, `${roleLabel} MUST NOT see review_voucher_refund button`);
      handle.destroy();
    });
  }
});

test('T26-M02 & T26-M05 TC05 (Hygiene): ZERO Unicode Emoji & ZERO External CDN across all 9 owned files', () => {
  const ownedFiles = [
    ['src', 'FirestoreCatalog.js'],
    ['src', 'views', 'CtvHub.js'],
    ['src', 'views', 'CtvDashboard.js'],
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['src', 'views', 'ops', 'OpsCtvRequestsView.js'],
    ['src', 'views', 'ops', 'OpsOrderDetailView.js'],
    ['src', 'views', 'ops', 'OpsLoyaltyView.js'],
    ['tests', 'v6107_loyalty_ui.test.cjs'],
    ['tests', 'v6109_t26_m02_m05_loyui.test.cjs']
  ];
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

  for (const parts of ownedFiles) {
    const src = readRepo(...parts);
    assert.equal(emojiRx.test(src), false, `${parts.join('/')} must have ZERO Unicode Emoji`);
    assert.equal(cdnRx.test(src), false, `${parts.join('/')} must have ZERO External CDN`);
  }
});
