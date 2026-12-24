'use strict';
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { Window } = __pHappyDom();

const readText = (...parts) => fs.readFileSync(__pRepo(...parts), 'utf8');

function makeMemStorage() {
  const map = new Map();
  return {
    _map: map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    get length() { return map.size; }
  };
}

let bootCounter = 0;

function makeFsDocResponse(fieldsObj) {
  const encodeVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number' && Number.isInteger(v)) return { integerValue: String(v) };
    if (typeof v === 'number') return { doubleValue: v };
    return { stringValue: String(v) };
  };
  const fields = {};
  for (const [k, v] of Object.entries(fieldsObj || {})) {
    fields[k] = encodeVal(v);
  }
  return new Response(JSON.stringify({ fields }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function bootPortalInDom({
  htmlFile = 'index.html',
  url = 'https://quycryparis-cyber.github.io/TimesTravelCTV/#hub',
  publicContent = null,
  ticketMirrors = {},
  delayPublicContent = null,
  customFetch = null
} = {}) {
  const html = readText(htmlFile);
  const win = new Window({ url });
  win.document.write(html);
  win.document.close();

  // Polyfill HTMLDialogElement showModal/close for Happy-DOM if missing
  for (const dlg of win.document.querySelectorAll('dialog')) {
    if (typeof dlg.showModal !== 'function') {
      dlg.showModal = function () { this.open = true; this.setAttribute('open', ''); };
    }
    if (typeof dlg.close !== 'function') {
      dlg.close = function () { this.open = false; this.removeAttribute('open'); };
    }
  }

  const globalKeys = [
    'window', 'document', 'navigator', 'location', 'history',
    'localStorage', 'sessionStorage', 'CustomEvent', 'Event',
    'HTMLElement', 'Node', 'fetch', 'requestAnimationFrame',
    'setInterval', 'setTimeout'
  ];
  const prevDescriptors = new Map();
  for (const k of globalKeys) {
    prevDescriptors.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  }
  const setGlobal = (k, val) => {
    Object.defineProperty(globalThis, k, { value: val, configurable: true, writable: true });
  };

  const trackedIntervals = [];
  const trackedTimeouts = [];
  const origSetInterval = globalThis.setInterval;
  const origSetTimeout = globalThis.setTimeout;

  const ls = makeMemStorage();
  const ss = makeMemStorage();

  const pub = publicContent || {
    design: { heroEnabled: true, heroSlides: [], hotelMedia: {}, voucherCatalog: { includedIds: [], excludedIds: [] } },
    deals: [],
    inventory: [],
    landtours: [
      { id: 'lt-sapa-3n2d', title: 'Landtour Sa Pa 3N2Đ', destination: 'Sa Pa', active: true }
    ],
    tickets: [
      { id: 'tk-fansipan', title: 'Vé Cáp treo Fansipan Legend (Sa Pa)', destination: 'Sa Pa', active: true },
      { id: 'tk-vinwonders-pq', title: 'Vé VinWonders Phú Quốc', destination: 'Phú Quốc', mirrorDocId: 'mirror-vw-pq', active: true }
    ],
    incentives: { pushBonuses: [], milestone: { title: 'Mốc đêm', tiers: [] } },
    directory: { hotline: '0969.024.222', staff: [] }
  };

  const fetchMock = async (input, init) => {
    const reqUrl = typeof input === 'string' ? input : String(input?.url || '');
    if (typeof customFetch === 'function') {
      const handled = await customFetch(reqUrl, init);
      if (handled) return handled;
    }
    if (reqUrl.includes('firebase-client-config.json')) {
      return new Promise(() => {});
    }
    if (reqUrl.includes('config.json')) {
      return new Response(JSON.stringify({ WEB_APP_URL: '', ACCESS_GATE_ENABLED: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (reqUrl.includes('/portal_public/')) {
      const docKey = decodeURIComponent(reqUrl.split('/portal_public/')[1].split('?')[0]);
      if (ticketMirrors[docKey]) {
        return makeFsDocResponse({ json: JSON.stringify(ticketMirrors[docKey]), updatedAt: '2026-12-19T00:00:00Z' });
      }
      if (delayPublicContent) await delayPublicContent;
      if (docKey === 'design') return makeFsDocResponse({ json: JSON.stringify(pub.design || {}) });
      if (docKey === 'deals_index') return makeFsDocResponse({ json: JSON.stringify(pub.deals || []) });
      if (docKey === 'inventory_index') return makeFsDocResponse({ json: JSON.stringify(pub.inventory || []) });
      if (docKey === 'landtours_index') return makeFsDocResponse({ json: JSON.stringify(pub.landtours || []) });
      if (docKey === 'tickets_index') return makeFsDocResponse({ json: JSON.stringify(pub.tickets || []) });
      if (docKey === 'incentives_index') return makeFsDocResponse({ json: JSON.stringify(pub.incentives || {}) });
      if (docKey === 'directory') return makeFsDocResponse({ json: JSON.stringify(pub.directory || {}) });
      return new Response('{}', { status: 404 });
    }
    return new Response('{}', { status: 404 });
  };

  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', win.navigator);
  setGlobal('location', win.location);
  setGlobal('history', win.history);
  setGlobal('localStorage', ls);
  setGlobal('sessionStorage', ss);
  setGlobal('CustomEvent', win.CustomEvent);
  setGlobal('Event', win.Event);
  setGlobal('HTMLElement', win.HTMLElement);
  setGlobal('Node', win.Node);
  setGlobal('fetch', fetchMock);
  setGlobal('requestAnimationFrame', (cb) => origSetTimeout(cb, 0));
  setGlobal('setInterval', (...args) => {
    const h = origSetInterval(...args);
    trackedIntervals.push(h);
    return h;
  });
  setGlobal('setTimeout', (...args) => {
    const h = origSetTimeout(...args);
    trackedTimeouts.push(h);
    return h;
  });
  win.scrollTo = () => {};

  const modUrl = `${__pUrl('assets', 'prompt4.js')}?testRun=${++bootCounter}`;
  const mod = await import(modUrl);

  const waitMicro = (ms = 40) => new Promise((r) => origSetTimeout(r, ms));
  await waitMicro(80);

  const cleanup = () => {
    for (const h of trackedIntervals) clearInterval(h);
    for (const h of trackedTimeouts) clearTimeout(h);
    for (const [k, desc] of prevDescriptors.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };

  return { win, doc: win.document, ss, ls, mod, waitMicro, cleanup };
}

test('v6.7 [1/15]: SessionState pending deep-link saves, reads, clears, and enforces 30-min TTL', async () => {
  const ss = await import(__pUrl('src', 'SessionState.js'));
  const mem = makeMemStorage();
  const t0 = 1_700_000_000_000;

  assert.equal(ss.PENDING_DEEP_LINK_KEY, 'tt.pendingDeepLink.v1');
  assert.equal(ss.PENDING_DEEP_LINK_TTL_MS, 30 * 60 * 1000);
  assert.equal(ss.readPendingDeepLink(mem, t0), null);

  assert.equal(ss.savePendingDeepLink({ kind: 'hotel', id: 'shilla-monogram' }, mem, t0), true);
  const saved = ss.readPendingDeepLink(mem, t0 + 5 * 60 * 1000);
  assert.deepEqual(saved, {
    kind: 'hotel',
    id: 'shilla-monogram',
    canonicalHash: '#hotel/shilla-monogram',
    savedAt: t0
  });

  // Expired after 30 minutes + 1 ms -> auto-cleared and returns null
  assert.equal(ss.readPendingDeepLink(mem, t0 + 30 * 60 * 1000 + 1), null);
  assert.equal(mem.getItem(ss.PENDING_DEEP_LINK_KEY), null);

  // Reject invalid kinds or empty id
  assert.equal(ss.savePendingDeepLink({ kind: 'unknown', id: 'abc' }, mem, t0), false);
  assert.equal(ss.savePendingDeepLink({ kind: 'tickets', id: '' }, mem, t0), false);

  // Explicit clear works
  assert.equal(ss.savePendingDeepLink({ kind: 'tickets', id: 'tk-fansipan' }, mem, t0), true);
  assert.equal(ss.clearPendingDeepLink(mem), true);
  assert.equal(ss.readPendingDeepLink(mem, t0), null);
});

test('v6.7 [2/15]: SessionState handles corrupt JSON in tt.pendingDeepLink.v1 cleanly', async () => {
  const ss = await import(__pUrl('src', 'SessionState.js'));
  const mem = makeMemStorage();
  mem.setItem(ss.PENDING_DEEP_LINK_KEY, '{bad-json');
  assert.equal(ss.readPendingDeepLink(mem), null);
  assert.equal(mem.getItem(ss.PENDING_DEEP_LINK_KEY), null);

  mem.setItem(ss.PENDING_DEEP_LINK_KEY, JSON.stringify({ v: 2, kind: 'hotel', id: 'x', savedAt: Date.now() }));
  assert.equal(ss.readPendingDeepLink(mem), null);
});

test('v6.7 [3/15]: Boot on #hotel/<id> captures deep-link immediately and opens straight on BenchmarkHub (A2)', async (t) => {
  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/#hotel/shilla'
  });
  t.after(ctx.cleanup);

  // Must open on BenchmarkHub (#tt-benchmark-hub visible), NOT legacy #p4-detail
  assert.equal(ctx.doc.getElementById('tt-benchmark-hub').hidden, false);
  assert.equal(ctx.doc.getElementById('p4-detail').hidden, true);
  // Pending deep link consumed once opened
  assert.equal(ctx.ss.getItem('tt.pendingDeepLink.v1'), null);
  assert.equal(ctx.win.location.hash, '#hotel/shilla');
  assert.match(ctx.doc.getElementById('tt-benchmark-hub').textContent || '', /Shilla Monogram/);
});

test('v6.7 [4/15]: 2-Phase consumption holds tt.pendingDeepLink.v1 during Phase 1 and opens #tickets/<id> on Phase 2', async (t) => {
  let releasePublic;
  const gate = new Promise((r) => { releasePublic = r; });

  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://ctv.timestravel.vn/#tickets/tk-vinwonders-pq',
    delayPublicContent: gate
  });
  t.after(ctx.cleanup);

  // Phase 1: Firestore tickets not loaded yet -> pending deep link MUST remain intact!
  const pendingP1 = JSON.parse(ctx.ss.getItem('tt.pendingDeepLink.v1') || 'null');
  assert.ok(pendingP1, 'Phase 1 must preserve tt.pendingDeepLink.v1 until ticket catalog finishes loading');
  assert.equal(pendingP1.kind, 'tickets');
  assert.equal(pendingP1.id, 'tk-vinwonders-pq');

  // Phase 2: Release public content load -> ticket opens on BenchmarkHub and pending is cleared
  releasePublic();
  await ctx.waitMicro(80);

  assert.equal(ctx.ss.getItem('tt.pendingDeepLink.v1'), null, 'Phase 2 must clear pending deep link once opened');
  const hubText = ctx.doc.getElementById('tt-benchmark-hub').textContent || '';
  assert.match(hubText, /Vé VinWonders Phú Quốc/);
});

test('v6.7 [5/15]: 2-Phase consumption opens #landtours/<id> on BenchmarkHub after public content loads', async (t) => {
  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://ctv.timestravel.vn/#landtours/lt-sapa-3n2d'
  });
  t.after(ctx.cleanup);

  assert.equal(ctx.ss.getItem('tt.pendingDeepLink.v1'), null);
  assert.equal(ctx.doc.getElementById('tt-benchmark-hub').hidden, false);
  const hubText = ctx.doc.getElementById('tt-benchmark-hub').textContent || '';
  assert.match(hubText, /Landtour Sa Pa 3N2Đ/);
});

test('v6.7 [6/15]: Truly missing deep-link product shows gentle Vietnamese notice and clears pending after final load', async (t) => {
  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://ctv.timestravel.vn/#tickets/tk-nonexistent-999'
  });
  t.after(ctx.cleanup);

  assert.equal(ctx.ss.getItem('tt.pendingDeepLink.v1'), null, 'Must clear pending after final load confirms product missing');
  const msg = ctx.doc.getElementById('p4-message')?.textContent || '';
  assert.match(msg, /Không tìm thấy vé vui chơi theo đường dẫn chia sẻ/);
});

