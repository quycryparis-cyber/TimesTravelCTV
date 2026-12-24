'use strict';

/**
 * v6.8.22 BATCH1 (Thẻ 18) — w-b1-ops-forms verification suite
 * - Issue #10: iPhone child-age input fix (CSS [hidden] !important, childAgeWrap right under paxGrid,
 *              min-width 180px & mobile 100%, input/change/keyup events, 0 -> 1 -> 2 -> 0 -> 1 cleanup via clearChildAgesIfZero)
 * - Issue #9 (Ops/Pilot):
 *   - OpsEmailPreviewView: instant status update to "Đã mô phỏng gửi (Pilot)" & environment-aware footnote
 *   - OpsWorkspaceApp + pilot5.js: keep CTV persona across /KLV Pilot <-> Cổng CTV with "CTV Pilot (TEST)" banner
 *     and "Tạo yêu cầu mẫu (TEST)" button strictly gated to Pilot (hidden & blocked on Live).
 */

const test = require('node:test');
const { afterEach } = test;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) {
    try {
      await cleanups.pop()();
    } catch (_) {}
  }
});

function createDomGlobals(url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url, width: 375, height: 812 });
  const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'location', 'history'];
  const prev = {};
  for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const prevEnv = globalThis.__TT_ACTIVE_OPS_DATA_ENV__;
  globalThis.window = win;
  globalThis.document = win.document;
  for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'location', 'history']) {
    if (win[k]) {
      Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
  }
  const teardown = async () => {
    globalThis.__TT_ACTIVE_OPS_DATA_ENV__ = prevEnv;
    for (const k of keys) {
      if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  };
  cleanups.push(teardown);
  return { win, doc: win.document, teardown };
}

function fire(win, el, type) {
  el.dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
}

// ---------------------------------------------------------------------------
// 1. Static CSS & Zero-Emoji / Zero-CDN Hygiene
// ---------------------------------------------------------------------------
test('v6.8.22 [B1-OPS-1] CSS [hidden] !important override, min-width 180px / mobile 100%, 0 emoji & 0 CDN', () => {
  const css = read('assets/ops-workspace.css');
  assert.match(
    css,
    /\.ops-do-child-age-wrap\[hidden\],\s*\.ops-field\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/,
    'CSS must enforce display: none !important for [hidden] on iOS Safari'
  );
  assert.match(css, /\.ops-do-child-age-input\s*\{[^}]*min-width:\s*180px;/s, 'child-age input must have min-width: 180px');
  assert.match(css, /@media\s*\(max-width:\s*768px\)[\s\S]*?\.ops-do-child-age-input\s*\{[^}]*width:\s*100%;/s, 'mobile child-age input must span 100%');

  const ownedOpsFiles = [
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'assets/ops-workspace.css'
  ];
  for (const rel of ownedOpsFiles) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} must contain 0 Emoji Unicode`);
    assert.equal(CDN_RE.test(src), false, `${rel} must contain 0 external CDN links`);
  }
});

// ---------------------------------------------------------------------------
// 2. Issue #10 — OpsDetailedOrderView: 0 -> 1 -> 2 -> 0 -> 1 & placement right below paxGrid
// ---------------------------------------------------------------------------
test('v6.8.22 [B1-OPS-2] OpsDetailedOrderView mounts childAgeWrap right below paxGrid and clears cleanly across 0 -> 1 -> 2 -> 0 -> 1', async () => {
  const { win, doc } = createDomGlobals();
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const created = [];
  const ctx = {
    doc,
    actor: { isSuperAdmin: true, email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      fetchHotelCatalogFull: async () => null,
      createDetailedOrder: async (payload) => {
        created.push(payload);
        return { orderCode: 'TIMESBK2201', items: [] };
      },
      listSuppliers: async () => ({ suppliers: [] })
    },
    getHotelRoomTypes: async () => ({ options: ['Deluxe'], hasCatalogRooms: true, matchedHotelId: 'h1', loadError: false }),
    onToast: () => {},
    navigate: () => {}
  };

  const mod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const handle = mod.renderOpsDetailedOrderView(host, ctx, {
    guestRepName: 'Khach iPhone',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'VinHolidays Fiesta',
      facilityId: 'h1',
      checkIn: '2026-06-08',
      checkOut: '2026-06-10',
      adults: 2,
      children: 0,
      roomLines: [{ roomName: 'Deluxe', qty: 1, unitSell: 2000000, isManualRoom: true }],
      expanded: true
    }]
  });
  cleanups.push(() => handle.destroy());
  await settle(60);

  const summaryRow = host.querySelector('.ops-do-svc-summary-row');
  const datePaxRow = host.querySelector('.ops-do-date-pax-row');
  const childAgeWrap = host.querySelector('[data-child-age-box="true"]');
  const childAgeInput = childAgeWrap.querySelector('[data-field="childAgesText"]');
  const kidsInput = host.querySelector('[data-field="children"]');

  assert.ok(childAgeWrap, 'childAgeWrap exists');
  assert.equal(summaryRow.contains(childAgeWrap), false, 'childAgeWrap must NOT live inside summaryRow');
  assert.equal(datePaxRow.nextElementSibling, childAgeWrap, 'childAgeWrap must sit immediately underneath datePaxRow/paxGrid');

  // 0: hidden & empty
  assert.equal(childAgeWrap.hidden, true);
  assert.equal(childAgeInput.value, '');

  // 0 -> 1 via change event (iOS Safari numeric keypad / picker)
  kidsInput.value = '1';
  fire(win, kidsInput, 'change');
  assert.equal(childAgeWrap.hidden, false, 'children=1 immediately shows childAgeWrap');
  assert.equal(childAgeInput.value, '');

  // 1 -> 2 via keyup event + flexible birthdate input
  kidsInput.value = '2';
  fire(win, kidsInput, 'keyup');
  assert.equal(childAgeWrap.hidden, false);
  childAgeInput.value = '2/2/2022, 3/3/2023';
  fire(win, childAgeInput, 'input');
  assert.equal(childAgeInput.value, '2/2/2022, 3/3/2023', 'raw birthdate string never rewritten');
  const hintTxt = childAgeWrap.querySelector('[data-child-age-hint]').textContent;
  assert.match(hintTxt, /08\/06\/2026: 4, 3/, 'ages computed accurately against check-in date');

  // 2 -> 0 via change event -> hidden + DOM/state/payload completely wiped
  kidsInput.value = '0';
  fire(win, kidsInput, 'change');
  assert.equal(childAgeWrap.hidden, true, 'children=0 hides childAgeWrap');
  assert.equal(childAgeInput.value, '', 'children=0 wipes DOM input');

  host.querySelector('[data-action="save-order-mobile"]').click();
  await settle(80);
  assert.equal(created.length, 1);
  assert.equal(created[0].items[0].children, 0);
  assert.equal(created[0].items[0].childAgesRaw, '');
  assert.deepEqual(created[0].items[0].childAgesEntries, []);
  assert.deepEqual(created[0].items[0].childAgesPublic, []);
  assert.equal(created[0].items[0].childAgesText, '');

  // 0 -> 1 again -> reappears clean & empty (no stale leak!)
  kidsInput.value = '1';
  fire(win, kidsInput, 'input');
  assert.equal(childAgeWrap.hidden, false, 're-incrementing 0 -> 1 reveals input immediately');
  assert.equal(childAgeInput.value, '', 're-incremented input starts clean with 0 stale values');
});

// ---------------------------------------------------------------------------
// 3. Issue #10 — OpsQuickOrderView: 0 -> 1 -> 2 -> 0 -> 1 across input/change/keyup
// ---------------------------------------------------------------------------
test('v6.8.22 [B1-OPS-3] OpsQuickOrderView handles 0 -> 1 -> 2 -> 0 -> 1 across input/change/keyup and wipes state/DOM/payload', async () => {
  const { win, doc } = createDomGlobals();
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const created = [];
  const ctx = {
    doc,
    actor: {},
    bootstrap: { actor: {}, config: { activeDataEnv: 'pilot' } },
    state: { hotelDetailCache: new Map(), catalogHotels: [], suppliersCache: [] },
    catalogHotels: [],
    client: {
      fetchHotelCatalogFull: async () => null,
      listSuppliers: async () => ({ suppliers: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createQuickOrder: async (payload) => {
        created.push(payload);
        return { order: { orderCode: 'TIMESBK2202', totalReceivable: payload.totalReceivable }, items: [{ itemId: 'i1' }] };
      }
    },
    getHotelRoomTypes: async () => ({ options: ['Deluxe'], hasCatalogRooms: true, matchedHotelId: 'h1', loadError: false }),
    ensureCatalogHotelsLoaded: async () => [],
    onToast: () => {},
    onOpenEmailPreview: () => {},
    onOpenOrderDetail: () => {},
    navigate: () => {}
  };

  const mod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const dispose = mod.renderOpsQuickOrderView(host, ctx, {
    supplierCode: 'KS0001',
    supplierName: 'Silk Path Sa Pa',
    checkIn: '2026-06-08',
    checkOut: '2026-06-10',
    bookingDate: '2026-06-01',
    guestRepName: 'Khach Quick',
    roomLines: [{ roomName: 'Deluxe', qty: 1, unitSell: 2400000 }],
    children: 0
  });
  cleanups.push(dispose);
  await settle(60);

  const box = host.querySelector('[data-child-ages-box="true"]');
  const inp = host.querySelector('[data-field="childAgesRaw"]');
  const kidsInp = host.querySelector('[data-qty-field="children"]');

  assert.equal(box.hidden, true);
  assert.equal(inp.value, '');

  // 0 -> 1 via change
  kidsInp.value = '1';
  fire(win, kidsInp, 'change');
  assert.equal(box.hidden, false);

  // 1 -> 2 via keyup + mixed input
  kidsInp.value = '2';
  fire(win, kidsInp, 'keyup');
  inp.value = '4, 2-2-22';
  fire(win, inp, 'input');
  assert.equal(inp.value, '4, 2-2-22');

  // 2 -> 0 via change -> hidden & cleared
  kidsInp.value = '0';
  fire(win, kidsInp, 'change');
  assert.equal(box.hidden, true);
  assert.equal(inp.value, '');

  const saveBtn = [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Lưu đơn');
  saveBtn.click();
  await settle(80);
  assert.equal(created.length, 1);
  assert.equal(created[0].item.children, 0);
  assert.equal(created[0].item.childAgesRaw, '');
  assert.deepEqual(created[0].item.childAgesEntries, []);
  assert.equal(created[0].item.childAgesText, '');
  assert.deepEqual(created[0].item.childAgesPublic, []);

  // 0 -> 1 again -> clean empty box
  kidsInp.value = '1';
  fire(win, kidsInp, 'change');
  assert.equal(box.hidden, false);
  assert.equal(inp.value, '');
});

// ---------------------------------------------------------------------------
// 4. Issue #9 — OpsEmailPreviewView: Pilot status label & environment-aware footnote
// ---------------------------------------------------------------------------
test('v6.8.22 [B1-OPS-4] OpsEmailPreviewView updates status immediately to "Đã mô phỏng gửi (Pilot)" and aligns footnote by env', async () => {
  const { doc } = createDomGlobals();
  const mod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  // Pilot environment
  const pilotHost = doc.createElement('div');
  doc.body.appendChild(pilotHost);
  const simCalls = [];
  const pilotCtx = {
    doc,
    bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } },
    client: {
      previewBookingEmail: async () => ({
        preview: {
          subject: 'Hotel Pilot | TIMESBK99 | Khach',
          bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK99',
          to: 'pilot@hotel.test',
          itemStatus: 'draft_unsent',
          dataEnv: 'pilot',
          cc: [],
          supplierCode: 'KS0001'
        }
      }),
      getOrderDetail: async () => ({
        order: { orderCode: 'TIMESBK99' },
        items: [{ itemId: 'i1', supplierName: 'Hotel Pilot', itemStatus: 'draft_unsent' }, { itemId: 'i2', supplierName: 'Hotel 2', itemStatus: 'draft_unsent' }]
      }),
      simulatePilotEmailSend: async (args) => {
        simCalls.push(args);
        return { ok: true, savedHistory: true, to: args.to, supplierCc: args.supplierCc };
      }
    },
    onToast: () => {},
    onOpenOrderDetail: () => {},
    navigate: () => {}
  };

  const d1 = mod.renderOpsEmailPreviewView(pilotHost, pilotCtx, {
    orderCode: 'TIMESBK99',
    itemId: 'i1',
    items: [{ itemId: 'i1', supplierName: 'Hotel Pilot', itemStatus: 'draft_unsent' }, { itemId: 'i2', supplierName: 'Hotel 2', itemStatus: 'draft_unsent' }]
  });
  cleanups.push(d1);
  await settle(70);

  const subEl = pilotHost.querySelector('[data-email-status-label]');
  assert.equal(subEl.textContent, 'TIMESBK99 · Chưa gửi');
  const pilotFoot = pilotHost.querySelector('[data-email-footnote]').textContent;
  assert.match(pilotFoot, /Pilot/i);
  assert.equal(pilotFoot.includes('gửi ngay cho nhà cung cấp'), false, 'Pilot footnote must NOT claim immediate real send');

  pilotHost.querySelector('[data-email-action="simulate-pilot-success"]').click();
  await settle(70);
  assert.equal(simCalls.length, 1);
  assert.equal(subEl.textContent, 'TIMESBK99 · Đã mô phỏng gửi (Pilot)');
  assert.equal(subEl.getAttribute('data-email-status-label'), 'Đã mô phỏng gửi (Pilot)');
  assert.match(pilotHost.querySelector('[data-switch-item-id="i1"]').textContent, /Đã mô phỏng gửi \(Pilot\)/);

  // Live environment
  const liveHost = doc.createElement('div');
  doc.body.appendChild(liveHost);
  const liveCtx = {
    doc,
    bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
    client: {
      previewBookingEmail: async () => ({
        preview: {
          subject: 'Hotel Live | TIMESBK88 | Khach',
          bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK88',
          to: 'live@hotel.com',
          itemStatus: 'draft_unsent',
          dataEnv: 'live',
          gmailSendMode: 'live',
          cc: [],
          supplierCode: 'KS0002'
        }
      })
    },
    onToast: () => {},
    onOpenOrderDetail: () => {},
    navigate: () => {}
  };
  const d2 = mod.renderOpsEmailPreviewView(liveHost, liveCtx, { orderCode: 'TIMESBK88', itemId: 'i1' });
  cleanups.push(d2);
  await settle(70);
  assert.equal(liveHost.querySelector('[data-pilot-sim-bar]').hidden, true);
  assert.equal(liveHost.querySelector('[data-email-footnote]').textContent, 'Bấm Gửi email là gửi ngay cho nhà cung cấp.');
});

// ---------------------------------------------------------------------------
// 5. Issue #9 — OpsWorkspaceApp + pilot5.js: CTV Pilot Persona & "Tạo yêu cầu mẫu (TEST)" Pilot-only
// ---------------------------------------------------------------------------
test('v6.8.22 [B1-OPS-5] OpsWorkspaceApp preserves CTV persona on Pilot exit and exposes "Tạo yêu cầu mẫu (TEST)" ONLY on Pilot (hidden/blocked on Live)', async () => {
  const { win, doc } = createDomGlobals();
  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const pilotMod = await importEsm('assets', 'pilot5.js');

  const events = [];
  win.addEventListener('tt-ops-pilot-persona-changed', (ev) => events.push(ev.detail));
  const sampleEvents = [];
  win.addEventListener('times-pilot-sample-request-created', (ev) => sampleEvents.push(ev.detail));

  let bootstrapMode = 'pilot_founder';
  const pilotClient = {
    getBootstrap: async () => {
      if (bootstrapMode === 'pilot_ctv_403') {
        const err = new Error('OPS_FORBIDDEN');
        err.status = 403;
        throw err;
      }
      return {
        ok: true,
        actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', name: 'Founder' },
        config: { activeDataEnv: bootstrapMode === 'live' ? 'live' : 'pilot', gmailSendMode: 'preview_only' }
      };
    },
    listOpsNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
    fetchCatalogIndex: async () => [],
    // Updated per The 20 #13.1: OpsWorkspaceApp createIsolatedPilotSampleRequest calls real API
    createPilotSampleRequest: async () => ({
      ok: true,
      requestId: 'TEST-PILOT-WS001',
      record: { requestCode: 'TEST-PILOT-WS001', dataEnv: 'pilot', isPilotTest: true, label: 'TEST' }
    })
  };

  const handle = await wsMod.openOpsWorkspace({
    initialRoute: 'quick-order',
    doc,
    client: pilotClient,
    actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', name: 'Founder' },
    preloadedBootstrap: {
      ok: true,
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', name: 'Founder' },
      config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' }
    }
  });
  cleanups.push(() => handle.close());
  await settle(60);

  // Switch to CTV persona on Pilot -> 403 block appears with "Tạo yêu cầu mẫu (TEST)" & "Về Cổng CTV"
  bootstrapMode = 'pilot_ctv_403';
  const ctvPill = handle.rootEl.querySelector('[data-pilot-persona="ctv"]');
  assert.ok(ctvPill, 'CTV persona pill shown for Founder on Pilot');
  ctvPill.click();
  await settle(80);

  const ctvBlock = handle.rootEl.querySelector('[data-pilot-ctv-persona-block="true"]');
  assert.ok(ctvBlock, 'CTV Pilot block displayed');
  assert.match(ctvBlock.textContent, /CTV Pilot \(TEST\)/);
  const sampleBtn = ctvBlock.querySelector('[data-action="create-pilot-sample-request"]');
  assert.ok(sampleBtn, 'Tạo yêu cầu mẫu (TEST) button rendered on Pilot');
  assert.equal(sampleBtn.textContent, 'Tạo yêu cầu mẫu (TEST)');
  sampleBtn.click();
  await settle(60);
  assert.equal(sampleEvents.length, 1);
  assert.equal(sampleEvents[0].dataEnv, 'pilot');
  assert.equal(sampleEvents[0].isPilotTest, true);
  assert.equal(sampleEvents[0].label, 'TEST');
  assert.equal(ctvBlock.querySelector('[data-pilot-sample-feedback]').hidden, false);

  // Click "Về Cổng CTV" -> persona 'ctv' & env 'pilot' stay preserved in sessionStorage
  ctvBlock.querySelector('[data-action="return-portal-keep-ctv-persona"]').click();
  assert.equal(win.sessionStorage.getItem('tt_ops_pilot_persona'), 'ctv');
  assert.equal(win.sessionStorage.getItem('tt_ops_pilot_env'), 'pilot');
  assert.equal(events.some((e) => e && e.persona === 'ctv' && e.env === 'pilot'), true);

  // Updated per The 20 #8/#13.1: pilot5.js createPilotSampleRequest calls real API via OpsClient and only succeeds after receiving a real server requestId
  assert.equal(pilotMod.isPilotCtvPersonaActive({ dataEnv: 'pilot', persona: 'ctv', isSuperAdmin: true }), true);
  const okSample = await pilotMod.createPilotSampleRequest({
    dataEnv: 'pilot',
    persona: 'ctv',
    isSuperAdmin: true,
    opsClient: {
      async createPilotSampleRequest(payload) {
        return {
          ok: true,
          requestId: 'pilot_req_real_001',
          requestCode: 'TEST-PILOT-001',
          assignedSalesEmail: payload.assignedSalesEmail || '',
          assignedSalesName: payload.assignedSalesName || 'Chờ phân công',
          assignmentStatus: payload.assignmentStatus || 'UNASSIGNED',
          status: 'Mới nhận',
          bellNotified: true
        };
      }
    }
  });
  assert.equal(okSample.ok, true);
  assert.equal(okSample.requestId, 'pilot_req_real_001');
  assert.equal(okSample.record.label, 'TEST');
  assert.equal(okSample.record.dataEnv, 'pilot');
  assert.equal(okSample.record.isPilotTest, true);

  // Live environment: persona cleared/ignored & sample request strictly blocked!
  assert.equal(pilotMod.isPilotCtvPersonaActive({ dataEnv: 'live', persona: 'ctv', isSuperAdmin: true }), false);
  const blockedLive = await pilotMod.createPilotSampleRequest({ dataEnv: 'live', persona: 'ctv', isSuperAdmin: true });
  assert.equal(blockedLive.ok, false);
  assert.equal(blockedLive.blocked, true);
  assert.equal(blockedLive.error, 'PILOT_ONLY_BLOCKED');

  // Opening OpsWorkspaceApp on Live clears any stale persona and hides personaBar & sample button
  bootstrapMode = 'live';
  const liveHandle = await wsMod.openOpsWorkspace({
    initialRoute: 'quick-order',
    doc,
    client: pilotClient,
    actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', name: 'Founder' },
    preloadedBootstrap: {
      ok: true,
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', name: 'Founder' },
      config: { activeDataEnv: 'live', gmailSendMode: 'live' }
    }
  });
  cleanups.push(() => liveHandle.close());
  await settle(60);

  assert.equal(win.sessionStorage.getItem('tt_ops_pilot_persona'), null, 'Live clears stale pilot persona');
  assert.equal(win.sessionStorage.getItem('tt_ops_pilot_env'), null, 'Live clears stale pilot env');
  assert.equal(liveHandle.rootEl.querySelector('[data-ops-pilot-persona-bar]').hidden, true);
  assert.equal(liveHandle.rootEl.querySelector('[data-action="create-pilot-sample-request"]'), null, 'No TEST button on Live');
});
