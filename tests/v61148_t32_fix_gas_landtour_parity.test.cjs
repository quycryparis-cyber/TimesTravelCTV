'use strict';

/**
 * v6.11.48 (T32 — fix-gas-landtour):
 * Comprehensive VM test suite executing REAL functions from MergedCode.gs (and verifying SyncEngine.gs parity):
 * 1. Tickets F7: expandMerges 8-col B:I dedup -> 2 lines preserving \n, rowNote isolated to detailNote/note,
 *    fontFamily in syncTicketsMirrorV2_ fields, assertCanonicalTicketsPreWriteGuard_ blocking bad payloads.
 * 2. Hotel Mirror F8: buildSheetMirrorV2_ on LE CHAMP TU LE 4* fixture (1-2 blank rows, BẢN THUNG peach banner bg,
 *    BẢN AN dark header bg) -> SINGLE isRoomRateTable=true table, 100% m:1, policy PHỤ THU stays separate,
 *    coalesceSplitMirrorBlocks_ heals legacy split + restores m:1, assertHotelMirrorPreWriteGuard_ + mirrorContentHash.
 * 3. 1:1 style preservation (bg/fg/b/i/fs/ff/a) on text_block/program_banner/section_header, blank-line flushText(),
 *    resolveAlign_ fallback to effectiveFormat, input() fallback full styles, tightened applySafeAutoSpan_.
 * 4. Timeout-proof runFullHotelReconcileV4_ (HARD_BUDGET_MS + RECONCILE_CURSOR_V6_11 + 1-shot continuation trigger),
 *    timeout-proof onChange/syncDirtyHotelGidsV4_ partial re-enqueue, INSPECT_AND_CLEAN_TRIGGERS_V6_11 Rule #8.
 * 5. AUDIT_ALL_332_HOTELS_AND_TICKETS_NOW & RESYNC_AFFECTED_HOTELS_AND_TICKETS_V6_11 end-to-end.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { resolveWork } = require('./_portable.cjs');

const GAS_DIR = resolveWork('RC6', 'SOURCE-PRIVATE', 'gas');
const MERGED_PATH = path.join(GAS_DIR, 'MergedCode.gs');
const SYNC_ENGINE_PATH = path.join(GAS_DIR, 'SyncEngine.gs');

const MERGED_SRC = fs.readFileSync(MERGED_PATH, 'utf8');
const SYNC_ENGINE_SRC = fs.readFileSync(SYNC_ENGINE_PATH, 'utf8');

function createGasVmSandbox(overrides = {}) {
  const propsStore = new Map(Object.entries(overrides.props || {}));
  const cacheStore = new Map();
  const triggers = (overrides.triggers || []).slice();
  const logs = [];
  let nowMs = overrides.startNowMs || 1767000000000;
  let uuidCounter = 0;

  const FakeDate = class extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
  };

  const sandbox = {
    console: { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push('WARN:' + a.join(' ')), error: (...a) => logs.push('ERR:' + a.join(' ')) },
    Logger: { log: (m) => logs.push(String(m)) },
    Date: overrides.useFakeClock ? FakeDate : Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Map,
    Set,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_alg, str) => {
        const buf = crypto.createHash('sha256').update(String(str || ''), 'utf8').digest();
        return Array.from(buf).map(b => (b > 127 ? b - 256 : b));
      },
      computeHmacSha256Signature: (str, key) => {
        const buf = crypto.createHmac('sha256', String(key || '')).update(String(str || ''), 'utf8').digest();
        return Array.from(buf).map(b => (b > 127 ? b - 256 : b));
      },
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
      getUuid: () => 'uuid-' + (++uuidCounter),
      sleep: (ms) => { if (overrides.useFakeClock) nowMs += Number(ms || 0); },
      formatDate: (d) => new Date(d).toISOString().slice(0, 10)
    },
    Session: {
      getScriptTimeZone: () => 'Asia/Ho_Chi_Minh'
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
        setProperty: (k, v) => { propsStore.set(k, String(v)); },
        deleteProperty: (k) => { propsStore.delete(k); },
        getProperties: () => Object.fromEntries(propsStore.entries())
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => { cacheStore.set(k, String(v)); },
        remove: (k) => { cacheStore.delete(k); }
      }),
      getDocumentCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => { cacheStore.set(k, String(v)); },
        remove: (k) => { cacheStore.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    ScriptApp: {
      getOAuthToken: () => 'fake-oauth-token',
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => {
        if (t && t._otherOwner) throw new Error('PERMISSION_DENIED_OTHER_OWNER');
        const idx = triggers.indexOf(t);
        if (idx >= 0) triggers.splice(idx, 1);
      },
      newTrigger: (fnName) => ({
        timeBased: () => ({
          after: (delayMs) => ({
            create: () => {
              const trg = {
                _delayMs: delayMs,
                getUniqueId: () => 'trg-' + (++uuidCounter),
                getHandlerFunction: () => fnName,
                getEventType: () => 'CLOCK'
              };
              triggers.push(trg);
              return trg;
            }
          }),
          everyDays: () => ({
            atHour: () => ({
              create: () => {
                const trg = {
                  getUniqueId: () => 'trg-' + (++uuidCounter),
                  getHandlerFunction: () => fnName,
                  getEventType: () => 'CLOCK'
                };
                triggers.push(trg);
                return trg;
              }
            })
          })
        }),
        forSpreadsheet: () => ({
          onEdit: () => ({ create: () => ({ getUniqueId: () => 'trg-' + (++uuidCounter), getHandlerFunction: () => fnName, getEventType: () => 'ON_EDIT' }) }),
          onChange: () => ({ create: () => ({ getUniqueId: () => 'trg-' + (++uuidCounter), getHandlerFunction: () => fnName, getEventType: () => 'ON_CHANGE' }) })
        })
      })
    },
    SpreadsheetApp: overrides.SpreadsheetApp || {
      openById: () => ({ getId: () => 'book-1', getSheets: () => [], getSheetByName: () => null }),
      getActiveSpreadsheet: () => null,
      flush: () => {}
    },
    UrlFetchApp: overrides.UrlFetchApp || {
      fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{}' }),
      fetchAll: (reqs) => reqs.map(() => ({ getResponseCode: () => 200, getContentText: () => '{}' }))
    },
    MailApp: { sendEmail: () => {} },
    DriveApp: { getFoldersByName: () => ({ hasNext: () => false }) },
    ...(overrides.globals || {})
  };

  vm.createContext(sandbox);
  vm.runInContext(MERGED_SRC, sandbox, { filename: 'MergedCode.gs' });
  // Expose top-level const modules so tests can inspect CTVSync / CTVNative / CTVFirestore directly
  vm.runInContext('this.__CTV = CTV; this.__CTVSync = CTVSync; this.__CTVNative = CTVNative; this.__CTVFirestore = CTVFirestore; this.__TimesSheet = TimesSheet;', sandbox);

  return {
    sandbox,
    CTV: sandbox.__CTV,
    CTVSync: sandbox.__CTVSync,
    CTVNative: sandbox.__CTVNative,
    CTVFirestore: sandbox.__CTVFirestore,
    propsStore,
    triggers,
    logs,
    advanceTime: (deltaMs) => { nowMs += deltaMs; }
  };
}

function makeMockSheet(name, grid, merges = [], gid = 101) {
  const maxR = grid.length;
  const maxC = Math.max(1, ...grid.map(r => r.length));
  const padded = grid.map(r => {
    const out = r.slice();
    while (out.length < maxC) out.push('');
    return out;
  });
  return {
    getName: () => name,
    getSheetId: () => gid,
    isSheetHidden: () => false,
    isRowHiddenByUser: () => false,
    isRowHiddenByFilter: () => false,
    getLastRow: () => maxR,
    getLastColumn: () => maxC,
    getRange: (r, c, nr, nc) => ({
      getDisplayValues: () => padded.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc).map(v => String(v ?? ''))),
      getValues: () => padded.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc)),
      getMergedRanges: () => merges.map(m => ({
        getRow: () => m.r,
        getColumn: () => m.c,
        getNumRows: () => m.nr,
        getNumColumns: () => m.nc,
        getA1Notation: () => m.a1 || 'B1:I1'
      }))
    })
  };
}

// =========================================================================
// 0. Syntax & Parity Check on BOTH MergedCode.gs and SyncEngine.gs
// =========================================================================
test('0. Both MergedCode.gs and SyncEngine.gs parse cleanly in vm.Script and include fontFamily in syncTicketsMirrorV2_', () => {
  assert.doesNotThrow(() => new vm.Script(MERGED_SRC, { filename: 'MergedCode.gs' }));
  assert.doesNotThrow(() => new vm.Script(SYNC_ENGINE_SRC, { filename: 'SyncEngine.gs' }));
  assert.match(MERGED_SRC, /syncTicketsMirrorV2_[\s\S]{0,1200}textFormat\(bold,italic,fontSize,fontFamily,foregroundColor/);
  assert.match(SYNC_ENGINE_SRC, /syncTicketsMirrorV2_[\s\S]{0,1200}textFormat\(bold,italic,fontSize,fontFamily,foregroundColor/);
});

// =========================================================================
// 1. Tickets F7: Dedup 8-col merge B:I + No rowNote pollution + Pre-Write Guard
// =========================================================================
test('1. Tickets F7: expandMerges 8-col B:I deduplicates to 2 lines preserving \\n, keeps rowNote off grp.notes, and guard blocks 8x dup/junk', () => {
  const { CTVSync, sandbox } = createGasVmSandbox();
  const quickNote = '• Dưới 1m miễn; 1m–1m39 giá TE, từ 1m4 tính như người lớn.\n• Giá gộp NL/TE là giá chung trên ô gộp.';
  const swGrid = [
    ['BẢNG GIÁ VÉ SUN WORLD 2026', '', '', '', '', '', '', '', ''],
    ['SUN WORLD FANSIPAN LEGEND', '', '', '', '', '', '', '', ''],
    ['LOẠI VÉ', 'NGÀY ÁP DỤNG', 'GIÁ CÔNG BỐ', '', 'GIÁ ĐẠI LÝ', '', '', '', 'GHI CHÚ'],
    ['', '', 'NL', 'TE', 'NL', 'TE', '', '', ''],
    ['Cáp treo Fansipan khứ hồi', '01/01–31/12/2026', '800.000', '550.000', '740.000', '510.000', '', '', 'HẾT HẠN'],
    ['Combo Cáp treo + Buffet Trưa', '01/01–31/12/2026', '1.050.000', '750.000', '980.000', '690.000', '', '', 'Combo WOWPASS ăn trưa tại Vân Sam'],
    // Row 7 (1-indexed): LƯU Ý NHANH in col A, quickNote merged across B7:I7 (8 columns!)
    ['LƯU Ý NHANH', quickNote, '', '', '', '', '', '', '']
  ];
  const swSheet = makeMockSheet('VÉ SUNWORLD ', swGrid, [{ r: 7, c: 2, nr: 1, nc: 8, a1: 'B7:I7' }], 501);
  const mockBook = { getId: () => 'book-tk', getSheets: () => [swSheet] };

  const parks = CTVSync.parseTicketsFromSheet(mockBook);
  assert.equal(parks.length, 1);
  const fan = parks[0];
  assert.equal(fan.notes.length, 1, 'Expected exactly 1 park-level quick note entry');
  const lines = fan.notes[0].split('\n');
  assert.equal(lines.length, 2, '8-col merged B:I note MUST dedup to exactly 2 lines (NOT 16 lines!)');
  assert.match(lines[0], /Dưới 1m miễn/);
  assert.match(lines[1], /Giá gộp NL\/TE/);

  // rowNote MUST NOT pollute grp.notes, MUST stay on prObj.detailNote / prObj.note
  assert.ok(!fan.notes.some(n => /HẾT HẠN/i.test(n)), 'rowNote HẾT HẠN must NOT pollute grp.notes');
  assert.ok(!fan.notes.some(n => /WOWPASS/i.test(n)), 'per-row WOWPASS note must NOT pollute grp.notes');
  const comboPrice = fan.prices.find(p => /Combo Cáp treo/.test(p.label));
  assert.ok(comboPrice, 'Combo ticket row should exist');
  assert.equal(comboPrice.detailNote, 'Combo WOWPASS ăn trưa tại Vân Sam');
  assert.equal(comboPrice.note, 'Combo WOWPASS ăn trưa tại Vân Sam');

  // assertCanonicalTicketsPreWriteGuard_:
  const valid5Parks = Array.from({ length: 5 }, (_, idx) => ({
    id: 'tk-sw-p' + idx,
    title: 'Sun World Park ' + idx,
    prices: [{ label: 'Vé cáp treo', retailPrice: 800000, agencyPrice: 740000 }],
    notes: [quickNote]
  }));
  const passRes = sandbox.assertCanonicalTicketsPreWriteGuard_(valid5Parks);
  assert.equal(passRes.ok, true);
  assert.equal(passRes.count, 5);

  // Block < 5 parks (Zero-Wipe)
  assert.throws(() => sandbox.assertCanonicalTicketsPreWriteGuard_(valid5Parks.slice(0, 4)), /PARK_COUNT_LT_5:4/);

  // Block 8x repeated 2-line block (exact live Fansipan bug!)
  const dup8Payload = structuredClone(valid5Parks);
  dup8Payload[0].notes = [Array.from({ length: 8 }, () => quickNote).join('\n')];
  assert.throws(() => sandbox.assertCanonicalTicketsPreWriteGuard_(dup8Payload), /DUPLICATE_NOTE_LINES/);

  // Block [object Object]
  const objPayload = structuredClone(valid5Parks);
  objPayload[1].notes = ['Lưu ý: [object Object]'];
  assert.throws(() => sandbox.assertCanonicalTicketsPreWriteGuard_(objPayload), /OBJECT_OBJECT/);

  // Legitimate instructional sentence mentioning "hết hạn" MUST PASS, while standalone status "HẾT HẠN" MUST BLOCK!
  const validWithRuleSentence = structuredClone(valid5Parks);
  validWithRuleSentence[0].notes = ['• Xem kỳ áp dụng ở cột B; không bán vé hết hạn.'];
  assert.equal(sandbox.assertCanonicalTicketsPreWriteGuard_(validWithRuleSentence).ok, true);

  // Block "HẾT HẠN" junk in park notes[]
  const expPayload = structuredClone(valid5Parks);
  expPayload[2].notes = ['HẾT HẠN · Giá chung'];
  assert.throws(() => sandbox.assertCanonicalTicketsPreWriteGuard_(expPayload), /EXPIRED_JUNK/);

  // Block 0 valid prices
  const emptyPricePayload = structuredClone(valid5Parks);
  emptyPricePayload[3].prices = [];
  assert.throws(() => sandbox.assertCanonicalTicketsPreWriteGuard_(emptyPricePayload), /EMPTY_PRICES/);
});

// =========================================================================
// 2. Hotel Mirror F8: LE CHAMP TÚ LỆ 4* exact simulation -> 1 table, 100% m:1
// =========================================================================
test('2. Hotel Mirror F8: LE CHAMP TÚ LỆ 4* (blank row + colored BẢN THUNG + BẢN AN) stays 1 single isRoomRateTable=true table with 100% m:1', () => {
  const { CTVSync, sandbox } = createGasVmSandbox();
  const cell = (c, col, text, extra = {}) => ({
    c, column: col, text: String(text),
    number: typeof extra.number === 'number' ? extra.number : null,
    bold: Boolean(extra.bold), italic: Boolean(extra.italic),
    fontSize: extra.fontSize || 10, fontFamily: extra.fontFamily || 'Arial',
    background: extra.background || '#ffffff', fg: extra.fg || null,
    align: extra.align || '', valign: extra.valign || 'm',
    borders: extra.borders || 15, wrapStrategy: 'WRAP',
    rowspan: extra.rowspan || 1, colspan: extra.colspan || 1
  });

  const leChampGrid = [
    [cell(0, 'A', 'DANH MỤC KHÁCH SẠN')],
    [cell(0, 'A', 'LE CHAMP TÚ LỆ 4*')],
    [cell(0, 'A', 'Địa chỉ: Tú Lệ, Văn Chấn, Yên Bái')],
    [cell(0, 'A', 'CHƯƠNG TRÌNH HỢP ĐỒNG 2026', { bold: true, background: '#fde5d4', fg: '#7c2d12', fontSize: 12, fontFamily: 'Roboto', align: 'c', colspan: 4 })],
    [
      cell(0, 'A', 'HẠNG PHÒNG', { bold: true, background: '#1e3a8a', fg: '#ffffff', align: 'c' }),
      cell(1, 'B', 'Số khách', { bold: true, background: '#1e3a8a', fg: '#ffffff', align: 'c' }),
      cell(2, 'C', 'Thứ 2 - Thứ 5', { bold: true, background: '#1e3a8a', fg: '#ffffff', align: 'c' }),
      cell(3, 'D', 'Thứ 6 - Thứ 7', { bold: true, background: '#1e3a8a', fg: '#ffffff', align: 'c' })
    ],
    [
      cell(0, 'A', 'Nhà Hươn', { align: 'l' }),
      cell(1, 'B', '2 NL', { align: 'c' }),
      cell(2, 'C', '2.100.000', { number: 2100000, align: 'r' }),
      cell(3, 'D', '2.500.000', { number: 2500000, align: 'r' })
    ],
    [
      cell(0, 'A', 'Nhà Chan', { align: 'l' }),
      cell(1, 'B', '2 NL', { align: 'c' }),
      cell(2, 'C', '2.300.000', { number: 2300000, align: 'r' }),
      cell(3, 'D', '2.700.000', { number: 2700000, align: 'r' })
    ],
    // 1 BLANK ROW between Nhà Chan and BẢN THUNG (previously tore the table in half!)
    [],
    // BẢN THUNG with warm peach banner-tone background (previously triggered isBannerToneBg_ -> program_banner!)
    [cell(0, 'A', 'BẢN THUNG', { bold: true, italic: true, background: '#fde5d4', fg: '#9a3412', fontSize: 11, fontFamily: 'Roboto', align: 'l', colspan: 4 })],
    [
      cell(0, 'A', 'Thung Suối', { align: 'l' }),
      cell(1, 'B', '2 NL', { align: 'c' }),
      cell(2, 'C', '2.800.000', { number: 2800000, align: 'r' }),
      cell(3, 'D', '3.200.000', { number: 3200000, align: 'r' })
    ],
    [
      cell(0, 'A', 'Thung Mây', { align: 'l' }),
      cell(1, 'B', '2 NL', { align: 'c' }),
      cell(2, 'C', '3.000.000', { number: 3000000, align: 'r' }),
      cell(3, 'D', '3.400.000', { number: 3400000, align: 'r' })
    ],
    // Another blank row + dark header BẢN AN
    [],
    [cell(0, 'A', 'BẢN AN', { bold: true, background: '#1e293b', fg: '#ffffff', fontSize: 11, fontFamily: 'Roboto', align: 'l', colspan: 4 })],
    [
      cell(0, 'A', 'An Gió', { align: 'l' }),
      cell(1, 'B', '2 NL', { align: 'c' }),
      cell(2, 'C', '3.100.000', { number: 3100000, align: 'r' }),
      cell(3, 'D', '3.500.000', { number: 3500000, align: 'r' })
    ],
    [],
    // Policy section must NOT merge into the room-rate table
    [cell(0, 'A', 'PHỤ THU', { bold: true, background: '#fef3c7', fg: '#92400e', fontSize: 11, fontFamily: 'Times New Roman', align: 'l' })],
    [
      cell(0, 'A', 'Đối tượng', { bold: true, background: '#f1f5f9' }),
      cell(1, 'B', 'Mức thu', { bold: true, background: '#f1f5f9' }),
      cell(2, 'C', 'Ghi chú', { bold: true, background: '#f1f5f9' })
    ],
    [
      cell(0, 'A', 'Giường phụ người lớn'),
      cell(1, 'B', '650.000', { number: 650000 }),
      cell(2, 'C', 'Bao gồm ăn sáng')
    ]
  ];

  const mirror = CTVSync.buildSheetMirrorV2_(leChampGrid, [220, 90, 130, 130]);
  const roomTables = mirror.blocks.filter(b => b.type === 'table' && b.isRoomRateTable === true);
  assert.equal(roomTables.length, 1, 'LE CHAMP TÚ LỆ MUST produce EXACTLY 1 room-rate table (0 split!)');

  const rt = roomTables[0];
  const rowLabels = rt.rows.map(r => r[0]?.t || '');
  assert.ok(rowLabels.includes('BẢN THUNG'), 'BẢN THUNG must live INSIDE the single room-rate table');
  assert.ok(rowLabels.includes('BẢN AN'), 'BẢN AN must live INSIDE the single room-rate table');
  assert.ok(rowLabels.includes('Nhà Chan') && rowLabels.includes('Thung Suối') && rowLabels.includes('An Gió'));

  // Verify BẢN THUNG preserved 1:1 styling in sp[]
  const banThungRow = rt.rows.find(r => r[0]?.t === 'BẢN THUNG');
  assert.equal(banThungRow[0].isGroupRow, 1);
  const btStyle = mirror.sp[banThungRow[0].s];
  assert.equal(btStyle.bg, '#fde5d4');
  assert.equal(btStyle.fg, '#9a3412');
  assert.equal(btStyle.b, 1);
  assert.equal(btStyle.i, 1);
  assert.equal(btStyle.fs, 11);
  assert.equal(btStyle.ff, 'Roboto');
  assert.equal(btStyle.a, 'l');

  // Verify 100% of room price cells across Nhà Hươn, Nhà Chan, Thung Suối, Thung Mây, An Gió have m === 1!
  const roomPriceRows = ['Nhà Hươn', 'Nhà Chan', 'Thung Suối', 'Thung Mây', 'An Gió'];
  for (const rName of roomPriceRows) {
    const rw = rt.rows.find(r => r[0]?.t === rName);
    assert.ok(rw, `Missing room row ${rName}`);
    const priceCells = rw.slice(2);
    assert.equal(priceCells.length, 2);
    for (const pc of priceCells) {
      assert.equal(pc.m, 1, `${rName} price cell ${pc.t} MUST have m:1!`);
      assert.ok(pc.n >= 2100000, `${rName} numeric n must be set`);
    }
  }

  // Verify PHỤ THU stayed separate and non-room
  assert.ok(mirror.blocks.some(b => b.type === 'section_header' && b.text === 'PHỤ THU'));
  const nonRoomTables = mirror.blocks.filter(b => b.type === 'table' && b.isRoomRateTable === false);
  assert.equal(nonRoomTables.length, 1);

  // Verify Pre-Write Guard passes & produces stable mirrorContentHash
  const guardRes = sandbox.assertHotelMirrorPreWriteGuard_({ id: 'le-champ', hotelName: 'LE CHAMP TÚ LỆ 4*', pricingStatus: 'READY' }, mirror);
  assert.equal(guardRes.ok, true);
  assert.equal(guardRes.auditWarnings.length, 0);
  assert.ok(guardRes.mirrorContentHash && guardRes.mirrorContentHash.length >= 16);

  // Verify coalesceSplitMirrorBlocks_ heals a legacy split Firestore payload AND restores m:1!
  const legacySplitMirror = {
    mv: 2,
    sp: [{}],
    blocks: [
      {
        type: 'table', hr: 1, headerRows: 1, isRoomRateTable: true,
        rows: [
          [{ t: 'HẠNG PHÒNG', c: 0 }, { t: 'Số khách', c: 1 }, { t: 'Thứ 2-5', c: 2 }, { t: 'Thứ 6-7', c: 3 }],
          [{ t: 'Nhà Chan', c: 0 }, { t: '2 NL', c: 1 }, { t: '2.300.000', c: 2, n: 2300000, m: 1 }, { t: '2.700.000', c: 3, n: 2700000, m: 1 }]
        ]
      },
      { type: 'program_banner', text: 'BẢN THUNG', bg: '#fde5d4', fg: '#9a3412', b: 1 },
      {
        type: 'table', hr: 0, headerRows: 0, isRoomRateTable: false,
        rows: [
          [{ t: 'Thung Suối', c: 0 }, { t: '2 NL', c: 1 }, { t: '2.800.000', c: 2 }, { t: '3.200.000', c: 3 }]
        ]
      }
    ]
  };
  const healedGuard = sandbox.assertHotelMirrorPreWriteGuard_({ id: 'le-champ-legacy', hotelName: 'LE CHAMP' }, legacySplitMirror);
  assert.equal(healedGuard.ok, true);
  assert.equal(healedGuard.coalescedCount, 1);
  assert.equal(legacySplitMirror.blocks.length, 1);
  assert.equal(legacySplitMirror.blocks[0].isRoomRateTable, true);
  const healedThungSuoi = legacySplitMirror.blocks[0].rows.find(r => r[0]?.t === 'Thung Suối');
  assert.equal(healedThungSuoi[2].m, 1, 'Coalescer MUST restore m:1 on BẢN THUNG cells!');
  assert.equal(healedThungSuoi[3].m, 1, 'Coalescer MUST restore m:1 on BẢN THUNG cells!');

  // Guard blocks Zero-Wipe, [object Object], and 3x repeated text lines
  assert.throws(() => sandbox.assertHotelMirrorPreWriteGuard_({
    id: 'zero-wipe-hotel',
    programs: [{ prices: [{ rows: [{ rates: [{ amount: 2500000 }] }] }] }]
  }, { mv: 2, sp: [{}], blocks: [] }), /ZERO_WIPE_EMPTY_MIRROR/);

  assert.throws(() => sandbox.assertHotelMirrorPreWriteGuard_({ id: 'obj-hotel' }, {
    mv: 2, sp: [{}], blocks: [{ type: 'text_block', lines: [{ t: 'Ghi chú [object Object]' }] }]
  }), /OBJECT_OBJECT/);

  const repLine = 'Điều kiện áp dụng cho khách đặt phòng trước 14 ngày không hoàn hủy.';
  assert.throws(() => sandbox.assertHotelMirrorPreWriteGuard_({ id: 'rep-hotel' }, {
    mv: 2, sp: [{}], blocks: [{ type: 'text_block', lines: [{ t: repLine }, { t: repLine }, { t: repLine }] }]
  }), /TEXT_REPEAT_3X/);
});

// =========================================================================
// 3. 1:1 Style Preservation + resolveAlign_ fallback + input() fallback
// =========================================================================
test('3. 1:1 Style preservation on text_block/program_banner/section_header, blank-line flushText(), resolveAlign_ fallback, and input() styles', () => {
  const { CTVSync, CTVNative } = createGasVmSandbox();

  // 3a. resolveAlign_ prefers userEnteredFormat, falls back to effectiveFormat
  assert.equal(CTVNative.resolveAlign_({ horizontalAlignment: 'RIGHT' }, null, { horizontalAlignment: 'CENTER' }), 'c');
  assert.equal(CTVNative.resolveAlign_({ horizontalAlignment: 'RIGHT' }, null, {}), 'r');
  assert.equal(CTVNative.resolveAlign_({ horizontalAlignment: 'LEFT' }, null, null), 'l');
  assert.equal(CTVNative.resolveAlign_({ horizontalAlignment: 'CENTER' }, null, undefined), 'c');
  assert.equal(CTVNative.resolveAlign_({}, null, {}), '');

  // 3b. text_block / program_banner / section_header keep full {t,b,i,bg,fg,fs,ff,a} and blank row splits paragraphs
  const c = (text, extra = {}) => ({
    c: 0, column: 'A', text, bold: Boolean(extra.bold), italic: Boolean(extra.italic),
    fontSize: extra.fontSize || 10, fontFamily: extra.fontFamily || null,
    background: extra.background || '#ffffff', fg: extra.fg || null,
    align: extra.align || '', valign: 'm', borders: 0, wrapStrategy: 'WRAP', rowspan: 1, colspan: 1
  });
  const grid = [
    [c('TOP1')], [c('TOP2')], [c('TOP3')],
    [c('CHƯƠNG TRÌNH FLASH SALE', { bold: true, italic: true, background: '#fde5d4', fg: '#b91c1c', fontSize: 13, fontFamily: 'Be Vietnam Pro', align: 'c' })],
    [c('CHÍNH SÁCH HỦY PHÒNG', { bold: true, background: '#d9ead3', fg: '#166534', fontSize: 11, fontFamily: 'Times New Roman', align: 'l' })],
    [c('• Đoạn 1 cảnh báo chữ đỏ nghiêng', { bold: true, italic: true, background: '#fef2f2', fg: '#dc2626', fontSize: 12, fontFamily: 'Georgia', align: 'r' })],
    [], // Blank row MUST call flushText() to keep 1:1 paragraph separation
    [c('• Đoạn 2 độc lập sau dòng trống', { italic: true, fg: '#1d4ed8', fontSize: 11, fontFamily: 'Arial', align: 'l' })]
  ];
  const mir = CTVSync.buildSheetMirrorV2_(grid);
  const banner = mir.blocks.find(b => b.type === 'program_banner');
  assert.equal(banner.bg, '#fde5d4');
  assert.equal(banner.fg, '#b91c1c');
  assert.equal(banner.i, 1);
  assert.equal(banner.fs, 13);
  assert.equal(banner.ff, 'Be Vietnam Pro');
  assert.equal(banner.a, 'c');

  const secHdr = mir.blocks.find(b => b.type === 'section_header');
  assert.equal(secHdr.bg, '#d9ead3');
  assert.equal(secHdr.fg, '#166534');
  assert.equal(secHdr.fs, 11);
  assert.equal(secHdr.ff, 'Times New Roman');
  assert.equal(secHdr.a, 'l');

  const textBlocks = mir.blocks.filter(b => b.type === 'text_block');
  assert.equal(textBlocks.length, 2, 'Blank row must flush curText into 2 distinct text_block paragraphs');
  assert.deepEqual(JSON.parse(JSON.stringify(textBlocks[0].lines[0])), {
    t: '• Đoạn 1 cảnh báo chữ đỏ nghiêng',
    b: 1, i: 1, bg: '#fef2f2', fg: '#dc2626', fs: 12, ff: 'Georgia', a: 'r'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(textBlocks[1].lines[0])), {
    t: '• Đoạn 2 độc lập sau dòng trống',
    b: 0, i: 1, fg: '#1d4ed8', fs: 11, ff: 'Arial', a: 'l'
  });

  // 3c. input() fallback captures italic, fontSize, fg, align, valign
  const mockRangeObj = {
    getNumRows: () => 2,
    getNumColumns: () => 2,
    getDisplayValues: () => [['Tiêu đề', '2.500.000'], ['Ghi chú đỏ', 'Áp dụng']],
    getValues: () => [['Tiêu đề', 2500000], ['Ghi chú đỏ', 'Áp dụng']],
    getBackgrounds: () => [['#fde5d4', '#ffffff'], ['#ffffff', '#ffffff']],
    getFontWeights: () => [['bold', 'normal'], ['normal', 'normal']],
    getFontFamilies: () => [['Roboto', 'Arial'], ['Georgia', 'Arial']],
    getFontStyles: () => [['normal', 'normal'], ['italic', 'normal']],
    getFontSizes: () => [[12, 11], [10, 10]],
    getFontColors: () => [['#1e3a8a', '#000000'], ['#dc2626', '#000000']],
    getHorizontalAlignments: () => [['center', 'right'], ['left', 'general']],
    getVerticalAlignments: () => [['top', 'bottom'], ['middle', 'middle']],
    getRichTextValues: () => [[null, null], [null, null]],
    getFormulas: () => [['', ''], ['', '']],
    getDataValidations: () => [[null, null], [null, null]],
    getMergedRanges: () => []
  };
  const mockSheetForInput = {
    getName: () => 'KS TEST INPUT',
    getSheetId: () => 999,
    getLastRow: () => 2,
    getLastColumn: () => 2,
    isRowHiddenByUser: () => false,
    isRowHiddenByFilter: () => false,
    getDataRange: () => mockRangeObj,
    getRange: () => mockRangeObj
  };
  const mockBook = { getId: () => 'book-in', getSheetByName: () => null };
  const inp = CTVSync.input(mockSheetForInput, mockBook, { fastBulk: true, catalogByGid: new Map(), scopeRulesByGid: new Map() });
  assert.equal(inp.rows[0][0].fg, '#1e3a8a');
  assert.equal(inp.rows[0][0].fontSize, 12);
  assert.equal(inp.rows[0][0].align, 'c');
  assert.equal(inp.rows[0][0].valign, 't');
  assert.equal(inp.rows[0][1].align, 'r');
  assert.equal(inp.rows[0][1].valign, 'b');
  assert.equal(inp.rows[1][0].italic, true);
  assert.equal(inp.rows[1][0].fg, '#dc2626');
  assert.equal(inp.rows[1][0].align, 'l');
});

// =========================================================================
// 4. Timeout-Proof Reconcile Cursor Resume + Trigger Cleanup Rule #8
// =========================================================================
test('4. runFullHotelReconcileV4_ respects HARD_BUDGET_MS with cursor resume + 1-shot trigger, and INSPECT_AND_CLEAN_TRIGGERS_V6_11 obeys Rule #8', () => {
  const totalMockHotels = 56;
  const mockSheetsMeta = [
    { properties: { sheetId: 1, title: 'DANH MỤC KS', hidden: false, gridProperties: { rowCount: 20, columnCount: 6 } } },
    { properties: { sheetId: 2, title: 'THÔNG TIN LIÊN HỆ', hidden: false, gridProperties: { rowCount: 20, columnCount: 6 } } },
    ...Array.from({ length: totalMockHotels }, (_, i) => ({
      properties: { sheetId: 1000 + i, title: `ĐN_HOTEL_${i + 1} 5*`, hidden: false, gridProperties: { rowCount: 20, columnCount: 5 } }
    }))
  ];

  // Build existing 56 hotel index entries in Firestore mock so Zero-Wipe >= 50 passes cleanly
  let ctxRef = null;
  const fsMetaDocs = new Map();
  const makeIndexJson = (ctv) => JSON.stringify(Array.from({ length: totalMockHotels }, (_, i) => {
    const gid = String(1000 + i);
    const id = ctv.hash(gid, 'product').slice(0, 32);
    return { id, publicId: id, gid, hotelName: `HOTEL_${i + 1}`, h: 'oldhash1', hs: '', u: 1700000000 };
  }));

  const existingTriggers = [
    { getUniqueId: () => 't-edit-1', getHandlerFunction: () => 'timesInstallableOnEdit_v6_8_22', getEventType: () => 'ON_EDIT' },
    { getUniqueId: () => 't-edit-dup', getHandlerFunction: () => 'timesInstallableOnEdit_', getEventType: () => 'ON_EDIT' },
    { getUniqueId: () => 't-chg-1', getHandlerFunction: () => 'timesInstallableOnChange_v6_8_22', getEventType: () => 'ON_CHANGE' },
    { getUniqueId: () => 't-chg-legacy', getHandlerFunction: () => 'timesOnStructureChange_', getEventType: () => 'ON_CHANGE', _otherOwner: true },
    { getUniqueId: () => 't-night-1', getHandlerFunction: () => 'timesNightlyHotelReconcile_v6_8_22', getEventType: () => 'CLOCK' },
    { getUniqueId: () => 't-night-dup', getHandlerFunction: () => 'timesNightlyHotelReconcile_', getEventType: () => 'CLOCK' }
  ];

  const VALID_BOOK_ID = 'BOOK_TEST_RECONCILE_1234567890';
  const VALID_PROD_ID = 'PROD_TEST_RECONCILE_0987654321';
  const VALID_VK = 'a'.repeat(64);
  let batchCalls = 0;
  ctxRef = createGasVmSandbox({
    useFakeClock: true,
    triggers: existingTriggers,
    props: {
      CTV_MODE: 'FULL_COPY',
      CTV_BOOK: VALID_BOOK_ID,
      CTV_QA_BOOK: VALID_BOOK_ID,
      CTV_PRODUCTION_BOOK: VALID_PROD_ID,
      CTV_ALLOWLIST: 'ALL_CATALOG',
      CTV_APPROVE_ALL_COPY: 'YES',
      CTV_APPROVE_ALL_PRODUCTION: 'YES',
      CTV_FS_PROJECT_ID: 'proj-test',
      CTV_FS_API_KEY: 'fake-api-key',
      CTV_FS_EMAIL: 'bot@test.local',
      CTV_FS_PASSWORD: 'fake-password',
      CTV_FS_VAULT_KEY: VALID_VK,
      CTV_SECRET: 'test-secret-key-at-least-32-chars-long-0001'
    },
    SpreadsheetApp: {
      openById: () => ({ getId: () => VALID_BOOK_ID, getName: () => 'FULL COPY TEST', getSheets: () => [], getSheetByName: () => null }),
      getActiveSpreadsheet: () => null,
      flush: () => {}
    },
    UrlFetchApp: {
      fetch: (url) => {
        if (url.includes('identitytoolkit.googleapis.com')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ idToken: 'fake-id-token' }) };
        }
        if (url.includes('includeGridData=true')) {
          batchCalls++;
          // Simulate each batch taking 90 seconds so a 150s budget MUST stop after 2 batches!
          ctxRef.advanceTime(90000);
          const mRanges = [...url.matchAll(/ranges=([^&]+)/g)].map(m => decodeURIComponent(m[1]));
          const sheets = mRanges.map(r => {
            const titleMatch = r.match(/^'([^']+)'!/);
            const title = titleMatch ? titleMatch[1] : '';
            const found = mockSheetsMeta.find(s => s.properties.title === title);
            return {
              properties: found ? found.properties : { sheetId: 9999, title },
              data: [{ rowData: Array.from({ length: 6 }, () => ({ values: [{ formattedValue: 'Row' }] })) }]
            };
          });
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ sheets }) };
        }
        if (url.includes('sheets.googleapis.com')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ spreadsheetId: VALID_BOOK_ID, sheets: mockSheetsMeta }) };
        }
        if (url.includes('/meta/index')) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ fields: { itemsJson: { stringValue: fsMetaDocs.get('index') || makeIndexJson(ctxRef.CTV) } } })
          };
        }
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      },
      fetchAll: (reqs) => reqs.map(() => ({ getResponseCode: () => 200, getContentText: () => '{}' }))
    }
  });

  // Pass 1: hardBudgetMs = 150000 -> processes 2 chunks (16 tabs), stops well below 360s, saves cursor, schedules continuation!
  const pass1 = ctxRef.CTVNative.runFullHotelReconcileV4_({ runGc: false, hardBudgetMs: 150000, resetCursor: true });
  assert.equal(pass1.ok, true);
  assert.equal(pass1.partial, true, 'Must stop early when budget exceeded');
  assert.equal(pass1.nextIdx, 16);
  assert.equal(pass1.continuationScheduled, true);
  assert.ok(pass1.durationMs < 260000, 'Must finish well below GAS 360s timeout');
  const savedCursor = JSON.parse(ctxRef.propsStore.get('RECONCILE_CURSOR_V6_11') || 'null');
  assert.equal(savedCursor.nextIdx, 16);
  assert.ok(ctxRef.triggers.some(t => t.getHandlerFunction() === 'timesContinueNightlyReconcile_v6_11'));

  // Pass 2..4: Resume until completed (use generous budget so it completes in pass 2)
  // Speed up remaining batches by resetting clock advancement per call via high enough budget (<= 260s)
  const pass2 = ctxRef.CTVNative.runFullHotelReconcileV4_({ runGc: false, hardBudgetMs: 260000 });
  assert.equal(pass2.ok, true);
  assert.equal(pass2.resumedFrom, 16);
  assert.equal(pass2.partial, true);
  assert.equal(pass2.nextIdx, 40);

  const pass3 = ctxRef.CTVNative.runFullHotelReconcileV4_({ runGc: false, hardBudgetMs: 260000 });
  assert.equal(pass3.ok, true);
  assert.equal(pass3.resumedFrom, 40);
  assert.equal(pass3.partial, false, 'Final resumed pass must finish all 56 hotels');
  assert.equal(ctxRef.propsStore.has('RECONCILE_CURSOR_V6_11'), false, 'Cursor must be deleted on completion');

  // INSPECT_AND_CLEAN_TRIGGERS_V6_11 obeys Rule #8 and reports other-owner trigger
  const trigRep = ctxRef.sandbox.INSPECT_AND_CLEAN_TRIGGERS_V6_11();
  assert.equal(trigRep.ok, true);
  assert.equal(trigRep.coreRule8Status.hasOnEdit, true);
  assert.equal(trigRep.coreRule8Status.hasOnChange, true);
  assert.equal(trigRep.coreRule8Status.hasNightly, true);
  assert.equal(trigRep.deletedCount, 2, 'Should delete 2 duplicate own triggers (t-edit-dup & t-night-dup)');
  assert.equal(trigRep.otherOwnerTriggersToRemoveManually.length, 1, 'Should report other-owner trigger for manual removal');
  assert.equal(trigRep.otherOwnerTriggersToRemoveManually[0].fn, 'timesOnStructureChange_');
});

// =========================================================================
// 5. AUDIT_ALL_332_HOTELS_AND_TICKETS_NOW & RESYNC_AFFECTED_HOTELS_AND_TICKETS_V6_11
// =========================================================================
test('5. AUDIT_ALL_332_HOTELS_AND_TICKETS_NOW detects split-table + lost-m:1 + empty mirror + broken text + ticket dup & Landtour 7/7 health', () => {
  const canonicalLandtours = [
    { id: 'lt-53e9fce8a4ed', includes: 'Xe đưa đón', scheduleImageUrl: 'https://ctv.timestravel.vn/a.webp', prices: [{ retailPrice: 1320000 }] },
    { id: 'lt-59259559f13a', includes: 'Xe đưa đón', scheduleImageUrl: 'https://ctv.timestravel.vn/b.webp', prices: [{ retailPrice: 605000 }] },
    { id: 'lt-73ed46823fd7', includes: 'Xe đưa đón', scheduleImageUrl: 'https://ctv.timestravel.vn/c.webp', prices: [{ retailPrice: 605000 }] },
    { id: 'lt-db1b04d7c908', includes: 'Xe đưa đón', scheduleImageUrl: 'https://ctv.timestravel.vn/d.webp', prices: [{ retailPrice: 1080000 }] },
    { id: 'lt-95c77a8b5d80', includes: 'Xe đưa đón', scheduleImageUrl: 'https://ctv.timestravel.vn/e.webp', prices: [{ retailPrice: 650000 }] },
    { id: 'lt-edd626bd7a73', includes: 'Xe đưa đón', scheduleImageUrl: '', itineraryImageStatus: 'PENDING_UPDATE', prices: [{ retailPrice: 550000 }] },
    { id: 'lt-c323a92b6ee2', includes: 'Xe đưa đón', scheduleImageUrl: 'https://ctv.timestravel.vn/f.webp', prices: [{ retailPrice: 840000 }] }
  ];

  const hotelsIndex = [
    { id: 'h-clean', gid: '101', hotelName: 'CLEAN RESORT 5*', pricingStatus: 'READY' },
    { id: 'h-lechamp', gid: '202', hotelName: 'LE CHAMP TÚ LỆ 4*', pricingStatus: 'READY' },
    { id: 'h-empty', gid: '303', hotelName: 'EMPTY MIRROR HOTEL 4*', pricingStatus: 'READY' },
    { id: 'h-broken-txt', gid: '404', hotelName: 'BROKEN TEXT HOTEL 4*', pricingStatus: 'READY' }
  ];

  const hotelDocs = {
    'h-clean': {
      id: 'h-clean', hotelName: 'CLEAN RESORT 5*',
      sheetMirror: {
        mv: 2, sp: [{}],
        blocks: [{
          type: 'table', hr: 1, isRoomRateTable: true,
          rows: [
            [{ t: 'HẠNG PHÒNG' }, { t: 'Giá' }],
            [{ t: 'Deluxe' }, { t: '2.500.000', n: 2500000, m: 1 }]
          ]
        }]
      }
    },
    'h-lechamp': {
      id: 'h-lechamp', hotelName: 'LE CHAMP TÚ LỆ 4*',
      sheetMirror: {
        mv: 2, sp: [{}],
        blocks: [
          {
            type: 'table', hr: 1, isRoomRateTable: true,
            rows: [
              [{ t: 'HẠNG PHÒNG' }, { t: 'Số khách' }, { t: 'Thứ 2-5' }, { t: 'Thứ 6-7' }],
              [{ t: 'Nhà Chan' }, { t: '2 NL' }, { t: '2.300.000', n: 2300000, m: 1 }, { t: '2.700.000', n: 2700000, m: 1 }]
            ]
          },
          { type: 'program_banner', text: 'BẢN THUNG', bg: '#fde5d4' },
          {
            type: 'table', hr: 0, isRoomRateTable: false,
            rows: [
              [{ t: 'Thung Suối' }, { t: '2 NL' }, { t: '2.800.000' }, { t: '3.200.000' }]
            ]
          }
        ]
      }
    },
    'h-empty': { id: 'h-empty', hotelName: 'EMPTY MIRROR HOTEL 4*', sheetMirror: { mv: 2, sp: [{}], blocks: [] } },
    'h-broken-txt': {
      id: 'h-broken-txt', hotelName: 'BROKEN TEXT HOTEL 4*',
      sheetMirror: {
        mv: 2, sp: [{}],
        blocks: [
          { type: 'table', hr: 1, isRoomRateTable: true, rows: [[{ t: 'HẠNG PHÒNG' }, { t: 'Giá' }], [{ t: 'Std' }, { t: '1.500.000', n: 1500000, m: 1 }]] },
          { type: 'text_block', lines: [{ t: 'Ghi chú hỏng [object Object]' }] }
        ]
      }
    }
  };

  const repeatedFanNote = '• Dưới 1m miễn; 1m–1m39 giá trẻ em theo quy định công viên.';
  const ticketsIndex = [
    { id: 'tk-sw-clean', title: 'VinWonders Nha Trang', prices: [{ retailPrice: 950000, agencyPrice: 880000 }], notes: ['• Áp dụng toàn năm 2026'] },
    { id: 'tk-sw-fan', title: 'Sun World Fansipan Legend', prices: [{ retailPrice: 800000, agencyPrice: 740000 }], notes: [repeatedFanNote + '\n' + repeatedFanNote] },
    { id: 'tk-sw-hl', title: 'SunWorld Hạ Long', prices: [{ retailPrice: 350000, agencyPrice: 310000 }], notes: ['HẾT HẠN'] }
  ];

  let stampPatched = false;
  let edgeInvalidated = false;

  const AUDIT_BOOK_ID = 'BOOK_AUDIT_TEST_123456789012';
  const AUDIT_PROD_ID = 'PROD_AUDIT_TEST_098765432109';
  const AUDIT_VK = 'b'.repeat(64);
  const ctx = createGasVmSandbox({
    props: {
      CTV_MODE: 'FULL_COPY',
      CTV_BOOK: AUDIT_BOOK_ID,
      CTV_QA_BOOK: AUDIT_BOOK_ID,
      CTV_PRODUCTION_BOOK: AUDIT_PROD_ID,
      CTV_ALLOWLIST: 'ALL_CATALOG',
      CTV_APPROVE_ALL_COPY: 'YES',
      CTV_FS_PROJECT_ID: 'proj-audit',
      CTV_FS_API_KEY: 'fake-api-key',
      CTV_FS_EMAIL: 'bot@audit.local',
      CTV_FS_PASSWORD: 'fake-password',
      CTV_FS_VAULT_KEY: AUDIT_VK,
      CTV_SECRET: 'test-audit-secret-at-least-32-chars-long-0002',
      TT_BRIDGE_HMAC_SECRET: 'test-edge-hmac-secret-32-chars-0003'
    },
    SpreadsheetApp: {
      openById: () => ({ getId: () => AUDIT_BOOK_ID, getName: () => 'AUDIT FULL COPY', getSheets: () => [], getSheetByName: () => null }),
      getActiveSpreadsheet: () => null,
      flush: () => {}
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        if (url.includes('identitytoolkit.googleapis.com')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ idToken: 'fake-audit-token' }) };
        }
        if (url.includes('portal_public/stamp') && opts && opts.method === 'patch') {
          stampPatched = true;
          return { getResponseCode: () => 200, getContentText: () => '{}' };
        }
        if (url.includes('catalog-edge')) {
          edgeInvalidated = true;
          return { getResponseCode: () => 200, getContentText: () => '{"ok":true}' };
        }
        if (url.includes('/meta/index')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { itemsJson: { stringValue: JSON.stringify(hotelsIndex) } } }) };
        }
        if (url.includes('portal_public/tickets_index')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { json: { stringValue: JSON.stringify(ticketsIndex) } } }) };
        }
        if (url.includes('portal_public/landtours_index')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { json: { stringValue: JSON.stringify(canonicalLandtours) } } }) };
        }
        if (url.includes('sheets.googleapis.com')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ spreadsheetId: AUDIT_BOOK_ID, sheets: [] }) };
        }
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      },
      fetchAll: (reqs) => reqs.map(r => {
        const m = r.url.match(/\/hotels\/([^/?]+)/);
        const hid = m ? m[1] : '';
        const doc = hotelDocs[hid];
        if (!doc) return { getResponseCode: () => 404, getContentText: () => '{}' };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { productJson: { stringValue: JSON.stringify(doc) } } }) };
      })
    }
  });

  const audit = ctx.sandbox.AUDIT_ALL_332_HOTELS_AND_TICKETS_NOW();
  assert.equal(audit.ok, true);
  assert.equal(audit.totals.hotelsAudited, 4);
  assert.equal(audit.totals.ticketParksAudited, 3);
  assert.equal(audit.landtourHealth.ok, true);
  assert.equal(audit.landtourHealth.count, 7);

  assert.equal(audit.splitRoomTableHotels.length, 1);
  assert.equal(audit.splitRoomTableHotels[0].id, 'h-lechamp');
  assert.ok(audit.splitRoomTableHotels[0].reasons.some(r => r.includes('BẢN THUNG')));
  assert.ok(audit.splitRoomTableHotels[0].reasons.some(r => r.includes('LOST_M1')));

  assert.equal(audit.zeroPriceOrEmptyMirrorHotels.length, 1);
  assert.equal(audit.zeroPriceOrEmptyMirrorHotels[0].id, 'h-empty');

  assert.equal(audit.brokenTextBlockHotels.length, 1);
  assert.equal(audit.brokenTextBlockHotels[0].id, 'h-broken-txt');

  assert.equal(audit.ticketParksWithDupOrJunk.length, 2);
  assert.deepEqual(Array.from(audit.ticketParksWithDupOrJunk.map(x => x.id)).sort(), ['tk-sw-fan', 'tk-sw-hl']);

  // Flagged GIDs persisted into PropertiesService under AUDIT_FLAGGED_HOTEL_GIDS_V6_11
  const savedFlagged = JSON.parse(ctx.propsStore.get('AUDIT_FLAGGED_HOTEL_GIDS_V6_11') || '[]');
  assert.deepEqual(Array.from(savedFlagged).sort(), ['202', '303', '404']);

  // Verify RESYNC_AFFECTED_HOTELS_AND_TICKETS_V6_11 runs ticket sync + flagged hotels + bumps stamp & invalidates Edge
  const resync = ctx.sandbox.RESYNC_AFFECTED_HOTELS_AND_TICKETS_V6_11({ skipAutoAudit: true });
  assert.equal(resync.ok, true);
  assert.equal(resync.partial, false);
  assert.equal(resync.totalTargetGids, 3);
  assert.equal(resync.stampBumped, true);
  assert.equal(stampPatched, true, 'portal_public/stamp MUST be patched');
  assert.equal(edgeInvalidated, true, 'notifyEdgeInvalidate MUST be called');
});

// =========================================================================
// 6. Timeout-Proof onChange / syncDirtyHotelGidsV4_ (fixes 360.776s Hub error)
// =========================================================================
test('6. syncDirtyHotelGidsV4_ & processDirtyBatchByDomain_ respect hardBudgetMs and re-enqueue remainingGids (0% onChange 360s timeout)', () => {
  const VALID_BOOK_ID = 'BOOK_ONCHANGE_TEST_1234567890';
  const VALID_PROD_ID = 'PROD_ONCHANGE_TEST_0987654321';
  const VALID_VK = 'c'.repeat(64);
  const totalHotels = 56;
  const mockSheetsMeta = [
    { properties: { sheetId: 1, title: 'DANH MỤC KS', hidden: false, gridProperties: { rowCount: 20, columnCount: 6 } } },
    { properties: { sheetId: 2, title: 'THÔNG TIN LIÊN HỆ', hidden: false, gridProperties: { rowCount: 20, columnCount: 6 } } },
    ...Array.from({ length: totalHotels }, (_, i) => ({
      properties: { sheetId: 2000 + i, title: `NT_HOTEL_${i + 1} 5*`, hidden: false, gridProperties: { rowCount: 20, columnCount: 5 } }
    }))
  ];
  let ctxRef = null;
  ctxRef = createGasVmSandbox({
    useFakeClock: true,
    props: {
      CTV_MODE: 'FULL_COPY',
      CTV_BOOK: VALID_BOOK_ID,
      CTV_QA_BOOK: VALID_BOOK_ID,
      CTV_PRODUCTION_BOOK: VALID_PROD_ID,
      CTV_ALLOWLIST: 'ALL_CATALOG',
      CTV_APPROVE_ALL_COPY: 'YES',
      CTV_FS_PROJECT_ID: 'proj-chg',
      CTV_FS_API_KEY: 'fake-api-key',
      CTV_FS_EMAIL: 'bot@chg.local',
      CTV_FS_PASSWORD: 'fake-password',
      CTV_FS_VAULT_KEY: VALID_VK,
      CTV_SECRET: 'test-onchange-secret-at-least-32-chars-0004'
    },
    SpreadsheetApp: {
      openById: () => ({ getId: () => VALID_BOOK_ID, getName: () => 'FULL COPY ONCHANGE', getSheets: () => [], getSheetByName: () => null }),
      getActiveSpreadsheet: () => null,
      flush: () => {}
    },
    UrlFetchApp: {
      fetch: (url) => {
        if (url.includes('identitytoolkit.googleapis.com')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ idToken: 'fake-chg-token' }) };
        }
        if (url.includes('includeGridData=true')) {
          ctxRef.advanceTime(80000);
          const mRanges = [...url.matchAll(/ranges=([^&]+)/g)].map(m => decodeURIComponent(m[1]));
          const sheets = mRanges.map(r => {
            const title = (r.match(/^'([^']+)'!/) || [])[1] || '';
            const found = mockSheetsMeta.find(s => s.properties.title === title);
            return {
              properties: found ? found.properties : { sheetId: 9999, title },
              data: [{ rowData: Array.from({ length: 6 }, () => ({ values: [{ formattedValue: 'Row' }] })) }]
            };
          });
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ sheets }) };
        }
        if (url.includes('sheets.googleapis.com')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ spreadsheetId: VALID_BOOK_ID, sheets: mockSheetsMeta }) };
        }
        if (url.includes('/meta/index')) {
          const idx = Array.from({ length: totalHotels }, (_, i) => {
            const gid = String(2000 + i);
            const id = ctxRef.CTV.hash(gid, 'product').slice(0, 32);
            return { id, publicId: id, gid, hotelName: `NT_HOTEL_${i + 1}`, h: 'old', hs: '', u: 1700000000 };
          });
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { itemsJson: { stringValue: JSON.stringify(idx) } } }) };
        }
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      },
      fetchAll: (reqs) => reqs.map(() => ({ getResponseCode: () => 200, getContentText: () => '{}' }))
    }
  });

  const gids24 = Array.from({ length: 24 }, (_, i) => String(2000 + i));
  const res = ctxRef.CTVNative.syncDirtyHotelGidsV4_(gids24, { hardBudgetMs: 120000 });
  assert.equal(res.ok, true);
  assert.equal(res.partial, true, 'syncDirtyHotelGidsV4_ MUST stop early when hardBudgetMs is reached');
  assert.equal(res.remainingGids.length, 8, 'After 2 chunks of 8 (160s > 120s), remaining 8 gids must be returned for continuation');
});
