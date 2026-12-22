'use strict';
const { resolveWork: __pWork } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vm = require('node:vm');

function loadMergedGasEnv(overrides = {}) {
  const mergedPath = __pWork('RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs');
  const src = fs.readFileSync(mergedPath, 'utf8');
  const script = new vm.Script(src, { filename: 'MergedCode.gs' });

  const TEST_BOOK_ID = 'BOOK_TEST_V6822_1234567890';
  const propsStore = new Map(Object.entries({
    CTV_SECRET: '0123456789abcdef0123456789abcdef',
    CTV_MODE: 'FULL_COPY',
    CTV_QA_BOOK: TEST_BOOK_ID,
    CTV_BOOK: TEST_BOOK_ID,
    CTV_PRODUCTION_BOOK: 'PROD_BOOK_SAFE_123456789012',
    CTV_ALLOWLIST: 'ALL_CATALOG',
    CTV_APPROVE_ALL_COPY: 'YES',
    CTV_FS_PROJECT_ID: 'timestravelctv',
    CTV_FS_VAULT_KEY: 'vault_key_test_v6822',
    ...(overrides.props || {})
  }));
  const docPropsStore = new Map();
  const docCacheStore = new Map();
  const scriptCacheStore = new Map();
  const triggers = Array.isArray(overrides.initialTriggers) ? overrides.initialTriggers.slice() : [];
  let triggerSeq = 100;
  let scriptLockHeld = false;
  let docLockHeld = false;
  const sleepCalls = [];
  const menuItems = [];
  const alertCalls = [];
  const fetchCalls = [];

  function makeTriggerRecord(fnName, meta = {}) {
    return {
      _id: 'trg_' + (++triggerSeq),
      _fn: fnName,
      _type: meta.type || 'CLOCK',
      _meta: meta,
      getUniqueId() { return this._id; },
      getHandlerFunction() { return this._fn; },
      getEventType() { return this._type; }
    };
  }

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest(_alg, val) {
        return [...crypto.createHash('sha256').update(String(val), 'utf8').digest()];
      },
      computeHmacSha256Signature(val, sec) {
        return [...crypto.createHmac('sha256', String(sec)).update(String(val), 'utf8').digest()];
      },
      formatDate(d) {
        return new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      },
      getUuid() {
        return 'uuid-test-v6822';
      },
      sleep(ms) {
        sleepCalls.push(ms);
      }
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
        setProperty: (k, v) => { propsStore.set(k, String(v)); },
        setProperties: (obj) => { for (const [k, v] of Object.entries(obj || {})) propsStore.set(k, String(v)); },
        deleteProperty: (k) => { propsStore.delete(k); },
        getProperties: () => Object.fromEntries(propsStore.entries())
      }),
      getDocumentProperties: () => ({
        getProperty: (k) => (docPropsStore.has(k) ? docPropsStore.get(k) : null),
        setProperty: (k, v) => { docPropsStore.set(k, String(v)); },
        deleteProperty: (k) => { docPropsStore.delete(k); }
      })
    },
    CacheService: {
      getDocumentCache: () => ({
        get: (k) => (docCacheStore.has(k) ? docCacheStore.get(k) : null),
        put: (k, v) => { docCacheStore.set(k, String(v)); },
        remove: (k) => { docCacheStore.delete(k); }
      }),
      getScriptCache: () => ({
        get: (k) => (scriptCacheStore.has(k) ? scriptCacheStore.get(k) : null),
        put: (k, v) => { scriptCacheStore.set(k, String(v)); },
        remove: (k) => { scriptCacheStore.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({
        tryLock(waitMs) {
          if (scriptLockHeld) return false;
          if (overrides.forceScriptLockBusy) return false;
          scriptLockHeld = true;
          return true;
        },
        releaseLock() { scriptLockHeld = false; }
      }),
      getDocumentLock: () => ({
        tryLock() {
          if (docLockHeld) return false;
          docLockHeld = true;
          return true;
        },
        releaseLock() { docLockHeld = false; }
      })
    },
    ScriptApp: {
      getOAuthToken: () => 'fake-oauth-token',
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => {
        const idx = triggers.findIndex((x) => x.getUniqueId() === t.getUniqueId());
        if (idx >= 0) triggers.splice(idx, 1);
      },
      newTrigger: (fnName) => ({
        forSpreadsheet(ssOrId) {
          return {
            onEdit() { return { create() { const rec = makeTriggerRecord(fnName, { type: 'ON_EDIT', target: ssOrId }); triggers.push(rec); return rec; } }; },
            onChange() { return { create() { const rec = makeTriggerRecord(fnName, { type: 'ON_CHANGE', target: ssOrId }); triggers.push(rec); return rec; } }; }
          };
        },
        timeBased() {
          const meta = { type: 'CLOCK' };
          const builder = {
            everyHours(h) { meta.everyHours = h; return builder; },
            everyDays(d) { meta.everyDays = d; return builder; },
            atHour(h) { meta.atHour = h; return builder; },
            everyMinutes(m) { meta.everyMinutes = m; return builder; },
            after(ms) { meta.after = ms; return builder; },
            create() { const rec = makeTriggerRecord(fnName, meta); triggers.push(rec); return rec; }
          };
          return builder;
        }
      })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => overrides.activeSpreadsheet || null,
      openById: () => overrides.activeSpreadsheet || null,
      flush: () => {},
      getUi: () => ({
        ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' },
        Button: { OK: 'OK', YES: 'YES' },
        alert: (...args) => { alertCalls.push(args); return 'OK'; },
        createMenu: (title) => {
          const m = {
            addItem(label, fnName) { menuItems.push({ menu: title, label, fnName }); return m; },
            addSeparator() { return m; },
            addToUi() { return m; }
          };
          return m;
        }
      })
    },
    DriveApp: {
      getFoldersByName: () => ({
        hasNext: () => true,
        next: () => ({ getId: () => 'folder_media_test', setSharing: () => {} })
      }),
      createFolder: () => ({ getId: () => 'folder_media_test', setSharing: () => {} })
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        if (typeof overrides.onFetch === 'function') return overrides.onFetch(url, opts);
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            spreadsheetId: TEST_BOOK_ID,
            sheets: [
              { properties: { sheetId: 1, title: 'DANH MỤC KS TOÀN QUỐC', hidden: false, gridProperties: { rowCount: 50, columnCount: 15 } } },
              { properties: { sheetId: 2, title: 'THÔNG TIN LIÊN HỆ', hidden: false, gridProperties: { rowCount: 30, columnCount: 10 } } },
              { properties: { sheetId: 101, title: 'ĐN_TEST HOTEL 5*', hidden: false, gridProperties: { rowCount: 50, columnCount: 8 } } }
            ]
          })
        };
      }
    },
    Logger: { log: () => {} }
  };

  const ctx = vm.createContext(sandbox);
  script.runInContext(ctx);

  return {
    src,
    ctx,
    propsStore,
    docCacheStore,
    triggers,
    sleepCalls,
    menuItems,
    alertCalls,
    fetchCalls,
    setScriptLockBusy: (v) => { overrides.forceScriptLockBusy = v; },
    makeTriggerRecord,
    TimesSheet: vm.runInContext('TimesSheet', ctx),
    CTVSync: vm.runInContext('CTVSync', ctx),
    CTVNative: vm.runInContext('CTVNative', ctx),
    GAS_SCRIPT_VERSION: vm.runInContext('GAS_SCRIPT_VERSION', ctx),
    GAS_TRIGGER_VERSION_SUFFIX_: vm.runInContext('GAS_TRIGGER_VERSION_SUFFIX_', ctx),
    stripHiddenRowsAndProjectMerges_: vm.runInContext('stripHiddenRowsAndProjectMerges_', ctx)
  };
}

