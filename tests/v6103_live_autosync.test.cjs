'use strict';

const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));

test('v6.10.3 [1/5]: extractLiveStampSignature & diffLiveStampSignatures detect meta, public, allotment & hidden-tab changes independently', async () => {
  const { extractLiveStampSignature, diffLiveStampSignatures } = await importEsm('src', 'utils', 'LiveAutoSync.js');

  const s0 = extractLiveStampSignature({
    hiddenTabGids: ['111'],
    metaStamp: { indexHash: 'h1', metaUpdatedAt: 1000, hotelCount: 320, updatedAt: '2026-12-26T01:00:00Z' },
    publicStamp: { publicHash: 'pub-1', updatedAt: '2026-12-26T01:00:00Z' },
    allotmentSync: { lastSuccessAt: '2026-12-26T01:00:00Z', fundCount: 12 },
    allotmentVisibility: { f1: { ctvVisible: true, updatedAt: '2026-12-26T01:00:00Z' } }
  });
  assert.equal(s0.hasAny, true);

  // First baseline (prev = null) -> never triggers change
  assert.deepEqual(diffLiveStampSignatures(null, s0), {
    changed: false, metaChanged: false, publicChanged: false, allotChanged: false
  });

  // Identical stamp -> unchanged
  assert.deepEqual(diffLiveStampSignatures(s0, s0), {
    changed: false, metaChanged: false, publicChanged: false, allotChanged: false
  });

  // Only Hotel price changed on Sheet (metaStamp.indexHash bumped)
  const sMeta = extractLiveStampSignature({
    hiddenTabGids: ['111'],
    metaStamp: { indexHash: 'h2', metaUpdatedAt: 2000, hotelCount: 320, updatedAt: '2026-12-26T01:05:00Z' },
    publicStamp: { publicHash: 'pub-1', updatedAt: '2026-12-26T01:00:00Z' },
    allotmentSync: { lastSuccessAt: '2026-12-26T01:00:00Z', fundCount: 12 },
    allotmentVisibility: { f1: { ctvVisible: true, updatedAt: '2026-12-26T01:00:00Z' } }
  });
  assert.deepEqual(diffLiveStampSignatures(s0, sMeta), {
    changed: true, metaChanged: true, publicChanged: false, allotChanged: false
  });

  // Only Landtour/Tickets/Deals changed (publicStamp.publicHash bumped)
  const sPub = extractLiveStampSignature({
    hiddenTabGids: ['111'],
    metaStamp: { indexHash: 'h1', metaUpdatedAt: 1000, hotelCount: 320, updatedAt: '2026-12-26T01:00:00Z' },
    publicStamp: { publicHash: 'pub-2', updatedAt: '2026-12-26T01:06:00Z' },
    allotmentSync: { lastSuccessAt: '2026-12-26T01:00:00Z', fundCount: 12 },
    allotmentVisibility: { f1: { ctvVisible: true, updatedAt: '2026-12-26T01:00:00Z' } }
  });
  assert.deepEqual(diffLiveStampSignatures(s0, sPub), {
    changed: true, metaChanged: false, publicChanged: true, allotChanged: false
  });

  // Only Allotment visibility changed
  const sAllot = extractLiveStampSignature({
    hiddenTabGids: ['111'],
    metaStamp: { indexHash: 'h1', metaUpdatedAt: 1000, hotelCount: 320, updatedAt: '2026-12-26T01:00:00Z' },
    publicStamp: { publicHash: 'pub-1', updatedAt: '2026-12-26T01:00:00Z' },
    allotmentSync: { lastSuccessAt: '2026-12-26T01:00:00Z', fundCount: 12 },
    allotmentVisibility: { f1: { ctvVisible: false, updatedAt: '2026-12-26T01:07:00Z' } }
  });
  assert.deepEqual(diffLiveStampSignatures(s0, sAllot), {
    changed: true, metaChanged: false, publicChanged: false, allotChanged: true
  });
});

