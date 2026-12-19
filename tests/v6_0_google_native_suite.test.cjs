'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const gasDir = __pWork("RC6", "SOURCE-PRIVATE", "gas");

function loadGoogleNativeEngine(extraSandbox = {}) {
  const code = fs.readFileSync(gasDir + '/GoogleNativeEngine.gs', 'utf8');
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    encodeURIComponent,
    CTV: {
      digest: (s) => crypto.createHash('sha256').update(String(s)).digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', 'unit-test-secret-key-32-chars-minimum').update(d + ':' + v).digest('hex'),
      props: () => ({ getProperty: () => 'unit-test-secret-key-32-chars-minimum', setProperty: () => {} })
    },
    ...extraSandbox
  };
  vm.runInNewContext(code + '\nthis.__EXPORT = CTVNative;', sandbox, { filename: 'GoogleNativeEngine.gs' });
  return sandbox.__EXPORT;
}

test('v6.0 Gate 3.1: Google Sheets API v4 Adapter (Proto3 missing channels, backgroundColorStyle, hiddenRows, links, validation, merges)', () => {
  const CTVNative = loadGoogleNativeEngine();

  // Proto3 color conversions: {} -> #000000, {red:1} -> #ff0000, prefers backgroundColorStyle.rgbColor
  assert.equal(CTVNative.colorToHex_({ backgroundColor: {} }), '#000000');
  assert.equal(CTVNative.colorToHex_({ backgroundColor: { red: 1 } }), '#ff0000');
  assert.equal(
    CTVNative.colorToHex_({
      backgroundColor: { red: 1, green: 1, blue: 1 },
      backgroundColorStyle: { rgbColor: { red: 0.0745, green: 0.2353, blue: 0.1922 } }
    }),
    '#133c31'
  );
  assert.equal(CTVNative.colorToHex_(null), '#ffffff');

  const sheetJson = {
    properties: { sheetId: 194827162, title: 'PQ_RADISSON BLU RESORT 5*', hidden: false, gridProperties: { rowCount: 40, columnCount: 6 } },
    merges: [{ startRowIndex: 10, endRowIndex: 12, startColumnIndex: 0, endColumnIndex: 1 }],
    data: [{
      rowMetadata: [{ hiddenByUser: false }, { hiddenByUser: true }, { hiddenByUser: false }],
      rowData: [
        {
          values: [
            { formattedValue: 'Trạng thái duyệt', effectiveFormat: { textFormat: { bold: true } } },
            {
              formattedValue: 'Đã duyệt',
              dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'Đang sửa' }, { userEnteredValue: 'Đã duyệt' }] } }
            }
          ]
        },
        { values: [{ formattedValue: 'Hidden internal row' }] },
        {
          values: [
            { formattedValue: 'Album ảnh' },
            {
              formattedValue: 'Mở Album',
              hyperlink: 'https://drive.google.com/drive/folders/1HNi6Bxhj9mYGXcXM1oqN8bxmb6vPQjKt',
              textFormatRuns: [{ startIndex: 0, format: { link: { uri: 'https://radissonhotels.com/pq' } } }]
            },
            { formattedValue: '1.800.000', effectiveValue: { numberValue: 1800000 } }
          ]
        }
      ]
    }]
  };

  const adapted = CTVNative.adaptSheetGridToParserInput_(sheetJson, 'SHEET_ID_1', new Map(), new Map());
  assert.equal(adapted.gid, 194827162);
  assert.deepEqual([...adapted.hiddenRows], [2]);
  assert.deepEqual([...adapted.merges], ['A11:A12']);
  assert.equal(adapted.rows[0][0].bold, true);
  assert.deepEqual([...adapted.rows[0][1].validation], ['Đang sửa', 'Đã duyệt']);
  assert.deepEqual([...adapted.rows[2][1].links], [
    'https://drive.google.com/drive/folders/1HNi6Bxhj9mYGXcXM1oqN8bxmb6vPQjKt',
    'https://radissonhotels.com/pq'
  ]);
  assert.equal(adapted.rows[2][2].number, 1800000);
});