function makeCell(text = '', extra = {}) {
  return {
    text: String(text ?? ''),
    number: typeof extra.number === 'number' ? extra.number : null,
    links: extra.links || [],
    bold: Boolean(extra.bold),
    italic: Boolean(extra.italic),
    fontSize: extra.fontSize || 10,
    fontFamily: extra.fontFamily || null,
    background: extra.background || null,
    fg: extra.fg || null,
    align: extra.align || null,
    valign: extra.valign || null,
    wrapStrategy: extra.wrapStrategy || '',
    borders: extra.borders || 0,
    validation: extra.validation
  };
}

function makeRow(vals, minCols = 6) {
  const row = [];
  for (let i = 0; i < Math.max(minCols, vals.length); i++) {
    const v = vals[i];
    if (v && typeof v === 'object' && 'text' in v) row.push(makeCell(v.text, v));
    else if (typeof v === 'number') row.push(makeCell(v.toLocaleString('vi-VN'), { number: v }));
    else row.push(makeCell(v ?? ''));
  }
  return row;
}

function apiCell(text, num = null, extra = {}) {
  const c = {
    formattedValue: String(text ?? ''),
    effectiveFormat: {
      textFormat: { bold: Boolean(extra.bold), fontSize: 10 },
      backgroundColor: extra.bg || { red: 1, green: 1, blue: 1 }
    }
  };
  if (typeof num === 'number') c.effectiveValue = { numberValue: num };
  if (extra.validation) {
    c.dataValidation = {
      condition: {
        type: 'ONE_OF_LIST',
        values: extra.validation.map((v) => ({ userEnteredValue: v }))
      }
    };
  }
  return c;
}

