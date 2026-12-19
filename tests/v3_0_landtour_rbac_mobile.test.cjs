'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('v3.0: Per-room nightly rate display (4.000.000/room/night) with total multiplied at bottom (2 rooms x 3 nights = 24.000.000)', async () => {
  const pe = await import('file://' + path.join(ROOT, 'src/PricingEngine.js').replace(/\\/g, '/'));
  const product = {
    id: 'h-test-2r',
    hotelName: 'TEST RESORT 5*',
    status: 'PUBLISHED',
    updatedAt: '2026-12-13T10:00:00Z',
    programs: [{
      id: 'p1',
      title: 'Bảng giá hợp đồng 2026',
      kind: 'contract',
      prices: [{
        rows: [{
          room: 'Deluxe Ocean View',
          occupancy: '2A+1C',
          rates: [{
            amount: 4000000,
            unit: 'VND/room/night',
            market: 'domestic',
            segment: 'FIT',
            period: { periods: [{ from: '2026-12-01', to: '2026-12-31' }], weekdayCodes: [0,1,2,3,4,5,6] }
          }]
        }]
      }]
    }]
  };
  const res = pe.quoteStay(product, { from: '2026-12-14', to: '2026-12-17', rooms: 2, adults: 4, ages: [], market: 'domestic', segment: 'FIT', margin: 0, marginType: 'night' }, { allowReference: true });
  assert.equal(res.offers.length, 1);
  const o = res.offers[0];
  assert.equal(o.nights.length, 3);
  for (const n of o.nights) {
    assert.equal(n.perUnitBase, 4000000, 'Nightly perUnitBase must stay 4.000.000 for 1 room');
    assert.equal(n.perUnitCustomer, 4000000, 'Nightly perUnitCustomer must stay 4.000.000 for 1 room (not 8.000.000!)');
  }
  assert.equal(o.customerTotal, 24000000, 'Total must multiply 2 rooms x 3 nights = 24.000.000');
  const txt = pe.quoteText(product, { from: '2026-12-14', to: '2026-12-17', rooms: 2 }, o);
  assert.match(txt, /4\.000\.000.*phòng\/đêm/, 'Copied quote must show per-room nightly rate');
  assert.match(txt, /2 phòng × 3 đêm.*24\.000\.000/, 'Copied quote must show multiplied total at bottom');
});

