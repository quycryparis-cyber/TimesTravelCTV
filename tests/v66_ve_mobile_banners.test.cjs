'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

let Window;
for (const candidate of [
  __pWork('tools', 'node_modules', 'happy-dom'),
  'happy-dom',
  __pWork("tools", "node_modules", "happy-dom")
]) {
  try {
    ({ Window } = require(candidate));
    if (Window) break;
  } catch (_) {}
}

const OWNED_FILES = [
  'src/views/VisualEditor.js',
  'src/views/ve/FloatingToolbox.js',
  'src/views/ve/LayerInspector.js',
  'src/views/ve/MediaBlockModal.js',
  'src/views/DesignStudio.js',
  'assets/visual-editor.css',
  'assets/prompt4.css',
  'assets/prompt4.js',
  'tests/v66_ve_mobile_banners.test.cjs'
];

test('v6.6 Mục 9 (img_08): Mobile <=768px defaults #tt-ve-dock & #tt-ve-toolbox to .is-collapsed while preserving 100% DOM buttons & 4 pure exports', async () => {
  const veMod = await importEsm('src/views/VisualEditor.js');
  for (const fnName of ['computeWcagContrast', 'createEditorHistory', 'buildPublishedDesignPayload', 'restoreFromHistorySnapshot']) {
    assert.equal(typeof veMod[fnName], 'function', `VisualEditor must preserve exported helper ${fnName}`);
  }

  const veCss = fs.readFileSync(path.join(ROOT, 'assets/visual-editor.css'), 'utf8');
  assert.match(veCss, /body\.tt-ve-active\{padding-top:var\(--tt-ve-dock-h,54px\)\s*!important\}/);
  assert.match(veCss, /\.tt-ve-dock\.is-collapsed\s+\.tt-ve-dock-extra\{display:none\s*!important\}/);

  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub', width: 390, height: 844 });
  win.innerWidth = 390;
  win.innerHeight = 844;
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });

  try {
    win.document.body.innerHTML = '<main class="wrap"><div data-tt-zone="home_top"></div></main>';
    const { setVendorLoadersForTest } = await importEsm('src/utils/lazyVendor.js');
    setVendorLoadersForTest({
      loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
      loadDomPurify: async () => null
    });

    const ed = veMod.mountVisualEditor({
      getSiteContent: () => ({ design: { designRev: 1, zones: {}, dynamicZones: {}, layerOverrides: { groups: {}, items: {} } } }),
      getHotels: () => [],
      adminEmail: 'book.timestravel@gmail.com',
      getAdminToken: async () => 'tok'
    });

    const dock = win.document.getElementById('tt-ve-dock');
    const toolbox = win.document.getElementById('tt-ve-toolbox');
    assert.ok(dock, '#tt-ve-dock must mount');
    assert.ok(toolbox, '#tt-ve-toolbox must mount');
    assert.equal(dock.classList.contains('is-collapsed'), true, 'Mobile 390px must collapse #tt-ve-dock by default');
    assert.equal(toolbox.classList.contains('is-collapsed'), true, 'Mobile 390px must collapse #tt-ve-toolbox into pill by default');

    const dockVar = win.document.documentElement.style.getPropertyValue('--tt-ve-dock-h');
    assert.match(dockVar, /^\d+px$/, '--tt-ve-dock-h CSS variable must be set for body padding');

    // Every legacy button MUST remain in DOM even while collapsed
    const dockBtnTexts = [...dock.querySelectorAll('button')].map((b) => b.textContent.trim());
    for (const expected of ['Đang sửa', 'Xem thử / Di chuyển', 'Máy tính', 'Mobile 390px', 'Hoàn tác', 'Làm lại', 'Màu & Logo', 'Hero Slider', 'Lịch sử', 'Lưu nháp', 'Xuất bản', 'Thoát', 'Mở rộng']) {
      assert.ok(dockBtnTexts.some((t) => t.includes(expected)), `Collapsed dock must retain "${expected}" button in DOM`);
    }

    // Expand & re-collapse dock via [data-ve-action="toggle-dock-collapse"]
    const toggleDockBtn = dock.querySelector('[data-ve-action="toggle-dock-collapse"]');
    assert.ok(toggleDockBtn);
    assert.equal(toggleDockBtn.getAttribute('aria-expanded'), 'false');
    toggleDockBtn.click();
    assert.equal(dock.classList.contains('is-collapsed'), false);
    assert.equal(toggleDockBtn.textContent.trim(), 'Thu gọn');
    assert.equal(toggleDockBtn.getAttribute('aria-expanded'), 'true');
    toggleDockBtn.click();
    assert.equal(dock.classList.contains('is-collapsed'), true);

    // Expand & re-collapse floating toolbox via [data-ve-action="toggle-toolbox-collapse"]
    const toggleTbBtn = toolbox.querySelector('[data-ve-action="toggle-toolbox-collapse"]');
    assert.ok(toggleTbBtn);
    toggleTbBtn.click();
    assert.equal(toolbox.classList.contains('is-collapsed'), false);
    toggleTbBtn.click();
    assert.equal(toolbox.classList.contains('is-collapsed'), true);

    ed.destroy();
    assert.equal(win.document.documentElement.style.getPropertyValue('--tt-ve-dock-h'), '');
    setVendorLoadersForTest(null);
  } finally {
    Object.assign(globalThis, prevGlobals);
    win.close();
  }
});

