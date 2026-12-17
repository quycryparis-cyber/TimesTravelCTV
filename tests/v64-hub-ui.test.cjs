'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function createMiniDoc() {
  const mkEl = (tag) => {
    const node = {
      tagName: String(tag || '').toUpperCase(),
      className: '',
      textContent: '',
      children: [],
      attrs: {},
      classList: {
        add(c) {
          const cur = node.className ? node.className.split(/\s+/).filter(Boolean) : [];
          if (!cur.includes(c)) cur.push(c);
          node.className = cur.join(' ');
        }
      },
      setAttribute(k, v) { node.attrs[k] = String(v); },
      getAttribute(k) { return node.attrs[k] ?? null; },
      appendChild(it) {
        if (it != null) node.children.push(it);
        return it;
      },
      append(...items) {
        for (const it of items) {
          if (it != null) node.children.push(it);
        }
      }
    };
    return node;
  };
  return { createElement: (tag) => mkEl(tag) };
}

test('v6.4 Mục 5 (NO_CHANGE Guard) & Mục 2: index.html keeps pink hero banner and Tra kỳ nghỉ precedes Landtour', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const catalogHtml = fs.readFileSync(path.join(ROOT, 'catalog.html'), 'utf8');

  assert.match(
    indexHtml,
    /<header class="entry-home tt-hero-banner">[\s\S]*?<h1>Tra theo kỳ nghỉ<\/h1>[\s\S]*?<\/header>/,
    'Mục 5 NO_CHANGE: index.html must preserve <header class="entry-home tt-hero-banner">...<h1>Tra theo kỳ nghỉ</h1></header>'
  );

  for (const [name, html] of [['index.html', indexHtml], ['catalog.html', catalogHtml]]) {
    const stayIdx = html.indexOf('data-route="stay"');
    const ltIdx = html.indexOf('data-hub-tab="landtours"');
    assert.ok(stayIdx >= 0, `${name} must contain data-route="stay"`);
    assert.ok(ltIdx >= 0, `${name} must contain data-hub-tab="landtours"`);
    assert.ok(stayIdx < ltIdx, `${name}: Tra kỳ nghỉ (data-route="stay") must appear before Landtour & Tour trọn gói`);
  }
});

test('v6.4 Mục 3: compareCommitVoucherHotels sorts North -> Central -> South -> province -> stars desc (unstarred last) -> A-Z and is wired in BenchmarkHub', async () => {
  const { compareCommitVoucherHotels, parseHotelStars } = await import(
    pathToFileURL(path.join(ROOT, 'src/PortalData.js')).href
  );

  const hotels = [
    { id: 'h-south-no-star', hotelName: 'Resort Vũng Tàu', area: 'Miền Nam', province: 'Vũng Tàu', stars: '' },
    { id: 'h-south-5', hotelName: 'InterContinental Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', stars: 5 },
    { id: 'h-north-4', hotelName: 'Sapa Jade Hill 4*', area: 'Miền Bắc', province: 'Sa Pa', stars: 4 },
    { id: 'h-north-5b', hotelName: 'Silk Path Grand Sapa', area: 'Miền Bắc', province: 'Sa Pa', stars: 5 },
    { id: 'h-north-5a', hotelName: 'Hotel de la Coupole', area: 'Miền Bắc', province: 'Sa Pa', stars: 5 },
    { id: 'h-north-0', hotelName: 'Homestay Sa Pa', area: 'Miền Bắc', province: 'Sa Pa' },
    { id: 'h-central-5', hotelName: 'Furama Đà Nẵng', area: 'Miền Trung', province: 'Đà Nẵng', stars: 5 },
    { id: 'h-none', hotelName: 'Khách sạn Khác', area: '', province: '', stars: 5 }
  ];

  assert.equal(parseHotelStars({ hotelName: 'Sapa Jade Hill 4 sao' }), 4);
  assert.equal(parseHotelStars({ stars: 5 }), 5);
  assert.equal(parseHotelStars({ hotelName: 'Homestay Sa Pa' }), 0);

  const sorted = [...hotels].sort(compareCommitVoucherHotels);
  assert.deepEqual(
    sorted.map((h) => h.id),
    [
      'h-north-5a',     // Miền Bắc, Sa Pa, 5*, H...
      'h-north-5b',     // Miền Bắc, Sa Pa, 5*, S...
      'h-north-4',      // Miền Bắc, Sa Pa, 4*
      'h-north-0',      // Miền Bắc, Sa Pa, 0* (last in Sa Pa)
      'h-central-5',    // Miền Trung
      'h-south-5',      // Miền Nam, Phú Quốc
      'h-south-no-star',// Miền Nam, Vũng Tàu
      'h-none'          // Chưa phân vùng
    ]
  );

  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  assert.match(hubSrc, /import\s*\{[^}]*\bcompareCommitVoucherHotels\b[^}]*\}\s*from\s*'\.\.\/PortalData\.js'/);
  assert.match(hubSrc, /if\s*\(state\.tab\s*===\s*'voucher'\)\s*\{\s*out\.sort\(compareCommitVoucherHotels\);\s*\}/);
});