function apiRow(cells, minCols = 6) {
  const values = [];
  for (let i = 0; i < Math.max(minCols, cells.length); i++) {
    const x = cells[i];
    if (x && typeof x === 'object' && 'formattedValue' in x) values.push(x);
    else if (typeof x === 'number') values.push(apiCell(x.toLocaleString('vi-VN'), x));
    else values.push(apiCell(x ?? ''));
  }
  return { values };
}

function buildApiHotelSheetJson({ hiddenByUserRows = [], hiddenByFilterRows = [], collapsedRowGroups = [], filterViews = [] } = {}) {
  const rows = [
    apiRow(['KHÁCH SẠN TEST ẨN DÒNG ĐÀ NẴNG', '', '', '', 'Trạng thái duyệt', apiCell('Đã duyệt', null, { validation: ['Đang sửa', 'Đã duyệt'] })]),
    apiRow(['', '★★★★★']),
    apiRow(['DANH MỤC KHÁCH SẠN', 'Địa chỉ: 123 Võ Nguyên Giáp, Đà Nẵng']),
    apiRow(['', 'Hotline: 0236 123 456']),
    apiRow(['', 'Website: https://example-hotel.vn']),
    apiRow(['Album ảnh', 'https://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl']),
    apiRow(['Thời gian đặt', '01/01/2026 - 31/12/2026']),
    apiRow(['Thời gian lưu trú', '01/01/2026 - 31/12/2026']),
    apiRow(['Ngày cập nhật', '22/12/2026']),
    apiRow(['', '']),
    apiRow([apiCell('CHƯƠNG TRÌNH GIÁ HỢP ĐỒNG 2026', null, { bold: true })]), // row 11
    apiRow([apiCell('HẠNG PHÒNG', null, { bold: true }), apiCell('Số khách', null, { bold: true }), apiCell('01/01/2026 - 31/12/2026', null, { bold: true })]), // row 12
    apiRow(['Standard Hidden Lowest', '2 NL', 1200000]), // row 13 (lowest price -> hidden!)
    apiRow(['Deluxe Ocean Visible', '2 NL', 2100000]),   // row 14 (visible)
    apiRow(['Suite Panorama Visible', '2 NL', 3400000]), // row 15 (visible)
    apiRow(['']),                                         // row 16
    apiRow([apiCell('GHI CHÚ', null, { bold: true })]),  // row 17
    apiRow(['Ghi chú ẩn tuyệt mật 15/06/2026 không được lộ lên web']), // row 18 (hidden note!)
    apiRow(['Ghi chú công khai: Giá đã bao gồm ăn sáng buffet hàng ngày.']) // row 19 (visible note)
  ];
  const uSet = new Set(hiddenByUserRows);
  const fSet = new Set(hiddenByFilterRows);
  const rowMetadata = rows.map((_, idx) => ({
    hiddenByUser: uSet.has(idx + 1),
    hiddenByFilter: fSet.has(idx + 1)
  }));
  return {
    properties: { sheetId: 777001, title: 'ĐN_TEST HOTEL 5*', hidden: false, gridProperties: { rowCount: rows.length, columnCount: 6 } },
    merges: [],
    rowGroups: collapsedRowGroups,
    filterViews,
    data: [{
      columnMetadata: Array.from({ length: 6 }, () => ({ pixelSize: 120 })),
      rowMetadata,
      rowData: rows
    }]
  };
}

