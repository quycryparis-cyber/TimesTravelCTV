'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

const gasDir = __pWork("RC6", "SOURCE-PRIVATE", "gas");
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');

function mockSheet(name, gid, grid) {
  return {
    getName: () => name,
    getSheetId: () => gid,
    isSheetHidden: () => false,
    getLastRow: () => grid.length,
    getLastColumn: () => Math.max(0, ...grid.map(r => r.length)),
    getRange: (r, c, nr, nc) => {
      const slice = Array.from({ length: nr }, (_, i) =>
        Array.from({ length: nc }, (_, j) => (grid[r - 1 + i] && grid[r - 1 + i][c - 1 + j]) ?? '')
      );
      return {
        getDisplayValues: () => slice.map(row => row.map(v => String(v ?? ''))),
        getValues: () => slice,
        getBackgrounds: () => slice.map(row => row.map(() => '#ffffff')),
        getFontWeights: () => slice.map(row => row.map(() => 'normal')),
        getRichTextValues: () => slice.map(row => row.map(() => ({ getLinkUrl: () => null, getRuns: () => [] })))
      };
    }
  };
}

test('v3.4 appsscript.json: includes drive.readonly and gmail.readonly scopes for Album & Gmail auto-sync', () => {
  const manifest = JSON.parse(fs.readFileSync(gasDir + '/appsscript.json', 'utf8'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/drive') || manifest.oauthScopes.includes('https://www.googleapis.com/auth/drive.readonly'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/gmail.readonly'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/script.external_request'));
});

test('v3.4 MergedCode.gs: syntax-clean, v3.4 version, 15-min FULL_COPY DIRTY sweep, and all 4 edit hooks wired', () => {
  const src = fs.readFileSync(gasDir + '/MergedCode.gs', 'utf8');
  new vm.Script(src, { filename: 'MergedCode.gs' });
  assert.match(src, /const version='v\d+\.\d+-pro-331'/);
  assert.match(src, /everyMinutes\(15\)/);
  assert.match(src, /function timesQuarterHourSync_\(\)/);
  assert.match(src, /const dirtyPrefix=CTV\.key\(cfg,'DIRTY_'\)/);
  assert.match(src, /CTVSync\.syncCompanyDirectory\(e\.source\)/);
  assert.match(src, /CTVSync\.syncLandtoursFromSheet\(e\.source\)/);
  assert.match(src, /CTVSync\.syncInventoryFromSheet\(e\.source\)/);
  assert.match(src, /function pushLandtours\(items\)/);
  assert.match(src, /function pushInventory\(items\)/);
  assert.match(src, /function pushDirectory\(directoryObj\)/);
});

test('v3.4 SyncEngine: parses Directory, Landtours (Sheet->Web merging DB), Inventory, and Fallback Album/Metadata', () => {
  const pushed = { directory: null, landtours: null, inventory: null };
  const sandbox = {
    console,
    Utilities: { getUuid: () => crypto.randomUUID() },
    CTV: {
      config: () => ({ mode: 'FULL_COPY', book: 'copy-book', allCatalog: true }),
      hash: (v, salt) => sha256(String(salt || '') + ':' + String(v || '')),
      digest: v => sha256(String(v || '')),
      catalogRecord: () => null,
      openSource: () => mockBook
    },
    CTVFirestore: {
      enabled: () => true,
      pushDirectory: d => { pushed.directory = d; return true; },
      pushLandtours: items => { pushed.landtours = items; return true; },
      pushInventory: items => { pushed.inventory = items; return true; }
    },
    DriveApp: {
      getFolderById: () => ({
        getFiles: () => {
          let i = 0;
          const arr = [{ getMimeType: () => 'image/jpeg', getId: () => 'FILEID12345678901', getName: () => 'Lobby.jpg' }];
          return { hasNext: () => i < arr.length, next: () => arr[i++] };
        },
        getFolders: () => ({ hasNext: () => false })
      })
    }
  };
  const dirSheet = mockSheet('THÔNG TIN LIÊN HỆ', 1, [
    ['TIMES TRAVEL'], [], [], [],
    ['HOTLINE', 'WEBSITE', 'WEB VÉ', 'FB', 'ZALO'],
    ['0969.024.222', 'https://www.timestravel.vn', 'http://combovere.net/', 'https://www.facebook.com/timestravel.com.vn', 'https://zalo.me/g/hhqzzj354'],
    [], [], ['DANH SÁCH NHÂN SỰ'],
    ['STT', 'HỌ VÀ TÊN', 'CHỨC DANH', 'ĐIỆN THOẠI / ZALO', 'EMAIL'],
    ['1', 'Mai Khánh Linh', 'Founder & DOS', '0969.024.222', 'founder@timestravel.vn'],
    ['2', 'Phạm Quang Huy', 'CEO', '0342.333.999', 'ceo@timestravel.vn']
  ]);
  const ltSheet = mockSheet('LAND TOUR ĐÀ NẴNG', 2, [
    ['BẢNG GIÁ LAND TOUR ĐÀ NẴNG'],
    ['STT', 'LỊCH TRÌNH', 'CHƯƠNG TRÌNH TOUR', 'KHỞI HÀNH', 'GIÁ KHÁCH LẺ', 'GIÁ ĐẠI LÝ'],
    ['1', 'ĐN – BÀ NÀ HILLS', 'Khám phá Cầu Vàng & Buffet trưa', '08h00 – 17h00', '1.350.000', '1.250.000'],
    ['2', 'ĐN – HỘI AN', 'Phố cổ Hội An & thả hoa đăng', '15h30 – 21h00', '550.000', '490.000'],
    ['✓ Giá tour bao gồm VAT']
  ]);
  const invSheet = mockSheet('QUỸ PHÒNG SẴN', 3, [
    ['KHÁCH SẠN / TIÊU ĐỀ', 'TỈNH / ĐIỂM ĐẾN', 'HẠNG PHÒNG', 'NGÀY / ĐÊM', 'SỐ LƯỢNG PHÒNG', 'GIÁ BÁN (VNĐ)', 'QUYỀN LỢI / GHI CHÚ'],
    ['Shilla Monogram Đà Nẵng', 'Đà Nẵng', 'Superior Garden', '24/12 - 25/12', '5 phòng', '2.950.000', 'Bao gồm ăn sáng + hồ bơi'],
    ['Shilla Monogram Đà Nẵng', 'Đà Nẵng', 'Superior Garden', '25/12 - 26/12', '3 phòng', '3.150.000', 'Bao gồm ăn sáng + hồ bơi']
  ]);
  const sheets = [dirSheet, ltSheet, invSheet];
  const mockBook = {
    getId: () => 'copy-book',
    getSheets: () => sheets,
    getSheetByName: n => sheets.find(s => s.getName() === n) || null
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(gasDir + '/Parser.gs', 'utf8'), sandbox, { filename: 'Parser.gs' });
  vm.runInContext(fs.readFileSync(gasDir + '/SyncEngine.gs', 'utf8'), sandbox, { filename: 'SyncEngine.gs' });
  const CTVSync = vm.runInContext('CTVSync', sandbox);

  // 1. Directory auto-sync
  const dirRes = CTVSync.syncCompanyDirectory(mockBook);
  assert.equal(dirRes.ok, true);
  assert.equal(dirRes.staffCount, 2);
  assert.equal(pushed.directory.staff[0].name, 'Mai Khánh Linh');

  // 2. Landtour auto-sync (Sheet -> Firestore)
  const ltRes = CTVSync.syncLandtoursFromSheet(mockBook);
  assert.equal(ltRes.ok, true);
  assert.equal(ltRes.count, 2);
  assert.equal(pushed.landtours[0].prices[0].agencyPrice, 1250000);
  assert.equal(pushed.landtours[1].prices[0].agencyPrice, 490000);

  // 3. Inventory auto-sync (Sheet -> Firestore, grouped by hotel + roomType)
  const invRes = CTVSync.syncInventoryFromSheet(mockBook);
  assert.equal(invRes.ok, true);
  assert.equal(invRes.count, 1);
  assert.match(pushed.inventory[0].rowsText, /24\/12 - 25\/12 \| 5 phòng \| 2\.950\.000/);
  assert.match(pushed.inventory[0].rowsText, /25\/12 - 26\/12 \| 3 phòng \| 3\.150\.000/);

  // 4. Drive Album recursive extraction
  const photos = CTVSync.extractDriveAlbumPhotos_('https://drive.google.com/drive/folders/10vUoDoJmljGaqHOC5xk2-glpd1_jOtsl', 40);
  assert.equal(photos.length, 1);
  assert.equal(photos[0].url, 'https://lh3.googleusercontent.com/d/FILEID12345678901=w1200');
});
