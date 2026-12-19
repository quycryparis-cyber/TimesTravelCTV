'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('v5.3 SyncEngine: Radisson Blu PQ merged cells (Net/người lớn & >2400 chars) preserved 1:1 while internal NET stays redacted', () => {
  const syncSrc = read('_work/RC6/SOURCE-PRIVATE/gas/SyncEngine.gs');
  const parserSrc = read('_work/RC6/SOURCE-PRIVATE/gas/Parser.gs');
  const cfgSrc = read('_work/RC6/SOURCE-PRIVATE/gas/Config.gs');

  let driveTimestamp = 1797300000000;
  let driveFiles = [
    { getId: () => 'FILE_OLD_00000000001', getMimeType: () => 'image/jpeg', getName: () => 'pool.jpg' }
  ];
  const sandbox = {
    Logger: { log() {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => /SECRET/.test(String(k)) ? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' : null,
        setProperty() {}
      })
    },
    Utilities: {
      computeDigest: () => [1, 2, 3, 4],
      computeHmacSha256Signature: () => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      base64Encode: s => Buffer.from(s).toString('base64')
    },
    DriveApp: {
      getFolderById: () => ({
        getLastUpdated: () => ({ getTime: () => driveTimestamp }),
        getFolders: () => ({ hasNext: () => false }),
        getFiles: () => {
          let i = 0;
          return { hasNext: () => i < driveFiles.length, next: () => driveFiles[i++] };
        }
      })
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  vm.runInContext(`${cfgSrc}\n${parserSrc}\n${syncSrc}\nthis.CTVSync = CTVSync;`, sandbox);

  const galaText = '***BỮA ĂN BẮT BUỘC GIAI ĐOẠN LỄ TẾT:\n1. Bữa tối Giáng Sinh (24.12.2026):\n- VND 2,650,000 Net/người lớn - Bao gồm đồ uống phục vụ không giới hạn\n- Tính phí 50% cho trẻ từ 6 - 8 tuổi';
  const longIncText = '***QUYỀN LỢI BAO GỒM:\n' + Array.from({ length: 65 }, (_, i) => `- Quyền lợi chuẩn resort hạng 5 sao dòng thứ ${i + 1}: ăn sáng tự chọn hàng ngày, đón tiễn sân bay theo lịch trình, sử dụng hồ bơi vô cực và bãi biển riêng.`).join('\n');
  assert.ok(longIncText.length > 3500, 'Fixture must exceed old 2400 char cutoff');

  const albumUrl = 'https://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl';
  const model = {
    metadata: { hotelName: 'RADISSON BLU RESORT PHÚ QUỐC', stars: 5, province: 'Phú Quốc', area: 'Miền Nam', albumUrl },
    approval: { state: 'approved', validated: true },
    programs: [{
      label: 'HỢP ĐỒNG 2026',
      kind: 'contract',
      prices: [{
        columns: [{ column: 'B', rate: true, labels: ['01/09/2026 - 31/12/2026'] }],
        rows: [{
          room: 'Deluxe Garden',
          occupancy: '2 NL',
          rateCells: [{ column: 'B', amount: 1800000, unit: 'VND/room/night', cellStatus: 'PRICE', colLabel: '01/09/2026 - 31/12/2026', period: {} }]
        }]
      }],
      includes: [], offers: [], children: [], surcharges: [], conditions: [],
      slots: {}
    }],
    rawFallback: [
      [{ column: 'A', text: 'HỢP ĐỒNG 2026', bold: true, background: '#114b3c', colspan: 2 }],
      [{ column: 'A', text: 'Hạng phòng', bold: true }, { column: 'B', text: '01/09/2026 - 31/12/2026', bold: true }],
      [{ column: 'A', text: 'Deluxe Garden', bold: false }, { column: 'B', text: '1,800,000', number: 1800000 }],
      [{ column: 'A', text: 'BỮA ĂN BẮT BUỘC', bold: true, background: '#d9ead3', colspan: 2 }],
      [{ column: 'A', text: galaText, colspan: 2 }],
      [{ column: 'A', text: 'BAO GỒM', bold: true, background: '#d9ead3', colspan: 2 }],
      [{ column: 'A', text: longIncText, colspan: 2 }],
      [{ column: 'A', text: 'Giá NET nội bộ chỉ sales xem: 950,000 · Mã Tourkit 887766', colspan: 2 }]
    ]
  };

  const pub1 = sandbox.CTVSync.publicModel(model, '959729455', null);
  const mirrorStr = JSON.stringify(pub1.sheetMirror);
  assert.match(mirrorStr, /2,650,000 Net\/người lớn/, 'Public gala Net price must NOT be wiped');
  assert.match(mirrorStr, /dòng thứ 65/, 'Long BAO GỒM merged cell >2400 chars must NOT be wiped');
  assert.doesNotMatch(mirrorStr, /950,000|Tourkit/, 'Genuine internal NET & Tourkit ID must still be redacted');
  assert.equal(pub1.albumPhotos.length, 1);
  assert.equal(pub1.albumFolderUpdatedMs, driveTimestamp);

  // Upload 1 new photo into SAME Drive folder URL -> folder lastUpdated advances -> must auto-rescan!
  driveTimestamp += 60000;
  driveFiles.push({ getId: () => 'FILE_NEW_00000000002', getMimeType: () => 'image/png', getName: () => 'room.png' });
  const pub2 = sandbox.CTVSync.publicModel(model, '959729455', pub1);
  assert.equal(pub2.albumPhotos.length, 2, 'New Drive photo uploaded to existing album folder must auto-appear without changing albumUrl');
  assert.equal(pub2.albumPhotos[1].id, 'FILE_NEW_00000000002');
});