test('TC01: MergedCode.gs syntax-valid, Rule #9 @version v6.8.22 & clean _v6_8_22 trigger registration (both clusters)', () => {
  const fakeSheet = { getName: () => 'ĐN_TEST HOTEL 5*', getSheetId: () => 101, isSheetHidden: () => false };
  const fakeSs = {
    getId: () => 'BOOK_TEST_V6822_1234567890',
    getSheets: () => [fakeSheet],
    getSheetByName: () => null,
    getActiveSheet: () => fakeSheet
  };
  const env = loadMergedGasEnv({
    activeSpreadsheet: fakeSs,
    initialTriggers: [
      { _id: 'old_1', _fn: 'timesInstallableOnEdit_', getUniqueId() { return this._id; }, getHandlerFunction() { return this._fn; }, getEventType() { return 'ON_EDIT'; } },
      { _id: 'old_2', _fn: 'timesInstallableOnEdit_v6_8_21', getUniqueId() { return this._id; }, getHandlerFunction() { return this._fn; }, getEventType() { return 'ON_EDIT'; } },
      { _id: 'old_3', _fn: 'timesInstallableOnChange_v6_8_21', getUniqueId() { return this._id; }, getHandlerFunction() { return this._fn; }, getEventType() { return 'ON_CHANGE'; } },
      { _id: 'old_4', _fn: 'timesQuarterHourSync_', getUniqueId() { return this._id; }, getHandlerFunction() { return this._fn; }, getEventType() { return 'CLOCK'; } },
      { _id: 'old_5', _fn: 'TT_AUTO_ON_EDIT', getUniqueId() { return this._id; }, getHandlerFunction() { return this._fn; }, getEventType() { return 'ON_EDIT'; } },
      { _id: 'old_6', _fn: 'TT_AUTO_ON_CHANGE', getUniqueId() { return this._id; }, getHandlerFunction() { return this._fn; }, getEventType() { return 'ON_CHANGE'; } },
      { _id: 'old_7', _fn: 'TT_SAFETY_REFRESH', getUniqueId() { return this._id; }, getHandlerFunction() { return this._fn; }, getEventType() { return 'CLOCK'; } }
    ]
  });

  // Header & constants
  assert.match(env.src, /@version\s+v6\.8\.22/);
  assert.match(env.src, /@updatedAt\s+2026-12-22/);
  assert.equal(env.GAS_SCRIPT_VERSION, 'v6.8.22');
  assert.equal(env.GAS_TRIGGER_VERSION_SUFFIX_, '_v6_8_22');

  // FIELDS_GRID & FIELDS_HIDDEN_SIG check (hiddenByUser, hiddenByFilter, rowGroups.collapsed; ZERO filterViews)
  assert.ok(env.CTVNative.FIELDS_GRID.includes('rowMetadata(hiddenByUser,hiddenByFilter)'), 'FIELDS_GRID must include hiddenByUser and hiddenByFilter');
  assert.ok(env.CTVNative.FIELDS_GRID.includes('rowGroups(range(startIndex,endIndex),collapsed)'), 'FIELDS_GRID must include collapsed rowGroups');
  assert.equal(/filterViews/i.test(env.CTVNative.FIELDS_GRID), false, 'FIELDS_GRID must NEVER request personal filterViews');
  assert.ok(env.CTVNative.FIELDS_HIDDEN_SIG.includes('rowMetadata(hiddenByUser,hiddenByFilter)'));
  assert.ok(env.CTVNative.FIELDS_HIDDEN_SIG.includes('rowGroups(range(startIndex,endIndex),collapsed)'));
  assert.equal(/filterViews/i.test(env.CTVNative.FIELDS_HIDDEN_SIG), false);

  // All _v6_8_22 wrappers + backward-compat _v6_8_21 wrappers exist
  for (const fn of [
    'timesInstallableOnEdit_v6_8_22',
    'timesInstallableOnChange_v6_8_22',
    'timesMiddayHotelReconcile_v6_8_22',
    'timesNightlyHotelReconcile_v6_8_22',
    'TT_AUTO_ON_EDIT_v6_8_22',
    'TT_AUTO_ON_CHANGE_v6_8_22',
    'TT_SAFETY_REFRESH_v6_8_22',
    'timesInstallableOnEdit_v6_8_21',
    'timesInstallableOnChange_v6_8_21'
  ]) {
    assert.equal(typeof vm.runInContext(fn, env.ctx), 'function', `Wrapper ${fn} must exist`);
  }

  // Run setupPhase1InitAndAuth_() -> removes all legacy/v6_8_21 CTV triggers & installs _v6_8_22 triggers
  const res = env.CTVNative.setupPhase1InitAndAuth_();
  assert.equal(res.ok, true);
  assert.equal(res.version, 'v6.8.22');
  const installedAfterPhase1 = env.triggers.map((t) => t.getHandlerFunction());
  assert.ok(installedAfterPhase1.includes('timesInstallableOnEdit_v6_8_22'));
  assert.ok(installedAfterPhase1.includes('timesInstallableOnChange_v6_8_22'));
  assert.ok(installedAfterPhase1.includes('timesMiddayHotelReconcile_v6_8_22'));
  assert.ok(installedAfterPhase1.includes('timesNightlyHotelReconcile_v6_8_22'));
  assert.equal(installedAfterPhase1.some((f) => /_v6_8_21$|timesInstallableOnEdit_$|timesQuarterHourSync_/.test(f)), false, 'Old CTV triggers must be purged');

  // Run SETUP_AUTO_CATALOG(true) -> purges legacy TT_* triggers and installs _v6_8_22 catalog triggers without touching CTV triggers
  vm.runInContext('TT_REBUILD_CATALOG = function(){ return []; }; SETUP_AUTO_CATALOG(true);', env.ctx);
  const allInstalled = env.triggers.map((t) => t.getHandlerFunction()).sort();
  assert.deepEqual(allInstalled, [
    'TT_AUTO_ON_CHANGE_v6_8_22',
    'TT_AUTO_ON_EDIT_v6_8_22',
    'TT_SAFETY_REFRESH_v6_8_22',
    'timesInstallableOnChange_v6_8_22',
    'timesInstallableOnEdit_v6_8_22',
    'timesMiddayHotelReconcile_v6_8_22',
    'timesNightlyHotelReconcile_v6_8_22'
  ]);
});

