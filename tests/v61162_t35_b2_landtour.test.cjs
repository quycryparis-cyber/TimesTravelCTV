'use strict';

/**
 * v6.11.62 (Thẻ 35 Đợt 2/5 — M35.04 Landtour Đà Nẵng 2027):
 * 1. Canonical 2027 Sheet parser (Edge & GAS SyncEngine.gs / MergedCode.gs parity):
 *    - Exact 2027 prices & times for 6 active tours (Ba Na 1,310,000 / 1,360,000 / 1,180,000 / 1,230,000,
 *      Than Tai 930,000 08h30-15h30, Linh Ung 550,000 14h00-21h00, NHS-Hoi An 500,000,
 *      Cu Lao Cham 610,000/560,000, Hue 820,000) — NEVER double-adds +100,000đ for intl!
 *    - Detects 'HẾT HIỆU LỰC – NGỪNG BÁN' (A120) on Rừng Dừa (lt-59259559f13a) -> active=false, status='INACTIVE',
 *      discontinued=true, while preserving 7/7 records (ID, images G/H, 2026 prices & history).
 *    - Syncs simultaneously to Firestore portal_public/landtours_index AND _WEB_LANDTOUR_SYNC (gid=1927516478),
 *      updating E/F/I/K/L/M/N/O/P/Q while preserving 100% existing Col G/H image URLs (0 reads from _LANDTOUR_TOUR_DB).
 * 2. Single Source of Truth Tet 2027 Engine (LandtourPricingSchema.js):
 *    - Hard blocks 2027-02-05 & 2027-02-06 ('Không nhận khách ngày 05–06/02/2027 (nghỉ Tết)').
 *    - Adds exactly +50,000đ/pax for Adults & Children on 2027-02-07 & 2027-02-08 (0đ free infants, NEVER double-applied).
 * 3. UI & Cart & Modal Enforcement:
 *    - LandtourGridView hides Rừng Dừa INACTIVE -> 6 active cards, preserves Linh Ứng 14h00–21h00.
 *    - LandtourDocViewer opens Rừng Dừa direct link in read-only archival mode (shows image & info, hides booking CTA),
 *      enforces Tet 05–06 blackout & Tet 07–08 +50,000đ surcharge live on active tours (2 NL + 1 TE + 1 EB = +150,000đ).
 *    - ServiceCartDrawer blocks discontinued tours & 05–06/02/2027 blackout, applies +50,000đ idempotently on 07–08/02/2027.
 *    - SharedBookingRequestModal blocks 05–06/02/2027 & discontinued Landtours before network call.
 * 4. Server Guards (submit-ticket.js & catalog-edge.js):
 *    - submit-ticket.js returns HTTP 400 TET_BLACKOUT_DATE for 05–06/02/2027 and HTTP 400 LANDTOUR_DISCONTINUED for Rừng Dừa.
 *    - catalog-edge.js preserves 7/7 records with normalized INACTIVE/discontinued flags.
 * 5. Policy Hygiene: ZERO Unicode Emoji across all touched files.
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

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;

// Exact 2027 canonical fixture matching live Sheet 'LAND TOUR ĐÀ NẴNG' (gid=878309545, A1:D120)
const CANONICAL_2027_SHEET_ROWS = [
  ['TIMES TRAVEL', '', '', ''],
  ['BẢNG GIÁ LAND TOUR ĐÀ NẴNG', '', '', ''],
  ['Hiệu lực: 01/01/2027 – 18/04/2027', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – BÀ NÀ HILLS', '', '', ''],
  ['Giờ khởi hành', '08h30 – 16h00', 'Hiệu lực', '01/01–18/04/2027'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 1,4m', '1.360.000', '1.310.000'],
  ['Người lớn quốc tế', 'Trên 1,4m', '1.410.000', '1.360.000'],
  ['Trẻ em Việt Nam', '1–1,4m', '1.230.000', '1.180.000'],
  ['Trẻ em quốc tế', '1–1,4m', '1.280.000', '1.230.000'],
  ['Em bé', 'Dưới 1m', 'Miễn phí', 'Miễn phí'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe du lịch đưa đón khứ hồi, cáp treo Bà Nà, buffet trưa', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân ngoài chương trình', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu 50.000đ/khách NL&TE ngày 07–08/02/2027; Không nhận khách ngày 05–06/02/2027.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN', '', '', ''],
  ['Giờ khởi hành', '16h00 – 21h00', 'Hiệu lực', '01/01–18/04/2027'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '550.000', '500.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '650.000', '600.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi', '275.000', '250.000'],
  ['Trẻ em quốc tế', '5–9 tuổi', '375.000', '350.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/api/media-img?k=landtour-itineraries%2F1798281216344____N_ng___Ng__H_nh_S_n___H_i_An_16h_21h_CHU_N.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón, vé Ngũ Hành Sơn, phố cổ Hội An, ăn tối', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Đồ uống và chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu 50.000đ/khách NL&TE ngày 07–08/02/2027; Không nhận khách ngày 05–06/02/2027.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – SUỐI KHOÁNG THẦN TÀI', '', '', ''],
  ['Giờ khởi hành', '08h30 – 15h30', 'Hiệu lực', '01/01–18/04/2027'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 1,4m', '980.000', '930.000'],
  ['Người lớn quốc tế', 'Trên 1,4m', '1.080.000', '1.030.000'],
  ['Trẻ em Việt Nam', '1–1,4m', '490.000', '465.000'],
  ['Trẻ em quốc tế', '1–1,4m', '590.000', '565.000'],
  ['Em bé', 'Dưới 1m', 'Miễn phí', 'Miễn phí'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-nui-than-tai.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón, vé vào cổng gói phổ thông, ăn trưa buffet', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Tắm bùn, tắm trà đạo', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu 50.000đ/khách NL&TE ngày 07–08/02/2027; Không nhận khách ngày 05–06/02/2027.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – CÙ LAO CHÀM', '', '', ''],
  ['Giờ khởi hành', '08h00 – 15h00', 'Hiệu lực', '01/01–18/04/2027'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Đón tại Đà Nẵng · Người lớn Việt Nam', 'Trên 9 tuổi', '660.000', '610.000'],
  ['Đón tại Đà Nẵng · Người lớn quốc tế', 'Trên 9 tuổi', '760.000', '710.000'],
  ['Đón tại Đà Nẵng · Trẻ em Việt Nam', '1–<4 tuổi', '330.000', '305.000'],
  ['Đón tại Đà Nẵng · Trẻ em quốc tế', '1–<4 tuổi', '430.000', '405.000'],
  ['Đón tại Đà Nẵng · Trẻ em Việt Nam', '4–9 tuổi', '528.000', '488.000'],
  ['Đón tại Đà Nẵng · Trẻ em quốc tế', '4–9 tuổi', '628.000', '588.000'],
  ['Đón tại cảng · Người lớn Việt Nam', 'Trên 9 tuổi', '610.000', '560.000'],
  ['Đón tại cảng · Người lớn quốc tế', 'Trên 9 tuổi', '710.000', '660.000'],
  ['Đón tại cảng · Trẻ em Việt Nam', '1–<4 tuổi', '305.000', '280.000'],
  ['Đón tại cảng · Trẻ em quốc tế', '1–<4 tuổi', '405.000', '380.000'],
  ['Đón tại cảng · Trẻ em Việt Nam', '4–9 tuổi', '488.000', '448.000'],
  ['Đón tại cảng · Trẻ em quốc tế', '4–9 tuổi', '588.000', '548.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-cu-lao-cham.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Cano cao tốc, lặn ngắm san hô, ăn trưa hải sản', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu 50.000đ/khách NL&TE ngày 07–08/02/2027; Không nhận khách ngày 05–06/02/2027.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – HUẾ', '', '', ''],
  ['Giờ khởi hành', '07h30 – 17h45', 'Hiệu lực', '01/01–18/04/2027'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '870.000', '820.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '970.000', '920.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi', '435.000', '410.000'],
  ['Trẻ em quốc tế', '5–9 tuổi', '535.000', '510.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-hue.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón, vé Đại Nội, lăng Khải Định, ăn trưa', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu 50.000đ/khách NL&TE ngày 07–08/02/2027; Không nhận khách ngày 05–06/02/2027.', '', '', ''],
  ['', '', '', ''],
  ['LINH ỨNG – NGŨ HÀNH SƠN – HỘI AN', '', '', ''],
  ['Giờ khởi hành', '14h00 – 21h00', 'Hiệu lực', '01/01–18/04/2027'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '600.000', '550.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '700.000', '650.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi', '300.000', '275.000'],
  ['Trẻ em quốc tế', '5–9 tuổi', '400.000', '375.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón, chùa Linh Ứng, Ngũ Hành Sơn, Hội An, ăn tối', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu 50.000đ/khách NL&TE ngày 07–08/02/2027; Không nhận khách ngày 05–06/02/2027.', '', '', ''],
  ['', '', '', ''],
  ['NGŨ HÀNH SƠN – RỪNG DỪA BẢY MẪU – PHỐ CỔ HỘI AN', '', '', ''],
  ['Giờ khởi hành', '13h30 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Từ đủ 9 tuổi', '800.000', '750.000'],
  ['Người lớn quốc tế', 'Từ đủ 9 tuổi', '900.000', '850.000'],
  ['Em bé Việt Nam', '1–4 tuổi', '150.000', '150.000'],
  ['Em bé quốc tế', '1–4 tuổi', '250.000', '250.000'],
  ['Trẻ em Việt Nam', '5–dưới 9 tuổi', '400.000', '375.000'],
  ['Trẻ em quốc tế', '5–dưới 9 tuổi', '500.000', '475.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-rung-dua-hoi-an.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón, thuyền thúng Rừng Dừa, Hội An', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['HẾT HIỆU LỰC – NGỪNG BÁN. Chỉ lưu lịch sử, không nhận khách và không hiển thị tour này trong danh sách đang bán.', '', '', '']
];

const EXISTING_WEB_SYNC_ROWS = [
  ['ID', 'Loại', 'Tiêu đề', 'Điểm đến', 'Khởi hành', 'Hiệu lực', 'Ảnh bìa (R2/WebP)', 'Ảnh lịch trình (R2/WebP)', 'Bảng giá tóm tắt', 'Mô tả ngắn', 'Bao gồm', 'Chính sách trẻ em', 'Phụ thu', 'Ghi chú', 'Trạng thái', 'Cập nhật lúc', 'Người sửa'],
  ['lt-53e9fce8a4ed', 'Landtour', 'ĐÀ NẴNG – BÀ NÀ HILLS', 'Đà Nẵng', '08h30 – 16h00', '20/09–31/12/2026', 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-bana.webp', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp', 'OLD 2026', 'Short Ba Na', '', '', '', '', 'ACTIVE', '2026-12-26', 'old'],
  ['lt-59259559f13a', 'Landtour', 'NGŨ HÀNH SƠN – RỪNG DỪA BẢY MẪU – PHỐ CỔ HỘI AN', 'Đà Nẵng', '13h30 – 21h00', '20/09–31/12/2026', 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-rungdua.webp', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-rung-dua-hoi-an.webp', 'OLD 2026', '', '', '', '', '', 'ACTIVE', '2026-12-26', 'old']
];

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'HTMLElement', 'Node',
    'Event', 'CustomEvent', 'KeyboardEvent', 'localStorage', 'sessionStorage', 'requestAnimationFrame'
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

function makeGasMockSheet(name, gid, grid, { writable = false, writtenOut = null } = {}) {
  let data = grid.map((r) => r.slice());
  return {
    getName: () => name,
    getSheetId: () => gid,
    isSheetHidden: () => false,
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(1, ...data.map((r) => r.length)),
    getRange: (r1, c1, nr, nc) => ({
      getDisplayValues: () => data.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, (_, i) => String(row[c1 - 1 + i] ?? ''))
      )),
      getValues: () => data.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, (_, i) => (row[c1 - 1 + i] !== undefined ? row[c1 - 1 + i] : ''))
      )),
      getRichTextValues: () => data.slice(r1 - 1, r1 - 1 + nr).map(() => (
        Array.from({ length: nc }, () => ({ getLinkUrl: () => null, getRuns: () => [] }))
      )),
      getFormulas: () => data.slice(r1 - 1, r1 - 1 + nr).map(() => Array.from({ length: nc }, () => '')),
      setValues: (vals) => {
        if (!writable) throw new Error(`UNEXPECTED_WRITE_ON_${name}`);
        data = vals.map((r) => r.slice());
        if (writtenOut) writtenOut.push(data);
      }
    })
  };
}

function loadGasVm({ useMerged = false, pushedLandtours = [] } = {}) {
  const secret = 'unit-test-secret-v61162-landtour-32chars';
  const propsMap = new Map(Object.entries({
    CTV_MODE: 'FULL_COPY',
    CTV_BOOK: 'BOOK_LANDTOUR_2027_1234567890',
    CTV_QA_BOOK: 'BOOK_LANDTOUR_2027_1234567890',
    CTV_PRODUCTION_BOOK: 'PROD_LANDTOUR_2027_0987654321',
    CTV_ALLOWLIST: 'ALL_CATALOG',
    CTV_APPROVE_ALL_COPY: 'YES',
    CTV_APPROVE_ALL_PRODUCTION: 'YES',
    CTV_FS_PROJECT_ID: 'timestravelctv',
    CTV_FS_API_KEY: 'fake-api-key',
    CTV_FS_EMAIL: 'bot@test.local',
    CTV_FS_PASSWORD: 'fake-password',
    CTV_FS_VAULT_KEY: 'a'.repeat(64),
    CTV_SECRET: secret
  }));
  const ctx = {
    console, Date, Math, Number, String, Boolean, Array, Object, Set, Map, RegExp, JSON, Error,
    encodeURIComponent, decodeURIComponent,
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()),
      computeHmacSha256Signature: (val, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(val), 'utf8').digest()),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      getUuid: () => crypto.randomUUID(),
      formatDate: () => '2026-12-30'
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsMap.has(k) ? propsMap.get(k) : null),
        setProperty: (k, v) => { propsMap.set(k, String(v)); },
        deleteProperty: (k) => { propsMap.delete(k); },
        getProperties: () => Object.fromEntries(propsMap.entries())
      }),
      getDocumentProperties: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }),
      getDocumentCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    UrlFetchApp: {
      fetch: (url, params = {}) => {
        const u = String(url);
        if (u.includes('identitytoolkit.googleapis.com')) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ idToken: 'fake-id-tok' }) };
        }
        if (u.includes('portal_public/landtours_index') && String(params?.method || 'get').toLowerCase() === 'patch') {
          const parsedBody = JSON.parse(params.payload || '{}');
          const rawJson = parsedBody?.fields?.json?.stringValue;
          if (rawJson) pushedLandtours.push(JSON.parse(rawJson));
          return { getResponseCode: () => 200, getContentText: '{}' };
        }
        return { getResponseCode: () => 200, getContentText: JSON.stringify({ fields: { json: { stringValue: '[]' } } }) };
      },
      fetchAll: (reqs) => reqs.map(() => ({ getResponseCode: () => 200, getContentText: '{}' }))
    },
    CTV: {
      config: () => ({ mode: 'PRODUCTION', book: 'FILE_CHUAN_2027', allCatalog: true, approveAllCopy: true, gids: new Set() }),
      eligible: () => true,
      catalogRecord: () => undefined,
      digest: (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', secret).update(`${d}:${v}`, 'utf8').digest('hex'),
      key: (_cfg, suffix) => `CTV_TEST_V61162_${suffix}`,
      props: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    },
    CTVFirestore: {
      enabled: () => true,
      getDoc: () => ({ fields: { json: { stringValue: '[]' } } }),
      parseFsDoc: (d) => ({ json: d?.fields?.json?.stringValue || '[]' }),
      pushLandtours: (items) => { pushedLandtours.push(items); return true; },
      patchDoc: () => true,
      notifyEdgeInvalidate: () => true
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

test('v6.11.62 [1/7] LandtourPricingSchema: canonical 2027 parser verifies all 6+1 tours, exact 2027 prices (0 double +100k), Linh Ung 14h00-21h00 & Rung Dua INACTIVE', async () => {
  const {
    parseCanonicalLandtourDnValues,
    buildWebLandtourSyncRow,
    isLandtourDiscontinued
  } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));

  const syncTabById = new Map([
    ['lt-53e9fce8a4ed', { coverUrl: 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-bana.webp', scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp' }],
    ['lt-59259559f13a', { coverUrl: 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-rungdua.webp', scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-rung-dua-hoi-an.webp' }]
  ]);

  const parsed = parseCanonicalLandtourDnValues(CANONICAL_2027_SHEET_ROWS, {
    sourceTab: 'LAND TOUR ĐÀ NẴNG',
    sourceGid: '878309545',
    syncTabById,
    nowIso: '2026-12-30T16:00:00.000Z'
  });

  assert.equal(parsed.length, 7, 'Must keep all 7 canonical tours (6 ACTIVE + 1 INACTIVE Rừng Dừa)');
  const byId = new Map(parsed.map((t) => [t.id, t]));

  // Ba Na 2027 exact prices
  const baNa = byId.get('lt-53e9fce8a4ed');
  assert.equal(baNa.active, true);
  assert.equal(baNa.status, 'ACTIVE');
  assert.equal(baNa.departure, '08h30 – 16h00');
  assert.equal(baNa.validFrom, '2027-01-01');
  assert.equal(baNa.validTo, '2027-04-18');
  assert.equal(baNa.prices[0].agencyPrice, 1310000);
  assert.equal(baNa.prices[1].agencyPrice, 1360000);
  assert.equal(baNa.prices[2].agencyPrice, 1180000);
  assert.equal(baNa.prices[3].agencyPrice, 1230000);
  assert.equal(baNa.prices[4].isFree, true);
  assert.equal(baNa.coverUrl, 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-bana.webp', 'Must preserve G coverUrl from _WEB_LANDTOUR_SYNC');

  // Than Tai 2027
  const thanTai = byId.get('lt-db1b04d7c908');
  assert.equal(thanTai.departure, '08h30 – 15h30');
  assert.equal(thanTai.prices[0].agencyPrice, 930000);
  assert.equal(thanTai.prices[1].agencyPrice, 1030000, 'Intl price already includes +100k — MUST NOT add +100k a second time');

  // Linh Ung 2027
  const linhUng = byId.get('lt-73ed46823fd7');
  assert.equal(linhUng.departure, '14h00 – 21h00');
  assert.equal(linhUng.prices[0].agencyPrice, 550000);
  assert.equal(linhUng.prices[1].agencyPrice, 650000);

  // NHS-Hoi An, Cu Lao Cham, Hue
  assert.equal(byId.get('lt-edd626bd7a73').prices[0].agencyPrice, 500000);
  assert.equal(byId.get('lt-95c77a8b5d80').prices[0].agencyPrice, 610000);
  assert.equal(byId.get('lt-95c77a8b5d80').prices[6].agencyPrice, 560000);
  assert.equal(byId.get('lt-c323a92b6ee2').prices[0].agencyPrice, 820000);

  // Rung Dua INACTIVE (HẾT HIỆU LỰC – NGỪNG BÁN at A120), keeps ID, G/H images & 2026 period
  const rd = byId.get('lt-59259559f13a');
  assert.equal(rd.active, false);
  assert.equal(rd.status, 'INACTIVE');
  assert.equal(rd.discontinued, true);
  assert.equal(rd.sellable, false);
  assert.equal(isLandtourDiscontinued(rd), true);
  assert.equal(rd.validPeriod, '20/09–31/12/2026');
  assert.equal(rd.coverUrl, 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-rungdua.webp');

  // _WEB_LANDTOUR_SYNC row preserves G/H images & marks O='INACTIVE' for Rung Dua
  const syncRowBaNa = buildWebLandtourSyncRow(baNa, { existingSyncRow: EXISTING_WEB_SYNC_ROWS[1], nowIso: '2026-12-30T16:00:00Z', actorEmail: 'founder@timestravel.vn' });
  assert.equal(syncRowBaNa[4], '08h30 – 16h00');
  assert.equal(syncRowBaNa[5], '01/01–18/04/2027');
  assert.equal(syncRowBaNa[6], 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-bana.webp', 'Col G preserved');
  assert.equal(syncRowBaNa[7], 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp', 'Col H preserved');
  assert.match(syncRowBaNa[8], /1,310,000/);
  assert.equal(syncRowBaNa[14], 'ACTIVE');

  const syncRowRd = buildWebLandtourSyncRow(rd, { existingSyncRow: EXISTING_WEB_SYNC_ROWS[2], nowIso: '2026-12-30T16:00:00Z', actorEmail: 'founder@timestravel.vn' });
  assert.equal(syncRowRd[6], 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-rungdua.webp', 'Col G preserved for Rung Dua');
  assert.equal(syncRowRd[14], 'INACTIVE');
});

test('v6.11.62 [2/7] Single Source of Truth Tet 2027 Engine: blocks 05-06/02/2027, adds +50k/pax NL&TE on 07-08/02/2027 (0d free infant, 0 double-apply)', async () => {
  const {
    evaluateLandtourDateAndTetPricing,
    computeLandtourOrderTotals,
    LANDTOUR_TET_2027_BLACKOUT_MESSAGE
  } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));

  const baNaSelections = [
    { label: 'Người lớn Việt Nam', agencyPrice: 1310000, retailPrice: 1360000, qty: 2 },
    { label: 'Trẻ em Việt Nam', agencyPrice: 1180000, retailPrice: 1230000, qty: 1 },
    { label: 'Em bé', agencyPrice: 0, retailPrice: 0, isFree: true, qty: 1 }
  ];
  const expectedBaseCtv = 2 * 1310000 + 1 * 1180000; // 3,800,000

  // 1) Blackout 05/02/2027 & 06/02/2027 (both ISO and dd/mm/yyyy)
  for (const blkDate of ['2027-02-05', '2027-02-06', '05/02/2027', '06/02/2027']) {
    const ev = evaluateLandtourDateAndTetPricing({ useDate: blkDate, selections: baNaSelections, baseTotalVnd: expectedBaseCtv });
    assert.equal(ev.blocked, true, `${blkDate} must be blocked`);
    assert.equal(ev.isTetBlackout, true);
    assert.equal(ev.errorCode, 'TET_BLACKOUT_DATE');
    assert.equal(ev.message, LANDTOUR_TET_2027_BLACKOUT_MESSAGE);

    const tot = computeLandtourOrderTotals({ selections: baNaSelections, useDate: blkDate });
    assert.equal(tot.tetBlocked, true);
    assert.equal(tot.ctvNetTotal, null);
  }

  // 2) Surcharge 07/02/2027 & 08/02/2027: 2 NL + 1 TE + 1 EB -> 3 paid pax * 50,000 = +150,000 (0 for free infant!)
  for (const surDate of ['2027-02-07', '2027-02-08']) {
    const tot = computeLandtourOrderTotals({ selections: baNaSelections, useDate: surDate });
    assert.equal(tot.tetBlocked, false);
    assert.equal(tot.tetSurchargeApplied, true);
    assert.equal(tot.tetChargeablePax, 3, '2 NL + 1 TE = 3 paid pax; 1 free infant MUST NOT be charged');
    assert.equal(tot.tetSurchargeTotalVnd, 150000);
    assert.equal(tot.totalPax, 4);
    assert.equal(tot.baseCtvNetTotal, expectedBaseCtv);
    assert.equal(tot.ctvNetTotal, expectedBaseCtv + 150000);

    // Idempotency: NEVER double-apply when tetSurchargeAlreadyApplied === true!
    const reEval = evaluateLandtourDateAndTetPricing({
      useDate: surDate,
      selections: baNaSelections,
      baseTotalVnd: tot.ctvNetTotal,
      tetSurchargeAlreadyApplied: true
    });
    assert.equal(reEval.tetSurchargeAppliedDeltaVnd, 0);
    assert.equal(reEval.finalTotalVnd, expectedBaseCtv + 150000);
  }

  // 3) Normal date 10/03/2027 -> 0đ surcharge
  const normalTot = computeLandtourOrderTotals({ selections: baNaSelections, useDate: '2027-03-10' });
  assert.equal(normalTot.tetBlocked, false);
  assert.equal(normalTot.tetSurchargeApplied, false);
  assert.equal(normalTot.tetSurchargeTotalVnd, 0);
  assert.equal(normalTot.ctvNetTotal, expectedBaseCtv);
});

test('v6.11.62 [3/7] Edge Action catalog-writeback.js sync_landtour_dn_canonical_2027 & catalog-edge.js 7/7 INACTIVE normalization', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions', 'api', 'catalog-writeback.js'));
  const { dedupeLandtoursById } = await import(repoFileUrl('functions', 'api', 'catalog-edge.js'));

  const writes = { firestore: null, sheetPut: null };
  const mockFetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('sheets.googleapis.com') && u.includes('fields=sheets.properties')) {
      return new Response(JSON.stringify({
        sheets: [
          { properties: { sheetId: 878309545, title: 'LAND TOUR ĐÀ NẴNG', hidden: false } },
          { properties: { sheetId: 1927516478, title: '_WEB_LANDTOUR_SYNC', hidden: true } }
        ]
      }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('LAND%20TOUR') && init.method === 'GET') {
      return new Response(JSON.stringify({ values: CANONICAL_2027_SHEET_ROWS }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('_WEB_LANDTOUR_SYNC') && init.method === 'GET') {
      return new Response(JSON.stringify({ values: EXISTING_WEB_SYNC_ROWS }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes(':clear')) {
      return new Response('{}', { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && init.method === 'PUT') {
      writes.sheetPut = JSON.parse(init.body);
      return new Response('{}', { status: 200 });
    }
    if (u.includes('firestore.googleapis.com') && u.includes('portal_public/landtours_index') && init.method === 'GET') {
      return new Response(JSON.stringify({ fields: { json: { stringValue: '[]' } } }), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com') && u.includes('portal_public/landtours_index') && init.method === 'PATCH') {
      writes.firestore = JSON.parse(init.body);
      return new Response('{}', { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };

  const req = new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer hdr.pay.sig' },
    body: JSON.stringify({ action: 'sync_landtour_dn_canonical_2027' })
  });
  const res = await onRequestPost({
    request: req,
    env: {
      FB_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'sa@test.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: 'fake'
    },
    fetcher: mockFetcher,
    saToken: 'fs-tok',
    sheetsToken: 'sh-tok',
    verifyFn: async () => ({ ok: true, uid: 'founder-1', email: 'quycryparis@gmail.com', isSuperAdmin: true }),
    loadAdminFn: async () => ({ role: 'super_admin', isSuperAdmin: true, active: true })
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.canonicalCount, 7);
  assert.equal(body.activeCount, 6);
  assert.equal(body.inactiveCount, 1);
  assert.deepEqual(body.discontinuedIds, ['lt-59259559f13a']);
  assert.equal(body.syncRowsWritten, 7);

  // Verify Firestore payload has 7/7 records with exact 2027 prices & Rung Dua INACTIVE
  const fsTours = JSON.parse(writes.firestore.fields.json.stringValue);
  assert.equal(fsTours.length, 7);
  const fsBaNa = fsTours.find((t) => t.id === 'lt-53e9fce8a4ed');
  const fsRd = fsTours.find((t) => t.id === 'lt-59259559f13a');
  assert.equal(fsBaNa.prices[0].agencyPrice, 1310000);
  assert.equal(fsRd.active, false);
  assert.equal(fsRd.status, 'INACTIVE');
  assert.equal(fsRd.discontinued, true);

  // Verify _WEB_LANDTOUR_SYNC writeback preserved Col G/H images & wrote O='INACTIVE' for Rung Dua
  assert.ok(writes.sheetPut && Array.isArray(writes.sheetPut.values));
  assert.equal(writes.sheetPut.values.length, 8); // 1 header + 7 rows
  const putBaNa = writes.sheetPut.values.find((r) => r[0] === 'lt-53e9fce8a4ed');
  const putRd = writes.sheetPut.values.find((r) => r[0] === 'lt-59259559f13a');
  assert.equal(putBaNa[6], 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-bana.webp');
  assert.equal(putBaNa[14], 'ACTIVE');
  assert.equal(putRd[6], 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-rungdua.webp');
  assert.equal(putRd[14], 'INACTIVE');

  // Verify catalog-edge.js dedupeLandtoursById keeps 7/7 and normalizes INACTIVE marker
  const edgeOut = dedupeLandtoursById([
    ...fsTours.slice(0, 6),
    { id: 'lt-59259559f13a', title: 'Rừng Dừa', notes: 'HẾT HIỆU LỰC – NGỪNG BÁN.' }
  ]);
  assert.equal(edgeOut.length, 7);
  const edgeRd = edgeOut.find((t) => t.id === 'lt-59259559f13a');
  assert.equal(edgeRd.active, false);
  assert.equal(edgeRd.status, 'INACTIVE');
  assert.equal(edgeRd.discontinued, true);
  assert.equal(edgeRd.sellable, false);
});

test('v6.11.62 [4/7] GAS SyncEngine.gs & MergedCode.gs parity: syncs 2027 prices + Rung Dua INACTIVE to BOTH Firestore and _WEB_LANDTOUR_SYNC (preserving G/H)', () => {
  for (const useMerged of [false, true]) {
    const pushedLandtours = [];
    const syncTabWrites = [];
    const ctx = loadGasVm({ useMerged, pushedLandtours });

    const canonicalSh = makeGasMockSheet('LAND TOUR ĐÀ NẴNG', 878309545, CANONICAL_2027_SHEET_ROWS);
    const syncSh = makeGasMockSheet('_WEB_LANDTOUR_SYNC', 1927516478, EXISTING_WEB_SYNC_ROWS, { writable: true, writtenOut: syncTabWrites });
    const mockBook = {
      getId: () => 'FILE_CHUAN_2027',
      getSheets: () => [canonicalSh, syncSh],
      getSheetByName: (nm) => [canonicalSh, syncSh].find((s) => s.getName() === nm) || null
    };

    const res = ctx.CTVSync.syncLandtoursFromSheet(mockBook);
    assert.equal(res.ok, true, `GAS sync failed (merged=${useMerged})`);
    assert.equal(res.count, 7);
    assert.equal(pushedLandtours.length, 1);

    const byId = new Map(pushedLandtours[0].map((t) => [t.id, t]));
    assert.equal(byId.get('lt-53e9fce8a4ed').prices[0].agencyPrice, 1310000);
    assert.equal(byId.get('lt-db1b04d7c908').departure, '08h30 – 15h30');
    assert.equal(byId.get('lt-73ed46823fd7').departure, '14h00 – 21h00');
    assert.equal(byId.get('lt-59259559f13a').active, false);
    assert.equal(byId.get('lt-59259559f13a').status, 'INACTIVE');
    assert.equal(byId.get('lt-59259559f13a').discontinued, true);

    assert.equal(syncTabWrites.length, 1, `GAS must write back _WEB_LANDTOUR_SYNC (merged=${useMerged})`);
    const writtenTable = syncTabWrites[0];
    assert.equal(writtenTable.length, 8);
    const rdRow = writtenTable.find((r) => r[0] === 'lt-59259559f13a');
    const bnRow = writtenTable.find((r) => r[0] === 'lt-53e9fce8a4ed');
    assert.equal(bnRow[6], 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-bana.webp');
    assert.equal(bnRow[14], 'ACTIVE');
    assert.equal(rdRow[6], 'https://ctv.timestravel.vn/api/media-img?k=custom-cover-rungdua.webp');
    assert.equal(rdRow[14], 'INACTIVE');
  }
});

test('v6.11.62 [5/7] UI E2E (LandtourGridView, LandtourDocViewer, SharedBookingRequestModal, ServiceCartDrawer): 6 active cards, Rung Dua archival view, Tet 05-06 block & 07-08 +50k', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { parseCanonicalLandtourDnValues } = await import(repoFileUrl('src', 'utils', 'LandtourPricingSchema.js'));
  const { renderLandtourGridV2 } = await import(repoFileUrl('src', 'views', 'LandtourGridView.js'));
  const { mountLandtourDocViewer, clearLandtourBookingDraftsForTest } = await import(repoFileUrl('src', 'views', 'LandtourDocViewer.js'));
  const { openSharedBookingRequestModal } = await import(repoFileUrl('src', 'views', 'SharedBookingRequestModal.js'));
  const { openServiceCartDrawer, addServiceToSharedCart } = await import(repoFileUrl('src', 'views', 'ServiceCartDrawer.js'));
  const { ServiceCartStore } = await import(repoFileUrl('src', 'utils', 'ServiceCartStore.js'));

  clearLandtourBookingDraftsForTest();
  t.after(clearLandtourBookingDraftsForTest);

  const tours7 = parseCanonicalLandtourDnValues(CANONICAL_2027_SHEET_ROWS);
  const byId = new Map(tours7.map((x) => [x.id, x]));

  // 1) LandtourGridView hides INACTIVE Rung Dua -> strictly 6 active cards, Linh Ung keeps 14h00 – 21h00
  const gridHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(gridHost);
  renderLandtourGridV2(gridHost, tours7);
  const cards = [...gridHost.querySelectorAll('.tt-ltv2-card')];
  assert.equal(cards.length, 6, 'Active catalog grid MUST show strictly 6 tours (Rừng Dừa hidden)');
  assert.equal(gridHost.querySelector('[data-tt-entity-id="lt-59259559f13a"]'), null);
  const linhUngCard = gridHost.querySelector('[data-tt-entity-id="lt-73ed46823fd7"]');
  assert.match(linhUngCard.textContent, /14h00\s*[–-]\s*21h00/);

  // 2) Direct link to discontinued Rung Dua on LandtourDocViewer -> shows archival banner + itinerary image, 0 booking CTA
  const rdHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(rdHost);
  const rdHandle = mountLandtourDocViewer(rdHost, byId.get('lt-59259559f13a'), { useItineraryImage: true });
  assert.equal(rdHandle.status, 'IMAGE_READY');
  assert.ok(rdHost.querySelector('img.tt-lt-itinerary-img'), 'Archival Rừng Dừa must still show itinerary image');
  assert.ok(rdHost.querySelector('[data-tt-lt-discontinued-banner="1"]'), 'Must show discontinued banner');
  assert.match(rdHost.textContent, /Hết hiệu lực\s*[–-]\s*Ngừng bán/);
  assert.equal(rdHost.querySelector('[data-tt-lt-book-cta="1"]'), null, 'Booking CTA must be hidden for discontinued tour');
  assert.equal(rdHost.querySelector('[data-tt-add-to-cart]'), null, 'Add to cart must be hidden for discontinued tour');
  rdHandle.destroy();

  // 3) Active Ba Na on LandtourDocViewer: 05/02/2027 blackout blocks CTA; 07/02/2027 adds +150k for 2NL+1TE+1EB
  const bnHost = dom.doc.createElement('div');
  dom.doc.body.appendChild(bnHost);
  let capturedModal = null;
  const bnHandle = mountLandtourDocViewer(bnHost, byId.get('lt-53e9fce8a4ed'), {
    useItineraryImage: true,
    openBookingModal: (p) => { capturedModal = p; return { close() {} }; }
  });
  const dateIn = bnHost.querySelector('[data-tt-lt-book-date="1"]');
  const ctaBtn = bnHost.querySelector('[data-tt-lt-book-cta="1"]');

  // Select 2027-02-05 -> blackout blocks CTA
  dateIn.value = '2027-02-05';
  dateIn.onchange();
  assert.equal(ctaBtn.disabled, true);
  assert.ok(bnHost.querySelector('[data-tt-lt-tet-blackout="1"]'));
  assert.match(bnHost.textContent, /Không nhận khách ngày 05–06\/02\/2027/);
  ctaBtn.onclick();
  assert.equal(capturedModal, null, 'Blackout date must NOT open booking modal');

  // Switch to 2027-02-07 + add 1 child + 1 free infant (total: 2 NL + 1 TE + 1 EB)
  dateIn.value = '2027-02-07';
  dateIn.onchange();
  bnHost.querySelector('[data-tt-lt-step-inc="vn_child_1"]').click();
  bnHost.querySelector('[data-tt-lt-step-inc="shared_infant_0"]').click();
  assert.equal(ctaBtn.disabled, false);
  assert.ok(bnHost.querySelector('[data-tt-lt-tet-surcharge="1"]'));
  // 2*1,310,000 + 1*1,180,000 + 3*50,000 = 3,950,000
  assert.match(bnHost.querySelector('[data-tt-lt-ctv-total="1"]').textContent, /3\.950\.000/);
  ctaBtn.click();
  assert.ok(capturedModal);
  assert.equal(capturedModal.totalVnd, 3950000);
  assert.equal(capturedModal.tetSurchargeApplied, true);
  assert.equal(capturedModal.tetSurchargeTotalVnd, 150000);
  bnHandle.destroy();

  // 4) SharedBookingRequestModal blocks 2027-02-06 blackout & discontinued Rung Dua
  let submitHits = 0;
  const blkModal = openSharedBookingRequestModal({
    entryPoint: 'landtour',
    tourId: 'lt-53e9fce8a4ed',
    productTitle: '[Tour] ĐÀ NẴNG – BÀ NÀ HILLS',
    useDate: '2027-02-06',
    totalVnd: 2620000,
    onSubmit: async () => { submitHits++; return { ok: true }; }
  });
  const blkRes = await blkModal.submitChannel('web');
  assert.equal(blkRes.ok, false);
  assert.equal(blkRes.error, 'TET_BLACKOUT_DATE');
  assert.equal(submitHits, 0);
  blkModal.close();

  const rdModal = openSharedBookingRequestModal({
    entryPoint: 'landtour',
    tour: byId.get('lt-59259559f13a'),
    productTitle: '[Tour] RỪNG DỪA',
    useDate: '2027-03-10',
    totalVnd: 1500000,
    onSubmit: async () => { submitHits++; return { ok: true }; }
  });
  const rdRes = await rdModal.submitChannel('web');
  assert.equal(rdRes.ok, false);
  assert.equal(rdRes.error, 'LANDTOUR_DISCONTINUED');
  assert.equal(submitHits, 0);
  rdModal.close();

  // 5) ServiceCartDrawer blocks adding Rung Dua, blocks 05-06/02/2027, and idempotently calculates +50k on 07-08/02/2027
  const cartStore = new ServiceCartStore({ scopeKey: 'test_m35_04' });
  const rdAdd = addServiceToSharedCart({
    serviceType: 'landtour',
    productId: 'lt-59259559f13a',
    productName: 'Rừng Dừa',
    discontinued: true,
    active: false,
    totalVnd: 750000
  }, { cart: cartStore });
  assert.equal(rdAdd.blocked, true);
  assert.equal(rdAdd.error, 'LANDTOUR_DISCONTINUED');
  assert.equal(cartStore.getSnapshot().lines.length, 0);

  const addedBaNa = addServiceToSharedCart({
    serviceType: 'landtour',
    productId: 'lt-53e9fce8a4ed',
    productName: 'ĐÀ NẴNG – BÀ NÀ HILLS',
    useDate: '2027-03-10',
    qty: 2,
    adults: 2,
    children: 0,
    infants: 1,
    unitPriceVnd: 1310000,
    totalVnd: 2620000,
    priceConfirmed: true
  }, { cart: cartStore });
  assert.ok(addedBaNa.cartLineId);

  const drawer = openServiceCartDrawer({ doc: dom.doc, cart: cartStore, initialView: 'full' });
  const cartDateIn = drawer.drawer.querySelector(`[data-cart-line-date="${addedBaNa.cartLineId}"]`);

  // Change date -> 2027-02-07 -> +100,000 (2 NL, 0 for 1 infant) = 2,720,000
  cartDateIn.value = '2027-02-07';
  cartDateIn.onchange();
  assert.equal(cartStore.getSnapshot().lines[0].totalVnd, 2720000);

  // Change date -> 2027-02-08 -> STILL 2,720,000 (NEVER double-charged to 2,820,000!)
  const cartDateIn2 = drawer.drawer.querySelector(`[data-cart-line-date="${addedBaNa.cartLineId}"]`);
  cartDateIn2.value = '2027-02-08';
  cartDateIn2.onchange();
  assert.equal(cartStore.getSnapshot().lines[0].totalVnd, 2720000, 'Switching 07/02 -> 08/02 MUST NOT double-charge +50k');

  // Change date -> 2027-03-10 -> back to 2,620,000
  const cartDateIn3 = drawer.drawer.querySelector(`[data-cart-line-date="${addedBaNa.cartLineId}"]`);
  cartDateIn3.value = '2027-03-10';
  cartDateIn3.onchange();
  assert.equal(cartStore.getSnapshot().lines[0].totalVnd, 2620000);

  // Change date -> 2027-02-05 -> blocked + submit button disabled
  const cartDateIn4 = drawer.drawer.querySelector(`[data-cart-line-date="${addedBaNa.cartLineId}"]`);
  cartDateIn4.value = '2027-02-05';
  cartDateIn4.onchange();
  assert.equal(drawer.drawer.querySelector('[data-cart-submit-selected="1"]').disabled, true);
  assert.equal(drawer.triggerSendSelected(), null);
  drawer.close();
});

test('v6.11.62 [6/7] Server Guard submit-ticket.js: HTTP 400 TET_BLACKOUT_DATE (05-06/02/2027) & HTTP 400 LANDTOUR_DISCONTINUED (Rung Dua)', async () => {
  const { onRequestPost, validateLandtourBookingServerGuard } = await import(repoFileUrl('functions', 'api', 'submit-ticket.js'));

  // Unit tests on validateLandtourBookingServerGuard
  const blk = validateLandtourBookingServerGuard({
    entryPoint: 'landtour',
    body: { entryPoint: 'landtour', tourId: 'lt-53e9fce8a4ed', useDate: '2027-02-05', totalVnd: 2620000 }
  });
  assert.equal(blk.ok, false);
  assert.equal(blk.status, 400);
  assert.equal(blk.error, 'TET_BLACKOUT_DATE');

  const disc = validateLandtourBookingServerGuard({
    entryPoint: 'landtour',
    body: { entryPoint: 'landtour', tourId: 'lt-59259559f13a', useDate: '2027-03-10', totalVnd: 750000 }
  });
  assert.equal(disc.ok, false);
  assert.equal(disc.status, 400);
  assert.equal(disc.error, 'LANDTOUR_DISCONTINUED');

  // Full onRequestPost integration returning HTTP 400 before any Firestore write
  const firestoreWrites = [];
  const mockFetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('portal_public/landtours_index')) {
      return new Response(JSON.stringify({
        fields: {
          json: {
            stringValue: JSON.stringify([
              { id: 'lt-53e9fce8a4ed', active: true, status: 'ACTIVE' },
              { id: 'lt-59259559f13a', active: false, status: 'INACTIVE', discontinued: true }
            ])
          }
        }
      }), { status: 200 });
    }
    if (init.method === 'POST' || init.method === 'PATCH') {
      firestoreWrites.push(u);
    }
    return new Response(JSON.stringify({ fields: {} }), { status: 200 });
  };

  const { generateKeyPairSync } = crypto;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@test.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const reqTet = new Request('https://ctv.timestravel.vn/api/submit-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      intent: 'CONFIRM_BOOKING',
      entryPoint: 'landtour',
      tourId: 'lt-53e9fce8a4ed',
      productTitle: '[Tour] ĐÀ NẴNG – BÀ NÀ HILLS',
      useDate: '2027-02-06',
      name: 'CTV Test',
      phone: '0905123456',
      totalVnd: 2620000
    })
  });
  const resTet = await onRequestPost({ request: reqTet, env, fetcher: mockFetcher });
  assert.equal(resTet.status, 400);
  const jsonTet = await resTet.json();
  assert.equal(jsonTet.ok, false);
  assert.equal(jsonTet.error, 'TET_BLACKOUT_DATE');
  assert.match(jsonTet.message, /05–06\/02\/2027/);

  const reqDisc = new Request('https://ctv.timestravel.vn/api/submit-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      intent: 'CONFIRM_BOOKING',
      entryPoint: 'landtour',
      tourId: 'lt-59259559f13a',
      productTitle: '[Tour] RỪNG DỪA',
      useDate: '2027-03-10',
      name: 'CTV Test',
      phone: '0905123456',
      totalVnd: 750000
    })
  });
  const resDisc = await onRequestPost({ request: reqDisc, env, fetcher: mockFetcher });
  assert.equal(resDisc.status, 400);
  const jsonDisc = await resDisc.json();
  assert.equal(jsonDisc.ok, false);
  assert.equal(jsonDisc.error, 'LANDTOUR_DISCONTINUED');
  assert.equal(firestoreWrites.length, 0, 'Blocked requests MUST NOT write to Firestore');
});

test('v6.11.62 [7/7] Static Hygiene: ZERO Unicode Emoji across all M35.04 owned files', () => {
  const ownedFiles = [
    'src/utils/LandtourPricingSchema.js',
    'src/views/LandtourGridView.js',
    'src/views/LandtourDocViewer.js',
    'src/views/SharedBookingRequestModal.js',
    'src/views/ServiceCartDrawer.js',
    'functions/api/catalog-writeback.js',
    'functions/api/catalog-edge.js',
    'functions/api/submit-ticket.js',
    'tests/v61162_t35_b2_landtour.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const hit = src.match(STRICT_EMOJI_RE);
    assert.equal(hit, null, `Forbidden Unicode Emoji in ${rel}: ${hit ? hit[0] : ''}`);
  }
});