test('v6.6 Mục 9 & Mục 12: 1-Click Quick Bar, Sortable Banner reorder, HotelSearchPicker in VE/MediaBlockModal, and Price/[data-banner-ctrl] guards', async () => {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub', width: 1280, height: 800 });
  win.innerWidth = 1280;
  win.innerHeight = 800;
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });

  try {
    let bannerCtrlClicked = 0;
    win.document.body.innerHTML = `
      <main class="wrap">
        <div class="tt-hb-grid">
          <article data-tt-banner-slot="new_1">
            Banner 1
            <button type="button" id="inline-bctrl" data-banner-ctrl="edit">Sửa tại chỗ</button>
          </article>
          <article data-tt-banner-slot="commit_1">Banner 2</article>
        </div>
        <section data-tt-scope="tickets">
          <article data-tt-entity-id="tk-1" data-tt-slot="card">
            <img src="https://media.timestravel.vn/old.webp" alt="Fansipan" data-tt-slot="card-thumb">
            <button type="button" class="action p4primary" data-tt-slot="card-cta">Xem bảng giá vé 1:1</button>
            <span class="tt-price-cell">800.000đ</span>
          </article>
        </section>
        <div data-tt-sheet-locked="h-bliss"><p>2.530.000đ</p></div>
      </main>
    `;
    win.document.getElementById('inline-bctrl').addEventListener('click', () => { bannerCtrlClicked++; });

    const sortableCalls = [];
    const { setVendorLoadersForTest } = await importEsm('src/utils/lazyVendor.js');
    setVendorLoadersForTest({
      loadSortable: async () => ({
        create(container, cfg) {
          sortableCalls.push({ container, cfg });
          return { destroy() {} };
        }
      }),
      loadDomPurify: async () => null
    });

    const sampleHotels = [
      { id: 'h-rad-pq', hotelName: 'Radisson Blu Resort Phú Quốc', province: 'Phú Quốc', area: 'Miền Nam' },
      { id: 'h-rad-cr', hotelName: 'Radisson Blu Resort Cam Ranh', province: 'Khánh Hòa', city: 'Cam Ranh', area: 'Miền Trung' },
      { id: 'h-bliss', hotelName: 'Bliss Hội An Beach Resort & Wellness', province: 'Quảng Nam', city: 'Hội An', area: 'Miền Trung' }
    ];

    let liveDesign = {
      designRev: 1,
      heroSlides: [{ id: 's1', title: 'Tri ân cuối năm', mediaType: 'image', mediaUrl: '' }],
      homeBanners: [],
      zones: {},
      dynamicZones: {},
      layerOverrides: { groups: {}, items: {} }
    };

    const { mountVisualEditor } = await importEsm('src/views/VisualEditor.js');
    const ed = mountVisualEditor({
      getSiteContent: () => ({ design: liveDesign }),
      getHotels: () => sampleHotels,
      adminEmail: 'book.timestravel@gmail.com',
      getAdminToken: async () => 'tok',
      onPreviewDesign: (next) => { liveDesign = structuredClone(next); }
    });

    await new Promise((r) => setTimeout(r, 20));

    // 1. SortableJS attached to .tt-hb-grid and reorders homeBannerOrder on drag end
    const hbSort = sortableCalls.find((c) => c.container.classList?.contains('tt-hb-grid'));
    assert.ok(hbSort, 'SortableJS must attach to .tt-hb-grid for drag-and-drop banner ordering');
    const hbGrid = win.document.querySelector('.tt-hb-grid');
    const cards = [...hbGrid.querySelectorAll('[data-tt-banner-slot]')];
    hbGrid.insertBefore(cards[1], cards[0]); // commit_1 before new_1
    hbSort.cfg.onEnd();
    assert.equal(liveDesign.homeBannerOrder[0], 'commit_1');
    assert.equal(liveDesign.homeBannerOrder[1], 'new_1');

    // 2. Clicking [data-banner-ctrl] is NOT hijacked by VisualEditor
    win.document.getElementById('inline-bctrl').click();
    assert.equal(bannerCtrlClicked, 1);
    assert.equal(win.document.querySelector('.tt-ve-drawer'), null, '[data-banner-ctrl] must not open VE drawer');

    // 3. Clicking [data-tt-sheet-locked] or .tt-price-cell does NOT open editable drawer
    win.document.querySelector('.tt-price-cell').click();
    assert.equal(win.document.querySelector('.tt-ve-drawer'), null, '.tt-price-cell must remain protected');
    win.document.querySelector('[data-tt-sheet-locked] p').click();
    assert.equal(win.document.querySelector('.tt-ve-drawer'), null, '[data-tt-sheet-locked] must remain protected');

    // 4. 1-Click on valid [data-tt-slot] opens .tt-ve-drawer with "Sửa nhanh 1 chạm" bar at top + HotelSearchPicker
    const ctaBtn = win.document.querySelector('[data-tt-slot="card-cta"]');
    ctaBtn.click();
    const drawer = win.document.querySelector('.tt-ve-drawer');
    assert.ok(drawer, '1-Click on [data-tt-slot] must open .tt-ve-drawer');
    const quickBar = drawer.querySelector('[data-ve-quick-bar="1"]');
    assert.ok(quickBar && quickBar.textContent.includes('Sửa nhanh 1 chạm'), 'Drawer must place "Sửa nhanh 1 chạm" at the top');

    const qTxt = quickBar.querySelector('[data-quick-field="txt"]');
    assert.ok(qTxt);
    qTxt.value = 'Đặt vé VIP ngay';
    qTxt.dispatchEvent(new win.Event('input'));
    assert.equal(ctaBtn.textContent.trim(), 'Đặt vé VIP ngay');

    // Search & pick hotel without diacritics right inside Quick Bar HotelSearchPicker
    const qHotelHost = quickBar.querySelector('[data-quick-field="hotel"]');
    assert.ok(qHotelHost.querySelector('[data-tt-hotel-picker="1"]'), 'Quick bar must mount HotelSearchPicker');
    qHotelHost.querySelector('.tt-hsp-trigger').click();
    const hspSearch = qHotelHost.querySelector('.tt-hsp-search');
    hspSearch.value = 'radisson phu quoc';
    hspSearch.dispatchEvent(new win.Event('input'));
    const hspItems = qHotelHost.querySelectorAll('.tt-hsp-item');
    assert.equal(hspItems.length, 2); // empty option + Radisson Phú Quốc
    hspItems[1].click();
    const itemOv = liveDesign.layerOverrides.items['tickets::card-cta::tk-1'];
    assert.equal(itemOv.act.type, 'hotel');
    assert.equal(itemOv.act.target, 'h-rad-pq');

    // 5. Hero Slider drawer & MediaBlockModal buildActionPickerControl also mount HotelSearchPicker
    const sliderBtn = [...win.document.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.includes('Hero Slider'));
    sliderBtn.click();
    assert.ok(win.document.querySelector('.tt-ve-drawer [data-tt-hotel-picker="1"]'), 'Hero Slider drawer must mount HotelSearchPicker');

    const { buildActionPickerControl } = await importEsm('src/views/ve/MediaBlockModal.js');
    let pickedModalHotel = '';
    const actCtrl = buildActionPickerControl({
      doc: win.document,
      actionType: 'hotel',
      target: '',
      ctx: { getHotels: () => sampleHotels },
      onChange: ({ target }) => { pickedModalHotel = target; }
    });
    win.document.body.appendChild(actCtrl);
    const modalPicker = actCtrl.querySelector('[data-tt-hotel-picker="1"]');
    assert.ok(modalPicker, 'MediaBlockModal actionType=hotel must use HotelSearchPicker');
    modalPicker.querySelector('.tt-hsp-trigger').click();
    const modalSearch = modalPicker.querySelector('.tt-hsp-search');
    modalSearch.value = 'bliss hoi an';
    modalSearch.dispatchEvent(new win.Event('input'));
    modalPicker.querySelectorAll('.tt-hsp-item')[1].click();
    assert.equal(pickedModalHotel, 'h-bliss');

    ed.destroy();
    setVendorLoadersForTest(null);
  } finally {
    Object.assign(globalThis, prevGlobals);
    win.close();
  }
});