test('TC02: Hidden lowest-price row + hidden note (manual, Basic Filter, collapsed Row Group) -> 0% leakage in parse() & sheetMirror & minPrice; Filter View ignored; unhide recovers 100%', () => {
  const env = loadMergedGasEnv();

  const modes = [
    { name: 'hiddenByUser', cfg: { hiddenByUserRows: [13, 18] } },
    { name: 'hiddenByFilter (Basic Filter)', cfg: { hiddenByFilterRows: [13, 18] } },
    {
      name: 'collapsed rowGroups',
      cfg: {
        collapsedRowGroups: [
          { range: { startIndex: 12, endIndex: 13 }, collapsed: true }, // 1-based row 13
          { range: { startIndex: 17, endIndex: 18 }, collapsed: true }  // 1-based row 18
        ]
      }
    }
  ];

  for (const mode of modes) {
    const sheetJson = buildApiHotelSheetJson({
      ...mode.cfg,
      filterViews: [{ title: 'Personal Sales Filter', filterSpecs: [{ columnIndex: 0, filterCriteria: { hiddenValues: ['Deluxe Ocean Visible'] } }] }]
    });
    const adapted = env.CTVNative.adaptSheetGridToParserInput_(sheetJson, 'BOOK_TEST_V6822_1234567890', null, null);
    assert.deepEqual(Array.from(adapted.hiddenRows), [13, 18], `${mode.name}: hiddenRows must be [13, 18]`);
    assert.equal(adapted.hiddenSig, '13,18', `${mode.name}: hiddenSig must be '13,18'`);
    assert.equal(adapted.hiddenRowsStripped, true);

    const model = env.TimesSheet.parse(adapted);
    const clean = env.CTVSync.publicModel(model, '777001', null, { skipDriveExtraction: true });
    const dump = JSON.stringify(clean);

    assert.equal(dump.includes('Standard Hidden Lowest'), false, `${mode.name}: hidden room must NOT leak anywhere`);
    assert.equal(dump.includes('1200000'), false, `${mode.name}: hidden lowest price numeric must NOT leak`);
    assert.equal(dump.includes('1.200.000'), false, `${mode.name}: hidden lowest price formatted must NOT leak in sheetMirror`);
    assert.equal(dump.includes('Ghi chú ẩn tuyệt mật'), false, `${mode.name}: hidden note must NOT leak anywhere`);

    // Visible rows & personal Filter View immunity
    assert.ok(dump.includes('Deluxe Ocean Visible'), `${mode.name}: personal filterViews must NOT hide visible rooms`);
    assert.ok(dump.includes('Ghi chú công khai'), `${mode.name}: visible note must remain`);
    assert.equal(env.CTVSync.minPriceOf(clean), 2100000, `${mode.name}: minPrice must jump to next visible lowest price (2.100.000)`);
  }

  // Unhide all rows -> 100% recovery
  const unhiddenJson = buildApiHotelSheetJson({ hiddenByUserRows: [], hiddenByFilterRows: [], collapsedRowGroups: [] });
  const unhiddenAdapted = env.CTVNative.adaptSheetGridToParserInput_(unhiddenJson, 'BOOK_TEST_V6822_1234567890', null, null);
  assert.deepEqual(Array.from(unhiddenAdapted.hiddenRows), []);
  assert.equal(unhiddenAdapted.hiddenSig, '');
  const unhiddenClean = env.CTVSync.publicModel(env.TimesSheet.parse(unhiddenAdapted), '777001', null, { skipDriveExtraction: true });
  const unhiddenDump = JSON.stringify(unhiddenClean);
  assert.ok(unhiddenDump.includes('Standard Hidden Lowest'), 'Unhidden room must recover 100%');
  assert.ok(unhiddenDump.includes('Ghi chú ẩn tuyệt mật'), 'Unhidden note must recover 100%');
  assert.equal(env.CTVSync.minPriceOf(unhiddenClean), 1200000, 'Unhidden minPrice must recover to 1.200.000');
});

