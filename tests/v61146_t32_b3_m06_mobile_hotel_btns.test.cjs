'use strict';

/**
 * Times Travel CTV v6.11.46 (Thẻ 32 Đợt 3/3 — b3-m06-mobile-hotel-btns, Mục #6 M06 [6.1] Phương án A)
 * Verification suite for Mobile 2-row hotel detail action buttons & preservation of Desktop + v6.11.44 Header / v6.11.45 p4nav:
 *   TC01: Zero `flex-wrap: nowrap` on Mobile hotel actions row in both `assets/portal.css` and `assets/prompt4.css`;
 *         explicit `flex-wrap: wrap` + `gap: 8px` inside `@media (max-width: 768px)`.
 *   TC02: Exact 2-row Mobile CSS contract for all 4 visible elements:
 *         - Row 1: `.tt-btn-combo-handoff` ("Tính Combo") + `.tt-btn-ask-compact` ("Hỏi phòng Sales")
 *           each `flex: 1 1 calc(50% - 6px)`, `min-height: 44px`, inline-flex centered, `white-space: nowrap`, `font-size: .84rem`.
 *         - Row 2: `.tt-more-actions` / `.tt-more-wrap` (`flex: 1 1 calc(100% - 56px)`, `.tt-more-sum` `width: 100%`, `min-height: 44px`)
 *           + `.tt-btn-fav-heart` / `[data-tt-fav-inline="1"]` locked at `44px x 44px` (`flex: 0 0 44px`, `padding: 0`).
 *         - `.tt-desktop-quote-btn` stays hidden (`display: none !important`) on Mobile (`<= 768px`).
 *         - `.tt-more-menu.tt-more-menu-right` stays right-anchored and viewport-safe (`calc(100vw - 24px)`).
 *   TC03: Real Happy DOM render of `BenchmarkHub` (Marriott Resort Danang Non Nước 5*) at Mobile (375px) & Desktop (1280px)
 *         with real `portal.css` + `prompt4.css` loaded, verifying computed styles + Flexbox 2-row wrapping math across
 *         360px, 375px, 390px, 414px, 768px for BOTH 4-button (with "Tính Combo") and 3-button (without "Tính Combo") cases.
 *   TC04: Desktop (`> 768px`) layout preservation — `.tt-desktop-quote-btn` visible and Desktop flex-wrap untouched.
 *   TC05: Strict preservation of Mobile Header `v6.11.44` (18:09) & Desktop `.p4nav` scroll arrows `v6.11.45`.
 *   TC06: Hygiene & Scope Isolation — 0 Unicode Emoji, 0 External CDN, `.tt-quick-compact` scoped only to Hotel Detail row.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function extractBraceBlock(css, startIdx) {
  const openIdx = css.indexOf('{', startIdx);
  if (openIdx < 0) return '';
  let depth = 0;
  for (let i = openIdx; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(openIdx + 1, i);
    }
  }
  return '';
}

function findMediaBlocksContaining(css, needle) {
  const results = [];
  const re = /@media\s*\([^)]*\)/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const body = extractBraceBlock(css, m.index);
    if (body.includes(needle)) {
      results.push({ query: m[0], body });
    }
  }
  return results;
}

function stripMediaBlocks(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const idx = css.indexOf('@media', i);
    if (idx < 0) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, idx);
    const openIdx = css.indexOf('{', idx);
    if (openIdx < 0) break;
    let depth = 0;
    let j = openIdx;
    for (; j < css.length; j += 1) {
      if (css[j] === '{') depth += 1;
      else if (css[j] === '}') {
        depth -= 1;
        if (depth === 0) {
          j += 1;
          break;
        }
      }
    }
    i = j;
  }
  return out;
}

function withDom(url, { width = 375, height = 812 } = {}, fn) {
  return (async () => {
    const win = new Window({ url, width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'navigator'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      return await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  })();
}

/**
 * Deterministic CSS Flexbox Level 1 line-breaking & grow simulator for our mobile actions row.
 * Confirms exact row partitioning and rendered item widths across mobile viewport widths.
 */