test('v6.7 [7/15]: hashchange to #tickets/<id> and #landtours/<id> opens directly on BenchmarkHub', async (t) => {
  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://ctv.timestravel.vn/#hub'
  });
  t.after(ctx.cleanup);

  ctx.win.location.hash = '#tickets/tk-vinwonders-pq';
  ctx.win.dispatchEvent(new ctx.win.Event('hashchange'));
  await ctx.waitMicro(50);

  assert.equal(ctx.ss.getItem('tt.pendingDeepLink.v1'), null);
  assert.match(ctx.doc.getElementById('tt-benchmark-hub').textContent || '', /Vé VinWonders Phú Quốc/);
});

test('v6.7 [8/15]: Canonical product URLs never leak quycryparis-cyber.github.io in Zalo message or system draft', async (t) => {
  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/#hub'
  });
  t.after(ctx.cleanup);

  const msg = ctx.mod.buildZaloSaleMessage({
    id: 'shilla-monogram',
    hotelName: 'Shilla Monogram Quangnam Danang',
    province: 'Đà Nẵng'
  });
  assert.match(msg, /https:\/\/ctv\.timestravel\.vn\/#hotel\/shilla-monogram/);
  assert.doesNotMatch(msg, /quycryparis-cyber\.github\.io/i);

  // Also test system request draft via hotel modal
  let capturedDraft = null;
  ctx.doc.addEventListener('times-request-draft', (ev) => { capturedDraft = ev.detail; });
  ctx.mod.openContactModal({ id: 'shilla-monogram', hotelName: 'Shilla Monogram', province: 'Đà Nẵng' });
  ctx.doc.getElementById('tt-contact-send-system').click();

  assert.ok(capturedDraft, 'times-request-draft must fire');
  assert.equal(capturedDraft.hotelPublicId, 'shilla-monogram');
  assert.equal(capturedDraft.productUrl, 'https://ctv.timestravel.vn/#hotel/shilla-monogram');
  assert.equal(ctx.doc.getElementById('request-title').textContent, 'Soạn & gửi yêu cầu kiểm tra phòng');
  assert.doesNotMatch(ctx.doc.getElementById('p4-request-text').value, /quycryparis-cyber\.github\.io/i);
});

