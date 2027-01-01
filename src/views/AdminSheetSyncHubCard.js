/**
 * Times Travel CTV v6.8.16 — Admin-Only 8 Google Sheets Sync Status & Action Center (mounted on #hub)
 * - Strictly visible ONLY to Admin / SuperAdmin (returns null for CTV / anonymous users)
 * - Zero Emoji/Dingbats, Zero external CDN, Zero secrets
 * - Displays live stats from catalog & /api/catalog-edge (stamp + index fresh check),
 *   all 8 Google Sheets with direct Apps Script links, copyable setup functions, and 1-click local JSON cache reset.
 */

export const SHEET_SYNC_REGISTRY_V6816 = Object.freeze([
  Object.freeze({
    no: 1,
    key: 'price_master',
    name: 'BÁO GIÁ TOÀN QUỐC (328+ KS, Landtour, Vé, Liên hệ)',
    sheetIdShort: '1pTQ6C0h…',
    scriptFile: '1_SheetBangGia_MergedCode_v6.8.15.gs',
    localPath: 'D:\\Antigravity Tổng\\làm web\\Goi_Tai_Ve_Va_Backup\\KetQua_XuLyTaiLieu\\TimesTravelCTV_The16_v6.8.13_Dot3\\1_SheetBangGia_MergedCode_v6.8.15.gs',
    scriptPasteStatus: 'CHƯA dán bản v6.8.15 lên Apps Script (đang chạy code cũ + trigger cũ timesHourlySync_ lỗi 360s)',
    defaultStatus: 'CẦN DÁN CODE & BẬT TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onEdit + onChange + Reconcile V4 + 1:1 Mirror Fallback + Edge Invalidate (chống timeout 150s)',
    steps: Object.freeze([
      'Bước 1 (Dán code): Bấm "Mở Apps Script (Dán code)" → chọn hết code cũ (Ctrl+A) → dán đè nội dung tệp 1_SheetBangGia_MergedCode_v6.8.15.gs → bấm Lưu (Ctrl+S).',
      'Bước 2 (Bật Trigger tức thời): Ở thanh chọn hàm trên cùng chọn SETUP_PHASE1_INIT_AND_AUTH → bấm Chạy (tự xóa timesHourlySync_ lỗi 360s, bật onEdit + onChange + 3 trigger nền).',
      'Bước 3 (Đồng bộ 1 lượt 328 KS): Chọn hàm RUN_FULL_SYNC_V6_NOW → bấm Chạy (~60–90 giây) để bật 1:1 cho cả 5 KS đang kẹt Hỏi Sales và 3 KS thiếu giá sàn.'
    ]),
    copyCmd: 'SETUP_PHASE1_INIT_AND_AUTH\nRUN_FULL_SYNC_V6_NOW',
    copyLabel: 'Copy tên 2 hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Google Sheet', url: 'https://docs.google.com/spreadsheets/d/1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY/edit', style: 'primary' }),
      Object.freeze({ label: 'Mở Apps Script (Dán code)', url: 'https://script.google.com/home/projects/1Nr65tXcMpkdVWT2nyUUGVBFdWTGNkZ0UlV5iBfQ4SQVwSm4IYTZA83h_/edit', style: 'accent' }),
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/home/projects/1Nr65tXcMpkdVWT2nyUUGVBFdWTGNkZ0UlV5iBfQ4SQVwSm4IYTZA83h_/triggers', style: 'soft' }),
      Object.freeze({ label: 'Nhật ký chạy', url: 'https://script.google.com/home/projects/1Nr65tXcMpkdVWT2nyUUGVBFdWTGNkZ0UlV5iBfQ4SQVwSm4IYTZA83h_/executions', style: 'soft' })
    ])
  }),
  Object.freeze({
    no: 2,
    key: 'allotment_sheet4',
    name: 'Sheet 4 — QUỸ ÔM TIMES TRAVEL',
    sheetIdShort: '11_6FUnj…',
    scriptFile: '2_SheetQuyOm_Sheet4Standalone_v6.8.15.gs',
    localPath: 'D:\\Antigravity Tổng\\làm web\\Goi_Tai_Ve_Va_Backup\\KetQua_XuLyTaiLieu\\TimesTravelCTV_The16_v6.8.13_Dot3\\2_SheetQuyOm_Sheet4Standalone_v6.8.15.gs',
    scriptPasteStatus: 'CHƯA dán bản v6.8.15 (mới thêm onAllotmentSheetChange_ + Edge Invalidate) & đang lỗi quyền chia sẻ file',
    defaultStatus: 'CHỜ KIỂM TRA',
    defaultTone: 'warn',
    syncMechanism: 'onEdit + onChange (v6.8.15) + 15 phút + Edge Invalidate',
    steps: Object.freeze([
      'Bước 1 (Sửa lỗi quyền): Bấm "Mở Google Sheet" → bấm Chia sẻ (Share) cấp quyền Xem cho tài khoản Google đang chạy Apps Script của Sheet Bảng giá.',
      'Bước 2 (Dán code): Ngay trên thanh menu của Sheet 4, vào Tiện ích mở rộng (Extensions) → Apps Script → dán đè tệp 2_SheetQuyOm_Sheet4Standalone_v6.8.15.gs → Lưu (Ctrl+S).',
      'Bước 3 (Bật Trigger): Chọn hàm SETUP_SHEET4_ALLOTMENT_TRIGGERS → bấm Chạy (tự bật đủ 3 trigger: onEdit + onChange + 15 phút).'
    ]),
    copyCmd: 'SETUP_SHEET4_ALLOTMENT_TRIGGERS',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Google Sheet (vào Extensions → Apps Script)', url: 'https://docs.google.com/spreadsheets/d/11_6FUnjX3ovhRORyzfJ3FSYXh35FUxY6D0MLLjVl3CA/edit', style: 'primary' })
    ])
  }),
  Object.freeze({
    no: 3,
    key: 'ops_staff',
    name: 'Ops #1 — Nhân sự & Phân quyền (85–90 cột CA:CG + CH:CL)',
    sheetIdShort: '1juM5OYR…',
    scriptFile: 'scripts/gas_phan_quyen_75_autosync.gs',
    localPath: 'D:\\làm web\\TimesTravelCTV\\scripts\\gas_phan_quyen_75_autosync.gs',
    scriptPasteStatus: 'ĐÃ nâng cấp scripts/gas_phan_quyen_75_autosync.gs (đọc động 85–90 cột CA:CG + CH:CL, bảo vệ R/BK/BL) — cần dán bản mới & kiểm tra Trigger',
    defaultStatus: 'ĐÃ NÂNG CẤP CODE · CẦN DÁN & KIỂM TRA TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onEdit + onChange + kiểm tra theo giờ (đọc động 85–90 cột A:CG / A:CL, HMAC 4 lớp -> /api/ops-staff; cấm sửa cột R/BK/BL)',
    steps: Object.freeze([
      'Bước 1 (Dán code mới): Bấm "Mở Apps Script (Dán code)" -> dán đè scripts/gas_phan_quyen_75_autosync.gs -> Ctrl+S (giữ nguyên 2 Script Properties đã lưu).',
      'Bước 2 (Bật Trigger): Chọn hàm installPhanQuyen75Triggers -> bấm Chạy (kiểm tra đủ onEdit + onChange + trigger theo giờ; giữ bảo vệ R/BK/BL).'
    ]),
    copyCmd: 'installPhanQuyen75Triggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Google Sheet', url: 'https://docs.google.com/spreadsheets/d/1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0/edit', style: 'primary' }),
      Object.freeze({ label: 'Mở Apps Script (Dán code)', url: 'https://script.google.com/u/0/home/projects/18iBOMxJqDwRBve5V8xl-OEpSIJrZeCf9jXVteBYOeTjovesbeYWYZizJ/edit', style: 'accent' }),
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/18iBOMxJqDwRBve5V8xl-OEpSIJrZeCf9jXVteBYOeTjovesbeYWYZizJ/triggers', style: 'soft' })
    ])
  }),
  Object.freeze({
    no: 4,
    key: 'ops_suppliers',
    name: 'Ops #2 — Email Nhà cung cấp (Cột A..I)',
    sheetIdShort: '1q7UoFMx…',
    scriptFile: '3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    localPath: 'D:\\Antigravity Tổng\\làm web\\Goi_Tai_Ve_Va_Backup\\KetQua_XuLyTaiLieu\\TimesTravelCTV_The16_v6.8.13_Dot3\\3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    scriptPasteStatus: 'ĐÃ gắn OpsEdgeSheetBridge.gs (onOpenBridgeMenu_); CHƯA lưu được 2 Properties vì ô trống TTNH3_INSTALL_BACKUP_ERROR & CHƯA bật Trigger',
    defaultStatus: 'ĐÃ DÁN CODE · CHỜ LƯU PROPERTIES & TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onBridgeEdit + onBridgeChange (chỉ đọc A..I, khóa chặn J..L)',
    steps: Object.freeze([
      'Bước 1 (Mở khóa Settings): Bấm "Mở Settings" → xóa hoặc điền NONE vào ô trống cũ TTNH3_INSTALL_BACKUP_ERROR → bấm Lưu 2 Script Properties.',
      'Bước 2 (Cập nhật code có onChange): Bấm "Mở Apps Script (Dán code)" → cập nhật hàm onBridgeChange + setupBridgeTriggers từ tệp #3 (giữ tên onOpenBridgeMenu_ để không đụng menu cũ) → Ctrl+S.',
      'Bước 3 (Bật Trigger): Chọn hàm setupBridgeTriggers → bấm Chạy (hoặc mở "Mở Triggers" thêm onBridgeEdit + onBridgeChange).'
    ]),
    copyCmd: 'setupBridgeTriggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Google Sheet', url: 'https://docs.google.com/spreadsheets/d/1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20/edit', style: 'primary' }),
      Object.freeze({ label: 'Mở Apps Script (Dán code)', url: 'https://script.google.com/u/0/home/projects/17aXnUSkOqlgVIjZKqDLfByYTY_xcEzKvdeDezaSPhKc2o2zN9xbOagLR/edit', style: 'accent' }),
      Object.freeze({ label: 'Mở Settings', url: 'https://script.google.com/u/0/home/projects/17aXnUSkOqlgVIjZKqDLfByYTY_xcEzKvdeDezaSPhKc2o2zN9xbOagLR/settings', style: 'soft' }),
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/17aXnUSkOqlgVIjZKqDLfByYTY_xcEzKvdeDezaSPhKc2o2zN9xbOagLR/triggers', style: 'soft' })
    ])
  }),
  Object.freeze({
    no: 5,
    key: 'ops_commit2027',
    name: 'Ops #3 — Commit / Voucher 2027 (3 tab)',
    sheetIdShort: '10lXnOzD…',
    scriptFile: '3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    localPath: 'D:\\Antigravity Tổng\\làm web\\Goi_Tai_Ve_Va_Backup\\KetQua_XuLyTaiLieu\\TimesTravelCTV_The16_v6.8.13_Dot3\\3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    scriptPasteStatus: 'ĐÃ gắn OpsEdgeSheetBridge.gs + ĐÃ lưu 2 Properties từ trước; cần cập nhật onBridgeChange & bật Trigger',
    defaultStatus: 'ĐÃ DÁN CODE · CHỜ BẬT TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onBridgeEdit + onBridgeChange (Tổng hợp / Theo tháng / Mốc HĐ; bỏ qua iPhone & Máy tính)',
    steps: Object.freeze([
      'Bước 1 (Cập nhật code có onChange): Bấm "Mở Apps Script (Dán code)" → dán đè 3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs → Ctrl+S.',
      'Bước 2 (Bật 2 Trigger): Chọn hàm setupBridgeTriggers → bấm Chạy (bật onBridgeEdit + onBridgeChange cho cả 3 tab).'
    ]),
    copyCmd: 'setupBridgeTriggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Google Sheet', url: 'https://docs.google.com/spreadsheets/d/10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ/edit', style: 'primary' }),
      Object.freeze({ label: 'Mở Apps Script (Dán code)', url: 'https://script.google.com/u/0/home/projects/1aeGQNCYVYtg6u6NTvnYzccBWj-D6YdQSWZ9hTsfhrcRRPoR-1KkmKZ_N/edit', style: 'accent' }),
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/1aeGQNCYVYtg6u6NTvnYzccBWj-D6YdQSWZ9hTsfhrcRRPoR-1KkmKZ_N/triggers', style: 'soft' })
    ])
  }),
  Object.freeze({
    no: 6,
    key: 'ops_kpi',
    name: 'Ops #4 — KPI giao theo tháng (Nguồn IT)',
    sheetIdShort: '1LmMi5qy…',
    scriptFile: '3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    localPath: 'D:\\Antigravity Tổng\\làm web\\Goi_Tai_Ve_Va_Backup\\KetQua_XuLyTaiLieu\\TimesTravelCTV_The16_v6.8.13_Dot3\\3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    scriptPasteStatus: 'ĐÃ gắn OpsEdgeSheetBridge.gs + ĐÃ lưu 2 Properties từ trước; cần cập nhật onBridgeChange & bật Trigger',
    defaultStatus: 'ĐÃ DÁN CODE · CHỜ BẬT TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onBridgeEdit + onBridgeChange (giữ nguyên số 0 đầu mã nhân viên)',
    steps: Object.freeze([
      'Bước 1 (Cập nhật code có onChange): Bấm "Mở Apps Script (Dán code)" → dán đè 3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs → Ctrl+S.',
      'Bước 2 (Bật 2 Trigger): Chọn hàm setupBridgeTriggers → bấm Chạy (bật onBridgeEdit + onBridgeChange).'
    ]),
    copyCmd: 'setupBridgeTriggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Google Sheet', url: 'https://docs.google.com/spreadsheets/d/1LmMi5qyHJkoZUDf1hsTeUXoEObHyZfpjHT3XgjrSzj0/edit', style: 'primary' }),
      Object.freeze({ label: 'Mở Apps Script (Dán code)', url: 'https://script.google.com/u/0/home/projects/1UR1gWvFAZZ-SIQttV-q5dwi-Cs3mPaiMh7c6qYwwG90vXPJWoBXxrr-A/edit', style: 'accent' }),
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/1UR1gWvFAZZ-SIQttV-q5dwi-Cs3mPaiMh7c6qYwwG90vXPJWoBXxrr-A/triggers', style: 'soft' })
    ])
  }),
  Object.freeze({
    no: 7,
    key: 'template_export',
    name: 'File mẫu #5 — Xuất đơn Kiều Giang (23 cột)',
    sheetIdShort: '1Va-ROpy…',
    scriptFile: 'Chỉ tham chiếu bố cục (FORBIDDEN_INBOUND)',
    localPath: '',
    scriptPasteStatus: 'KHÔNG dán Apps Script (file mẫu tham chiếu cố định)',
    defaultStatus: 'KHÓA CHẶN INBOUND',
    defaultTone: 'muted',
    syncMechanism: 'Chỉ làm mẫu xuất Excel/Sheet 23 cột A..W — không đồng bộ ngược vào hệ thống',
    steps: Object.freeze(['Giữ nguyên trạng thái khóa an toàn; không cần dán script hay cài Trigger.']),
    copyCmd: '',
    copyLabel: '',
    links: Object.freeze([
      Object.freeze({ label: 'Xem file mẫu', url: 'https://docs.google.com/spreadsheets/d/1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI/edit', style: 'soft' })
    ])
  }),
  Object.freeze({
    no: 8,
    key: 'ops_reconcile_2027',
    name: 'Đối soát Ngân hàng 2027 (41 cột A:AO — 2 chiều Booking 2026)',
    sheetIdShort: '1XWUPvPu…',
    scriptFile: 'scripts/gas_reconcile_2027_autosync.gs (v6.11.92)',
    localPath: 'D:\\làm web\\TimesTravelCTV\\scripts\\gas_reconcile_2027_autosync.gs',
    scriptPasteStatus: 'Sẵn sàng triển khai v6.11.92 (Sheet live hiện 39 cột A:AM; giữ booking2026SheetWritebackLive=false cho tới khi xong 4 bước)',
    defaultStatus: 'HOẠT ĐỘNG · CHỜ MỞ RỘNG A:AO & BẬT GHI 2 CHIỀU',
    defaultTone: 'warn',
    syncMechanism: 'onEdit + onChange 2 chiều (đọc động 39/40/41 cột A:AM/AN/AO, Booking 2026 thuần AN & hỗn hợp AO; giữ TK PL!U:W chỉ đọc)',
    steps: Object.freeze([
      'Bước 1: Mở rộng 4 tab sao kê (TK công ty, TK PL, TK NTS, Nguồn khác) lên 41 cột A:AO (AN = BOOKING 2026 checkbox, AO = TIỀN BOOKING 2026 (VND)) và tạo Protected Range AN1:AO5000 (chỉ Founder, Lan Anh NV005 và Service Account Web Sync được sửa).',
      'Bước 2: Vá lỗi regex AE2 ở tab TK NTS & Nguồn khác thành ([1-9][0-9]{0,2}(,[0-9]{3})+) và cập nhật công thức AF2/AG2/AM2 theo tài liệu scripts/reconcile_2027_sheet_formulas_an_ao.md.',
      'Bước 3: Mở Extensions -> Apps Script của Sheet, dán scripts/gas_reconcile_2027_autosync.gs (v6.11.92), Lưu và chạy setupReconcile2027Triggers (giữ TK PL!U:W chỉ đọc).',
      'Bước 4: Xác minh biến RECONCILE_2027_SHEET_ID trên Cloudflare Pages, kiểm thử đối chiếu 1 dòng rồi mới bật booking2026SheetWritebackLive=true.'
    ]),
    copyCmd: 'setupReconcile2027Triggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Google Sheet', url: 'https://docs.google.com/spreadsheets/d/1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc/edit', style: 'primary' })
    ])
  })
]);