test('TC03: stripHiddenRowsAndProjectMerges_ shrinks normal merges accurately & enforces strict 5-Gate AND on transposed tables vs hidden date notes', () => {
  const env = loadMergedGasEnv();

  // Case A: Normal table vertical merge A13:A16 -> row 13 visible, rows 14-15 hidden, row 16 visible -> rowspan shrinks 4 -> 2
  const normalRows = Array.from({ length: 18 }, () => makeRow([], 5));
  normalRows[12] = makeRow(['Ocean Group', 'Room A', 2000000]);
  normalRows[13] = makeRow(['', 'Room B (hidden)', 1500000]);
  normalRows[14] = makeRow(['', 'Room C (hidden)', 1600000]);
  normalRows[15] = makeRow(['', 'Room D', 2500000]);
  const resNormal = env.stripHiddenRowsAndProjectMerges_(normalRows, ['A13:A16'], [14, 15]);
  assert.deepEqual(Array.from(resNormal.merges), ['A13:A14'], 'Vertical merge spanning 2 hidden inner rows must shrink cleanly from A13:A16 to A13:A14');
  const gridNormal = env.TimesSheet.rawGrid(resNormal.rows, resNormal.merges);
  const anchorCell = gridNormal[12].find((c) => c.c === 0);
  assert.equal(anchorCell.rowspan, 2, 'Projected rawGrid rowspan must equal 2');
  assert.equal(JSON.stringify(gridNormal).includes('hidden'), false);

  // Case B: Transposed table (Wyndham Grand / VinHolidays PQ) — 5-Gate AND preserves Col A period when 1st room row is hidden,
  // while blocking hidden note row containing dates from leaking!
  const transRows = [
    makeRow(['VINHOLIDAYS FIESTA PHÚ QUỐC', '', '', '', 'Trạng thái duyệt', makeCell('Đã duyệt', { validation: ['Đang sửa', 'Đã duyệt'] })]),
    makeRow(['', '★★★★']),
    makeRow(['DANH MỤC KHÁCH SẠN', 'Địa chỉ: Bãi Dài, Phú Quốc']),
    makeRow(['', 'Hotline: 0297 123 456']),
    makeRow(['', 'Website: https://vinpearl.com']),
    makeRow(['Album ảnh', 'https://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl']),
    makeRow(['Thời gian đặt', '01/01/2026 - 31/12/2026']),
    makeRow(['Thời gian lưu trú', '01/01/2026 - 31/12/2026']),
    makeRow(['Ngày cập nhật', '22/12/2026']),
    makeRow(['']),
    makeRow([makeCell('CHƯƠNG TRÌNH COMMIT 2026', { bold: true })]), // row 11
    makeRow([makeCell('Thời gian lưu trú', { bold: true }), makeCell('Hạng phòng', { bold: true }), makeCell('Gói BB', { bold: true })]), // row 12
    makeRow(['01/05/2026 - 31/10/2026', 'Standard Twin Hidden', 1100000]), // row 13 (HIDDEN!)
    makeRow(['', 'Studio Suite Visible', 1950000]),                          // row 14 (visible)
    makeRow(['', 'Family Suite Visible', 2650000]),                          // row 15 (visible)
    makeRow(['', 'Penthouse Visible', 4200000]),                             // row 16 (visible)
    makeRow(['']),                                                           // row 17 (blank ends transposed table)
    makeRow([makeCell('GHI CHÚ', { bold: true })]),                          // row 18
    makeRow(['Không áp dụng giai đoạn lễ 30/04/2026 - 02/05/2026']),         // row 19 (HIDDEN date-note merged with row 20!)
    makeRow(['']),                                                           // row 20 (visible continuation of hidden note merge)
    makeRow(['Giá đã bao gồm ăn sáng buffet cho 2 khách.'])                  // row 21 (visible note)
  ];
  const transMerges = ['A13:A16', 'A19:A20'];
  const parsedTrans = env.TimesSheet.parse({
    gid: 888002,
    title: 'PQ_VINHOLIDAYS TEST 4*',
    rows: transRows,
    merges: transMerges,
    hiddenRows: [13, 19]
  });
  const cleanTrans = env.CTVSync.publicModel(parsedTrans, '888002', null, { skipDriveExtraction: true });
  const transDump = JSON.stringify(cleanTrans);

  // Hidden 1st room & hidden note with dates must be 0% present
  assert.equal(transDump.includes('Standard Twin Hidden'), false, 'Hidden 1st room in transposed table must disappear 100%');
  assert.equal(transDump.includes('1100000'), false);
  assert.equal(transDump.includes('Không áp dụng giai đoạn lễ'), false, '5-Gate AND must block hidden note containing dates from leaking');
  assert.equal(transDump.includes('30/04/2026'), false, 'Date inside hidden note must NOT leak to row 20');

  // Remaining 3 visible rooms MUST keep the period 01/05/2026 - 31/10/2026!
  const rooms = cleanTrans.programs[0].prices[0].rows;
  assert.equal(rooms.length, 3, '3 visible rooms must remain');
  assert.equal(rooms[0].room, 'Studio Suite Visible');
  assert.equal(rooms[0].rates[0].amount, 1950000);
  assert.equal(rooms[0].rates[0].period.periods[0].from, '2026-05-01', '5-Gate AND must preserve period start date on first remaining visible room');
  assert.equal(rooms[0].rates[0].period.periods[0].to, '2026-10-31', '5-Gate AND must preserve period end date on first remaining visible room');
  assert.ok(transDump.includes('01/05/2026 - 31/10/2026'), 'Period label must remain visible in sheetMirror');

  // Case C: Even if a hidden note containing a date is placed inside a transposed block right after rooms, Gate 3 & Gate 4 MUST block it!
  const trickRows = [
    makeRow(['Thời gian lưu trú', 'Hạng phòng', 'Gói BB']), // row 1
    makeRow(['Lưu ý không áp dụng lễ 01/09/2026 - 03/09/2026', 'Standard A', 1500000]), // row 2 (hidden, fails Gate 3 forbidden keyword)
    makeRow(['', 'Deluxe B', 2000000]) // row 3 (visible)
  ];
  const resTrick = env.stripHiddenRowsAndProjectMerges_(trickRows, ['A2:A3'], [2]);
  assert.equal(resTrick.rows[1][0].text, '', 'Gate 3 must block hidden row containing forbidden note keyword even inside transposed table');
});

