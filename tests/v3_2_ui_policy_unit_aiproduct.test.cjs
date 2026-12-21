'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = p => fs.readFileSync(p, 'utf8');

test('v3.2 UI: single-row nav, Quỹ phòng without /Commit, Commit/Voucher without Top Account, Company Strip & Contact Modal', () => {
  const html = read(__pRepo("index.html"));
  const hub = read(__pRepo("src", "views", "BenchmarkHub.js"));
  const ds = read(__pRepo("src", "views", "DesignStudio.js"));

  assert.match(html, /class="p4nav tt-single-nav"/);
  assert.match(html, /data-hub-tab="hotels"[^>]*><span>Khách sạn<\/span>/);
  assert.match(html, /data-hub-tab="inventory"[^>]*><span>Quỹ phòng<\/span>/);
  assert.match(html, /data-hub-tab="voucher"[^>]*><span>Commit \/ Voucher<\/span>/);
  assert.match(html, /data-hub-tab="landtours"[^>]*><span>Landtour &amp; Tour trọn gói<\/span>/);
  assert.doesNotMatch(html, /Quỹ phòng \/ Commit/i);
  assert.doesNotMatch(html, /Top Account/i);
  assert.doesNotMatch(html, /Vé đoàn \/ Combo/i);
  assert.doesNotMatch(hub, /tt-bm-tabs/);
  // v6.8.19 (Thẻ 17 #5): nav tab stays 'Commit / Voucher' (checked in html above); hotel cards inside Commit/Voucher may render Top Account fund badge
  assert.doesNotMatch(hub, /Voucher\s*\/\s*Top Account/i);
  assert.doesNotMatch(hub, /VNĐ\/căn\/đêm/);
  assert.match(hub, /VNĐ\/villa\/đêm/);
  assert.match(hub, /VNĐ\/phòng\/đêm/);
  assert.match(hub, /Album ảnh \(/);
  assert.match(hub, /tt-policy-list/);
  assert.match(hub, /tt-sheet-sec-bar|det\.open = true/);

  // Company strip + sticky backbar + contact modal
  assert.match(html, /id="tt-company-strip"/);
  assert.match(html, /0969\.024\.222/);
  assert.match(html, /timestravel\.vn/);
  assert.match(html, /combovere\.net/);
  assert.match(html, /id="tt-sticky-backbar"/);
  assert.match(html, /id="tt-contact-modal"/);

  // Robotic AI gray boilerplate removed
  assert.doesNotMatch(ds, /Thêm nhiều khung ảnh hoặc video ở đây/);
});

test('v3.2 CSS: 2-row desktop stay form & horizontal-only freeze pane on column 1', () => {
  const css = read(__pRepo("assets", "prompt4.css"));
  assert.match(css, /\.prompt4 \.search-body \.fields > \.guest-choice\{grid-column:1 \/ 3!important;grid-row:2!important/);
  assert.match(css, /\.prompt4 \.p4table th:first-child,\s*\.prompt4 \.p4table td:first-child\{[\s\S]*?position:sticky!important;\s*left:0!important;\s*top:auto!important;/);
  assert.match(css, /\.tt-sticky-backbar\{[\s\S]*?position:sticky;/);
  assert.match(css, /\.tt-policy-list\{/);
});

test('v3.2 Fast Login: parallel Firestore lookup, optimistic session hint & no redundant forceRefresh on signIn', () => {
  const p5 = read(__pRepo("assets", "pilot5.js"));
  const rc = read(__pRepo("src", "RequestClient.js"));
  assert.match(p5, /SESSION_HINT_KEY='tt_fb_session_hint_v1'/);
  assert.match(p5, /Promise\.all\(\[\s*fsAdminClient\.getAdminRecord/);
  assert.match(rc, /if\(!target\|\|this\._appliedRemember===wantLocal\)return;/);
});

test('v3.2 Directory: 20 staff members synced in DEFAULT_COMPANY_DIRECTORY', async () => {
  const mod = await import(__pUrl("src", "FirestoreCatalog.js"));
  assert.equal(mod.DEFAULT_COMPANY_DIRECTORY.hotline, '0969.024.222');
  assert.equal(mod.DEFAULT_COMPANY_DIRECTORY.staff.length, 20);
  assert.equal(mod.DEFAULT_COMPANY_DIRECTORY.staff[0].name, 'Mai Khánh Linh');
});

test('v3.2 Parser.gs: joins multi-column policy rows into single bullets, auto-detects Villa/Room units & smart default occupancy', () => {
  const parserSrc = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "Parser.gs"));
  const box = { console };
  vm.createContext(box);
  vm.runInContext(parserSrc, box, { filename: 'Parser.gs' });
  const TS = vm.runInContext('TimesSheet', box);

  // 1. Smart default occupancy
  assert.equal(TS.defaultOccupancyOfRoom('Deluxe Ocean View'), '2 NL');
  assert.equal(TS.defaultOccupancyOfRoom('Villa 1PN Pool View'), '2 NL');
  assert.equal(TS.defaultOccupancyOfRoom('Beachfront Villa 2PN'), '4 NL');
  assert.equal(TS.defaultOccupancyOfRoom('Garden Villa 3PN'), '6 NL');
  assert.equal(TS.defaultOccupancyOfRoom('Căn hộ 2BR Sea View'), '4 NL');
  assert.equal(TS.defaultOccupancyOfRoom('3 Bedroom Pool Villa'), '6 NL');

  // 2. Room vs Villa unit inference
  assert.equal(TS.inferRoomUnit('Deluxe Double/Twin', null, null), 'VND/room/night');
  assert.equal(TS.inferRoomUnit('Ocean View Pool Villa 2PN', null, null), 'VND/villa/night');
  assert.equal(TS.inferRoomUnit('Biệt thự hướng biển 3PN', 'VND/room/night', null), 'VND/villa/night');
  assert.equal(TS.inferRoomUnit('Combo 3N2Đ Deluxe', 'VND/package', null), 'VND/package');

  // 3. Multi-column Child Policy collapses cleanly (no 36-line cell explosion!)
  const cell = (text, number = null) => ({ text: String(text || ''), number, links: [], bold: false, background: null, validation: false });
  const rows = [
    [cell('← Danh mục khách sạn'), cell('SHILLA TEST 5*')],
    [cell('GIÁ CTV TIMES TRAVEL'), cell('★★★★★')],
    [cell('← Danh mục khách sạn'), cell('Địa chỉ: Hà Nội')],
    [cell(''), cell('Hotline: 0969024222')],
    [cell(''), cell('Website: https://timestravel.vn')],
    [cell('Album ảnh'), { text: 'XEM ALBUM ẢNH', number: null, links: ['https://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl'], bold: false, background: null, validation: false }],
    [cell(''), cell('')],
    [cell(''), cell('')],
    [cell(''), cell('')],
    [cell('Trạng thái duyệt'), { text: 'Đã duyệt', number: null, links: [], bold: false, background: null, validation: ['Đang sửa', 'Đã duyệt'] }],
    [cell('CHƯƠNG TRÌNH GIÁ HỢP ĐỒNG 2026')],
    [cell('HẠNG PHÒNG'), cell('SỐ KHÁCH'), cell('TRONG TUẦN (01/01/2026 - 31/12/2026)')],
    [cell('Deluxe Room'), cell(''), cell('2.500.000', 2500000)],
    [cell('Pool Villa 2PN'), cell(''), cell('8.900.000', 8900000)],
    [cell('CHÍNH SÁCH TRẺ EM')],
    [cell('Đối tượng'), cell('Hạng phòng'), cell('Phụ thu'), cell('Ghi chú')],
    [cell('Trẻ em thứ 1 (dưới 6 tuổi)'), cell('Tất cả hạng phòng'), cell('Miễn phí'), cell('Ở chung giường với bố mẹ')],
    [cell('Trẻ em thứ 1 (6 - 11 tuổi)'), cell('Tất cả hạng phòng'), cell('210.000'), cell('Bao gồm ăn sáng')]
  ];
  const parsed = TS.parse({ gid: 12345, title: 'HN_SHILLA TEST 5*', fileId: 'copy', merges: [], rows });
  assert.equal(parsed.metadata.albumUrl, 'https://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl');
  assert.equal(parsed.programs[0].children.length, 2);
  assert.match(parsed.programs[0].children[0].text, /Trẻ em thứ 1 \(dưới 6 tuổi\) — (?:Hạng phòng: )?Tất cả hạng phòng(?::| ·) (?:Phụ thu: )?Miễn phí (?:—|·) (?:Ghi chú: )?Ở chung giường với bố mẹ/);
  assert.equal(parsed.programs[0].prices[0].rows[0].rateCells[0].unit, 'VND/room/night');
  assert.equal(parsed.programs[0].prices[0].rows[1].rateCells[0].unit, 'VND/villa/night');
});

test('v3.2 MergedCode.gs & AI-Product-V2-Build54-Sync.md: syntax-clean, webhook endpoint present, zero leaked secrets', () => {
  const merged = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs"));
  new vm.Script(merged, { filename: 'MergedCode.gs' });
  assert.match(merged, /action==='aiProductSyncTab'/);
  assert.match(merged, /extractDriveAlbumPhotos_/);
  assert.match(merged, /parseCompanyDirectory/);

  const b54 = read(__pWork("AI-Product-V2-Build54-Sync.md"));
  assert.match(b54, /getActiveNationalSpreadsheetId_/);
  assert.match(b54, /notifyPortalSyncAfterCommit_/);
  assert.match(b54, /ttInferStandardUnit_/);
  assert.match(b54, /retryPortalSyncNow/);
  assert.doesNotMatch(b54, /AIzaSy[0-9A-Za-z_-]{30,}/);
  assert.doesNotMatch(b54, /TTCTV_[0-9a-f]{24,}/);
});
