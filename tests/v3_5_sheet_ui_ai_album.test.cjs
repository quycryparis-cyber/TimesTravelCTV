'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = p => fs.readFileSync(p, 'utf8');

test('v3.5 UI: Google Sheet Mẫu 04 layout (Ville De Mont), 5-photo Bento strip, no duplicate đ VNĐ unit, no <details> arrows or boilerplate', () => {
  const bh = read('d:/TimesTravelCTV/src/views/BenchmarkHub.js');
  const css = read('d:/TimesTravelCTV/assets/prompt4.css');

  // Google Sheet frame, meta table, program banner, rate table, pastel green policy bars
  assert.match(bh, /tt-sheet-frame/);
  assert.match(bh, /tt-sheet-meta-table/);
  assert.match(bh, /tt-sheet-prog-banner/);
  assert.match(bh, /tt-sheet-rate-table/);
  assert.match(bh, /tt-sheet-sec-bar/);
  assert.match(bh, /tt-sheet-sec-rows tt-policy-list/);
  assert.match(bh, /tt-bento-gallery/);

  // No old boilerplate or duplicate "đ VNĐ" in starting price
  assert.ok(!bh.includes('Chương trình đối chiếu (chưa có bảng giá số tự động)'), 'Must remove AI/boilerplate filler');
  assert.ok(!bh.includes('formatPrice(hotel.minPrice + state.markup)} ${startUnit}'), 'Must not duplicate đ + VNĐ/phòng/đêm');
  assert.match(bh, /shortMoney\((?:hotel\.minPrice|val|ev\.amount) \+ state\.markup\)\} \$\{startUnit\}/);

  // CSS rules match Ville De Mont aesthetic (#D9EAD3 green bars, #C2185B header, #FDE5D4 peach banner)
  assert.match(css, /\.tt-sheet-sec-bar\{[\s\S]*?#D9EAD3/i);
  assert.match(css, /\.tt-sheet-prog-banner\{[\s\S]*?#FDE5D4/i);
  assert.match(css, /\.tt-sheet-rate-table thead th\.tt-sheet-col-room\{[\s\S]*?#C2185B/i);
  assert.match(css, /\.tt-bento-gallery\{/);
});

test('v3.5 Staff Directory: Sales ranked FIRST, Directors second, OP/Accountant/Back Office pushed to bottom', async () => {
  const { DEFAULT_COMPANY_DIRECTORY, sortStaffDirectory, classifyStaffGroup } = await import('file:///d:/TimesTravelCTV/src/FirestoreCatalog.js');
  const sorted = sortStaffDirectory(DEFAULT_COMPANY_DIRECTORY.staff);
  assert.equal(sorted.length, 20);

  // First 13 entries MUST ALL be Sales / Ticketing!
  const first13 = sorted.slice(0, 13);
  for (const s of first13) {
    assert.equal(classifyStaffGroup(s).key, 'sales', `Expected sales in top 13, got: ${s.name} — ${s.role}`);
  }
  // Mục 8 (Thẻ 7): Bùi Thị Thúy Chinh (Director of Sales) mặc định đứng cuối nhóm Đội ngũ Sales
  assert.match(first13[first13.length - 1].role, /Director of Sales/i);
  assert.match(first13[first13.length - 1].name, /Bùi Thị Thúy Chinh/i);

  // Accountants, OP, Tour Operator, AGM MUST all be in the bottom group (last 5 entries)
  const last5 = sorted.slice(-5);
  for (const s of last5) {
    assert.equal(classifyStaffGroup(s).key, 'backoffice', `Expected backoffice at bottom, got: ${s.name} — ${s.role}`);
  }
  assert.ok(last5.some(s => /Accountant/i.test(s.role)));
  assert.ok(last5.some(s => /^OP$/i.test(s.role)));
  assert.ok(last5.some(s => /AGM/i.test(s.role)));
});

test('v3.5 AI Photo Helper (0đ): Prompt frame, 5 multi-AI targets, URL parser, internal-only visibility & DesignStudio filter', async () => {
  const { buildAiPhotoPrompt, AI_PHOTO_TARGETS, parsePhotoUrlLines, isDriveFolderUrl } = await import('file:///d:/TimesTravelCTV/src/views/AiPhotoHelper.js');
  const prompt = buildAiPhotoPrompt({ hotelName: 'VILLE DE MONT MOUNTAIN RESORT 5*', province: 'Sa Pa', stars: 5, website: 'https://villedemont.com' });

  assert.match(prompt, /VILLE DE MONT MOUNTAIN RESORT 5\*/);
  assert.match(prompt, /Sa Pa/);
  assert.match(prompt, /5 sao/);
  assert.match(prompt, /https:\/\/villedemont\.com/);
  assert.match(prompt, /QUY TẮC CHO AI CHỌN ẢNH HIỂN THỊ TRÊN WEB CTV/);
  assert.match(prompt, /1\. Chọn đúng nguồn/);
  assert.match(prompt, /2\. Chọn ảnh bìa bằng cách so ở kích thước điện thoại/);
  assert.match(prompt, /3\. Chọn 4 ảnh phụ để kể tiếp câu chuyện/);

  const ids = AI_PHOTO_TARGETS.map(t => t.id);
  assert.deepEqual(ids, ['gemini', 'chatgpt', 'claude', 'perplexity', 'google_images']);
  assert.match(AI_PHOTO_TARGETS[0].buildUrl(prompt), /gemini\.google\.com/);
  assert.match(AI_PHOTO_TARGETS[1].buildUrl(prompt), /chatgpt\.com\/\?q=/);
  assert.match(AI_PHOTO_TARGETS[2].buildUrl(prompt), /claude\.ai\/new\?q=/);
  assert.match(AI_PHOTO_TARGETS[3].buildUrl(prompt), /perplexity\.ai\/\?q=/);

  const parsed = parsePhotoUrlLines('1. https://example.com/a.jpg\n2. https://example.com/b.png\nhttps://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl\nhttps://example.com/a.jpg');
  assert.deepEqual(parsed, ['https://example.com/a.jpg', 'https://example.com/b.png']);
  assert.equal(isDriveFolderUrl('https://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl'), true);

  // Verify internal-only gate in BenchmarkHub & prompt4.js + DesignStudio missing filter
  const bh = read('d:/TimesTravelCTV/src/views/BenchmarkHub.js');
  const p4 = read('d:/TimesTravelCTV/assets/prompt4.js');
  const ds = read('d:/TimesTravelCTV/src/views/DesignStudio.js');
  const html = read('d:/TimesTravelCTV/index.html');
  // v4.8 Mục #21: AI photo prompt banner removed from hotel detail page; AI helper stays in DesignStudio/Admin only
  assert.doesNotMatch(bh, /Bạn có muốn bổ sung ảnh vào album không/);
  assert.match(p4, /canManagePhotos=\(\)=>Boolean\(fbUserState\.isSuperAdmin\|\|fbUserState\.isAdmin\|\|fbUserState\.staffRole==='sales'\|\|fbUserState\.staffRole==='product_staff'\)/);
  assert.match(ds, /Chỉ hiện KS thiếu ảnh \(<3 ảnh/);
  assert.match(html, /id="tt-ai-photo-modal"/);
});

test('v3.5 MergedCode.gs, sw.js & Zero Emojis: syntax-clean, Sheet AI Photo Helper, albumUrl write-back, sw.js v3.5-pro-1', () => {
  const merged = read('d:/TimesTravelCTV/_work/RC6/SOURCE-PRIVATE/gas/MergedCode.gs');
  new vm.Script(merged, { filename: 'MergedCode.gs' });
  assert.match(merged, /const version='v\d+\.\d+-pro-331'/);
  assert.match(merged, /function menuAiPhotoHelper_\(\)/);
  assert.match(merged, /function saveAlbumUrlFromAiModal_\(/);
  assert.match(merged, /Tìm ảnh bằng AI \(0đ\) cho khách sạn đang mở/);
  assert.match(merged, /albumUpdated=true/);
  assert.match(merged, /breakApart\(\)/);

  const sw = read('d:/TimesTravelCTV/sw.js');
  assert.match(sw, /v\d+\.\d+-pro-1/);
  assert.match(sw, /\.\/src\/views\/AiPhotoHelper\.js/);

  // Zero emoji check across new/modified public files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const f of ['d:/TimesTravelCTV/src/views/AiPhotoHelper.js', 'd:/TimesTravelCTV/src/views/BenchmarkHub.js', 'd:/TimesTravelCTV/src/views/DesignStudio.js', 'd:/TimesTravelCTV/assets/prompt4.js', 'd:/TimesTravelCTV/index.html']) {
    const content = read(f);
    assert.equal(emojiRe.test(content), false, `Found disallowed emoji in ${f}`);
  }
});