test('v6.7 [9/15]: Dynamic "Hỏi vé với Sales" modal renders fields, lazy-loads mirrorDoc, toggles child height, and prevents stale height leak (index.html)', async (t) => {
  const mirrorDoc = {
    blocks: [
      {
        type: 'table',
        rows: [
          [{ t: 'Loại vé' }, { t: 'Giá đại lý' }],
          [{ t: 'Vé vào cổng Trẻ em (1m - 1m4)' }, { t: '650.000', m: 1 }],
          [{ t: 'Buffet trưa đồng giá mọi lứa tuổi' }, { t: '300.000', m: 1 }]
        ]
      }
    ]
  };
  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://ctv.timestravel.vn/#hub',
    ticketMirrors: { 'mirror-vw-pq': mirrorDoc }
  });
  t.after(ctx.cleanup);

  const tk = { id: 'tk-vinwonders-pq', title: 'Vé VinWonders Phú Quốc', destination: 'Phú Quốc', mirrorDocId: 'mirror-vw-pq' };
  ctx.mod.openContactModal({ kind: 'ticket', ticket: tk, title: tk.title });

  // Verify title & dynamic block inserted before #tt-contact-msg-wrap
  assert.equal(ctx.doc.getElementById('tt-contact-title').textContent, 'Hỏi vé với Sales · Vé VinWonders Phú Quốc');
  const fieldsBox = ctx.doc.getElementById('tt-contact-ticket-fields');
  const msgWrap = ctx.doc.getElementById('tt-contact-msg-wrap');
  assert.ok(fieldsBox, '#tt-contact-ticket-fields must be created dynamically');
  assert.equal(fieldsBox.hidden, false);
  assert.equal(fieldsBox.nextElementSibling, msgWrap, '#tt-contact-ticket-fields must sit immediately before #tt-contact-msg-wrap');

  // Wait for lazy fetchTicketMirror to populate <select id="tt-tk-type">
  await ctx.waitMicro(60);
  const typeSel = ctx.doc.getElementById('tt-tk-type');
  assert.equal(typeSel.options.length, 2);
  assert.equal(typeSel.options[0].value, 'Vé vào cổng Trẻ em (1m - 1m4)');
  assert.equal(typeSel.options[1].value, 'Buffet trưa đồng giá mọi lứa tuổi');

  // Initially children = 0 -> height wrap hidden
  const heightWrap = ctx.doc.getElementById('tt-tk-height-wrap');
  const heightInp = ctx.doc.getElementById('tt-tk-height');
  assert.equal(heightInp.placeholder, 'VD: 1 bé 1m15, 1 bé 1m32');
  assert.equal(heightWrap.hidden, true);

  // Set date, children = 2, height -> height wrap becomes visible and message includes height
  ctx.doc.getElementById('tt-tk-date').value = '2026-12-25';
  ctx.doc.getElementById('tt-tk-adults').value = '2';
  ctx.doc.getElementById('tt-tk-children').value = '2';
  ctx.doc.getElementById('tt-tk-children').dispatchEvent(new ctx.win.Event('input'));
  assert.equal(heightWrap.hidden, false, 'Height wrap must show when childCount > 0 and ticket has height rule');

  heightInp.value = '1 bé 1m15, 1 bé 1m32';
  heightInp.dispatchEvent(new ctx.win.Event('input'));
  ctx.doc.getElementById('tt-tk-note').value = 'Xuất mã QR sớm';
  ctx.doc.getElementById('tt-tk-note').dispatchEvent(new ctx.win.Event('input'));

  const msgWithHeight = ctx.doc.getElementById('tt-contact-msg').value;
  assert.match(msgWithHeight, /- Chiều cao trẻ em: 1 bé 1m15, 1 bé 1m32/);
  assert.match(msgWithHeight, /https:\/\/ctv\.timestravel\.vn\/#tickets\/tk-vinwonders-pq/);
  assert.match(msgWithHeight, /- Ghi chú: Xuất mã QR sớm/);

  // Switch to explicitNoHeightRule option -> height wrap hides AND stale height MUST NOT appear in message!
  typeSel.selectedIndex = 1;
  typeSel.dispatchEvent(new ctx.win.Event('change'));
  assert.equal(heightWrap.hidden, true, 'Height wrap must hide for explicitNoHeightRule ticket type');
  const msgNoHeight = ctx.doc.getElementById('tt-contact-msg').value;
  assert.doesNotMatch(msgNoHeight, /Chiều cao trẻ em/);
  assert.doesNotMatch(msgNoHeight, /1m15/);

  // Click #tt-contact-send-system -> opens #p4-request with ticket title & hotelPublicId = tk.id
  let sysDraft = null;
  ctx.doc.addEventListener('times-request-draft', (ev) => { sysDraft = ev.detail; });
  ctx.doc.getElementById('tt-contact-send-system').click();

  assert.equal(ctx.doc.getElementById('request-title').textContent, 'Soạn & gửi yêu cầu hỏi vé');
  assert.ok(sysDraft);
  assert.equal(sysDraft.hotelPublicId, 'tk-vinwonders-pq');
  assert.equal(sysDraft.productKind, 'ticket');
  assert.equal(sysDraft.childHeight, '', 'Stale childHeight must not leak into system draft');
  assert.equal(sysDraft.productUrl, 'https://ctv.timestravel.vn/#tickets/tk-vinwonders-pq');

  // Re-opening for non-ticket (hotel / null) MUST hide #tt-contact-ticket-fields & restore original titles 100%
  ctx.mod.openContactModal(null);
  assert.equal(ctx.doc.getElementById('tt-contact-ticket-fields').hidden, true);
  assert.equal(ctx.doc.getElementById('tt-contact-title').textContent, 'Hỏi phòng với Sale · Liên hệ Times Travel');
  assert.equal(ctx.doc.getElementById('request-title').textContent, 'Soạn & gửi yêu cầu kiểm tra phòng');
});

