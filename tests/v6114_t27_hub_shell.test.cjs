'use strict';

/**
 * v6.11.4 (The 27 Batch 1 — w1-hub-shell):
 * 1) Sidecar CSS assets/t27-compact.css loaded right after prompt4.css in index.html & catalog.html
 *    while preserving <header class="entry-home tt-hero-banner"> for v64-hub-ui compatibility.
 * 2) CSS contracts: hide pink hero banner & duplicate #p4-quote sub-nav; Mobile Tickets IMG_01/02
 *    alignment, nowrap "Ngày sử dụng *", inline markup presets, compact cart bar + safe-area,
 *    #tt-ve-fab avoidance via body.tt-has-bottom-bar + :has(); .tt-lt-row-cond; Top-Layer
 *    dialog.tt-quote-share-dialog::backdrop; Combo 3-block & Stay Quote compact rules.
 * 3) assets/prompt4.js syncs aria-hidden="true" on pink banner, hides redundant #p4-quote sub-nav,
 *    clears body.tt-has-bottom-bar on route switch, and wires getUser/getPilotPersona into Hub.
 * 4) BenchmarkHub.js renders norm.condition (.tt-lt-row-cond) in column 1 of Landtour price table
 *    (Cù Lao Chàm 1–<4 tuổi / 4–9 tuổi / Trên 9 tuổi), clears body.tt-has-bottom-bar in
 *    preparePaneClear, and forwards pilotPersona/role/user down to renderTicketsViewV25.
 * 5) Static hygiene: Zero Unicode Emoji, Zero external CDN, Zero static Ops/VisualEditor imports.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = resolveRepo();
const { Window } = loadHappyDom();

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860 } = {}) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'KeyboardEvent', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  for (const k of keys) {
    if (k === 'requestAnimationFrame') setG(k, (cb) => setTimeout(cb, 0));
    else if (k === 'window') setG(k, win);
    else setG(k, win[k]);
  }
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.happyDOM?.close?.(); } catch (_) {}
      try { win.close?.(); } catch (_) {}
    }
  };
}

test('v6.11.4 [1/5] index.html & catalog.html load t27-compact.css immediately after prompt4.css while keeping hero banner HTML intact', () => {
  const appVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version;
  const escapedVer = appVer.replace(/\./g, '\\.');
  for (const rel of ['index.html', 'catalog.html']) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const p4Href = `./assets/prompt4.css?v=v${appVer}`;
    const t27Href = `./assets/t27-compact.css?v=v${appVer}`;
    const p4Idx = html.indexOf(p4Href);
    const t27Idx = html.indexOf(t27Href);
    assert.ok(p4Idx >= 0, `${rel} must link prompt4.css?v=v${appVer}`);
    assert.ok(t27Idx > p4Idx, `${rel} must link t27-compact.css?v=v${appVer} right after prompt4.css`);
    assert.match(
      html,
      new RegExp(`<link rel="stylesheet" href="\\./assets/prompt4\\.css\\?v=v${escapedVer}"><link rel="stylesheet" href="\\./assets/t27-compact\\.css\\?v=v${escapedVer}">`),
      `${rel} must load t27-compact.css immediately after prompt4.css`
    );
    assert.match(
      html,
      /<header class="entry-home tt-hero-banner"[^>]*>[\s\S]*?<h1[^>]*>Tra theo kỳ nghỉ<\/h1>[\s\S]*?<\/header>/,
      `${rel} must preserve pink hero banner DOM for v64-hub-ui parity`
    );
  }
});

test('v6.11.4 [2/5] assets/t27-compact.css covers banner hide, Mobile Tickets IMG_01/02, #tt-ve-fab avoidance, .tt-lt-row-cond, dialog A6 & Combo/Stay layout', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets', 't27-compact.css'), 'utf8');

  // 1) Hide pink hero banner & duplicate sub-nav in #p4-quote
  assert.match(css, /#p4-quote\s*>\s*header\.entry-home\.tt-hero-banner[\s\S]*?display:\s*none\s*!important[\s\S]*?height:\s*0\s*!important/);
  assert.match(css, /#p4-quote\s*>\s*\.tt-sub-nav[\s\S]*?display:\s*none\s*!important/);

  // 2) Mobile Tickets IMG_01/02: equal-height Search+Date, nowrap date label, direct presets, safe-area cart bar
  assert.match(css, /\.tt-tkv25-search-date-row[\s\S]*?align-items:\s*stretch\s*!important/);
  assert.match(css, /\.tt-tkv25-date-lbl[\s\S]*?white-space:\s*nowrap\s*!important/);
  assert.match(css, /\.tt-tkv25-presets-panel[\s\S]*?display:\s*flex\s*!important/);
  assert.match(css, /env\(safe-area-inset-bottom,\s*0px\)/);

  // 3) #tt-ve-fab avoidance selectors
  assert.ok(css.includes('body.tt-has-bottom-bar #tt-ve-fab'), 'Must include fallback body.tt-has-bottom-bar #tt-ve-fab');
  assert.ok(css.includes('body:has(.tt-tkv2-cart-bar:not([hidden])) #tt-ve-fab'), 'Must include :has(.tt-tkv2-cart-bar:not([hidden])) #tt-ve-fab');
  assert.ok(css.includes('body:has(.tt-combo-mobile-bar:not([hidden])) #tt-ve-fab'), 'Must include :has(.tt-combo-mobile-bar:not([hidden])) #tt-ve-fab');

  // 4) Landtour condition pill & Top-Layer dialog A6
  assert.match(css, /\.tt-lt-row-cond\s*\{/);
  assert.match(css, /dialog\.tt-quote-share-dialog::backdrop\s*\{\s*background:\s*transparent;\s*\}/);

  // 5) Combo 3-block & Stay Quote compact rules
  assert.match(css, /\.tt-combo-desktop-split/);
  assert.match(css, /\.tt-combo-mobile-bar/);
  assert.match(css, /\.tt-combo-actions-4/);
});

test('v6.11.4 [3/5] assets/prompt4.js syncs aria-hidden on pink banner, hides duplicate #p4-quote sub-nav, clears tt-has-bottom-bar & passes pilotPersona to Hub', () => {
  const p4Src = fs.readFileSync(path.join(ROOT, 'assets', 'prompt4.js'), 'utf8');
  assert.match(p4Src, /function syncStayRouteChromeCompact\s*\(isStay\)/);
  assert.match(p4Src, /banner\.setAttribute\('aria-hidden',\s*'true'\)/);
  assert.match(p4Src, /subNav\.hidden=Boolean\(isStay\)/);
  assert.match(p4Src, /document\.body\.classList\.remove\('tt-has-bottom-bar'\)/);
  assert.match(p4Src, /syncStayRouteChromeCompact\(name==='stay'\)/);
  assert.match(p4Src, /getPilotPersona:\s*\(\)=>/);
  assert.match(p4Src, /getUser:\s*\(\)=>fbUserState/);
});

test('v6.11.4 [4/5] BenchmarkHub.js renders norm.condition (.tt-lt-row-cond) in Cù Lao Chàm price table, cleans tt-has-bottom-bar in preparePaneClear & passes pilotPersona to Tickets', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const cuLaoCham = {
    id: 'lt-cu-lao-cham-t27',
    kind: 'landtour',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – CÙ LAO CHÀM',
    destination: 'Đà Nẵng',
    departure: '08h00 – 15h00',
    validPeriod: '20/09/2026 – 31/12/2026',
    scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-cu-lao-cham.webp',
    itineraryImageStatus: 'READY',
    prices: [
      { label: 'Đón tại Đà Nẵng · Người lớn Việt Nam', condition: 'Trên 9 tuổi', retailPrice: 650000, agencyPrice: 600000, unit: 'khách' },
      { label: 'Đón tại Đà Nẵng · Trẻ em Việt Nam', condition: '1–<4 tuổi · 50% giá NL', retailPrice: 325000, agencyPrice: 300000, unit: 'khách' },
      { label: 'Đón tại Đà Nẵng · Trẻ em Việt Nam', condition: '4–9 tuổi · 80% giá NL', retailPrice: 520000, agencyPrice: 480000, unit: 'khách' },
      { label: 'Người lớn (Trên 9 tuổi)', condition: 'Trên 9 tuổi', retailPrice: 590000, agencyPrice: 540000, unit: 'khách' },
      { label: 'Phụ thu riêng', condition: '', retailPrice: 100000, agencyPrice: 100000, unit: 'khách' }
    ],
    includes: '\u2022 Cano cao tốc chất lượng cao',
    excludes: '\u2022 Chi phí cá nhân',
    notes: '\u2022 Trẻ em dưới 1 tuổi: free',
    active: true
  };

  const sampleTicket = {
    id: 'tk-ba-na-t27',
    title: 'Sun World Ba Na Hills',
    destination: 'Đà Nẵng',
    active: true,
    prices: [
      { label: 'Vé cáp treo Người lớn', agencyPrice: 900000, retailPrice: 950000, unit: 'vé' }
    ]
  };

  const hub = createBenchmarkHub(host, {
    getPilotPersona: () => 'ctv_pilot',
    getUser: () => ({ uid: 'u-1', role: 'admin', isAdmin: true })
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [cuLaoCham],
      tickets: [sampleTicket],
      incentives: {}
    }
  });

  // A) Cù Lao Chàm price table displays norm.condition right beside norm.label
  hub.openLandtour('lt-cu-lao-cham-t27');
  const rows = [...host.querySelectorAll('.tt-lt-price-table tbody tr')];
  assert.equal(rows.length, 5, 'Must render all 5 Cù Lao Chàm rows');

  const row0Cond = rows[0].querySelector('th .tt-lt-row-cond[data-tt-lt-row-cond="1"]');
  const row1Cond = rows[1].querySelector('th .tt-lt-row-cond[data-tt-lt-row-cond="1"]');
  const row2Cond = rows[2].querySelector('th .tt-lt-row-cond[data-tt-lt-row-cond="1"]');
  const row3Cond = rows[3].querySelector('th .tt-lt-row-cond[data-tt-lt-row-cond="1"]');
  const row4Cond = rows[4].querySelector('th .tt-lt-row-cond[data-tt-lt-row-cond="1"]');

  assert.equal(row0Cond?.textContent?.trim(), 'Trên 9 tuổi');
  assert.equal(row1Cond?.textContent?.trim(), '1–<4 tuổi · 50% giá NL');
  assert.equal(row2Cond?.textContent?.trim(), '4–9 tuổi · 80% giá NL');
  assert.equal(row3Cond, null, 'Must NOT duplicate condition when label already contains condition text');
  assert.equal(row4Cond, null, 'Must NOT render empty .tt-lt-row-cond when condition is blank');

  // Distinguishable retail & agency prices for the two child age brackets
  assert.match(rows[1].querySelector('.tt-lt-retail-cell')?.textContent || '', /325\.000/);
  assert.match(rows[1].querySelector('.tt-lt-agency-cell')?.textContent || '', /300\.000/);
  assert.match(rows[2].querySelector('.tt-lt-retail-cell')?.textContent || '', /520\.000/);
  assert.match(rows[2].querySelector('.tt-lt-agency-cell')?.textContent || '', /480\.000/);

  // B) preparePaneClear removes body.tt-has-bottom-bar when leaving Tickets / switching panes
  hub.setTab('tickets');
  dom.doc.body.classList.add('tt-has-bottom-bar');
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), true);

  hub.setTab('flights_link');
  assert.equal(
    dom.doc.body.classList.contains('tt-has-bottom-bar'),
    false,
    'Switching away from Tickets must invoke preparePaneClear and remove body.tt-has-bottom-bar'
  );

  // C) Static wiring check: BenchmarkHub forwards pilotPersona, role, user to renderTicketsViewV25
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src', 'views', 'BenchmarkHub.js'), 'utf8');
  assert.match(
    hubSrc,
    /function renderTicketsPane\(rightPane\)[\s\S]*?pilotPersona:\s*activePersona[\s\S]*?role:\s*effectiveRole[\s\S]*?renderTicketsViewV25\(/,
    'renderTicketsPane must resolve activePersona/effectiveRole and forward them to renderTicketsViewV25'
  );
  assert.match(
    hubSrc,
    /function preparePaneClear\(paneEl\)[\s\S]*?classList\?\.remove\?\.\('tt-has-bottom-bar'\)/,
    'preparePaneClear must clear body.tt-has-bottom-bar'
  );
});

test('v6.11.4 [5/5] Static hygiene: Zero Unicode Emoji, Zero external CDN & Zero static Ops/VisualEditor imports in owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
  const forbiddenImportRx = /^\s*import\s+[\s\S]*?from\s+['"][^'"]*(?:views\/ops\/|VisualEditor\.js)['"]/m;

  const ownedFiles = [
    ['assets', 't27-compact.css'],
    ['assets', 'prompt4.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['tests', 'v6114_t27_hub_shell.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    const emojiHit = src.match(emojiRx);
    assert.equal(emojiHit, null, `Disallowed Unicode Emoji "${emojiHit?.[0]}" in ${parts.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${parts.join('/')}`);
    if (parts[parts.length - 1].endsWith('.js')) {
      assert.equal(forbiddenImportRx.test(src), false, `Disallowed static Ops/VisualEditor import in ${parts.join('/')}`);
    }
  }
});
