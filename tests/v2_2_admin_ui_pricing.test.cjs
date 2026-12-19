'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('v2.2: No date-vn overlap span, Network-First sw.js, 680px 4-tab gate, white hotel cover, Back/Home buttons & zero AI boilerplate', () => {
  const idx = read('index.html');
  const cat = read('catalog.html');
  const css = read('assets/prompt4.css');
  const sw = read('sw.js');
  const p4 = read('assets/prompt4.js');
  const bh = read('src/views/BenchmarkHub.js');

  // 1. No date-vn overlap elements in HTML
  assert.ok(!idx.includes('class="date-vn"'), 'index.html must not contain date-vn overlay');
  assert.ok(!cat.includes('class="date-vn"'), 'catalog.html must not contain date-vn overlay');
  assert.match(idx, /v\d+\.\d+-pro/, 'index.html must declare release tag');

  // 2. Network-First for CSS/JS in sw.js
  assert.match(sw, /v\d+\.\d+-pro-\d+/, 'sw.js cache version must be updated');
  assert.ok(sw.includes('isCodeOrDoc'), 'sw.js must use Network-First for CSS and JS');

  // 3. Wider 680px gate card with 4 tabs on 1 line & white hotel header
  assert.ok(css.includes('width:min(680px,100%)'), 'Gate card must be widened to 680px');
  assert.ok(css.includes('border-left:5px solid var(--tt-rose)'), 'Hotel cover must use crisp white card with rose border');
  assert.ok(css.indexOf('.prompt4 .p4nav .action.active') > css.indexOf('.prompt4 .action.soft'), 'Active nav tab must override .action.soft');

  // 4. Back & Home navigation buttons present (v6.0 uses single compact #tt-sticky-backbar icon buttons)
  assert.ok(idx.includes('tt-go-home') && idx.includes('Quay lại') && idx.includes('Trang chủ'), 'Back and Home buttons must exist');
  assert.ok(idx.includes('tt-sticky-back') && idx.includes('tt-sticky-home'), 'Sticky Back and Home buttons must exist');

  // 5. No AI-sounding copy or Admin Code modal
  for (const banned of ['Hiện giá từng đêm trước, tổng sau', 'Giá tham khảo tự tính từ Sheet', 'Chọn số tiền cộng thêm:', 'tt-admin-modal', 'Mã quản trị viên QTV']) {
    assert.ok(!idx.includes(banned) && !p4.includes(banned) && !bh.includes(banned), `Must remove "${banned}"`);
  }

  // 6. Rate tables preserve distinct colLabel columns and format merged numbers as VNĐ
  assert.ok(p4.includes('colHeaderLabel') && p4.includes('fmtCellMoney'), 'prompt4.js must preserve column headers and format money');
  assert.ok(bh.includes('colHeaderLabel') && bh.includes('fmtCellMoney'), 'BenchmarkHub.js must preserve column headers and format money');
});

test('v2.2: Email-only Super Admin (book.timestravel@gmail.com) + 8 granular permissions + Firestore Rules protection', async () => {
  const fc = await import('file://' + path.join(ROOT, 'src/FirestoreCatalog.js').replace(/\\/g, '/'));
  assert.equal(fc.SUPER_ADMIN_EMAIL, 'book.timestravel@gmail.com');
  assert.ok(fc.ADMIN_PERMISSIONS.length >= 8, 'Must have at least 8 granular permissions');
  const defaults = fc.defaultAdminPermissions();
  assert.equal(Object.values(defaults).every(v => v === true), true, 'All permissions must be ticked by default');

  const client = new fc.FirestoreCatalog({ projectId: 'timestravelctv', fetcher: async () => ({ ok: true, status: 200, json: async () => ({ fields: {} }) }) });
  await assert.rejects(() => client.deleteAdminRecord('book.timestravel@gmail.com', 'tok'), /SUPER_ADMIN_IMMUTABLE/);
  await assert.rejects(() => client.saveAdminRecord({ email: 'book.timestravel@gmail.com' }, 'tok'), /SUPER_ADMIN_IMMUTABLE/);

  const rulesPath = __pWork("RC6", "SOURCE-PRIVATE", "firebase", "firestore.rules");
  if (fs.existsSync(rulesPath)) {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    assert.ok(rules.includes("authEmail() == 'book.timestravel@gmail.com'"), 'Firestore rules must pin Super Admin');
    assert.ok(rules.includes("email_verified', false) == true"), 'Firestore rules must require verified email for delegated admins');
    assert.match(rules, /(?:admin|staff)Email != 'book\.timestravel@gmail\.com'/, 'Firestore rules must forbid deleting Super Admin');
  }
});

test('v2.2: Zero emoji icons across all public HTML and JS files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}]/gu;
  const files = ['index.html', 'catalog.html', 'assets/prompt4.js', 'assets/pilot5.js', 'src/views/BenchmarkHub.js', 'src/views/DesignStudio.js', 'src/FirestoreCatalog.js', 'src/PricingEngine.js'];
  for (const rel of files) {
    const txt = read(rel);
    const hits = txt.match(emojiRe) || [];
    assert.equal(hits.length, 0, `${rel} contains unexpected emoji(s): ${hits.join(', ')}`);
  }
});