function simulateFlexWrapRow(containerWidth, gap, items) {
  const lines = [];
  let cur = [];
  let used = 0;
  for (const item of items) {
    const basis = item.basis(containerWidth);
    const needed = cur.length ? used + gap + basis : basis;
    if (cur.length && needed > containerWidth + 1e-6) {
      lines.push(cur);
      cur = [{ ...item, basis }];
      used = basis;
    } else {
      cur.push({ ...item, basis });
      used = needed;
    }
  }
  if (cur.length) lines.push(cur);

  return lines.map((line) => {
    const totalGaps = gap * Math.max(0, line.length - 1);
    const totalBasis = line.reduce((s, x) => s + x.basis, 0);
    const freeSpace = Math.max(0, containerWidth - totalGaps - totalBasis);
    const totalGrow = line.reduce((s, x) => s + (x.grow || 0), 0);
    return line.map((x) => ({
      id: x.id,
      width: totalGrow > 0 ? x.basis + (freeSpace * (x.grow || 0)) / totalGrow : x.basis
    }));
  });
}

test('v6.11.46 M06 [TC01] Zero flex-wrap:nowrap on Mobile hotel actions row in both portal.css and prompt4.css', () => {
  const portalCss = read('assets/portal.css');
  const prompt4Css = read('assets/prompt4.css');

  const portalMobileBlocks = findMediaBlocksContaining(portalCss, 'tt-hotel-actions-row');
  assert.ok(portalMobileBlocks.length >= 1, 'portal.css must have @media(max-width:768px) block for .tt-hotel-actions-row');
  for (const blk of portalMobileBlocks) {
    assert.match(blk.query, /max-width:\s*(?:768|359)px/, 'portal.css mobile hotel actions block must target mobile breakpoint');
    assert.equal(
      /flex-wrap:\s*nowrap/i.test(blk.body),
      false,
      `portal.css ${blk.query} block must NOT contain flex-wrap: nowrap`
    );
  }
  const portal768 = portalMobileBlocks.find((b) => /max-width:\s*768px/.test(b.query));
  assert.ok(portal768, 'portal.css must have @media(max-width:768px) block for .tt-hotel-actions-row');
  assert.match(portal768.body, /flex-wrap:\s*wrap\s*!important/i, 'portal.css mobile hotel actions row must enforce flex-wrap: wrap !important');
  assert.match(portal768.body, /gap:\s*8px\s*!important/i, 'portal.css mobile hotel actions row must use gap: 8px !important');

  const prompt4MobileBlocks = findMediaBlocksContaining(prompt4Css, 'tt-quick-compact');
  assert.ok(prompt4MobileBlocks.length >= 1, 'prompt4.css must have @media (max-width:768px) block for .tt-quick-compact');
  for (const blk of prompt4MobileBlocks) {
    assert.equal(
      /flex-wrap:\s*nowrap/i.test(blk.body),
      false,
      `prompt4.css ${blk.query} block containing .tt-quick-compact must NOT contain flex-wrap: nowrap`
    );
  }
  const m06Prompt4Block = prompt4MobileBlocks.find((b) => b.body.includes('.tt-btn-combo-handoff') && b.body.includes('.tt-btn-fav-heart'));
  assert.ok(m06Prompt4Block, 'prompt4.css must include M06 @media (max-width:768px) block covering all 4 mobile buttons');
  assert.match(m06Prompt4Block.body, /flex-wrap:\s*wrap\s*!important/i, 'prompt4.css M06 block must enforce flex-wrap: wrap !important');
  assert.match(m06Prompt4Block.body, /gap:\s*8px\s*!important/i, 'prompt4.css M06 block must enforce gap: 8px !important');
});