export function canViewAdminSheetHub(userState) {
  if (!userState || typeof userState !== 'object') return false;
  return Boolean(userState.isSuperAdmin === true || userState.isAdmin === true);
}

export function summarizeCatalogSyncHealth(hotels = [], liveDiag = null) {
  const list = Array.isArray(hotels) ? hotels : [];
  const total = list.length;
  const contactSales = list.filter((h) => h && h.pricingStatus === 'CONTACT_SALES');
  const ready = total - contactSales.length;
  const readyNoMin = list.filter((h) => h && h.pricingStatus !== 'CONTACT_SALES' && !Number.isSafeInteger(h.minPrice));
  const stampHash = String(liveDiag?.stamp?.metaStamp?.indexHash || '');
  const indexHash = String(liveDiag?.index?.indexHash || '');
  const hashSynced = Boolean(stampHash && indexHash && stampHash === indexHash);
  const allotmentSync = liveDiag?.stamp?.allotmentSync || null;
  return {
    total,
    ready,
    contactSalesCount: contactSales.length,
    contactSalesNames: contactSales.map((h) => h.hotelName || h.id).slice(0, 10),
    readyNoMinCount: readyNoMin.length,
    stampHash,
    indexHash,
    hashSynced,
    metaUpdatedAt: liveDiag?.stamp?.metaStamp?.updatedAt || liveDiag?.index?.updatedAt || '',
    allotmentSync
  };
}

function formatShortVnTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    }).format(d);
  } catch {
    return String(iso).slice(0, 16).replace('T', ' ');
  }
}

function ensureAdminSheetHubStyles(doc) {
  if (!doc || !doc.head || doc.getElementById('tt-admin-sheet-hub-css')) return;
  const st = doc.createElement('style');
  st.id = 'tt-admin-sheet-hub-css';
  st.textContent = `
.tt-ash-card{margin:18px 0 12px;border:1px solid #d5e2dc;border-radius:14px;background:#ffffff;box-shadow:0 4px 16px rgba(19,60,49,.06);overflow:hidden;font-family:"Be Vietnam Pro",system-ui,sans-serif}
.tt-ash-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;background:linear-gradient(135deg,#133c31,#1b5445);color:#f8f7f3}
.tt-ash-title{margin:0;font-size:15px;font-weight:700;letter-spacing:-.01em}
.tt-ash-sub{margin:2px 0 0;font-size:12.5px;color:rgba(248,247,243,.86)}
.tt-ash-head-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tt-ash-btn{appearance:none;border:1px solid rgba(255,255,255,.32);background:rgba(255,255,255,.14);color:#fff;border-radius:8px;padding:7px 11px;font:600 12.5px/1.2 "Be Vietnam Pro",system-ui,sans-serif;cursor:pointer}
.tt-ash-btn:hover{background:rgba(255,255,255,.24)}
.tt-ash-btn.is-solid{background:#c47b5b;border-color:#c47b5b;color:#fff}
.tt-ash-btn:disabled{opacity:.6;cursor:wait}
.tt-ash-body{padding:14px 16px}
.tt-ash-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:14px}
.tt-ash-kpi{background:#f8faf9;border:1px solid #e2ebe6;border-radius:10px;padding:10px 12px}
.tt-ash-kpi-lbl{display:block;font-size:11.5px;color:#4b635b;font-weight:600;margin-bottom:3px}
.tt-ash-kpi-val{display:block;font-size:15px;font-weight:700;color:#102a22}
.tt-ash-note{margin:0 0 12px;padding:9px 12px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:12.5px;line-height:1.5}
.tt-ash-sec-hdr{margin:14px 0 8px;padding:6px 10px;border-left:3px solid #133c31;background:#f2f7f5;color:#133c31;font-size:12.5px;font-weight:700;border-radius:0 7px 7px 0}
.tt-ash-sec-hdr.is-muted{border-left-color:#64748b;background:#f1f5f9;color:#475569}
.tt-ash-list{display:flex;flex-direction:column;gap:10px}
.tt-ash-row{border:1px solid #e2ebe6;border-radius:10px;padding:12px 14px;background:#fcfdfd}
.tt-ash-row-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.tt-ash-row-name{font-size:13.5px;font-weight:700;color:#102a22}
.tt-ash-badge{display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;font-size:11.5px;font-weight:700}
.tt-ash-badge.ok{background:#dcfce7;color:#166534}
.tt-ash-badge.warn{background:#fef3c7;color:#92400e}
.tt-ash-badge.err{background:#fee2e2;color:#991b1b}
.tt-ash-badge.muted{background:#e2e8f0;color:#475569}
.tt-ash-meta{font-size:12px;color:#475569;margin:0 0 6px;line-height:1.45}
.tt-ash-paste-state{margin:0 0 7px;padding:7px 10px;border-radius:8px;background:#f8fafc;border:1px solid #cbd5e1;color:#0f172a;font-size:12px;line-height:1.45}
.tt-ash-paste-state.is-warn{background:#fff7ed;border-color:#fed7aa;color:#9a3412}
.tt-ash-paste-state.is-ok{background:#f0fdf4;border-color:#bbf7d0;color:#166534}
.tt-ash-path-box{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 7px;padding:6px 9px;border-radius:7px;background:#f1f5f9;border:1px dashed #cbd5e1;font-size:11.5px;color:#334155}
.tt-ash-path-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:#0f172a;word-break:break-all;flex:1;min-width:180px}
.tt-ash-steps{margin:0 0 9px;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px}
.tt-ash-steps li{font-size:12.5px;color:#1e293b;line-height:1.5;padding-left:10px;border-left:2px solid #cbd5e1}
.tt-ash-row-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tt-ash-link{display:inline-flex;align-items:center;padding:6px 11px;border-radius:7px;background:#133c31;color:#fff;text-decoration:none;font:600 12px/1.2 "Be Vietnam Pro",system-ui,sans-serif}
.tt-ash-link:hover{background:#1b5445}
.tt-ash-link.accent{background:#c47b5b;color:#fff}
.tt-ash-link.accent:hover{background:#ad6748}
.tt-ash-link.soft{background:#eef4f1;color:#133c31;border:1px solid #c9dcd3}
.tt-ash-link.soft:hover{background:#ddeae4}
.tt-ash-copy{appearance:none;border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:7px;padding:6px 10px;font:600 12px/1.2 "Be Vietnam Pro",system-ui,sans-serif;cursor:pointer}
.tt-ash-copy:hover{background:#f1f5f9}
.tt-ash-status-msg{font-size:12px;color:#0f766e;font-weight:600;margin:0 0 10px}
@media(max-width:680px){.tt-ash-head{padding:12px}.tt-ash-body{padding:12px}.tt-ash-row{padding:10px 12px}}
`;
  doc.head.appendChild(st);
}