test('v6.0 Gate 3.2: IndexedDB CacheStore & PortalSource (per-hotel h avoids purging 310 hotels; meta/stamp hit skips 165KB index; Incognito fallback)', async () => {
  const { createCacheStore } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'CacheStore.js')).href);
  const { PortalSource } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'PortalData.js')).href);

  // Incognito SecurityError simulation -> silently falls back to MemoryCacheStore without throwing
  const blockedIdb = {
    open() { throw Object.assign(new Error('Blocked in Incognito'), { name: 'SecurityError' }); }
  };
  const store = createCacheStore({ idbFactory: blockedIdb });
  await store.put('hotels', { id: 'h1', h: 'aaaa1111', payload: { id: 'h1', programs: [] } });
  assert.equal(store.isMemoryFallback, true);
  const got = await store.get('hotels', 'h1');
  assert.equal(got.h, 'aaaa1111');

  // PortalSource with meta/stamp + per-hotel contentHash
  let indexFetches = 0;
  let hotelFetches = [];
  let currentStampHash = 'idx_hash_v1';
  let h1Hash = 'hash1_v1';
  const h2Hash = 'hash2_v1';

  const mockFirestore = {
    fetchMetaStamp: async () => ({ schemaVersion: 6, indexHash: currentStampHash, hotelCount: 2 }),
    fetchIndex: async () => {
      indexFetches++;
      return {
        revision: currentStampHash,
        indexHash: currentStampHash,
        items: [
          { id: 'h1', hotelName: 'Hotel One', status: 'PUBLISHED', h: h1Hash, mh: 'm1', ms: 'READY' },
          { id: 'h2', hotelName: 'Hotel Two', status: 'PUBLISHED', h: h2Hash, mh: 'm2', ms: 'READY' }
        ]
      };
    },
    fetchHotel: async (_vk, id) => {
      hotelFetches.push(id);
      return {
        revision: currentStampHash,
        product: { id, hotelName: id === 'h1' ? 'Hotel One' : 'Hotel Two', contentHash: id === 'h1' ? h1Hash : h2Hash, programs: [{ id: 'p1', title: 'HD', rates: [] }] }
      };
    }
  };

  const src = new PortalSource({
    endpoint: 'https://script.google.com/macros/s/AKfycby12345678901234567890123456789012/exec',
    firestore: mockFirestore,
    idbCache: store,
    cacheStorage: null
  });
  src.setVaultKey('a'.repeat(64));

  // First load fetches index once, then batchDetail fetches h1 & h2
  await src.catalog();
  assert.equal(indexFetches, 1);
  await src.batchDetail(['h1', 'h2']);
  assert.deepEqual(hotelFetches.sort(), ['h1', 'h2']);

  // Second catalog() with unchanged meta/stamp -> 0 index fetches!
  await src.catalog();
  assert.equal(indexFetches, 1, 'meta/stamp hit MUST skip downloading 165KB meta/index');

  // Now ONLY h1 changes hash; h2 stays identical -> batchDetail(['h1','h2']) MUST fetch ONLY h1!
  currentStampHash = 'idx_hash_v2';
  h1Hash = 'hash1_v2';
  hotelFetches = [];
  await src.catalog();
  assert.equal(indexFetches, 2);
  await src.batchDetail(['h1', 'h2']);
  assert.deepEqual(hotelFetches, ['h1'], 'Changing 1 hotel MUST NOT evict unchanged hotel h2 from IndexedDB!');
});

test('v6.0 Gate 3.3: WebAppApi OCC 409 CONFLICT, Formula Preservation & 2-Tier Payload Guard', () => {
  const apiSrc = fs.readFileSync(gasDir + '/WebAppApi.gs', 'utf8');
  assert.match(apiSrc, /rawBodyLen>2600000/, 'Outer DoS ceiling must be 2.6MB');
  assert.match(apiSrc, /action!=='uploadWebMedia'&&action!=='webManageHotelPhotos'&&rawBodyLen>250000/, 'Non-upload actions must keep 250KB cap');
  assert.match(apiSrc, /status:409,error:'CONFLICT'/, 'OCC mismatch must return HTTP 409 CONFLICT');
  assert.match(apiSrc, /skippedFormulaCells\.push/, 'Formula cells (=...) must be preserved in skippedFormulaCells');
  const apiSrcNoComments = apiSrc.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(apiSrcNoComments, /rng\.setValues\(vals\)/, 'MUST NEVER call rng.setValues(vals) over entire getDataRange()!');
  assert.match(apiSrc, /sh\.getRange\(w\.r,w\.c\)\.setValue\(w\.newAmt\)/, 'Must write only individual non-formula target cells');
});