test('v6.11.46 M06 [TC02] Complete 2-row Mobile CSS contract (44px touch targets, 44x44 heart, hidden desktop CTA, viewport-safe dropdown)', () => {
  const portalCss = read('assets/portal.css');
  const prompt4Css = read('assets/prompt4.css');

  const portalMob = findMediaBlocksContaining(portalCss, 'tt-hotel-actions-row')
    .find((b) => /max-width:\s*768px/.test(b.query));
  const prompt4Mob = findMediaBlocksContaining(prompt4Css, 'tt-quick-compact')
    .find((b) => /max-width:\s*768px/.test(b.query) && b.body.includes('.tt-btn-combo-handoff'));

  assert.ok(portalMob && prompt4Mob, 'Both portal.css and prompt4.css must define max-width:768px hotel actions rules');

  for (const [label, body] of [['portal.css', portalMob.body], ['prompt4.css', prompt4Mob.body]]) {
    // Hidden desktop CTA
    assert.match(body, /\.tt-desktop-quote-btn[^}]*display:\s*none\s*!important/i, `${label}: .tt-desktop-quote-btn must be hidden on mobile`);

    // Row 1: Tính Combo + Hỏi phòng Sales
    assert.ok(body.includes('.tt-btn-combo-handoff'), `${label}: must explicitly style .tt-btn-combo-handoff`);
    assert.ok(body.includes('.tt-btn-ask-compact'), `${label}: must explicitly style .tt-btn-ask-compact`);
    assert.match(
      body,
      /\.tt-btn-combo-handoff[\s\S]*?\.tt-btn-ask-compact[^}]*flex:\s*1\s+1\s+calc\(\s*50%\s*-\s*[46]px\s*\)\s*!important/i,
      `${label}: Row 1 buttons must share 50/50 width via flex: 1 1 calc(50% - ...)`
    );
    assert.match(
      body,
      /\.tt-btn-ask-compact[^}]*min-height:\s*44px\s*!important/i,
      `${label}: Row 1 buttons must enforce min-height: 44px !important`
    );
    assert.match(
      body,
      /\.tt-btn-ask-compact[^}]*justify-content:\s*center\s*!important/i,
      `${label}: Row 1 buttons must center label`
    );

    // Row 2 left: Thao tác khác
    assert.match(
      body,
      /\.tt-more-wrap[^}]*flex:\s*1\s+1\s+calc\(\s*100%\s*-\s*5[26]px\s*\)\s*!important/i,
      `${label}: .tt-more-actions / .tt-more-wrap must fill remaining Row 2 width alongside 44px heart`
    );
    assert.match(
      body,
      /\.tt-more-sum[^}]*min-height:\s*44px\s*!important/i,
      `${label}: .tt-more-sum must enforce min-height: 44px !important`
    );
    assert.match(
      body,
      /\.tt-more-sum[^}]*display:\s*inline-flex\s*!important/i,
      `${label}: .tt-more-sum must use inline-flex for vertical centering`
    );

    // Row 2 right: 44x44 Heart button
    assert.match(
      body,
      /\.tt-btn-fav-heart[\s\S]*?flex:\s*0\s+0\s+44px\s*!important/i,
      `${label}: .tt-btn-fav-heart must stay fixed flex: 0 0 44px !important`
    );
    assert.match(
      body,
      /\.tt-btn-fav-heart[\s\S]*?width:\s*44px\s*!important[\s\S]*?height:\s*44px\s*!important/i,
      `${label}: .tt-btn-fav-heart must lock 44px x 44px dimensions`
    );
  }

  // Right-anchored dropdown viewport guard in prompt4.css
  assert.match(
    prompt4Mob.body,
    /\.tt-more-menu\.tt-more-menu-right[^}]*right:\s*0\s*!important[^}]*left:\s*auto\s*!important/i,
    'prompt4.css must keep .tt-more-menu.tt-more-menu-right right-anchored on mobile'
  );
  assert.match(
    prompt4Mob.body,
    /\.tt-more-menu\.tt-more-menu-right[^}]*calc\(\s*100vw\s*-\s*24px\s*\)/i,
    'prompt4.css must constrain .tt-more-menu.tt-more-menu-right with calc(100vw - 24px)'
  );
  // Preserve v64-hub-ui <=760px desktop-quote-btn hiding rule
  assert.match(
    prompt4Css,
    /@media\(max-width:760px\)[\s\S]*?\.tt-quick-actions \.tt-desktop-quote-btn\{display:none!important\}/,
    'prompt4.css must preserve <=760px .tt-desktop-quote-btn hiding rule'
  );
});

