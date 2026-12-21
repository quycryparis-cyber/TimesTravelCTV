'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const { Window } = loadHappyDom();

function makeDomEnv(width = 1280, height = 900) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.localStorage = win.localStorage;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  return {
    win,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
      try { win.close(); } catch (_) {}
    }
  };
}

test('v6.8.3 [1/5] Item 5.1: Compact signup OTP form in index.html & catalog.html (no channel radios, no send-otp button, hidden by default)', () => {
  for (const rel of ['index.html', 'catalog.html']) {
    const html = read(rel);
    const win = new Window({ url: 'https://ctv.timestravel.vn/' });
    try {
      win.document.write(html);
      const doc = win.document;
      const form = doc.getElementById('tt-gate-signup');
      assert.ok(form, `${rel} must contain #tt-gate-signup`);

      // Removed legacy channel switcher and standalone send-otp button
      assert.equal(doc.getElementById('gate-otp-channel-row'), null, `${rel} must remove #gate-otp-channel-row`);
      assert.equal(doc.getElementById('gate-otp-ch-email'), null, `${rel} must remove #gate-otp-ch-email`);
      assert.equal(doc.getElementById('gate-otp-ch-zalo'), null, `${rel} must remove #gate-otp-ch-zalo`);
      assert.equal(doc.getElementById('gate-otp-zalo-opt'), null, `${rel} must remove #gate-otp-zalo-opt`);
      assert.equal(doc.getElementById('gate-send-otp-btn'), null, `${rel} must remove #gate-send-otp-btn`);

      // Hidden OTP box with status + verify row + input + verify + hidden resend
      const otpBox = form.querySelector('#gate-signup-otp-box');
      assert.ok(otpBox, `${rel} must include #gate-signup-otp-box`);
      assert.equal(otpBox.hidden, true, `${rel} #gate-signup-otp-box must be hidden by default`);

      const statusEl = otpBox.querySelector('#gate-otp-status');
      assert.ok(statusEl && statusEl.getAttribute('role') === 'status', `${rel} must include #gate-otp-status[role="status"]`);

      const verifyRow = otpBox.querySelector('#gate-otp-verify-row');
      assert.ok(verifyRow && verifyRow.hidden === false, `${rel} must include visible #gate-otp-verify-row inside hidden box`);

      const otpInp = verifyRow.querySelector('#gate-signup-otp');
      assert.ok(otpInp, `${rel} must include #gate-signup-otp`);
      assert.equal(otpInp.getAttribute('placeholder'), 'Nhập mã xác minh 6 số từ Zalo');
      assert.equal(otpInp.getAttribute('maxlength'), '6');
      assert.equal(otpInp.getAttribute('inputmode'), 'numeric');

      const verifyBtn = verifyRow.querySelector('#gate-verify-otp-btn');
      assert.ok(verifyBtn && verifyBtn.textContent.trim() === 'Xác nhận mã', `${rel} verify button must read "Xác nhận mã"`);

      const resendBtn = verifyRow.querySelector('#gate-resend-otp-btn');
      assert.ok(resendBtn && resendBtn.hidden === true && resendBtn.textContent.trim() === 'Gửi lại mã', `${rel} resend button must be hidden by default with text "Gửi lại mã"`);
    } finally {
      try { win.close(); } catch (_) {}
    }
  }
});

