'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const GAS_DIR = __pWork("RC6", "SOURCE-PRIVATE", "gas");

function createMockWorkbook() {
  const props = new Map([
    ['CTV_MODE', 'FULL_COPY'],
    ['CTV_QA_BOOK', 'fake-Sheet3-Copy-12345678'],
    ['CTV_PRODUCTION_BOOK', 'fake-Prod-Original-12345678'],
    ['CTV_ALLOWLIST', 'ALL_CATALOG'],
    ['CTV_APPROVE_ALL_COPY', 'YES'],
    ['CTV_SECRET', 'crud-lifecycle-test-secret-32-chars-ok']
  ]);
  const docProps = new Map();
  const cacheMap = new Map();
  let nextGid = 1000;
  let activeSheet = null;
  const sheets = [];

  const makeRule = (list) => ({
    getAllowInvalid: () => false,
    getCriteriaType: () => 1,
    getCriteriaValues: () => [list]
  });

  function makeSheet(name, initialRows = [], gid = nextGid++, hidden = false) {
    let sheetName = name;
    let isHidden = hidden;
    const rows = initialRows.map(r => r.slice());
    const validations = new Map();
    const sheetObj = {
      getName: () => sheetName,
      setName: (n) => { sheetName = n; },
      getSheetId: () => gid,
      isSheetHidden: () => isHidden,
      hideSheet: () => { isHidden = true; },
      showSheet: () => { isHidden = false; },
      getLastRow: () => {
        for (let i = rows.length - 1; i >= 0; i--) {
          if ((rows[i] || []).some(v => v !== '' && v !== null && v !== undefined)) return i + 1;
        }
        return 0;
      },
      getLastColumn: () => {
        let maxC = 0;
        for (const r of rows) {
          if (!r) continue;
          for (let j = r.length - 1; j >= 0; j--) {
            if (r[j] !== '' && r[j] !== null && r[j] !== undefined) { maxC = Math.max(maxC, j + 1); break; }
          }
        }
        return maxC;
      },
      getMaxRows: () => Math.max(400, rows.length + 20),
      getMaxColumns: () => 20,
      insertRowsAfter() {},
      insertColumnsAfter() {},
      hideColumns() {},
      clearContents() { rows.length = 0; validations.clear(); },
      deleteRow(rowIndex) { rows.splice(rowIndex - 1, 1); },
      insertRowAfter(rowIndex) { rows.splice(rowIndex, 0, []); },
      copyTo(targetBook) {
        const cloned = makeSheet(sheetName + ' Copy', rows.map(r => r.slice()), nextGid++, false);
        for (const [k, v] of validations.entries()) cloned._validations.set(k, v);
        targetBook._addSheet(cloned);
        return cloned;
      },
      _rows: rows,
      _validations: validations,
      getDataRange() {
        return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
      },
      getRange(r, c, n = 1, m = 1) {
        if (typeof r === 'string') {
          const mm = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(r.toUpperCase());
          const colIdx = s => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
          const c0 = colIdx(mm[1]), r0 = Number(mm[2]), c1 = mm[3] ? colIdx(mm[3]) : c0, r1 = mm[4] ? Number(mm[4]) : r0;
          return this.getRange(r0, c0, r1 - r0 + 1, c1 - c0 + 1);
        }
        const grid = () => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? ''));
        return {
          getSheet: () => sheetObj,
          getValues: grid,
          getValue: () => grid()[0][0],
          getFormula: () => '',
          setFormula() {},
          setFormulas() {},
          getDisplayValues: () => grid().map(x => x.map(v => v === null || v === undefined ? '' : String(v))),
          getNumRows: () => n,
          getNumColumns: () => m,
          getMergedRanges: () => [],
          getDataValidations: () => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => validations.get((r + i) + ':' + (c + j)) || null)),
          setDataValidation(rule) { for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) validations.set((r + i) + ':' + (c + j), rule); },
          setDataValidations(mat) { mat.forEach((rw, i) => rw.forEach((v, j) => { if (v) validations.set((r + i) + ':' + (c + j), v); })); },
          getBackgrounds: () => grid().map(x => x.map(() => '#ffffff')),
          setBackgrounds() {},
          getFontWeights: () => grid().map(x => x.map(() => 'normal')),
          setFontWeights() {},
          setValue(v) { rows[r - 1] ||= []; rows[r - 1][c - 1] = v; },
          setValues(vals) { vals.forEach((rw, i) => { rows[r - 1 + i] ||= []; rw.forEach((v, j) => { rows[r - 1 + i][c - 1 + j] = v; }); }); },
          clearContent() { for (let i = 0; i < n; i++) if (rows[r - 1 + i]) for (let j = 0; j < m; j++) rows[r - 1 + i][c - 1 + j] = ''; },
          copyTo(dst) {
            dst.setValues(grid());
            dst.setDataValidations(Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => validations.get((r + i) + ':' + (c + j)) || null)));
          },
          createTextFinder(val) {
            return {
              matchEntireCell() { return this; },
              findAll: () => grid().flatMap((rw, i) => String(rw[0]) === String(val) ? [{ getRow: () => r + i }] : [])
            };
          }
        };
      }
    };
    return sheetObj;
  }

  // Build TEMPLATE_CHUAN_TIMES matching real Sheet 3 40-row layout!
  const tplRows = Array.from({ length: 40 }, () => []);
  tplRows[0] = ['', '[TÊN KHÁCH SẠN]'];
  tplRows[1] = ['GIÁ CTV TIMES TRAVEL', '★★★★★  |  [HẠNG SAO]'];
  tplRows[2] = ['← Danh mục khách sạn', '📍 Địa chỉ: [ĐỊA CHỈ ĐẦY ĐỦ]'];
  tplRows[3] = ['', '☎ Hotline: 0969024222'];
  tplRows[4] = ['', '🌐 Website: https://timestravel.vn'];
  tplRows[11] = ['PROMOTION / ƯU ĐÃI · GIÁ MỞ BÁN 2026'];
  tplRows[12] = ['HẠNG PHÒNG', 'Số khách', '01/01/2026 - 31/12/2026\nVNĐ/phòng/đêm'];
  tplRows[13] = ['', '2 NL', 'Trong tuần'];
  tplRows[14] = ['[HẠNG PHÒNG 01]', '2 NL', ''];
  tplRows[15] = ['[HẠNG PHÒNG 02]', '2 NL', ''];
  tplRows[17] = ['ĐIỀU KIỆN ÁP DỤNG'];
  tplRows[18] = [''];
  tplRows[19] = ['BAO GỒM'];
  tplRows[20] = [''];
  tplRows[21] = ['CHÍNH SÁCH TRẺ EM'];
  tplRows[22] = [''];
  tplRows[23] = ['PHỤ THU / GIƯỜNG PHỤ'];
  tplRows[24] = [''];
  tplRows[25] = ['GHI CHÚ'];
  tplRows[26] = [''];
  tplRows[27] = ['THÔNG TIN LƯU TRÚ'];
  tplRows[28] = ['Giờ nhận phòng', '14:00'];
  tplRows[29] = ['Giờ trả phòng', '12:00'];
  tplRows[30] = ['HỢP ĐỒNG 2026'];
  tplRows[31] = [''];
  tplRows[32] = ['Trạng thái duyệt', 'Đang sửa'];

  const tplSheet = makeSheet('TEMPLATE_CHUAN_TIMES', tplRows, 50);
  tplSheet.getRange(33, 2).setDataValidation(makeRule(['Đang sửa', 'Đã duyệt']));
  const catSheet = makeSheet('DANH MỤC KS TOÀN QUỐC', Array.from({ length: 10 }, () => []), 1);
  sheets.push(catSheet, tplSheet);
  activeSheet = catSheet;

  const book = {
    getName: () => 'TEST RC1 - Sheet 3 Mock',
    getId: () => props.get('CTV_QA_BOOK'),
    getUrl: () => 'https://docs.google.com/spreadsheets/d/fake',
    getSheets: () => sheets.slice(),
    getSheetByName: (n) => sheets.find(s => s.getName() === n) || null,
    getActiveSheet: () => activeSheet,
    setActiveSheet: (s) => { activeSheet = s; },
    toast() {},
    _addSheet: (s) => { sheets.push(s); return s; },
    insertSheet: (n) => { const s = makeSheet(n || ('Trang tính ' + nextGid), [], nextGid++, false); sheets.push(s); activeSheet = s; return s; },
    deleteSheet: (s) => { const i = sheets.indexOf(s); if (i >= 0) sheets.splice(i, 1); if (activeSheet === s) activeSheet = sheets[0] || null; }
  };

  const ctx = vm.createContext({
    Date, console: { warn() {}, log() {} },
    CacheService: { getScriptCache: () => ({ get: k => cacheMap.get(k) ?? null, put: (k, v) => cacheMap.set(k, v), remove: k => cacheMap.delete(k) }) },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: k => props.get(k) ?? null, getProperties: () => Object.fromEntries(props.entries()), setProperty: (k, v) => props.set(k, String(v)), setProperties: o => Object.entries(o).forEach(([k, v]) => props.set(k, String(v))), deleteProperty: k => props.delete(k) }),
      getDocumentProperties: () => ({ getProperty: k => docProps.get(k) ?? null, setProperty: (k, v) => docProps.set(k, String(v)) })
    },
    Utilities: {
      computeDigest: (_, x) => [...crypto.createHash('sha256').update(x).digest()],
      computeHmacSha256Signature: (x, k) => [...crypto.createHmac('sha256', k).update(x).digest()],
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, getUuid: crypto.randomUUID
    },
    SpreadsheetApp: {
      openById: () => book,
      getActiveSpreadsheet: () => book,
      flush() {},
      CopyPasteType: { PASTE_NORMAL: 1, PASTE_FORMAT: 2 },
      DataValidationCriteria: { VALUE_IN_LIST: 1, VALUE_IN_RANGE: 2 },
      newDataValidation: () => ({
        requireValueInList: (list) => ({ setAllowInvalid: () => ({ build: () => makeRule(list) }) })
      })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }),
      getDocumentLock: () => ({ tryLock: () => true, releaseLock() {} })
    }
  });

  for (const f of ['AutoCatalog', 'Config', 'Parser', 'FirestoreSync', 'GmailDealWatcher', 'SyncEngine', 'WebAppApi', 'MenuAndTriggers']) {
    vm.runInContext(fs.readFileSync(path.join(GAS_DIR, f + '.gs'), 'utf8'), ctx);
  }

  // Provision valid access code in _ACCESS_CONTROL
  const code = 'TTCTV_crud_test_access_code_1234567890';
  ctx.code = code;
  const hash = vm.runInContext("CTV.hash(code,'access-code')", ctx);
  const acl = makeSheet('_ACCESS_CONTROL', [
    ['codeHash', 'scopes', 'expiresAt', 'revoked', 'productIds', 'mode'],
    [hash, 'catalog:read detail:read inventory:read', '2099-01-01T00:00:00Z', false, '*', 'FULL_COPY']
  ], 99, true);
  book._addSheet(acl);

  const api = (body) => {
    ctx.e = { parameter: {}, postData: { contents: JSON.stringify({ ...body, accessCode: code }) } };
    return vm.runInContext("CTVWeb.handle('POST', e)", ctx);
  };

  return { book, ctx, api, code, makeSheet };
}