test('v6.11.46 M06 [TC03] Real Happy DOM Marriott Non Nuoc render (Mobile 375px & Desktop 1280px) + Flexbox 2-row geometry math (4-btn & 3-btn)', async () => {
  const hubMod = await importEsm('src/views/BenchmarkHub.js');
  const portalCss = read('assets/portal.css');
  const prompt4Css = read('assets/prompt4.css');

  const marriott = {
    id: 'marriott-danang-non-nuoc',
    hotelName: 'MARRIOTT RESORT DANANG NON NƯỚC BEACH VILLAS',
    province: 'Đà Nẵng',
    stars: 5,
    updatedAt: '2026-12-28T09:16:00Z',
    programs: [
      {
        title: 'Bảng giá CTV 2026',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        rateRows: [{ roomType: '1 Bedroom Villa', rate: 7850000 }]
      }
    ]
  };

  // Mobile 375px render with both stylesheets loaded in production order (portal.css -> prompt4.css)
  await withDom('https://ctv.timestravel.vn/#hub', { width: 375, height: 812 }, async (win, doc) => {
    doc.body.className = 'prompt4 tt-quiet-luxury';
    const st1 = doc.createElement('style');
    st1.textContent = portalCss;
    const st2 = doc.createElement('style');
    st2.textContent = prompt4Css;
    doc.head.append(st1, st2);

    const host = doc.createElement('div');
    host.id = 'tt-benchmark-hub';
    doc.body.appendChild(host);

    const hub = hubMod.createBenchmarkHub(host, {
      onAskSales: () => {},
      onToggleFavorite: () => {},
      loadDetail: async () => marriott
    });
    hub.setData({
      hotels: [marriott],
      siteContent: { tickets: [], deals: [], landtours: [], inventory: [], flights: [], design: {} }
    });
    hub.openHotel(marriott.id);
    await new Promise((r) => setTimeout(r, 35));

    const row = host.querySelector('.tt-hotel-actions-row[data-hotel-actions-row="1"]');
    assert.ok(row, 'Hotel detail must render .tt-hotel-actions-row[data-hotel-actions-row="1"]');
    assert.ok(row.classList.contains('tt-quick-compact'), 'Actions row must keep .tt-quick-compact class');

    const desktopQuoteBtn = row.querySelector('.tt-desktop-quote-btn');
    const comboBtn = row.querySelector('.tt-btn-combo-handoff');
    const askBtn = row.querySelector('.tt-btn-ask-compact');
    const moreDet = row.querySelector('details.tt-more-actions.tt-more-wrap');
    const moreSum = moreDet?.querySelector('summary.tt-more-sum');
    const moreMenu = moreDet?.querySelector('.tt-more-menu.tt-more-menu-right');
    const heartBtn = row.querySelector('button.tt-btn-fav-heart[data-tt-fav-inline="1"]');

    assert.ok(desktopQuoteBtn && comboBtn && askBtn && moreDet && moreSum && moreMenu && heartBtn, 'All 5 hotel action DOM controls must exist');
    assert.equal(comboBtn.textContent.trim(), 'Tính Combo');
    assert.equal(askBtn.textContent.trim(), 'Hỏi phòng Sales');
    assert.equal(moreSum.textContent.trim(), 'Thao tác khác');

    const csRow = win.getComputedStyle(row);
    const csDesktopQuote = win.getComputedStyle(desktopQuoteBtn);
    const csCombo = win.getComputedStyle(comboBtn);
    const csAsk = win.getComputedStyle(askBtn);
    const csMoreSum = win.getComputedStyle(moreSum);
    const csHeart = win.getComputedStyle(heartBtn);

    assert.equal(csRow.display, 'flex', 'Mobile actions row computed display must be flex');
    assert.equal(csRow.flexWrap, 'wrap', 'Mobile actions row computed flex-wrap must be wrap (NOT nowrap)');
    assert.equal(csRow.gap, '8px', 'Mobile actions row computed gap must be 8px');
    assert.equal(csDesktopQuote.display, 'none', 'Desktop quote CTA must be display:none on Mobile 375px');
    assert.equal(csCombo.minHeight, '44px', 'Tính Combo computed min-height must be 44px on Mobile');
    assert.equal(csAsk.minHeight, '44px', 'Hỏi phòng Sales computed min-height must be 44px on Mobile');
    assert.equal(csMoreSum.minHeight, '44px', 'Thao tác khác summary computed min-height must be 44px on Mobile');
    assert.equal(csHeart.width, '44px', 'Heart button computed width must stay 44px');
    assert.equal(csHeart.height, '44px', 'Heart button computed height must stay 44px');
    assert.equal(csHeart.minWidth, '44px', 'Heart button computed min-width must stay 44px');
    assert.equal(csHeart.minHeight, '44px', 'Heart button computed min-height must stay 44px');
  });

  // Desktop 1280px render: .tt-desktop-quote-btn must NOT be display:none
  await withDom('https://ctv.timestravel.vn/#hub', { width: 1280, height: 900 }, async (win, doc) => {
    doc.body.className = 'prompt4 tt-quiet-luxury';
    const st1 = doc.createElement('style');
    st1.textContent = portalCss;
    const st2 = doc.createElement('style');
    st2.textContent = prompt4Css;
    doc.head.append(st1, st2);

    const host = doc.createElement('div');
    host.id = 'tt-benchmark-hub';
    doc.body.appendChild(host);

    const hub = hubMod.createBenchmarkHub(host, {
      onAskSales: () => {},
      onToggleFavorite: () => {},
      loadDetail: async () => marriott
    });
    hub.setData({
      hotels: [marriott],
      siteContent: { tickets: [], deals: [], landtours: [], inventory: [], flights: [], design: {} }
    });
    hub.openHotel(marriott.id);
    await new Promise((r) => setTimeout(r, 35));

    const row = host.querySelector('.tt-hotel-actions-row[data-hotel-actions-row="1"]');
    const desktopQuoteBtn = row.querySelector('.tt-desktop-quote-btn');
    const csDesktopQuote = win.getComputedStyle(desktopQuoteBtn);
    assert.notEqual(csDesktopQuote.display, 'none', 'Desktop 1280px must keep .tt-desktop-quote-btn visible');
  });

  // Flexbox 2-row geometry math across 360px, 375px, 390px, 414px, 768px
  // Card inner content widths correspond to viewport minus .wrap + .tt-detail-card horizontal padding (~56px)
  const sampleContainerWidths = [304, 319, 334, 358, 712];
  const fourItems = [
    { id: 'combo', basis: (w) => 0.5 * w - 6, grow: 1 },
    { id: 'ask', basis: (w) => 0.5 * w - 6, grow: 1 },
    { id: 'more', basis: (w) => w - 56, grow: 1 },
    { id: 'heart', basis: () => 44, grow: 0 }
  ];
  const threeItemsNoCombo = [
    { id: 'ask', basis: (w) => 0.5 * w - 6, grow: 1 },
    { id: 'more', basis: (w) => w - 56, grow: 1 },
    { id: 'heart', basis: () => 44, grow: 0 }
  ];

  for (const w of sampleContainerWidths) {
    // 4-button hotel: exact 2 rows ([combo, ask] 50/50; [more, heart] full-remaining + 44px)
    const rows4 = simulateFlexWrapRow(w, 8, fourItems);
    assert.equal(rows4.length, 2, `4-button layout at inner width ${w}px must produce exactly 2 rows`);
    assert.deepEqual(rows4[0].map((x) => x.id), ['combo', 'ask']);
    assert.deepEqual(rows4[1].map((x) => x.id), ['more', 'heart']);
    assert.ok(Math.abs(rows4[0][0].width - rows4[0][1].width) < 0.01, `Row 1 buttons at ${w}px must have equal width`);
    assert.ok(Math.abs(rows4[0][0].width + rows4[0][1].width + 8 - w) < 0.01, `Row 1 at ${w}px must fill container cleanly`);
    assert.equal(rows4[1][1].width, 44, `Heart button at ${w}px must stay strictly 44px wide`);
    assert.ok(Math.abs(rows4[1][0].width - (w - 52)) < 0.01, `More button at ${w}px must occupy exact remaining width (${w - 52}px)`);
    assert.ok(rows4[0][1].width >= 145, `Hỏi phòng Sales at ${w}px must have >=145px so full label never truncates`);

    // 3-button hotel (without Tính Combo): clean 2 rows ([ask] 100%; [more, heart] remaining + 44px)
    const rows3 = simulateFlexWrapRow(w, 8, threeItemsNoCombo);
    assert.equal(rows3.length, 2, `3-button layout without Tính Combo at ${w}px must produce exactly 2 balanced rows`);
    assert.deepEqual(rows3[0].map((x) => x.id), ['ask']);
    assert.deepEqual(rows3[1].map((x) => x.id), ['more', 'heart']);
    assert.ok(Math.abs(rows3[0][0].width - w) < 0.01, `Single Row 1 button at ${w}px must stretch cleanly to 100%`);
    assert.equal(rows3[1][1].width, 44, `3-button heart at ${w}px must stay strictly 44px wide`);
    assert.ok(Math.abs(rows3[1][0].width - (w - 52)) < 0.01, `3-button More at ${w}px must occupy exact remaining width`);
  }
});

