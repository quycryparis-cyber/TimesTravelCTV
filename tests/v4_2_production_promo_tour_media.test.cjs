'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function cell(text, number = null) {
  return { text: String(text ?? ''), number, links: [], bold: false, background: null, validation: false };
}

test('v4.2 Silk Path Grand Huế: TEXT_BENEFIT cells & vertical merges D21:D23 / D24:D25 preserve full Vietnamese text without VND/room/night', async () => {
  const parserSrc = fs.readFileSync(__pWork("RC6", "SOURCE-PRIVATE", "gas", "Parser.gs"), 'utf8');
  const syncSrc = fs.readFileSync(__pWork("RC6", "SOURCE-PRIVATE", "gas", "SyncEngine.gs"), 'utf8');
  const mod = { exports: {} };
  const ctx = {
    module: mod,
    exports: mod.exports,
    console,
    Date, Math, Number, String, Array, Object, Set, Map, RegExp, JSON, Error,
    CTV: {
      hash: (v) => 'a'.repeat(32),
      digest: (v) => 'b'.repeat(64)
    }
  };
  vm.runInNewContext(parserSrc + '\n' + syncSrc + '\nmodule.exports = { TimesSheet, CTVSync };', ctx);
  const { TimesSheet, CTVSync } = ctx.module.exports;

  // Build exact 2-table Silk Path Grand Huế structure (2026 unmerged D + 2027 vertically merged D21:D23 & D24:D25)
  const rows = Array.from({ length: 26 }, () => Array.from({ length: 5 }, () => cell('')));
  rows[0][1] = cell('SILK PATH GRAND HUẾ');
  rows[1][1] = cell('5 SAO');
  rows[2][0] = cell('DANH MỤC KHÁCH SẠN');
  rows[2][1] = cell('Địa chỉ: 02 Lê Lợi, Huế');
  rows[3][1] = cell('Hotline: 0234 397 5555');
  rows[4][1] = cell('Website: https://silkpathhotel.com');
  rows[5][0] = cell('Trạng thái duyệt'); rows[5][1] = cell('Đã duyệt'); rows[5][1].validation = ['Đang sửa', 'Đã duyệt'];
  rows[6][0] = cell('Thời gian đặt'); rows[6][1] = cell('Nay - 31/12/2027');
  rows[7][0] = cell('Thời gian lưu trú'); rows[7][1] = cell('01/08/2026 - 30/04/2027');
  rows[8][0] = cell('Ngày cập nhật'); rows[8][1] = cell('14/12/2026');
  rows[9][0] = cell('Người phụ trách'); rows[9][1] = cell('Ms. Hoa');

  // Table 1 (rows 11..17 -> 0-based 10..16): horizontal merge B12:C17, unmerged D13..D17
  rows[10][0] = cell('CHƯƠNG TRÌNH PROMOTION (01/08 - 31/12/2026)');
  rows[11][0] = cell('HẠNG PHÒNG'); rows[11][1] = cell('FLASH SALES'); rows[11][3] = cell('FLASH SALES TỪ 2 ĐÊM, THÊM QUYỀN LỢI'); rows[11][4] = cell('NGÀY ĐẶC BIỆT 31/12/2026');
  const r26 = [
    ['DELUXE', 1900000, 'Miễn phí 1 lần sử dụng dịch vụ Cổ phục hoặc An Hiên', 2300000],
    ['CLASSIC', 2050000, 'Miễn phí 1 lần sử dụng dịch vụ Cổ phục hoặc An Hiên', 2450000],
    ['PRE. CLASSIC', 2200000, 'Miễn phí 1 lần sử dụng dịch vụ Cổ phục hoặc An Hiên', 2600000],
    ['JUNIOR SUITE', 3700000, 'Tặng 1 set Hightea', 4100000],
    ['JUNIOR SUITE RIVER', 4200000, 'Tặng 1 set Hightea', 4600000]
  ];
  r26.forEach(([rm, p1, ben, p2], idx) => {
    rows[12 + idx][0] = cell(rm);
    rows[12 + idx][1] = cell(String(p1), p1);
    rows[12 + idx][3] = cell(ben);
    rows[12 + idx][4] = cell(String(p2), p2);
  });

  // Table 2 (rows 19..25 -> 0-based 18..24): vertical merges D21:D23 and D24:D25
  rows[18][0] = cell('PROMOTION 2027 update 14/12');
  rows[19][0] = cell('HẠNG PHÒNG');
  rows[19][1] = cell('03/01 - 06/02/2027');
  rows[19][2] = cell('11/02 - 15/04/2027');
  rows[19][3] = cell('FLASH SALES TỪ 2 ĐÊM, THÊM QUYỀN LỢI');
  rows[19][4] = cell('LỄ 30/04/2027');
  const r27 = [
    ['DELUXE', 1950000, 2050000, 'Miễn phí 1 lần sử dụng dịch vụ Cổ phục hoặc An Hiên', 2400000],
    ['CLASSIC', 2100000, 2200000, '', 2550000],
    ['PRE. CLASSIC', 2250000, 2350000, '', 2700000],
    ['JUNIOR SUITE', 3750000, 3850000, 'Tặng 1 set Hightea', 4200000],
    ['JUNIOR SUITE RIVER', 4250000, 4350000, '', 4700000]
  ];
  r27.forEach(([rm, p1, p2, ben, p3], idx) => {
    rows[20 + idx][0] = cell(rm);
    rows[20 + idx][1] = cell(String(p1), p1);
    rows[20 + idx][2] = cell(String(p2), p2);
    rows[20 + idx][3] = cell(ben);
    rows[20 + idx][4] = cell(String(p3), p3);
  });

  const merges = ['A11:E11', 'B12:C12', 'B13:C13', 'B14:C14', 'B15:C15', 'B16:C16', 'B17:C17', 'A19:E19', 'D21:D23', 'D24:D25'];
  const parsed = TimesSheet.parse({ gid: 1297867699, title: 'HUẾ_SILK PATH 5*', hidden: false, rows, merges });
  assert.equal(parsed.programs.length, 2, 'Must parse both 2026 promo and 2027 update 14/12');
  assert.equal(parsed.metadata.bookingPeriod, 'Nay - 31/12/2027');
  assert.equal(parsed.metadata.stayPeriod, '01/08/2026 - 30/04/2027');

  const pub = CTVSync.publicModel(parsed, 1297867699);
  const { buildRateTables, applyMarkupToTables } = await import('../src/views/BenchmarkHub.js');
  const { quoteStay } = await import('../src/PricingEngine.js');

  for (const prog of pub.programs) {
    const tables = applyMarkupToTables(buildRateTables(prog), 100000);
    assert.equal(tables.length, 1);
    const t = tables[0];
    const benColIdx = t.columns.findIndex(c => c.includes('THÊM QUYỀN LỢI'));
    assert.ok(benColIdx >= 2, 'Benefit column must exist in ' + prog.title);
    assert.ok(!t.columns[benColIdx].includes('VNĐ/phòng/đêm'), 'Benefit header must NOT have VNĐ/phòng/đêm: ' + t.columns[benColIdx]);
    assert.equal(t.textColumns[benColIdx], true);
    assert.equal(t.rows[0][benColIdx], 'Miễn phí 1 lần sử dụng dịch vụ Cổ phục hoặc An Hiên');
    assert.equal(t.rows[1][benColIdx], 'Miễn phí 1 lần sử dụng dịch vụ Cổ phục hoặc An Hiên');
    assert.equal(t.rows[2][benColIdx], 'Miễn phí 1 lần sử dụng dịch vụ Cổ phục hoặc An Hiên');
    assert.equal(t.rows[3][benColIdx], 'Tặng 1 set Hightea');
    assert.equal(t.rows[4][benColIdx], 'Tặng 1 set Hightea');
  }

  // Verify PricingEngine skips TEXT_BENEFIT safely and calculates 2027 stay cleanly
  const q = quoteStay({ ...pub, status: 'PUBLISHED' }, { from: '2027-01-10', to: '2027-01-12', rooms: 1, adults: 2, ages: [], market: 'domestic', segment: 'FIT', markup: 100000 }, { allowReference: true });
  assert.ok(q.offers.length >= 1, 'PricingEngine must quote 2027 promo without TEXT_BENEFIT interference');
  assert.equal(q.offers[0].ctvTotal, 1950000 * 2);
});