test('v5.3 Drive Auto-Scan & Weighted Sync Progress: Drive lastUpdated invalidates cache + dynamic weight % recalculates cleanly', () => {
  const syncSrc = read('_work/RC6/SOURCE-PRIVATE/gas/SyncEngine.gs');
  const menuSrc = read('_work/RC6/SOURCE-PRIVATE/gas/MenuAndTriggers.gs');
  const parserSrc = read('_work/RC6/SOURCE-PRIVATE/gas/Parser.gs');
  const cfgSrc = read('_work/RC6/SOURCE-PRIVATE/gas/Config.gs');

  assert.match(syncSrc, /hasFreshFolderMatch=Boolean\(liveFolderUpdatedMs&&prevFolderUpdatedMs&&liveFolderUpdatedMs===prevFolderUpdatedMs\)/);
  assert.match(syncSrc, /function refreshChangedDriveAlbums/);
  assert.match(menuSrc, /refreshChangedDriveAlbums\(25\)/);

  const propsMap = new Map();
  let lastFsProgress = null;
  const sandbox = {
    CTV: {
      config: () => ({ book: 'B1', allCatalog: true }),
      key: (cfg, k) => `${cfg.book}:${k}`,
      props: () => ({
        getProperty: (k) => propsMap.get(k) || null,
        setProperty: (k, v) => propsMap.set(k, String(v)),
        deleteProperty: (k) => propsMap.delete(k)
      })
    },
    CTVFirestore: {
      enabled: () => true,
      pushSyncProgress: (p) => { lastFsProgress = p; return true; }
    },
    SpreadsheetApp: {}
  };
  vm.createContext(sandbox);
  vm.runInContext(menuSrc.slice(0, menuSrc.indexOf('function menuStartFullSync_')), sandbox);

  const cfg = { book: 'B1' };
  // Suppose 10 equal-weight jobs = total 10 -> complete 3 -> exactly 30%
  const initRem = {};
  for (let i = 1; i <= 10; i++) initRem[`g${i}`] = 10;
  let prog = sandbox.saveAndPushSyncProgress_(cfg, { active: true, doneWeight: 0, remaining: initRem, startedAtMs: Date.now() - 30000, lastBatchAtMs: Date.now() - 30000, emaSecPerWeight: 0 });
  assert.equal(prog.estimatedFinishAt, '', 'Must NOT fabricate ETA when doneWeight === 0');
  prog = sandbox.applyBatchToProgress_(cfg, ['g1', 'g2', 'g3']);
  assert.equal(prog.active, true);
  assert.equal(prog.percent, 30);
  assert.ok(prog.secPerWeight > 0 && prog.estimatedFinishAt, 'Must compute real server-measured ETA after batch 1');
  const finishBeforeExtra = Date.parse(prog.estimatedFinishAt);

  // Dynamically insert job X with weight 20 while at 30% -> 30 / (30 + 70 + 20) = 25% & ETA extends accurately!
  const st = sandbox.readSyncProgressState_(cfg);
  st.remaining['g_extra'] = 20;
  prog = sandbox.saveAndPushSyncProgress_(cfg, st);
  assert.equal(prog.totalWeight, 120);
  assert.equal(prog.percent, 25);
  assert.equal(lastFsProgress.percent, 25);
  assert.ok(Date.parse(prog.estimatedFinishAt) > finishBeforeExtra, 'ETA must extend when extra job X is added');

  // Finish remaining -> 100% & active = false
  prog = sandbox.applyBatchToProgress_(cfg, ['g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g10', 'g_extra']);
  assert.equal(prog.percent, 100);
  assert.equal(prog.active, false);
  assert.equal(lastFsProgress.active, false);
});