let persistedExpanded = true;
let persistedLiveDiag = null;
let persistedStatusMessage = '';

export function renderAdminSheetSyncHubCard({
  doc = (typeof document !== 'undefined' ? document : null),
  userState = null,
  hotels = [],
  onCheckLive = null,
  onClearLocalCache = null,
  onCopy = null
} = {}) {
  if (!doc || !canViewAdminSheetHub(userState)) return null;
  ensureAdminSheetHubStyles(doc);

  let expanded = persistedExpanded;
  let checking = false;
  let liveDiag = persistedLiveDiag;
  let statusMessage = persistedStatusMessage;

  const sec = doc.createElement('section');
  sec.className = 'tt-ash-card';
  sec.setAttribute('data-tt-admin-sheet-hub', '1');

  const mk = (tag, text, cls) => {
    const n = doc.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };

  const render = () => {
    sec.replaceChildren();
    const activeHotels = Array.isArray(liveDiag?.index?.items) ? liveDiag.index.items : hotels;
    const stats = summarizeCatalogSyncHealth(activeHotels, liveDiag);

    const head = mk('div', undefined, 'tt-ash-head');
    const titleWrap = mk('div');
    titleWrap.append(
      mk('h3', 'Trung tâm Trạng thái & Hành động 8 Google Sheet (Chỉ Quản trị)', 'tt-ash-title'),
      mk('p', 'Theo dõi đồng bộ 1:1 tất cả Sheet database, đối chiếu cache JSON/Edge và mở nhanh từng dự án Apps Script.', 'tt-ash-sub')
    );

    const headActs = mk('div', undefined, 'tt-ash-head-acts');
    const checkBtn = mk('button', checking ? 'Đang kiểm tra live...' : 'Kiểm tra live ngay', 'tt-ash-btn is-solid');
    checkBtn.type = 'button';
    checkBtn.disabled = checking;
    checkBtn.onclick = async () => {
      if (checking || typeof onCheckLive !== 'function') return;
      checking = true;
      statusMessage = 'Đang gọi /api/catalog-edge (stamp + index fresh=1)...';
      render();
      try {
        const res = await onCheckLive();
        liveDiag = res || null;
        persistedLiveDiag = liveDiag;
        const freshStats = summarizeCatalogSyncHealth(Array.isArray(res?.index?.items) ? res.index.items : hotels, liveDiag);
        statusMessage = freshStats.hashSynced
          ? `Đã kiểm tra live: ${freshStats.total} KS (${freshStats.ready} READY · ${freshStats.contactSalesCount} CONTACT_SALES) — Hash Edge khớp 100% (${freshStats.stampHash}).`
          : `Đã kiểm tra live: ${freshStats.total} KS (${freshStats.ready} READY · ${freshStats.contactSalesCount} CONTACT_SALES).`;
        persistedStatusMessage = statusMessage;
      } catch (err) {
        statusMessage = 'Chưa kiểm tra được trạng thái live: ' + (err?.message || 'Vui lòng thử lại');
        persistedStatusMessage = statusMessage;
      } finally {
        checking = false;
        render();
      }
    };

    const clearBtn = mk('button', 'Xóa cache JSON máy này', 'tt-ash-btn');
    clearBtn.type = 'button';
    clearBtn.onclick = async () => {
      if (typeof onClearLocalCache !== 'function') return;
      clearBtn.disabled = true;
      statusMessage = 'Đang dọn sạch cache JSON (localStorage + IndexedDB) và tải lại từ server...';
      persistedStatusMessage = statusMessage;
      render();
      try {
        await onClearLocalCache();
        statusMessage = 'Đã dọn sạch cache JSON máy này và nạp mới thành công.';
        persistedStatusMessage = statusMessage;
      } catch (err) {
        statusMessage = 'Chưa xóa được cache: ' + (err?.message || 'Vui lòng thử lại');
        persistedStatusMessage = statusMessage;
      } finally {
        render();
      }
    };

    const toggleBtn = mk('button', expanded ? 'Thu gọn' : 'Mở rộng (8 Sheet)', 'tt-ash-btn');
    toggleBtn.type = 'button';
    toggleBtn.onclick = () => { expanded = !expanded; persistedExpanded = expanded; render(); };

    headActs.append(checkBtn, clearBtn, toggleBtn);
    head.append(titleWrap, headActs);
    sec.append(head);

    if (!expanded) return;

    const body = mk('div', undefined, 'tt-ash-body');
    if (statusMessage) body.append(mk('p', statusMessage, 'tt-ash-status-msg'));

    // Live Summary KPIs
    const kpiGrid = mk('div', undefined, 'tt-ash-summary');
    const addKpi = (lbl, val) => {
      const box = mk('div', undefined, 'tt-ash-kpi');
      box.append(mk('span', lbl, 'tt-ash-kpi-lbl'), mk('span', val, 'tt-ash-kpi-val'));
      kpiGrid.append(box);
    };
    addKpi('Tổng khách sạn trên Web', `${stats.total} KS (${stats.ready} có giá)`);
    addKpi('Đang kẹt Hỏi Sales / Thiếu minPrice', `${stats.contactSalesCount} Hỏi Sales · ${stats.readyNoMinCount} thiếu giá sàn`);
    addKpi('Đối chiếu Hash Edge (Stamp = Index)', liveDiag ? (stats.hashSynced ? `Khớp 100% (${stats.stampHash})` : `Stamp ${stats.stampHash || '—'} / Index ${stats.indexHash || '—'}`) : 'Bấm "Kiểm tra live ngay"');
    addKpi('Cập nhật gần nhất (Giờ VN)', formatShortVnTime(stats.metaUpdatedAt));
    body.append(kpiGrid);

    if (stats.contactSalesCount > 0) {
      body.append(mk(
        'p',
        `Các khách sạn đang ở trạng thái Hỏi Sales (${stats.contactSalesCount}): ${stats.contactSalesNames.join(', ')}. Sau khi dán file #1 (MergedCode.gs) và chạy RUN_FULL_SYNC_V6_NOW, toàn bộ sẽ tự động đồng bộ 1:1 lên Web.`,
        'tt-ash-note'
      ));
    }

    const doCopy = async (btn, text, origLabel) => {
      try {
        if (typeof onCopy === 'function') await onCopy(text);
        else if (typeof navigator !== 'undefined' && navigator.clipboard) await navigator.clipboard.writeText(text);
        btn.textContent = 'Đã copy';
        setTimeout(() => { btn.textContent = origLabel; }, 1800);
      } catch (_) {}
    };

    const renderGroup = (headingText, items, isMutedHeading = false) => {
      body.append(mk('div', headingText, isMutedHeading ? 'tt-ash-sec-hdr is-muted' : 'tt-ash-sec-hdr'));
      const listEl = mk('div', undefined, 'tt-ash-list');
      for (const item of items) {
        const row = mk('article', undefined, 'tt-ash-row');
        row.setAttribute('data-sheet-key', item.key);

        let badgeText = item.defaultStatus;
        let badgeTone = item.defaultTone;
        let dynamicDetail = '';

        if (item.key === 'price_master') {
          if (stats.contactSalesCount > 0) {
            badgeText = `${stats.ready}/${stats.total} READY · ${stats.contactSalesCount} CẦN DÁN SCRIPT`;
            badgeTone = 'warn';
          } else if (stats.total > 0) {
            badgeText = `${stats.total}/${stats.total} ĐỒNG BỘ 1:1 OK`;
            badgeTone = 'ok';
          }
        } else if (item.key === 'allotment_sheet4' && stats.allotmentSync) {
          if (stats.allotmentSync.ok === true) {
            badgeText = `LIVE OK (${stats.allotmentSync.fundCount || 0} quỹ)`;
            badgeTone = 'ok';
          } else if (stats.allotmentSync.ok === false) {
            badgeText = 'LỖI ĐỒNG BỘ / QUYỀN FILE';
            badgeTone = 'err';
            if (stats.allotmentSync.lastError) {
              dynamicDetail = `Lỗi live ghi nhận: "${stats.allotmentSync.lastError}" (lần thử: ${formatShortVnTime(stats.allotmentSync.lastAttemptAt)}).`;
            }
          }
        }

        const top = mk('div', undefined, 'tt-ash-row-top');
        top.append(
          mk('div', `#${item.no}. ${item.name}`, 'tt-ash-row-name'),
          mk('span', badgeText, `tt-ash-badge ${badgeTone}`)
        );
        row.append(top);

        row.append(mk('p', `Nguồn: ${item.sheetIdShort} · Tệp script: ${item.scriptFile} · Cơ chế: ${item.syncMechanism}`, 'tt-ash-meta'));

        if (item.scriptPasteStatus) {
          const isAlreadyPasted = /^ĐÃ\b/i.test(item.scriptPasteStatus);
          const isNotPasted = /^CHƯA\b/i.test(item.scriptPasteStatus);
          const stCls = isAlreadyPasted ? 'tt-ash-paste-state is-ok' : (isNotPasted ? 'tt-ash-paste-state is-warn' : 'tt-ash-paste-state');
          row.append(mk('p', `Tình trạng dán Apps Script: ${item.scriptPasteStatus}`, stCls));
        }

        if (item.localPath) {
          const pathBox = mk('div', undefined, 'tt-ash-path-box');
          pathBox.append(mk('span', 'Tệp .gs trên máy:', 'tt-ash-kpi-lbl'));
          pathBox.append(mk('code', item.localPath, 'tt-ash-path-code'));
          const cpPath = mk('button', 'Copy đường dẫn file .gs', 'tt-ash-copy');
          cpPath.type = 'button';
          cpPath.onclick = () => doCopy(cpPath, item.localPath, 'Copy đường dẫn file .gs');
          pathBox.append(cpPath);
          row.append(pathBox);
        }

        if (Array.isArray(item.steps) && item.steps.length) {
          const ol = mk('ol', undefined, 'tt-ash-steps');
          for (const stLine of item.steps) {
            ol.append(mk('li', stLine));
          }
          row.append(ol);
        }

        if (dynamicDetail) {
          row.append(mk('p', dynamicDetail, 'tt-ash-note'));
        }

        const acts = mk('div', undefined, 'tt-ash-row-acts');
        for (let i = 0; i < item.links.length; i++) {
          const lk = item.links[i];
          const linkCls = lk.style === 'accent'
            ? 'tt-ash-link accent'
            : (lk.style === 'soft' ? 'tt-ash-link soft' : 'tt-ash-link');
          const a = mk('a', lk.label, linkCls);
          a.href = lk.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          acts.append(a);
        }
        if (item.copyCmd) {
          const origLbl = item.copyLabel || 'Copy tên hàm';
          const cp = mk('button', origLbl, 'tt-ash-copy');
          cp.type = 'button';
          cp.onclick = () => doCopy(cp, item.copyCmd, origLbl);
          acts.append(cp);
        }
        if (acts.childNodes.length) row.append(acts);
        listEl.append(row);
      }
      body.append(listEl);
    };

    renderGroup(
      '7 Google Sheet đồng bộ chính (Mở Sheet · Mở Apps Script dán code · Bật Trigger)',
      SHEET_SYNC_REGISTRY_V6816.filter((s) => s.key !== 'template_export'),
      false
    );
    renderGroup(
      '1 File mẫu tham chiếu bố cục (Khóa chặn đồng bộ ngược — Không dán Apps Script)',
      SHEET_SYNC_REGISTRY_V6816.filter((s) => s.key === 'template_export'),
      true
    );

    sec.append(body);
  };

  render();
  return sec;
}