test('v6.7 [10/15]: Dynamic "Hỏi vé với Sales" modal works identically on catalog.html', async (t) => {
  const ctx = await bootPortalInDom({
    htmlFile: 'catalog.html',
    url: 'https://ctv.timestravel.vn/catalog.html#hub'
  });
  t.after(ctx.cleanup);

  const tk = {
    id: 'tk-fansipan',
    title: 'Vé Cáp treo Fansipan Legend',
    destination: 'Sa Pa',
    items: [{ name: 'Cáp treo khứ hồi (Trẻ em 1m - 1m4)' }]
  };
  ctx.mod.openContactModal({ kind: 'ticket', ticket: tk, title: tk.title });

  assert.equal(ctx.doc.getElementById('tt-contact-title').textContent, 'Hỏi vé với Sales · Vé Cáp treo Fansipan Legend');
  assert.equal(ctx.doc.getElementById('tt-contact-ticket-fields').hidden, false);
  ctx.doc.getElementById('tt-tk-children').value = '1';
  ctx.doc.getElementById('tt-tk-children').dispatchEvent(new ctx.win.Event('input'));
  assert.equal(ctx.doc.getElementById('tt-tk-height-wrap').hidden, false);

  ctx.mod.openContactModal({ id: 'shilla', hotelName: 'Shilla Monogram' });
  assert.equal(ctx.doc.getElementById('tt-contact-ticket-fields').hidden, true);
  assert.equal(ctx.doc.getElementById('tt-contact-title').textContent, 'Hỏi phòng với Sale · Shilla Monogram');
});