test('v6.8.3 [2/5] Mobile Menu: Separate sibling group "Khu làm việc & Tạo đơn" on mobile without changing desktop menu', () => {
  const html = read('index.html');
  const css = read('assets/prompt4.css');
  const p4 = read('assets/prompt4.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    win.document.write(html);
    const doc = win.document;

    const drawerBody = doc.querySelector('#tt-side-drawer .tt-drawer-body');
    assert.ok(drawerBody, 'index.html must contain #tt-side-drawer .tt-drawer-body');
    const detailsList = [...drawerBody.querySelectorAll(':scope > details.tt-drawer-acc')];
    assert.ok(detailsList.length >= 4, 'Drawer must have at least 4 sibling accordion groups');

    const prodGroup = detailsList[0];
    const opsMobileGroup = detailsList[1];
    const ctvGroup = detailsList[2];

    assert.match(prodGroup.querySelector('summary').textContent, /Sản phẩm & Báo giá/);
    assert.equal(opsMobileGroup.id, 'tt-drawer-ops-group');
    assert.ok(opsMobileGroup.classList.contains('tt-drawer-ops-group-mobile'));
    assert.equal(opsMobileGroup.open, true, '#tt-drawer-ops-group must default to open');
    assert.equal(opsMobileGroup.hidden, true, '#tt-drawer-ops-group must default to hidden');
    assert.equal(opsMobileGroup.querySelector('summary').textContent.trim(), 'Khu làm việc & Tạo đơn');
    assert.match(ctvGroup.querySelector('summary').textContent, /Tác nghiệp CTV/);

    // Mobile ops buttons in exact order: Tạo đơn nhanh -> Khu làm việc
    const mobileBtns = [...opsMobileGroup.querySelectorAll('button')];
    assert.deepEqual(
      mobileBtns.map((b) => [b.id, b.textContent.trim(), b.hidden]),
      [
        ['tt-drawer-ops-quick-mobile-btn', 'Tạo đơn nhanh', true],
        ['tt-drawer-ops-work-mobile-btn', 'Khu làm việc', true]
      ]
    );

    // Desktop ops buttons remain inside Sản phẩm & Báo giá with tt-drawer-desktop-only
    const deskQuick = prodGroup.querySelector('#tt-drawer-ops-quick-btn');
    const deskWork = prodGroup.querySelector('#tt-drawer-ops-work-btn');
    assert.ok(deskQuick && deskQuick.classList.contains('tt-drawer-desktop-only'), 'Desktop #tt-drawer-ops-quick-btn must stay in Sản phẩm & Báo giá with tt-drawer-desktop-only');
    assert.ok(deskWork && deskWork.classList.contains('tt-drawer-desktop-only'), 'Desktop #tt-drawer-ops-work-btn must stay in Sản phẩm & Báo giá with tt-drawer-desktop-only');
  } finally {
    try { win.close(); } catch (_) {}
  }

  // Responsive CSS guards
  assert.match(css, /@media\s*\(min-width:\s*769px\)\s*\{[\s\S]*?\.tt-drawer-ops-group-mobile\s*\{\s*display:\s*none\s*!important\s*\}/i);
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{[\s\S]*?\.tt-drawer-desktop-only\s*\{\s*display:\s*none\s*!important\s*\}/i);

  // prompt4.js syncAdminNavButtons + click bindings
  assert.match(p4, /\$\('tt-drawer-ops-group'\)\)\.hidden=!showOpsBtns|\$\('tt-drawer-ops-group'\)\$\('tt-drawer-ops-group'\)\.hidden=!showOpsBtns|\$\('tt-drawer-ops-group'\)\)\$\('tt-drawer-ops-group'\)\.hidden=!showOpsBtns/);
  assert.ok(p4.includes("$('tt-drawer-ops-group').hidden=!showOpsBtns"), 'syncAdminNavButtons must sync #tt-drawer-ops-group hidden');
  assert.ok(p4.includes("$('tt-drawer-ops-quick-mobile-btn').hidden=!showOpsBtns"), 'syncAdminNavButtons must sync #tt-drawer-ops-quick-mobile-btn hidden');
  assert.ok(p4.includes("$('tt-drawer-ops-work-mobile-btn').hidden=!showOpsBtns"), 'syncAdminNavButtons must sync #tt-drawer-ops-work-mobile-btn hidden');
  assert.ok(p4.includes("$('tt-drawer-ops-quick-mobile-btn').onclick=()=>openLazyOpsWorkspace('quick-order')"), 'Mobile quick-order button must open quick-order');
  assert.ok(p4.includes("$('tt-drawer-ops-work-mobile-btn').onclick=()=>openLazyOpsWorkspace('dashboard')"), 'Mobile ops workspace button must open dashboard by default (The 13 #2)');
});