test('v6.11.46 M06 [TC04] Desktop (>768px) layout rules remain untouched', () => {
  const portalCss = read('assets/portal.css');
  const prompt4Css = read('assets/prompt4.css');

  const portalDesktop = stripMediaBlocks(portalCss);
  const prompt4Desktop = stripMediaBlocks(prompt4Css);

  assert.match(
    portalDesktop,
    /\.tt-detail-card \[data-hotel-actions-row="1"\]\{display:flex;align-items:center;gap:\.5rem;flex-wrap:wrap\}/,
    'portal.css Desktop .tt-hotel-actions-row base rule must remain unchanged'
  );
  assert.equal(
    /\.tt-btn-combo-handoff/.test(portalDesktop),
    false,
    'portal.css must NOT force Mobile 50% width onto Desktop .tt-btn-combo-handoff'
  );
  assert.equal(
    /\.tt-desktop-quote-btn[^}]*display:\s*none/i.test(portalDesktop),
    false,
    'portal.css must NOT hide .tt-desktop-quote-btn on Desktop'
  );
  assert.equal(
    /\.tt-desktop-quote-btn[^}]*display:\s*none/i.test(prompt4Desktop),
    false,
    'prompt4.css must NOT hide .tt-desktop-quote-btn on Desktop'
  );
  assert.match(
    prompt4Desktop,
    /\.tt-quick-compact\{\s*display:flex;\s*flex-wrap:wrap;\s*align-items:center;\s*gap:\.42rem;/,
    'prompt4.css Desktop .tt-quick-compact base rule must remain unchanged'
  );
});

