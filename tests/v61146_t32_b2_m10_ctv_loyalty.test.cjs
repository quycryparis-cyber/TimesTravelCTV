'use strict';

/**
 * Times Travel CTV v6.11.46 (Thẻ 32 — Đợt 2/3 batch-2, worker b2-m10-ctv-loyalty, Mục #10 M10)
 * Kiểm thử 1:1 theo mẫu chốt IMG_28 (Mobile), IMG_29 (Desktop), IMG_27 (Đặc quyền thành viên):
 *  1. Thẻ thành viên thống nhất (0 tt-loy-stats-grid-2x2 cũ), mốc động trước 01/01/2027 (100/500)
 *     vs từ 01/01/2027 (200/1.000, bảo lưu không hạ hạng), 3 panel inline (Cách tính điểm >,
 *     Xem quyền lợi > đủ 4 hạng IMG_27, Quy định sử dụng >).
 *  2. Kho ưu đãi 2 thẻ cuống vé: Voucher sinh nhật (hồng pastel #FDEEE8 + SVG bánh 3 nến,
 *     mệnh giá theo hạng, 0 lộ chuỗi BDAY<YYYY>) & Voucher chào mừng (xanh mint #E4F4EC + SVG hộp quà,
 *     giữ badge Chưa mở, khóa nhận/áp dụng khi chưa mở).
 *  3. Đổi điểm lấy voucher ([10.1]): luôn đủ 4 ô 50k/100k/150k/200k; kiểm đủ ca 0 điểm,
 *     80 điểm (ô 50k nổi rõ + nút Đổi voucher 50.000đ + xác nhận ngắn chống double-click gọi API
 *     đúng 1 lần, 0 số dư âm, điểm xếp hạng giữ nguyên; 3 ô 100k/150k/200k mờ, bấm 100k báo cần thêm
 *     20 điểm & 0 đổi được), 250 điểm (cả 4 ô đổi được), fallback POST /api/loyalty-ledger & khóa pointDebt.
 *  4. Hygiene: 0 Unicode Emoji, 0 External CDN, 0 import src/views/ops/.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const settle = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F\u200D]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

async function withDom(url = 'https://ctv.timestravel.vn/#hub', width = 375, height = 812, fn) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  for (const k of keys) {
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : win[k],
      configurable: true,
      writable: true
    });
  }
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    return await fn({ win, doc: win.document, host });
  } finally {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  }
}

test('T32-M10 [TC01] Unified member card (0 tt-loy-stats-grid-2x2), dynamic thresholds pre-2027 (100/500) vs post-2027 (200/1.000 + floor protection), and 3 inline panels (Cách tính điểm / Xem quyền lợi IMG_27 / Quy định sử dụng)', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const css = readRepo('assets', 'prompt4.css');

  // CSS layout checks for Mobile 375px & Desktop 1440px (IMG_28 / IMG_29)
  assert.match(css, /\.tt-loy-m10-member-card\{[\s\S]*linear-gradient\(/);
  assert.match(css, /\.tt-loy-m10-ticket-stub\.is-birthday\{[\s\S]*background:#FDEEE8;/i);
  assert.match(css, /\.tt-loy-m10-ticket-stub\.is-welcome\{[\s\S]*background:#E4F4EC;/i);
  assert.match(css, /@media \(min-width:\s*960px\)[\s\S]*\.tt-loy-m10-member-grid\{[\s\S]*grid-template-columns:/);
  assert.match(css, /@media \(min-width:\s*960px\)[\s\S]*\.tt-loy-m10-redeem-grid\{[\s\S]*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);

  // 1) Pre-01/01/2027 (29/12/2026): thresholds are 100 Vàng / 500 Kim cương
  const pre2027Ms = Date.parse('2026-12-29T05:00:00Z');
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: pre2027Ms,
      loyaltyDetail: {
        summary: { tierKey: 'SILVER', tierPoints: 0, usablePoints: 0, pendingPoints: 0, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });

    // Zero legacy 2x2 stat tiles grid
    assert.equal(host.querySelector('.tt-loy-stats-grid-2x2'), null, 'Legacy tt-loy-stats-grid-2x2 MUST be removed');
    assert.equal(host.querySelector('[data-ctv-stats-grid-2x2]'), null);

    // Compact header: Điểm & Hạng | Cách tính điểm >
    assert.equal(host.querySelector('.tt-loy-m10-title').textContent.trim(), 'Điểm & Hạng');
    const guideBtn = host.querySelector('[data-ctv-points-guide-toggle="1"]');
    const guidePanel = host.querySelector('[data-ctv-points-guide-panel="1"]');
    assert.ok(guideBtn && guidePanel);
    assert.match(guideBtn.textContent, /Cách tính điểm/);
    assert.equal(guidePanel.hidden, true, 'Cách tính điểm panel must start collapsed');

    // Single unified membership card with SVG wave + medal SVG + exact copy
    const card = host.querySelector('[data-ctv-member-card="1"]');
    assert.ok(card, 'Unified membership card must render');
    assert.ok(card.querySelector('svg.tt-loy-m10-wave-bg'), 'Unified card must include subtle wave SVG');
    assert.ok(card.querySelector('[data-ctv-tier-medal="SILVER"]'), 'Must render SILVER SVG medal');
    assert.match(card.querySelector('[data-ctv-loyalty-stat="usable"]').textContent, /Điểm khả dụng[\s\S]*0[\s\S]*điểm[\s\S]*Tương đương 0đ[\s\S]*1 điểm = 1\.000đ/);
    assert.match(card.querySelector('[data-ctv-loyalty-stat="pending"]').textContent, /Điểm chờ[\s\S]*0 điểm[\s\S]*Cộng sau khi khách trả phòng và Times thu đủ tiền\./);
    assert.match(card.textContent, /Hạng hiện tại[\s\S]*Bạc/);
    assert.match(card.textContent, /0 điểm xếp hạng/);
    assert.match(card.textContent, /Vàng · 100 điểm/);
    assert.match(card.textContent, /Còn 100 điểm để lên hạng Vàng\./);
    assert.match(card.textContent, /Đổi voucher vẫn giữ nguyên điểm xếp hạng\./);

    // Toggle 1: Cách tính điểm >
    guideBtn.click();
    assert.equal(guidePanel.hidden, false);
    assert.equal(guideBtn.getAttribute('aria-expanded'), 'true');
    assert.match(guidePanel.textContent, /5 điểm \/ đêm phòng/);
    assert.match(guidePanel.textContent, /1 điểm \/ đêm phòng/);
    guideBtn.click();
    assert.equal(guidePanel.hidden, true);

    // Toggle 2: Xem quyền lợi > opens inline IMG_27 Đặc quyền thành viên (all 4 tiers)
    const benBtn = host.querySelector('[data-ctv-benefits-toggle="1"]');
    const benPanel = host.querySelector('[data-ctv-benefits-panel="1"]');
    assert.ok(benBtn && benPanel);
    assert.match(benBtn.textContent, /Xem quyền lợi/);
    assert.equal(benPanel.hidden, true, 'Xem quyền lợi panel must start collapsed');
    benBtn.click();
    assert.equal(benPanel.hidden, false);
    assert.equal(benBtn.getAttribute('aria-expanded'), 'true');
    const priv2027 = benPanel.querySelector('[data-ctv-privileges-2027="1"]');
    assert.ok(priv2027, 'IMG_27 Đặc quyền thành viên table must render inside Xem quyền lợi panel');
    assert.match(priv2027.textContent, /Đặc quyền thành viên/);
    assert.match(priv2027.textContent, /Bạc[\s\S]*0 điểm[\s\S]*5 điểm\/đêm[\s\S]*50\.000đ/);
    assert.match(priv2027.textContent, /Vàng[\s\S]*200 điểm[\s\S]*6 điểm\/đêm[\s\S]*100\.000đ/);
    assert.match(priv2027.textContent, /Kim cương[\s\S]*1\.000 điểm[\s\S]*7 điểm\/đêm[\s\S]*200\.000đ/);
    assert.match(priv2027.textContent, /Platinum[\s\S]*Sắp ra mắt/i);
    assert.match(priv2027.textContent, /1 điểm = 1\.000đ · Voucher sinh nhật 1 lần\/năm/);
    assert.match(priv2027.textContent, /Đặt ngoài Web: 1 điểm\/đêm phòng, áp dụng cho mọi hạng\./);

    // Toggle 3: Quy định sử dụng >
    const rulesBtn = host.querySelector('[data-ctv-usage-rules-toggle="1"]');
    const rulesPanel = host.querySelector('[data-ctv-usage-rules-panel="1"]');
    assert.ok(rulesBtn && rulesPanel);
    assert.match(rulesBtn.textContent, /Quy định sử dụng/);
    assert.equal(rulesPanel.hidden, true, 'Quy định sử dụng panel must start collapsed');
    rulesBtn.click();
    assert.equal(rulesPanel.hidden, false);
    assert.match(rulesPanel.textContent, /Tối đa 1 voucher\/đơn/);
    assert.match(rulesPanel.textContent, /Không cộng dồn/);
  });

  // Pre-2027 Gold (120 pts) -> target is Kim cương 500 điểm (380 remaining)
  await withDom('https://ctv.timestravel.vn/#hub', 1440, 900, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: pre2027Ms,
      loyaltyDetail: {
        summary: { tierPoints: 120, usablePoints: 80, pendingPoints: 15, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });
    const card = host.querySelector('[data-ctv-member-card="1"]');
    assert.ok(card.querySelector('[data-ctv-tier-medal="GOLD"]'));
    assert.match(card.textContent, /Kim cương · 500 điểm/);
    assert.match(card.textContent, /Còn 380 điểm để lên hạng Kim cương\./);
  });

  // 2) From 01/01/2027 (15/01/2027): thresholds switch to 200 Vàng / 1.000 Kim cương + recognizedMinTierKey preserved
  const post2027Ms = Date.parse('2027-01-15T05:00:00Z');
  await withDom('https://ctv.timestravel.vn/#hub', 1440, 900, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: post2027Ms,
      loyaltyDetail: {
        summary: { tierPoints: 0, usablePoints: 0, pendingPoints: 0, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });
    const card = host.querySelector('[data-ctv-member-card="1"]');
    assert.match(card.textContent, /Vàng · 200 điểm/);
    assert.match(card.textContent, /Còn 200 điểm để lên hạng Vàng\./);
  });

  await withDom('https://ctv.timestravel.vn/#hub', 1440, 900, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: post2027Ms,
      loyaltyDetail: {
        summary: { tierKey: 'GOLD', recognizedMinTierKey: 'GOLD', tierPoints: 140, usablePoints: 140, pendingPoints: 0, pointDebt: 0 },
        config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
      }
    });
    const card = host.querySelector('[data-ctv-member-card="1"]');
    assert.ok(card.querySelector('[data-ctv-tier-medal="GOLD"]'), 'Recognized GOLD floor must NOT downgrade after 01/01/2027');
    assert.match(card.textContent, /Kim cương · 1\.000 điểm/);
    assert.match(card.textContent, /Còn 860 điểm để lên hạng Kim cương\./);
    assert.ok(card.querySelector('[data-ctv-recognized-floor-note="1"]'));
  });
});

test('T32-M10 [TC02] Kho ưu đãi: 2 ticket-stub cards (Birthday pink #FDEEE8 + cake SVG, Welcome mint #E4F4EC + gift SVG), Chưa mở stays locked, 0 BDAY<YYYY> leak', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const post2027Ms = Date.parse('2027-02-01T05:00:00Z');

  for (const [tierPoints, expectedTierShort, expectedBdayVnd] of [
    [0, 'Bạc', '50.000đ'],
    [250, 'Vàng', '100.000đ'],
    [1200, 'Kim cương', '200.000đ']
  ]) {
    await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
      const store = ctvHub.createCtvStore(win.localStorage);
      let welcomeClaimCalls = 0;
      ctvHub.renderCtvCorner(host, {
        store,
        hotels: [],
        initialTab: 'rewards',
        nowMs: post2027Ms,
        loyaltyDetail: {
          summary: { tierPoints, usablePoints: 0, pendingPoints: 0, pointDebt: 0 },
          config: { pointValueVnd: 1000, webPointsEffectiveFrom: '2027-01-01' }
        },
        onClaimWelcome: () => { welcomeClaimCalls += 1; }
      });

      const vault = host.querySelector('[data-ctv-voucher-vault="1"]');
      assert.ok(vault);
      assert.match(vault.querySelector('.tt-loy-m10-sec-title').textContent, /Kho ưu đãi/);
      assert.match(vault.querySelector('.tt-loy-m10-sec-sub').textContent, /Chỉ khi bạn tự đặt trên web · Tối đa 1 voucher\/đơn/);

      // 1) Birthday ticket stub
      const bday = vault.querySelector('[data-voucher-source="BIRTHDAY"]');
      assert.ok(bday);
      assert.ok(bday.querySelector('.tt-loy-m10-ticket-stub.is-birthday svg.is-birthday'), 'Birthday stub must have inline cake SVG');
      assert.equal(bday.querySelector('[data-voucher-amount="BIRTHDAY"]').textContent.trim(), expectedBdayVnd);
      assert.equal(bday.querySelector('[data-voucher-status-badge="BIRTHDAY"]').textContent.trim(), 'Theo ngày sinh');
      assert.match(bday.querySelector('.tt-loy-m10-ticket-meta').textContent, new RegExp(`Hạng ${expectedTierShort} · Hạn 30 ngày`));

      // Expand Birthday Chi tiết > inline
      const bdayToggle = bday.querySelector('[data-voucher-detail-toggle="BIRTHDAY"]');
      const bdayBody = bday.querySelector('[data-voucher-detail-body="BIRTHDAY"]');
      assert.equal(bdayBody.hidden, true);
      bdayToggle.click();
      assert.equal(bdayBody.hidden, false);
      assert.match(bdayBody.textContent, /1\.000\.000đ/);

      // 2) Welcome ticket stub (MUST remain Chưa mở and locked — NEVER auto-enabled!)
      const welcome = vault.querySelector('[data-voucher-source="WELCOME"]');
      assert.ok(welcome);
      assert.equal(welcome.getAttribute('data-program-enabled'), 'false', 'Welcome program MUST NOT auto-enable');
      assert.ok(welcome.querySelector('.tt-loy-m10-ticket-stub.is-welcome svg.is-welcome'), 'Welcome stub must have inline gift SVG');
      assert.equal(welcome.querySelector('[data-voucher-amount="WELCOME"]').textContent.trim(), '200.000đ');
      assert.equal(welcome.querySelector('[data-voucher-status-badge="WELCOME"]').textContent.trim(), 'Chưa mở');
      assert.equal(welcome.querySelector('.tt-loy-m10-ticket-meta').textContent.trim(), 'Đơn đầu tiên · Hạn 60 ngày');
      assert.equal(welcome.querySelector('[data-claim-welcome-btn]'), null, 'Closed Welcome voucher MUST NOT show claim button');

      // Expand Welcome Chi tiết > inline: readable terms, still locked!
      const welToggle = welcome.querySelector('[data-voucher-detail-toggle="WELCOME"]');
      const welBody = welcome.querySelector('[data-voucher-detail-body="WELCOME"]');
      assert.equal(welBody.hidden, true);
      welToggle.click();
      assert.equal(welBody.hidden, false);
      assert.ok(welBody.querySelector('[data-program-off-notice="WELCOME"]'));
      assert.equal(welcome.querySelector('[data-claim-welcome-btn]'), null);
      assert.equal(welcomeClaimCalls, 0);

      // ZERO technical BDAY<YYYY> string anywhere in rendered DOM!
      assert.doesNotMatch(host.textContent, /BDAY<YYYY>|BDAY<|MaCTV/i, 'Must NEVER leak BDAY<YYYY>-<MaCTV> technical pattern');
    });
  }
});

test('T32-M10 [TC03] Đổi điểm lấy voucher ([10.1]): 0 pts, 80 pts (50k eligible + confirm + anti-double-click + 100k/150k/200k shortfall), 250 pts (all 4 eligible), fetch fallback & pointDebt lock', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');
  const nowMs = Date.parse('2027-02-10T05:00:00Z');

  // Case A: 0 điểm -> all 4 tiles visible & insufficient, 0 redeem CTA
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 0, usablePoints: 0, pendingPoints: 0, pointDebt: 0 } }
    });

    const tiles = [...host.querySelectorAll('[data-redeem-tier-points]')];
    assert.deepEqual(tiles.map((b) => b.getAttribute('data-redeem-tier-points')), ['50', '100', '150', '200']);
    assert.ok(tiles.every((b) => b.classList.contains('is-insufficient') && b.getAttribute('data-redeem-eligible') === 'false'));
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null, '0 pts must NOT render redeem CTA');
    assert.equal(host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 50 điểm để đổi voucher 50.000đ.');

    // Click 200.000đ tile -> updates shortfall to 200 điểm, still no redeem CTA
    tiles[3].click();
    assert.equal(host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 200 điểm để đổi voucher 200.000đ.');
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);
  });

  // Case B: 80 điểm (exact brief milestone!) -> 50k eligible + redeem + confirm + anti-double-click; 100k/150k/200k muted
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    const apiCalls = [];
    let resolveDeferred = null;

    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 80, usablePoints: 80, pendingPoints: 10, pointDebt: 0 } },
      onRedeemVoucher: (payload) => {
        apiCalls.push(payload);
        return new Promise((resolve) => {
          resolveDeferred = () => resolve({
            ok: true,
            voucherCode: 'TTVC-2027-0001',
            voucher: {
              id: 'vc-50k-1',
              voucherCode: 'TTVC-2027-0001',
              sourceType: 'POINT_REDEEM',
              title: 'Voucher đổi điểm 50.000đ',
              valueVnd: 50000,
              status: 'AVAILABLE',
              expiresAt: '2027-08-09T05:00:00Z'
            }
          });
        });
      }
    });

    const getTile = (pts) => host.querySelector(`[data-redeem-tier-points="${pts}"]`);
    assert.equal(getTile(50).classList.contains('is-eligible'), true, '50k tile MUST be eligible at 80 points');
    assert.equal(getTile(50).getAttribute('data-redeem-eligible'), 'true');
    for (const p of [100, 150, 200]) {
      assert.equal(getTile(p).classList.contains('is-insufficient'), true, `${p}pt tile MUST be insufficient at 80 points`);
      assert.equal(getTile(p).getAttribute('data-redeem-eligible'), 'false');
    }

    // Click 100.000đ -> exact shortfall message "Bạn cần thêm 20 điểm để đổi voucher 100.000đ." and NO redeem button!
    getTile(100).click();
    assert.equal(host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 20 điểm để đổi voucher 100.000đ.');
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null, 'Insufficient 100k tile MUST NOT show redeem button');

    // Click 50.000đ -> shows "Đổi voucher 50.000đ" button
    getTile(50).click();
    const triggerBtn = host.querySelector('[data-ctv-redeem-trigger-btn="1"]');
    assert.ok(triggerBtn, 'Eligible 50k tile must show Đổi voucher 50.000đ CTA');
    assert.equal(triggerBtn.textContent.trim(), 'Đổi voucher 50.000đ');
    assert.equal(apiCalls.length, 0);

    // Click trigger -> opens short inline confirmation box (still 0 API calls!)
    triggerBtn.click();
    const confirmBox = host.querySelector('[data-ctv-redeem-confirm-box="1"]');
    assert.ok(confirmBox, 'Must open inline confirmation box before calling API');
    assert.match(confirmBox.textContent, /50 điểm/);
    assert.match(confirmBox.textContent, /50\.000đ/);
    assert.match(confirmBox.textContent, /180 ngày/);
    assert.equal(apiCalls.length, 0);

    // Click Hủy -> closes confirm box without calling API
    host.querySelector('[data-ctv-redeem-cancel-btn="1"]').click();
    assert.equal(host.querySelector('[data-ctv-redeem-confirm-box="1"]'), null);
    assert.equal(apiCalls.length, 0);

    // Re-open confirm box and double-click Xác nhận đổi rapidly -> API called EXACTLY ONCE!
    host.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
    const confirmBtn = host.querySelector('[data-ctv-redeem-confirm-btn="1"]');
    confirmBtn.click();
    confirmBtn.click();
    assert.equal(apiCalls.length, 1, 'Double-clicking Xác nhận đổi MUST invoke API exactly once');
    assert.equal(apiCalls[0].points, 50);
    assert.equal(apiCalls[0].valueVnd, 50000);

    // Resolve API -> usablePoints drops to 30 (no negative balance), tierPoints stays 80, all 4 tiles now insufficient, voucher added!
    resolveDeferred();
    await settle(30);

    assert.equal(host.querySelector('[data-ctv-loyalty-stat="usable"] .tt-loy-m10-big-num').textContent.trim(), '30');
    assert.match(host.querySelector('[data-ctv-loyalty-stat="usable"]').textContent, /Tương đương 30\.000đ/);
    assert.match(host.querySelector('[data-ctv-loyalty-stat="tier-points"]').textContent, /80 điểm xếp hạng/, 'Ranking points MUST remain 80 after redeeming voucher');
    assert.equal(getTile(50).classList.contains('is-insufficient'), true, 'After balance drops to 30, 50k tile becomes insufficient');
    assert.equal(host.querySelector('[data-ctv-redeem-shortfall="1"]').textContent.trim(), 'Bạn cần thêm 20 điểm để đổi voucher 50.000đ.');
    assert.ok(host.querySelector('[data-ctv-redeem-feedback="success"]'));
    assert.ok(host.querySelector('[data-voucher-id="vc-50k-1"]'), 'Newly redeemed voucher must render in Voucher của tôi');
  });

  // Case C: 250 điểm -> ALL 4 tiles eligible & redeemable (redeem 200k -> 50 left -> 50k still eligible!)
  await withDom('https://ctv.timestravel.vn/#hub', 1440, 900, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    const apiCalls = [];
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 250, usablePoints: 250, pendingPoints: 0, pointDebt: 0 } },
      onRedeemVoucher: async (payload) => {
        apiCalls.push(payload);
        return { ok: true, voucherCode: 'TTVC-2027-0200' };
      }
    });

    const tiles = [...host.querySelectorAll('[data-redeem-tier-points]')];
    assert.ok(tiles.every((b) => b.classList.contains('is-eligible') && b.getAttribute('data-redeem-eligible') === 'true'), 'At 250 pts all 4 tiles MUST be eligible');

    tiles[3].click(); // Select 200.000đ
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn="1"]').textContent.trim(), 'Đổi voucher 200.000đ');
    host.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
    host.querySelector('[data-ctv-redeem-confirm-btn="1"]').click();
    await settle(30);

    assert.equal(apiCalls.length, 1);
    assert.equal(apiCalls[0].points, 200);
    assert.equal(host.querySelector('[data-ctv-loyalty-stat="usable"] .tt-loy-m10-big-num').textContent.trim(), '50');
    assert.equal(host.querySelector('[data-redeem-tier-points="50"]').getAttribute('data-redeem-eligible'), 'true');
    assert.equal(host.querySelector('[data-redeem-tier-points="100"]').getAttribute('data-redeem-eligible'), 'false');
  });

  // Case D: Default API fallback POST /api/loyalty-ledger when onRedeemVoucher is omitted
  await withDom('https://ctv.timestravel.vn/#hub', 1440, 900, async ({ win, host }) => {
    const prevFetch = globalThis.fetch;
    const fetched = [];
    globalThis.fetch = async (url, init) => {
      fetched.push({ url, method: init?.method, headers: init?.headers, body: JSON.parse(init?.body || '{}') });
      return { ok: true, status: 200, json: async () => ({ ok: true, voucherCode: 'TTVC-API-50' }) };
    };
    try {
      const store = ctvHub.createCtvStore(win.localStorage);
      ctvHub.renderCtvCorner(host, {
        store,
        hotels: [],
        initialTab: 'rewards',
        nowMs,
        user: { uid: 'u-ctv-1', getToken: async () => 'tok-test-123' },
        loyaltyDetail: { summary: { tierPoints: 60, usablePoints: 60, pendingPoints: 0, pointDebt: 0 } }
      });
      host.querySelector('[data-ctv-redeem-trigger-btn="1"]').click();
      host.querySelector('[data-ctv-redeem-confirm-btn="1"]').click();
      await settle(30);

      assert.equal(fetched.length, 1);
      assert.equal(fetched[0].url, '/api/loyalty-ledger');
      assert.equal(fetched[0].body.action, 'redeem_points_for_voucher');
      assert.equal(fetched[0].body.channel, 'web');
      assert.equal(fetched[0].body.points, 50);
      assert.equal(fetched[0].headers.Authorization, 'Bearer tok-test-123');
      assert.equal(host.querySelector('[data-ctv-loyalty-stat="usable"] .tt-loy-m10-big-num').textContent.trim(), '10');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  // Case E: pointDebt > 0 blocks all redemption tiles
  await withDom('https://ctv.timestravel.vn/#hub', 375, 812, async ({ win, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    let calls = 0;
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs,
      loyaltyDetail: { summary: { tierPoints: 120, usablePoints: 200, pendingPoints: 0, pointDebt: 25 } },
      onRedeemVoucher: () => { calls += 1; }
    });
    assert.ok(host.querySelector('[data-ctv-redeem-locked="1"][data-ctv-point-debt="25"]'));
    const tiles = [...host.querySelectorAll('[data-redeem-tier-points]')];
    assert.equal(tiles.length, 4);
    assert.ok(tiles.every((b) => b.disabled === true));
    assert.equal(host.querySelector('[data-ctv-redeem-trigger-btn]'), null);
    tiles[0].onclick();
    assert.equal(calls, 0);
  });
});

test('T32-M10 [TC04] Hygiene & Zero-KB CTV Isolation: 0 Unicode Emoji, 0 External CDN, 0 src/views/ops/ import, 0 BDAY<YYYY> template', () => {
  const ownedFiles = [
    ['src', 'views', 'CtvHub.js'],
    ['assets', 'prompt4.css'],
    ['tests', 'v61146_t32_b2_m10_ctv_loyalty.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const rel = parts.join('/');
    const src = readRepo(...parts);
    const em = src.match(STRICT_EMOJI_RE);
    assert.equal(em, null, `Unicode Emoji "${em?.[0]}" forbidden in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN forbidden in ${rel}`);
  }

  const hubSrc = readRepo('src', 'views', 'CtvHub.js');
  assert.equal(/(?:src\/views\/ops\/|\.\/ops\/|VisualEditor|LoyaltyAdminPanel)/.test(hubSrc), false, 'CtvHub.js MUST keep Zero-KB CTV Isolation');
  assert.equal(/BDAY<YYYY>/i.test(hubSrc), false, 'CtvHub.js MUST NOT contain BDAY<YYYY> template text');
  assert.equal(/tt-loy-stats-grid-2x2/.test(hubSrc), false, 'CtvHub.js MUST NOT render old tt-loy-stats-grid-2x2');
});