test('v6.8.3 [3/5] Card 12 Item 01: Mobile Notification Popover full-width fixed without left clipping & dynamic top positioning', () => {
  const html = read('index.html');
  const css = read('assets/prompt4.css');
  const p4 = read('assets/prompt4.js');

  // Bell button remains in .tt-hdr-noti-wrap inside #tt-ctv-header-bar (never moved)
  assert.match(html, /id="tt-ctv-header-bar"[\s\S]{0,600}class="tt-hdr-noti-wrap"[\s\S]{0,300}id="tt-hdr-noti-btn"/);

  // Wrapper position:relative + Desktop keeps position:absolute
  assert.match(css, /\.tt-hdr-noti-wrap\s*\{\s*position:\s*relative;\s*display:\s*inline-flex;\s*align-items:\s*center\s*\}/);
  assert.match(css, /\.tt-hdr-noti-pop\s*\{\s*position:\s*absolute;/);

  // Mobile media query overrides popover to fixed full-width within viewport with safe text wrap
  const mobileBlockIdx = css.lastIndexOf('@media (max-width:768px)');
  assert.ok(mobileBlockIdx > 0, 'Must contain @media (max-width:768px) block for notification popover');
  const mobileCss = css.slice(mobileBlockIdx);
  assert.match(mobileCss, /\.tt-hdr-noti-pop\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?top:\s*var\(--tt-noti-top,\s*64px\);[\s\S]*?left:\s*12px;[\s\S]*?right:\s*12px;[\s\S]*?width:\s*auto;[\s\S]*?max-width:\s*calc\(100vw\s*-\s*24px\);[\s\S]*?box-sizing:\s*border-box;[\s\S]*?max-height:\s*min\(70vh,\s*420px\);[\s\S]*?overflow-x:\s*hidden;/);
  assert.match(mobileCss, /\.tt-hdr-mark-read\s*\{[\s\S]*?flex-shrink:\s*0/);
  assert.match(mobileCss, /overflow-wrap:\s*anywhere;[\s\S]*?word-break:\s*break-word;[\s\S]*?white-space:\s*normal/);

  // prompt4.js dynamic top helper + resize listener + desktop cleanup
  assert.match(p4, /function positionMobileNotiPop\s*\(\)/);
  assert.match(p4, /window\.innerWidth\s*<=\s*768/);
  assert.match(p4, /Math\.max\(\s*52\s*,\s*Math\.min\(\s*window\.innerHeight\s*-\s*160\s*,\s*Math\.round\(\s*rect\.bottom\s*\+\s*8\s*\)\s*\)\s*\)/);
  assert.match(p4, /setProperty\(\s*'--tt-noti-top'/);
  assert.match(p4, /removeProperty\(\s*'--tt-noti-top'/);
  assert.match(p4, /window\.addEventListener\(\s*'resize'/);
});

test('v6.8.3 [4/5] Item 10.1: Combo Quote 100% synced across Web, Copy & PDF (count >= 2 & conditional child age splitting)', async () => {
  const comboEngine = await importEsm('src/ComboEngine.js');
  const { mountComboQuoteView } = await importEsm('src/views/ComboQuoteView.js');
  const { buildComboQuotePdfDocument } = await importEsm('src/views/QuotePdfBuilder.js');
  const pdfSrc = read('src/views/QuotePdfBuilder.js');

  assert.match(pdfSrc, /import\s*\{[^}]*formatComboGroupPriceLine[^}]*\}\s*from\s*['"]\.\.\/ComboEngine\.js['"]/, 'QuotePdfBuilder.js must import formatComboGroupPriceLine from ../ComboEngine.js');

  // Unit checks for formatComboGroupPriceLine
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'adult', count: 0, unitPrice: 2500000 }), '');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'adult', count: 1, unitPrice: 2500000 }), 'Người lớn: 2.500.000đ/người');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'adult', count: 2, unitPrice: 2500000 }), 'Người lớn (2): 2.500.000đ/người');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'child', count: 1, ageLabel: '', unitPrice: 1200000 }), 'Trẻ em: 1.200.000đ/trẻ');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'child', count: 2, ageLabel: '', unitPrice: 1200000 }), 'Trẻ em (2): 1.200.000đ/trẻ');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'child', count: 1, ageLabel: '4 tuổi', unitPrice: 800000 }), 'Trẻ em 4 tuổi: 800.000đ/trẻ');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'child', count: 2, ageLabel: '6–11 tuổi', unitPrice: 1500000 }), 'Trẻ em 6–11 tuổi (2): 1.500.000đ/trẻ');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'infant', count: 1, unitPrice: 0, isFreeDisplay: true }), 'Em bé: Miễn phí');
  assert.equal(comboEngine.formatComboGroupPriceLine({ group: 'infant', count: 2, unitPrice: 0, isFreeDisplay: true }), 'Em bé (2): Miễn phí');

  // Case A: 2 children with SAME unit price -> merged into 1 line "Trẻ em (2)" WITHOUT age label!
  const sameChildRes = comboEngine.computeComboQuote({
    hotelId: 'h-same-kids',
    fromDate: '2026-12-20',
    toDate: '2026-12-22',
    rooms: [{
      roomName: 'Deluxe',
      adults: 2,
      roomCost: '4.400.000',
      children: [
        { age: 4, roomSurcharge: '500.000' },
        { age: 8, roomSurcharge: '500.000' }
      ],
      infants: 2
    }],
    profit: { adult: '300.000', child: '100.000', infant: '0' }
  });
  assert.equal(sameChildRes.hasMultipleChildBuckets, false, 'Same child price must NOT set hasMultipleChildBuckets');
  const sameChildLine = sameChildRes.perPersonLines.find((l) => l.group === 'child');
  assert.equal(sameChildLine.ageLabel, '', 'Same child price must NOT attach ageLabel');
  assert.equal(comboEngine.formatComboGroupPriceLine(sameChildLine), 'Trẻ em (2): 600.000đ/trẻ');

  const sameSanitized = comboEngine.toSanitizedClientQuotePayload(sameChildRes, {
    hotelName: 'Shilla Monogram',
    fromDate: '2026-12-20',
    toDate: '2026-12-22',
    nights: 2,
    roomsSummary: 'Deluxe'
  });
  const sameText = comboEngine.renderComboClientText(sameSanitized);
  assert.ok(sameText.includes('Giá combo'));
  assert.ok(sameText.includes('Người lớn (2): 2.500.000đ/người'));
  assert.ok(sameText.includes('Trẻ em (2): 600.000đ/trẻ'));
  assert.ok(sameText.includes('Em bé (2): Miễn phí'));
  assert.ok(sameText.includes('Tổng: 6.200.000đ'));
  assert.ok(!sameText.includes('4 tuổi') && !sameText.includes('8 tuổi'), 'Must NOT split child ages when unit prices are equal');

  // Case B: Children with DIFFERENT unit prices -> split by ageLabel & 100% synced across Web + Copy + PDF!
  const env = makeDomEnv();
  try {
    const host = env.win.document.createElement('div');
    env.win.document.body.append(host);

    const combo = mountComboQuoteView(host, {
      canManageProfit: true,
      initial: {
        hotelName: 'Bliss Hội An Resort',
        fromDate: '2026-12-20',
        toDate: '2026-12-22',
        rooms: [{
          roomName: 'Deluxe',
          adults: 2,
          roomCost: '4.400.000',
          children: [
            { age: 4, roomSurcharge: '300.000' },
            { age: 6, roomSurcharge: '800.000' },
            { age: 9, roomSurcharge: '800.000' }
          ],
          infants: 1
        }],
        profit: { adult: '300.000', child: '100.000', infant: '0' }
      }
    });

    const result = combo.getComboResult();
    const sanitized = combo.getSanitizedPayload();
    assert.equal(result.hasMultipleChildBuckets, true);
    assert.equal(sanitized.hasMultipleChildBuckets, true);

    const expectedLines = [
      'Người lớn (2): 2.500.000đ/người',
      'Trẻ em 4 tuổi: 400.000đ/trẻ',
      'Trẻ em 6, 9 tuổi (2): 900.000đ/trẻ',
      'Em bé: Miễn phí'
    ];

    // 1. Web UI rows
    const webRows = [...host.querySelectorAll('.tt-combo-pp-row')].map((el) => el.textContent.replace(/^[•\s]+/, '').replace(/\s+/g, ' ').trim());
    assert.deepEqual(webRows, expectedLines, 'Web UI rows must match exact formatted lines');
    assert.match(host.querySelector('[data-combo-price-heading="1"]').textContent.trim(), /^Giá combo:?$/);
    assert.match(host.querySelector('[data-combo-grand-total="1"]').textContent, /Tổng(?: tiền combo)?:\s*7\.200\.000đ/);

    // 2. Copy text preview
    const copyText = host.querySelector('[data-combo-zalo-preview="1"]').value;
    for (const ln of expectedLines) {
      assert.ok(copyText.includes(ln), `Copy text must contain "${ln}"`);
    }
    assert.ok(copyText.includes('Giá combo'));
    assert.ok(copyText.includes('Tổng: 7.200.000đ'));

    // 3. PDF DOM rows
    const pdfDoc = buildComboQuotePdfDocument({
      sanitizedPayload: sanitized,
      policies: { includes: [], childrenAndSurcharges: [], conditions: [] },
      doc: env.win.document
    });
    const pdfRows = [...pdfDoc.querySelectorAll('.tt-pdf-combo-price-row')].map((el) => el.textContent.replace(/^[•\s]+/, '').replace(/\s+/g, ' ').trim());
    assert.deepEqual(pdfRows, expectedLines, 'PDF rows must be 100% identical to Web & Copy');
    assert.match(pdfDoc.textContent, /Giá combo/);
    assert.match(pdfDoc.textContent, /Tổng(?: tiền combo)?:\s*7\.200\.000đ/);

    combo.destroy();
  } finally {
    env.cleanup();
  }
});

test('v6.8.3 [5/5] Hygiene: Zero Emoji Unicode, Zero External CDN, Zero static Ops/VE/LoyaltyAdmin imports across owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const owned = [
    'index.html',
    'catalog.html',
    'assets/prompt4.css',
    'assets/prompt4.js',
    'src/ComboEngine.js',
    'src/views/ComboQuoteView.js',
    'src/views/QuotePdfBuilder.js',
    'tests/v683_mobile_noti_menu_combo.test.cjs'
  ];
  for (const rel of owned) {
    const src = read(rel);
    assert.equal(emojiRx.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i.test(src), false, `Zero-CDN violation in ${rel}`);
    if (!rel.startsWith('tests/') && rel.endsWith('.js')) {
      assert.doesNotMatch(
        src,
        /^\s*import\s+[^;]*from\s+['"][^'"]*(?:VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js|views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js)['"]/m,
        `Forbidden static import in ${rel}`
      );
    }
  }
});