test('v4.2 Tour/Ticket thumbnails, uploadWebMedia & 2-way hotel metadata sync wiring', async () => {
  const { normalizeMediaUrl } = await import('../src/FirestoreCatalog.js');
  assert.equal(normalizeMediaUrl('https://drive.google.com/file/d/abc123XYZ/view?usp=sharing'), 'https://lh3.googleusercontent.com/d/abc123XYZ=w1200');
  assert.equal(normalizeMediaUrl('https://drive.google.com/uc?export=view&id=xyz789'), 'https://lh3.googleusercontent.com/d/xyz789=w1200');
  assert.equal(normalizeMediaUrl('https://drive.google.com/thumbnail?id=thumb999&sz=w1000'), 'https://lh3.googleusercontent.com/d/thumb999=w1200');

  const merged = fs.readFileSync(__pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs"), 'utf8');
  assert.ok(merged.includes("action==='uploadWebMedia'"), 'MergedCode must include uploadWebMedia Drive uploader');
  assert.ok(merged.includes('SETUP_PRODUCTION_SHEET_NOW'), 'MergedCode must include SETUP_PRODUCTION_SHEET_NOW');
  assert.ok(merged.includes('SUNWORLD'), 'parseTicketsFromSheet must scan VÉ SUNWORLD & VÉ VIN');
  assert.ok(merged.includes('metaEdits'), 'writeBackHotelToSheet_ must support 5 metadata edits');
  new Function(merged);

  const p4 = fs.readFileSync(__pRepo("assets", "prompt4.js"), 'utf8');
  assert.ok(p4.includes('priceEdits:changes'), 'openHotelEditDialog must send priceEdits matching WebAppApi.gs');
  assert.ok(p4.includes('bookingPeriod'), 'openHotelEditDialog must edit bookingPeriod & stayPeriod');

  const ds = fs.readFileSync(__pRepo("src", "views", "DesignStudio.js"), 'utf8');
  assert.ok(ds.includes('Ảnh bìa vé vui chơi (Thumbnail)'), 'Tickets tab must support thumbnail upload');

  const ver = JSON.parse(fs.readFileSync(__pRepo("version.json"), 'utf8'));
  assert.match(ver.version, /^(?:4\.(?:[2-9]|\d{2,})|[56]\.\d+)\.\d+$/);
  const sw = fs.readFileSync(__pRepo("sw.js"), 'utf8');
  assert.match(sw, /v(?:4\.(?:[2-9]|\d{2,})|[56]\.\d+)-pro-1/);
});

test('v4.2 Mobile Declutter, WCAG Contrast, Strict Auth Gate Lock, Open Tours & SunWorld/VinWonders Parser', () => {
  const html = fs.readFileSync(__pRepo("index.html"), 'utf8');
  const css = fs.readFileSync(__pRepo("assets", "prompt4.css"), 'utf8');
  const p5 = fs.readFileSync(__pRepo("assets", "pilot5.js"), 'utf8');
  const bh = fs.readFileSync(__pRepo("src", "views", "BenchmarkHub.js"), 'utf8');
  const ds = fs.readFileSync(__pRepo("src", "views", "DesignStudio.js"), 'utf8');

  // Strict Login Gate lock
  assert.ok(p5.includes('gateUserInteracting'), 'pilot5.js must lock gate when user interacts with tabs/inputs');
  assert.ok(!p5.includes('||savedAccessCode()'), 'syncGate must NOT unlock from unverified savedAccessCode()');
  assert.ok(css.includes('body.auth-locked #tt-side-drawer'), 'auth-locked must hide drawer and all main chrome');

  // Compact header + Banner toggle + Right Drawer + Single-row nav + Mobile Dropdowns
  assert.ok(html.includes('id="tt-banner-toggle"'), 'Must have banner collapse arrow button');
  assert.ok(html.includes('id="tt-drawer-open"'), 'Must have 3-bar menu drawer trigger');
  assert.ok(html.includes('id="tt-side-drawer"'), 'Must have right slide-out drawer');
  assert.ok(html.includes('id="tt-catalog-filter-toggle"'), 'Danh mục KS must have collapsible mobile filter toggle');
  assert.ok(ds.includes('ds-tabs-mobile-select'), 'DesignStudio must collapse 10 admin tabs into mobile select');
  assert.ok(bh.includes('tt-more-actions') && bh.includes('tt-markup-pills'), 'Hotel detail must group secondary actions and compact inline markup pills');
  assert.ok(bh.includes('tt-tour-open-policies'), 'Landtour detail must render all policy sections 100% open (no hidden <details>)');

  // WCAG AA contrast & zero pink remnants in v4.2 override block
  assert.ok(css.includes('.tt-quiet-luxury .tt-google-btn.primary-google'), 'Google button must use Quiet Luxury high contrast');
  assert.ok(css.includes('.tt-quiet-luxury .p4primary:hover'), 'Primary button hover must stay Terracotta/Copper, not pink');

  // Zero emojis in modified public UI files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const [name, content] of [['index.html', html], ['BenchmarkHub.js', bh], ['DesignStudio.js', ds], ['pilot5.js', p5]]) {
    assert.ok(!emojiRe.test(content), name + ' must contain zero emoji icons');
  }
});
