'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadHappyDom, repoFileUrl, REPO_ROOT } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

function settle(ms = 35) {
  return new Promise((r) => setTimeout(r, ms));
}

async function withDom(url, fn) {
  const win = new Window({ url });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevNode = globalThis.Node;
  const prevEvent = globalThis.Event;
  const prevCustomEvent = globalThis.CustomEvent;
  globalThis.document = win.document;
  globalThis.window = win;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  try {
    const root = win.document.createElement('div');
    root.id = 'tt-ops-root';
    const host = win.document.createElement('div');
    root.appendChild(host);
    win.document.body.appendChild(root);
    return await fn({ win, doc: win.document, root, host });
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.Node = prevNode;
    globalThis.Event = prevEvent;
    globalThis.CustomEvent = prevCustomEvent;
    await win.happyDOM.close();
  }
}

test('v6.8.30 [TC01] Admin > Kho ưu đãi in LoyaltyAdminPanel & OpsLoyaltyView: Welcome 200k (60d), Redeem (180d, 50/100/150/200), 3 Deal Hot templates ALL OFF by default + Pre-Publish Expired-Price Warning', async () => {
  const lap = await importEsm('src', 'views', 'LoyaltyAdminPanel.js');
  const opsLoy = await importEsm('src', 'views', 'ops', 'OpsLoyaltyView.js');

  // Verify exported defaults are 100% OFF
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.WELCOME.enabled, false);
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.WELCOME.expiryDays, 60);
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.WELCOME.maxRedemptions, 100);
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.WELCOME.budgetVnd, 20000000);
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.WELCOME.productScope, 'COMMIT_VOUCHER_ONLY');

  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.POINT_REDEEM.enabled, false);
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.POINT_REDEEM.expiryDays, 180);
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.POINT_REDEEM.productScope, 'ALL_SYSTEM');
  assert.equal(lap.DEFAULT_VOUCHER_CAMPAIGNS.POINT_REDEEM.holdHours, 24);
  assert.deepEqual(
    lap.DEFAULT_VOUCHER_CAMPAIGNS.POINT_REDEEM.tiers.map((t) => [t.points, t.valueVnd]),
    [[50, 50000], [100, 100000], [150, 150000], [200, 200000]]
  );

  assert.equal(lap.DEFAULT_DEAL_HOT_TEMPLATES.length, 3);
  for (const tpl of lap.DEFAULT_DEAL_HOT_TEMPLATES) {
    assert.equal(tpl.enabled, false, `Deal Hot template ${tpl.id} must default to OFF`);
  }

  // Fixed Vietnam date: 2026-12-23 10:00 VN
  const fixedNowMs = Date.UTC(2026, 11, 23, 3, 0, 0);

  // 1) Test LoyaltyAdminPanel DOM rendering + pre-publish warning on expired product
  await withDom('https://ctv.timestravel.vn/#admin', async ({ win, host }) => {
    const savedCampaigns = [];
    lap.renderLoyaltyAdminPanel(host, {
      isSuperAdmin: true,
      nowMs: fixedNowMs,
      getAdminToken: async () => 'tok-admin',
      dealPrograms: [
        {
          id: 'deal_hot_weekend',
          templateKey: 'WEEKEND_DEAL',
          title: 'Deal cuối tuần T6 09:00–CN giờ VN',
          enabled: false,
          scheduleType: 'weekend_fri9_sun',
          products: [
            { id: 'h-exp-1', title: 'Shilla Monogram Đà Nẵng', rateValidTo: '2026-12-15', remainingQuota: 5 },
            { id: 'h-ok-2', title: 'Furama Resort', rateValidTo: '2027-01-15', remainingQuota: 8 }
          ]
        }
      ],
      onSaveVoucherCampaign: async (payload) => { savedCampaigns.push(payload); },
      firestore: {
        fetchLoyaltyAdminOverview: async () => ({
          config: null,
          orders: [],
          salesRewards: [],
          ctvSummaries: []
        })
      }
    });
    await settle(40);

    const editor = host.querySelector('[data-kho-uu-dai-editor="1"]');
    assert.ok(editor, 'Must render Kho ưu đãi dynamic editor');
    assert.match(editor.textContent, /Không hồi tố voucher thật đã phát/, 'Must explicitly note no retroactive changes on issued vouchers');

    // Welcome defaults
    const wEnabled = editor.querySelector('input[data-campaign-enabled="WELCOME"]');
    assert.equal(wEnabled.checked, false, 'Welcome campaign must default OFF');
    assert.equal(editor.querySelector('input[data-campaign-value="WELCOME"]').value, '200000');
    assert.equal(editor.querySelector('input[data-campaign-expiry="WELCOME"]').value, '60');
    assert.equal(editor.querySelector('input[data-campaign-quota="WELCOME"]').value, '100');
    assert.equal(editor.querySelector('input[data-campaign-budget="WELCOME"]').value, '20000000');
    assert.equal(editor.querySelector('select[data-campaign-scope="WELCOME"]').value, 'COMMIT_VOUCHER_ONLY');

    // Redeem defaults
    const rEnabled = editor.querySelector('input[data-campaign-enabled="POINT_REDEEM"]');
    assert.equal(rEnabled.checked, false, 'Point redeem campaign must default OFF');
    assert.equal(editor.querySelector('input[data-campaign-expiry="POINT_REDEEM"]').value, '180');
    assert.equal(editor.querySelector('input[data-campaign-hold-hours="POINT_REDEEM"]').value, '24');
    assert.equal(editor.querySelector('select[data-campaign-scope="POINT_REDEEM"]').value, 'ALL_SYSTEM');
    const tierPointInputs = Array.from(editor.querySelectorAll('input[data-redeem-tier-points]')).map((i) => Number(i.value));
    const tierVndInputs = Array.from(editor.querySelectorAll('input[data-redeem-tier-vnd]')).map((i) => Number(i.value));
    assert.deepEqual(tierPointInputs, [50, 100, 150, 200]);
    assert.deepEqual(tierVndInputs, [50000, 100000, 150000, 200000]);

    // All 3 Deal Hot templates default OFF
    const dealToggles = Array.from(editor.querySelectorAll('input[data-deal-enabled]'));
    assert.equal(dealToggles.length, 3, 'Must render all 3 Deal Hot templates');
    assert.equal(dealToggles.every((cb) => cb.checked === false), true, 'All 3 Deal Hot templates must default OFF');
    assert.match(editor.textContent, /Deal Hot tuần này/);
    assert.match(editor.textContent, /Deal cuối tuần T6 09:00–CN giờ VN/);
    assert.match(editor.textContent, /Flash Deal/);

    // Pre-Publish Validator warning highlights expired product on weekend template & blocks enabling
    const warnBox = editor.querySelector('[data-deal-prepublish-warning="deal_hot_weekend"]');
    assert.ok(warnBox, 'Must render Pre-Publish Validator warning for expired rateValidTo product');
    assert.match(warnBox.textContent, /Shilla Monogram Đà Nẵng/);
    assert.match(warnBox.textContent, /2026-12-15/);

    const wkToggle = editor.querySelector('input[data-deal-enabled="deal_hot_weekend"]');
    wkToggle.checked = true;
    wkToggle.dispatchEvent(new win.Event('change', { bubbles: true }));
    await settle(20);
    const wkToggleAfter = host.querySelector('input[data-deal-enabled="deal_hot_weekend"]');
    assert.equal(wkToggleAfter.checked, false, 'Pre-publish validator must block enabling Deal Hot with expired product price');

    // Editable Welcome campaign saves without code edits
    const wTitleInp = host.querySelector('input[data-campaign-title="WELCOME"]');
    wTitleInp.value = 'Voucher Chào mừng CTV Quý 1';
    wTitleInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    host.querySelector('form[data-campaign-editor="WELCOME"]').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await settle(20);
    assert.equal(savedCampaigns.length, 1);
    assert.equal(savedCampaigns[0].title, 'Voucher Chào mừng CTV Quý 1');
    assert.equal(savedCampaigns[0].noRetroactiveExistingVouchers, true);
  });

  // 2) Test OpsLoyaltyView tab="offers" parity
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const handle = await opsLoy.renderOpsLoyaltyView(host, {
      doc,
      nowMs: fixedNowMs,
      actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true },
      client: {
        getOpsLoyaltyBoard: async () => ({
          ok: true,
          actorRole: 'founder_admin',
          actorRoleLabel: 'Founder / Admin',
          scope: 'all',
          permissions: { canSaveConfig: true, canApprove: true, canPropose: true },
          totals: {},
          ctvs: [],
          orders: [],
          proposals: [],
          config: { tiers: [] },
          dealPrograms: [
            {
              id: 'deal_hot_flash',
              templateKey: 'FLASH_DEAL',
              title: 'Flash Deal',
              enabled: false,
              scheduleType: 'fixed_window',
              products: [{ id: 'h-flash-exp', title: 'InterContinental Flash', rateValidTo: '2026-12-01', remainingQuota: 3 }]
            }
          ]
        })
      }
    }, { tab: 'offers' });
    await settle(40);

    const offersPane = host.querySelector('[data-ops-offers-editor="1"]');
    assert.ok(offersPane, 'OpsLoyaltyView must render Kho ưu đãi & Deal Hot tab');
    assert.equal(offersPane.querySelector('input[data-campaign-enabled="WELCOME"]').checked, false);
    assert.equal(offersPane.querySelector('input[data-campaign-enabled="POINT_REDEEM"]').checked, false);
    const dealCbs = Array.from(offersPane.querySelectorAll('input[data-deal-enabled]'));
    assert.equal(dealCbs.length, 3);
    assert.equal(dealCbs.every((c) => !c.checked), true);
    const flashWarn = offersPane.querySelector('[data-deal-prepublish-warning="deal_hot_flash"]');
    assert.ok(flashWarn, 'OpsLoyaltyView must render Pre-Publish Validator warning for expired Flash Deal product');
    assert.match(flashWarn.textContent, /InterContinental Flash/);
    assert.match(flashWarn.textContent, /2026-12-01/);
    handle.destroy();
  });
});