test('v6.7 [11/15]: filterVoucherCommitHotels syncs includedIds, excludedIds, and hides PAUSED_ERROR / expired for CTV', async (t) => {
  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://ctv.timestravel.vn/#hub'
  });
  t.after(ctx.cleanup);

  const sampleHotels = [
    { id: 'h-natural', hotelName: 'Bliss Hoi An', area: 'Miền Trung', province: 'Đà Nẵng', status: 'PUBLISHED', specialTypes: ['voucher'] },
    { id: 'h-excluded', hotelName: 'Excluded Resort', area: 'Miền Nam', province: 'Phú Quốc', status: 'PUBLISHED', specialTypes: ['commit'] },
    { id: 'h-manual-inc', hotelName: 'Added By Admin', area: 'Miền Bắc', province: 'Hà Nội', status: 'PUBLISHED', specialTypes: [] },
    { id: 'h-paused', hotelName: 'Paused Hotel', area: 'Miền Bắc', province: 'Sa Pa', status: 'PAUSED_ERROR', specialTypes: ['voucher'] },
    { id: 'h-expired', hotelName: 'Expired Hotel', area: 'Miền Nam', province: 'Vũng Tàu', status: 'PUBLISHED', specialTypes: ['commit'], expiresAt: '2025-01-01' }
  ];
  const cfg = { includedIds: ['h-manual-inc'], excludedIds: ['h-excluded'] };

  const ctvIds = ctx.mod.filterVoucherCommitHotels(sampleHotels, {}, cfg, { isStaff: false, todayIso: '2026-12-19' }).map((x) => x.id);
  assert.deepEqual(ctvIds.sort(), ['h-manual-inc', 'h-natural']);

  const staffIds = ctx.mod.filterVoucherCommitHotels(sampleHotels, {}, cfg, { isStaff: true, todayIso: '2026-12-19' }).map((x) => x.id);
  assert.deepEqual(staffIds.sort(), ['h-expired', 'h-manual-inc', 'h-natural', 'h-paused']);
});