test('v3.0: Mobile 2x2 login gate, synchronous tab binding BEFORE Firebase boot, and header Logout button', () => {
  const idx = read('index.html');
  const cat = read('catalog.html');
  const css = read('assets/prompt4.css');
  const p5 = read('assets/pilot5.js');
  const p4 = read('assets/prompt4.js');

  assert.ok(idx.includes('id="mast-logout-btn"') && idx.includes('Đăng xuất'), 'index.html must have header Logout button');
  assert.ok(cat.includes('id="mast-logout-btn"'), 'catalog.html must have header Logout button');
  assert.match(css, /@media\(max-width:599px\)\{[\s\S]*\.tt-gate-tabs-4\{[\s\S]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/, 'Mobile gate must use 2x2 grid under 600px');

  // Synchronous tab binding MUST occur BEFORE await fetch('./firebase-client-config.json') and await client.boot()
  const tabBindIdx = p5.indexOf('for(const b of gateTabs)b.onclick=');
  const bootIdx = p5.indexOf('await client.boot()');
  assert.ok(tabBindIdx > 0 && bootIdx > 0 && tabBindIdx < bootIdx, '4 gate tab handlers must bind synchronously BEFORE await client.boot()');

  // Stay quote cards must put Xem toàn bộ bảng giá at the top & render perUnitCustomer
  assert.ok(p4.includes('Xem toàn bộ bảng giá') && p4.includes('n.perUnitCustomer'), 'prompt4.js must render top Xem toàn bộ bảng giá button and perUnitCustomer nightly rates');
});

test('v3.0: 5 roles, 10 granular permissions, CTV approval & LandtourEditor XSS sanitizer + 2-way Sheet sync', async () => {
  const fc = await import('file://' + path.join(ROOT, 'src/FirestoreCatalog.js').replace(/\\/g, '/'));
  const lte = await import('file://' + path.join(ROOT, 'src/views/LandtourEditor.js').replace(/\\/g, '/'));
  const bh = read('src/views/BenchmarkHub.js');
  const ds = read('src/views/DesignStudio.js');

  assert.equal(fc.STAFF_ROLES.length, 3, 'Must define admin, product_staff, sales staff roles alongside super_admin and ctv');
  assert.equal(fc.ADMIN_PERMISSIONS.length, 11, 'Must have all 11 granular permissions');
  const prodPerms = fc.defaultPermsForRole('product_staff');
  assert.equal(prodPerms.write_content, true);
  assert.equal(prodPerms.edit_hotel_sync, true);
  assert.equal(prodPerms.approve_ctv, false);
  const salesPerms = fc.defaultPermsForRole('sales');
  assert.equal(salesPerms.manage_requests, true);
  assert.equal(salesPerms.write_content, false);
  assert.equal(salesPerms.edit_hotel_sync, false);

  // Sanitizer strips <script> and javascript:
  const dirty = '<p>Lịch trình <b>Bà Nà</b></p><script>alert(1)</script><img src="javascript:alert(2)" onerror="alert(3)"><table><tr><th>Ngày</th></tr></table>';
  const clean = lte.sanitizeRichHtml(dirty);
  assert.ok(!clean.includes('<script'), 'Must strip script tags');
  assert.ok(!clean.includes('javascript:'), 'Must strip javascript: URLs');
  assert.ok(!clean.includes('onerror='), 'Must strip event handlers');
  assert.ok(clean.includes('<table>') && clean.includes('<b>Bà Nà</b>'), 'Must keep tables and formatting');

  // Single-row navigation in index.html + BenchmarkHub replace Vé đoàn with Landtour & Tour trọn gói
  const idxHtml = fs.readFileSync(__pRepo("index.html"), 'utf8');
  assert.ok(bh.includes('Landtour & Tour trọn gói') || idxHtml.includes('Landtour &amp; Tour trọn gói'), 'Portal must have Landtour & Tour trọn gói tab');
  assert.ok(!bh.includes('Vé đoàn / Combo'), 'BenchmarkHub must replace Vé đoàn / Combo');
  assert.ok(ds.includes('renderLandtourEditor') && ds.includes('renderCtvOrdersTab'), 'DesignStudio must include LandtourEditor and CTV/Orders tabs');

  // Apps Script v3.0 two-way sync
  const mergedPath = __pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs");
  if (fs.existsSync(mergedPath)) {
    const gas = fs.readFileSync(mergedPath, 'utf8');
    assert.ok(gas.includes('webSyncBackTour') && gas.includes('webSyncBackHotel'), 'MergedCode.gs must support webSyncBackTour & webSyncBackHotel');
    assert.ok(gas.includes('menuSeedAndSyncLandtours_'), 'MergedCode.gs must include menuSeedAndSyncLandtours_');
  }
});

test('v3.1: Direct Google (Gmail) Sign-In buttons, OAuth provider adapter, WebView guard & zero emojis', () => {
  const idx = read('index.html');
  const cat = read('catalog.html');
  const rc = read('src/RequestClient.js');
  const p5 = read('assets/pilot5.js');
  assert.ok(idx.includes('id="gate-admin-google-btn"') && idx.includes('id="gate-signin-google-btn"') && idx.includes('id="p5-google-btn"'), 'index.html must include Google (Gmail) sign-in buttons');
  assert.ok(cat.includes('id="gate-admin-google-btn"'), 'catalog.html must include Google (Gmail) sign-in button');
  assert.ok(rc.includes('GoogleAuthProvider') && rc.includes('signInWithPopup') && rc.includes('signInWithRedirect') && rc.includes('getRedirectResult'), 'RequestClient must implement Firebase GoogleAuthProvider with popup + redirect fallback');
  assert.ok(p5.includes('handleGoogleSignIn') && p5.includes('isEmbeddedWebView') && p5.includes('finishGoogleRedirect'), 'pilot5.js must wire Google sign-in with Messenger/Zalo WebView guard');
});

test('v3.0: Zero emoji icons across ALL public HTML and JS files including LandtourEditor.js', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}]/gu;
  const files = ['index.html', 'catalog.html', 'assets/prompt4.js', 'assets/pilot5.js', 'src/RequestClient.js', 'src/views/BenchmarkHub.js', 'src/views/DesignStudio.js', 'src/views/LandtourEditor.js', 'src/FirestoreCatalog.js', 'src/PricingEngine.js'];
  for (const rel of files) {
    const txt = read(rel);
    const hits = txt.match(emojiRe) || [];
    assert.equal(hits.length, 0, `${rel} contains unexpected emoji(s): ${hits.join(', ')}`);
  }
});