test('v6.0 Gate 3.4: Safe Tombstone GC 4 Circuit Breakers & Drive v3 Batched BFS 7 mediaStatus states', () => {
  const CTVNative = loadGoogleNativeEngine();

  // Circuit Breaker 1: activeIds < 200 -> BLOCKED
  const active150 = new Set(Array.from({ length: 150 }, (_, i) => 'id_' + i));
  const resLow = CTVNative.evaluateSafeGcPlan_(active150, [...active150, 'orphan_1'], { ok: true, hasAnchorTabs: true }, { manualPurge: false });
  assert.equal(resLow.safe, false);
  assert.equal(resLow.deleteIds.length, 0);

  // Circuit Breaker 2: missing anchor tabs -> BLOCKED
  const active311 = new Set(Array.from({ length: 311 }, (_, i) => 'id_' + i));
  const resAnchor = CTVNative.evaluateSafeGcPlan_(active311, [...active311, 'orphan_1'], { ok: true, hasAnchorTabs: false }, { manualPurge: false });
  assert.equal(resAnchor.safe, false);

  // Circuit Breaker 3: auto mode with >30 orphans -> BLOCKED
  const manyOrphans = [...active311, ...Array.from({ length: 50 }, (_, i) => 'orp_' + i)];
  const resCap = CTVNative.evaluateSafeGcPlan_(active311, manyOrphans, { ok: true, hasAnchorTabs: true }, { manualPurge: false });
  assert.equal(resCap.safe, false);
  assert.equal(resCap.deleteIds.length, 0);

  // Circuit Breaker 4: 24h Tombstone in auto mode
  const now = Date.now();
  const resFirstSeen = CTVNative.evaluateSafeGcPlan_(active311, [...active311, 'orp_a'], { ok: true, hasAnchorTabs: true }, { manualPurge: false, nowMs: now, tombstones: {} });
  assert.equal(resFirstSeen.safe, true);
  assert.equal(resFirstSeen.deleteIds.length, 0, 'First detection must only mark tombstone, NOT delete immediately');
  assert.ok(resFirstSeen.nextTombstones.orp_a === now);

  const resAfter24h = CTVNative.evaluateSafeGcPlan_(active311, [...active311, 'orp_a'], { ok: true, hasAnchorTabs: true }, { manualPurge: false, nowMs: now + 86400001, tombstones: resFirstSeen.nextTombstones });
  assert.equal(resAfter24h.safe, true);
  assert.deepEqual([...resAfter24h.deleteIds], ['orp_a'], 'After 24h tombstone, auto GC deletes safely');

  // Drive v3 Batched BFS classification: 404, 403, EMPTY, NON_IMAGE, and 3-level nested READY
  assert.equal(CTVNative.scanDriveFolderBatchedBfs_('f404', { fetchFn: () => ({ code: 404, text: '' }) }).mediaStatus, 'DRIVE_DEAD_404');
  assert.equal(CTVNative.scanDriveFolderBatchedBfs_('f403', { fetchFn: () => ({ code: 403, text: '' }) }).mediaStatus, 'DRIVE_PRIVATE_403');
  assert.equal(
    CTVNative.scanDriveFolderBatchedBfs_('fEmpty', {
      fetchFn: (u) => u.includes('/files/fEmpty') ? { code: 200, text: JSON.stringify({ id: 'fEmpty', name: 'Photos', mimeType: 'application/vnd.google-apps.folder' }) } : { code: 200, text: JSON.stringify({ files: [] }) }
    }).mediaStatus,
    'DRIVE_EMPTY'
  );
  // 3-level nested subfolder recovery
  const nestedRes = CTVNative.scanDriveFolderBatchedBfs_('root1', {
    fetchFn: (u) => {
      if (u.includes('/files/root1')) return { code: 200, text: JSON.stringify({ id: 'root1', name: 'Root', mimeType: 'application/vnd.google-apps.folder' }) };
      if (u.includes('root1')) return { code: 200, text: JSON.stringify({ files: [{ id: 'sub1', name: 'HÌNH ẢNH PHÒNG', mimeType: 'application/vnd.google-apps.folder', parents: ['root1'] }] }) };
      if (u.includes('sub1')) return { code: 200, text: JSON.stringify({ files: [{ id: 'sub2', name: 'Pool Villa', mimeType: 'application/vnd.google-apps.folder', parents: ['sub1'] }] }) };
      if (u.includes('sub2')) return { code: 200, text: JSON.stringify({ files: [{ id: 'img99', name: 'villa01.jpg', mimeType: 'image/jpeg', parents: ['sub2'], imageMediaMetadata: { width: 1600, height: 1066 } }] }) };
      return { code: 200, text: JSON.stringify({ files: [] }) };
    }
  });
  assert.equal(nestedRes.mediaStatus, 'READY');
  assert.equal(nestedRes.drivePhotos.length, 1);
  assert.equal(nestedRes.drivePhotos[0].group, 'Pool Villa');
  assert.deepEqual([...nestedRes.trackedFolderIds], ['root1', 'sub1', 'sub2']);
});