test('v5.3 SessionState, BenchmarkHub, WebAppApi & Zero Emojis: sessionStorage reload+list scroll preserved, Admin Drive photo editor & clean UI', async () => {
  const ss = read('src/SessionState.js');
  const bh = read('src/views/BenchmarkHub.js');
  const p4 = read('assets/prompt4.js');
  const api = read('_work/RC6/SOURCE-PRIVATE/gas/WebAppApi.gs');
  const html = read('index.html');
  const css = read('assets/prompt4.css');

  assert.match(ss, /sessionStorage/);
  assert.match(ss, /leftScrollTop/);
  assert.doesNotMatch(ss, /return typeof localStorage !== 'undefined' \? localStorage/);

  assert.match(bh, /lastLeftScrollTop = existingLeft\.scrollTop/);
  assert.match(bh, /Sửa ảnh khách sạn/);
  assert.doesNotMatch(bh, /tt-album-link-bar/);
  assert.doesNotMatch(bh, /Xem bộ ảnh \(/);
  assert.match(bh, /openHotelPhotoEditorModal/);

  assert.match(p4, /pollSyncProgress/);
  assert.match(p4, /recordRuntimeError/);
  assert.match(bh, /buildHotelViewContext/);
  assert.match(bh, /Cập nhật:/);
  assert.match(p4, /onManageHotelPhoto/);
  assert.match(p4, /onDetailSettled/);

  // v5.4 sync engine overhaul checks: parallel fetchAll, compact _WEB_SYNC_INDEX, trigger BEFORE batch 1, batchCtx cache
  const fsSync = read('_work/RC6/SOURCE-PRIVATE/gas/FirestoreSync.gs');
  const syncGs = read('_work/RC6/SOURCE-PRIVATE/gas/SyncEngine.gs');
  const menuGs = read('_work/RC6/SOURCE-PRIVATE/gas/MenuAndTriggers.gs');
  assert.match(fsSync, /function patchDocsParallel/);
  assert.match(fsSync, /UrlFetchApp\.fetchAll/);
  assert.match(fsSync, /function getHotelsBatch/);
  assert.match(syncGs, /const syncIndexStage = '_WEB_SYNC_INDEX'/);
  assert.match(syncGs, /function buildBatchContext_/);
  assert.match(syncGs, /timeLimitMs\)\|\|60000/);
  assert.match(menuGs, /function STOP_AND_RESET_SYNC_V54/);
  const trigPos = menuGs.indexOf("ScriptApp.newTrigger('timesContinueBatch_')");
  const firstBatchPos = menuGs.indexOf('first = syncAllTabsBatch({ offset: 0');
  assert.ok(trigPos > 0 && firstBatchPos > trigPos, 'timesContinueBatch_ trigger MUST be created BEFORE running batch 1 to prevent 0% deadlock');

  assert.match(api, /action==='webManageHotelPhotos'/);
  assert.match(api, /setTrashed\(true\)/);

  assert.match(html, /id="tt-sync-progress"/);
  assert.match(html, /id="tt-sp-collapse"/);
  assert.match(html, /id="tt-sp-expand"/);
  assert.match(html, /id="tt-sp-eta"/);
  assert.match(p4, /function formatEtaVi/);
  assert.match(p4, /Đang đo tốc độ đồng bộ/);
  assert.match(p4, /if\(box\)box\.hidden=true;/);
  assert.doesNotMatch(p4, /1\.35/, 'Must not hardcode fabricated 1.35 secPerWeight');
  assert.match(css, /\.tt-photo-mgr-dialog/);
  assert.match(css, /\.tt-sync-progress\.collapsed/);

  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}]/u;
  assert.equal(emojiRx.test(bh), false, 'Zero emojis in BenchmarkHub.js');
  assert.equal(emojiRx.test(read('src/views/AiPhotoHelper.js')), false, 'Zero emojis in AiPhotoHelper.js');

  const merged = read('_work/RC6/SOURCE-PRIVATE/gas/MergedCode.gs');
  new vm.Script(merged, { filename: 'MergedCode.gs' });
});