test('v6.7 [12/15]: Sticky Backbar & exitGuard wire ticketSelectedId and tryStepBackInApp steps back 1 level', () => {
  const p4 = readText('assets', 'prompt4.js');
  assert.match(p4, /const activeDetailId=selectedId\|\|ticketSelectedId\|\|null;/);
  assert.match(p4, /syncStickyBackbar\(\{visible:Boolean\(activeDetailId\),title:selectedTitle\|\|''\}\)/);
  assert.match(p4, /if\(activeDetailId&&exitGuard\.isArmed\(\)\)/);
  assert.match(p4, /exitGuard\.pushViewState\('detail:'\+activeDetailId\)/);
  assert.match(p4, /if\(hubSt\?\.selectedId\|\|hubSt\?\.ticketSelectedId\)\{benchmarkHub\.goBack\(\);return true;\}/);
  assert.equal(p4.includes('history.back()'), false, 'Must never call history.back() in prompt4.js');
});

test('v6.7 [13/15]: 5 Callbacks & canManagePhotos contract preserved verbatim in prompt4.js', () => {
  const p4 = readText('assets', 'prompt4.js');
  // Updated per The 20 #8/#13.1: canManagePhotos locks out CTV Pilot/roleplay via isEffectiveAdminSession(), revokes sales, requires explicit design_media/edit_hotel_sync for product_staff
  assert.match(p4, /const canManagePhotos=\(\)=>Boolean\([\s\S]*?isEffectiveAdminSession\(\)[\s\S]*?fbUserState\.staffRole!=='sales'[\s\S]*?fbUserState\.staffRole==='product_staff'/);
  // 2. canManageVoucherCatalog (Updated per The 20 #8/#13.1: gated by isEffectiveAdminSession())
  assert.match(p4, /canManageVoucherCatalog:\(\)=>isEffectiveAdminSession\(\)&&canManageVoucherCatalog\(fbUserState\)/);
  // 3. onSaveVoucherCatalog calls fsClient.saveVoucherCatalog + refresh({force:true})
  assert.match(p4, /onSaveVoucherCatalog:async\(cfg\)=>\{[\s\S]*?fsClient\.saveVoucherCatalog\(cfg,tok\)[\s\S]*?await refresh\(\{force:true\}\)/);
  // 4. onSaveHotelPhotoOrder uses Zero-Wipe patchHotelMediaEntry + refresh({force:true}) + 403 Vietnamese error for sales
  assert.match(p4, /onSaveHotelPhotoOrder:async\(hotelId,entryPatchOrUrls\)=>\{[\s\S]*?fsClient\.patchHotelMediaEntry\(hotelId,patch,tok\)[\s\S]*?await refresh\(\{force:true\}\)[\s\S]*?err\?\.status===403/);
  // 5. openClientQuoteModal passes mediaDoc + loadMedia at BOTH call sites
  const quoteMatches = p4.match(/openClientQuoteModal\(\{[\s\S]*?mediaDoc:[\s\S]*?loadMedia:/g) || [];
  assert.equal(quoteMatches.length, 2, 'Both openClientQuoteModal call sites must pass mediaDoc and loadMedia');
});

test('v6.7 [14/15]: Zero-Emoji & Zero-CDN & Zero-VE-import hygiene across Wave 1 Branch A owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const rel of [['assets', 'prompt4.js'], ['src', 'SessionState.js'], ['index.html'], ['catalog.html']]) {
    const src = readText(...rel);
    assert.equal(emojiRe.test(src), false, `Disallowed emoji found in ${rel.join('/')}`);
  }
  const p4 = readText('assets', 'prompt4.js');
  assert.equal(/from\s+['"][^'"]*VisualEditor\.js['"]/.test(p4), false);
  assert.equal(/from\s+['"][^'"]*views\/ve\//.test(p4), false);
});

test('v6.7 [15/15]: Pending deep-link survives auth lock (unapproved/locked state) without being wiped before login', async (t) => {
  let releasePublic;
  const gate = new Promise((r) => { releasePublic = r; });

  const ctx = await bootPortalInDom({
    htmlFile: 'index.html',
    url: 'https://ctv.timestravel.vn/#tickets/tk-vinwonders-pq',
    delayPublicContent: gate
  });
  t.after(ctx.cleanup);

  // Simulate auth gate lock while pending deep link is waiting
  ctx.doc.dispatchEvent(new ctx.win.CustomEvent('times-firebase-user', {
    detail: { logged: true, ctvApproved: false, approvalStatus: 'PENDING_APPROVAL', isSuperAdmin: false, isAdmin: false, isStaff: false }
  }));
  await ctx.waitMicro(30);

  const stillPending = JSON.parse(ctx.ss.getItem('tt.pendingDeepLink.v1') || 'null');
  assert.ok(stillPending, 'Auth lock / purgeUnapprovedVaultState must NOT wipe tt.pendingDeepLink.v1');
  assert.equal(stillPending.kind, 'tickets');
  assert.equal(stillPending.id, 'tk-vinwonders-pq');
  releasePublic();
});
