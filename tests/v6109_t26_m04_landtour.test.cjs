'use strict';

/**
 * v6.10.9 (The 26 Batch 1 — #4 / T26-M04 Landtour regression of T25-M06):
 * - GAS (SyncEngine.gs & MergedCode.gs parity):
 *   1) Canonical LANDTOUR ĐÀ NẴNG – CHUẨN MỚI (gid=878309545) parses strictly 3 independent blocks:
 *      TOUR BAO GỒM / GIÁ BAO GỒM / BAO GỒM (includes) | KHÔNG BAO GỒM (excludes) | GHI CHÚ & LƯU Ý (notes)
 *      with KHONG BAO GOM checked BEFORE (?:TOUR|GIA)? BAO GOM.
 *   2) Verbatim section placement (4.2 A): never moves 'Phụ thu đón tiễn...' out of notes; sets childPolicy='' & surcharges=''.
 *   3) Filters unconfirmed placeholder lines (4.1 A) like 'Chưa xác nhận danh sách riêng của chương trình' in excludes.
 *   4) Hard guard assertCanonicalLandtour7ToursGuard_(tours) blocks Firestore write if < 7 tours, missing/invalid image
 *      (allowing valid PENDING_UPDATE on lt-edd626bd7a73), empty includes, or duplicate IDs.
 * - Frontend (BenchmarkHub.js, LandtourDocViewer.js, LandtourGridView.js):
 *   1) BenchmarkHub renders strictly 3 independent blocks ('GIÁ BAO GỒM' | 'KHÔNG BAO GỒM' | 'GHI CHÚ & LƯU Ý')
 *      each at most once, hiding empty/placeholder blocks and never repeating childPolicy/surcharges for canonical source.
 *   2) Non-canonical legacy tours stay backward-compatible.
 *   3) LandtourDocViewer never prints duplicate 'Chính sách trẻ em: ...' for canonical source.
 *   4) LandtourGridView never pulls/duplicates childPolicyLines from notes for canonical source.
 * - Hygiene: Zero Unicode Emoji across all touched src/ & tests/ files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { resolveRepo, resolveWork, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = resolveRepo();
const GAS_DIR = resolveWork('RC6', 'SOURCE-PRIVATE', 'gas');
const { Window } = loadHappyDom();

const CANONICAL_7_ROWS = [
  ['TIMES TRAVEL', '', '', ''],
  ['BẢNG GIÁ LANDTOUR ĐÀ NẴNG', '', '', ''],
  ['Hiệu lực nguồn: 20/09/2026 – 31/12/2026', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – BÀ NÀ HILLS', '', '', ''],
  ['Giờ khởi hành', '08h30 – 16h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', '', '1.320.000', '1.270.000'],
  ['Người lớn quốc tế', '', '1.370.000', '1.320.000'],
  ['Trẻ em Việt Nam', '1–1,4m', '1.110.000', '1.060.000'],
  ['Trẻ em quốc tế', '1–1,4m', '1.150.000', '1.100.000'],
  ['Em bé', 'Dưới 1m', 'Miễn phí', 'Miễn phí'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['\u2022 Xe du lịch đưa đón khứ hồi Đà Nẵng – Bà Nà Hills', '', '', ''],
  ['\u2022 Vé cáp treo khứ hồi', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['\u2022 Chi phí cá nhân ngoài chương trình', '', '', ''],
  ['\u2022 Vé bảo tàng sáp, hầm rượu', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['\u2022 Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/tour.', '', '', ''],
  ['\u2022 Trẻ em dưới 1m miễn phí theo quy định khu du lịch.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN', '', '', ''],
  ['Giờ khởi hành', '16h00 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '550.000', '500.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '650.000', '600.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi · 50% giá NL', '275.000', '250.000'],
  ['Trẻ em quốc tế', '5–9 tuổi · 50% giá NL', '375.000', '350.000'],
  ['ẢNH LỊCH TRÌNH', 'Đang cập nhật ảnh đúng tour', '', ''],
  ['GIÁ BAO GỒM', '', '', ''],
  ['\u2022 Tham quan Ngũ Hành Sơn và phố cổ Hội An', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['\u2022 Chưa xác nhận danh sách riêng của chương trình', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['\u2022 Trẻ em 1-4 tuổi: free', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – SUỐI KHOÁNG THẦN TÀI', '', '', ''],
  ['Giờ khởi hành', '08h00 – 16h30', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 1,4m', '1.080.000', '1.030.000'],
  ['Người lớn quốc tế', 'Trên 1,4m', '1.180.000', '1.130.000'],
  ['Trẻ em Việt Nam', '1–1,4m · 50% giá NL', '540.000', '515.000'],
  ['Trẻ em quốc tế', '1–1,4m · 50% giá NL', '640.000', '615.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-nui-than-tai.webp', '', ''],
  ['BAO GỒM', '', '', ''],
  ['\u2022 Xe đưa đón trung tâm Đà Nẵng', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['\u2022 Massage, tắm Tiên, Trà Đạo', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['\u2022 Trẻ em dưới 1m: miễn phí (chốt [6.1]).', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – CÙ LAO CHÀM', '', '', ''],
  ['Giờ khởi hành', '08h00 – 15h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Đón tại Đà Nẵng · Người lớn Việt Nam', 'Trên 9 tuổi', '650.000', '600.000'],
  ['Đón tại Đà Nẵng · Người lớn quốc tế', 'Trên 9 tuổi', '750.000', '700.000'],
  ['Đón tại Đà Nẵng · Trẻ em Việt Nam', '1–<4 tuổi · 50% giá NL', '325.000', '300.000'],
  ['Đón tại Đà Nẵng · Trẻ em quốc tế', '1–<4 tuổi · 50% giá NL', '425.000', '400.000'],
  ['Đón tại Đà Nẵng · Trẻ em Việt Nam', '4–9 tuổi · 80% giá NL', '520.000', '480.000'],
  ['Đón tại Đà Nẵng · Trẻ em quốc tế', '4–9 tuổi · 80% giá NL', '620.000', '580.000'],
  ['Đón tại cảng · Người lớn Việt Nam', 'Trên 9 tuổi', '590.000', '540.000'],
  ['Đón tại cảng · Người lớn quốc tế', 'Trên 9 tuổi', '690.000', '640.000'],
  ['Đón tại cảng · Trẻ em Việt Nam', '1–<4 tuổi · 50% giá NL', '295.000', '270.000'],
  ['Đón tại cảng · Trẻ em quốc tế', '1–<4 tuổi · 50% giá NL', '395.000', '370.000'],
  ['Đón tại cảng · Trẻ em Việt Nam', '4–9 tuổi · 80% giá NL', '472.000', '432.000'],
  ['Đón tại cảng · Trẻ em quốc tế', '4–9 tuổi · 80% giá NL', '572.000', '532.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-cu-lao-cham.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['\u2022 Cano cao tốc chất lượng cao', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['\u2022 Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['\u2022 Trẻ em dưới 1 tuổi: free', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – HUẾ', '', '', ''],
  ['Giờ khởi hành', '07h30 – 17h45', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '840.000', '790.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '940.000', '890.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi · 50% giá NL', '420.000', '395.000'],
  ['Trẻ em quốc tế', '5–9 tuổi · 50% giá NL', '520.000', '495.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-hue.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['\u2022 Xe đưa đón theo lịch trình', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['\u2022 Đồ uống trong bữa ăn', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['\u2022 Trẻ em từ 1 – 4 tuổi miễn phí.', '', '', ''],
  ['', '', '', ''],
  ['LINH ỨNG – NGŨ HÀNH SƠN – HỘI AN', '', '', ''],
  ['Giờ khởi hành', '14h00 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '605.000', '555.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '705.000', '655.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi · 50% giá NL', '302.500', '277.500'],
  ['Trẻ em quốc tế', '5–9 tuổi · 50% giá NL + phụ thu quốc tế', '402.500', '377.500'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['\u2022 Vé Ngũ Hành Sơn, Hội An', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['\u2022 Chi phí thang máy Ngũ Hành Sơn', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['\u2022 Trẻ em từ 1 – 4 tuổi miễn phí.', '', '', ''],
  ['', '', '', ''],
  ['NGŨ HÀNH SƠN – RỪNG DỪA BẢY MẪU – PHỐ CỔ HỘI AN', '', '', ''],
  ['Giờ khởi hành', '13h30 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Từ đủ 9 tuổi', '800.000', '750.000'],
  ['Người lớn quốc tế', 'Từ đủ 9 tuổi', '900.000', '850.000'],
  ['Em bé Việt Nam', '1–4 tuổi · Có ghế và nước trên xe', '150.000', '150.000'],
  ['Em bé quốc tế', '1–4 tuổi · Có ghế và nước trên xe', '250.000', '250.000'],
  ['Trẻ em Việt Nam', '5–dưới 9 tuổi · 50% giá NL', '400.000', '375.000'],
  ['Trẻ em quốc tế', '5–dưới 9 tuổi · 50% giá NL', '500.000', '475.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-rung-dua-hoi-an.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['\u2022 Thuyền thúng Rừng Dừa Bảy Mẫu', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['\u2022 Chi phí thang máy Ngũ Hành Sơn (nếu quý khách có nhu cầu sử dụng).', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['\u2022 Trẻ dưới 1 tuổi free', '', '', '']
];

function makeMockSheet(name, gid, grid) {
  const maxC = Math.max(4, ...grid.map((r) => r.length));
  return {
    getName: () => name,
    getSheetId: () => gid,
    isSheetHidden: () => false,
    getLastRow: () => grid.length,
    getLastColumn: () => maxC,
    getRange: (r1, c1, nr, nc) => ({
      getDisplayValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, (_, i) => String(row[c1 - 1 + i] ?? ''))
      )),
      getValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, (_, i) => (row[c1 - 1 + i] !== undefined ? row[c1 - 1 + i] : ''))
      )),
      getRichTextValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map(() => (
        Array.from({ length: nc }, () => ({ getLinkUrl: () => null, getRuns: () => [] }))
      )),
      getFormulas: () => grid.slice(r1 - 1, r1 - 1 + nr).map(() => Array.from({ length: nc }, () => '')),
      getMergedRanges: () => []
    })
  };
}

function loadGasContext({ useMerged = false, pushedLandtours = [], prevFsLandtours = [] } = {}) {
  const secret = 'unit-test-secret-v6109-t26-m04-landtour-32chars';
  const scriptProps = {
    CTV_MODE: 'PRODUCTION',
    CTV_BOOK: 'FILE_CHUAN_V6109_BOOK_ID_12345',
    CTV_PRODUCTION_BOOK: 'FILE_CHUAN_V6109_BOOK_ID_12345',
    CTV_ENABLE_PRODUCTION: 'YES',
    CTV_ALLOWLIST: 'ALL_CATALOG',
    CTV_APPROVE_ALL_PRODUCTION: 'YES',
    CTV_HASH_SECRET: secret
  };
  const ctx = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    JSON,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()),
      computeHmacSha256Signature: (val, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(val), 'utf8').digest()),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      getUuid: () => crypto.randomUUID(),
      formatDate: () => '2026-12-26'
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => scriptProps[k] || '',
        setProperty: (k, v) => { scriptProps[k] = String(v); },
        deleteProperty: (k) => { delete scriptProps[k]; },
        getProperties: () => ({ ...scriptProps })
      }),
      getDocumentProperties: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    __testPushLandtours: (items) => { pushedLandtours.push(items); return true; },
    __testPrevFsLandtours: prevFsLandtours,
    CTV: {
      config: () => ({ mode: 'PRODUCTION', book: 'FILE_CHUAN_V6109_BOOK_ID_12345', allCatalog: true, approveAllCopy: true, gids: new Set() }),
      eligible: () => true,
      catalogRecord: () => undefined,
      digest: (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', secret).update(`${d}:${v}`, 'utf8').digest('hex'),
      key: (_cfg, suffix) => `CTV_TEST_V6109_${suffix}`,
      props: () => ({ getProperty: (k) => scriptProps[k] || '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({ ...scriptProps }) })
    },
    CTVFirestore: {
      enabled: () => true,
      getDoc: () => ({ fields: { json: { stringValue: JSON.stringify(prevFsLandtours) } } }),
      parseFsDoc: (d) => ({ json: d?.fields?.json?.stringValue || '[]' }),
      pushLandtours: (items) => { pushedLandtours.push(items); return true; },
      pushTickets: () => true
    }
  };
  vm.createContext(ctx);
  if (useMerged) {
    vm.runInContext(fs.readFileSync(path.join(GAS_DIR, 'MergedCode.gs'), 'utf8'), ctx, { filename: 'MergedCode.gs' });
    vm.runInContext(`
      CTVFirestore.enabled = () => true;
      CTVFirestore.getDoc = () => ({ fields: { json: { stringValue: JSON.stringify(__testPrevFsLandtours) } } });
      CTVFirestore.parseFsDoc = (d) => ({ json: d && d.fields && d.fields.json ? d.fields.json.stringValue : '[]' });
      CTVFirestore.pushLandtours = (items) => __testPushLandtours(items);
    `, ctx);
  } else {
    for (const f of ['TabRouter.gs', 'AutoCatalog.gs', 'Parser.gs', 'SyncEngine.gs']) {
      vm.runInContext(fs.readFileSync(path.join(GAS_DIR, f), 'utf8'), ctx, { filename: f });
    }
  }
  vm.runInContext('this.CTVSync = CTVSync;', ctx);
  return ctx;
}

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860 } = {}) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'KeyboardEvent', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  for (const k of keys) {
    if (k === 'requestAnimationFrame') setG(k, (cb) => setTimeout(cb, 0));
    else if (k === 'window') setG(k, win);
    else setG(k, win[k]);
  }
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.happyDOM?.close?.(); } catch (_) {}
      try { win.close?.(); } catch (_) {}
    }
  };
}

test('v6.10.9 [1/5] GAS SyncEngine.gs & MergedCode.gs: 3 independent blocks, widened BAO GOM regex (after KHONG BAO GOM), 0 childPolicy/surcharges duplication & placeholder hidden (4.1 A / 4.2 A)', () => {
  for (const useMerged of [false, true]) {
    const label = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const ctx = loadGasContext({ useMerged });
    const sh = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, CANONICAL_7_ROWS);
    const book = { getSheets: () => [sh], getSheetByName: () => null };
    const tours = ctx.CTVSync.parseLandtoursFromSheet(book);
    assert.equal(tours.length, 7, `${label}: must parse 7 canonical tours`);

    const byId = new Map(tours.map((t) => [t.id, t]));

    // Every canonical tour must have childPolicy === '' and surcharges === ''
    for (const t of tours) {
      assert.equal(t.childPolicy, '', `${label}: ${t.id} must NOT duplicate notes into childPolicy`);
      assert.equal(t.surcharges, '', `${label}: ${t.id} must NOT duplicate notes into surcharges`);
      assert.ok(t.includes.trim().length > 0, `${label}: ${t.id} must have non-empty includes`);
    }

    // Bà Nà Hills: 'TOUR BAO GỒM' -> includes, 'KHÔNG BAO GỒM' -> excludes, 'Phụ thu đón tiễn...' stays ONLY in notes (4.2 A)
    const baNa = byId.get('lt-53e9fce8a4ed');
    assert.match(baNa.includes, /Vé cáp treo khứ hồi/);
    assert.match(baNa.excludes, /Chi phí cá nhân ngoài chương trình/);
    assert.match(baNa.excludes, /Vé bảo tàng sáp/);
    assert.doesNotMatch(baNa.excludes, /Phụ thu đón tiễn/, `${label}: must NOT move Phụ thu đón tiễn into excludes (4.2 A)`);
    assert.match(baNa.notes, /Phụ thu đón tiễn ngoài khu vực trung tâm/);

    // Ngũ Hành Sơn – Hội An: 'GIÁ BAO GỒM' header parsed into includes; placeholder in excludes is stripped (4.1 A)
    const nhs = byId.get('lt-edd626bd7a73');
    assert.match(nhs.includes, /Tham quan Ngũ Hành Sơn và phố cổ Hội An/, `${label}: GIÁ BAO GỒM heading must parse into includes`);
    assert.equal(nhs.excludes, '', `${label}: placeholder line in excludes must be hidden (4.1 A)`);
    assert.match(nhs.notes, /Trẻ em 1-4 tuổi: free/);

    // Suối Khoáng Thần Tài: bare 'BAO GỒM' heading parsed into includes; 'KHÔNG BAO GỒM' parsed into excludes (NOT swallowed by BAO GOM!)
    const thanTai = byId.get('lt-db1b04d7c908');
    assert.match(thanTai.includes, /Xe đưa đón trung tâm Đà Nẵng/, `${label}: bare BAO GỒM heading must parse into includes`);
    assert.match(thanTai.excludes, /Massage, tắm Tiên, Trà Đạo/, `${label}: KHÔNG BAO GỒM must be checked BEFORE BAO GOM`);
    assert.match(thanTai.notes, /Trẻ em dưới 1m: miễn phí/);

    // When NHS – Hội An receives real excludes text in the Sheet later, it automatically shows up
    const updatedRows = CANONICAL_7_ROWS.map((r) => (
      r[0] === '\u2022 Chưa xác nhận danh sách riêng của chương trình'
        ? ['\u2022 Nước uống riêng ngoài bữa ăn', '', '', '']
        : r
    ));
    const shUpdated = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, updatedRows);
    const updatedTours = ctx.CTVSync.parseLandtoursFromSheet({ getSheets: () => [shUpdated], getSheetByName: () => null });
    const updatedNhs = updatedTours.find((x) => x.id === 'lt-edd626bd7a73');
    assert.match(updatedNhs.excludes, /Nước uống riêng ngoài bữa ăn/, `${label}: real excludes text must auto-appear`);
  }
});

test('v6.10.9 [2/5] GAS assertCanonicalLandtour7ToursGuard_ & syncLandtoursFromSheet block Firestore writes on <7 tours, missing image or empty includes (both SyncEngine.gs & MergedCode.gs)', () => {
  for (const useMerged of [false, true]) {
    const label = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const pushed = [];
    const ctx = loadGasContext({ useMerged, pushedLandtours: pushed });

    const sh = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, CANONICAL_7_ROWS);
    const book = { getSheets: () => [sh], getSheetByName: () => null };
    const valid7 = ctx.CTVSync.parseLandtoursFromSheet(book);

    // 1) Valid 7 tours (including PENDING_UPDATE on lt-edd626bd7a73) pass both top-level and CTVSync guard
    const okRes = ctx.assertCanonicalLandtour7ToursGuard_(valid7);
    assert.equal(okRes.ok, true, `${label}: valid 7 canonical tours must pass guard`);
    assert.equal(okRes.count, 7);

    // 2) Valid 7 tours when lt-edd626bd7a73 later receives a real https:// image also passes
    const nhsReady7 = valid7.map((t) => (
      t.id === 'lt-edd626bd7a73'
        ? { ...t, scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-nhs-16h.webp', itineraryImageStatus: 'READY' }
        : t
    ));
    assert.equal(ctx.assertCanonicalLandtour7ToursGuard_(nhsReady7).ok, true);

    // 3) Fewer than 7 tours (6 tours) -> blocked
    assert.throws(
      () => ctx.assertCanonicalLandtour7ToursGuard_(valid7.slice(0, 6)),
      /CANONICAL_LANDTOUR_7_GUARD_BLOCKED.*TOUR_COUNT_LT_7:6/,
      `${label}: <7 tours must be blocked`
    );

    // 4) Non-NHS tour missing itinerary image -> blocked
    const missingImg = valid7.map((t) => (t.id === 'lt-53e9fce8a4ed' ? { ...t, scheduleImageUrl: '' } : t));
    assert.throws(
      () => ctx.assertCanonicalLandtour7ToursGuard_(missingImg),
      /CANONICAL_LANDTOUR_7_GUARD_BLOCKED.*MISSING_OR_INVALID_IMAGE:lt-53e9fce8a4ed/,
      `${label}: missing image on Ba Na must be blocked`
    );

    // 5) NHS tour missing image WITHOUT PENDING_UPDATE status -> blocked
    const brokenNhs = valid7.map((t) => (
      t.id === 'lt-edd626bd7a73' ? { ...t, scheduleImageUrl: '', itineraryImageStatus: 'READY' } : t
    ));
    assert.throws(
      () => ctx.assertCanonicalLandtour7ToursGuard_(brokenNhs),
      /CANONICAL_LANDTOUR_7_GUARD_BLOCKED.*MISSING_OR_INVALID_IMAGE:lt-edd626bd7a73/,
      `${label}: empty image on NHS without PENDING_UPDATE must be blocked`
    );

    // 6) Any tour missing includes -> blocked
    const emptyInc = valid7.map((t) => (t.id === 'lt-95c77a8b5d80' ? { ...t, includes: '' } : t));
    assert.throws(
      () => ctx.assertCanonicalLandtour7ToursGuard_(emptyInc),
      /CANONICAL_LANDTOUR_7_GUARD_BLOCKED.*EMPTY_INCLUDES:lt-95c77a8b5d80/,
      `${label}: empty includes must be blocked`
    );

    // 7) syncLandtoursFromSheet on corrupted Sheet (missing 7th tour Rừng Dừa) MUST throw & NEVER call pushLandtours!
    const truncatedRows = CANONICAL_7_ROWS.slice(0, CANONICAL_7_ROWS.findIndex((r) => /RỪNG DỪA/.test(r[0])));
    const badSh = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, truncatedRows);
    assert.throws(
      () => ctx.CTVSync.syncLandtoursFromSheet({ getSheets: () => [badSh], getSheetByName: () => null }),
      /CANONICAL_LANDTOUR_7_GUARD_BLOCKED/
    );
    assert.equal(pushed.length, 0, `${label}: Firestore pushLandtours MUST NOT be called when guard blocks`);

    // 8) syncLandtoursFromSheet on full 7-tour Sheet succeeds & pushes 7 clean items
    const syncRes = ctx.CTVSync.syncLandtoursFromSheet(book);
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.count, 7);
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].length, 7);
  }
});

test('v6.10.9 [3/5] BenchmarkHub.js DOM: renders exactly 3 independent blocks once for canonical tours, hides placeholder excludes, preserves legacy compatibility & Em be 0d', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const baNaWithStaleFields = {
    id: 'lt-53e9fce8a4ed',
    kind: 'landtour',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
    destination: 'Đà Nẵng',
    departure: '08h30 – 16h00',
    validPeriod: '20/09/2026 – 31/12/2026',
    validFrom: '2026-09-20',
    validTo: '2026-12-31',
    scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp',
    itineraryImageStatus: 'READY',
    prices: [
      { label: 'Người lớn Việt Nam', retailPrice: 1320000, agencyPrice: 1270000, unit: 'khách' },
      { label: 'Em bé', condition: 'Dưới 1m', retailPrice: 0, agencyPrice: 0, isFree: true, unit: 'khách' }
    ],
    includes: '\u2022 Xe du lịch đưa đón khứ hồi\n\u2022 Vé cáp treo khứ hồi',
    excludes: '\u2022 Chi phí cá nhân ngoài chương trình',
    // Simulate stale legacy Firestore cache still having duplicated childPolicy & surcharges
    childPolicy: '\u2022 Trẻ em dưới 1m miễn phí theo quy định khu du lịch.',
    surcharges: '\u2022 Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/tour.',
    notes: '\u2022 Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/tour.\n\u2022 Trẻ em dưới 1m miễn phí theo quy định khu du lịch.',
    active: true
  };

  const nhsWithPlaceholder = {
    id: 'lt-edd626bd7a73',
    kind: 'landtour',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
    destination: 'Đà Nẵng',
    departure: '16h00 – 21h00',
    validPeriod: '20/09/2026 – 31/12/2026',
    scheduleImageUrl: '',
    itineraryImageStatus: 'PENDING_UPDATE',
    prices: [
      { label: 'Người lớn Việt Nam', condition: 'Trên 9 tuổi', retailPrice: 550000, agencyPrice: 500000, unit: 'khách' }
    ],
    includes: '\u2022 Tham quan Ngũ Hành Sơn và phố cổ Hội An',
    excludes: '\u2022 Chưa xác nhận danh sách riêng của chương trình',
    childPolicy: '\u2022 Trẻ em 1-4 tuổi: free',
    notes: '\u2022 Trẻ em 1-4 tuổi: free',
    active: true
  };

  const nhsWithRealExcludes = {
    ...structuredClone(nhsWithPlaceholder),
    id: 'lt-nhs-real-excl',
    excludes: '\u2022 Chưa xác nhận danh sách riêng của chương trình\n\u2022 Đồ uống ngoài thực đơn'
  };

  const legacyOtherTour = {
    id: 'lt-legacy-pq',
    kind: 'landtour',
    title: 'PHÚ QUỐC – 4 ĐẢO CANO',
    destination: 'Phú Quốc',
    departure: '08:30 – 16:30',
    prices: [{ label: 'Người lớn', retailPrice: 850000, agencyPrice: 780000, unit: 'khách' }],
    includes: '\u2022 Cano 4 đảo + ăn trưa',
    excludes: '\u2022 Chi phí cá nhân',
    childPolicy: '\u2022 Trẻ em 1–1,4m tính 50%',
    surcharges: '\u2022 Phụ thu đón khu Bắc đảo: 100.000đ',
    notes: '\u2022 Mang theo đồ bơi',
    active: true
  };

  const hub = createBenchmarkHub(host, {});
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [baNaWithStaleFields, nhsWithPlaceholder, nhsWithRealExcludes, legacyOtherTour],
      tickets: [],
      incentives: {}
    }
  });

  // 1) Canonical Bà Nà Hills -> strictly 3 bars: GIÁ BAO GỒM | KHÔNG BAO GỒM | GHI CHÚ & LƯU Ý, each ONCE
  hub.openLandtour('lt-53e9fce8a4ed');
  const baNaBars = [...host.querySelectorAll('.tt-tour-open-policies .tt-sheet-sec-bar')].map((n) => n.textContent.trim());
  assert.deepEqual(baNaBars, ['GIÁ BAO GỒM', 'KHÔNG BAO GỒM', 'GHI CHÚ & LƯU Ý']);

  const baNaText = host.querySelector('.tt-tour-open-policies').textContent;
  assert.equal((baNaText.match(/Phụ thu đón tiễn ngoài khu vực trung tâm/g) || []).length, 1, 'Phụ thu đón tiễn must appear ONLY once (no duplication into surcharges)');
  assert.equal((baNaText.match(/Trẻ em dưới 1m miễn phí/g) || []).length, 1, 'Child note must appear ONLY once (no duplication into childPolicy)');
  assert.equal(host.querySelector('[data-tt-lt-policy-note="1"]'), null, 'LandtourDocViewer inside BenchmarkHub must NOT print duplicate Chính sách trẻ em line for canonical tour');

  // Em bé dưới 1m remains Miễn phí (0đ)
  const freeCells = [...host.querySelectorAll('.tt-lt-price-table [data-tt-lt-free="1"]')];
  assert.equal(freeCells.length, 2);
  assert.equal(freeCells[0].textContent.trim(), 'Miễn phí');
  assert.equal(freeCells[1].textContent.trim(), 'Miễn phí');

  // 2) Canonical Ngũ Hành Sơn – Hội An with placeholder excludes -> KHÔNG BAO GỒM block is hidden (4.1 A)
  hub.openLandtour('lt-edd626bd7a73');
  const nhsBars = [...host.querySelectorAll('.tt-tour-open-policies .tt-sheet-sec-bar')].map((n) => n.textContent.trim());
  assert.deepEqual(nhsBars, ['GIÁ BAO GỒM', 'GHI CHÚ & LƯU Ý']);
  assert.doesNotMatch(host.textContent, /Chưa xác nhận danh sách riêng của chương trình/);
  assert.equal(host.querySelector('[data-tt-lt-policy-note="1"]'), null);

  // 3) When real excludes line is added on canonical tour -> KHÔNG BAO GỒM re-appears with ONLY the real line
  hub.openLandtour('lt-nhs-real-excl');
  const nhsRealBars = [...host.querySelectorAll('.tt-tour-open-policies .tt-sheet-sec-bar')].map((n) => n.textContent.trim());
  assert.deepEqual(nhsRealBars, ['GIÁ BAO GỒM', 'KHÔNG BAO GỒM', 'GHI CHÚ & LƯU Ý']);
  const exclItems = [...host.querySelectorAll('[data-tt-lt-policy-list="excludes"] li')].map((li) => li.textContent.trim());
  assert.deepEqual(exclItems, ['Đồ uống ngoài thực đơn']);

  // 4) Non-canonical legacy tour retains all 5 policy sections backward-compatibly
  hub.openLandtour('lt-legacy-pq');
  const legacyBars = [...host.querySelectorAll('.tt-tour-open-policies .tt-sheet-sec-bar')].map((n) => n.textContent.trim());
  assert.deepEqual(legacyBars, ['GIÁ BAO GỒM', 'KHÔNG BAO GỒM', 'CHÍNH SÁCH TRẺ EM', 'PHỤ THU', 'GHI CHÚ & LƯU Ý']);
});

test('v6.10.9 [4/5] LandtourDocViewer.js & LandtourGridView.js: canonical source skips duplicate Chính sách trẻ em & childPolicyLines while preserving legacy tours', async (t) => {
  const dom = mountDom({ width: 390, height: 844 });
  t.after(dom.cleanup);

  const { mountLandtourDocViewer, clearLandtourBookingDraftsForTest } = await import(repoFileUrl('src', 'views', 'LandtourDocViewer.js'));
  const { normalizeLandtourItemV2 } = await import(repoFileUrl('src', 'views', 'LandtourGridView.js'));
  clearLandtourBookingDraftsForTest();
  t.after(clearLandtourBookingDraftsForTest);

  const canonicalStale = {
    id: 'lt-c323a92b6ee2',
    kind: 'landtour',
    canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
    sourceGid: '878309545',
    title: 'ĐÀ NẴNG – HUẾ',
    destination: 'Đà Nẵng',
    departure: '07h30 – 17h45',
    scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-hue.webp',
    prices: [
      { label: 'Người lớn Việt Nam', condition: 'Trên 9 tuổi', retailPrice: 840000, agencyPrice: 790000 },
      { label: 'Trẻ em Việt Nam', condition: '5–9 tuổi · 50% giá NL', retailPrice: 420000, agencyPrice: 395000 }
    ],
    includes: '\u2022 Xe đưa đón',
    excludes: '\u2022 Chưa xác nhận danh sách riêng của chương trình',
    childPolicy: 'Trẻ em từ 1 – 4 tuổi miễn phí.',
    surcharges: 'Phụ thu đón ngoài trung tâm',
    notes: '\u2022 Trẻ em từ 1 – 4 tuổi miễn phí.'
  };

  // LandtourDocViewer suppresses duplicate 'Chính sách trẻ em: ...' for canonical source
  const hostCanon = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostCanon);
  const hCanon = mountLandtourDocViewer(hostCanon, canonicalStale, { useItineraryImage: true });
  assert.equal(hostCanon.querySelector('[data-tt-lt-policy-note="1"]'), null, 'Canonical tour must NOT print duplicate Chính sách trẻ em note in booking bar');
  hCanon.destroy();

  // LandtourDocViewer preserves 'Chính sách trẻ em: ...' for non-canonical tour
  const hostLegacy = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostLegacy);
  const hLegacy = mountLandtourDocViewer(hostLegacy, {
    id: 'lt-legacy-test',
    title: 'ĐN – HUẾ',
    destination: 'Đà Nẵng',
    prices: [{ label: 'Người lớn', retailPrice: 700000, agencyPrice: 650000 }],
    childPolicy: 'Trẻ em 5-9 tuổi tính 50%.'
  }, { useItineraryImage: true });
  assert.match(hostLegacy.querySelector('[data-tt-lt-policy-note="1"]')?.textContent || '', /Chính sách trẻ em: Trẻ em 5-9 tuổi tính 50%\./);
  hLegacy.destroy();

  // LandtourGridView normalizer clears childPolicyLines/childPolicy/surcharges & placeholder excludes for canonical source
  const normCanon = normalizeLandtourItemV2(canonicalStale);
  assert.deepEqual(normCanon.childPolicyLines, []);
  assert.equal(normCanon.childPolicy, '');
  assert.equal(normCanon.surcharges, '');
  assert.equal(normCanon.excludes, '');
  assert.deepEqual(normCanon.noteLines, ['Trẻ em từ 1 – 4 tuổi miễn phí.']);

  // Non-canonical tour keeps childPolicyLines intact
  const normLegacy = normalizeLandtourItemV2({
    id: 'lt-legacy-test',
    title: 'TOUR CŨ',
    destination: 'Huế',
    prices: [{ label: 'Người lớn', retailPrice: 700000, agencyPrice: 650000 }],
    childPolicy: 'Trẻ em 5-9 tuổi tính 50%.',
    notes: 'Mang theo giấy tờ tùy thân'
  });
  assert.deepEqual(normLegacy.childPolicyLines, ['Trẻ em 5-9 tuổi tính 50%.']);
  assert.deepEqual(normLegacy.noteLines, ['Mang theo giấy tờ tùy thân']);
});

test('v6.10.9 [5/5] Static hygiene: Zero Unicode Emoji & Zero external CDN across all touched src/ & test files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

  const files = [
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'views', 'LandtourDocViewer.js'],
    ['src', 'views', 'LandtourGridView.js'],
    ['tests', 'v6105_landtour_core.test.cjs'],
    ['tests', 'v6106_landtour_gas.test.cjs'],
    ['tests', 'v6109_t26_m04_landtour.test.cjs']
  ];
  for (const parts of files) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    const emojiHit = src.match(emojiRx);
    assert.equal(emojiHit, null, `Disallowed Unicode Emoji "${emojiHit?.[0]}" in ${parts.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${parts.join('/')}`);
  }
});
