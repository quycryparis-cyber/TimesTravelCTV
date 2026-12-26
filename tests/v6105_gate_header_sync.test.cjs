'use strict';

/**
 * v6.10.5 (The 24 Dot 2 — Worker w2b-gate-and-sync):
 * - #2 (T24-M02): AuthGatePromoCard, default Mã truy cập tab, Hero Slide #1 guest_code only,
 *                 atomic openSignupFromGuestHero() / closeSignupToCatalog()
 * - #8 (T24-M08): #tt-company-strip semantic DOM on index.html & catalog.html (Mobile 3 lines / Desktop 2 lines + 3 direct Zalo groups)
 * - v6.10.3: LiveAutoSync isUserActivelyEditing() hold guard ([data-tt-live-sync-hold="1"] & #tt-auth-gate:not([hidden])) vs focusout 180ms
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function withDomEnv(url, { html = '', width = 390, height = 844 } = {}, fn) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  if (html) {
    win.document.write(html);
    win.document.close();
  }
  const keys = [
    'window', 'document', 'location', 'history', 'HTMLElement', 'Node',
    'Event', 'CustomEvent', 'localStorage', 'sessionStorage'
  ];
  const prevDescriptors = {};
  for (const k of keys) {
    prevDescriptors[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : win[k],
      configurable: true,
      writable: true
    });
  }
  const cleanup = () => {
    for (const k of keys) {
      if (prevDescriptors[k]) {
        Object.defineProperty(globalThis, k, prevDescriptors[k]);
      } else {
        delete globalThis[k];
      }
    }
    try { win.happyDOM?.close?.(); } catch (_) {}
  };
  return Promise.resolve().then(() => fn(win)).finally(cleanup);
}

function makeMockAuthClient({ user = null, isDemo = false } = {}) {
  let currentUser = user;
  return {
    isDemo,
    remember: true,
    config: { workflow: false, sparkAuthOnly: true, vapidKey: '' },
    auth: { get currentUser() { return currentUser; } },
    async boot() {},
    async refreshEdgeSession() { return null; },
    async syncAdminClaimsEdge() {
      return { ok: true, ctvApproved: true, approvalStatus: 'APPROVED' };
    },
    async loginShortCodeEdge({ code }) {
      if (String(code).toUpperCase() === 'TIMES160120') {
        return { ok: true, vaultKey: 'vk_guest_code_6105', group: 'quick' };
      }
      throw Object.assign(new Error('INVALID_CODE'), { status: 401 });
    },
    async logout() { currentUser = null; },
    async rpc() {
      return { ok: true, role: 'ctv', profile: { fullName: 'CTV Test', role: 'ctv' } };
    }
  };
}

test('v6.10.5 [1/6] AuthGatePromoCard: resolvePortalAudienceType & shouldShowGuestPromoSlide allow ONLY guest_code (never Member/Staff/Founder/Roleplay/Demo)', async () => {
  const {
    resolvePortalAudienceType,
    shouldShowGuestPromoSlide,
    shouldShowGatePromoCard
  } = await importEsm('src', 'utils', 'AuthGatePromoCard.js');

  // ONLY pure shared access-code guest gets 'guest_code'
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true }), 'guest_code');
  assert.equal(
    resolvePortalAudienceType({
      codeUnlocked: true,
      hasFirebaseUser: false,
      isRoleplayActive: false,
      isDemoMode: false,
      user: null
    }),
    'guest_code'
  );
  assert.equal(shouldShowGuestPromoSlide({ codeUnlocked: true }), true);

  // Anonymous (not unlocked) -> 'anonymous' (false)
  assert.equal(resolvePortalAudienceType({}), 'anonymous');
  assert.equal(resolvePortalAudienceType({ codeUnlocked: false }), 'anonymous');
  assert.equal(shouldShowGuestPromoSlide({ codeUnlocked: false }), false);

  // Member CTV (logged in via Firebase or user.uid / user.email) -> 'member' (false)
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, hasFirebaseUser: true }), 'member');
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, user: { uid: 'ctv_001' } }), 'member');
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, user: { email: 'ctv@gmail.com' } }), 'member');
  assert.equal(shouldShowGuestPromoSlide({ codeUnlocked: true, hasFirebaseUser: true, user: { uid: 'ctv_001', email: 'ctv@gmail.com' } }), false);

  // Staff & Founder -> 'staff' (false)
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, user: { isAdmin: true } }), 'staff');
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, user: { isSuperAdmin: true } }), 'staff');
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, user: { uid: 's1', email: 'sales@timestravel.vn', staffRole: 'sales' } }), 'staff');
  assert.equal(shouldShowGuestPromoSlide({ codeUnlocked: true, user: { isSuperAdmin: true } }), false);

  // Roleplay CTVAdmin -> 'roleplay' (false)
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, isRoleplayActive: true }), 'roleplay');
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, user: { isRoleplay: true } }), 'roleplay');
  assert.equal(shouldShowGuestPromoSlide({ codeUnlocked: true, isRoleplayActive: true }), false);

  // Demo mode -> 'demo' (false)
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, isDemoMode: true }), 'demo');
  assert.equal(resolvePortalAudienceType({ codeUnlocked: true, user: { isDemo: true } }), 'demo');
  assert.equal(shouldShowGuestPromoSlide({ codeUnlocked: true, isDemoMode: true }), false);

  // Gate promo card visibility by tab
  assert.equal(shouldShowGatePromoCard('code'), true);
  assert.equal(shouldShowGatePromoCard('signin'), true);
  assert.equal(shouldShowGatePromoCard('CODE'), true);
  assert.equal(shouldShowGatePromoCard('signup'), false);
  assert.equal(shouldShowGatePromoCard('admin'), false);
  assert.equal(shouldShowGatePromoCard(''), false);
  assert.equal(shouldShowGatePromoCard(null), false);
});

test('v6.10.5 [2/6] AuthGatePromoCard: renderAuthGatePromoCard (0 floating voucher overlay on phone) & renderGuestHeroPromoSlide (--tt-hero-grad, center divider, 0 left bar)', async () => {
  const {
    renderAuthGatePromoCard,
    renderGuestHeroPromoSlide,
    AUTH_GATE_PROMO_STYLE_ID
  } = await importEsm('src', 'utils', 'AuthGatePromoCard.js');

  await withDomEnv('https://ctv.timestravel.vn/', {}, async (win) => {
    const doc = win.document;

    // 1. Auth Gate Promo Card (IMG_02)
    let gateSignupClicks = 0;
    const card = renderAuthGatePromoCard({
      doc,
      onOpenSignup: () => { gateSignupClicks += 1; }
    });
    assert.ok(card, 'renderAuthGatePromoCard must return an element');
    assert.equal(card.getAttribute('data-tt-gate-promo-card'), '1');
    assert.ok(card.classList.contains('tt-gate-promo-card'));
    assert.match(card.textContent, /ĐĂNG KÝ THÀNH VIÊN/);
    assert.match(card.textContent, /Mở khóa đặc quyền/);
    assert.match(card.textContent, /Voucher\s+200\.000đ\s+cho đơn đầu tiên/);
    assert.match(card.textContent, /Tích điểm · Đổi ưu đãi/);

    const gateCta = card.querySelector('[data-tt-gate-promo-cta="1"]');
    assert.ok(gateCta);
    assert.equal(gateCta.textContent.trim(), 'Đăng ký miễn phí');
    gateCta.click();
    assert.equal(gateSignupClicks, 1, 'Clicking Đăng ký miễn phí on gate promo card must invoke onOpenSignup');

    // Phone visual must be aria-hidden, self-contained inside screen with ZERO floating voucher overlays
    const visual = card.querySelector('.tt-gate-promo-visual');
    assert.ok(visual);
    assert.equal(visual.getAttribute('aria-hidden'), 'true');
    const phone = visual.querySelector('[data-tt-gate-promo-phone="1"]');
    const screen = phone?.querySelector('.tt-gpc-phone-screen');
    assert.ok(phone && screen, 'Must render tilted phone frame with screen');
    assert.match(screen.textContent, /KHO ƯU ĐÃI/i);
    assert.equal(visual.children.length, 1, 'Visual column must contain ONLY the phone (0 floating voucher cards overlapping phone)');
    for (const vEl of visual.querySelectorAll('.tt-gpc-phone-voucher')) {
      assert.equal(screen.contains(vEl), true, 'Voucher preview must stay strictly inside phone screen');
    }

    // Must not self-issue any voucher or points in storage
    assert.equal(win.localStorage.length, 0);
    assert.equal(win.sessionStorage.length, 0);

    // 2. Guest Hero Promo Slide #1 (IMG_03 & IMG_04)
    let heroSignupClicks = 0;
    const slide = renderGuestHeroPromoSlide({
      doc,
      onOpenSignup: () => { heroSignupClicks += 1; }
    });
    assert.ok(slide, 'renderGuestHeroPromoSlide must return an element');
    assert.equal(slide.getAttribute('data-tt-hero-guest-promo'), '1');
    assert.ok(slide.classList.contains('tt-hero-guest-promo'));
    assert.match(slide.style.background, /var\(--tt-hero-grad/, 'Slide #1 must reuse var(--tt-hero-grad) pink/magenta gradient');

    const styleEl = doc.getElementById(AUTH_GATE_PROMO_STYLE_ID);
    assert.ok(styleEl && styleEl.textContent.includes('var(--tt-hero-grad'), 'Injected stylesheet must reference var(--tt-hero-grad)');
    assert.ok(slide.querySelector('.tt-hgp-divider'), 'Slide #1 must keep center vertical divider .tt-hgp-divider');
    assert.equal(slide.querySelector('.tt-hgp-left-bar, [data-left-accent-bar="1"]'), null, 'Must omit outer left vertical bar');

    assert.match(slide.textContent, /ĐĂNG KÝ THÀNH VIÊN/);
    assert.match(slide.textContent, /Mở khóa đặc quyền/);
    assert.match(slide.textContent, /Tích điểm · Đổi ưu đãi · Nâng hạng/);
    assert.match(slide.textContent, /200\.000đ/);
    assert.match(slide.textContent, /Cho đơn đầu tiên/);

    const heroCta = slide.querySelector('[data-tt-hero-promo-cta="1"]');
    assert.ok(heroCta);
    assert.match(heroCta.textContent.trim(), /Đăng ký miễn phí\s*→/);
    heroCta.click();
    assert.equal(heroSignupClicks, 1, 'Clicking Đăng ký miễn phí → on Slide #1 must invoke onOpenSignup');
  });
});

test('v6.10.5 [3/6] pilot5.js: default code tab + promo card toggle + atomic openSignupFromGuestHero() & closeSignupToCatalog() (clears OTP timer & gateUserInteracting, preserves codeUnlocked)', async () => {
  const pilotMod = await importEsm('assets', 'pilot5.js');
  const indexHtml = readText('index.html');

  await withDomEnv('https://ctv.timestravel.vn/', { html: indexHtml }, async (win) => {
    const doc = win.document;
    const mockClient = makeMockAuthClient({ user: null });
    const mockFs = { async getAdminRecord() { return null; }, async getCtvAccount() { return null; } };
    const mockFetcher = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('/api/ctv-otp')) {
        const body = init.body ? JSON.parse(init.body) : {};
        if (body.action === 'send') {
          return new Response(JSON.stringify({
            ok: true,
            deliveryStatus: 'SENT',
            channel: 'zalo',
            cooldownSec: 60,
            ttlSec: 900,
            otpChallengeToken: 'chal_6105'
          }), { status: 200 });
        }
      }
      return new Response('{}', { status: 404 });
    };

    await pilotMod.initP5({ client: mockClient, fsClient: mockFs, fetcher: mockFetcher, isEdge: true });

    const gate = doc.getElementById('tt-auth-gate');
    const promoSlot = doc.querySelector('[data-tt-gate-promo-slot="1"]');
    const backBtn = doc.querySelector('[data-tt-gate-back-to-catalog="1"]');

    // 1. Default tab is 'code', promo card visible on 'code' & 'signin', hidden on 'signup' & 'admin'
    assert.equal(doc.getElementById('gate-tab-code').getAttribute('aria-selected'), 'true');
    assert.equal(promoSlot.hidden, false, 'Promo card must show on default code tab');
    assert.ok(promoSlot.querySelector('[data-tt-gate-promo-card="1"]'));
    assert.equal(backBtn.hidden, true, 'Back to catalog button starts hidden');

    doc.getElementById('gate-tab-signin').click();
    assert.equal(promoSlot.hidden, false, 'Promo card must show on signin tab');

    doc.getElementById('gate-tab-admin').click();
    assert.equal(promoSlot.hidden, true, 'Promo card must hide on admin tab');

    doc.getElementById('gate-tab-code').click();
    assert.equal(promoSlot.hidden, false, 'Promo card shows again on code tab');

    // Clicking promo CTA switches straight to signup tab and hides promo card
    promoSlot.querySelector('[data-tt-gate-promo-cta="1"]').click();
    assert.equal(doc.getElementById('gate-tab-signup').getAttribute('aria-selected'), 'true');
    assert.equal(doc.getElementById('tt-gate-signup').hidden, false);
    assert.equal(promoSlot.hidden, true, 'Promo card must hide on signup tab');

    // 2. Unlock via access code (guest_code session) & persist savedAccessCode
    doc.getElementById('gate-tab-code').click();
    win.localStorage.setItem('ctv_access_code', 'TIMES160120');
    const codeForm = doc.getElementById('tt-gate-code');
    doc.getElementById('gate-access-code').value = 'TIMES160120';
    await codeForm.onsubmit({ preventDefault() {}, currentTarget: codeForm });

    assert.equal(gate.hidden, true, 'Gate must close after valid access code');
    assert.equal(doc.body.classList.contains('auth-locked'), false);
    assert.equal(win.__ttPilotGate.resolveAudienceType(), 'guest_code');
    assert.equal(win.__ttPilotGate.shouldShowGuestPromoSlide(), true);

    // 3. Guest clicks Slide #1 CTA -> openSignupFromGuestHero() opens signup + shows Back button
    const openRes = win.__ttPilotGate.openSignupFromGuestHero();
    assert.equal(openRes.ok, true);
    assert.equal(openRes.openedFromGuestHero, true);
    assert.equal(gate.hidden, false, 'Gate must reopen directly on signup');
    assert.equal(doc.getElementById('gate-tab-signup').getAttribute('aria-selected'), 'true');
    assert.equal(doc.getElementById('tt-gate-signup').hidden, false);
    assert.equal(promoSlot.hidden, true, 'Promo card stays hidden on signup tab');
    assert.equal(backBtn.hidden, false, 'Quay lại xem bảng giá button must become visible');

    // Simulate user interacting with signup inputs & starting OTP cooldown timer!
    const signupForm = doc.getElementById('tt-gate-signup');
    signupForm.elements.namedItem('fullName').value = 'Khách Đang Thử';
    signupForm.elements.namedItem('phone').value = '0912345678';
    signupForm.elements.namedItem('email').value = 'khach.thu@gmail.com';
    signupForm.elements.namedItem('password').value = 'Password123';
    signupForm.elements.namedItem('email').dispatchEvent(new win.Event('focusin', { bubbles: true }));
    await signupForm.onsubmit({ preventDefault() {}, currentTarget: signupForm });

    const resendBtn = doc.getElementById('gate-resend-otp-btn');
    assert.equal(doc.getElementById('gate-signup-otp-box').hidden, false, 'OTP box opened');
    assert.equal(resendBtn.disabled, true, 'OTP cooldown timer is active');

    // 4. Guest changes mind -> clicks "Quay lại xem bảng giá" (closeSignupToCatalog atomic!)
    // Simulate focusin right before click (real browser order!)
    backBtn.dispatchEvent(new win.Event('focusin', { bubbles: true }));
    backBtn.click();

    const stAfter = win.__ttPilotGate.getState();
    assert.equal(stAfter.gateUserInteracting, false, 'gateUserInteracting MUST be reset to false');
    assert.equal(stAfter.openedFromGuestHero, false, 'openedFromGuestHero MUST be reset to false');
    assert.equal(stAfter.codeUnlocked, true, 'codeUnlocked MUST be preserved');
    assert.equal(stAfter.hasSavedAccessCode, true, 'savedAccessCode MUST be preserved');
    assert.equal(win.localStorage.getItem('ctv_access_code'), 'TIMES160120', 'Saved access code MUST NOT be wiped');
    assert.equal(backBtn.hidden, true, 'Back button must hide after closing');
    assert.equal(doc.getElementById('gate-signup-otp-box').hidden, true, 'OTP box must reset & hide');
    assert.equal(resendBtn.disabled, false, 'OTP cooldown timer must be cleared');
    assert.equal(gate.hidden, true, 'Gate MUST close smoothly back to catalog');
    assert.equal(doc.body.classList.contains('auth-locked'), false);

    // Calling syncGate() again must NEVER re-lock the guest!
    win.__ttPilotGate.syncGate();
    assert.equal(gate.hidden, true, 'Subsequent syncGate() must NOT re-lock guest back into auth gate');
  });

  // 5. /KLV route hides promo card even when unauthenticated on signin tab
  await withDomEnv('https://ctv.timestravel.vn/KLV', { html: indexHtml }, async (win) => {
    const mockClient = makeMockAuthClient({ user: null });
    const mockFs = { async getAdminRecord() { return null; }, async getCtvAccount() { return null; } };
    await pilotMod.initP5({ client: mockClient, fsClient: mockFs, fetcher: async () => new Response('{}', { status: 404 }), isEdge: true });
    assert.equal(win.document.getElementById('gate-tab-signin').getAttribute('aria-selected'), 'true');
    assert.equal(win.document.querySelector('[data-tt-gate-promo-slot="1"]').hidden, true, '/KLV must hide CTV promo card');
  });
});

test('v6.10.5 [4/6] LiveAutoSync: isUserActivelyEditing() defers 100% across focusout 180ms when [data-tt-live-sync-hold="1"] or #tt-auth-gate:not([hidden]) is active', async () => {
  const { isUserActivelyEditing, createLiveAutoSync } = await importEsm('src', 'utils', 'LiveAutoSync.js');

  await withDomEnv('https://ctv.timestravel.vn/', {}, async (win) => {
    const doc = win.document;
    doc.body.innerHTML = `
      <section id="tt-auth-gate" hidden></section>
      <main>
        <section id="lt-booking-box" data-tt-live-sync-hold="0">
          <input id="lt-date" type="text">
          <button id="lt-inc-btn" type="button">+</button>
        </section>
      </main>
    `;

    const gate = doc.getElementById('tt-auth-gate');
    const bookingBox = doc.getElementById('lt-booking-box');
    const dateInput = doc.getElementById('lt-date');
    const incBtn = doc.getElementById('lt-inc-btn');

    // Idle -> safe
    assert.equal(isUserActivelyEditing(doc), false);

    // #tt-auth-gate open (even without body.auth-locked) -> editing=true
    gate.hidden = false;
    assert.equal(isUserActivelyEditing(doc), true, 'Open #tt-auth-gate must defer LiveAutoSync');
    gate.hidden = true;
    assert.equal(isUserActivelyEditing(doc), false);

    // [data-tt-live-sync-hold="1"] visible -> editing=true even when activeElement is body or stepper button
    bookingBox.setAttribute('data-tt-live-sync-hold', '1');
    incBtn.focus();
    assert.equal(isUserActivelyEditing(doc), true, 'Visible [data-tt-live-sync-hold="1"] must defer LiveAutoSync');

    // Hidden [data-tt-live-sync-hold="1"] -> does NOT block
    bookingBox.hidden = true;
    assert.equal(isUserActivelyEditing(doc), false, 'Hidden hold element must not block LiveAutoSync');
    bookingBox.hidden = false;

    // End-to-end 180ms focusout trap check with createLiveAutoSync
    let stamp = {
      metaStamp: { indexHash: 'm1', metaUpdatedAt: 1 },
      publicStamp: { publicHash: 'p1', updatedAt: '2026-12-26T00:00:00Z' }
    };
    const applied = [];
    let clock = 100_000;

    const ctrl = createLiveAutoSync({
      fetchStamp: async () => stamp,
      onApplyUpdate: async (diff) => { applied.push(diff); },
      doc,
      win,
      now: () => clock,
      pollIntervalMs: 60_000,
      deferRetryMs: 60_000
    });
    ctrl.start();

    try {
      await ctrl.checkNow({ reason: 'init' });
      assert.equal(applied.length, 0);

      // Simulate user interacting with Landtour form (hold=1) and poll detects publicChanged
      clock += 15_000;
      stamp = {
        metaStamp: { indexHash: 'm1', metaUpdatedAt: 1 },
        publicStamp: { publicHash: 'p2', updatedAt: '2026-12-26T00:01:00Z' }
      };
      const r1 = await ctrl.checkNow({ reason: 'poll' });
      assert.equal(r1.deferred, true, 'Must defer while data-tt-live-sync-hold="1" is active');
      assert.equal(applied.length, 0);

      // Simulate focus moving off input -> stepper button (fires focusout + 180ms timer!)
      dateInput.focus();
      dateInput.blur();
      incBtn.focus();
      dateInput.dispatchEvent(new win.Event('focusout', { bubbles: true }));

      await new Promise((r) => setTimeout(r, 240));
      assert.equal(applied.length, 0, 'CRITICAL: focusout 180ms timer MUST NOT wipe Landtour form while data-tt-live-sync-hold="1"');

      // Once user releases hold (submits/resets form), queued update flushes cleanly!
      bookingBox.setAttribute('data-tt-live-sync-hold', '0');
      const flushed = await ctrl.flushPendingIfSafe();
      assert.equal(flushed, true);
      assert.equal(applied.length, 1);
      assert.equal(applied[0].publicChanged, true);
    } finally {
      ctrl.stop();
    }
  });
});

test('v6.10.5 [5/6] index.html & catalog.html: Gate title/default code tab/promo slot/back button, #tt-company-strip (Mobile 3-row & Desktop 2-row 3 direct Zalo groups), combovere.net & version.json ?v= parity', async () => {
  const pilotMod = await importEsm('assets', 'pilot5.js');
  const expectedVer = JSON.parse(readText('version.json')).version;

  for (const htmlFile of ['index.html', 'catalog.html']) {
    const raw = readText(htmlFile);

    // Must stay synchronized with version.json query strings
    assert.ok(raw.includes(`./assets/prompt4.css?v=v${expectedVer}`), `${htmlFile} must match ?v=v${expectedVer}`);
    assert.ok(raw.includes(`./assets/prompt4.js?v=v${expectedVer}`), `${htmlFile} must match ?v=v${expectedVer}`);
    assert.ok(raw.includes(`./assets/pwa.js?v=v${expectedVer}`), `${htmlFile} must match ?v=v${expectedVer}`);

    // Must preserve combovere.net link
    assert.match(raw, /combovere\.net/, `${htmlFile} must preserve combovere.net link`);

    await withDomEnv('https://ctv.timestravel.vn/', { html: raw }, async (win) => {
      const doc = win.document;

      // 1. Auth Gate title & default tab structure
      const gateTitle = doc.querySelector('#tt-auth-gate header h1')?.textContent?.trim();
      assert.equal(gateTitle, 'Cổng Cộng tác viên Times Travel', `${htmlFile}: Gate heading must drop "Quản lý"`);

      const tabs = [...doc.querySelectorAll('#tt-auth-gate [data-gate-tab]')];
      assert.deepEqual(
        tabs.map((b) => [b.dataset.gateTab, b.textContent.trim()]),
        [
          ['signin', 'Đăng nhập'],
          ['signup', 'Đăng ký CTV'],
          ['code', 'Mã truy cập'],
          ['admin', 'Quản trị viên']
        ],
        `${htmlFile}: 4 tabs must keep exact order`
      );
      assert.equal(doc.getElementById('gate-tab-code').getAttribute('aria-selected'), 'true', `${htmlFile}: default static tab must be code`);
      assert.equal(doc.getElementById('gate-tab-signin').getAttribute('aria-selected'), 'false');
      assert.equal(doc.getElementById('tt-gate-code').hidden, false, `${htmlFile}: #tt-gate-code must be visible by default`);
      assert.equal(doc.getElementById('tt-gate-signin').hidden, true, `${htmlFile}: #tt-gate-signin must be hidden by default`);

      const codePanel = doc.getElementById('tt-gate-code');
      assert.match(codePanel.textContent, /Nhập mã của bạn để vào xem bảng giá/);
      const codeInput = doc.getElementById('gate-access-code');
      assert.equal(codeInput.getAttribute('name'), 'accessCode');
      assert.equal(codeInput.getAttribute('placeholder'), 'Nhập mã truy cập');
      assert.equal(codeInput.getAttribute('minlength'), '4');
      assert.ok(codePanel.querySelector('#gate-code-toggle-pw svg'), `${htmlFile}: code input must keep SVG eye toggle`);
      assert.match(codePanel.textContent, /Ghi nhớ mã trên thiết bị này/);
      assert.match(codePanel.textContent, /Vào xem bảng giá/);

      // Promo slot directly above .tt-gate-install & Back button hidden inside #tt-gate-signup
      const promoSlot = doc.querySelector('#tt-auth-gate [data-tt-gate-promo-slot="1"]');
      const installWrap = doc.querySelector('#tt-auth-gate .tt-gate-install');
      assert.ok(promoSlot && installWrap, `${htmlFile}: must have promo slot and install wrapper`);
      assert.equal(promoSlot.nextElementSibling, installWrap, `${htmlFile}: promo slot must sit right above Cài ứng dụng`);

      const backBtn = doc.querySelector('#tt-gate-signup [data-tt-gate-back-to-catalog="1"]');
      assert.ok(backBtn, `${htmlFile}: must have Quay lại xem bảng giá button inside #tt-gate-signup`);
      assert.equal(backBtn.hidden, true);
      assert.equal(backBtn.textContent.trim(), 'Quay lại xem bảng giá');

      // 2. #tt-company-strip (T24-M08 IMG_11 & IMG_12)
      const strip = doc.getElementById('tt-company-strip');
      assert.ok(strip);
      assert.equal(doc.getElementById('tt-cs-hotline')?.textContent?.trim(), '0969.024.222');
      assert.equal(doc.getElementById('tt-cs-offices')?.textContent?.trim(), 'Hà Nội · Phú Thọ · Đà Nẵng');
      const webLink = doc.getElementById('tt-cs-web');
      assert.equal(webLink?.getAttribute('href'), 'https://timestravel.vn');
      assert.equal(webLink?.textContent?.trim(), 'timestravel.vn');
      assert.ok(strip.querySelector('.tt-cs-web-item svg'), `${htmlFile}: website link must have inline globe SVG`);

      const oaLink = strip.querySelector('[data-tt-zalo-oa="1"]');
      assert.ok(oaLink);
      assert.equal(oaLink.textContent.trim(), 'Zalo OA');
      assert.equal(oaLink.getAttribute('href'), 'https://zalo.me/1876348467505639140?src=qr');

      const dirBtn = doc.getElementById('tt-cs-dir-open');
      assert.ok(dirBtn && /Liên hệ \(23\)/.test(dirBtn.textContent));

      const directGroups = [...strip.querySelectorAll('a[data-zalo-group-direct]')];
      assert.deepEqual(
        directGroups.map((a) => [a.getAttribute('data-zalo-group-direct'), a.textContent.trim(), a.getAttribute('href')]),
        [
          ['1', 'Nhóm Zalo 1', 'https://zalo.me/g/hhqzzj354'],
          ['2', 'Nhóm Zalo 2', 'https://zalo.me/g/mrnlbq266'],
          ['3', 'Nhóm Zalo 3', 'https://zalo.me/g/shnhwq822']
        ],
        `${htmlFile}: must render 3 verified direct Zalo group links`
      );

      // Mobile dropdown toggle works via pilot5.syncCompanyContactsUi without duplicating links
      pilotMod.syncCompanyContactsUi(doc);
      assert.equal(strip.querySelectorAll('a[data-tt-zalo-group]').length, 3);
      assert.equal(strip.querySelectorAll('[data-tt-zalo-oa="1"]').length, 1);

      const zaloToggle = strip.querySelector('[data-tt-zalo-groups-toggle="1"]');
      const zaloWrap = strip.querySelector('[data-tt-hub-zalo-wrap="1"]');
      assert.ok(zaloToggle && zaloWrap);
      assert.match(zaloToggle.textContent, /Nhóm Zalo/);
      assert.equal(zaloWrap.classList.contains('is-open'), false);
      zaloToggle.click();
      assert.equal(zaloWrap.classList.contains('is-open'), true);
      assert.equal(zaloToggle.getAttribute('aria-expanded'), 'true');

      if (htmlFile === 'index.html') {
        assert.ok(doc.getElementById('tt-banner-toggle'), 'index.html must keep Banner collapse button on dark green header');
      }
      assert.ok(doc.getElementById('tt-cs-flight'), `${htmlFile}: must preserve #tt-cs-flight link`);
    });
  }
});

test('v6.10.5 [6/6] Hygiene & Isolation: Zero Unicode Emoji, Zero External CDN & Zero static Ops/VisualEditor imports across all 6 owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const strictEmojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|maxcdn\.bootstrapcdn\.com)/i;
  const forbiddenImportRx = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:VisualEditor\.js|LoyaltyAdminPanel\.js|views\/ve\/|views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js)['"]/m;

  const owned = [
    ['src', 'utils', 'AuthGatePromoCard.js'],
    ['assets', 'pilot5.js'],
    ['src', 'utils', 'LiveAutoSync.js'],
    ['index.html'],
    ['catalog.html'],
    ['tests', 'v6105_gate_header_sync.test.cjs']
  ];

  for (const parts of owned) {
    const rel = parts.join('/');
    const content = readText(...parts);
    assert.equal(emojiRx.test(content), false, `Zero-Emoji (Extended_Pictographic) violation in ${rel}`);
    assert.equal(strictEmojiRx.test(content), false, `Zero-Emoji (symbol range) violation in ${rel}`);
    if (parts[0] !== 'tests') {
      assert.equal(cdnRx.test(content), false, `Zero-CDN violation in ${rel}`);
      if (rel.endsWith('.js')) {
        assert.doesNotMatch(content, forbiddenImportRx, `Forbidden static Ops/VisualEditor import in ${rel}`);
      }
    }
  }
});