test('CRUD Lifecycle (8 scenarios): Add template -> Fill all fields -> Edit -> Delete row -> Rename -> Draft -> Hide -> Delete tab', async () => {
  if (!fs.existsSync(GAS_DIR)) return;
  const { quoteStay } = await import(pathToFileURL(path.join(ROOT, 'src/PricingEngine.js')).href);
  const { book, ctx, api } = createMockWorkbook();

  // SCENARIO 1: Click '+' to add a blank sheet -> onChange(INSERT_GRID) auto-applies TEMPLATE_CHUAN_TIMES with 'Đang sửa' (NOT published yet)
  const blankTab = book.insertSheet('Trang tính 356');
  ctx.ev = { source: book, changeType: 'INSERT_GRID' };
  vm.runInContext('typeof handleStructureChangeInternal_ === "function" ? handleStructureChangeInternal_(ev) : timesOnStructureChange_(ev)', ctx);
  assert.equal(blankTab.getRange('A13').getValue(), 'HẠNG PHÒNG', 'Blank tab must receive TEMPLATE_CHUAN_TIMES layout');
  assert.equal(blankTab.getRange('B33').getValue(), 'Đang sửa', 'New blank tab must default to Đang sửa');
  assert.equal(api({ action: 'catalog' }).items.length, 0, 'Draft blank tab must NOT leak onto website');
  book.deleteSheet(blankTab);

  // SCENARIO 2: Menu "Thêm khách sạn mới (từ mẫu chuẩn)" -> ĐN_TEST RESORT 5* in Đang sửa (still hidden from web)
  const created = vm.runInContext("TT_CREATE_HOTEL_FROM_TEMPLATE_({regionCode:'ĐN',hotelName:'TEST RESORT',stars:'5',status:'Đang sửa'})", ctx);
  assert.equal(created.name, 'ĐN_TEST RESORT 5*');
  const hotelSheet = created.sheet;
  const hotelId = vm.runInContext(`CTV.hash('${created.gid}','product').slice(0,32)`, ctx);
  vm.runInContext(`syncSingleTab(${created.gid})`, ctx);
  assert.equal(api({ action: 'catalog' }).items.some(x => x.id === hotelId), false, 'New menu hotel in Đang sửa must stay unpublished');

  // SCENARIO 3: Fill Prices + Includes + Children + Surcharges + Conditions + Check-in/out + Notes + Contract -> Switch to 'Đã duyệt'
  hotelSheet.getRange('A15:C16').setValues([
    ['Deluxe Ocean', '2 NL', 1500000],
    ['Suite Panorama', '2 NL', 2600000]
  ]);
  hotelSheet.getRange('A19').setValue('Áp dụng khách nội địa FIT, đặt trước 5 ngày.');
  hotelSheet.getRange('A21').setValue('Ăn sáng buffet cho 2 khách và miễn phí bể bơi.');
  hotelSheet.getRange('A23').setValue('Trẻ dưới 6 tuổi miễn phí; 6-11 tuổi phụ thu 250.000đ/đêm.');
  hotelSheet.getRange('A25').setValue('Phụ thu giường phụ: 650.000đ/đêm.');
  hotelSheet.getRange('A27').setValue('Xuất hóa đơn VAT trong 3 ngày sau trả phòng.');
  hotelSheet.getRange('A32').setValue('Chính sách hợp đồng 2026 giữ nguyên quyền lợi ưu tiên nâng hạng.');
  hotelSheet.getRange('B33').setValue('Đã duyệt');

  // Fire onEdit trigger!
  ctx.editEv = { source: book, range: hotelSheet.getRange('B33') };
  vm.runInContext('typeof handleEditInternal_ === "function" ? handleEditInternal_(editEv) : timesMarkEdit_(editEv)', ctx);

  const cat3 = api({ action: 'catalog' });
  assert.equal(cat3.items.length, 1);
  assert.equal(cat3.items[0].minPrice, 1500000);
  const det3 = api({ action: 'detail', publicId: hotelId });
  assert.equal(det3.ok, true);
  assert.equal(det3.product.programs.length, 2, 'Both PROMOTION and HỢP ĐỒNG must sync');
  const promo3 = det3.product.programs[0];
  assert.ok(promo3.includes.some(x => x.text.includes('buffet')), 'Includes must sync');
  assert.ok(promo3.children.some(x => x.text.includes('250.000')), 'Children policy must sync');
  assert.ok(promo3.surcharges.some(x => x.text.includes('650.000')), 'Surcharges must sync');
  assert.ok(promo3.conditions.some(x => x.text.includes('14:00')), 'Check-in time 14:00 must sync');
  assert.ok(promo3.notes.some(x => x.includes('VAT')), 'Notes with numbers (3 ngày) must sync');
  assert.ok(det3.product.stayInfo.some(x => x.includes('14:00')), 'stayInfo must sync');

  const q3 = quoteStay(det3.product, { from: '2026-12-14', to: '2026-12-16', rooms: 1, adults: 2, ages: [], market: 'domestic', segment: 'FIT', margin: 0, marginType: 'total' }, { allowReference: true });
  assert.equal(q3.ok, true);
  assert.equal(q3.offers[0].customerTotal, 3000000, '2 nights x 1.500.000 = 3.000.000');

  // SCENARIO 4: Edit price + add surcharge via onEdit & INSERT_ROW -> revision bumps & web updates immediately!
  hotelSheet.getRange('C15').setValue(1850000);
  hotelSheet.getRange('A25').setValue('Phụ thu giường phụ: 750.000đ/đêm; Gala 31/12: 1.200.000đ.');
  ctx.editEv = { source: book, range: hotelSheet.getRange('C15') };
  vm.runInContext('typeof handleEditInternal_ === "function" ? handleEditInternal_(editEv) : timesMarkEdit_(editEv)', ctx);
  const det4 = api({ action: 'detail', publicId: hotelId });
  assert.notEqual(det4.revision, det3.revision, 'Revision must bump on price edit');
  assert.equal(det4.product.programs[0].prices[0].rows[0].rates[0].amount, 1850000);
  assert.ok(det4.product.programs[0].surcharges.some(x => x.text.includes('Gala 31/12')));

  // SCENARIO 5: Delete second room row (Suite Panorama) via REMOVE_ROW -> disappears from web!
  hotelSheet.deleteRow(16);
  book.setActiveSheet(hotelSheet);
  ctx.ev = { source: book, changeType: 'REMOVE_ROW' };
  vm.runInContext('typeof handleStructureChangeInternal_ === "function" ? handleStructureChangeInternal_(ev) : timesOnStructureChange_(ev)', ctx);
  const det5 = api({ action: 'detail', publicId: hotelId });
  const roomNames5 = Array.from(det5.product.programs[0].prices[0].rows, r => r.room);
  assert.deepEqual(roomNames5, ['Deluxe Ocean'], 'Deleted room row must be removed immediately');

  // SCENARIO 6: Rename tab -> updates hotel name without duplicating; switch back to 'Đang sửa' -> preserves last approved snapshot safely
  hotelSheet.setName('ĐN_TEST RESORT LUXURY 5*');
  hotelSheet.getRange('B1').setValue('TEST RESORT LUXURY 5*');
  ctx.ev = { source: book, changeType: 'OTHER' };
  vm.runInContext('typeof handleStructureChangeInternal_ === "function" ? handleStructureChangeInternal_(ev) : timesOnStructureChange_(ev)', ctx);
  const cat6 = api({ action: 'catalog' });
  assert.equal(cat6.items.length, 1, 'Renaming must NOT duplicate hotel');
  assert.match(cat6.items[0].hotelName, /LUXURY/i);

  // Switch back to Đang sửa + change price temporarily -> web MUST keep previous approved 1.850.000!
  const apprPos = vm.runInContext(`TT_FIND_APPROVAL_CELL_(SpreadsheetApp.getActiveSpreadsheet().getActiveSheet())`, ctx);
  hotelSheet.getRange(apprPos.row, apprPos.col).setValue('Đang sửa');
  hotelSheet.getRange('C15').setValue(9999999);
  ctx.editEv = { source: book, range: hotelSheet.getRange('C15') };
  vm.runInContext('typeof handleEditInternal_ === "function" ? handleEditInternal_(editEv) : timesMarkEdit_(editEv)', ctx);
  const detDraft = api({ action: 'detail', publicId: hotelId });
  assert.equal(detDraft.product.programs[0].prices[0].rows[0].rates[0].amount, 1850000, 'Draft edit must keep previous approved price');
  hotelSheet.getRange(apprPos.row, apprPos.col).setValue('Đã duyệt');

  // SCENARIO 7: Hide tab -> onChange immediately removes from web catalog & detail returns 404!
  hotelSheet.hideSheet();
  ctx.ev = { source: book, changeType: 'OTHER' };
  vm.runInContext('typeof handleStructureChangeInternal_ === "function" ? handleStructureChangeInternal_(ev) : timesOnStructureChange_(ev)', ctx);
  assert.equal(api({ action: 'catalog' }).items.length, 0, 'Hidden tab must be removed immediately');
  assert.equal(api({ action: 'detail', publicId: hotelId }).status, 404, 'Hidden tab detail must return 404');

  // Unhide -> re-appears immediately!
  hotelSheet.showSheet();
  book.setActiveSheet(hotelSheet);
  ctx.ev = { source: book, changeType: 'OTHER' };
  vm.runInContext('typeof handleStructureChangeInternal_ === "function" ? handleStructureChangeInternal_(ev) : timesOnStructureChange_(ev)', ctx);
  assert.equal(api({ action: 'catalog' }).items.length, 1, 'Unhidden tab must reappear immediately');

  // SCENARIO 8: Delete tab -> onChange(REMOVE_GRID) removes cleanly from catalog & detail (404)!
  book.deleteSheet(hotelSheet);
  ctx.ev = { source: book, changeType: 'REMOVE_GRID' };
  vm.runInContext('typeof handleStructureChangeInternal_ === "function" ? handleStructureChangeInternal_(ev) : timesOnStructureChange_(ev)', ctx);
  assert.equal(api({ action: 'catalog' }).items.length, 0, 'Deleted tab must disappear from catalog immediately');
  assert.equal(api({ action: 'detail', publicId: hotelId }).status, 404, 'Deleted tab detail must return 404');
});