test('v6.6 Mục 16, Mục 3 & Mục 4: prompt4.css Hero "Tri ân cuối năm" white & metallic gold, 1-line .tt-hb-head h2, and .tt-mt-cond-prefix', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/prompt4.css'), 'utf8');

  // Mục 16: Higher specificity than body.tt-quiet-luxury h2, white heading + metallic gold line ONLY on .tt-slide-tri-an / [data-slide-slug="tri-an-cuoi-nam"]
  assert.match(css, /body\.tt-quiet-luxury\s+\.tt-slide-tri-an\s+h2[\s\S]*?color:#FFFFFF\s*!important/);
  assert.match(css, /\[data-slide-slug="tri-an-cuoi-nam"\]\s+\.tt-tri-an-heading[\s\S]*?color:#FFFFFF\s*!important/);
  assert.match(css, /\.tt-tri-an-gold-line[\s\S]*?linear-gradient\(135deg,#FFF3B0 0%,#FFD54F 38%,#FFF8DC 55%,#F5B041 85%,#FFE082 100%\)/);
  assert.match(css, /\.tt-tri-an-gold-line[\s\S]*?-webkit-background-clip:text[\s\S]*?-webkit-text-fill-color:transparent/);

  // Mục 3: 1-line clamp + nowrap + ellipsis on .tt-hb-head h2
  assert.match(css, /\.tt-hb-head\s+h2\{[^}]*font-size:clamp\(0\.96rem,\s*2\.5vw,\s*1\.45rem\)[^}]*white-space:nowrap[^}]*overflow:hidden[^}]*text-overflow:ellipsis/);

  // Mục 4: font-weight: 600 on .tt-mt-cond-title and .tt-mt-cond-prefix
  assert.match(css, /\.tt-mt-cond-title,\s*\.tt-mt-cond-prefix\{\s*font-weight:600/);
});

test('v6.6 Mục 1, Mục 12 & Mục 18: prompt4.js vault approval lock + "Tra kỳ nghỉ/ Tính combo" label + DesignStudio CTV invite & approval UI', async () => {
  const p4Src = fs.readFileSync(path.join(ROOT, 'assets/prompt4.js'), 'utf8');

  // Zero-KB CTV isolation invariant
  assert.equal(/from\s+['"][^'"]*VisualEditor\.js['"]/.test(p4Src), false, 'prompt4.js must NEVER statically import VisualEditor.js');
  assert.equal(/from\s+['"][^'"]*views\/ve\//.test(p4Src), false, 'prompt4.js must NEVER statically import src/views/ve/*');

  // Mục 18: Updated label "Tra kỳ nghỉ/ Tính combo"
  assert.ok(p4Src.includes("stay:'Tra kỳ nghỉ/ Tính combo'"), 'Sticky/route title must use "Tra kỳ nghỉ/ Tính combo"');
  assert.ok(p4Src.includes("textContent='Tra kỳ nghỉ/ Tính combo'"), 'Stay CTA buttons must sync to "Tra kỳ nghỉ/ Tính combo"');
  assert.equal(p4Src.includes("stay:'Tra theo kỳ nghỉ'"), false);

  // Mục 1: prompt4.js checks canUnlockCtvVault and purges vaultKey for PENDING_APPROVAL / REJECTED / pendingVerify
  assert.match(p4Src, /import\s*\{[^}]*\bcanUnlockCtvVault\b[^}]*\}\s*from\s*'\.\.\/src\/FirestoreCatalog\.js'/);
  assert.match(p4Src, /function\s+isUnapprovedAccountState\(/);
  assert.match(p4Src, /function\s+purgeUnapprovedVaultState\(/);
  assert.match(p4Src, /PENDING_APPROVAL/);
  assert.match(p4Src, /REJECTED/);
  assert.match(p4Src, /pendingVerify===true/);

  // E2E DOM test for DesignStudio: HotelSearchPicker + CTV Invite Code create/revoke + CTV Approval table (Mã đăng ký, SĐT, OTP, Duyệt mở quyền xem giá / Từ chối)
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });

  try {
    const { renderDesignStudio } = await importEsm('src/views/DesignStudio.js');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);

    const savedInvites = [];
    const accountUpdates = [];
    const mockAccounts = [
      {
        uid: 'ctv-otp-ok',
        email: 'ctv1@gmail.com',
        fullName: 'Nguyễn Văn A',
        phone: '0905123456',
        inviteCode: 'TIMES160120',
        otpVerified: true,
        otpChannel: 'email',
        otpFallbackManual: false,
        approvalStatus: 'PENDING_APPROVAL'
      },
      {
        uid: 'ctv-manual-fb',
        email: 'ctv2@gmail.com',
        fullName: 'Trần Thị B',
        phone: '0912987654',
        inviteCode: 'LINHVIP2027',
        otpVerified: false,
        otpChannel: '',
        otpFallbackManual: true,
        approvalStatus: 'PENDING_APPROVAL'
      }
    ];
    const mockInvites = [
      { code: 'LINHVIP2027', active: true, status: 'ACTIVE', maxUses: 10, usedCount: 1, assignedSalesEmail: 'sales06@timestravel.vn', note: 'VIP' }
    ];

    renderDesignStudio(host, {
      initialTab: 'ctv_orders',
      singleTabMode: true,
      isSuperAdmin: true,
      adminEmail: 'book.timestravel@gmail.com',
      siteContent: { design: {}, deals: [{ id: 'd1', kind: 'HOT_DEAL', title: 'Deal 1', active: true }], inventory: [], landtours: [], tickets: [], incentives: {} },
      hotels: [{ id: 'h-bliss', hotelName: 'Bliss Hội An Beach Resort', province: 'Quảng Nam', city: 'Hội An' }],
      getAdminToken: async () => 'admin-tok',
      onCopy: () => {},
      onUpdated: () => {},
      firestore: {
        async listCtvAccounts() { return structuredClone(mockAccounts); },
        async listCtvInviteCodes() { return structuredClone(mockInvites); },
        async listPortalOrders() { return []; },
        async listAdmins() { return [{ email: 'sales06@timestravel.vn', name: 'Phùng Đức Toàn', staffRole: 'sales' }]; },
        async saveCtvInviteCode(payload) {
          const out = { ...payload, status: payload.active === false ? 'REVOKED' : 'ACTIVE' };
          savedInvites.push(out);
          return out;
        },
        async updateCtvAccount(uid, patch) {
          accountUpdates.push({ uid, patch });
          return { uid, ...patch };
        }
      }
    });

    await new Promise((r) => setTimeout(r, 30));

    // Verify table columns & OTP badges
    const approvalTbl = host.querySelector('.ds-ctv-approval-table');
    assert.ok(approvalTbl, 'CTV approval table must render');
    const headers = [...approvalTbl.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    assert.ok(headers.includes('Mã đăng ký'), 'Must render Mã đăng ký column');
    assert.ok(headers.includes('SĐT'), 'Must render SĐT column');
    assert.ok(headers.includes('OTP'), 'Must render OTP column');

    const row1 = approvalTbl.querySelector('tr[data-ctv-uid="ctv-otp-ok"]');
    const row2 = approvalTbl.querySelector('tr[data-ctv-uid="ctv-manual-fb"]');
    assert.equal(row1.querySelector('[data-col="inviteCode"]').textContent.trim(), 'TIMES160120');
    assert.equal(row1.querySelector('[data-col="phone"]').textContent.trim(), '0905123456');
    assert.match(row1.querySelector('[data-col="otp"]').textContent, /Đã xác thực Email\/Zalo/);

    assert.equal(row2.querySelector('[data-col="inviteCode"]').textContent.trim(), 'LINHVIP2027');
    assert.equal(row2.querySelector('[data-col="otp"]').textContent.trim(), 'Chờ đối chiếu SĐT/Zalo thủ công');

    // Approve row 1 & Reject row 2
    row1.querySelector('[data-ctv-action="approve"]').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(accountUpdates[0].uid, 'ctv-otp-ok');
    assert.equal(accountUpdates[0].patch.approvalStatus, 'APPROVED');

    const row2After = host.querySelector('tr[data-ctv-uid="ctv-manual-fb"]');
    row2After.querySelector('[data-ctv-action="reject"]').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(accountUpdates[1].uid, 'ctv-manual-fb');
    assert.equal(accountUpdates[1].patch.approvalStatus, 'REJECTED');

    // Create a new Personal Invite Code & Revoke existing one
    const invForm = host.querySelector('form[data-ds-form="create-invite"]');
    assert.ok(invForm, 'Personal CTV invite form must render');
    invForm.querySelector('[data-invite-field="code"]').value = 'mienbac2027';
    invForm.querySelector('[data-invite-field="note"]').value = 'Nhóm CTV Hà Nội';
    invForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(savedInvites[0].code, 'MIENBAC2027');
    assert.equal(savedInvites[0].active, true);

    const revokeBtn = [...host.querySelectorAll('tr[data-invite-code="LINHVIP2027"] button')].find((b) => b.textContent.includes('Thu hồi mã'));
    assert.ok(revokeBtn, 'Existing active invite code must have Thu hồi mã button');
    revokeBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(savedInvites[1].code, 'LINHVIP2027');
    assert.equal(savedInvites[1].active, false);

    // Also verify DesignStudio Deals tab mounts HotelSearchPicker
    renderDesignStudio(host, {
      initialTab: 'deals',
      singleTabMode: true,
      isSuperAdmin: true,
      siteContent: { design: {}, deals: [{ id: 'd1', kind: 'HOT_DEAL', title: 'Deal 1', active: true }], inventory: [], landtours: [], tickets: [], incentives: {} },
      hotels: [{ id: 'h-bliss', hotelName: 'Bliss Hội An Beach Resort', province: 'Quảng Nam', city: 'Hội An' }],
      getAdminToken: async () => 'admin-tok',
      onUpdated: () => {}
    });
    assert.ok(host.querySelector('[data-tt-hotel-picker="1"]'), 'DesignStudio deals tab must mount HotelSearchPicker');
  } finally {
    Object.assign(globalThis, prevGlobals);
    win.close();
  }
});

test('v6.6 Zero-Emoji Guard (/\\p{Extended_Pictographic}/u) across all OWNED_FILES', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed emoji / pictograph found in ${rel}`);
  }
});