test('v6.10.3 [2/5]: isUserActivelyEditing protects open dialogs, focused inputs, Visual Editor & auth-locked gate', async () => {
  const { isUserActivelyEditing } = await importEsm('src', 'utils', 'LiveAutoSync.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  doc.body.innerHTML = '<main><input id="q" type="text"><dialog id="dlg"></dialog></main>';

  // Idle state -> safe to auto-sync
  assert.equal(isUserActivelyEditing(doc), false);

  // Auth gate active -> must defer
  doc.body.classList.add('auth-locked');
  assert.equal(isUserActivelyEditing(doc), true);
  doc.body.classList.remove('auth-locked');

  // Open <dialog open> -> must defer
  const dlg = doc.getElementById('dlg');
  dlg.setAttribute('open', '');
  assert.equal(isUserActivelyEditing(doc), true);
  dlg.removeAttribute('open');
  assert.equal(isUserActivelyEditing(doc), false);

  // Focused input -> must defer
  const inp = doc.getElementById('q');
  inp.focus();
  assert.equal(isUserActivelyEditing(doc), true);
  inp.blur();
  assert.equal(isUserActivelyEditing(doc), false);

  win.close();
});

test('v6.10.3 [3/5]: createLiveAutoSync applies changes immediately when idle and defers + auto-flushes when user finishes editing', async () => {
  const { createLiveAutoSync } = await importEsm('src', 'utils', 'LiveAutoSync.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  doc.body.innerHTML = '<dialog id="quote-dlg"></dialog>';

  let currentStamp = {
    metaStamp: { indexHash: 'idx-1', metaUpdatedAt: 100, hotelCount: 320 },
    publicStamp: { publicHash: 'pub-1', updatedAt: '2026-12-26T01:00:00Z' }
  };
  let clock = 10_000;
  let editing = false;
  const applied = [];
  let deferredCount = 0;

  const ctrl = createLiveAutoSync({
    fetchStamp: async () => currentStamp,
    onApplyUpdate: async (diff) => { applied.push(diff); },
    onDeferredNotice: () => { deferredCount++; },
    isEditing: () => editing,
    doc,
    win,
    now: () => clock,
    pollIntervalMs: 60_000,
    resumeMinGapMs: 4_000,
    deferRetryMs: 60_000
  });
  ctrl.start();

  try {
    // 1. First poll sets baseline -> 0 apply
    const r0 = await ctrl.checkNow({ reason: 'init' });
    assert.equal(r0.reason, 'baseline_set');
    assert.equal(applied.length, 0);

    // 2. Sheet price edited while user is idle -> applied immediately without reload!
    clock += 15_000;
    currentStamp = {
      metaStamp: { indexHash: 'idx-2', metaUpdatedAt: 200, hotelCount: 320 },
      publicStamp: { publicHash: 'pub-1', updatedAt: '2026-12-26T01:00:00Z' }
    };
    const r1 = await ctrl.checkNow({ reason: 'poll' });
    assert.equal(r1.applied, true);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].metaChanged, true);
    assert.equal(applied[0].publicChanged, false);

    // 3. Sheet landtour edited WHILE user is typing/in modal -> deferred cleanly, NOT interrupting user
    editing = true;
    clock += 15_000;
    currentStamp = {
      metaStamp: { indexHash: 'idx-2', metaUpdatedAt: 200, hotelCount: 320 },
      publicStamp: { publicHash: 'pub-2', updatedAt: '2026-12-26T01:05:00Z' }
    };
    const r2 = await ctrl.checkNow({ reason: 'poll' });
    assert.equal(r2.deferred, true);
    assert.equal(deferredCount, 1);
    assert.equal(applied.length, 1, 'Must NOT redraw while user is editing');

    // 4. User finishes editing -> flushPendingIfSafe applies queued diff automatically
    editing = false;
    const flushed = await ctrl.flushPendingIfSafe();
    assert.equal(flushed, true);
    assert.equal(applied.length, 2);
    assert.equal(applied[1].publicChanged, true);
    assert.equal(ctrl.getState().pendingDiff, null);
  } finally {
    ctrl.stop();
    win.close();
  }
});

test('v6.10.3 [4/5]: createLiveAutoSync debounces rapid tab-return checks (< 4s) and checks immediately after >= 4s away', async () => {
  const { createLiveAutoSync } = await importEsm('src', 'utils', 'LiveAutoSync.js');
  let fetchCount = 0;
  let clock = 50_000;

  const ctrl = createLiveAutoSync({
    fetchStamp: async () => {
      fetchCount++;
      return { metaStamp: { indexHash: 'same', metaUpdatedAt: 100 } };
    },
    onApplyUpdate: async () => {},
    isEditing: () => false,
    doc: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    win: { addEventListener() {}, removeEventListener() {} },
    now: () => clock,
    pollIntervalMs: 60_000,
    resumeMinGapMs: 4_000
  });
  ctrl.start();

  try {
    await ctrl.checkNow({ reason: 'init' });
    assert.equal(fetchCount, 1);

    // Rapid resume after 1s -> debounced (0 network call)
    clock += 1_000;
    const deb = await ctrl.checkNow({ reason: 'resume' });
    assert.equal(deb.reason, 'debounced');
    assert.equal(fetchCount, 1);

    // Return from Google Sheet after 5s -> immediate Edge stamp check!
    clock += 5_000;
    const ok = await ctrl.checkNow({ reason: 'resume' });
    assert.equal(ok.checked, true);
    assert.equal(fetchCount, 2);
  } finally {
    ctrl.stop();
  }
});

test('v6.10.3 [5/5]: prompt4.js wires LiveAutoSync, sw.js caches LiveAutoSync.js (0 Ops), and all 6 PWA version files match', () => {
  const p4 = fs.readFileSync(resolveRepo('assets', 'prompt4.js'), 'utf8');
  assert.ok(p4.includes("from '../src/utils/LiveAutoSync.js'"));
  assert.ok(p4.includes('createLiveAutoSync('));
  assert.ok(p4.includes('liveAutoSync.start()'));
  assert.ok(!p4.includes('setInterval(()=>{if(document.visibilityState===\'visible\')refresh(false,{background:true});},180000);'), 'Legacy 3-min dead poll must be replaced by LiveAutoSync');

  const sw = fs.readFileSync(resolveRepo('sw.js'), 'utf8');
  assert.ok(sw.includes("'./src/utils/LiveAutoSync.js'"), 'sw.js must precache LiveAutoSync.js');
  assert.doesNotMatch(sw, /src\/views\/ops\//, 'Zero Ops views allowed in public sw.js precache URLS');

  const ver = JSON.parse(fs.readFileSync(resolveRepo('version.json'), 'utf8')).version;
  assert.match(ver, /^6\.10\.\d+$/);
  assert.ok(sw.includes(`timestravel-ctv-vendor-v${ver}`));
  assert.ok(sw.includes(`'v${ver}'`));
  assert.ok(fs.readFileSync(resolveRepo('assets', 'pwa.js'), 'utf8').includes(`APP_VERSION='${ver}'`));
  assert.ok(fs.readFileSync(resolveRepo('src', 'utils', 'lazyVendor.js'), 'utf8').includes(`VENDOR_VER = '${ver}'`));
  assert.ok(fs.readFileSync(resolveRepo('index.html'), 'utf8').includes(`?v=v${ver}`));
  assert.ok(fs.readFileSync(resolveRepo('catalog.html'), 'utf8').includes(`?v=v${ver}`));
});
