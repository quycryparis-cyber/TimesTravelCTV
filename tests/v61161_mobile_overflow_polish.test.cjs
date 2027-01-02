'use strict';

/**
 * Times Travel CTV v6.11.61 — Mobile (390x844) Overflow & Sticky Bar Polish
 * Verification suite covering all 3 owned files:
 *  1. assets/ops-workspace.css:
 *     - .ops-od-code-pill safely wraps long CODE handover badges (max-width: 100%, white-space: normal,
 *       overflow-wrap: anywhere, word-break: break-word, line-height: 1.35, text-align: left, box-sizing: border-box)
 *       with #tt-ops-root specificity overriding inline <style> rules in OpsOrderDetailView.js.
 *     - Parent flex containers (.ops-od-svc-head, .ops-od-cr-head, .ops-od-v32-svc-head-top,
 *       .ops-od-v32-svc-title-row, .ops-od-svc-bar, .ops-od-svc-bar-left) enforce flex-wrap: wrap + min-width: 0.
 *     - Mobile <=767px Dashboard header (.ops-r696-header, .ops-r696-header-right, .ops-dash-compact-bar)
 *       allows flex-wrap: wrap + max-width: 100% so "Hướng dẫn" never clips at 390px right edge.
 *  2. assets/prompt4.css:
 *     - Mobile <=720px hotel detail containers use overflow-x: clip (NEVER overflow: hidden that breaks
 *       position: sticky) while preserving internal horizontal scroll on .tt-sheet-table-wrap.
 *     - Mobile sticky bottom bar (.tt-mobile-quote-bar) enforces height: auto, min-height,
 *       padding-bottom: calc(10px + env(safe-area-inset-bottom, 0px)), line-height: 1.35, and lifts
 *       .tt-app-version-badge above the sticky bar so "đêm" is never clipped or overlapped.
 *     - Preserves 100% of Desktop & Mobile CHỌN CHƯƠNG TRÌNH contract
 *       (.tt-prog-jump-list 2-col grid + .tt-prog-jump-btn:last-child:nth-child(odd) full-span + scroll-margin-top).
 *  3. Hygiene Gate:
 *     - Zero Unicode Emoji and Zero External CDN URLs across all 3 owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo } = require('./_portable.cjs');

const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

test('[1/4] assets/ops-workspace.css: .ops-od-code-pill wraps cleanly & parent flex containers enforce flex-wrap + min-width: 0', () => {
  const css = readRepo('assets', 'ops-workspace.css');
  const v61Idx = css.indexOf('v6.11.61 — Mobile (390x844) Overflow Polish');
  assert.ok(v61Idx > 0, 'v6.11.61 CSS polish block must exist in assets/ops-workspace.css');
  const v61Block = css.slice(v61Idx);

  // Scoped under #tt-ops-root (higher specificity than OpsOrderDetailView inline <style>)
  const pillMatch = /#tt-ops-root\s+\.ops-od-code-pill\s*\{([^}]*)\}/.exec(v61Block);
  assert.ok(pillMatch, 'Must style #tt-ops-root .ops-od-code-pill');
  const pillBody = pillMatch[1];
  assert.match(pillBody, /max-width\s*:\s*100%/i);
  assert.match(pillBody, /white-space\s*:\s*normal/i);
  assert.match(pillBody, /overflow-wrap\s*:\s*anywhere/i);
  assert.match(pillBody, /word-break\s*:\s*break-word/i);
  assert.match(pillBody, /line-height\s*:\s*1\.35/i);
  assert.match(pillBody, /text-align\s*:\s*left/i);
  assert.match(pillBody, /box-sizing\s*:\s*border-box/i);

  // Parent flex containers wrap & allow shrinking (min-width: 0)
  for (const sel of [
    '#tt-ops-root .ops-od-svc-head',
    '#tt-ops-root .ops-od-cr-head',
    '#tt-ops-root .ops-od-v32-svc-head-top',
    '#tt-ops-root .ops-od-v32-svc-title-row'
  ]) {
    assert.ok(v61Block.includes(sel), `Parent flex container ${sel} must be covered`);
  }
  assert.match(
    v61Block,
    /#tt-ops-root\s+\.ops-od-svc-head,[\s\S]*?\{[^}]*flex-wrap\s*:\s*wrap[^}]*min-width\s*:\s*0/i,
    'Parent flex containers must set flex-wrap: wrap and min-width: 0'
  );
});

test('[2/4] assets/ops-workspace.css: Mobile <=767px Dashboard header wraps cleanly so Hướng dẫn never clips at 390px', () => {
  const css = readRepo('assets', 'ops-workspace.css');
  const v61Idx = css.indexOf('v6.11.61 — Mobile (390x844) Overflow Polish');
  assert.ok(v61Idx > 0);
  const v61Block = css.slice(v61Idx);

  const mobIdx = v61Block.indexOf('@media (max-width: 767px)');
  assert.ok(mobIdx > 0, 'Must scope Dashboard mobile header fixes inside @media (max-width: 767px)');
  const mobBlock = v61Block.slice(mobIdx);

  assert.match(
    mobBlock,
    /#tt-ops-root\s+\.ops-r696-header\s*\{[^}]*flex-wrap\s*:\s*wrap[^}]*max-width\s*:\s*100%/i,
    'Mobile .ops-r696-header must enforce flex-wrap: wrap and max-width: 100%'
  );
  assert.match(
    mobBlock,
    /#tt-ops-root\s+\.ops-r696-header-right\s*\{[^}]*flex-wrap\s*:\s*wrap[^}]*max-width\s*:\s*100%/i,
    'Mobile .ops-r696-header-right must enforce flex-wrap: wrap and max-width: 100%'
  );
  assert.match(
    mobBlock,
    /#tt-ops-root\s+\.ops-r696-guide-btn\s*\{[^}]*max-width\s*:\s*100%/i,
    'Mobile .ops-r696-guide-btn must stay bounded within max-width: 100%'
  );
  assert.match(
    mobBlock,
    /#tt-ops-root\s+\.ops-dash-compact-bar,[\s\S]*?\{[^}]*flex-wrap\s*:\s*wrap[^}]*max-width\s*:\s*100%/i,
    'Mobile .ops-dash-compact-bar must also enforce flex-wrap: wrap and max-width: 100%'
  );

  // Must NOT introduce unscoped .ops-od- selectors or 900px breakpoint
  const unscoped = v61Block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('.ops-od-'));
  assert.equal(unscoped.length, 0, 'All .ops-od-* rules must remain scoped under #tt-ops-root');
});

test('[3/4] assets/prompt4.css: Mobile <=720px overflow-x: clip (no overflow: hidden), .tt-sheet-table-wrap scroll intact, .tt-mobile-quote-bar safe bottom padding & CHỌN CHƯƠNG TRÌNH intact', () => {
  const css = readRepo('assets', 'prompt4.css');
  const v61Idx = css.indexOf('v6.11.61 — Mobile (390x844) Hotel Detail Overflow & Sticky Bottom Bar Polish');
  assert.ok(v61Idx > 0, 'v6.11.61 mobile polish block must exist in assets/prompt4.css');
  const v61Block = css.slice(v61Idx);

  assert.match(v61Block, /@media\s*\(\s*max-width\s*:\s*720px\s*\)/i, 'Hotel detail mobile polish must be inside @media (max-width: 720px)');

  // Hotel detail containers use overflow-x: clip and NEVER overflow: hidden
  assert.match(
    v61Block,
    /\.tt-detail-card,\s*\.tt-detail-programs\s*\{[^}]*overflow-x\s*:\s*clip/i,
    'Hotel detail containers must use overflow-x: clip on mobile <=720px'
  );
  assert.doesNotMatch(
    v61Block,
    /overflow(?:-x|-y)?\s*:\s*hidden/i,
    'v6.11.61 mobile block MUST NOT use overflow: hidden (would break position: sticky)'
  );

  // Internal rate table wrapper keeps horizontal scroll intact
  assert.match(
    v61Block,
    /\.tt-detail-card\s+\.tt-sheet-table-wrap\s*\{[^}]*overflow-x\s*:\s*auto/i,
    '.tt-sheet-table-wrap must preserve internal overflow-x: auto scrolling on mobile'
  );

  // Sticky bottom bar: height: auto, min-height, safe-area padding-bottom, line-height: 1.35, no negative horizontal margin
  const barMatch = /\.tt-mobile-quote-bar\s*\{([^}]*)\}/.exec(v61Block);
  assert.ok(barMatch, 'Must polish .tt-mobile-quote-bar inside mobile <=720px block');
  const barBody = barMatch[1];
  assert.match(barBody, /height\s*:\s*auto/i);
  assert.match(barBody, /min-height\s*:\s*\d+px/i);
  assert.match(barBody, /padding-bottom\s*:\s*calc\(\s*10px\s*\+\s*env\(\s*safe-area-inset-bottom\s*,\s*0px\s*\)\s*\)/i);
  assert.match(barBody, /line-height\s*:\s*1\.35/i);
  assert.doesNotMatch(barBody, /margin\s*:[^;]*-/i, '.tt-mobile-quote-bar must not use negative horizontal margin on mobile <=720px');

  // v6.11.98 (Item #17): Floating bottom-left version pill retired into Menu drawer (.tt-drawer-version), so nothing overlaps sticky quote bar
  assert.equal(v61Block.includes('.tt-app-version-badge'), false, 'Retired floating .tt-app-version-badge override should be removed from mobile quote bar block');
  assert.match(css, /\.tt-drawer-profile-meta\s+\.tt-drawer-version\s*\{[^}]*font-size:\s*11px/i, 'Version slot must be styled inside Menu drawer account card');

  // Hard invariant: CHỌN CHƯƠNG TRÌNH 2-col mobile + odd last child full span + scroll-margin-top MUST remain intact
  assert.match(
    css,
    /@media\s*\(max-width\s*:\s*720px\)[\s\S]*?\.tt-prog-jump-list\{[^}]*display\s*:\s*grid[^}]*grid-template-columns\s*:\s*repeat\(\s*2\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)/i,
    'Must preserve Mobile 2-column CHỌN CHƯƠNG TRÌNH grid'
  );
  assert.match(
    css,
    /\.tt-prog-jump-btn:last-child:nth-child\(odd\)\{[^}]*grid-column\s*:\s*1\s*\/\s*-1/i,
    'Must preserve .tt-prog-jump-btn:last-child:nth-child(odd) full-row span'
  );
  assert.match(
    css,
    /\.tt-sheet-prog-banner,\s*\.tt-mirror-prog-banner,\s*\.tt-sheet-prog-sec\{[^}]*scroll-margin-top\s*:\s*calc\(var\(--tt-pilot-banner-h,\s*0px\)\s*\+\s*128px\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)/i,
    'Must preserve Desktop scroll-margin-top 128px'
  );
  assert.match(
    css,
    /@media\s*\(max-width\s*:\s*720px\)[\s\S]*?\.tt-sheet-prog-banner,\s*\.tt-mirror-prog-banner,\s*\.tt-sheet-prog-sec\{[^}]*scroll-margin-top\s*:\s*calc\(var\(--tt-pilot-banner-h,\s*0px\)\s*\+\s*118px\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)/i,
    'Must preserve Mobile scroll-margin-top 118px'
  );
});

test('[4/4] Hygiene Gate: Zero Unicode Emoji & Zero External CDN across all 3 owned files', () => {
  const ownedFiles = [
    ['assets', 'ops-workspace.css'],
    ['assets', 'prompt4.css'],
    ['tests', 'v61161_mobile_overflow_polish.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const content = readRepo(...parts);
    const label = parts.join('/');
    const emoji = content.match(STRICT_EMOJI_RE);
    assert.equal(emoji, null, `Unicode Emoji "${emoji?.[0]}" forbidden in ${label}`);
    const cdn = content.match(EXTERNAL_CDN_RE);
    assert.equal(cdn, null, `External CDN "${cdn?.[0]}" forbidden in ${label}`);
  }
});
