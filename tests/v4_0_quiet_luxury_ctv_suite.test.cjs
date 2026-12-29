'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = p => fs.readFileSync(p, 'utf8');

test('v4.0 Quiet Luxury Brand & QTV Theme Customizer: #133C31 emerald, #C47B5B copper, #A65E42 terracotta, times travel. wordmark, no pink mast logo', () => {
  const html = read(__pRepo("index.html"));
  const css = read(__pRepo("assets", "prompt4.css"));
  const ds = read(__pRepo("src", "views", "DesignStudio.js"));
  const p4 = read(__pRepo("assets", "prompt4.js"));

  assert.match(html, /meta name="times-release" content="v4\.\d+-pro"/);
  assert.match(html, /meta name="theme-color" content="#133C31"/);
  const fontReg = read(__pRepo("src", "utils", "FontRegistry.js"));
  assert.match(fontReg, /Playfair Display/);
  assert.match(fontReg, /Be Vietnam Pro/);
  assert.ok(!html.includes('fonts.googleapis.com'), 'v6.8.0 Zero-CDN removes Google Fonts CDN from index.html');
  assert.match(html, /class="prompt4 auth-locked tt-quiet-luxury"/);
  assert.match(html, /id="tt-brand-wordmark">times travel<span>\.<\/span><\/span>/);
  assert.match(html, /DU LỊCH NÂNG TẦM TRẢI NGHIỆM/);
  assert.ok(!html.includes('logo-timestravel.png'), 'Must remove old pink logo from index.html');

  // CSS palette & dynamic variables
  assert.match(css, /--tt-banner-bg:#133C31/);
  assert.match(css, /--tt-copper:#C47B5B/);
  assert.match(css, /--tt-cta:#A65E42/);
  assert.match(css, /\.tt-mobile-quote-bar/);

  // QTV theme color & logo customizer in DesignStudio + prompt4.js dynamic applicator
  assert.match(ds, /Tùy chỉnh màu Banner, Nút chính & Logo thương hiệu/);
  assert.match(ds, /Màu nền Banner đầu trang/);
  assert.match(ds, /Hiển thị ảnh Logo mới thay cho chữ thương hiệu/);
  assert.match(p4, /setProperty\('--tt-banner-bg'/);
  assert.match(p4, /setProperty\('--tt-cta'/);
});

test('v4.0 Forced Version Sync (PWA) & iPhone Detail Hang Fix: uncloseable 1-button popup + version.json uncached + vaultKey resolution', async () => {
  const ver = JSON.parse(read(__pRepo("version.json")));
  const pwa = read(__pRepo("assets", "pwa.js"));
  const sw = read(__pRepo("sw.js"));
  const pd = read(__pRepo("src", "PortalData.js"));
  const bh = read(__pRepo("src", "views", "BenchmarkHub.js"));

  assert.match(ver.version, /^[456]\.\d+\.\d+$/);
  assert.match(pwa, /const APP_VERSION='[456]\.\d+\.\d+'/);
  assert.match(pwa, /tt-force-update-overlay/);
  assert.match(pwa, /Cập nhật ngay/);
  assert.match(pwa, /ev\.key==='Escape'/);
  assert.match(pwa, /cache:'no-store'/);
  assert.match(sw, /version\.json/);
  assert.match(sw, /v[456]\.\d+-pro-1/);

  // iPhone hang fix: resolve vaultKey before skipping Firestore + detailRenderSeq race guard
  assert.match(pd, /const vk=this\.vaultKey\|\|await this\._resolveVaultKey\(\)/);
  assert.match(pd, /vaultKey:this\.vaultKey\|\|null/);
  assert.match(bh, /const mySeq = \+\+detailRenderSeq/);
  assert.match(bh, /mySeq !== detailRenderSeq/);
});

test('v4.0 CTV Tools: Client Quote hides CTV price, 4 Facebook Templates, Push Bonus & Milestone Progress (anti-split-booking)', async () => {
  const { buildClientQuoteText, FB_TEMPLATES, buildFbPostText, matchingProductBonuses, computeMilestoneProgress } =
    await import(__pUrl("src", "views", "CtvTools.js"));

  const hotel = { id: 'h1', hotelName: 'SHILLA MONOGRAM QUANGNAM DANANG 5*', province: 'Đà Nẵng', stars: 5, minPrice: 3200000 };
  const detail = {
    address: 'Lạc Long Quân, Điện Bàn',
    programs: [{
      title: 'Khuyến mãi 2026',
      includes: [{ text: 'Ăn sáng buffet cho 2 khách' }],
      children: [{ text: 'Trẻ dưới 6 tuổi miễn phí' }],
      surcharges: [{ text: 'Giường phụ 1.200.000đ/đêm' }],
      conditions: [{ text: 'Không hoàn hủy trong 7 ngày' }]
    }]
  };

  // Client enters custom selling total 15.000.000đ for 2 rooms x 2 nights (CTV cost was 12.800.000đ)
  const quote = buildClientQuoteText({
    hotel, detail, roomName: 'Deluxe Ocean View',
    fromDate: '2026-07-10', toDate: '2026-07-12', rooms: 2, adults: 4, children: 2, childAges: [4, 7],
    sellingTotal: 15000000
  });
  assert.match(quote, /SHILLA MONOGRAM/);
  assert.match(quote, /Deluxe Ocean View/);
  assert.match(quote, /2 phòng · 4 người lớn · 2 trẻ em \(tuổi: 4, 7\)/);
  assert.match(quote, /15\.000\.000\s?đ/);
  assert.ok(!quote.includes('12.800.000') && !quote.includes('3.200.000'), 'Customer quote MUST NOT leak CTV base price');

  // 6 Facebook templates (v6.11.52 M34.01: +Hot Trend, +Giá Shock)
  assert.equal(FB_TEMPLATES.length, 6);
  for (const t of FB_TEMPLATES) {
    const post = buildFbPostText({ hotel, detail, templateId: t.id, markup: 300000, ctvSignature: 'Zalo 0912.345.678' });
    assert.match(post, /SHILLA MONOGRAM/);
    assert.match(post, /3\.500\.000\s?đ/);
    assert.match(post, /Zalo 0912\.345\.678/);
  }

  // Push bonuses & room-night milestones (split bookings aggregated strictly per CTV UID; cancelled ignored; pending separated)
  const inc = {
    pushBonuses: [{ id: 'b1', hotelId: 'h1', title: 'Đẩy bán tuần này', reward: 'Thưởng +100k/đêm', active: true }],
    milestone: { title: 'Mốc Q3', tiers: [{ nights: 10, reward: 'Mức 1' }, { nights: 20, reward: 'Mức 2' }] }
  };
  assert.equal(matchingProductBonuses(inc, 'h1').length, 1);
  assert.equal(matchingProductBonuses(inc, 'h2').length, 0);

  const prog = computeMilestoneProgress(inc, [
    { ctvUid: 'u1', status: 'COMPLETED', rooms: 2, nights: 3 },   // 6 confirmed
    { ctvUid: 'u1', status: 'COMPLETED', rooms: 1, nights: 2 },   // +2 = 8 confirmed
    { ctvUid: 'u1', status: 'CONFIRMED', rooms: 1, nights: 3 },   // 3 pending ("tạm tính")
    { ctvUid: 'u1', status: 'CANCELLED', rooms: 5, nights: 2 },   // ignored
    { ctvUid: 'u2', status: 'COMPLETED', rooms: 10, nights: 1 }   // another CTV ignored
  ], 'u1');
  assert.equal(prog.confirmedNights, 8);
  assert.equal(prog.pendingNights, 3);
  assert.equal(prog.remaining, 2);
  assert.equal(prog.statusText, 'Đã hoàn thành 8/10 đêm phòng. Còn 2 đêm để đạt mốc.');
});

test('v4.0 PDF 6-Page Spec: Favorites store (guest + account), change detection & "Muốn Times làm gì cho bạn?" routing/idempotency', async () => {
  const { createCtvStore, FAVORITE_COPY } = await import(__pUrl("src", "views", "CtvHub.js"));
  const { SUPPORT_PRIMARY_TYPES, SUPPORT_EXTRA_TYPES, routeSupportOwner, makeIdempotencyKey, buildSuccessMessage } =
    await import(__pUrl("src", "views", "SupportIntake.js"));

  // Exact copy from PDF 2.2
  assert.equal(FAVORITE_COPY.empty, 'Thả tim khách sạn bạn hay xem, Times sẽ giúp bạn theo dõi cập nhật nhé.');
  assert.equal(FAVORITE_COPY.followHint, 'Có thay đổi về giá, ưu đãi hoặc chính sách, Times báo bạn nhé.');
  assert.equal(FAVORITE_COPY.pushPrompt, 'Bạn muốn nhận cập nhật ngay trên thiết bị này không?');

  const mem = new Map();
  const mockStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const store = createCtvStore(mockStorage);
  const h1 = { id: 'h1', hotelName: 'Prince Đà Nẵng', minPrice: 1200000, updatedAt: '2026-12-10' };

  const t1 = store.toggleFavorite(h1);
  assert.equal(t1.liked, true);
  assert.equal(store.isFavorite('h1'), true);

  // Re-syncing identical content MUST NOT trigger an update alert (PDF 2.4 #2)
  assert.equal(store.reconcileHotels([h1]).newCount, 0);
  // Real price change triggers alert & unread flag
  const h1Updated = { ...h1, minPrice: 1100000, updatedAt: '2026-12-14' };
  assert.equal(store.reconcileHotels([h1Updated]).newCount, 1);
  assert.equal(store.hasUnreadUpdate('h1'), true);
  // Unfavoriting stops unread notifications (PDF 2.4 #5)
  store.toggleFavorite(h1Updated);
  assert.equal(store.isFavorite('h1'), false);
  assert.equal(store.unreadCount(), 0);

  // "Muốn Times làm gì cho bạn?" 3 primary + 4 extra choices & routing
  assert.equal(SUPPORT_PRIMARY_TYPES.length, 3);
  assert.equal(SUPPORT_EXTRA_TYPES.length, 4);
  assert.equal(routeSupportOwner('add_price', 'sales01@timestravel.vn').ownerTeam, 'product');
  assert.equal(routeSupportOwner('better_price', 'sales01@timestravel.vn').ownerEmail, 'sales01@timestravel.vn');
  assert.equal(routeSupportOwner('better_price', '').ownerTeam, 'cskh_queue');
  assert.equal(routeSupportOwner('feedback_web', '').ownerTeam, 'web_admin');

  // Idempotency key deterministic on retry + exact 3 confirmation messages
  const p = { typeId: 'add_price', hotelName: 'Test KS', content: 'Cập nhật giá hè', senderUid: 'u1' };
  assert.equal(makeIdempotencyKey(p), makeIdempotencyKey(p));
  assert.match(buildSuccessMessage({ requestCode: 'TT-123456', isLoggedIn: true, hasContact: true }), /Yêu cầu của tôi/);
  assert.match(buildSuccessMessage({ requestCode: 'TT-123456', isLoggedIn: false, hasContact: true }), /liên hệ qua thông tin bạn đã để lại/);
  assert.match(buildSuccessMessage({ requestCode: 'TT-123456', isLoggedIn: false, hasContact: false }), /Cảm ơn bạn đã giúp Times hoàn thiện hơn nhé!/);
});

test('v4.0 Tickets, Flights, 5 Sheet Metadata Rows, MergedCode v4.0 & Zero Emojis', () => {
  const html = read(__pRepo("index.html"));
  const bh = read(__pRepo("src", "views", "BenchmarkHub.js"));
  const merged = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs"));

  new vm.Script(merged, { filename: 'MergedCode.gs' });
  assert.match(merged, /const version='v4\.\d+-pro-331'/);
  assert.match(merged, /bookingPeriod/);
  assert.match(merged, /stayPeriod/);
  assert.match(merged, /sheetUpdatedDate/);
  assert.match(merged, /picName/);
  assert.match(merged, /targetAudience/);
  assert.match(merged, /function parseTicketsFromSheet/);
  assert.match(merged, /function menuSeedAndSyncTickets_/);

  // Vé vui chơi (Mr. Toàn) & Vé máy bay (combovere.net / Ms. Hoa) + 5 metadata rows rendered
  assert.match(html, /data-hub-tab="tickets"[^>]*><span>Vé vui chơi<\/span>/);
  assert.match(html, /data-hub-tab="flights_link"[^>]*><span>Vé máy bay<\/span>/);
  assert.match(bh, /Mr\. Phùng Đức Toàn/);
  assert.match(bh, /https:\/\/combovere\.net/);
  assert.match(bh, /0356\.529\.628/);
  assert.match(bh, /Thời gian đặt/);
  assert.match(bh, /Thời gian lưu trú/);
  assert.match(bh, /Người phụ trách/);
  assert.match(bh, /Đối tượng áp dụng/);

  // Zero emojis across all new v4.0 public files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const f of [
    __pRepo("index.html"),
    __pRepo("assets", "pwa.js"),
    __pRepo("assets", "prompt4.js"),
    __pRepo("src", "views", "BenchmarkHub.js"),
    __pRepo("src", "views", "DesignStudio.js"),
    __pRepo("src", "views", "CtvTools.js"),
    __pRepo("src", "views", "CtvHub.js"),
    __pRepo("src", "views", "SupportIntake.js")
  ]) {
    assert.equal(emojiRe.test(read(f)), false, `Disallowed emoji found in ${f}`);
  }
});