test('v6.4 Mục 4: BenchmarkHub hides duplicate top quote CTA on mobile via tt-desktop-quote-btn and unifies mobBar label', () => {
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'assets/prompt4.css'), 'utf8');

  assert.match(
    hubSrc,
    /const btnClientQuote = btn\('Tra kỳ nghỉ & Tạo báo giá'[\s\S]*?'action p4primary tt-desktop-quote-btn'\)/,
    'Desktop quick action quote button must carry tt-desktop-quote-btn'
  );
  assert.match(
    hubSrc,
    /mobBar\.append\(\s*mobLeft,\s*btn\('Tra kỳ nghỉ & Tạo báo giá',/,
    'Mobile sticky bottom bar must use unified label "Tra kỳ nghỉ & Tạo báo giá"'
  );
  assert.doesNotMatch(
    hubSrc,
    /btn\('Tra kỳ nghỉ & Báo giá'/,
    'Old inconsistent mobile label "Tra kỳ nghỉ & Báo giá" must not remain'
  );
  assert.match(
    cssSrc,
    /@media\(max-width:760px\)[\s\S]*?\.tt-quick-actions \.tt-desktop-quote-btn\{display:none!important\}/,
    'prompt4.css must hide .tt-quick-actions .tt-desktop-quote-btn on mobile (<=760px)'
  );
});

test('v6.4 Mục 6: Photo editor uses local SortableJS + drag handle + fallback <details class="tt-pm-more">', async () => {
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  const vendorSortablePath = path.join(ROOT, 'assets/vendor/editor/sortable.esm.js');
  assert.ok(fs.existsSync(vendorSortablePath), 'Local vendor SortableJS must exist (Zero-CDN)');

  assert.match(hubSrc, /import\s*\{\s*loadSortable\s*\}\s*from\s*'\.\.\/utils\/lazyVendor\.js'/);
  assert.match(hubSrc, /className|el\('button', '::', 'tt-drag-handle'\)/);
  assert.match(hubSrc, /setAttribute\('aria-label', 'Kéo để sắp xếp ảnh'\)/);
  assert.match(hubSrc, /el\('details', undefined, 'tt-pm-more'\)/);
  assert.match(hubSrc, /el\('summary', '\.\.\.', 'action soft'\)/);
  assert.match(hubSrc, /setAttribute\('aria-label', 'Thao tác sắp xếp dự phòng'\)/);
  assert.match(hubSrc, /el\('div', undefined, 'tt-pm-more-menu'\)/);
  assert.match(hubSrc, /btn\('Đưa lên',/);
  assert.match(hubSrc, /btn\('Đưa xuống',/);
  assert.doesNotMatch(hubSrc, /btn\('Lên',/, 'Standalone "Lên" button must be moved into tt-pm-more');
  assert.doesNotMatch(hubSrc, /btn\('Xuống',/, 'Standalone "Xuống" button must be moved into tt-pm-more');
  assert.match(
    hubSrc,
    /Sortable\.create\(grid,\s*\{[\s\S]*?handle:\s*'\.tt-drag-handle'[\s\S]*?animation:\s*150[\s\S]*?delay:\s*80[\s\S]*?delayOnTouchOnly:\s*true[\s\S]*?fallbackOnBody:\s*false[\s\S]*?ghostClass:\s*'tt-sortable-ghost'[\s\S]*?chosenClass:\s*'tt-sortable-chosen'/,
    'Sortable.create options must match Mục 6 touch & drag contract'
  );
  assert.match(hubSrc, /destroySortable\(\)/, 'Sortable instance must be cleaned up on drawGrid and close');

  const { loadSortable, setVendorLoadersForTest } = await import(
    pathToFileURL(path.join(ROOT, 'src/utils/lazyVendor.js')).href
  );
  let createdCfg = null;
  setVendorLoadersForTest({
    loadSortable: async () => ({
      create(el, cfg) {
        createdCfg = cfg;
        return { destroy() {} };
      }
    })
  });
  try {
    const Sortable = await loadSortable();
    const inst = Sortable.create({}, { handle: '.tt-drag-handle' });
    assert.equal(createdCfg.handle, '.tt-drag-handle');
    assert.equal(typeof inst.destroy, 'function');
  } finally {
    setVendorLoadersForTest(null);
  }
});

test('v6.4 Mục 9 & Zero-Emoji: BenchmarkHub wires renderMirrorTextBlock at both sites and contains zero emojis', async () => {
  const { renderMirrorTextBlock } = await import(
    pathToFileURL(path.join(ROOT, 'src/utils/sheetMirrorRenderer.js')).href
  );
  const doc = createMiniDoc();
  const box = renderMirrorTextBlock(
    doc,
    [
      { t: 'Chính sách trẻ em\n- Dưới 6 tuổi miễn phí', b: true },
      { t: '   ' },
      { t: 'Phụ thu cuối tuần: 300.000đ', b: false }
    ],
    { className: 'tt-policies-anchor tt-mirror-text-block' }
  );
  assert.equal(box.className, 'tt-policies-anchor tt-mirror-text-block');
  assert.equal(box.children.length, 2);
  assert.equal(box.children[0].className, 'tt-mt-line tt-mt-bold');
  assert.equal(box.children[0].textContent, 'Chính sách trẻ em\n- Dưới 6 tuổi miễn phí');
  assert.equal(box.children[1].className, 'tt-mt-line');

  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/views/BenchmarkHub.js'), 'utf8');
  assert.match(hubSrc, /import\s*\{[^}]*\brenderMirrorTextBlock\b[^}]*\}\s*from\s*'\.\.\/utils\/sheetMirrorRenderer\.js'/);
  const callMatches = hubSrc.match(/renderMirrorTextBlock\s*\(/g) || [];
  assert.equal(callMatches.length, 2, 'BenchmarkHub must wire renderMirrorTextBlock at both text_block sites');

  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}]/u;
  assert.equal(emojiRx.test(hubSrc), false, 'BenchmarkHub.js must have ZERO emoji icons');
});
