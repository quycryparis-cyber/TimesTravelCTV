/**
 * Times Travel CTV v6.8.14 — Universal 1:1 Sheet Sync, Anti-Stale JSON Cache & Edge Index Freshness
 * Verifies:
 *   TC01: Cloudflare Edge /api/catalog-edge?type=index&fresh=1 bypasses stale edge cache (staff fresh bypass) & rev cache-busting works
 *   TC02: PortalSource.catalog() passes stamp.indexHash as rev, evicts stale IDB/RAM hotels on hash/updatedAt/pricingStatus change, and detail() NEVER serves stale JSON when wantH is empty
 *   TC03: CACHE_SCHEMA_VERSION === 9 automatically evicts legacy pre-v6.8.14 IndexedDB hotel cache records
 *   TC04: Universal GAS 1:1 Mirror Fallback (SyncEngine.gs / GoogleNativeEngine.gs / MenuAndTriggers.gs / MergedCode.gs) syntax-valid & handles arbitrary randomized hotels (anti-hardcode, 2 rounds) without dropping sheetMirror or timing out
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');

function loadMod(relPath) {
  return import(pathToFileURL(path.join(REPO_ROOT, relPath)).href);
}

test('TC01: catalog-edge type=index honors fresh=1 bypass and rev cache-busting', () => {
  const edgeSrc = fs.readFileSync(path.join(REPO_ROOT, 'functions/api/catalog-edge.js'), 'utf8');
  const idxBlockMatch = edgeSrc.match(/else if \(type === 'index'\)[\s\S]{0,600}loader: async/);
  assert.ok(idxBlockMatch, 'type === index block must exist');
  assert.match(idxBlockMatch[0], /bypassRead:\s*allowFreshBypass/, 'type=index MUST honor bypassRead: allowFreshBypass');
  assert.match(idxBlockMatch[0], /ttlSec:\s*rev\s*\?\s*3600\s*:\s*30/, 'unversioned index TTL must be <= 30s');
});

test('TC02 & TC03: CACHE_SCHEMA_VERSION >= 9 & PortalSource never serves stale JSON when hash is empty or stamp changed', async () => {
  const cacheMod = await loadMod('src/CacheStore.js');
  const portalMod = await loadMod('src/PortalData.js');

  assert.ok(cacheMod.CACHE_SCHEMA_VERSION >= 9, 'CACHE_SCHEMA_VERSION must be bumped to >= 9 to evict stale client JSON');

  // Legacy schemaVersion 8 record MUST be evicted automatically
  const mem = new cacheMod.MemoryCacheStore();
  await mem.put('hotels', { id: 'h_legacy', h: 'old11111', schemaVersion: 8, payload: { id: 'h_legacy', programs: [] } });
  const evicted = await mem.get('hotels', 'h_legacy');
  assert.equal(evicted, null, 'Legacy schemaVersion 8 hotel JSON must be automatically evicted');

  // PortalSource.catalog() must pass stamp.indexHash as rev AND detail() must NOT serve cached JSON when wantH is empty
  const fetchIndexCalls = [];
  const fetchFullCalls = [];
  const fakeFs = {
    async fetchMetaStamp() {
      return { indexHash: 'hash_new_9999', schemaVersion: 7, hotelCount: 1 };
    },
    async fetchIndex(_vk, opts) {
      fetchIndexCalls.push(opts || {});
      return {
        revision: 'rev-2',
        indexHash: 'hash_new_9999',
        items: [{
          id: 'h_test_sync',
          hotelName: 'Khách sạn Mẫu Ngẫu Nhiên',
          status: 'PUBLISHED',
          pricingStatus: 'CONTACT_SALES',
          h: '', // intentionally empty hash (like legacy CONTACT_SALES items)
          updatedAt: '2026-12-21T05:30:00Z'
        }]
      };
    },
    async fetchHotelFullEdge(id, opts) {
      fetchFullCalls.push({ id, ...opts });
      return {
        ok: true,
        product: {
          id,
          hotelName: 'Khách sạn Mẫu Ngẫu Nhiên',
          pricingStatus: 'READY',
          minPrice: 5600001,
          programs: [{ title: 'Bảng giá chi tiết (Đồng bộ 1:1 từ Sheet)', kind: 'other', prices: [] }],
          sheetMirror: { mv: 2, sp: [{}], blocks: [{ t: 'table', rows: [[{ v: '5.600.001', s: 0 }]] }] }
        }
      };
    }
  };

  const src = new portalMod.PortalSource({
    endpoint: 'https://script.google.com/macros/s/AKfycbz1234567890123456789012345678901234/exec',
    idbCache: mem,
    firestore: fakeFs,
    cacheStorage: null
  });
  src.setVaultKey('a'.repeat(64));

  // Pre-seed warm IDB index (old hash) + stale cached hotel JSON with empty hash
  await mem.put('meta', {
    key: 'index:' + 'a'.repeat(64),
    hash: 'hash_old_0001',
    rev: 'rev-1',
    schemaVersion: cacheMod.CACHE_SCHEMA_VERSION,
    payload: [{ id: 'h_test_sync', hotelName: 'Khách sạn Mẫu Ngẫu Nhiên', status: 'PUBLISHED', pricingStatus: 'CONTACT_SALES', h: '' }]
  });
  await mem.put('hotels', {
    id: 'h_test_sync',
    h: '',
    rev: 'rev-2',
    schemaVersion: cacheMod.CACHE_SCHEMA_VERSION,
    payload: { id: 'h_test_sync', pricingStatus: 'CONTACT_SALES', programs: [{ title: 'Bảng giá (Hỏi Sales)', prices: [] }] }
  });

  await src.catalog();
  assert.equal(fetchIndexCalls[0].rev, 'hash_new_9999', 'catalog() must pass stamp.indexHash as rev to bust Edge cache');

  const det = await src.detail('h_test_sync');
  assert.equal(fetchFullCalls.length, 1, 'detail() MUST fetch fresh when wantH is empty instead of serving stale cached JSON');
  assert.equal(fetchFullCalls[0].fresh, true, 'detail() must pass fresh: true when wantH is empty');
  assert.equal(det.minPrice, 5600001);
});

test('TC04: Universal GAS 1:1 Mirror Fallback works generically on 2 randomized custom-layout hotels + MergedCode.gs syntax clean', () => {
  const gasDir = path.join(REPO_ROOT, '_work/RC6/SOURCE-PRIVATE/gas');
  const mergedPath = path.join(gasDir, 'MergedCode.gs');
  const syncPath = path.join(gasDir, 'SyncEngine.gs');
  const nativePath = path.join(gasDir, 'GoogleNativeEngine.gs');
  const menuPath = path.join(gasDir, 'MenuAndTriggers.gs');

  // Verify 4/4 version 6.8.14 parity
  const ver = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8')).version;
  assert.match(ver, /^6\.8\.(1[4-9]|[2-9]\d)$/);
  assert.ok(fs.readFileSync(path.join(REPO_ROOT, 'assets/pwa.js'), 'utf8').includes(`APP_VERSION='${ver}'`));
  assert.ok(fs.readFileSync(path.join(REPO_ROOT, 'src/utils/lazyVendor.js'), 'utf8').includes(`VENDOR_VER = '${ver}'`));
  assert.ok(fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8').includes(`timestravel-ctv-vendor-v${ver}`));

  // If private GAS folder exists on developer machine, validate syntax + execute buildUniversalMirrorFallback_ on 2 random hotels
  if (fs.existsSync(mergedPath) && fs.existsSync(syncPath)) {
    const mergedCode = fs.readFileSync(mergedPath, 'utf8');
    // Must parse as valid JavaScript (0 syntax errors)
    new vm.Script(mergedCode, { filename: 'MergedCode.gs' });

    const nativeSrc = fs.readFileSync(nativePath, 'utf8');
    assert.ok(nativeSrc.includes('buildUniversalMirrorFallback_'), 'GoogleNativeEngine.gs must use universal 1:1 mirror fallback instead of silent catch');
    const menuSrc = fs.readFileSync(menuPath, 'utf8');
    assert.ok(menuSrc.includes('HARD_BUDGET_MS=150000'), 'MenuAndTriggers.gs must guard timesQuarterHourSync_ with 150s budget');

    // Run SyncEngine.gs inside isolated VM sandbox to verify 2 arbitrary randomized hotels (anti-hardcode)
    const syncSrc = fs.readFileSync(syncPath, 'utf8');
    const sandbox = {
      CTV: {
        hash: (s) => crypto.createHash('sha256').update(String(s)).digest('hex'),
        digest: (s) => crypto.createHash('sha256').update(String(s)).digest('hex'),
        catalogRecord: () => ({}),
        config: () => ({ allCatalog: true }),
        props: () => ({ getProperty: () => null, setProperty: () => {}, deleteProperty: () => {} })
      },
      TimesSheet: { parse: () => { throw new Error('NO_PUBLIC_PRICE'); } },
      console
    };
    vm.createContext(sandbox);
    vm.runInContext(`${syncSrc}\nthis.__CTVSync = CTVSync;`, sandbox);
    const CTVSync = sandbox.__CTVSync;
    assert.equal(typeof CTVSync.buildUniversalMirrorFallback_, 'function');

    for (let round = 1; round <= 2; round++) {
      const randHex = crypto.randomBytes(3).toString('hex').toUpperCase();
      const randGid = String(100000000 + crypto.randomInt(899999999));
      const randPrice = 1500000 + crypto.randomInt(8000000);
      const randAlign = ['l', 'c', 'r'][crypto.randomInt(3)];
      const randHotel = `Resort Ngẫu Nhiên ${randHex} 5*`;
      const fb = CTVSync.buildUniversalMirrorFallback_({
        title: randHotel,
        gid: randGid,
        colWidths: [180, 140, 140],
        catalogRecord: { hotelName: randHotel, area: 'Miền Nam', province: 'Vũng Tàu', stars: 5 },
        rows: [
          [{ text: randHotel, bold: true, align: 'c' }, { text: '', align: 'l' }, { text: '', align: 'l' }],
          [{ text: 'Địa chỉ', bold: true, align: 'l' }, { text: 'Hồ Tràm, Vũng Tàu', align: 'l' }, { text: '', align: 'l' }],
          [{ text: 'Ngày cập nhật', bold: true, align: 'l' }, { text: '21/12/2026', align: 'l' }, { text: '', align: 'l' }],
          [{ text: 'BẢNG GIÁ HỢP ĐỒNG 2027', bold: true, align: 'c', background: '#133c31', fg: '#ffffff' }, { text: '', align: 'l' }, { text: '', align: 'l' }],
          [{ text: 'Hạng phòng', bold: true, align: 'l' }, { text: 'Trong tuần', bold: true, align: 'c' }, { text: 'Cuối tuần', bold: true, align: 'r' }],
          [{ text: `  Deluxe ${randHex}  `, align: randAlign }, { text: String(randPrice), number: randPrice, align: randAlign }, { text: String(randPrice + 500000), number: randPrice + 500000, align: 'r' }]
        ]
      }, randGid, 'NO_PUBLIC_PRICE', null);

      assert.equal(fb.gid, randGid, `Round ${round}: real gid must be preserved`);
      assert.equal(fb.pricingStatus, 'READY', `Round ${round}: sheet with numeric rates must be READY, not CONTACT_SALES`);
      assert.equal(fb.minPrice, randPrice, `Round ${round}: minPrice must extract exact randomized price`);
      assert.ok(fb.sheetMirror && fb.sheetMirror.mv === 2 && fb.sheetMirror.blocks.length > 0, `Round ${round}: full 1:1 sheetMirror must be generated`);
      assert.ok(fb.sheetMirror.sp.some((st) => st.a === randAlign), `Round ${round}: cell alignment '${randAlign}' must be preserved in style palette`);
    }
  }
});

test('TC05 (v6.8.15): Fast-login localStorage JSON cache auto-evicts legacy schema, restores indexHash, detects stamp change & Sheet4 has onChange', async () => {
  const cacheMod = await loadMod('src/CacheStore.js');
  const portalMod = await loadMod('src/PortalData.js');

  const backing = new Map();
  const fakeLs = {
    get length() { return backing.size; },
    key(i) { return [...backing.keys()][i] ?? null; },
    getItem(k) { return backing.has(k) ? backing.get(k) : null; },
    setItem(k, v) { backing.set(k, String(v)); },
    removeItem(k) { backing.delete(k); }
  };
  const ep = 'https://script.google.com/macros/s/AKfycbz1234567890123456789012345678901234/exec';
  const vk = 'b'.repeat(64);
  const src = new portalMod.PortalSource({
    endpoint: ep,
    idbCache: new cacheMod.MemoryCacheStore(),
    firestore: {
      async fetchMetaStamp() { return { indexHash: 'new_hash_8888' }; },
      async fetchIndex() { return { revision: 'r2', indexHash: 'new_hash_8888', items: [] }; }
    },
    cacheStorage: fakeLs
  });
  src.setVaultKey(vk);

  // 1. Legacy fast-login JSON without schemaVersion MUST be rejected & purged
  fakeLs.setItem('tt-ctv-cache-v5:' + ep, JSON.stringify({ rev: 'old-rev', items: [{ id: 'h1', hotelName: 'Old', status: 'PUBLISHED' }] }));
  assert.equal(src.hydrateFromCache(), false, 'Legacy fast-login localStorage JSON without schemaVersion must be evicted');
  assert.equal(fakeLs.getItem('tt-ctv-cache-v5:' + ep), null);

  // 2. Current-schema fast-login JSON hydrates cleanly & restores indexHash so changed() immediately detects remote update!
  fakeLs.setItem('tt-ctv-cache-v5:' + ep, JSON.stringify({
    schemaVersion: cacheMod.CACHE_SCHEMA_VERSION,
    rev: 'r1',
    indexHash: 'old_hash_1111',
    vaultKey: vk,
    items: [{ id: 'h1', hotelName: 'Fresh', status: 'PUBLISHED', h: 'abc12345' }],
    savedAt: Date.now()
  }));
  assert.equal(src.hydrateFromCache(), true);
  assert.equal(src.indexHash, 'old_hash_1111');
  assert.equal(await src.changed(), true, 'changed() must immediately return true when remote stamp.indexHash differs from hydrated fast-login JSON');

  // 3. Sheet4-QuyOm-Standalone.gs & OpsEdgeSheetBridge.gs both support onEdit + onChange
  const gasDir = path.join(REPO_ROOT, '_work/RC6/SOURCE-PRIVATE/gas');
  const s4Path = path.join(gasDir, 'Sheet4-QuyOm-Standalone.gs');
  const bridgePath = path.join(gasDir, 'OpsEdgeSheetBridge.gs');
  if (fs.existsSync(s4Path) && fs.existsSync(bridgePath)) {
    const s4 = fs.readFileSync(s4Path, 'utf8');
    const br = fs.readFileSync(bridgePath, 'utf8');
    new vm.Script(s4, { filename: 'Sheet4-QuyOm-Standalone.gs' });
    new vm.Script(br, { filename: 'OpsEdgeSheetBridge.gs' });
    assert.ok(s4.includes('onAllotmentSheetChange_') && s4.includes('.onChange().create()'), 'Sheet 4 Quỹ Ôm must support onChange trigger');
    assert.ok(s4.includes('notifyEdgeInvalidate'), 'Sheet 4 Quỹ Ôm must invalidate Cloudflare Edge cache');
    assert.ok(br.includes('onBridgeChange') && br.includes('.onChange().create()'), '4 Ops Sheets bridge must support onChange trigger');
  }
});

test('TC06 (v6.8.16): Admin-only 8 Google Sheets Hub card hidden for CTV, renders all 8 sheets for Admin, 0 Emoji/CDN', async () => {
  const mod = await loadMod('src/views/AdminSheetSyncHubCard.js');
  assert.equal(mod.SHEET_SYNC_REGISTRY_V6816.length, 8, 'Must list all 8 Google Sheets');
  assert.equal(mod.canViewAdminSheetHub(null), false);
  assert.equal(mod.canViewAdminSheetHub({ isAdmin: false, isSuperAdmin: false }), false);
  assert.equal(mod.canViewAdminSheetHub({ isAdmin: true }), true);
  assert.equal(mod.canViewAdminSheetHub({ isSuperAdmin: true }), true);

  // Zero Emoji / Zero CDN check on new module
  const srcTxt = fs.readFileSync(path.join(REPO_ROOT, 'src/views/AdminSheetSyncHubCard.js'), 'utf8');
  assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(srcTxt), false, 'Zero Emoji allowed in AdminSheetSyncHubCard.js');
  assert.equal(/cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare/i.test(srcTxt), false, 'Zero external CDN allowed');

  // Verify v6.8.18: all 6 active sheets expose Sheet link, paste status, local .gs path, and step-by-step instructions
  const activeSix = mod.SHEET_SYNC_REGISTRY_V6816.filter((s) => s.no <= 6);
  assert.equal(activeSix.length, 6, 'Must have exactly 6 active synced Google Sheets');
  for (const s of activeSix) {
    assert.ok(s.links.some((l) => /Mở Google Sheet/i.test(l.label) && /^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(l.url)), `Sheet #${s.no} must have direct Google Sheet URL`);
    assert.ok(typeof s.scriptPasteStatus === 'string' && s.scriptPasteStatus.length > 10, `Sheet #${s.no} must describe honest scriptPasteStatus`);
    assert.ok(typeof s.localPath === 'string' && s.localPath.endsWith('.gs'), `Sheet #${s.no} must point to exact local .gs path`);
    assert.ok(Array.isArray(s.steps) && s.steps.length >= 2, `Sheet #${s.no} must list >= 2 clear steps`);
    assert.ok(typeof s.copyCmd === 'string' && s.copyCmd.length > 0, `Sheet #${s.no} must have copyable setup function`);
  }

  // Verify live stats computation dynamically
  const stats = mod.summarizeCatalogSyncHealth(
    [
      { id: 'h1', hotelName: 'KS A', pricingStatus: 'READY', minPrice: 2000000 },
      { id: 'h2', hotelName: 'KS B', pricingStatus: 'CONTACT_SALES', minPrice: null }
    ],
    {
      stamp: { metaStamp: { indexHash: 'abc123', updatedAt: '2026-12-21T06:00:00Z' }, allotmentSync: { ok: false, lastError: 'No access' } },
      index: { indexHash: 'abc123' }
    }
  );
  assert.equal(stats.total, 2);
  assert.equal(stats.ready, 1);
  assert.equal(stats.contactSalesCount, 1);
  assert.equal(stats.hashSynced, true);
  assert.equal(stats.allotmentSync.ok, false);
});
