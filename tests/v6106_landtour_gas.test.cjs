'use strict';

/**
 * v6.10.6 (The 25 Batch 1 — b1-landtour-gas):
 * - T25-M06: Single-source GAS Landtour migration to 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI' (gid=878309545)
 *   7 canonical IDs / 40 price rows / 80 numeric prices (including Ba Na & Than Tai Em be <1m = 0d isFree: true),
 *   legacy 'LAND TOUR ĐÀ NẴNG' (gid=414894054) kept for rollback standby, duplicate Ba Na dedupe,
 *   strict https:// itinerary image validation (0 wrong tour image on NHS-Hoi An lt-edd626bd7a73).
 * - T25-M02 (GAS read-only part): Dynamic header-based 'GHI CHÚ' column reader on 'VÉ SUNWORLD ' (Col I)
 *   & 'VÉ VIN ' (Col J), verbatim multiline detailNote/note, 0 writes to Sheet, compatible with TicketCatalogNormalizer.
 * - Web UI: Dual-axis Cu Lao Cham (pickupAxis x nationality/mixed), condition display, free infant 0d (0 markup),
 *   Rung Dua canonical 6 rows, pending-image guard on NHS-Hoi An, MergedCode.gs parity, Zero-Emoji/CDN/Ops hygiene.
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

// Representative exact rows from File Chuẩn tab 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI' (gid=878309545)
const CANONICAL_SHEET_ROWS = [
  ['TIMES TRAVEL', '', '', ''],
  ['BẢNG GIÁ LANDTOUR ĐÀ NẴNG', '', '', ''],
  ['Hiệu lực nguồn: 20/09/2026 – 31/12/2026', '', '', ''],
  ['ĐÃ CHỐT 26/12/2026 • CHỜ ĐỒNG BỘ WEB', '', '', ''],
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
  ['• Xe du lịch đưa đón khứ hồi Đà Nẵng – Bà Nà Hills', '', '', ''],
  ['• Vé cáp treo khứ hồi', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/tour.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN', '', '', ''],
  ['Giờ khởi hành', '16h00 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '550.000', '500.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '650.000', '600.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi · 50% giá NL', '275.000', '250.000'],
  ['Trẻ em quốc tế', '5–9 tuổi · 50% giá NL', '375.000', '350.000'],
  ['ẢNH LỊCH TRÌNH', 'Đang cập nhật ảnh đúng tour', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Tham quan Ngũ Hành Sơn và phố cổ Hội An', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chưa xác nhận danh sách riêng của chương trình', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em 1-4 tuổi: free', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – SUỐI KHOÁNG THẦN TÀI', '', '', ''],
  ['Giờ khởi hành', 'Đang xác nhận', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 1,4m', '1.080.000', '1.030.000'],
  ['Người lớn quốc tế', 'Trên 1,4m', '1.180.000', '1.130.000'],
  ['Trẻ em Việt Nam', '1–1,4m · 50% giá NL', '540.000', '515.000'],
  ['Trẻ em quốc tế', '1–1,4m · 50% giá NL', '640.000', '615.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-nui-than-tai.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Massage, tắm Tiên, Trà Đạo', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em dưới 1m: miễn phí (chốt [6.1]).', '', '', ''],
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
  ['• Cano cao tốc chất lượng cao', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em dưới 1 tuổi: free', '', '', ''],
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
  ['• Xe đưa đón', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em từ 1 – 4 tuổi miễn phí.', '', '', ''],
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
  ['• Vé Ngũ Hành Sơn, Hội An', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em từ 1 – 4 tuổi miễn phí.', '', '', ''],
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
  ['• Chi phí thang máy Ngũ Hành Sơn (nếu quý khách có nhu cầu sử dụng).', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ dưới 1 tuổi free', '', '', '']
];

function makeMockSheet(name, gid, grid, { hidden = false, merges = [], rawGrid = null, onWrite = null } = {}) {
  const maxC = Math.max(1, ...grid.map((r) => r.length));
  return {
    getName: () => name,
    getSheetId: () => gid,
    isSheetHidden: () => hidden,
    getLastRow: () => grid.length,
    getLastColumn: () => maxC,
    getRange: (r1, c1, nr, nc) => ({
      getDisplayValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, (_, i) => String(row[c1 - 1 + i] ?? ''))
      )),
      getValues: () => {
        const src = rawGrid || grid;
        return src.slice(r1 - 1, r1 - 1 + nr).map((row) => (
          Array.from({ length: nc }, (_, i) => (row[c1 - 1 + i] !== undefined ? row[c1 - 1 + i] : ''))
        ));
      },
      getRichTextValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, () => ({ getLinkUrl: () => null, getRuns: () => [] }))
      )),
      getFormulas: () => grid.slice(r1 - 1, r1 - 1 + nr).map(() => Array.from({ length: nc }, () => '')),
      getMergedRanges: () => merges.map((m) => ({
        getRow: () => m.r1,
        getColumn: () => m.c1,
        getNumRows: () => m.nr,
        getNumColumns: () => m.nc
      })),
      setValue: () => { onWrite?.('setValue'); throw new Error('FORBIDDEN_SHEET_WRITE'); },
      setValues: () => { onWrite?.('setValues'); throw new Error('FORBIDDEN_SHEET_WRITE'); }
    })
  };
}

function loadGasContext({ useMerged = false, pushedLandtours = [], prevFsLandtours = [] } = {}) {
  const secret = 'unit-test-secret-v6106-landtour-gas-32chars';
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
      getScriptProperties: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) }),
      getDocumentProperties: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    CTV: {
      config: () => ({ mode: 'PRODUCTION', book: 'FILE_CHUAN_V6106', allCatalog: true, approveAllCopy: true, gids: new Set() }),
      eligible: () => true,
      catalogRecord: () => undefined,
      digest: (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', secret).update(`${d}:${v}`, 'utf8').digest('hex'),
      key: (_cfg, suffix) => `CTV_TEST_V6106_${suffix}`,
      props: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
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
  } else {
    for (const f of ['TabRouter.gs', 'AutoCatalog.gs', 'Parser.gs', 'SyncEngine.gs']) {
      vm.runInContext(fs.readFileSync(path.join(GAS_DIR, f), 'utf8'), ctx, { filename: f });
    }
  }
  vm.runInContext('this.CTVSync = CTVSync;', ctx);
  return ctx;
}

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 390, height = 844) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'HTMLElement', 'Node',
    'Event', 'CustomEvent', 'KeyboardEvent', 'localStorage',
    'sessionStorage', 'requestAnimationFrame'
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
    cleanup: () => {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

function buildMockTicketSheets(writeSpy) {
  // 'VÉ SUNWORLD ' with dynamic multi-block header and GHI CHÚ at Col I (index 8) + merged note cell
  const swGrid = [
    ['TIMES TRAVEL - BẢNG GIÁ VÉ SUNWORLD', '', '', '', '', '', '', '', ''],
    ['SUN WORLD BA NA HILLS', '', '', '', '', '', '', '', ''],
    ['Loại vé', 'Giá công bố NL', 'Giá công bố TE', 'Giá công bố NCT', 'Giá đại lý NL', 'Giá đại lý TE', 'Giá đại lý NCT', 'Thông tin', 'GHI CHÚ'],
    ['Vé Cáp treo Bà Nà', '950.000', '750.000', '750.000', '900.000', '710.000', '710.000', '', 'Bao gồm cáp treo khứ hồi + Cầu Vàng\nÁp dụng khách ngoại tỉnh'],
    ['Combo Cáp treo + Buffet trưa', '1.250.000', '950.000', '950.000', '1.190.000', '900.000', '900.000', '', ''],
    ['SUN WORLD FANSIPAN LEGEND', '', '', '', '', '', '', '', ''],
    ['Loại vé', 'Giá công bố', 'Giá công bố', 'Giá đại lý', 'Giá đại lý', '', '', '', 'GHI CHÚ'],
    ['', 'NL', 'TE', 'NL', 'TE', '', '', '', ''],
    ['Vé Cáp treo Fansipan', '850.000', '550.000', '802.000', '526.000', '', '', '', 'Vé QR quét trực tiếp tại ga đi Hoàng Liên']
  ];
  const swSheet = makeMockSheet('VÉ SUNWORLD ', 111001, swGrid, {
    merges: [{ r1: 4, c1: 9, nr: 2, nc: 1 }], // Col I merged across rows 4-5
    onWrite: writeSpy
  });

  // 'VÉ VIN ' with GHI CHÚ at Col J (index 9) + extra col I + merged note cell
  const vinGrid = [
    ['TIMES TRAVEL - BẢNG GIÁ VÉ VINWONDERS', '', '', '', '', '', '', '', '', ''],
    ['Nhóm vé', 'Loại vé', 'Công bố >=140cm', 'Công bố 100-140', 'Công bố >=60t', 'Đại lý >=140cm', 'Đại lý 100-140', 'Đại lý >=60t', 'Phạm vi', 'GHI CHÚ'],
    ['VinWonders Phú Quốc', 'Vé vào cổng 1 ngày', '950.000', '710.000', '710.000', '900.000', '680.000', '680.000', 'Toàn khu', 'Miễn phí dưới 100cm\nXuất mã QR sau khi thanh toán'],
    ['VinWonders Phú Quốc', 'Combo VinWonders + Safari', '1.350.000', '1.000.000', '1.000.000', '1.280.000', '950.000', '950.000', '2 khu', '']
  ];
  const vinSheet = makeMockSheet('VÉ VIN ', 111002, vinGrid, {
    merges: [{ r1: 3, c1: 10, nr: 2, nc: 1 }], // Col J merged across rows 3-4
    onWrite: writeSpy
  });

  return [swSheet, vinSheet];
}

test('v6.10.6 [1/6] TabRouter.gs & AutoCatalog.gs: single-source flag TT_USE_CANONICAL_LANDTOUR_DN_, rollback toggle & Hotel exclusion', () => {
  const ctx = loadGasContext({ useMerged: false });

  assert.equal(ctx.TT_USE_CANONICAL_LANDTOUR_DN_, true);

  // Default (true): Canonical tab gid=878309545 -> LANDTOUR; Legacy tab gid=414894054 -> SKIP_LEGACY_LANDTOUR
  const canonCls = ctx.TT_CLASSIFY_TAB_({ name: 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', gid: '878309545', isHidden: false });
  const legacyCls = ctx.TT_CLASSIFY_TAB_({ name: 'LAND TOUR ĐÀ NẴNG', gid: '414894054', isHidden: false });
  assert.equal(canonCls.role, 'LANDTOUR');
  assert.equal(canonCls.isCanonicalLandtourDn, true);
  assert.equal(legacyCls.role, 'SKIP_LEGACY_LANDTOUR');
  assert.equal(legacyCls.isLegacyLandtourDn, true);

  // AutoCatalog MUST exclude BOTH canonical & legacy Landtour tabs from Hotel catalog
  assert.equal(ctx.TT_IS_EXCLUDED_(makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, [])), true);
  assert.equal(ctx.TT_IS_EXCLUDED_(makeMockSheet('LAND TOUR ĐÀ NẴNG', 414894054, [])), true);
  assert.equal(ctx.TT_IS_EXCLUDED_(makeMockSheet('ĐN_SHERATON GRAND 5*', 850538557, [])), false);

  // Rollback < 30s: flip flag to false -> Legacy becomes LANDTOUR, Canonical skipped
  ctx.TT_USE_CANONICAL_LANDTOUR_DN_ = false;
  assert.equal(ctx.TT_CLASSIFY_TAB_({ name: 'LAND TOUR ĐÀ NẴNG', gid: '414894054', isHidden: false }).role, 'LANDTOUR');
  assert.equal(ctx.TT_CLASSIFY_TAB_({ name: 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', gid: '878309545', isHidden: false }).role, 'SKIP_LEGACY_LANDTOUR');
});

test('v6.10.6 [2/6] GAS SyncEngine: canonical 4-col Landtour parser yields exact 7 IDs / 40 rows / 80 prices, 0d on Ba Na & Than Tai, 0 wrong image & 0 duplicates', () => {
  const pushedLandtours = [];
  const prevFsWithStaleImg = [
    {
      id: 'lt-edd626bd7a73',
      title: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
      scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp',
      coverUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp'
    },
    {
      id: 'lt-53e9fce8a4ed',
      title: 'ĐÀ NẴNG – BÀ NÀ HILLS',
      docSource: { sourceType: 'GOOGLE_DOC', originDocId: 'doc-bana-keep' }
    }
  ];
  const ctx = loadGasContext({ useMerged: false, pushedLandtours, prevFsLandtours: prevFsWithStaleImg });

  const canonicalSheet = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, CANONICAL_SHEET_ROWS);
  const legacySheet = makeMockSheet('LAND TOUR ĐÀ NẴNG', 414894054, [
    ['BẢNG GIÁ CŨ'],
    ['STT', 'LỊCH TRÌNH', 'CHƯƠNG TRÌNH TOUR', 'KHỞI HÀNH', 'GIÁ KHÁCH LẺ', 'GIÁ ĐẠI LÝ'],
    ['1', 'ĐN – BÀ NÀ HILLS LEGACY', 'Cũ', '08h00', '999.000', '999.000'],
    ['23', 'ĐN – BÀ NÀ HILLS', 'Landtour', '08h30', '1.320.000', '1.270.000']
  ]);
  const dupDbSheet = makeMockSheet('_LANDTOUR_TOUR_DB', 999999, [
    ['id', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'json'],
    ['lt-53e9fce8a4ed', '', '', '', '', '', '', '', '', '', JSON.stringify({ id: 'lt-53e9fce8a4ed', title: 'ĐN – BÀ NÀ HILLS', prices: [{ label: '1 row', agencyPrice: 1270000 }] })],
    ['lt-53e9fce8a4ed', '', '', '', '', '', '', '', '', '', JSON.stringify({ id: 'lt-53e9fce8a4ed', title: 'ĐN – BÀ NÀ HILLS', docUrl: 'https://docs.google.com/document/d/abc123456789012345', prices: [1, 2, 3, 4, 5] })],
    ['lt-52edc5d47395', '', '', '', '', '', '', '', '', '', JSON.stringify({ id: 'lt-52edc5d47395', title: 'ĐN – BÀ NÀ HILLS - Khách Việt Nam', prices: [] })]
  ], { hidden: true });

  const mockBook = {
    getId: () => 'FILE_CHUAN',
    getSheets: () => [legacySheet, canonicalSheet, dupDbSheet, ...buildMockTicketSheets()],
    getSheetByName: (n) => [legacySheet, canonicalSheet, dupDbSheet].find((s) => s.getName() === n) || null
  };

  const items = ctx.CTVSync.parseLandtoursFromSheet(mockBook);
  assert.equal(items.length, 7, 'Must emit strictly 7 canonical Landtour items (0 from legacy tab, 0 DB duplicates)');

  const expectedCounts = {
    'lt-53e9fce8a4ed': 5,
    'lt-edd626bd7a73': 4,
    'lt-db1b04d7c908': 5,
    'lt-95c77a8b5d80': 12,
    'lt-c323a92b6ee2': 4,
    'lt-73ed46823fd7': 4,
    'lt-59259559f13a': 6
  };

  let totalRows = 0;
  let totalPrices = 0;
  const byId = new Map(items.map((x) => [x.id, x]));
  for (const [id, expRows] of Object.entries(expectedCounts)) {
    const it = byId.get(id);
    assert.ok(it, `Missing canonical tour ID ${id}`);
    assert.equal(it.prices.length, expRows, `${id} must have exactly ${expRows} price rows`);
    assert.equal(it.sourceTab, 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI');
    assert.equal(it.priceVerified, true);
    assert.equal(it.validFrom, '2026-09-20');
    assert.equal(it.validTo, '2026-12-31');
    totalRows += it.prices.length;
    for (const p of it.prices) {
      if (typeof p.retailPrice === 'number' && (p.retailPrice > 0 || p.isFree)) totalPrices++;
      if (typeof p.agencyPrice === 'number' && (p.agencyPrice > 0 || p.isFree)) totalPrices++;
    }
  }
  assert.equal(totalRows, 40, 'Total price rows across 7 tours must equal 40');
  assert.equal(totalPrices, 80, 'Total valid prices across 7 tours must equal 80');

  // Ba Na & Than Tai MUST both keep Em be < 1m = 0d (isFree: true), NOT dropped by >= 50000
  for (const id of ['lt-53e9fce8a4ed', 'lt-db1b04d7c908']) {
    const freeRow = byId.get(id).prices.find((p) => p.isFree === true);
    assert.ok(freeRow, `${id} must contain explicit free infant row`);
    assert.equal(freeRow.retailPrice, 0);
    assert.equal(freeRow.agencyPrice, 0);
    assert.equal(freeRow.condition, 'Dưới 1m');
  }

  // NHS-Hoi An (16h-21h) has "Đang cập nhật ảnh đúng tour" -> scheduleImageUrl MUST stay '' (0 wrong image!)
  // and placeholder excludes line MUST be filtered out (T26-M04 4.1 A)
  const nhs = byId.get('lt-edd626bd7a73');
  assert.equal(nhs.scheduleImageUrl, '');
  assert.equal(nhs.itineraryImageStatus, 'PENDING_UPDATE');
  assert.equal(nhs.departure, '16h00 – 21h00');
  assert.equal(nhs.excludes, '', 'Placeholder excludes on NHS-Hoi An must be hidden');
  assert.equal(nhs.childPolicy, '', 'Canonical Landtour must NOT duplicate notes into childPolicy');
  assert.equal(nhs.surcharges, '', 'Canonical Landtour must NOT duplicate notes into surcharges');

  // Ba Na Hills keeps excludes & notes cleanly separated (0 duplication into childPolicy/surcharges)
  const baNaItem = byId.get('lt-53e9fce8a4ed');
  assert.equal(baNaItem.childPolicy, '');
  assert.equal(baNaItem.surcharges, '');
  assert.match(baNaItem.excludes, /Chi phí cá nhân/);
  assert.match(baNaItem.notes, /Phụ thu đón tiễn/);

  // Linh Ung (14h-21h) keeps its exact https:// image & 302.500 / 277.500 prices
  const linhUng = byId.get('lt-73ed46823fd7');
  assert.equal(linhUng.scheduleImageUrl, 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp');
  assert.equal(linhUng.departure, '14h00 – 21h00');
  assert.equal(linhUng.prices[2].retailPrice, 302500);
  assert.equal(linhUng.prices[2].agencyPrice, 277500);

  // Rung Dua has 6 rows with paid Em be 1-4 tuoi (150k/150k, isFree: false)
  const rungDua = byId.get('lt-59259559f13a');
  const rdEb = rungDua.prices.find((p) => /Em bé Việt Nam/i.test(p.label));
  assert.ok(rdEb);
  assert.equal(rdEb.retailPrice, 150000);
  assert.equal(rdEb.agencyPrice, 150000);
  assert.equal(rdEb.isFree, false);
  assert.match(rdEb.condition, /1–4 tuổi/);

  // syncLandtoursFromSheet MUST NOT copy stale scheduleImageUrl from prev Firestore onto PENDING_UPDATE lt-edd626bd7a73
  const syncRes = ctx.CTVSync.syncLandtoursFromSheet(mockBook);
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.count, 7);
  const syncedNhs = pushedLandtours[0].find((x) => x.id === 'lt-edd626bd7a73');
  assert.equal(syncedNhs.scheduleImageUrl, '', 'syncLandtoursFromSheet must not resurrect stale image when Sheet says pending');
  assert.equal(syncedNhs.coverUrl, '');

  // dryRunVerifyThe25GasSources_ MUST pass 7/40/80 and report Ticket GHI CHÚ counts (read-only)
  const dry = ctx.dryRunVerifyThe25GasSources_(mockBook);
  assert.equal(dry.ok, true, `Dry run errors: ${JSON.stringify(dry.errors)}`);
  assert.equal(dry.readOnlyDryRun, true);
  assert.equal(dry.landtours.tourCount, 7);
  assert.equal(dry.landtours.rowCount, 40);
  assert.equal(dry.landtours.priceCount, 80);
  assert.equal(dry.landtours.baNaHasFreeZero, true);
  assert.equal(dry.landtours.thanTaiHasFreeZero, true);
  assert.equal(dry.landtours.nhsNoWrongImg, true);
  assert.ok(dry.tickets.rowsWithNote >= 8, `Expected >= 8 ticket rows with GHI CHÚ, got ${dry.tickets.rowsWithNote}`);
});

test('v6.10.6 [3/6] GAS Tickets read-only dynamic GHI CHÚ parser (SunWorld Col I & Vin Col J) + Wave 0 TicketCatalogNormalizer integration', async () => {
  let writeAttempts = 0;
  const ctx = loadGasContext({ useMerged: false });
  const [swSheet, vinSheet] = buildMockTicketSheets(() => { writeAttempts++; });
  const mockBook = { getSheets: () => [swSheet, vinSheet] };

  const gasTickets = ctx.CTVSync.parseTicketsFromSheet(mockBook);
  assert.equal(writeAttempts, 0, 'Ticket GAS parser MUST be 100% read-only (0 writes to Sheet)');
  assert.equal(gasTickets.length, 3, 'Expected Ba Na Hills + Fansipan + VinWonders Phu Quoc');

  const swBaNa = gasTickets.find((t) => /BA NA/i.test(t.title));
  const swFan = gasTickets.find((t) => /FANSIPAN/i.test(t.title));
  const vinPq = gasTickets.find((t) => /Phú Quốc/i.test(t.title));
  assert.ok(swBaNa && swFan && vinPq);

  // Merged Col I note on SunWorld Ba Na must attach verbatim multiline text to BOTH rows 4 & 5
  assert.ok(swBaNa.prices.length >= 6);
  for (const pr of swBaNa.prices) {
    assert.equal(pr.detailNote, 'Bao gồm cáp treo khứ hồi + Cầu Vàng\nÁp dụng khách ngoại tỉnh');
    assert.equal(pr.note, pr.detailNote);
  }
  assert.equal(swFan.prices[0].detailNote, 'Vé QR quét trực tiếp tại ga đi Hoàng Liên');

  // Merged Col J note on VinWonders Phu Quoc must attach verbatim multiline text to ALL price rows
  assert.ok(vinPq.prices.length >= 4);
  for (const pr of vinPq.prices) {
    assert.equal(pr.detailNote, 'Miễn phí dưới 100cm\nXuất mã QR sau khi thanh toán');
    assert.equal(pr.note, pr.detailNote);
  }

  // Feed GAS output into Wave 0 TicketCatalogNormalizer -> detailNote preserved verbatim!
  const { normalizeTicketsCatalogV68 } = await import(repoFileUrl('src', 'utils', 'TicketCatalogNormalizer.js'));
  const normalized = normalizeTicketsCatalogV68(gasTickets);
  const normBaNa = normalized.find((t) => t.parkGroupKey === 'sunworld_ba_na_hills');
  const normVin = normalized.find((t) => t.parkGroupKey === 'vinwonders_phu_quoc');
  assert.ok(normBaNa && normVin);
  assert.equal(normBaNa.prices[0].detailNote, 'Bao gồm cáp treo khứ hồi + Cầu Vàng\nÁp dụng khách ngoại tỉnh');
  assert.equal(normVin.prices[0].detailNote, 'Miễn phí dưới 100cm\nXuất mã QR sau khi thanh toán');
});

test('v6.10.6 [4/6] MergedCode.gs parity: syntax-clean full bundle runs dryRunVerifyThe25GasSources_ 7/40/80 + Ticket GHI CHÚ', () => {
  const ctx = loadGasContext({ useMerged: true });
  const canonicalSheet = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, CANONICAL_SHEET_ROWS);
  const legacySheet = makeMockSheet('LAND TOUR ĐÀ NẴNG', 414894054, [
    ['STT', 'LỊCH TRÌNH', 'CHƯƠNG TRÌNH TOUR', 'KHỞI HÀNH', 'GIÁ KHÁCH LẺ', 'GIÁ ĐẠI LÝ'],
    ['1', 'OLD TOUR', 'Old', '08h', '500.000', '450.000']
  ]);
  const mockBook = {
    getId: () => 'FILE_CHUAN_MERGED',
    getSheets: () => [legacySheet, canonicalSheet, ...buildMockTicketSheets()],
    getSheetByName: (n) => [legacySheet, canonicalSheet].find((s) => s.getName() === n) || null
  };

  assert.equal(ctx.TT_USE_CANONICAL_LANDTOUR_DN_, true);
  const dry = ctx.dryRunVerifyThe25GasSources_(mockBook);
  assert.equal(dry.ok, true, `MergedCode dryRun errors: ${JSON.stringify(dry.errors)}`);
  assert.equal(dry.landtours.tourCount, 7);
  assert.equal(dry.landtours.rowCount, 40);
  assert.equal(dry.landtours.priceCount, 80);
  assert.equal(dry.landtours.baNaHasFreeZero, true);
  assert.equal(dry.landtours.thanTaiHasFreeZero, true);
  assert.equal(dry.landtours.nhsNoWrongImg, true);
  assert.ok(dry.tickets.rowsWithNote >= 8);
});

test('v6.10.6 [5/6] Web UI (LandtourDocViewer & LandtourGridView): Cu Lao Cham 2-axis booking, conditions, free 0d (0 markup), Rung Dua 6 rows & NHS pending image guard', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const ctx = loadGasContext({ useMerged: false });
  const canonicalSheet = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, CANONICAL_SHEET_ROWS);
  const parsedTours = ctx.CTVSync.parseLandtoursFromSheet({
    getSheets: () => [canonicalSheet],
    getSheetByName: () => null
  });
  const byId = new Map(parsedTours.map((x) => [x.id, x]));

  const {
    mountLandtourDocViewer,
    resolveLandtourItineraryImage,
    resolveLandtourCoverImage,
    clearLandtourBookingDraftsForTest
  } = await import(repoFileUrl('src', 'views', 'LandtourDocViewer.js'));
  const { normalizeLandtourItemV2 } = await import(repoFileUrl('src', 'views', 'LandtourGridView.js'));

  clearLandtourBookingDraftsForTest();
  t.after(clearLandtourBookingDraftsForTest);

  // 1) Cù Lao Chàm 12 rows -> dual-axis (Đón tại Đà Nẵng / Đón tại cảng x VN / Quốc tế / Đoàn hỗn hợp) + condition display
  const clc = byId.get('lt-95c77a8b5d80');
  const hostClc = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostClc);
  let capturedClcPayload = null;
  const hClc = mountLandtourDocViewer(hostClc, clc, {
    useItineraryImage: true,
    markup: 100000,
    openBookingModal: (p) => { capturedClcPayload = p; return { close() {} }; }
  });

  assert.ok(hostClc.querySelector('[data-tt-lt-pickup-bar="pickup"]'), 'CLC must render Pickup Axis bar');
  assert.ok(hostClc.querySelector('[data-tt-lt-variant-bar="nationality"]'), 'CLC must render Nationality Axis bar');
  assert.ok(hostClc.querySelector('[data-tt-lt-mixed-toggle="1"]'), 'CLC must render Mixed Nationality toggle');

  // Condition labels must be displayed for CLC age tiers (Trên 9 tuổi, 1–<4 tuổi, 4–9 tuổi)
  const condTexts = [...hostClc.querySelectorAll('[data-tt-lt-counter-cond="1"]')].map((n) => n.textContent.trim());
  assert.ok(condTexts.some((c) => /Trên 9 tuổi/.test(c)), 'Must show Trên 9 tuổi condition');
  assert.ok(condTexts.some((c) => /1–<4 tuổi/.test(c)), 'Must show 1–<4 tuổi condition');
  assert.ok(condTexts.some((c) => /4–9 tuổi/.test(c)), 'Must show 4–9 tuổi condition');

  // Default: Đón tại Đà Nẵng + 2 NL VN (600k) = 1.200.000đ
  assert.match(hostClc.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /1\.200\.000/);

  // Switch pickup axis to Đón tại cảng -> 2 NL VN (540k) = 1.080.000đ
  hostClc.querySelector('[data-tt-lt-pickup-opt="pickup_port"]').click();
  assert.match(hostClc.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /1\.080\.000/);

  // Enable Mixed Mode (VN + Quốc tế) at Đón tại cảng + add 1 NL QT (640k) + 1 Free infant (0đ)
  const mixCb = hostClc.querySelector('[data-tt-lt-mixed-toggle="1"]');
  mixCb.checked = true;
  mixCb.onchange();
  hostClc.querySelector('[data-tt-lt-step-inc="pickup_port_intl_adult_0"]').click();
  hostClc.querySelector('[data-tt-lt-step-inc="policy_free_infant"]').click();

  // CTV net total = 2*540k + 1*640k + 1*0 = 1.720.000đ (4 khách), 0 markup on CTV total & 0 markup on free infant!
  assert.match(hostClc.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /1\.720\.000/);
  assert.match(hostClc.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /4 khách/);
  // Customer quote ref (+100k on 3 paid pax ONLY, 0 on infant): 2*(590+100) + 1*(690+100) + 0 = 2.170.000đ
  assert.match(hostClc.querySelector('[data-tt-lt-retail-ref="1"]').textContent, /2\.170\.000/);

  hostClc.querySelector('[data-tt-lt-book-cta="1"]').click();
  assert.ok(capturedClcPayload);
  assert.equal(capturedClcPayload.totalVnd, 1720000);
  assert.match(capturedClcPayload.extraBody, /Điểm đón tính giá: Đón tại cảng/);
  assert.match(capturedClcPayload.extraBody, /Đoàn hỗn hợp/);
  hClc.destroy();

  // 2) NHS-Hội An (lt-edd626bd7a73) -> 0 wrong tour image, keeps 16h00 – 21h00, shows pending image mode + booking bar
  const nhs = byId.get('lt-edd626bd7a73');
  assert.equal(resolveLandtourItineraryImage(nhs, null), null, 'NHS pending tour must NOT attach Linh Ung image');
  assert.equal(resolveLandtourCoverImage(nhs, null), null, 'NHS pending tour must NOT attach Linh Ung cover');
  const normNhs = normalizeLandtourItemV2(nhs);
  assert.equal(normNhs.scheduleImageUrl, '');
  assert.equal(normNhs.coverUrl, '');
  assert.equal(normNhs.departure, '16h00 – 21h00');

  const hostNhs = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostNhs);
  const hNhs = mountLandtourDocViewer(hostNhs, nhs, { useItineraryImage: true });
  assert.equal(hNhs.status, 'PENDING_IMAGE');
  assert.ok(hostNhs.querySelector('[data-tt-itinerary-pending="1"]'));
  assert.equal(hostNhs.querySelector('img'), null, 'Pending image tour must NOT render any <img>');
  assert.ok(hostNhs.querySelector('[data-tt-lt-booking-bar="1"]'), 'Pending image tour must still render booking bar');
  hNhs.destroy();

  // 3) Rừng Dừa (lt-59259559f13a) -> 6 verified rows, paid Em bé 1-4t = 150k (NOT Miễn phí), free Em bé <1t = 0đ
  const rd = byId.get('lt-59259559f13a');
  const normRd = normalizeLandtourItemV2(rd);
  assert.equal(normRd.priceStatus, 'OK');
  assert.equal(normRd.canBookDirect, true);
  assert.equal(normRd.prices.length, 6);

  const hostRd = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostRd);
  const hRd = mountLandtourDocViewer(hostRd, rd, { useItineraryImage: true });
  const rdRows = [...hostRd.querySelectorAll('[data-tt-lt-counter-row]')].map((row) => ({
    key: row.getAttribute('data-tt-lt-counter-row'),
    name: row.querySelector('.tt-lt-book-counter-name')?.textContent?.trim() || '',
    cond: row.querySelector('.tt-lt-book-counter-cond')?.textContent?.trim() || '',
    price: row.querySelector('.tt-lt-book-counter-price')?.textContent?.trim() || ''
  }));
  const paidInfantRow = rdRows.find((r) => /150\.000/.test(r.price));
  assert.ok(paidInfantRow, 'Rung Dua must show paid 150.000đ Em bé (1-4 tuổi) counter');
  assert.doesNotMatch(paidInfantRow.name, /Miễn phí/i, 'Paid 150k Em bé counter must NEVER be labeled Miễn phí');
  assert.match(paidInfantRow.cond, /1–4 tuổi/);
  const freeInfantRow = rdRows.find((r) => r.key === 'policy_free_infant');
  assert.ok(freeInfantRow && /Miễn phí \(0đ\)/.test(freeInfantRow.price), 'Rung Dua must also have free Em bé (<1 tuổi) counter');
  hRd.destroy();
});

test('v6.10.6 [6/6] Static hygiene: Zero Unicode Emoji, Zero external CDN & Zero Ops/VisualEditor imports across owned web & test files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
  const forbiddenImportRx = /(?:from\s+['"][^'"]*(?:\/ops\/|VisualEditor|views\/ve\/|LoyaltyAdminPanel)|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor|views\/ve\/|LoyaltyAdminPanel))/i;

  const files = [
    ['src', 'views', 'LandtourGridView.js'],
    ['src', 'views', 'LandtourDocViewer.js'],
    ['tests', 'v6106_landtour_gas.test.cjs']
  ];
  for (const parts of files) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    const emojiHit = src.match(emojiRx);
    assert.equal(emojiHit, null, `Disallowed Unicode Emoji "${emojiHit?.[0]}" in ${parts.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${parts.join('/')}`);
    if (parts[0] === 'src') {
      assert.equal(forbiddenImportRx.test(src), false, `Disallowed Ops/VisualEditor import in ${parts.join('/')}`);
    }
  }
});
