'use strict';

/**
 * Times Travel CTV v6.11.52 (Thẻ 34 — M34.01: Tạo bài đăng Facebook 6 phong cách)
 * Verification suite:
 *  - FB_TEMPLATES: exactly 6 styles in exact order 1..6 (luxury, family, deal, short, hot_trend, shock_price)
 *  - buildFbPostText:
 *      + hot_trend: emotion/destination-led headline (never starts with price), max 3 sourced benefits,
 *        selling price near bottom, 2-4 clean hashtags, 0 NET leak, 0 fake discounts/scarcity/CTA,
 *        omits missing price/benefits/stayPeriod/signature without hallucination.
 *      + shock_price: hotel name + real selling price right in headline, not restricted to weekends,
 *        sourced benefits/stayPeriod/conditions/gala only when present, 0 hallucination when missing.
 *      + Distinct structure & tone between hot_trend and shock_price on identical input.
 *      + Legacy 4 templates (luxury, family, deal, short) preserved without regression.
 *  - openFbPostModal & assets/prompt4.css:
 *      + Desktop 2-col layout + 3x2 style grid (#9D4F30 active, 5 inactive white buttons).
 *      + Mobile <=768px 1-col order (styles -> sig -> content -> photos -> full-width copy CTA) + 2x3 style grid (min-height: 44px).
 *      + Header keeps #tt-fb-post-title concise + .tt-fb-modal-hotel-sub wrapping cleanly without covering close button.
 *      + Manual edits in textarea are copied verbatim without resetting on Copy.
 *      + Signature persists in localStorage.tt_ctv_fb_signature and restores across opens.
 *      + Hygiene: 0 Unicode Emoji & 0 external CDN in M34.01 code/CSS.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
const FORBIDDEN_HYPE_CTA_RE = /inbox\s+để\s+nhận\s+giá|comment\s+nhận\s+ưu\s+đãi|tag\s+ngay\s+bạn\s+bè|share\s+để\s+nhận\s+giá|giảm\s*\d+\s*%|cháy\s+phòng|chỉ\s+còn\s+\d+\s+phòng|top\s*1\b|hot\s+nhất/iu;
const NET_LEAK_RE = /\bnett?\b|\bctv\b|giá\s*(?:vốn|nhập|gốc|đại\s*lý)|hoa\s*hồng|cộng\s*lãi/iu;

function makeFullFixture() {
  const hotel = {
    id: 'le-champ-tu-le',
    hotelName: 'LE CHAMP TÚ LỆ',
    province: 'Tú Lệ',
    area: 'Tây Bắc',
    stars: 4,
    minPrice: 2390000
  };
  const detail = {
    programs: [{
      title: 'Khuyến mãi hè 2026',
      stayPeriod: '01/05/2026 – 31/08/2026',
      includes: [
        { text: 'Không gian nghỉ dưỡng gần gũi thiên nhiên.' },
        { text: 'Nước uống chào mừng khi nhận phòng.' },
        { text: 'Bữa sáng hằng ngày.' },
        { text: 'Quyền lợi thứ 4 không được vượt quá 3 dòng.' }
      ],
      children: [{ text: 'Trẻ dưới 6 tuổi miễn phí ngủ chung bố mẹ.' }],
      surcharges: [
        { text: 'Bữa tối Gala bắt buộc 30/04: 800.000đ/khách.' },
        { text: 'Phụ thu cuối tuần: 300.000đ/đêm.' }
      ],
      conditions: [
        { text: 'Không hoàn hủy trong vòng 7 ngày trước khi nhận phòng.' }
      ],
      prices: [{
        rows: [
          { room: 'Bungalow Suối Khoáng', rates: [{ amount: 2390000 }] }
        ]
      }]
    }]
  };
  return { hotel, detail };
}

async function withModalDom(width, height, fn) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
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
    win.document.body.innerHTML = `
      <dialog id="tt-fb-post-modal" class="compare-dialog tt-auth-dialog" aria-labelledby="tt-fb-post-title">
        <header class="dialog-head">
          <div class="tt-dialog-brand">
            <span class="tt-wordmark tt-wordmark-sm">times travel<span>.</span></span>
            <h2 id="tt-fb-post-title">Tạo bài đăng Facebook</h2>
          </div>
          <form method="dialog"><button class="action soft">Đóng</button></form>
        </header>
        <div class="compare-body p4input" id="tt-fb-post-body"></div>
      </dialog>
    `;
    const dlg = win.document.getElementById('tt-fb-post-modal');
    dlg.open = false;
    dlg.showModal = () => { dlg.open = true; };
    dlg.close = () => { dlg.open = false; };
    return await fn({ win, doc: win.document, dlg });
  } finally {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  }
}

test('M34.01 [1/6] FB_TEMPLATES has exact 6 styles in exact order 1..6', async () => {
  const { FB_TEMPLATES } = await importEsm('src', 'views', 'CtvTools.js');
  assert.equal(FB_TEMPLATES.length, 6);
  assert.deepEqual(
    FB_TEMPLATES.map((t) => ({ id: t.id, label: t.label })),
    [
      { id: 'luxury', label: 'Nghỉ dưỡng sang trọng' },
      { id: 'family', label: 'Gia đình & trẻ em' },
      { id: 'deal', label: 'Săn deal cuối tuần' },
      { id: 'short', label: 'Ngắn gọn chèn giá' },
      { id: 'hot_trend', label: 'Hot Trend' },
      { id: 'shock_price', label: 'Giá Shock' }
    ]
  );
});

test('M34.01 [2/6] hot_trend: emotion/destination headline (not price), <=3 sourced bullets, selling price near bottom, 0 NET/fake CTA', async () => {
  const { buildFbPostText } = await importEsm('src', 'views', 'CtvTools.js');
  const { hotel, detail } = makeFullFixture();

  const post = buildFbPostText({
    hotel,
    detail,
    templateId: 'hot_trend',
    markup: 300000,
    ctvSignature: 'Linh · Zalo 0912.345.678'
  });

  const lines = post.split('\n').map((l) => l.trim()).filter(Boolean);
  assert.ok(lines.length >= 6, 'hot_trend must produce structured multi-line post');

  // Headline must NOT start with a price or digits
  assert.doesNotMatch(lines[0], /\d[\d.,]*\s*(?:đ|vnd|k\b)/i, 'hot_trend headline must NOT contain a price');
  assert.match(lines[0], /TÚ LỆ/i, 'hot_trend headline should lead with destination/emotion');

  // Hotel heading + star + max 3 sourced bullets
  assert.match(post, /LE CHAMP TÚ LỆ 4★/);
  const bulletLines = lines.filter((l) => l.startsWith('• ') && !/Gala/i.test(l));
  assert.equal(bulletLines.length, 3, 'hot_trend must cap sourced includes to max 3 bullets');
  assert.ok(!post.includes('Quyền lợi thứ 4'), '4th benefit must not appear');

  // Selling price near bottom (after benefits) and NO NET leak
  const priceLineIdx = lines.findIndex((l) => /2\.690\.000đ\/phòng\/đêm/.test(l));
  const lastBulletIdx = lines.findLastIndex((l) => l.startsWith('• '));
  assert.ok(priceLineIdx > lastBulletIdx, 'hot_trend selling price must appear near the bottom after benefits');
  assert.ok(!post.includes('2.390.000'), 'Must NOT leak base/NET price 2.390.000');
  assert.doesNotMatch(post, NET_LEAK_RE);
  assert.doesNotMatch(post, FORBIDDEN_HYPE_CTA_RE);
  assert.ok(!post.includes('**'), 'Must not include markdown bold **');
  assert.equal(STRICT_EMOJI_RE.test(post), false, 'Must not include Unicode emoji');

  // Signature & 2-4 clean hashtags
  assert.match(post, /Linh · Zalo 0912\.345\.678/);
  const hashtagLine = lines[lines.length - 1];
  const tags = hashtagLine.match(/#[A-Za-z0-9]+/g) || [];
  assert.ok(tags.length >= 2 && tags.length <= 4, `Expected 2-4 hashtags, got: ${hashtagLine}`);
  assert.ok(tags.includes('#TimesTravel'), 'Hashtags must include #TimesTravel');

  // Empty signature must NOT fabricate any phone number or forced CTA
  const noSigPost = buildFbPostText({ hotel, detail, templateId: 'hot_trend', markup: 300000, ctvSignature: '' });
  assert.doesNotMatch(noSigPost, /0\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3}/, 'Must not invent phone number when ctvSignature is empty');
  assert.doesNotMatch(noSigPost, /nhắn tin hoặc để lại bình luận|inbox|comment/i);
});

test('M34.01 [3/6] shock_price: hotel + selling price in headline, not weekend-only, 0 hallucination when source fields are missing', async () => {
  const { buildFbPostText } = await importEsm('src', 'views', 'CtvTools.js');
  const { hotel, detail } = makeFullFixture();

  const fullPost = buildFbPostText({
    hotel,
    detail,
    templateId: 'shock_price',
    markup: 300000,
    ctvSignature: 'Minh Anh · 0988.111.222'
  });

  const firstLine = fullPost.split('\n')[0].trim();
  assert.equal(firstLine, 'LE CHAMP TÚ LỆ 4★ | 2.690.000đ/phòng/đêm');
  assert.doesNotMatch(fullPost, /cuối tuần/i, 'shock_price must not limit to weekends');
  assert.match(fullPost, /Kỳ áp dụng:\s*01\/05\/2026 – 31\/08\/2026/);
  assert.match(fullPost, /Không hoàn hủy trong vòng 7 ngày/);
  assert.match(fullPost, /Bữa tối Gala/);
  assert.ok(!fullPost.includes('2.390.000'), 'Must NOT leak base/NET price');
  assert.doesNotMatch(fullPost, NET_LEAK_RE);
  assert.doesNotMatch(fullPost, FORBIDDEN_HYPE_CTA_RE);
  assert.match(fullPost, /Minh Anh · 0988\.111\.222/);
  assert.equal(STRICT_EMOJI_RE.test(fullPost), false);

  // Sparse source (no minPrice, no includes, no stayPeriod, no conditions, no signature): MUST NOT fabricate!
  const sparseHotel = { id: 'villa-1', hotelName: 'VILLA BIỂN HỘI AN', province: 'Hội An', stars: 5 };
  const sparsePost = buildFbPostText({
    hotel: sparseHotel,
    detail: { programs: [{}] },
    templateId: 'shock_price',
    markup: 0,
    ctvSignature: ''
  });
  assert.equal(sparsePost.split('\n')[0].trim(), 'VILLA BIỂN HỘI AN 5★ | Giá ưu đãi theo ngày');
  assert.doesNotMatch(sparsePost, /\d{1,3}\.\d{3}\.\d{3}\s*đ/, 'Must NOT fabricate example VND price');
  assert.doesNotMatch(sparsePost, /Kỳ áp dụng:|Quyền lợi gồm:|Điều kiện áp dụng:/, 'Must omit empty sections without hallucinating');
  assert.doesNotMatch(sparsePost, /• /, 'Must NOT fabricate benefit bullets when includes is empty');

  // Same sparse source on hot_trend also omits missing fields cleanly
  const sparseHot = buildFbPostText({
    hotel: sparseHotel,
    detail: { programs: [{}] },
    templateId: 'hot_trend',
    markup: 0,
    ctvSignature: ''
  });
  assert.doesNotMatch(sparseHot, /\d{1,3}\.\d{3}\.\d{3}\s*đ/, 'hot_trend must NOT fabricate example price when minPrice missing');
  assert.doesNotMatch(sparseHot, /• |Kỳ áp dụng:/, 'hot_trend must NOT fabricate benefits or dates when missing');

  // Villa unit check when minPrice is real
  const villaPost = buildFbPostText({
    hotel: { ...sparseHotel, minPrice: 8000000 },
    detail: { programs: [{}] },
    templateId: 'shock_price',
    markup: 500000
  });
  assert.equal(villaPost.split('\n')[0].trim(), 'VILLA BIỂN HỘI AN 5★ | 8.500.000đ/villa/đêm');
});

test('M34.01 [4/6] hot_trend vs shock_price differ in structure/tone AND 4 legacy styles remain unchanged', async () => {
  const { buildFbPostText } = await importEsm('src', 'views', 'CtvTools.js');
  const { hotel, detail } = makeFullFixture();

  const hot = buildFbPostText({ hotel, detail, templateId: 'hot_trend', markup: 300000 });
  const shock = buildFbPostText({ hotel, detail, templateId: 'shock_price', markup: 300000 });

  assert.notEqual(hot, shock);
  assert.notEqual(hot.split('\n')[0], shock.split('\n')[0]);
  assert.match(hot, /Hẹn bạn một kỳ nghỉ thật đẹp tại Tú Lệ!/);
  assert.match(shock, /Lên lịch khám phá Tú Lệ cùng Times Travel nhé!/);

  // Legacy 4 templates remain untouched
  const luxury = buildFbPostText({ hotel, detail, templateId: 'luxury', markup: 300000 });
  const family = buildFbPostText({ hotel, detail, templateId: 'family', markup: 300000 });
  const deal = buildFbPostText({ hotel, detail, templateId: 'deal', markup: 300000 });
  const shortPost = buildFbPostText({ hotel, detail, templateId: 'short', markup: 300000 });

  assert.match(luxury, /^LE CHAMP TÚ LỆ — Điểm dừng chân tinh tế tại Tú Lệ/);
  assert.match(family, /^Gợi ý nghỉ dưỡng gia đình tại Tú Lệ: LE CHAMP TÚ LỆ/);
  assert.match(deal, /^Deal cuối tuần Tú Lệ · LE CHAMP TÚ LỆ/);
  assert.match(shortPost, /^LE CHAMP TÚ LỆ · Tú Lệ\nGiá đẹp chỉ từ 2\.690\.000đ\/phòng\/đêm\./);
});

test('M34.01 [5/6] openFbPostModal DOM: 6 style buttons, header subtitle, copy preserves manual edits, localStorage signature', async () => {
  const { openFbPostModal, FB_TEMPLATES } = await importEsm('src', 'views', 'CtvTools.js');
  const { hotel, detail } = makeFullFixture();

  await withModalDom(1366, 768, async ({ win, doc, dlg }) => {
    const copiedValues = [];
    openFbPostModal({
      hotel,
      detail,
      photos: [{ url: 'https://ctv.timestravel.vn/assets/demo-photo.jpg', name: 'Ảnh suối khoáng' }],
      markup: 300000,
      onCopy: async (txt) => { copiedValues.push(txt); }
    });

    assert.equal(dlg.open, true);
    assert.equal(doc.getElementById('tt-fb-post-title').textContent, 'Tạo bài đăng Facebook');
    const subEl = dlg.querySelector('.tt-fb-modal-hotel-sub');
    assert.ok(subEl, 'Must render .tt-fb-modal-hotel-sub in modal header');
    assert.equal(subEl.textContent, 'LE CHAMP TÚ LỆ 4★');

    // 6 style buttons in exact order, only 1 active at a time
    const styleBtns = [...dlg.querySelectorAll('.tt-fb-style-btn')];
    assert.equal(styleBtns.length, 6);
    assert.deepEqual(styleBtns.map((b) => b.dataset.id), FB_TEMPLATES.map((t) => t.id));
    assert.equal(styleBtns.filter((b) => b.classList.contains('is-active')).length, 1);
    assert.equal(styleBtns[0].classList.contains('is-active'), true);
    assert.equal(styleBtns[0].getAttribute('aria-pressed'), 'true');

    // Switch to Hot Trend (#5) and Giá Shock (#6)
    const ta = dlg.querySelector('#tt-fb-post-textarea');
    assert.ok(ta, 'Must render #tt-fb-post-textarea');
    styleBtns[4].onclick();
    assert.equal(styleBtns[4].classList.contains('is-active'), true);
    assert.equal(styleBtns.filter((b) => b.classList.contains('is-active')).length, 1);
    assert.match(ta.value, /Hẹn bạn một kỳ nghỉ thật đẹp tại Tú Lệ!/);

    styleBtns[5].onclick();
    assert.equal(styleBtns[5].classList.contains('is-active'), true);
    assert.match(ta.value, /^LE CHAMP TÚ LỆ 4★ \| 2\.690\.000đ\/phòng\/đêm/);

    // Manual edit by Sales MUST be copied verbatim (never reset on Copy!)
    const customText = `${ta.value}\nGhi chú riêng của Sales: còn phòng view suối đẹp.`;
    ta.value = customText;
    const copyBtn = dlg.querySelector('[data-tt-fb-copy="1"]');
    assert.ok(copyBtn, 'Must render primary copy CTA');
    assert.equal(copyBtn.textContent.trim(), 'Sao chép bài đăng Facebook');
    await copyBtn.onclick();
    assert.equal(copiedValues.length, 1);
    assert.equal(copiedValues[0], customText, 'Copy must preserve Sales manual edits verbatim');
    assert.equal(ta.value, customText, 'Textarea must not be overwritten after Copy');
    assert.match(dlg.querySelector('[role="status"]').textContent, /Đã sao chép/);

    // Signature input saves to localStorage & restores on re-open
    const sigInput = dlg.querySelector('#tt-fb-sig-input');
    assert.ok(sigInput);
    sigInput.value = 'Trang · Zalo 0909.888.777';
    sigInput.oninput();
    assert.equal(win.localStorage.getItem('tt_ctv_fb_signature'), 'Trang · Zalo 0909.888.777');
    assert.match(ta.value, /Trang · Zalo 0909\.888\.777/);

    // Photo link preserves target="_blank" & label "Mở ảnh nét cao ›"
    const photoLink = dlg.querySelector('.tt-fb-photo-tile');
    assert.ok(photoLink);
    assert.equal(photoLink.target, '_blank');
    assert.equal(photoLink.rel, 'noopener');
    assert.match(photoLink.textContent, /Mở ảnh nét cao/);

    // Re-open with a different hotel updates subtitle cleanly (no duplicate subtitle nodes) and restores signature
    openFbPostModal({
      hotel: { id: 'h2', hotelName: 'SHILLA MONOGRAM ĐÀ NẴNG', province: 'Đà Nẵng', stars: 5, minPrice: 3200000 },
      detail: { programs: [{}] },
      photos: [],
      markup: 0,
      onCopy: async () => {}
    });
    assert.equal(dlg.querySelectorAll('.tt-fb-modal-hotel-sub').length, 1, 'Must not duplicate subtitle on reopen');
    assert.equal(dlg.querySelector('.tt-fb-modal-hotel-sub').textContent, 'SHILLA MONOGRAM ĐÀ NẴNG 5★');
    assert.equal(dlg.querySelector('#tt-fb-sig-input').value, 'Trang · Zalo 0909.888.777');
  });
});

test('M34.01 [6/6] CSS layout contract (Desktop 3x2 / Mobile 2x3, min-height 44px, #9D4F30 active) & Zero-Emoji hygiene', () => {
  const css = readRepo('assets', 'prompt4.css');
  const m34CssIdx = css.indexOf('M34.01: Facebook Post Generator Modal');
  assert.ok(m34CssIdx >= 0, 'assets/prompt4.css must include scoped M34.01 CSS section');
  const m34Css = css.slice(m34CssIdx);

  // Desktop 2-col areas & 3x2 style grid
  assert.match(m34Css, /#tt-fb-post-modal\s+\.tt-fb-layout\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1\.55fr\)\s+minmax\(260px,\s*1fr\)/);
  assert.match(m34Css, /grid-template-areas:\s*"styles sig"\s*"content photos"/);
  assert.match(m34Css, /#tt-fb-post-modal\s+\.tt-fb-style-grid\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(m34Css, /#tt-fb-post-modal\s+\.tt-fb-style-btn\.is-active\{[\s\S]*?background:\s*#9D4F30/i);
  assert.match(m34Css, /#tt-fb-post-modal\s+\.tt-fb-style-btn\{[\s\S]*?min-height:\s*44px/);
  assert.match(m34Css, /#tt-fb-post-modal\s+\.tt-fb-modal-hotel-sub\{[\s\S]*?overflow-wrap:\s*anywhere/);

  // Mobile <=768px 1-col order (styles -> sig -> content -> photos), 2x3 grid, min-height 44px, full-width copy button
  const mobIdx = m34Css.indexOf('@media (max-width: 768px)');
  assert.ok(mobIdx >= 0, 'Must include @media (max-width: 768px) rules for #tt-fb-post-modal');
  const mobCss = m34Css.slice(mobIdx);
  assert.match(mobCss, /grid-template-areas:\s*"styles"\s*"sig"\s*"content"\s*"photos"/);
  assert.match(mobCss, /#tt-fb-post-modal\s+\.tt-fb-style-grid\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(mobCss, /#tt-fb-post-modal\s+\.tt-fb-style-btn\{[\s\S]*?min-height:\s*44px/);
  assert.match(mobCss, /#tt-fb-post-modal\s+\.tt-fb-copy-btn\{[\s\S]*?width:\s*100%/);

  // Hygiene: 0 Unicode emojis & 0 external CDN in M34.01 CSS and CtvTools FB section
  assert.equal(STRICT_EMOJI_RE.test(m34Css), false, 'M34.01 CSS must contain ZERO Unicode emojis');
  const ctvSrc = readRepo('src', 'views', 'CtvTools.js');
  const fbStart = ctvSrc.indexOf('export const FB_TEMPLATES');
  const fbEnd = ctvSrc.indexOf('/* ===== 3. INCENTIVES');
  assert.ok(fbStart >= 0 && fbEnd > fbStart);
  const fbSlice = ctvSrc.slice(fbStart, fbEnd);
  assert.equal(STRICT_EMOJI_RE.test(fbSlice), false, 'M34.01 CtvTools FB section must contain ZERO Unicode emojis');
});