test('v6.8.30 [TC02] Sales Dashboard "Điểm thưởng của tôi": isolated 5 rules (+5/+20/+5/+1/+1 QR), 100k multiple payout preview, carry-over, next-period reversal, 100-CTV milestone & 0 KB ops isolation', async () => {
  const salesMod = await importEsm('src', 'views', 'SalesDashboard.js');

  // Verify pure calculation helper
  const preview = salesMod.computeSalesPointsPreview({
    staffId: 'NV006',
    availablePoints: 275,
    nextPeriodReversalPoints: 20,
    verifiedCtvCount: 84,
    breakdown: {
      REFERRAL: { count: 15, points: 75 },
      FIRST_WEB_ORDER: { count: 6, points: 120 },
      NEXT_WEB_ORDER: { count: 12, points: 60 },
      OUTSIDE_WEB_ORDER: { count: 10, points: 10 },
      QR_PAID: { count: 10, points: 10 }
    }
  });
  assert.equal(preview.availablePoints, 275);
  assert.equal(preview.estimatedPayoutVnd, 200000);
  assert.equal(preview.carryOverPoints, 75);
  assert.equal(preview.nextPeriodReversalPoints, 20);
  assert.equal(preview.milestoneRemaining, 16);
  assert.equal(preview.milestonePercent, 84);
  assert.equal(preview.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(preview.deductedFromCommission, false);

  await withDom('https://ctv.timestravel.vn/#sales', async ({ host }) => {
    salesMod.renderSalesDashboard(host, {
      data: {
        role: 'sales',
        requests: [],
        tickets: [],
        people: [],
        notifications: [],
        salesPoints: {
          staffId: 'NV006',
          availablePoints: 275,
          nextPeriodReversalPoints: 20,
          verifiedCtvCount: 84,
          breakdown: {
            REFERRAL: { count: 15, points: 75 },
            FIRST_WEB_ORDER: { count: 6, points: 120 },
            NEXT_WEB_ORDER: { count: 12, points: 60 },
            OUTSIDE_WEB_ORDER: { count: 10, points: 10 },
            QR_PAID: { count: 10, points: 10 }
          }
        }
      },
      actions: {}
    });

    const card = host.querySelector('[data-sales-points-dashboard="1"]');
    assert.ok(card, 'SalesDashboard must render isolated [data-sales-points-dashboard="1"] card');
    assert.match(card.textContent, /Điểm thưởng của tôi/);
    assert.match(card.textContent, /tách biệt hoàn toàn với Điểm CTV và Hoa hồng Sales/i);
    assert.match(card.querySelector('[data-sales-pts-available="1"]').textContent, /275 điểm/);
    assert.match(card.querySelector('[data-sales-pts-payout-preview="1"]').textContent, /200\.000đ/);
    assert.match(card.querySelector('[data-sales-pts-carryover="1"]').textContent, /75 điểm/);
    assert.match(card.querySelector('[data-sales-pts-reversal="1"]').textContent, /-20 điểm/);

    // Verify all 5 rule rows
    const ruleRows = Array.from(card.querySelectorAll('tr[data-sales-rule]'));
    assert.deepEqual(
      ruleRows.map((tr) => tr.getAttribute('data-sales-rule')),
      ['REFERRAL', 'FIRST_WEB_ORDER', 'NEXT_WEB_ORDER', 'OUTSIDE_WEB_ORDER', 'QR_PAID']
    );
    assert.match(card.textContent, /\+5 điểm — Giới thiệu CTV hợp lệ/);
    assert.match(card.textContent, /\+20 điểm — Đơn Web đầu tiên của CTV/);
    assert.match(card.textContent, /\+5 điểm — Đơn Web tiếp theo của CTV/);
    assert.match(card.textContent, /\+1 điểm — Đơn ngoài Web gắn ID CTV/);
    assert.match(card.textContent, /\+1 điểm — QR thanh toán/);

    // Verify 100-CTV Milestone card
    const msCard = card.querySelector('[data-sales-pts-milestone="1"]');
    assert.ok(msCard);
    assert.match(msCard.textContent, /Mốc 100 CTV hợp lệ \(Thưởng nóng 1\.000\.000đ — Quản lý duyệt\)/);
    assert.match(msCard.textContent, /84 \/ 100 CTV hợp lệ \(84%\)/);
    assert.equal(msCard.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '84');
  });

  // Verify 0 KB ops import isolation in SalesDashboard.js
  const salesSrc = readRepo('src/views/SalesDashboard.js');
  assert.doesNotMatch(salesSrc, /views\/ops|OpsLoyaltyView|OpsClient|functions\//, 'SalesDashboard.js must maintain 0 KB ops import isolation');
});

test('v6.8.30 [TC03] Accountant > "Điểm thưởng Sales" in OpsLoyaltyView: exact floor(pts/100)*100000 + carry-over, Chi phí Marketing tag, Manager 1M Milestone approval gate & 8-layer Anti-Fraud Watch', async () => {
  const opsLoy = await importEsm('src', 'views', 'ops', 'OpsLoyaltyView.js');

  // Verify pure closure formula
  assert.deepEqual(opsLoy.computeSalesPayoutClosureClient(345), {
    availablePoints: 345,
    payoutUnits: 3,
    pointsRedeemed: 300,
    payoutVnd: 300000,
    carriedForwardPoints: 45,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false
  });
  assert.deepEqual(opsLoy.computeSalesPayoutClosureClient(99), {
    availablePoints: 99,
    payoutUnits: 0,
    pointsRedeemed: 0,
    payoutVnd: 0,
    carriedForwardPoints: 99,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false
  });

  const sharedSalesPointsBoard = {
    periodKey: '2026-12',
    salesRows: [
      { staffId: 'NV006', staffName: 'Phùng Đức Toàn', salesEmail: 'sales06@timestravel.vn', availablePoints: 345, nextPeriodReversalPoints: 5, periodClosed: false },
      { staffId: 'NV012', staffName: 'Nguyễn Thị Lệ Trinh', salesEmail: 'sales12@timestravel.vn', availablePoints: 95, nextPeriodReversalPoints: 0, periodClosed: false }
    ],
    milestoneCandidates: [
      {
        milestoneId: 'ms_100_NV006',
        staffId: 'NV006',
        staffName: 'Phùng Đức Toàn',
        salesEmail: 'sales06@timestravel.vn',
        verifiedCtvCount: 100,
        reachedAt: '2026-12-20T09:15:00Z',
        bonusVnd: 1000000,
        status: 'ELIGIBLE_PENDING_APPROVAL'
      }
    ],
    antiFraudSummary: {
      qViolations: [
        { code: 'Q3_SELF_REFERRAL_BLOCKED', entityId: 'C0099', message: 'SĐT CTV trùng SĐT nhân sự NV012' },
        { code: 'Q7_NEGATIVE_BALANCE_REDEEM_LOCKED', entityId: 'C0042', message: 'Đang nợ 15 điểm — khóa đổi voucher' }
      ],
      quarantinedDuplicatePhones: [
        { phone: '0909123456', profileCount: 2 }
      ],
      expiredHoldsCount: 3
    }
  };

  // 1) Accountant View: CAN close 100k multiple payout; CANNOT approve 100-CTV milestone (Manager gate!)
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const rpcCalls = [];
    const handle = await opsLoy.renderOpsLoyaltyView(host, {
      doc,
      actor: { email: 'kt.thanhtoan@timestravel.vn', staffRole: 'ops_accountant', isAccountant: true },
      client: {
        getOpsLoyaltyBoard: async () => ({
          ok: true,
          actorRole: 'accountant',
          actorRoleLabel: 'Kế toán',
          scope: 'all',
          permissions: { canCloseSalesPayout: true, canApproveMilestone: false, canSaveConfig: false },
          totals: {},
          ctvs: [],
          orders: [],
          proposals: [],
          config: { tiers: [] },
          salesPointsBoard: sharedSalesPointsBoard
        }),
        _request: async (url, init) => {
          rpcCalls.push({ url, body: init.body });
          return { ok: true, releasedCount: 3 };
        }
      }
    }, { tab: 'sales_points' });
    await settle(40);

    const view = host.querySelector('[data-ops-sales-points-view="1"]');
    assert.ok(view, 'Must render Accountant Điểm thưởng Sales view');
    assert.match(view.textContent, /Chi phí Marketing \(không trừ hoa hồng Sales\)/);

    // Check NV006 row: 345 pts -> 300.000đ + 45 điểm carry-over
    const nv6Row = view.querySelector('tr[data-sales-staff-id="NV006"]');
    assert.ok(nv6Row);
    assert.equal(nv6Row.querySelector('[data-sales-payout-vnd]').getAttribute('data-sales-payout-vnd'), '300000');
    assert.match(nv6Row.querySelector('[data-sales-payout-vnd]').textContent, /300\.000đ/);
    assert.equal(nv6Row.querySelector('[data-sales-carryover-pts]').getAttribute('data-sales-carryover-pts'), '45');
    assert.match(nv6Row.querySelector('[data-sales-carryover-pts]').textContent, /45 điểm/);
    assert.match(nv6Row.textContent, /Chi phí Marketing \(không trừ hoa hồng Sales\)/);

    // Check NV012 row: 95 pts -> 0đ, close button disabled
    const nv12Btn = view.querySelector('button[data-loy-action="close_sales_points_payout"][data-staff-id="NV012"]');
    assert.ok(nv12Btn);
    assert.equal(nv12Btn.disabled, true, 'Sales with < 100 points (0đ payout) must have close button disabled');

    // Accountant triggers Chốt kỳ quy đổi for NV006
    const nv6Btn = view.querySelector('button[data-loy-action="close_sales_points_payout"][data-staff-id="NV006"]');
    assert.equal(nv6Btn.disabled, false);
    nv6Btn.click();
    await settle(20);
    const modalConfirm = host.querySelector('.ops-loy-modal .ops-loy-btn.is-primary');
    assert.ok(modalConfirm, 'Clicking Chốt kỳ quy đổi must open confirmation modal');
    modalConfirm.click();
    await settle(30);

    const closeCall = rpcCalls.find((c) => c.body?.action === 'close_sales_points_payout');
    assert.ok(closeCall, 'Confirming modal must invoke close_sales_points_payout');
    assert.equal(closeCall.body.staffId, 'NV006');
    assert.equal(closeCall.body.payoutVnd, 300000);
    assert.equal(closeCall.body.carriedForwardPoints, 45);
    assert.equal(closeCall.body.expenseGroup, 'MARKETING_EXPENSE');
    assert.equal(closeCall.body.deductedFromCommission, false);

    // Accountant MUST NOT see Manager approval button or premature disbursement button for unapproved 100-CTV milestone
    const msSec = host.querySelector('[data-sales-milestone-section="1"]');
    assert.ok(msSec);
    assert.equal(msSec.querySelector('[data-loy-action="approve_100ctv_milestone"]'), null, 'Accountant must NOT approve 100-CTV milestone');
    assert.equal(msSec.querySelector('[data-loy-action="disburse_100ctv_milestone"]'), null, 'Accountant must NOT disburse before Manager approval');
    assert.ok(msSec.querySelector('[data-milestone-gate="manager_required"]'), 'Must show Manager approval gate message');

    // 8-layer anti-fraud summary renders Q1-Q7, DUPLICATE_PHONE_REVIEW & expired holds action
    const afSec = host.querySelector('[data-ops-antifraud-summary="1"]');
    assert.ok(afSec);
    assert.match(afSec.textContent, /Giám sát chống gian lận 8 lớp/);
    assert.match(afSec.textContent, /Q3: Chặn tự giới thiệu/);
    assert.match(afSec.textContent, /Q7: Đang nợ điểm âm/);
    assert.match(afSec.textContent, /DUPLICATE_PHONE_REVIEW/);
    assert.match(afSec.textContent, /0909123456/);
    const relBtn = afSec.querySelector('button[data-loy-action="release_expired_voucher_holds"]');
    assert.ok(relBtn);
    relBtn.click();
    await settle(25);
    assert.ok(rpcCalls.some((c) => c.body?.action === 'release_expired_voucher_holds'));
    handle.destroy();
  });

  // 2) Manager View: EXPOSES Manager approval gate button "Duyệt thưởng mốc 100 CTV"
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const rpcCalls = [];
    const handle = await opsLoy.renderOpsLoyaltyView(host, {
      doc,
      actor: { email: 'smdn@timestravel.vn', staffRole: 'manager', isManager: true },
      client: {
        getOpsLoyaltyBoard: async () => ({
          ok: true,
          actorRole: 'manager',
          actorRoleLabel: 'Quản lý chi nhánh',
          scope: 'branch',
          permissions: { canApproveMilestone: true, canCloseSalesPayout: false, canSaveConfig: false },
          totals: {},
          ctvs: [],
          orders: [],
          proposals: [],
          config: { tiers: [] },
          salesPointsBoard: sharedSalesPointsBoard
        }),
        _request: async (url, init) => {
          rpcCalls.push({ url, body: init.body });
          return { ok: true };
        }
      }
    }, { tab: 'sales_points' });
    await settle(40);

    const approveBtn = host.querySelector('button[data-loy-action="approve_100ctv_milestone"][data-staff-id="NV006"]');
    assert.ok(approveBtn, 'Manager must see Duyệt thưởng mốc 100 CTV button');
    approveBtn.click();
    await settle(20);
    const confirmBtn = host.querySelector('.ops-loy-modal .ops-loy-btn.is-primary');
    assert.ok(confirmBtn);
    confirmBtn.click();
    await settle(30);

    const appCall = rpcCalls.find((c) => c.body?.action === 'approve_100ctv_milestone');
    assert.ok(appCall, 'Manager confirm must call approve_100ctv_milestone');
    assert.equal(appCall.body.staffId, 'NV006');
    assert.equal(appCall.body.bonusVnd, 1000000);
    assert.equal(appCall.body.expenseGroup, 'MARKETING_EXPENSE');
    assert.equal(appCall.body.deductedFromCommission, false);
    handle.destroy();
  });
});

test('v6.8.30 [TC04] Hygiene across all 3 owned files: Zero Unicode Emoji, Zero External CDN, Clean Inline SVG', () => {
  const ownedFiles = [
    'src/views/LoyaltyAdminPanel.js',
    'src/views/ops/OpsLoyaltyView.js',
    'src/views/SalesDashboard.js'
  ];
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/u;
  const cdnRe = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `${rel} must contain ZERO Unicode Emoji`);
    assert.equal(cdnRe.test(src), false, `${rel} must contain ZERO External CDN URLs`);
    assert.match(src, /http:\/\/www\.w3\.org\/2000\/svg/, `${rel} must use clean inline SVG`);
  }
});