test('TC04: hiddenSig changes contentHash immediately, SpreadsheetApp fallback checks hiddenByUser|hiddenByFilter, and stayNightsRule parses #24 duration columns', () => {
  const env = loadMergedGasEnv();

  // 1. hiddenSig in contentHash
  const sampleClean = { id: 'h1', hotelName: 'Test Hotel', minPrice: 2000000 };
  const hNone = env.CTVNative.computeContentHash_(sampleClean, '');
  const hRow15 = env.CTVNative.computeContentHash_(sampleClean, [15]);
  const hRow15And20 = env.CTVNative.computeContentHash_(sampleClean, [20, 15]);
  const hRow15And20Again = env.CTVNative.computeContentHash_(sampleClean, '15,20');
  assert.notEqual(hNone, hRow15, 'Hiding 1 row MUST change contentHash even when clean payload is identical');
  assert.notEqual(hRow15, hRow15And20, 'Hiding another row MUST change contentHash');
  assert.equal(hRow15And20, hRow15And20Again, 'Sorted hiddenSig must be canonical and deterministic');
  assert.equal(env.CTVNative.computeContentHash_(sampleClean, []), hNone, 'Unhiding must restore exact original hash');

  // 2. Fallback SpreadsheetApp CTVSync.input checks BOTH isRowHiddenByUser and isRowHiddenByFilter
  const dispRows = [
    ['TEST HOTEL FALLBACK', '', '', '', 'Trạng thái duyệt', 'Đã duyệt'],
    ['', '★★★★★', '', '', '', ''],
    ['DANH MỤC KHÁCH SẠN', 'Địa chỉ: Đà Nẵng', '', '', '', ''],
    ['', 'Hotline: 0236 999 888', '', '', '', ''],
    ['', 'Website: https://example.vn', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['CHƯƠNG TRÌNH HỢP ĐỒNG 2026', '', '', '', '', ''],
    ['HẠNG PHÒNG', 'Số khách', '01/01/2026 - 31/12/2026', '', '', ''],
    ['Room Hidden By User', '2 NL', '1.000.000', '', '', ''],     // row 13
    ['Room Hidden By Filter', '2 NL', '1.100.000', '', '', ''],   // row 14
    ['Room Visible Real', '2 NL', '2.500.000', '', '', '']        // row 15
  ];
  const valRows = dispRows.map((r, ri) => r.map((v, ci) => (ci === 2 && ri >= 12 ? Number(v.replace(/\./g, '')) : v)));
  const mockSheet = {
    getName: () => 'ĐN_FALLBACK 5*',
    getSheetId: () => 555001,
    getLastRow: () => dispRows.length,
    getLastColumn: () => 6,
    isRowHiddenByUser: (r1) => r1 === 13,
    isRowHiddenByFilter: (r1) => r1 === 14,
    getDataRange: () => ({
      getNumRows: () => dispRows.length,
      getNumColumns: () => 6,
      getDisplayValues: () => dispRows,
      getValues: () => valRows,
      getBackgrounds: () => dispRows.map((r) => r.map(() => '#ffffff')),
      getFontWeights: () => dispRows.map((r) => r.map(() => 'normal')),
      getFontFamilies: () => dispRows.map((r) => r.map(() => 'Arial')),
      getMergedRanges: () => []
    }),
    getRange: () => ({
      getDataValidations: () => dispRows.slice(0, 12).map((r) => r.map(() => null)),
      getFormulas: () => dispRows.slice(0, 12).map((r) => r.map(() => '')),
      getRichTextValues: () => dispRows.slice(0, 12).map((r) => r.map(() => null))
    })
  };
  const mockBook = {
    getId: () => 'BOOK_TEST_V6822_1234567890',
    getSheetByName: () => null
  };
  const fallbackInput = env.CTVSync.input(mockSheet, mockBook, { catalogByGid: new Map(), scopeRulesByGid: new Map(), fastBulk: true });
  assert.deepEqual(Array.from(fallbackInput.hiddenRows), [13, 14]);
  assert.equal(fallbackInput.hiddenSig, '13,14');
  assert.equal(fallbackInput.hiddenRowsStripped, true);
  const fbDump = JSON.stringify(fallbackInput.rows);
  assert.equal(fbDump.includes('Room Hidden By User'), false);
  assert.equal(fbDump.includes('Room Hidden By Filter'), false);
  assert.ok(fbDump.includes('Room Visible Real'));

  // 3. Metadata #24 stayNightsRule parser (Silk Path Sa Pa 1/2/3 đêm vs >= 3 đêm)
  const plain = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  assert.deepEqual(plain(env.TimesSheet.parseStayNightsRule_('01/01 - 31/03/2027\n1 đêm')), { kind: 'exact', nights: 1 });
  assert.deepEqual(plain(env.TimesSheet.parseStayNightsRule_('2 đêm liên tiếp')), { kind: 'exact', nights: 2 });
  assert.deepEqual(plain(env.TimesSheet.parseStayNightsRule_('3 đêm liên tiếp')), { kind: 'exact', nights: 3 });
  assert.deepEqual(plain(env.TimesSheet.parseStayNightsRule_('Từ 3 đêm trở lên')), { kind: 'min', minNights: 3 });
  assert.deepEqual(plain(env.TimesSheet.parseStayNightsRule_('Tối thiểu 4 đêm')), { kind: 'min', minNights: 4 });
  assert.equal(env.TimesSheet.parseStayNightsRule_('01/01/2027 - 31/03/2027 (CN - T5)'), null);
});

test('TC05: Dual Enqueue (Cache + Props backup) + Single-Winner tryLock(0) coalesces 15 hide-row onChange events & Menu "Đồng bộ tab đang mở" passes forceHiddenRecheck', () => {
  const activeSheet = {
    getSheetId: () => 999123,
    getName: () => 'ĐN_STORM HOTEL 5*',
    isSheetHidden: () => false
  };
  const fakeSs = {
    getId: () => 'BOOK_TEST_V6822_1234567890',
    getActiveSheet: () => activeSheet,
    getSheets: () => [activeSheet],
    getSheetByName: () => null
  };
  const env = loadMergedGasEnv({ activeSpreadsheet: fakeSs });

  // Simulate 14 concurrent storm calls while ScriptLock is held by winner -> all 14 enqueue & exit immediately (coalesced: true)
  env.setScriptLockBusy(true);
  for (let i = 0; i < 14; i++) {
    const r = vm.runInContext('timesInstallableOnChange_v6_8_22', env.ctx)({
      source: fakeSs,
      changeType: i % 2 === 0 ? 'OTHER' : 'FORMAT'
    });
    assert.equal(r, undefined);
  }
  const rDirect = env.CTVNative.handleInstallableOnChange_({ source: fakeSs, changeType: 'OTHER' });
  assert.equal(rDirect.coalesced, true, 'Non-winner onChange must return immediately with coalesced=true');
  assert.equal(env.sleepCalls.length, 0, 'Coalesced non-winners must NEVER sleep');

  // Verify BOTH CacheService AND PropertiesService backup hold the deduplicated dirty tab
  const cachedQueue = JSON.parse(env.docCacheStore.get(env.CTVNative.QUEUE_KEY) || '{}');
  const backupQueue = JSON.parse(env.propsStore.get(env.CTVNative.QUEUE_BACKUP_PROP) || '{}');
  assert.ok(cachedQueue['999123'], 'CacheService queue must contain gid 999123');
  assert.ok(backupQueue['999123'], 'PropertiesService backup queue must contain gid 999123');
  assert.equal(Object.keys(cachedQueue).length, 1, '15 rapid events on same tab must deduplicate to 1 entry');

  // Simulate CacheService silent eviction -> drainDirtyQueueAtomic_() MUST still recover from PropertiesService backup!
  env.docCacheStore.delete(env.CTVNative.QUEUE_KEY);
  assert.equal(env.CTVNative.hasPendingDirtyItems_(), true, 'hasPendingDirtyItems_ must detect PropertiesService backup after CacheService eviction');
  const drained = env.CTVNative.drainDirtyQueueAtomic_();
  assert.equal(drained.length, 1);
  assert.equal(drained[0].sheetId, '999123');
  assert.equal(env.CTVNative.hasPendingDirtyItems_(), false, 'Queue + backup must be empty after atomic drain');

  // Verify onOpen() registers menu item 'Đồng bộ tab đang mở' -> 'menuSyncCurrent_'
  vm.runInContext('onOpen()', env.ctx);
  assert.ok(
    env.menuItems.some((m) => m.label === 'Đồng bộ tab đang mở' && m.fnName === 'menuSyncCurrent_'),
    'onOpen() must expose menu item "Đồng bộ tab đang mở" -> menuSyncCurrent_'
  );
  assert.match(env.src, /function menuSyncCurrent_\(\)[\s\S]{0,600}forceHiddenRecheck:\s*true/, 'menuSyncCurrent_ must pass forceHiddenRecheck: true');
});
