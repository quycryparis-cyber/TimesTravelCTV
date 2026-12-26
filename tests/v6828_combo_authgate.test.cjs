'use strict';

/**
 * v6.8.28 (Thẻ 19 — Worker W1D: #4 Auth Gate Default Code Tab + Eye SVG Toggle & #18 P2 Combo BG Code + 3 States [18.2])
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();

function withDomEnv(url, { html = '', width = 1280, height = 900 } = {}, fn) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  if (html) {
    win.document.write(html);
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

function makeMockAuthClient({ user = null } = {}) {
  let currentUser = user;
  return {
    isDemo: false,
    remember: true,
    config: { workflow: false, sparkAuthOnly: true, vapidKey: '' },
    auth: { get currentUser() { return currentUser; } },
    async boot() {},
    async refreshEdgeSession() { return null; },
    async syncAdminClaimsEdge() {
      return { ok: true, ctvApproved: true, approvalStatus: 'APPROVED' };
    },
    async logout() { currentUser = null; },
    async rpc() {
      return { ok: true, role: 'ctv', profile: { fullName: 'CTV Test', role: 'ctv' } };
    }
  };
}

const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('v6.8.28 [W1D-1] #4: Unauthenticated CTV & QR entry defaults to "Mã truy cập" tab (Mobile & Desktop, never prefills code), switches smoothly to Email/Gmail & back', async () => {
  const pilotMod = await import(repoFileUrl('assets', 'pilot5.js'));

  for (const [label, url, size] of [
    ['Desktop root', 'https://ctv.timestravel.vn/', { width: 1280, height: 900 }],
    ['Mobile QR entry', 'https://ctv.timestravel.vn/?utm_source=qr&from=qr#hub', { width: 390, height: 844 }]
  ]) {
    await withDomEnv(url, { html: INDEX_HTML, ...size }, async (win) => {
      const mockClient = makeMockAuthClient({ user: null });
      const mockFs = {
        async getAdminRecord() { return null; },
        async getCtvAccount() { return null; }
      };
      const mockFetcher = async () => new Response('{}', { status: 404 });

      await pilotMod.initP5({ client: mockClient, fsClient: mockFs, fetcher: mockFetcher, isEdge: true });

      const gate = win.document.getElementById('tt-auth-gate');
      const codeTab = win.document.getElementById('gate-tab-code');
      const signinTab = win.document.getElementById('gate-tab-signin');
      const codePanel = win.document.getElementById('tt-gate-code');
      const signinPanel = win.document.getElementById('tt-gate-signin');
      const codeInput = win.document.getElementById('gate-access-code');

      assert.equal(pilotMod.getDefaultGateTab(), 'code', `${label}: default tab helper must return code`);
      assert.equal(gate.hidden, false, `${label}: gate must stay visible when unauthenticated`);
      assert.equal(codeTab.getAttribute('aria-selected'), 'true', `${label}: Mã truy cập tab must be aria-selected=true`);
      assert.equal(signinTab.getAttribute('aria-selected'), 'false', `${label}: Đăng nhập tab must be aria-selected=false`);
      assert.equal(codePanel.hidden, false, `${label}: #tt-gate-code panel must be visible immediately`);
      assert.equal(signinPanel.hidden, true, `${label}: #tt-gate-signin panel must be hidden by default`);
      assert.equal(codeInput.value, '', `${label}: access code input MUST NEVER prefill any code`);
      assert.equal(codeInput.type, 'password', `${label}: access code input must start masked`);

      // Switch smoothly to Đăng nhập (Email/Gmail) and back to Mã truy cập
      signinTab.click();
      assert.equal(signinTab.getAttribute('aria-selected'), 'true', `${label}: clicking Đăng nhập selects signin`);
      assert.equal(codeTab.getAttribute('aria-selected'), 'false');
      assert.equal(signinPanel.hidden, false);
      assert.equal(codePanel.hidden, true);

      codeTab.click();
      assert.equal(codeTab.getAttribute('aria-selected'), 'true', `${label}: clicking Mã truy cập returns to code`);
      assert.equal(signinTab.getAttribute('aria-selected'), 'false');
      assert.equal(codePanel.hidden, false);
      assert.equal(signinPanel.hidden, true);
    });
  }
});

test('v6.8.28 [W1D-2] #4: /KLV route keeps default "signin" tab; existing valid logged-in session stays unlocked without re-login', async () => {
  const pilotMod = await import(repoFileUrl('assets', 'pilot5.js'));

  // 1. /KLV unauthenticated -> defaults to signin (Email/Gmail)
  await withDomEnv('https://ctv.timestravel.vn/KLV', { html: INDEX_HTML }, async (win) => {
    const mockClient = makeMockAuthClient({ user: null });
    const mockFs = {
      async getAdminRecord() { return null; },
      async getCtvAccount() { return null; }
    };
    const mockFetcher = async () => new Response('{}', { status: 404 });

    await pilotMod.initP5({ client: mockClient, fsClient: mockFs, fetcher: mockFetcher, isEdge: true });

    assert.equal(pilotMod.getDefaultGateTab(), 'signin');
    assert.equal(win.document.getElementById('tt-auth-gate').hidden, false);
    assert.equal(win.document.getElementById('gate-tab-signin').getAttribute('aria-selected'), 'true');
    assert.equal(win.document.getElementById('gate-tab-code').getAttribute('aria-selected'), 'false');
    assert.equal(win.document.getElementById('tt-gate-signin').hidden, false);
    assert.equal(win.document.getElementById('tt-gate-code').hidden, true);
  });

  // 2. Existing valid logged-in approved session on ctv.timestravel.vn -> stays unlocked (gate hidden)
  await withDomEnv('https://ctv.timestravel.vn/', { html: INDEX_HTML }, async (win) => {
    const validUser = {
      uid: 'uid_valid_ctv_6828',
      email: 'approved.ctv@gmail.com',
      emailVerified: true,
      async getIdToken() { return 'valid-jwt-6828'; },
      async reload() {}
    };
    const mockClient = makeMockAuthClient({ user: validUser });
    const mockFs = {
      async getAdminRecord() { return null; },
      async getCtvAccount() {
        return { uid: validUser.uid, email: validUser.email, approvalStatus: 'APPROVED', fullName: 'CTV Hợp Lệ' };
      }
    };
    const mockFetcher = async () => new Response('{}', { status: 404 });

    await pilotMod.initP5({ client: mockClient, fsClient: mockFs, fetcher: mockFetcher, isEdge: true });

    assert.equal(win.document.getElementById('tt-auth-gate').hidden, true, 'Valid session must remain unlocked');
    assert.equal(win.document.body.classList.contains('auth-locked'), false, 'Body must not be auth-locked for valid session');
  });
});

test('v6.8.28 [W1D-3] #4 & #7D: SVG eye show/hide toggle on ALL 7 password & access-code fields (type=button, no submit, preserves value & caret, aria-label, 0 Emoji)', async () => {
  const pilotMod = await import(repoFileUrl('assets', 'pilot5.js'));

  await withDomEnv('https://ctv.timestravel.vn/', { html: INDEX_HTML }, async (win) => {
    const mockClient = makeMockAuthClient({ user: null });
    const mockFs = { async getAdminRecord() { return null; }, async getCtvAccount() { return null; } };
    await pilotMod.initP5({ client: mockClient, fsClient: mockFs, fetcher: async () => new Response('{}', { status: 404 }), isEdge: false });

    const pairs = [
      ['gate-password', 'gate-toggle-pw', 'tt-gate-signin'],
      ['gate-signup-password', 'gate-signup-toggle-pw', 'tt-gate-signup'],
      ['gate-access-code', 'gate-code-toggle-pw', 'tt-gate-code'],
      ['gate-admin-password', 'gate-admin-toggle-pw', 'tt-gate-admin'],
      ['access-code', 'access-code-toggle-pw', 'access-form'],
      ['p5-password', 'p5-toggle-pw', 'p5-auth-form'],
      ['p6-revoke-code', 'p6-revoke-toggle-pw', 'p6-code-form']
    ];

    for (const [inpId, btnId, formId] of pairs) {
      const inp = win.document.getElementById(inpId);
      const btn = win.document.getElementById(btnId);
      const form = win.document.getElementById(formId);

      assert.ok(inp, `Missing input #${inpId}`);
      assert.ok(btn, `Missing toggle button #${btnId}`);
      assert.equal(btn.type, 'button', `#${btnId} must have type="button"`);
      assert.ok(btn.querySelector('svg'), `#${btnId} must render an SVG eye icon`);
      assert.equal(/\p{Extended_Pictographic}/u.test(btn.textContent || ''), false, `#${btnId} must contain 0 Emoji`);
      assert.equal(inp.type, 'password', `#${inpId} must start masked`);
      assert.equal(btn.getAttribute('aria-label'), 'Hiện mật khẩu', `#${btnId} initial aria-label`);
      assert.equal(btn.getAttribute('aria-pressed'), 'false');

      let submitted = 0;
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          submitted += 1;
        });
      }

      inp.value = 'SecretCode2027';
      inp.focus();
      if (typeof inp.setSelectionRange === 'function') {
        inp.setSelectionRange(3, 8);
      }

      // Click 1 -> show password
      btn.click();
      assert.equal(submitted, 0, `#${btnId} click must NOT submit form`);
      assert.equal(inp.type, 'text', `#${inpId} must become text when toggled on`);
      assert.equal(inp.value, 'SecretCode2027', `#${inpId} value must be preserved`);
      assert.equal(inp.selectionStart, 3, `#${inpId} selectionStart must be preserved`);
      assert.equal(inp.selectionEnd, 8, `#${inpId} selectionEnd must be preserved`);
      assert.equal(btn.getAttribute('aria-label'), 'Ẩn mật khẩu');
      assert.equal(btn.getAttribute('aria-pressed'), 'true');
      assert.ok(btn.querySelector('svg'), `#${btnId} must keep SVG eye-off icon`);

      // Click 2 -> hide password again
      btn.click();
      assert.equal(submitted, 0);
      assert.equal(inp.type, 'password', `#${inpId} must return to password when toggled off`);
      assert.equal(inp.value, 'SecretCode2027');
      assert.equal(inp.selectionStart, 3);
      assert.equal(inp.selectionEnd, 8);
      assert.equal(btn.getAttribute('aria-label'), 'Hiện mật khẩu');
      assert.equal(btn.getAttribute('aria-pressed'), 'false');
    }
  });
});

test('v6.8.28 [W1D-4] #18 P2 ([18.2]): Combo displays BG000xxx on preview identically to clipboard, adds Chốt đơn / Lưu báo giá / Xuất PDF (lazy) & strictly separates 3 states', async () => {
  const comboSrc = fs.readFileSync(path.join(ROOT, 'src/views/ComboQuoteView.js'), 'utf8');
  assert.doesNotMatch(
    comboSrc,
    /^\s*import\s+[\s\S]*?from\s+['"]\.\/QuotePdfBuilder\.js['"]/m,
    'ComboQuoteView.js must lazily import QuotePdfBuilder.js (no static import)'
  );
  assert.match(
    comboSrc,
    /import\(['"]\.\/QuotePdfBuilder\.js['"]\)/,
    'ComboQuoteView.js must dynamically import ./QuotePdfBuilder.js'
  );

  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const { createCtvStore } = await import(repoFileUrl('src', 'views', 'CtvHub.js'));

  const modalShell = '<dialog id="tt-quote-builder-modal"><h2 id="tt-quote-builder-title"></h2><div id="tt-quote-builder-body"></div></dialog>';
  await withDomEnv('https://ctv.timestravel.vn/', { html: `<!doctype html><html><body>${modalShell}</body></html>` }, async (win) => {
    const dlg = win.document.getElementById('tt-quote-builder-modal');
    dlg.showModal = () => { dlg.open = true; };
    dlg.close = () => { dlg.open = false; };

    win.__ttHasEdgeSession = true;
    win.__ttSessionRole = 'quick_code';

    let issueCount = 0;
    const mockTransport = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      if (body.action === 'issue_code') {
        issueCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, quoteCode: 'BG000928', shareToken: 'tok_928', quoteVersion: 1 })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          quoteCode: 'BG000928',
          shareToken: 'tok_928',
          shareUrl: 'https://ctv.timestravel.vn/q/tok_928',
          status: 'active',
          version: 1,
          expiresAt: '2026-12-31T00:00:00Z'
        })
      };
    };

    const host = win.document.createElement('div');
    win.document.body.appendChild(host);

    const draftEvents = [];
    const salesCalls = [];
    let copiedText = '';
    win.document.addEventListener('times-request-draft', (ev) => draftEvents.push(ev.detail));

    const combo = mountComboQuoteView(host, {
      canManageProfit: true,
      initial: {
        hotelId: 'ht-shilla-6828',
        hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
        fromDate: '2026-12-23',
        toDate: '2026-12-25',
        rooms: [{ roomName: 'Superior', roomsCount: 1, adults: 2, roomCost: '5.600.000', children: [], infants: 0 }],
        profit: { adult: '300.000' }
      },
      quoteShareOptions: { transport: mockTransport },
      onCopy: async (txt) => { copiedText = txt; },
      onAskSales: async (payload) => { salesCalls.push(payload); }
    });

    // Wait for auto-issued BG code on finalized combo preview
    await new Promise((r) => setTimeout(r, 25));

    // 1. BG000928 visible directly on preview card AND textarea
    const previewCodeEl = host.querySelector('[data-combo-preview-code="1"]');
    const previewArea = host.querySelector('[data-combo-zalo-preview="1"]');
    assert.ok(previewCodeEl && previewCodeEl.hidden === false, 'BG code pill must be visible on preview card');
    assert.match(previewCodeEl.textContent, /BG000928/);
    assert.match(previewArea.value, /Mã báo giá:\s*BG000928/, 'Textarea preview must include BG000928');

    // Superseded by T27-M05: Desktop Panel right keeps 4 compact role-aware buttons; secondary actions consolidated inside single Xem trước báo giá screen
    const row1Labels = [...host.querySelectorAll('[data-combo-actions-row="1"] > button')].map((b) => b.textContent.trim());
    const previewActLabels = [...host.querySelectorAll('[data-combo-preview-actions="1"] > button')].map((b) => b.textContent.trim());
    assert.deepEqual(row1Labels, ['Xem trước báo giá', 'Sao chép báo giá', 'Lưu báo giá', 'Chốt & gửi Sales']);
    assert.deepEqual(previewActLabels, ['Sao chép báo giá', 'Xuất PDF', 'Gửi link báo giá', 'Thêm giỏ hàng', 'Hỏi Sales']);
    assert.ok(host.querySelector('[data-combo-add-service="1"]'), 'Must preserve data-combo-add-service="1" contract');

    // 3. STATE 1: Copy + Share Link -> ONLY attaches BG000928; 0 savedQuotes, 0 Sales requests!
    await host.querySelector('[data-combo-copy-zalo="1"]').onclick();
    assert.match(copiedText, /Mã báo giá:\s*BG000928/, 'Clipboard copy must have identical BG000928');
    assert.equal(issueCount, 1, 'Same draft fingerprint must reuse BG000928 without extra issue calls');
    assert.equal(createCtvStore(win.localStorage).getState().savedQuotes.length, 0, 'Copy MUST NOT increase Báo giá đã lưu');
    assert.equal(createCtvStore(win.localStorage).getState().supportRequests.length, 0, 'Copy MUST NOT record Yêu cầu');
    assert.equal(draftEvents.length, 0, 'Copy MUST NOT dispatch times-request-draft');
    assert.equal(salesCalls.length, 0, 'Copy MUST NOT call onAskSales');

    // Open Share Sheet -> still 0 savedQuotes, 0 Sales requests
    host.querySelector('[data-combo-share-link="1"]').onclick();
    assert.ok(win.document.querySelector('[data-quote-share-sheet="1"]'));
    assert.equal(createCtvStore(win.localStorage).getState().savedQuotes.length, 0, 'Share Link MUST NOT increase Báo giá đã lưu');
    assert.equal(draftEvents.length, 0, 'Share Link MUST NOT send Sales request');
    win.document.getElementById('tt-quote-share-sheet-backdrop')?.remove();

    // Xuất PDF lazy-loads QuotePdfBuilder and opens PDF preview modal (0 savedQuotes, 0 Sales requests)
    const pdfCtrl = await host.querySelector('[data-combo-export-pdf="1"]').onclick();
    assert.ok(win.document.querySelector('[data-pdf-brand-preview-host="1"]'), 'Xuất PDF must open QuotePdfBuilder preview modal');
    pdfCtrl?.close?.();
    assert.equal(createCtvStore(win.localStorage).getState().savedQuotes.length, 0, 'Xuất PDF MUST NOT increase Báo giá đã lưu');
    assert.equal(draftEvents.length, 0, 'Xuất PDF MUST NOT send Sales request');

    // 4. STATE 2: Lưu báo giá -> increments Góc CTV -> Báo giá đã lưu (+1), 0 Sales requests!
    await host.querySelector('[data-combo-save-quote="1"]').onclick();
    const afterSave = createCtvStore(win.localStorage).getState();
    assert.equal(afterSave.savedQuotes.length, 1, 'Lưu báo giá must add 1 item to Báo giá đã lưu');
    assert.equal(afterSave.savedQuotes[0].quoteCode, 'BG000928');
    assert.equal(afterSave.savedQuotes[0].quoteType, 'combo');
    assert.equal(afterSave.supportRequests.length, 0, 'Lưu báo giá MUST NOT record Yêu cầu');
    assert.equal(draftEvents.length, 0, 'Lưu báo giá MUST NOT dispatch times-request-draft');
    assert.equal(salesCalls.length, 0, 'Lưu báo giá MUST NOT call onAskSales');

    // 5. STATE 3: Chốt đơn & gửi Sales -> 2-step confirmation -> dispatches times-request-draft & records Góc CTV -> Yêu cầu (savedQuotes stays 1!)
    host.querySelector('[data-combo-confirm-booking-sales="1"]').onclick();
    const confirmPanel = host.querySelector('[data-combo-confirm-booking-panel="1"]');
    assert.equal(confirmPanel.hidden, false, 'Confirmation panel must open first');
    assert.match(confirmPanel.textContent, /1 phòng × 2 đêm = 2 đêm phòng/);
    assert.match(confirmPanel.textContent, /BG000928/);
    assert.equal(draftEvents.length, 0, 'Opening confirmation panel must NOT send yet');

    await host.querySelector('[data-combo-confirm-booking-submit="1"]').onclick();
    assert.equal(confirmPanel.hidden, true, 'Confirmation panel closes after submit');
    // Updated for Thẻ 19 #9: clicking Chốt đơn opens unified SharedBookingRequestModal; click Web submit to dispatch
    const sbmWebBtn = win.document.querySelector('[data-tt-sbm="btn-web"]');
    if (sbmWebBtn) {
      sbmWebBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(draftEvents.length, 1, 'Confirming must dispatch 1 times-request-draft event');
    assert.equal(draftEvents[0].orderIntent, 'CONFIRM_BOOKING');
    assert.equal(draftEvents[0].quoteCode, 'BG000928');
    assert.equal(draftEvents[0].roomsCount, 1);
    assert.equal(draftEvents[0].nightsCount, 2);
    assert.equal(draftEvents[0].quotedRoomNights, 2);
    assert.equal(salesCalls.length, 1);
    assert.equal(salesCalls[0].orderIntent, 'CONFIRM_BOOKING');

    const afterConfirm = createCtvStore(win.localStorage).getState();
    assert.equal(afterConfirm.supportRequests.length, 1, 'Chốt đơn & gửi Sales must record 1 item in Góc CTV -> Yêu cầu');
    assert.equal(afterConfirm.supportRequests[0].quoteCode, 'BG000928');
    assert.equal(afterConfirm.savedQuotes.length, 1, 'Chốt đơn & gửi Sales MUST NOT increment Báo giá đã lưu');

    combo.destroy();
  });
});

test('v6.8.28 [W1D-5] Hygiene: Zero Emoji Unicode & Zero legacy GitHub Pages domain across all W1D owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const legacyDomainRx = /quycryparis-cyber\.github\.io/i;
  for (const rel of [
    'src/views/ComboQuoteView.js',
    'assets/pilot5.js',
    'index.html',
    'tests/v6828_combo_authgate.test.cjs'
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Zero-Emoji violation in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(legacyDomainRx.test(content), false, `Legacy domain leak in ${rel}`);
    }
  }
});
