'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let Window;
try {
  ({ Window } = require(__pWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

test('v6.3 Wave 4 E2E (happy-dom): VisualEditor mount, +Add Block, Paste XSS strip, Hero Slider, Logo, Sheet Lock link, Undo/Redo, Publish & 1-click Restore', async () => {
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
  win.confirm = () => true;
  win.prompt = () => 'https://www.timestravel.vn';

  try {
    win.document.body.innerHTML = `
      <main class="wrap">
        <div class="tt-zone-host is-empty" data-tt-zone="home_top"></div>
        <section class="tt-slider"><div class="tt-slide">Hero</div></section>
        <div class="tt-hb-grid">
          <article data-tt-banner-slot="new_1">Banner 1</article>
        </div>
        <button type="button" class="tt-left-card" data-tt-hotel-card="h1">Shilla Monogram</button>
        <div data-tt-sheet-locked="h1" data-tt-sheet-gid="987654321"><table><tr><td>3.000.000</td></tr></table></div>
        <div class="tt-zone-host is-empty" data-tt-zone="footer_top"></div>
      </main>
    `;

    const { setVendorLoadersForTest } = await import('../src/utils/lazyVendor.js');
    setVendorLoadersForTest({
      loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
      loadDomPurify: async () => null
    });

    const { mountVisualEditor } = await import('../src/views/VisualEditor.js');

    let serverDesign = {
      designRev: 1,
      heroEnabled: true,
      heroEffect: 'slide',
      heroSlides: [{ id: 's1', title: 'Slide Ban Đầu', mediaType: 'image', mediaUrl: '' }],
      sheetBaseUrl: 'https://docs.google.com/spreadsheets/d/SHEET1_DEMO/edit',
      theme: { bannerBg: '#133C31', bannerText: '#F8F7F3', copperAccent: '#C47B5B', ctaBg: '#A65E42', showLogoImage: false, customLogoUrl: '' },
      homeBanners: [],
      zones: {},
      hotelMedia: {},
      history: []
    };
    let siteContent = { design: structuredClone(serverDesign) };
    let savedDesignPayload = null;
    let editSyncHotelId = '';

    const inst = mountVisualEditor({
      getSiteContent: () => siteContent,
      getHotels: () => [{ id: 'h1', hotelName: 'Shilla Monogram', province: 'Đà Nẵng' }],
      adminEmail: 'book.timestravel@gmail.com',
      getAdminToken: async () => 'fake-admin-token',
      sheetBaseUrl: siteContent.design.sheetBaseUrl,
      onEditHotelSync: (hid) => { editSyncHotelId = hid; },
      firestore: {
        async fetchPublicContent() { return { design: structuredClone(serverDesign) }; },
        async saveDesign(payload) {
          savedDesignPayload = structuredClone(payload);
          serverDesign = structuredClone(payload);
          return savedDesignPayload;
        }
      },
      onPreviewDesign: (next) => { siteContent.design = structuredClone(next); },
      onPublished: (saved) => { siteContent.design = structuredClone(saved); },
      onExit: () => {}
    });

    assert.equal(inst.isActive(), true);
    assert.equal(inst.isEditing(), true);

    // 1. Top Dock 48px mounted + Orange Sheet Lock link points to #gid=987654321
    const dock = win.document.getElementById('tt-ve-dock');
    assert.ok(dock, 'Top Dock must mount');
    const sheetLink = win.document.querySelector('.tt-ve-sheet-lock-bar a');
    assert.ok(sheetLink, 'Sheet Lock link must render');
    assert.ok(sheetLink.href.includes('#gid=987654321'), 'Sheet Lock must link directly to hotel tab gid');
    const syncEditBtn = [...win.document.querySelectorAll('.tt-ve-sheet-lock-bar button')].find((b) => b.textContent.includes('ánh xạ ngược'));
    assert.ok(syncEditBtn, 'Sheet Lock must offer reverse-sync button for permitted staff');
    syncEditBtn.click();
    assert.equal(editSyncHotelId, 'h1');

    // 2. Click "+ Thêm khối tại đây" in home_top -> insert Rich Text block -> Paste XSS payload -> must strip!
    const addBtn = win.document.querySelector('[data-tt-zone="home_top"] .tt-ve-add-btn');
    assert.ok(addBtn, '+ Thêm khối button must exist in home_top');
    addBtn.click();
    const tplBtns = [...win.document.querySelectorAll('.tt-ve-tpl-btn')];
    assert.equal(tplBtns.length, 7, 'Must render all 7 Responsive Block Templates');
    tplBtns[0].click(); // rich_text

    assert.equal(siteContent.design.zones.home_top.length, 1);
    const rteEdit = win.document.querySelector('.tt-ve-rte-edit');
    assert.ok(rteEdit, 'Rich Text editor must open in Inspector Drawer');
    const pasteEv = new win.Event('paste', { bubbles: true, cancelable: true });
    pasteEv.clipboardData = {
      getData: (t) => (t === 'text/html' ? '<p>Ưu đãi thật</p><script>alert(1)</script><img src=x onerror=alert(2)>' : '')
    };
    rteEdit.dispatchEvent(pasteEv);
    assert.ok(siteContent.design.zones.home_top[0].html.includes('Ưu đãi thật'));
    assert.ok(!/<script|onerror/i.test(siteContent.design.zones.home_top[0].html), 'Paste handler must sanitize XSS');

    // 3. Direct Hero Slider edit via Top Dock button
    const sliderBtn = [...dock.querySelectorAll('button')].find((b) => b.textContent.includes('Hero Slider'));
    assert.ok(sliderBtn, 'Hero Slider button must exist in Top Dock');
    sliderBtn.click();
    const addSlideBtn = [...win.document.querySelectorAll('.tt-ve-drawer button')].find((b) => b.textContent.includes('+ Thêm khung Ảnh'));
    assert.ok(addSlideBtn);
    addSlideBtn.click();
    assert.equal(siteContent.design.heroSlides.length, 2);

    // 4. Switch Mobile 390px preview & Preview/Navigate mode toggle
    const mobBtn = [...dock.querySelectorAll('button')].find((b) => b.textContent.includes('Mobile 390px'));
    mobBtn.click();
    assert.equal(win.document.body.classList.contains('tt-ve-preview-mobile'), true);

    // 5. Undo & Redo
    const undoBtn = [...dock.querySelectorAll('button')].find((b) => b.textContent.includes('Hoàn tác'));
    undoBtn.click();
    assert.equal(siteContent.design.heroSlides.length, 1, 'Undo must revert added Hero Slide');
    const redoBtn = [...dock.querySelectorAll('button')].find((b) => b.textContent.includes('Làm lại'));
    redoBtn.click();
    assert.equal(siteContent.design.heroSlides.length, 2, 'Redo must restore added Hero Slide');

    // 6. Atomic Publish -> increments designRev & pushes snapshot to history
    const pubBtn = [...dock.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Xuất bản');
    pubBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(savedDesignPayload, 'Publish must call firestore.saveDesign');
    assert.equal(savedDesignPayload.designRev, 2);
    assert.equal(savedDesignPayload.history.length, 1);

    // 7. 1-click History Restore from History Drawer
    const histBtn = [...dock.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Lịch sử');
    histBtn.click();
    const restoreBtn = [...win.document.querySelectorAll('.tt-ve-drawer button')].find((b) => b.textContent.includes('Khôi phục'));
    assert.ok(restoreBtn, 'History Drawer must show 1-click Restore button');
    restoreBtn.click();
    assert.equal(siteContent.design.designRev, 3);
    assert.equal(siteContent.design.heroSlides.length, 1, 'Restored snapshot must revert slides back to v1');

    // Clean teardown
    inst.destroy();
    assert.equal(inst.isActive(), false);
    assert.equal(win.document.getElementById('tt-ve-dock'), null);
    setVendorLoadersForTest(null);
  } finally {
    Object.assign(globalThis, prevGlobals);
    win.close();
  }
});