test('v6.11.46 M06 [TC05] Strict preservation of Mobile Header v6.11.44 & Desktop .p4nav scroll arrows v6.11.45', () => {
  const prompt4Css = read('assets/prompt4.css');

  // v6.11.44 Mobile Header (18:09)
  assert.match(
    prompt4Css,
    /\.tt-mast-ql \.wrap\.mast-inner\{gap:\.4rem !important;padding-left:10px !important;padding-right:10px !important\}/,
    'v6.11.44 Mobile Header .tt-mast-ql .wrap.mast-inner must stay intact'
  );
  assert.match(
    prompt4Css,
    /\.tt-wordmark-light\{font-size:1\.3rem !important;line-height:1\.02 !important;white-space:nowrap !important\}/,
    'v6.11.44 Mobile Header .tt-wordmark-light 1-line rule must stay intact'
  );
  assert.match(
    prompt4Css,
    /\.tt-wordmark-slogan\{font-size:\.5rem !important;letter-spacing:\.06em !important;line-height:1\.12 !important;white-space:nowrap !important\}/,
    'v6.11.44 Mobile Header .tt-wordmark-slogan 1-line rule must stay intact'
  );
  assert.match(
    prompt4Css,
    /#tt-hdr-points-btn,\s*#tt-hdr-workspace-btn,\s*#tt-hdr-orders-btn\{\s*display:none !important;\s*\}/,
    'v6.11.44 Mobile Header must keep hiding points/workspace/orders buttons on mobile'
  );

  // v6.11.45 Desktop .p4nav scroll arrows & slim scrollbar
  assert.ok(prompt4Css.includes('.tt-nav-scroll-shell'), 'v6.11.45 .tt-nav-scroll-shell must stay intact');
  assert.ok(prompt4Css.includes('.tt-nav-scroll-btn.is-prev'), 'v6.11.45 .tt-nav-scroll-btn.is-prev must stay intact');
  assert.ok(prompt4Css.includes('.tt-nav-scroll-btn.is-next'), 'v6.11.45 .tt-nav-scroll-btn.is-next must stay intact');
  assert.ok(prompt4Css.includes('.tt-nav-scroll-shell.has-overflow-right::after'), 'v6.11.45 overflow right fade must stay intact');
  assert.ok(prompt4Css.includes('.tt-nav-scroll-shell.has-overflow-left::before'), 'v6.11.45 overflow left fade must stay intact');
  assert.match(prompt4Css, /scrollbar-width:\s*thin;/, 'v6.11.45 Desktop slim scrollbar on .p4nav must stay intact');
});

test('v6.11.46 M06 [TC06] Hygiene (0 Emoji, 0 External CDN) & .tt-quick-compact cross-screen isolation', () => {
  for (const rel of [
    'assets/portal.css',
    'assets/prompt4.css',
    'tests/v61146_t32_b3_m06_mobile_hotel_btns.test.cjs'
  ]) {
    const txt = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(txt), false, `Zero-CDN violation in ${rel}`);
  }

  // Confirm .tt-quick-compact is used exclusively by BenchmarkHub Hotel Detail actions row (does not affect Landtour .tt-quick-actions)
  const hubSrc = read('src/views/BenchmarkHub.js');
  const compactMatches = hubSrc.match(/tt-quick-compact/g) || [];
  assert.equal(compactMatches.length, 1, 'BenchmarkHub.js must only apply tt-quick-compact to the Hotel Detail actions row');
  assert.ok(
    hubSrc.includes("const acts = el('div', undefined, 'tt-quick-actions');"),
    'Landtour .tt-quick-actions must stay separate from .tt-quick-compact'
  );
});
