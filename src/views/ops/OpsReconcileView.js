/**
 * Times Travel CTV v6.8.5 — Thu/Chi (Mẫu 2) & Công nợ (Mẫu 3) + Bank Statement Reconciliation
 * File: src/views/ops/OpsReconcileView.js
 * Exports:
 *   - parseBankStatementLines(rawText, opts)
 *   - renderOpsReconcileView(hostEl, ctx = {}, params = {})
 * Features:
 *   - Mode 'thuchi' (Mẫu 2):
 *       * 3 primary tabs: Phiếu thu chờ (PTC) | Phiếu thu (PT) | Phiếu chi (PC)
 *       * CHƯA PHÂN BỔ (GDxxxx) with 1-N / N-1 allocation & Auto-Drain Loyalty progress bar
 *       * Chuyển quỹ nội bộ (CQxxxx) — 0 double counting
 *       * Sổ quỹ & Công nợ theo Tình trạng (+chi / -thu)
 *       * Hàng chờ đối soát thiếu/trùng mã (ops_reconcile_review_queue)
 *       * Nhập File Đối soát / File Vé máy bay & Sao kê ngân hàng + Confirm-Gated Reversal
 *       * Form lập phiếu tách bạch Nhóm nghiệp vụ vs Nguồn-Đích tiền + Chứng từ ngoài booking (Quỹ/NCC + Chi phí công ty)
 *   - Mode 'congno' (Mẫu 3):
 *       * 2 tabs: Phải thu khách | Phải trả NCC
 *       * Prominent Customer Refund strip ("Đã thu ... · Còn phải hoàn ... · Đã hoàn ...")
 *         + Accountant button "Lập phiếu hoàn tiền khách" (CUSTOMER_REFUND)
 *   - Hard RBAC lock: when !actor.canMutateFinanceVouchers (Founder default / Manager / Sales),
 *     hides/locks all mutation actions and shows "Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu)".
 *   - Zero Emoji/Dingbats Unicode, Zero external CDN.
 */
import {
  exportOpsVoucherPdf,
  isVoucherPdfExportable,
  isVerifiedReceiptVoucher,
  UNVERIFIED_RECEIPT_LABEL
} from './OpsVoucherPdf.js';
import { bindVndMoneyInput, parseStrictVndInput, formatVndNumberDots } from '../../utils/CurrencyMarkupInput.js';
import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';
import {
  openOutsideVoucherModal,
  canActorCreateOutsideVoucherUi,
  canActorApprovePaymentVoucherUi,
  canActorDisburseApprovedPaymentUi,
  getOutsideVoucherStatusMeta,
  OFFSET_SOURCE_NOTE
} from './OpsOutsideVoucherModal.js';
import {
  buildOpsWorkbookXlsx,
  triggerXlsxDownload,
  coerceAccountingNumberCell
} from '../../utils/OpsXlsxBuilder.js';

const MAX_ORDERS_PER_CALL = 10;
const MAX_DRAIN_ITERATIONS = 40;
const SVG_NS = 'http://www.w3.org/2000/svg';
const RECONCILE_MAU4_STYLE_ID = 'tt-ops-reconcile-mau4-styles';
const DEFAULT_RECONCILE_2027_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
const RECONCILE_2027_TAB_GIDS = Object.freeze({
  COMPANY_BANK: '1503',
  COMPANY_ACCOUNT: '1503',
  PL_ACCOUNT: '1504',
  NTS_ACCOUNT: '2026122301',
  OTHER_SOURCE: '2026122302'
});

const RECONCILE_MAU4_SCOPED_CSS = `
.ops-pc-mau4-filter-bar { display:flex; flex-wrap:wrap; align-items:center; gap:8px; background:#FFFFFF; border:1px solid #DCE5E2; border-radius:12px; padding:8px 12px; }
.ops-pc-mau4-filter-bar .ops-select { min-height:34px; padding:4px 10px; border-radius:8px; border:1px solid #DCE5E2; background:#FFFFFF; color:#182420; font-size:13px; font-weight:700; }
.ops-pc-mau4-grid { display:grid; grid-template-columns:minmax(0,48fr) minmax(0,52fr); gap:14px; align-items:stretch; }
.ops-pc-mau4-card { background:#FFFFFF; border:1px solid #DCE5E2; border-radius:14px; padding:16px; display:flex; flex-direction:column; gap:10px; }
.ops-pc-mau4-card-head { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
.ops-pc-mau4-title { margin:0; font-size:17px; font-weight:800; color:#113B2B; line-height:1.25; }
.ops-pc-mau4-supplier { font-size:14.5px; font-weight:700; color:#182420; }
.ops-pc-mau4-kv { display:flex; flex-direction:column; gap:7px; border-top:1px solid #EDF2F0; padding-top:10px; }
.ops-pc-mau4-kv-row { display:flex; align-items:baseline; justify-content:space-between; gap:12px; font-size:13.5px; }
.ops-pc-mau4-kv-lbl { color:#5C6B66; font-weight:500; flex-shrink:0; }
.ops-pc-mau4-kv-val { color:#182420; font-weight:700; text-align:right; word-break:break-word; font-variant-numeric:tabular-nums; }
.ops-pc-mau4-kv-val.is-forest { color:#0F513D; font-size:15px; font-weight:800; }
.ops-pc-mau4-mint-box { display:flex; align-items:flex-start; gap:8px; background:#E5F2EC; border:1px solid #B7DEC9; color:#0F513D; border-radius:10px; padding:10px 12px; font-size:13px; font-weight:600; line-height:1.4; }
.ops-pc-mau4-warn-box { display:flex; align-items:flex-start; gap:8px; background:#FDF1D6; border:1px solid #F3D19C; color:#92400E; border-radius:10px; padding:10px 12px; font-size:13px; font-weight:600; line-height:1.4; }
.ops-pc-mau4-danger-box { display:flex; align-items:flex-start; gap:8px; background:#FDECE8; border:1px solid #F5C2B8; color:#991B1B; border-radius:10px; padding:10px 12px; font-size:13px; font-weight:600; line-height:1.4; }
.ops-pc-mau4-full-btn { width:100%; display:inline-flex; align-items:center; justify-content:center; gap:7px; padding:9px 12px; border-radius:10px; border:1px solid #D3DDD9; background:#FFFFFF; color:#182420; font-size:13.5px; font-weight:700; text-decoration:none; cursor:pointer; box-sizing:border-box; }
.ops-pc-mau4-full-btn:hover { background:#F4F7F6; border-color:#B5C5BF; }
.ops-pc-mau4-src-title { font-size:14px; font-weight:800; color:#182420; }
.ops-pc-mau4-foot-actions { display:flex; flex-direction:column; gap:8px; margin-top:auto; padding-top:4px; }
.ops-rec-err-banner { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; background:#FEF2F2; border:1px solid #FECACA; border-left:4px solid #DC2626; color:#991B1B; border-radius:10px; padding:10px 14px; margin:8px 0; font-size:13px; line-height:1.4; }
.ops-rec-err-banner-body { display:flex; flex-direction:column; gap:4px; min-width:0; flex:1; }
.ops-rec-err-banner-title { font-weight:800; color:#7F1D1D; }
.ops-rec-source-tabs { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:8px 0; }
.ops-rec-source-badge { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:999px; font-size:11.5px; font-weight:700; line-height:1.35; border:1px solid transparent; white-space:nowrap; }
.ops-rec-source-badge.is-company { background:#E6F4EA; color:#0F513D; border-color:#B7DEC9; }
.ops-rec-source-badge.is-pl { background:#EDE9FE; color:#5B21B6; border-color:#DDD6FE; }
.ops-rec-source-badge.is-nts { background:#DBEAFE; color:#1D4ED8; border-color:#BFDBFE; }
.ops-rec-source-badge.is-other { background:#FEF3C7; color:#92400E; border-color:#FDE68A; }
.ops-rec-source-badge.is-offset { background:#F1F5F9; color:#334155; border-color:#CBD5E1; }
.ops-rec-vch-link-badge { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:999px; font-size:11.5px; font-weight:700; border:1px solid #B7DEC9; background:#ECFDF5; color:#0F513D; cursor:pointer; text-decoration:none; }
.ops-rec-vch-link-badge:hover { background:#D1FAE5; }
.ops-rec-vch-link-badge.is-ptc { background:#FFF7ED; border-color:#FDBA74; color:#9A3412; }
.ops-rec-vch-link-badge.is-ptc:hover { background:#FFEDD5; }
.ops-rec-vch-link-badge.is-pc { background:#EFF6FF; border-color:#93C5FD; color:#1E40AF; }
.ops-rec-vch-link-badge.is-pc:hover { background:#DBEAFE; }
.ops-rec-order-link-btn { display:inline-flex; align-items:center; gap:3px; padding:1px 6px; border-radius:6px; border:1px solid #CBD5E1; background:#F8FAFC; color:#0F513D; font-size:11.5px; font-weight:700; cursor:pointer; }
.ops-rec-order-link-btn:hover { background:#E6F4EA; border-color:#86EFAC; }
.ops-rec-pc-mf-badge { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:6px; font-size:11.5px; font-weight:700; margin-top:4px; }
.ops-rec-pc-mf-badge.is-mint { background:#E6F4EA; color:#0F513D; border:1px solid #B7DEC9; }
.ops-rec-pc-mf-badge.is-peach { background:#FEF3C7; color:#92400E; border:1px solid #FDE68A; }
.ops-rec-pc-mf-badge.is-danger { background:#FCE8E6; color:#991B1B; border:1px solid #FCA5A5; }
.ops-rec-pc-mf-badge.is-lavender { background:#EDE9FE; color:#5B21B6; border:1px solid #DDD6FE; }
.ops-rec-cap-warn { background:#FEF2F2; border:1px solid #FCA5A5; border-left:4px solid #DC2626; color:#991B1B; border-radius:8px; padding:8px 10px; font-size:12.5px; font-weight:700; margin-top:6px; }
.ops-b26-wrap { display:flex; flex-direction:column; gap:12px; font-family:Arial, sans-serif; }
.ops-b26-head { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
.ops-b26-title { margin:0; font-size:17px; font-weight:700; color:#113B2B; }
.ops-b26-readonly { display:inline-flex; align-items:center; padding:5px 10px; border-radius:8px; background:#F1F5F9; border:1px solid #CBD5E1; color:#334155; font-size:12.5px; font-weight:700; }
.ops-b26-kpis { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:10px; }
.ops-b26-kpi { background:#FFFFFF; border:1px solid #DCE5E2; border-radius:10px; padding:10px 12px; display:flex; flex-direction:column; gap:4px; min-width:0; }
.ops-b26-kpi-lbl { font-size:12px; color:#5C6B66; font-weight:700; }
.ops-b26-kpi-val { font-size:16px; color:#182420; font-weight:700; font-variant-numeric:tabular-nums; word-break:break-word; }
.ops-b26-kpi-val.is-in { color:#0F513D; }
.ops-b26-kpi-val.is-out { color:#991B1B; }
.ops-b26-kpi-val.is-net { color:#1A56DB; }
.ops-b26-filters { display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:8px; background:#FFFFFF; border:1px solid #DCE5E2; border-radius:10px; padding:10px; }
.ops-b26-badge { display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px; font-size:11.5px; font-weight:700; line-height:1.35; border:1px solid transparent; white-space:nowrap; }
.ops-b26-badge.is-pure { background:#E8F0FE; color:#1D4ED8; border-color:#BFDBFE; }
.ops-b26-badge.is-mixed { background:#FEF3C7; color:#92400E; border-color:#FDE68A; }
.ops-b26-badge.is-mint { background:#E6F4EA; color:#0F513D; border-color:#B7DEC9; }
.ops-b26-badge.is-lavender { background:#EDE9FE; color:#5B21B6; border-color:#DDD6FE; }
.ops-b26-badge.is-peach { background:#FFF7ED; color:#9A3412; border-color:#FDBA74; }
.ops-b26-badge.is-danger { background:#FCE8E6; color:#991B1B; border-color:#FCA5A5; }
.ops-b26-row-btn { appearance:none; border:1px solid #93C5FD; background:#EFF6FF; color:#1D4ED8; border-radius:7px; padding:4px 8px; font-family:Arial, sans-serif; font-size:12px; font-weight:700; cursor:pointer; white-space:nowrap; }
.ops-b26-row-btn:hover { background:#DBEAFE; }
.ops-b26-row-btn:disabled { opacity:0.55; cursor:not-allowed; }
.ops-b26-split-grid { display:flex; flex-direction:column; gap:2px; font-size:12px; font-variant-numeric:tabular-nums; }
.ops-b26-desktop-only { display:block; }
.ops-b26-mobile-only { display:none; }
.ops-b26-modal-preview { padding:8px 10px; border-radius:8px; background:#E8F0FE; border:1px solid #BFDBFE; color:#1E3A8A; font-size:12.5px; font-weight:700; }
.ops-b26-modal-preview.is-err { background:#FEF2F2; border-color:#FCA5A5; color:#991B1B; }
@media (max-width: 1024px) {
  .ops-b26-kpis { grid-template-columns:repeat(2, minmax(0, 1fr)); }
  .ops-b26-filters { grid-template-columns:repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 768px) {
  .ops-pc-mau4-grid { grid-template-columns:1fr; }
  .ops-b26-desktop-only { display:none; }
  .ops-b26-mobile-only { display:flex; flex-direction:column; gap:10px; }
  .ops-b26-filters { grid-template-columns:1fr; }
  #tt-ops-root .ops-vch-tab-group[data-voucher-tabs="4"] { grid-template-columns:repeat(2, minmax(0, 1fr)); }
  #tt-ops-root .ops-vch-tab-group[data-voucher-tabs="4"] .ops-vch-tab-pill { padding:7px 4px; font-size:12px; }
}
`;

function ensureMau4PcStyles(doc, rootEl) {
  if (!doc) return;
  if (doc.getElementById && doc.getElementById(RECONCILE_MAU4_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = RECONCILE_MAU4_STYLE_ID;
  style.textContent = RECONCILE_MAU4_SCOPED_CSS;
  if (doc.head) doc.head.appendChild(style);
  else if (rootEl) rootEl.appendChild(style);
}

export const RECONCILE_2027_UI_SPEC = Object.freeze({
  startDate: '2027-01-01',
  maxRows: 5000,
  warnThresholdRatio: 0.8,
  warnRows: 4000,
  companyPasteRange: 'A2:J5000',
  phuongLinhPasteRange: 'A2:U5000',
  companyConfirmCol: 'L',
  phuongLinhConfirmCol: 'W',
  companySuggestCol: 'M',
  phuongLinhSuggestCol: 'X',
  companyCategoryCol: 'N',
  companyNoteCol: 'O',
  phuongLinhCategoryCol: 'Y',
  phuongLinhNoteCol: 'Z',
  phuongLinhWebVoucherCodeCol: 'AC',
  phuongLinhWebSyncStatusCol: 'AD',
  companyReasonCol: 'R',
  phuongLinhReasonCol: 'AA',
  emailScanEnabled: false,
  tourkitEnabled: false
});

export const RECONCILE_2027_V23_1_UI_SPEC = Object.freeze({
  version: '23.1',
  startDate: '2027-01-01',
  maxRowsPerTab: 5000,
  summaryMaxRows: 10005,
  warnThresholdRatio: 0.8,
  warnRows: 4000,
  realSources: Object.freeze([
    Object.freeze({ id: 'COMPANY_BANK', label: 'TK Công ty', allowQrAndCtv: true, layout: 'STANDARD' }),
    Object.freeze({ id: 'PL_ACCOUNT', label: 'TK PL', allowQrAndCtv: false, layout: 'PL' }),
    Object.freeze({ id: 'NTS_ACCOUNT', label: 'TK NTS', allowQrAndCtv: false, layout: 'STANDARD' }),
    Object.freeze({ id: 'OTHER_SOURCE', label: 'Nguồn khác', allowQrAndCtv: false, layout: 'STANDARD' })
  ]),
  offsetSource: Object.freeze({
    id: 'SUPPLIER_FUND_OFFSET',
    label: 'Bù trừ Quỹ/Công nợ NCC',
    isBankSource: false
  }),
  standardCols: Object.freeze({ confirm: 'L', suggest: 'M', category: 'N', note: 'O' }),
  plCols: Object.freeze({ confirm: 'W', suggest: 'X', category: 'Y', note: 'Z', webVoucherCode: 'AC', webSyncStatus: 'AD' }),
  sharedCols: Object.freeze({ reviewStatus: 'AF', allocControl: 'AG', directorParty: 'AI', reserveCode: 'AJ' }),
  readonlySuggestCols: Object.freeze(['M', 'X'])
});

export const RECONCILE_2027_CATEGORIES_30_UI = Object.freeze([
  Object.freeze({ id: 'THANH_TOAN_NCC', label: 'Thanh toán NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_TIEN_KHACH', label: 'Hoàn tiền khách', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'LUONG_BAO_HIEM', label: 'Lương & bảo hiểm', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOA_HONG_SALES_CTV', label: 'Hoa hồng Sales/CTV', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUONG_PHUC_LOI', label: 'Thưởng & phúc lợi nhân sự', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'MARKETING', label: 'Marketing', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUE_VAN_PHONG', label: 'Thuê văn phòng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'VAN_PHONG_DICH_VU', label: 'Văn phòng & dịch vụ', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'CONG_TAC_KHAO_SAT', label: 'Công tác & khảo sát', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'TIEP_KHACH_DOI_TAC', label: 'Tiếp khách & đối tác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'PHI_NGAN_HANG', label: 'Phí ngân hàng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THUE_NSNN', label: 'Thuế / NSNN', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'MUA_SAM_TAI_SAN', label: 'Mua sắm & tài sản', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'CHI_PHI_KHAC', label: 'Chi phí khác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'COC_TRA_TRUOC_NCC', label: 'Cọc/trả trước NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'TAM_UNG', label: 'Tạm ứng', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_UNG', label: 'Hoàn ứng', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'CHUYEN_TIEN_NOI_BO', label: 'Chuyển tiền nội bộ', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'BU_TRU_CONG_NO_QUY', label: 'Bù trừ công nợ/quỹ', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'KHOAN_CHUA_XAC_DINH', label: 'Khoản chưa xác định', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'CONG_NO_GIAM_DOC', label: 'Công nợ Giám đốc', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'QUY_DU_PHONG', label: 'Quỹ dự phòng', directions: Object.freeze(['IN', 'OUT']) }),
  Object.freeze({ id: 'NAP_QUY_NCC', label: 'Nạp quỹ NCC', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'HOAN_TIEN_NCC', label: 'Hoàn tiền NCC', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'INCENTIVE_CASHBACK_NCC', label: 'Incentive/Cashback NCC', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'LAI_NGAN_HANG', label: 'Lãi ngân hàng', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'THU_KHAC', label: 'Thu khác', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'NHAN_COC_DOI_TAC_COMMIT', label: 'Nhận cọc đối tác Commit', directions: Object.freeze(['IN']) }),
  Object.freeze({ id: 'HOAN_COC_DOI_TAC_COMMIT', label: 'Hoàn cọc đối tác Commit', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THANH_TOAN_LOI_NHUAN_DOI_TAC', label: 'Thanh toán lợi nhuận đối tác', directions: Object.freeze(['OUT']) }),
  Object.freeze({ id: 'THU_VAN_PHONG_TRU_SO', label: 'Thu văn phòng - Trụ sở', directions: Object.freeze(['IN']), businessCategory: 'OFFICE_INCOME', officeBranchCode: 'HQ', isOfficeIncome: true }),
  Object.freeze({ id: 'THU_VAN_PHONG_HA_NOI', label: 'Thu văn phòng - Hà Nội', directions: Object.freeze(['IN']), businessCategory: 'OFFICE_INCOME', officeBranchCode: 'VPHN', isOfficeIncome: true }),
  Object.freeze({ id: 'THU_VAN_PHONG_DA_NANG', label: 'Thu văn phòng - Đà Nẵng', directions: Object.freeze(['IN']), businessCategory: 'OFFICE_INCOME', officeBranchCode: 'VPDN', isOfficeIncome: true }),
  Object.freeze({ id: 'THU_VAN_PHONG_PHU_THO', label: 'Thu văn phòng - Phú Thọ', directions: Object.freeze(['IN']), businessCategory: 'OFFICE_INCOME', officeBranchCode: 'VPPT', isOfficeIncome: true })
]);

export const OFFICE_INCOME_CATEGORIES_4_UI = Object.freeze(
  RECONCILE_2027_CATEGORIES_30_UI.filter((c) => c.isOfficeIncome === true)
);

const OFFICE_INCOME_BRANCH_TO_CAT_ID = Object.freeze({
  HQ: 'THU_VAN_PHONG_TRU_SO',
  VPHN: 'THU_VAN_PHONG_HA_NOI',
  VPDN: 'THU_VAN_PHONG_DA_NANG',
  VPPT: 'THU_VAN_PHONG_PHU_THO'
});

function normalizeAsciiTextKey(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const RECONCILE_2027_ROW_COLOR_HEX_UI = Object.freeze({
  white: '#FFFFFF',
  red: '#FCE8E6',
  green: '#E6F4EA'
});

export const VOUCHER_ORDER_RECEIPT_FILTER_ID = 'THU_TIEN_DON';
export const VOUCHER_ORDER_RECEIPT_FILTER_LABEL = 'Thu tiền đơn';

/**
 * M35.19: Build exact dropdown options for 'Loại thu' (PT) or 'Loại chi' (PC)
 * preserving the 30 original categories by direction (IN/OUT/BOTH).
 */
export function getVoucherCategoryFilterOptionsUi(tabKey = 'PT') {
  const vt = String(tabKey || '').trim().toUpperCase();
  const isIn = vt === 'PT' || vt === 'IN' || vt === 'RECEIPT';
  const isOut = vt === 'PC' || vt === 'OUT' || vt === 'PAYMENT';
  const out = [{ id: 'ALL', label: 'Tất cả', directions: ['IN', 'OUT'] }];
  if (isIn) {
    out.push({
      id: VOUCHER_ORDER_RECEIPT_FILTER_ID,
      label: VOUCHER_ORDER_RECEIPT_FILTER_LABEL,
      directions: ['IN'],
      isOrderReceipt: true
    });
  }
  const targetDir = isIn ? 'IN' : (isOut ? 'OUT' : '');
  for (const c of RECONCILE_2027_CATEGORIES_30_UI) {
    if (targetDir && !c.directions.includes(targetDir)) continue;
    out.push({
      id: c.id,
      label: c.label,
      directions: [...c.directions],
      isOrderReceipt: false
    });
  }
  return out;
}

/**
 * M35.19: Direction-aware voucher category filter matcher (PT = IN / Báo Có, PC = OUT / Báo Nợ).
 * Ensures dual-direction categories (BOTH) strictly filter IN vouchers on PT and OUT vouchers on PC.
 */
export function matchesVoucherCategoryFilterUi(voucher, filterValue = 'ALL', tabKey = '') {
  const rawFilter = String(filterValue || '').trim();
  if (!rawFilter || rawFilter.toUpperCase() === 'ALL' || normalizeAsciiTextKey(rawFilter) === 'tat ca') {
    return true;
  }
  if (!voucher || typeof voucher !== 'object') return false;

  const vType = normalizeVoucherType(voucher);
  const vDir = String(voucher.direction || '').trim().toUpperCase()
    || (vType === 'PT' || vType === 'PTC' ? 'IN' : (vType === 'PC' ? 'OUT' : ''));
  const tabNorm = String(tabKey || '').trim().toUpperCase();
  const expectedDir = (tabNorm === 'PT' || tabNorm === 'IN')
    ? 'IN'
    : ((tabNorm === 'PC' || tabNorm === 'OUT') ? 'OUT' : '');
  if (expectedDir && vDir && vDir !== expectedDir) return false;

  const findCat30 = (rawVal) => {
    const s = String(rawVal || '').trim();
    if (!s) return null;
    const key = normalizeAsciiTextKey(s);
    const direct = RECONCILE_2027_CATEGORIES_30_UI.find(
      (c) => c.id.toLowerCase() === s.toLowerCase() || normalizeAsciiTextKey(c.label) === key || normalizeAsciiTextKey(c.id) === key
    );
    if (direct) return direct;
    if (key.includes('linh huy')) return RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'CONG_NO_GIAM_DOC') || null;
    if (key.includes('thu van phong') || key.includes('thu vp')) {
      if (key.includes('tru so') || key.includes('hq')) return RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_TRU_SO') || null;
      if (key.includes('ha noi') || key.includes('vphn') || /\bhn\b/.test(key)) return RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_HA_NOI') || null;
      if (key.includes('da nang') || key.includes('vpdn') || /\bdn\b/.test(key)) return RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_DA_NANG') || null;
      if (key.includes('phu tho') || key.includes('vppt') || /\bpt\b/.test(key)) return RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_PHU_THO') || null;
    }
    return null;
  };

  const voucherCat = findCat30(
    voucher.category30Id
    || voucher.category30
    || voucher.reconcileCategory30
    || voucher.reconcile2027Category
    || voucher.category30Label
    || voucher.categoryLabel
    || voucher.category
    || ''
  );

  const normFilter = normalizeAsciiTextKey(rawFilter);
  if (rawFilter.toUpperCase() === VOUCHER_ORDER_RECEIPT_FILTER_ID || normFilter === 'thu tien don' || normFilter === 'thu_tien_don') {
    if (vDir && vDir !== 'IN') return false;
    const bizCat = String(voucher.businessCategory || '').trim().toUpperCase();
    if (bizCat === 'OFFICE_INCOME' || voucher.isOfficeIncome === true) return false;
    if (voucherCat) return false;
    return Boolean(
      String(voucher.orderCode || '').trim()
      || (Array.isArray(voucher.orderAllocations) && voucher.orderAllocations.length > 0)
      || bizCat === 'ORDER_RECEIPT'
      || normalizeAsciiTextKey(voucher.categoryLabel || voucher.category || '') === 'thu tien don'
    );
  }

  const targetCat = findCat30(rawFilter);
  if (!targetCat) return false;
  if (expectedDir && !targetCat.directions.includes(expectedDir)) return false;
  if (voucherCat) return voucherCat.id === targetCat.id;

  // Fallback for legacy/office-income vouchers without category30 populated yet
  const legacyBiz = String(voucher.businessCategory || '').trim().toUpperCase();
  if (targetCat.isOfficeIncome && legacyBiz === 'OFFICE_INCOME') {
    const rawBr = normalizeAsciiTextKey(voucher.officeBranchCode || voucher.branchCode || voucher.branch || voucher.branchOffice || '').replace(/\s+/g, '').toUpperCase();
    const mappedId = OFFICE_INCOME_BRANCH_TO_CAT_ID[rawBr] || '';
    if (mappedId && mappedId === targetCat.id) return true;
  }
  if (targetCat.id === 'THANH_TOAN_NCC' && legacyBiz === 'ORDER_SUPPLIER_PAYMENT') return true;
  if (targetCat.id === 'HOAN_TIEN_KHACH' && legacyBiz === 'CUSTOMER_REFUND') return true;
  if (targetCat.id === 'HOAN_TIEN_NCC' && legacyBiz === 'SUPPLIER_REFUND') return true;
  if (targetCat.id === 'THU_KHAC' && legacyBiz === 'OTHER_INCOME' && (!vDir || vDir === 'IN')) return true;
  if (targetCat.id === 'MARKETING' && legacyBiz === 'OPEX_MARKETING') return true;
  return false;
}

/**
 * M35.19 + M35.12: Build accounting Excel spec for filtered PT / PC vouchers using US-comma integer numbers.
 */
export function buildFilteredVouchersXlsxSpec(vouchersList = [], meta = {}) {
  const list = Array.isArray(vouchersList) ? vouchersList : [];
  const tabKey = String(meta?.tabKey || 'PT').trim().toUpperCase() === 'PC' ? 'PC' : 'PT';
  const sheetTitle = tabKey === 'PC' ? 'Phieu_Chi' : 'Phieu_Thu';
  const columns = [
    { key: 'voucherNo', header: 'Mã phiếu', width: 16 },
    { key: 'voucherDate', header: 'Ngày thu/chi', type: 'date', width: 14 },
    { key: 'statementDate', header: 'Ngày chứng từ', type: 'date', width: 14 },
    { key: 'categoryLabel', header: tabKey === 'PC' ? 'Loại chi' : 'Loại thu', width: 28 },
    { key: 'orderCode', header: 'Mã đơn', width: 16 },
    { key: 'accountLabel', header: 'Tài khoản', width: 18 },
    { key: 'branchLabel', header: 'Văn phòng', width: 14 },
    { key: 'partyName', header: tabKey === 'PC' ? 'Đơn vị nhận' : 'Người nộp', width: 26 },
    { key: 'amount', header: 'Số tiền (VND)', type: 'number', width: 18 },
    { key: 'reason', header: 'Diễn giải', width: 34, wrapText: true }
  ];

  let totalAmount = 0;
  const rows = list.map((v) => {
    const vt = normalizeVoucherType(v);
    const rawNum = vt === 'ADJ' ? (v?.signedAmount ?? v?.amount ?? 0) : (v?.amount ?? 0);
    const amt = coerceAccountingNumberCell(rawNum) ?? 0;
    totalAmount += amt;
    const catMatch = RECONCILE_2027_CATEGORIES_30_UI.find(
      (c) => c.id === String(v?.category30Id || v?.category30 || '').trim().toUpperCase()
    );
    const catLabel = catMatch?.label
      || String(v?.category30Label || '').trim()
      || (vt === 'PT' && (v?.orderCode || String(v?.businessCategory || '').toUpperCase() === 'ORDER_RECEIPT')
        ? VOUCHER_ORDER_RECEIPT_FILTER_LABEL
        : (BUSINESS_CATEGORY_LABELS[v?.businessCategory] || (tabKey === 'PC' ? 'Chi khác' : 'Thu khác')));
    const accGrp = resolveUiFundAccountGroup(v);
    return {
      voucherNo: String(v?.voucherNo || ''),
      voucherDate: String(v?.voucherDate || v?.txDate || String(v?.createdAt || '').slice(0, 10) || ''),
      statementDate: String(v?.statementDate || ''),
      categoryLabel: catLabel,
      orderCode: String(v?.orderCode || ''),
      accountLabel: ACCOUNT_GROUP_SHORT[accGrp] || accGrp || '',
      branchLabel: formatReconcileBranchLabel(v?.officeBranchCode || v?.branchCode || v?.branchOffice || v?.branch || ''),
      partyName: String(v?.partyName || v?.payerName || v?.receiverName || ''),
      amount: amt,
      reason: String(v?.reason || v?.note || '')
    };
  });

  const dataStartRow = 3;
  const dataEndRow = Math.max(dataStartRow, dataStartRow + rows.length - 1);
  const summaryTopRow = {
    voucherNo: `TỔNG (${rows.length} phiếu)`,
    categoryLabel: String(meta?.categoryFilterLabel || 'Tất cả'),
    accountLabel: String(meta?.accountGroupLabel || 'Tất cả'),
    branchLabel: String(meta?.branchLabel || 'Tất cả văn phòng'),
    amount: rows.length > 0
      ? { formula: `SUM(I${dataStartRow}:I${dataEndRow})`, value: totalAmount }
      : 0
  };

  return {
    sheetName: sheetTitle,
    columns,
    rows,
    summaryTopRow,
    filteredCount: rows.length,
    totalAmount
  };
}

export function filterCategories30ByDirection(direction = 'ALL') {
  const dir = String(direction || 'ALL').trim().toUpperCase();
  if (dir !== 'IN' && dir !== 'OUT') return RECONCILE_2027_CATEGORIES_30_UI.slice();
  return RECONCILE_2027_CATEGORIES_30_UI.filter((c) => c.directions.includes(dir));
}

export function validateCategory30DirectionUi(rawCategory, direction) {
  const dir = String(direction || '').trim().toUpperCase() === 'OUT'
    ? 'OUT'
    : (String(direction || '').trim().toUpperCase() === 'IN' ? 'IN' : '');
  const rawStr = String(rawCategory || '').trim();
  if (!rawStr) {
    return { ok: true, category: null, direction: dir, rowColor: 'white', warningText: '' };
  }
  const key = normalizeAsciiTextKey(rawStr);
  let cat = RECONCILE_2027_CATEGORIES_30_UI.find(
    (c) => c.id.toLowerCase() === rawStr.toLowerCase() || normalizeAsciiTextKey(c.label) === key || normalizeAsciiTextKey(c.id) === key
  ) || (key.includes('linh huy') ? RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'CONG_NO_GIAM_DOC') : null);
  if (!cat && (key.includes('thu van phong') || key.includes('thu vp'))) {
    if (key.includes('tru so') || key.includes('hq')) cat = RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_TRU_SO') || null;
    else if (key.includes('ha noi') || key.includes('vphn') || /\bhn\b/.test(key)) cat = RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_HA_NOI') || null;
    else if (key.includes('da nang') || key.includes('vpdn') || /\bdn\b/.test(key)) cat = RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_DA_NANG') || null;
    else if (key.includes('phu tho') || key.includes('vppt') || /\bpt\b/.test(key)) cat = RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === 'THU_VAN_PHONG_PHU_THO') || null;
  }
  if (!cat) {
    return {
      ok: false,
      category: null,
      direction: dir,
      errorCode: 'UNKNOWN_RECONCILE_2027_CATEGORY',
      rowColor: 'red',
      warningText: `Mục "${rawStr}" không thuộc 30 Mục Thu/Chi chuẩn 2027.`
    };
  }
  if (dir && !cat.directions.includes(dir)) {
    const dirLabel = dir === 'IN' ? 'Báo Có (Thu)' : 'Báo Nợ (Chi)';
    return {
      ok: false,
      category: cat,
      direction: dir,
      errorCode: 'CATEGORY_DIRECTION_MISMATCH',
      rowColor: 'red',
      warningText: `Cảnh báo sai chiều: Mục "${cat.label}" không hợp lệ cho ${dirLabel}.`
    };
  }
  return { ok: true, category: cat, direction: dir, errorCode: '', rowColor: 'green', warningText: '' };
}

export const COMMIT_POOL_PLAN_B_UI_SPEC = Object.freeze({
  mode: 'PLAN_B_CLEAN_SHEET',
  reserveFundColumnsPreserved: 'AJ:AM',
  receiptColumn: 'N',
  paymentColumn: 'Y',
  categoryIds: Object.freeze(['NHAN_COC_DOI_TAC_COMMIT', 'HOAN_COC_DOI_TAC_COMMIT', 'COC_TRA_TRUOC_NCC']),
  categoryLabels: Object.freeze([
    'Nhận cọc đối tác Commit',
    'Hoàn cọc đối tác Commit',
    'Cọc - trả trước NCC',
    'Cọc/trả trước NCC'
  ])
});

export function isCommitPoolReconcileCategory(rawCategory) {
  const raw = String(rawCategory || '').trim();
  if (!raw) return false;
  const upper = raw.toUpperCase().replace(/[\s/-]+/g, '_');
  if (COMMIT_POOL_PLAN_B_UI_SPEC.categoryIds.includes(upper)) return true;
  const key = normalizeAsciiTextKey(raw);
  return (
    key.includes('nhan coc doi tac commit')
    || key.includes('hoan coc doi tac commit')
    || key.includes('coc tra truoc ncc')
    || key.includes('coc doi tac commit')
  );
}

export const RECONCILE_SPECIAL_SCENARIOS_5_UI = Object.freeze([
  Object.freeze({
    code: 'BANK_INTEREST',
    label: 'Lãi NH',
    fullLabel: 'Lãi ngân hàng',
    accountingBucket: 'FINANCIAL_INCOME',
    accountingBucketLabel: 'Thu nhập tài chính',
    tone: 'is-mint'
  }),
  Object.freeze({
    code: 'SUPPLIER_REFUND',
    label: 'Hoàn tiền NCC',
    fullLabel: 'Hoàn tiền NCC',
    accountingBucket: 'SUPPLIER_REFUND_INFLOW',
    accountingBucketLabel: 'Hoàn tiền NCC',
    tone: 'is-lavender'
  }),
  Object.freeze({
    code: 'OVERPAYMENT_MISDIRECTED_REFUND',
    label: 'Hoàn chuyển nhầm/thừa — Tiền chờ xử lý',
    fullLabel: 'Hoàn chuyển nhầm / thừa',
    accountingBucket: 'PENDING_SETTLEMENT',
    accountingBucketLabel: 'Tiền chờ xử lý',
    tone: 'is-peach'
  }),
  Object.freeze({
    code: 'CASH_INTERNAL_TRANSFER',
    label: 'Tiền mặt / Rút nộp nội bộ',
    fullLabel: 'Tiền mặt / Rút nộp nội bộ',
    accountingBucket: 'INTERNAL_TRANSFER_NEUTRAL',
    accountingBucketLabel: 'Chuyển tiền / Rút nộp nội bộ',
    tone: 'is-lavender'
  }),
  Object.freeze({
    code: 'NON_ORDER_SERVICE_FEE',
    label: 'Thu phí dịch vụ ngoài đơn',
    fullLabel: 'Thu phí dịch vụ ngoài đơn',
    accountingBucket: 'NON_ORDER_SERVICE_INCOME',
    accountingBucketLabel: 'Thu phí dịch vụ ngoài đơn',
    tone: 'is-mint'
  })
]);

export function classifyReconcileSpecialScenarioUi(rawInput) {
  const raw = rawInput && typeof rawInput === 'object'
    ? String(rawInput.code || rawInput.scenarioCode || rawInput.label || '').trim()
    : String(rawInput || '').trim();
  if (!raw) return null;
  const upperKey = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');
  const direct = RECONCILE_SPECIAL_SCENARIOS_5_UI.find((s) => s.code === upperKey);
  if (direct) return { ...direct };

  const folded = normalizeAsciiTextKey(raw);
  // Strictly classify OVERPAYMENT_MISDIRECTED_REFUND -> Tiền chờ xử lý BEFORE SUPPLIER_REFUND
  if (
    folded.includes('chuyen nham')
    || folded.includes('chuyen thua')
    || folded.includes('hoan nham')
    || folded.includes('hoan thua')
    || folded.includes('tien cho xu ly')
    || folded.includes('pending settlement')
    || folded.includes('overpayment')
    || folded.includes('misdirected')
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIOS_5_UI[2] };
  }
  if (folded.includes('lai ngan hang') || folded === 'lai nh' || folded.includes('lai nh') || folded.includes('bank interest')) {
    return { ...RECONCILE_SPECIAL_SCENARIOS_5_UI[0] };
  }
  if (folded.includes('hoan tien ncc') || folded.includes('ncc hoan tien') || folded.includes('hoan coc ncc') || folded.includes('supplier refund')) {
    return { ...RECONCILE_SPECIAL_SCENARIOS_5_UI[1] };
  }
  if (
    folded.includes('tien mat')
    || folded.includes('rut nop')
    || folded.includes('chuyen tien noi bo')
    || folded.includes('internal transfer')
    || folded.includes('noi bo')
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIOS_5_UI[3] };
  }
  if (
    folded.includes('phi dich vu ngoai don')
    || folded.includes('thu phi dich vu')
    || folded.includes('ngoai don')
    || folded.includes('service fee')
  ) {
    return { ...RECONCILE_SPECIAL_SCENARIOS_5_UI[4] };
  }
  return null;
}

export function normalizeLegacyDirectorDebtLabel(rawLabel) {
  const clean = String(rawLabel || '').trim();
  const key = normalizeAsciiTextKey(clean);
  if (key.includes('linh huy') || key === 'cong no giam doc') {
    return {
      label: 'Công nợ Giám đốc',
      isLegacyMigrated: key.includes('linh huy'),
      isDirectorDebt: true,
      legacyLabel: clean
    };
  }
  return {
    label: clean || 'Quỹ khác',
    isLegacyMigrated: false,
    isDirectorDebt: false,
    legacyLabel: clean
  };
}

export function parseMultiCodeAllocationLocal(rawText, amountVnd = 0, opts = {}) {
  const rawTotalAmount = Math.max(0, Math.round(Number(amountVnd) || 0));
  const booking2026Slice = Math.max(
    0,
    Math.min(rawTotalAmount, Math.round(Number(opts?.booking2026AmountVnd) || 0))
  );
  const totalAmount = rawTotalAmount > 0 && booking2026Slice > 0
    ? Math.max(0, rawTotalAmount - booking2026Slice)
    : rawTotalAmount;
  const direction = String(opts?.direction || '').trim().toUpperCase();
  const raw = String(rawText || '').trim();
  if (!raw) {
    return {
      ok: false,
      singleCodeImplicit: false,
      isPcMatchFirst: false,
      matchedPcNos: [],
      exceedsAmountCap: false,
      excessVnd: 0,
      errorCode: 'MISSING_CODE',
      capWarningText: '',
      allocations: [],
      allocatedTotal: 0,
      surplusToPendingVnd: totalAmount,
      booking2026AmountVnd: booking2026Slice,
      allocatable2027Vnd: totalAmount,
      errors: ['Chưa nhập mã đơn phân bổ.'],
      rowColor: 'white'
    };
  }
  const tokens = raw
    .split(/[\r\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const allocations = [];
  const errors = [];
  const matchedPcNos = [];
  const seen = new Set();
  let singleCodeImplicit = false;
  let errorCode = '';

  for (const tok of tokens) {
    const m = /^([A-Z0-9_-]+)\s*[:=]\s*([0-9.,\s]+)$/i.exec(tok);
    if (m) {
      const code = m[1].trim().toUpperCase();
      const amt = Math.round(Number(m[2].replace(/[.,\s]/g, '')) || 0);
      const isPcCode = /^PC\d{3,}$/i.test(code);
      if (seen.has(code)) {
        errors.push(`Trùng mã ${code} trong ô phân bổ.`);
        if (!errorCode) errorCode = 'DUPLICATE_ORDER_IN_CELL';
        continue;
      }
      if (amt <= 0) {
        errors.push(`Số tiền của mã ${code} phải lớn hơn 0.`);
        if (!errorCode) errorCode = 'INVALID_AMOUNT';
        continue;
      }
      seen.add(code);
      if (isPcCode) matchedPcNos.push(code);
      allocations.push({ orderCode: code, amountVnd: amt, isPcMatchFirst: isPcCode });
    } else if (/^PC\d{3,}$/i.test(tok) && (direction === 'OUT' || tokens.length === 1)) {
      const pcCode = tok.toUpperCase();
      if (seen.has(pcCode)) {
        errors.push(`Trùng mã phiếu chi ${pcCode}.`);
        if (!errorCode) errorCode = 'DUPLICATE_ORDER_IN_CELL';
        continue;
      }
      seen.add(pcCode);
      matchedPcNos.push(pcCode);
      singleCodeImplicit = tokens.length === 1;
      allocations.push({
        orderCode: pcCode,
        pcNo: pcCode,
        amountVnd: totalAmount,
        implicitAmount: true,
        isPcMatchFirst: true
      });
    } else if (/^(?:TIMES(?:BK|TD|DVL)|VE|LT|AIR|MB|TOUR|TICKET|LANDTOUR|FLIGHT)[A-Z0-9_-]*\d+$/i.test(tok) && tokens.length === 1 && totalAmount > 0) {
      const code = tok.toUpperCase();
      singleCodeImplicit = true;
      const rawRem = opts?.orderRemainingVnd ?? opts?.singleCodeRemainingVnd ?? opts?.remainingAmount;
      if (rawRem !== undefined && rawRem !== null && rawRem !== '' && Number.isFinite(Number(rawRem))) {
        const remVal = Math.max(0, Math.round(Number(rawRem)));
        if (totalAmount > remVal || remVal <= 0) {
          errors.push(`SINGLE_CODE_EXCEEDS_REMAINING: Số tiền giao dịch (${formatVnd(totalAmount)}) vượt số còn phải thu/chi (${formatVnd(remVal)}) của đơn ${code}.`);
          errorCode = 'SINGLE_CODE_EXCEEDS_REMAINING';
          continue;
        }
      }
      seen.add(code);
      allocations.push({ orderCode: code, amountVnd: totalAmount, implicitAmount: true });
    } else {
      errors.push(`Cú pháp không hợp lệ: "${tok}" (hỗ trợ TIMESBK/TIMESTD/TIMESDVL/VE/LT/AIR/PCxxxx dạng MA_DON: 3.000.000 hoặc MA_DON = 3.000.000).`);
      if (!errorCode) errorCode = 'INVALID_ALLOCATION_LINE';
    }
  }

  const allocatedTotal = allocations.reduce((s, a) => s + a.amountVnd, 0);
  const exceedsAmountCap = Boolean(totalAmount > 0 && allocatedTotal > totalAmount);
  const excessVnd = exceedsAmountCap ? (allocatedTotal - totalAmount) : 0;
  let capWarningText = '';
  if (exceedsAmountCap) {
    errorCode = 'ALLOCATION_EXCEEDS_AMOUNT';
    const b26Note = booking2026Slice > 0
      ? ` (đã trừ phần Booking 2026: ${formatVnd(booking2026Slice)})`
      : '';
    capWarningText = `Cảnh báo vượt số tiền nhận (ALLOCATION_EXCEEDS_AMOUNT): Tổng phân bổ (${formatVnd(allocatedTotal)}) vượt quá số tiền có thể phân bổ 2027 (${formatVnd(totalAmount)})${b26Note} là ${formatVnd(excessVnd)}. Không được phân bổ vượt số tiền thực nhận.`;
    errors.push(`Tổng phân bổ (${formatVnd(allocatedTotal)}) vượt quá số tiền có thể phân bổ 2027 (${formatVnd(totalAmount)})${b26Note}.`);
  }
  const surplusToPendingVnd = totalAmount > 0 ? Math.max(0, totalAmount - allocatedTotal) : 0;
  const ok = errors.length === 0 && allocations.length > 0 && (totalAmount === 0 || allocatedTotal <= totalAmount);
  const rowColor = errors.length > 0 ? 'red' : (ok && surplusToPendingVnd === 0 ? 'green' : (surplusToPendingVnd > 0 ? 'red' : 'white'));
  return {
    ok,
    singleCodeImplicit,
    isPcMatchFirst: matchedPcNos.length > 0,
    matchedPcNos,
    exceedsAmountCap,
    excessVnd,
    errorCode,
    capWarningText,
    allocations,
    allocatedTotal,
    surplusToPendingVnd,
    booking2026AmountVnd: booking2026Slice,
    allocatable2027Vnd: totalAmount,
    errors,
    rowColor
  };
}

export function computeReconcile2027BannerState(rowCount = 0) {
  const currentRows = Math.max(0, Math.floor(Number(rowCount) || 0));
  const maxRows = RECONCILE_2027_UI_SPEC.maxRows;
  const warnRows = RECONCILE_2027_UI_SPEC.warnRows;
  const ratio = maxRows > 0 ? currentRows / maxRows : 0;
  const usagePct = Math.round(ratio * 1000) / 10;
  const warnCapacity80 = currentRows >= warnRows;
  const overCapacity = currentRows > maxRows;
  const fmtInt = (n) => String(Math.max(0, Math.round(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return {
    currentRows,
    maxRows,
    warnRows,
    usagePct,
    barWidthPct: Math.min(100, Math.max(0, usagePct)),
    warnCapacity80,
    overCapacity,
    counterLabel: `${fmtInt(currentRows)} / ${fmtInt(maxRows)} dòng`,
    warningText: overCapacity
      ? `Cảnh báo vượt ngưỡng: Đã vượt giới hạn 5.000 dòng (${fmtInt(currentRows)} / 5.000 dòng). Vui lòng tách kỳ trước khi dán thêm.`
      : (warnCapacity80
          ? `Cảnh báo dung lượng >= 80%: Đã sử dụng ${fmtInt(currentRows)} / 5.000 dòng (${usagePct}%). Vui lòng chuẩn bị tách kỳ Đối soát 2027.`
          : '')
  };
}

const PILOT_SIM_SCENARIOS = Object.freeze([
  {
    id: 'exact_single',
    code: 'Ca 1',
    label: 'Thanh toán đủ 1 đơn',
    desc: 'Khớp 100% Còn phải thu của 1 đơn -> Tự lập GD + PT và ghi nhận Thực thu.',
    needsOrders: 1
  },
  {
    id: 'deposit_partial',
    code: 'Ca 2',
    label: 'Đặt cọc một phần (< Còn phải thu)',
    desc: 'Thu cọc nhỏ hơn Còn phải thu -> Tự lập GD + PT + lưu snapshot Còn phải thu sau lần thu.',
    needsOrders: 1
  },
  {
    id: 'split_two_exact',
    code: 'Ca 3',
    label: '1 khoản 8.000.000đ tách đúng 2 đơn (3tr + 5tr)',
    desc: 'Ô phân bổ nhiều dòng khớp 100% -> 1 GD + 2 PT độc lập trên 2 đơn.',
    needsOrders: 2
  },
  {
    id: 'split_mismatch',
    code: 'Ca 4',
    label: 'Lệch tổng phân bổ (7,5tr / 8tr)',
    desc: 'Tổng phân bổ lệch giao dịch -> Đẩy vào 1 GD + 1 PTC chờ (ALLOCATION_SUM_MISMATCH, 0 PT).',
    needsOrders: 2
  },
  {
    id: 'missing_code',
    code: 'Ca 5',
    label: 'Thiếu mã đơn (khách xóa TIMESBK)',
    desc: 'Không tìm thấy mã đơn nội bộ -> Đẩy vào 1 GD + 1 PTC chờ (MISSING_ORDER_CODE).',
    needsOrders: 0
  },
  {
    id: 'invalid_code',
    code: 'Ca 6',
    label: 'Mã đơn không tồn tại (TIMESBK999999)',
    desc: 'Mã đơn không tồn tại trong hệ thống -> Đẩy vào 1 GD + 1 PTC chờ (ORDER_NOT_FOUND).',
    needsOrders: 0
  },
  {
    id: 'duplicate_replay',
    code: 'Ca 7',
    label: 'Bắn lặp cùng khóa giao dịch (txKey)',
    desc: 'Gửi lặp cùng giao dịch đã đối soát -> Chặn trùng (skippedDuplicates: 1, 0 tạo thêm phiếu).',
    needsOrders: 1
  }
]);

const PENDING_REASON_LABELS = Object.freeze({
  MISSING_ORDER_CODE: 'Thiếu mã đơn nội bộ',
  ORDER_NOT_FOUND: 'Mã đơn không tồn tại',
  DUPLICATE_ORDER_IN_CELL: 'Trùng mã đơn trong ô phân bổ',
  ALLOCATION_SUM_MISMATCH: 'Tổng phân bổ lệch số tiền giao dịch',
  ALLOCATION_EXCEEDS_AMOUNT: 'Tổng phân bổ vượt quá số tiền giao dịch ngân hàng',
  EXCEEDS_REMAINING_RECEIVABLE: 'Số tiền vượt Còn phải thu của đơn',
  ORDER_LOCKED: 'Đơn hàng đã khóa',
  INVALID_ALLOCATION_LINE: 'Dòng phân bổ không hợp lệ'
});

/**
 * v6.11.77 (Thẻ 36 M03 / M09): Explicit Vietnamese labels for all ops_reconcile_review_queue error codes
 * (supports both lowercase Wave 0 `validateReconcile2027Row` keys and uppercase backend keys).
 */
export const RECONCILE_2027_ERROR_REASON_LABELS_VI = Object.freeze({
  missing_tx_ref: 'Thiếu mã bút toán sao kê (cột J/F)',
  invalid_date: 'Ngày giao dịch không hợp lệ hoặc sai định dạng (vd: serial lỗi)',
  wrong_year_not_2027: 'Sai năm giao dịch (không thuộc kỳ đối soát 2027)',
  missing_code: 'Thiếu mã đơn xác nhận (cột L/W) hoặc mục thu/chi',
  duplicate_tx_ref: 'Trùng mã bút toán sao kê (chặn lập phiếu lặp)',
  invalid_amount: 'Số tiền giao dịch không hợp lệ (<= 0 hoặc trùng cả Thu và Chi)',
  allocation_exceeds_amount: 'Tổng phân bổ vượt quá số tiền giao dịch ngân hàng',
  single_code_exceeds_remaining: 'Số tiền giao dịch vượt số còn phải thu/chi của đơn',
  pc_source_mismatch: 'Lệch nguồn tài khoản so với Phiếu chi (PC) đã duyệt',
  pc_not_found: 'Không tìm thấy mã Phiếu chi (PC) tương ứng',
  pc_amount_exceeds: 'Số tiền sao kê vượt số tiền còn phải chi của Phiếu chi (PC)',
  order_not_found: 'Mã đơn nội bộ không tồn tại trên hệ thống',
  order_locked: 'Đơn hàng đã khóa kế toán',
  cross_source_collision: 'Nghi trùng giao dịch giữa nhiều nguồn sao kê',
  category_direction_mismatch: 'Sai chiều Thu/Chi so với 30 Mục chuẩn 2027',
  period_closed_adjustment_required: 'Kỳ đối soát đã khóa — cần lập bút toán điều chỉnh ở kỳ đang mở'
});

const RECONCILE_ERROR_CODE_ALIAS_MAP = Object.freeze({
  MISSING_TX_REF: 'missing_tx_ref',
  INVALID_DATE: 'invalid_date',
  INVALID_TX_DATE: 'invalid_date',
  INVALID_AMOUNT_OR_DATE: 'invalid_date',
  WRONG_YEAR_NOT_2027: 'wrong_year_not_2027',
  MISSING_CODE: 'missing_code',
  MISSING_ORDER_CODE: 'missing_code',
  MISSING_CONFIRMED_CODE: 'missing_code',
  DUPLICATE_TX_REF: 'duplicate_tx_ref',
  INVALID_AMOUNT: 'invalid_amount',
  ALLOCATION_EXCEEDS_AMOUNT: 'allocation_exceeds_amount',
  ALLOCATION_SUM_MISMATCH: 'allocation_exceeds_amount',
  SINGLE_CODE_EXCEEDS_REMAINING: 'single_code_exceeds_remaining',
  PC_SOURCE_MISMATCH: 'pc_source_mismatch',
  PC_NOT_FOUND: 'pc_not_found',
  PC_AMOUNT_EXCEEDS: 'pc_amount_exceeds',
  ORDER_NOT_FOUND: 'order_not_found',
  ORDER_LOCKED: 'order_locked',
  CROSS_SOURCE_COLLISION: 'cross_source_collision',
  CATEGORY_DIRECTION_MISMATCH: 'category_direction_mismatch',
  PERIOD_CLOSED_ADJUSTMENT_REQUIRED: 'period_closed_adjustment_required'
});

export function normalizeReconcileErrorCodeKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (RECONCILE_2027_ERROR_REASON_LABELS_VI[low]) return low;
  const upper = s.toUpperCase().replace(/[\s-]+/g, '_');
  if (RECONCILE_ERROR_CODE_ALIAS_MAP[upper]) return RECONCILE_ERROR_CODE_ALIAS_MAP[upper];
  return '';
}

export function extractReconcileReviewItemErrors(item = {}) {
  const rawList = [];
  const pushRaw = (val, msg = '') => {
    if (val === null || val === undefined) return;
    if (typeof val === 'object') {
      pushRaw(val.code || val.upperCode || val.errorCode || val.reasonCode || val.reason, val.message || val.label || '');
      return;
    }
    const clean = String(val).trim();
    if (!clean) return;
    rawList.push({ raw: clean, msg: String(msg || '').trim() });
  };
  if (Array.isArray(item?.errors)) item.errors.forEach((e) => pushRaw(e));
  if (Array.isArray(item?.reasons)) item.reasons.forEach((r) => pushRaw(r));
  if (Array.isArray(item?.errorCodes)) item.errorCodes.forEach((c) => pushRaw(c));
  if (item?.primaryError) pushRaw(item.primaryError);
  if (item?.errorCode) pushRaw(item.errorCode, item.errorMessage || '');
  if (item?.reasonCode) pushRaw(item.reasonCode, item.reason || '');
  if (item?.reason && !rawList.length) pushRaw(item.reason);

  const out = [];
  const seen = new Set();
  for (const entry of rawList) {
    const canon = normalizeReconcileErrorCodeKey(entry.raw);
    const dedupeKey = canon || entry.raw.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const viLabel = canon
      ? RECONCILE_2027_ERROR_REASON_LABELS_VI[canon]
      : (PENDING_REASON_LABELS[entry.raw.toUpperCase()] || entry.msg || entry.raw);
    const isHard = canon !== 'missing_code';
    out.push({
      code: canon || entry.raw,
      canonicalCode: canon || entry.raw.toLowerCase(),
      label: entry.msg && entry.msg !== entry.raw && !canon ? entry.msg : viLabel,
      detail: entry.msg && canon && entry.msg !== viLabel ? entry.msg : '',
      severity: isHard ? 'danger' : 'warn'
    });
  }
  if (!out.length) {
    out.push({
      code: 'missing_code',
      canonicalCode: 'missing_code',
      label: 'Dòng sao kê chưa đủ chứng cứ / cần kiểm tra trước khi lập phiếu',
      detail: '',
      severity: 'warn'
    });
  }
  return out;
}

export const RECONCILE_4_BANK_SOURCES_UI = Object.freeze([
  Object.freeze({ id: 'COMPANY_BANK', label: 'TK công ty', shortLabel: 'TK Công ty', tabName: 'TK công ty', badgeClass: 'is-company', allowQrAndCtv: true, sheetGid: '1503' }),
  Object.freeze({ id: 'PL_ACCOUNT', label: 'TK PL', shortLabel: 'TK PL', tabName: 'TK PL', badgeClass: 'is-pl', allowQrAndCtv: false, sheetGid: '1504' }),
  Object.freeze({ id: 'NTS_ACCOUNT', label: 'TK NTS', shortLabel: 'TK NTS', tabName: 'TK NTS', badgeClass: 'is-nts', allowQrAndCtv: false, sheetGid: '2026122301' }),
  Object.freeze({ id: 'OTHER_SOURCE', label: 'Nguồn khác', shortLabel: 'Nguồn khác', tabName: 'Nguồn khác', badgeClass: 'is-other', allowQrAndCtv: false, sheetGid: '2026122302' })
]);

export const RECONCILE_PAGE_SIZE_OPTIONS = Object.freeze([
  Object.freeze({ value: '10', label: '10 dòng' }),
  Object.freeze({ value: '50', label: '50 dòng' }),
  Object.freeze({ value: 'all', label: 'Tất cả' })
]);

export const REAL_4_ACCOUNT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'COMPANY_BANK', label: 'TK Công ty' }),
  Object.freeze({ value: 'PL_ACCOUNT', label: 'TK PL' }),
  Object.freeze({ value: 'NTS_ACCOUNT', label: 'TK NTS' }),
  Object.freeze({ value: 'OTHER_SOURCE', label: 'Nguồn khác' })
]);

export const OFFSET_OPERATION_OPTION = Object.freeze({
  value: 'SUPPLIER_FUND_OFFSET',
  label: 'Bù trừ Quỹ/NCC'
});

const ACCOUNT_GROUP_OPTIONS = Object.freeze([
  ...REAL_4_ACCOUNT_OPTIONS,
  OFFSET_OPERATION_OPTION
]);

function normalizeSelectedAccountSourceValue(rawVal, fallback = 'COMPANY_BANK') {
  const u = String(rawVal || '').trim().toUpperCase();
  if (u === 'COMPANY_ACCOUNT' || u === 'COMPANY_BANK') return 'COMPANY_BANK';
  if (u === 'PERSONAL_ACCOUNT' || u === 'PL_ACCOUNT') return 'PL_ACCOUNT';
  if (u === 'NTS_ACCOUNT') return 'NTS_ACCOUNT';
  if (u === 'CASH' || u === 'OTHER_SOURCE') return 'OTHER_SOURCE';
  if (u === 'SUPPLIER_FUND_OFFSET') return 'SUPPLIER_FUND_OFFSET';
  if (u === 'ALL') return 'ALL';
  return fallback;
}

function populateGroupedAccountSelect(doc, selectEl, {
  selectedValue = 'COMPANY_BANK',
  includeAll = false,
  includeOffset = true
} = {}) {
  const normSel = normalizeSelectedAccountSourceValue(selectedValue, includeAll ? 'ALL' : 'COMPANY_BANK');
  if (includeAll) {
    const allOpt = doc.createElement('option');
    allOpt.value = 'ALL';
    allOpt.textContent = 'Tất cả tài khoản';
    if (normSel === 'ALL') allOpt.selected = true;
    selectEl.appendChild(allOpt);
  }
  const realGroup = doc.createElement('optgroup');
  realGroup.label = '4 nguồn tiền chuẩn';
  for (const ag of REAL_4_ACCOUNT_OPTIONS) {
    const o = doc.createElement('option');
    o.value = ag.value;
    o.textContent = ag.label;
    if (normSel === ag.value) o.selected = true;
    realGroup.appendChild(o);
  }
  selectEl.appendChild(realGroup);

  if (includeOffset) {
    const offsetGroup = doc.createElement('optgroup');
    offsetGroup.label = 'Nghiệp vụ bù trừ (không phải TK ngân hàng)';
    const offOpt = doc.createElement('option');
    offOpt.value = OFFSET_OPERATION_OPTION.value;
    offOpt.textContent = OFFSET_OPERATION_OPTION.label;
    if (normSel === OFFSET_OPERATION_OPTION.value) offOpt.selected = true;
    offsetGroup.appendChild(offOpt);
    selectEl.appendChild(offsetGroup);
  }
}

const FUND_ACCOUNT_GROUP_CHIPS = Object.freeze([
  { value: 'ALL', label: 'Tất cả TK' },
  { value: 'COMPANY_BANK', label: 'TK Công ty' },
  { value: 'PL_ACCOUNT', label: 'TK PL' },
  { value: 'NTS_ACCOUNT', label: 'TK NTS' },
  { value: 'OTHER_SOURCE', label: 'Nguồn khác' }
]);

const ACCOUNT_GROUP_SHORT = Object.freeze({
  COMPANY_BANK: 'TK Công ty',
  PL_ACCOUNT: 'TK PL',
  NTS_ACCOUNT: 'TK NTS',
  OTHER_SOURCE: 'Nguồn khác',
  COMPANY_ACCOUNT: 'TK Công ty',
  PERSONAL_ACCOUNT: 'TK cá nhân',
  CASH: 'Tiền mặt',
  SUPPLIER_FUND_OFFSET: 'Bù trừ Quỹ/Công nợ NCC'
});

const PENDING_VOUCHER_STATUSES = Object.freeze(new Set([
  'pending',
  'pending_verify',
  'pending_confirm',
  'unverified',
  'waiting',
  'waiting_confirm',
  'draft'
]));

const LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL = 'dieuhanh.timestravel@gmail.com';

function parseIsoDateUtcMs(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

function getVnIsoDate(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vnDt = new Date(ms + 7 * 3_600_000);
  const y = vnDt.getUTCFullYear();
  const m = String(vnDt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnDt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Classify payment/debt due status in Vietnam timezone (GMT+7):
 *   < 0 days  -> 'overdue'  ('Quá hạn')
 *   0..3 days -> 'due_soon' ('Sắp đến hạn')
 *   > 3 days  -> 'upcoming' ('Chưa đến hạn')
 */
export function classifyDueStatusVn(dueDateIso, nowMs = Date.now()) {
  const todayVn = getVnIsoDate(nowMs);
  const todayMs = parseIsoDateUtcMs(todayVn);
  const raw = String(dueDateIso || '').trim();
  if (!raw || todayMs === null) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }
  let dueDateVn = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    dueDateVn = raw;
  } else {
    const parsedMs = Date.parse(raw);
    if (Number.isFinite(parsedMs)) {
      dueDateVn = getVnIsoDate(parsedMs);
    } else {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
      if (m) dueDateVn = m[1];
    }
  }
  const dueMs = parseIsoDateUtcMs(dueDateVn);
  if (dueMs === null) {
    return { status: 'none', label: 'Chưa đặt hạn', daysRemaining: null, dueDateVn: '', todayVn };
  }
  const daysRemaining = Math.round((dueMs - todayMs) / 86_400_000);
  if (daysRemaining < 0) {
    return { status: 'overdue', label: 'Quá hạn', daysRemaining, dueDateVn, todayVn };
  }
  if (daysRemaining <= 3) {
    return { status: 'due_soon', label: 'Sắp đến hạn', daysRemaining, dueDateVn, todayVn };
  }
  return { status: 'upcoming', label: 'Chưa đến hạn', daysRemaining, dueDateVn, todayVn };
}

/**
 * Strictly identify pending / unverified / PTC receipts that MUST NEVER appear in the confirmed PT tab.
 */
export function isPendingOrUnverifiedVoucher(v) {
  if (!v || typeof v !== 'object') return false;
  const no = String(v.voucherNo || v.id || '').trim().toUpperCase();
  const rawType = String(v.voucherType || v.type || '').trim().toUpperCase();
  const st = String(v.status || '').trim().toLowerCase();
  if (rawType === 'PTC' || rawType === 'PENDING_RECEIPT' || /^PTC/i.test(no)) return true;
  if (PENDING_VOUCHER_STATUSES.has(st)) return true;
  if (v.isVerified === false || v.exportablePdf === false) return true;
  if ((rawType === 'PT' || rawType === 'RECEIPT') && !isVerifiedReceiptVoucher(v)) return true;
  return false;
}

/**
 * Strictly check whether actor may view 24h payment/deposit due reminders.
 * HARD BLOCKS Sales, CTV, and Lan Anh (dieuhanh.timestravel@gmail.com).
 */
export function canActorReceivePaymentDueReminder(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const email = String(actor.email || '').trim().toLowerCase();
  if (email === LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL) return false;
  if (actor.isInternalAccountantNoDeposit === true) return false;
  const roleText = String(actor.title || actor.accountantSubtype || '').toLowerCase();
  if (roleText.includes('noi bo') || roleText.includes('nội bộ')) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  if (actor.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === true) return true;
  if (actor.permissions && actor.permissions.canDisbursePayment === false) return false;
  return Boolean(actor.isStrictAccountant === true);
}

function resolveUiFundAccountGroup(item) {
  const candidates = [
    item?.fundAccountGroup,
    item?.sourceGroup,
    item?.accountSource,
    item?.accountGroup,
    item?.sourceTab,
    item?.sheetTab,
    item?.tabName,
    item?.sourceType,
    item?.bankAccount
  ];
  const pmLower = String(item?.paymentMethod || '').trim().toLowerCase();
  if (pmLower === 'supplier_fund' || pmLower === 'supplier_fund_offset') {
    return 'SUPPLIER_FUND_OFFSET';
  }
  for (const cand of candidates) {
    const clean = String(cand || '').trim();
    if (!clean) continue;
    const raw = clean.toUpperCase().replace(/[^A-Z0-9_]/g, '');
    const folded = normalizeAsciiTextKey(clean);
    if (
      raw === 'SUPPLIER_FUND_OFFSET'
      || raw === 'BU_TRU_QUY'
      || raw === 'BU_TRU_QUY_NCC'
      || raw === 'BU_TRU_CONG_NO_NCC'
      || raw === 'OFFSET_NCC'
      || folded.includes('bu tru')
    ) {
      return 'SUPPLIER_FUND_OFFSET';
    }
    if (raw === 'COMPANY_BANK' || raw === 'COMPANY_ACCOUNT' || raw === 'TK_CONG_TY' || raw === 'COMPANY' || folded === 'tk cong ty' || folded.includes('tk cong ty')) {
      return 'COMPANY_BANK';
    }
    if (raw === 'PL_ACCOUNT' || raw === 'TK_PL' || raw === 'PL' || folded === 'tk pl' || folded.includes('phuong linh') || folded.includes('tk pl')) {
      return 'PL_ACCOUNT';
    }
    if (raw === 'NTS_ACCOUNT' || raw === 'TK_NTS' || raw === 'NTS' || folded === 'tk nts' || folded.includes('tk nts')) {
      return 'NTS_ACCOUNT';
    }
    if (raw === 'OTHER_SOURCE' || raw === 'NGUON_KHAC' || raw === 'CASH' || folded === 'nguon khac' || folded.includes('nguon khac') || folded === 'tien mat') {
      return 'OTHER_SOURCE';
    }
  }
  return 'COMPANY_BANK';
}

export function resolveBankSourceMetaUi(itemOrKey) {
  const grp = typeof itemOrKey === 'string'
    ? resolveUiFundAccountGroup({ sourceGroup: itemOrKey })
    : resolveUiFundAccountGroup(itemOrKey || {});
  if (grp === 'SUPPLIER_FUND_OFFSET') {
    return {
      id: 'SUPPLIER_FUND_OFFSET',
      label: 'Bù trừ Quỹ/Công nợ NCC',
      shortLabel: 'Bù trừ NCC',
      tabName: 'Bù trừ NCC',
      badgeClass: 'is-offset',
      allowQrAndCtv: false,
      sheetGid: '1503'
    };
  }
  return RECONCILE_4_BANK_SOURCES_UI.find((s) => s.id === grp) || RECONCILE_4_BANK_SOURCES_UI[0];
}

export function resolveOutflowPcMatchFirstStatusUi(row = {}) {
  const dir = normalizeDirection(row?.direction || (normalizeVoucherType(row) === 'PC' ? 'OUT' : 'IN'), row?.amount || 0);
  if (dir !== 'OUT') {
    return {
      isOutflow: false,
      isMatchFirst: false,
      isInternalExpense: false,
      matchedPcNo: '',
      statusKey: '',
      badgeLabel: '',
      badgeTone: '',
      detailText: ''
    };
  }

  const rawMatched = String(
    row?.matchedPcNo
    || row?.matchedOutsideVoucherNo
    || row?.matchedVoucherNo
    || (normalizeVoucherType(row) === 'PC' ? row?.voucherNo : '')
    || (/^PC\d{3,}$/i.test(String(row?.webVoucherCode || '').trim()) ? row.webVoucherCode : '')
    || (/^PC\d{3,}$/i.test(String(row?.linkedVoucherNo || '').trim()) ? row.linkedVoucherNo : '')
    || ''
  ).trim().toUpperCase();
  const codeCellMatch = /\b(PC\d{3,})\b/i.exec(String(row?.confirmedCodeCell || row?.confirmedCode || row?.orderCode || ''));
  const matchedPcNo = rawMatched || (codeCellMatch ? codeCellMatch[1].toUpperCase() : '');

  const matchStatusRaw = String(row?.pcMatchStatus || row?.matchFirstStatus || row?.reconcileStatus || row?.status || '').trim().toLowerCase();
  const disbLower = String(row?.disbursementStatus || '').trim().toLowerCase();
  const mismatchReason = String(row?.reconcileMismatchReason || row?.mismatchReason || row?.errorCode || '').trim();
  const hasOrderCode = Boolean(String(row?.orderCode || '').trim() && !/^PC\d{3,}$/i.test(String(row?.orderCode || '').trim()));
  const catId = String(row?.category30Id || row?.category30 || row?.businessCategory || '').trim().toUpperCase();
  const isInternalExpense = Boolean(
    row?.isInternalExpense === true
    || row?.voucherScope === 'operating_expense'
    || (!hasOrderCode && !matchedPcNo && (
      catId.startsWith('OPEX_')
      || ['LUONG_BAO_HIEM', 'THUE_VAN_PHONG', 'MARKETING', 'VAN_PHONG_DICH_VU', 'CHI_PHI_KHAC', 'THUONG_PHUC_LOI', 'PHI_NGAN_HANG', 'THUE_NSNN'].includes(catId)
    ))
  );

  const isMatchFirst = Boolean(
    matchedPcNo
    || row?.pcMatchMode === 'MATCH_FIRST'
    || row?.matchFirst === true
    || matchStatusRaw.includes('match_first')
  );

  if (
    matchStatusRaw === 'mismatch'
    || matchStatusRaw === 'pc_source_mismatch'
    || matchStatusRaw === 'pc_amount_exceeds'
    || matchStatusRaw === 'pc_not_found'
    || /PC_SOURCE_MISMATCH|PC_AMOUNT_EXCEEDS|PC_NOT_FOUND/i.test(mismatchReason)
  ) {
    return {
      isOutflow: true,
      isMatchFirst: true,
      isInternalExpense,
      matchedPcNo,
      statusKey: 'mismatch',
      badgeLabel: matchedPcNo ? `Lệch khớp ưu tiên ${matchedPcNo}` : 'Lệch khớp PC',
      badgeTone: 'is-danger',
      detailText: RECONCILE_2027_ERROR_REASON_LABELS_VI[normalizeReconcileErrorCodeKey(mismatchReason)] || mismatchReason || 'Lệch nguồn tài khoản hoặc số tiền so với phiếu chi đã duyệt.'
    };
  }

  if (isMatchFirst) {
    const approvedAmt = Math.max(0, Math.round(Number(row?.approvedAmountVnd ?? row?.amount ?? 0) || 0));
    const paidAmt = Math.max(0, Math.round(Number(row?.actualPaidVnd ?? row?.allocatedAmount ?? 0) || 0));
    const remAmt = row?.remainingToPayVnd !== undefined && row?.remainingToPayVnd !== null
      ? Math.max(0, Math.round(Number(row.remainingToPayVnd) || 0))
      : (approvedAmt > 0 && paidAmt > 0 ? Math.max(0, approvedAmt - paidAmt) : 0);

    if (matchStatusRaw === 'partial_paid' || matchStatusRaw === 'matched_partial' || disbLower === 'partial_paid' || (approvedAmt > 0 && paidAmt > 0 && remAmt > 0)) {
      return {
        isOutflow: true,
        isMatchFirst: true,
        isInternalExpense,
        matchedPcNo,
        statusKey: 'matched_partial',
        badgeLabel: `Khớp ưu tiên ${matchedPcNo || 'PC'} · Chi một phần`,
        badgeTone: 'is-peach',
        detailText: remAmt > 0
          ? `Đã đối soát một phần vào ${matchedPcNo || 'PC'} (còn lại ${formatVnd(remAmt)}, không tạo PC trùng).`
          : `Đã đối soát một phần vào ${matchedPcNo || 'PC'} (không tạo PC trùng).`
      };
    }

    if (
      matchStatusRaw === 'paid'
      || matchStatusRaw === 'matched_paid'
      || matchStatusRaw === 'matched_full'
      || matchStatusRaw === 'matched'
      || matchStatusRaw === 'reconciled'
      || disbLower === 'paid'
      || disbLower === 'matched_paid'
      || row?.reconciled === true
    ) {
      return {
        isOutflow: true,
        isMatchFirst: true,
        isInternalExpense,
        matchedPcNo,
        statusKey: 'matched_full',
        badgeLabel: `Khớp ưu tiên ${matchedPcNo || 'PC'} · Đã chi đủ`,
        badgeTone: 'is-mint',
        detailText: `Đã khớp ưu tiên sao kê tiền ra với ${matchedPcNo || 'PC'} hiện hữu (0 tạo PC trùng).`
      };
    }

    return {
      isOutflow: true,
      isMatchFirst: true,
      isInternalExpense,
      matchedPcNo,
      statusKey: 'pending_pc_match',
      badgeLabel: `Ưu tiên khớp ${matchedPcNo || 'PC'} · Chờ sao kê`,
      badgeTone: 'is-peach',
      detailText: `Đang chờ sao kê Báo Nợ khớp mã ${matchedPcNo || 'PC'} để chuyển trạng thái Đã chi.`
    };
  }

  if (isInternalExpense) {
    return {
      isOutflow: true,
      isMatchFirst: false,
      isInternalExpense: true,
      matchedPcNo,
      statusKey: 'internal_expense',
      badgeLabel: 'Chi nội bộ (không cần mã đơn)',
      badgeTone: 'is-lavender',
      detailText: 'Khoản chi nội bộ hợp lệ (Lương/Thuê VP/Marketing/Chi phí khác) — tự lập PC đối soát khi đủ chứng cứ sao kê.'
    };
  }

  return {
    isOutflow: true,
    isMatchFirst: false,
    isInternalExpense: false,
    matchedPcNo: '',
    statusKey: 'unmatched_outflow',
    badgeLabel: 'Báo Nợ chờ khớp mã PC',
    badgeTone: 'is-peach',
    detailText: 'Điền mã PCxxxx vào cột xác nhận L/W để ưu tiên khớp phiếu chi hiện hữu (Match-First).'
  };
}

export function isOutflowRecordUi(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.outflowBlockedAsReceipt === true) return true;
  const dir = String(item.direction || '').trim().toUpperCase();
  if (dir === 'OUT' || dir === 'CHI' || dir === 'DEBIT') return true;
  const debit = Number(item.debitVnd ?? item.debit ?? 0);
  const credit = Number(item.creditVnd ?? item.credit ?? 0);
  if (Number.isFinite(debit) && debit > 0 && (!Number.isFinite(credit) || credit <= 0)) return true;
  return false;
}

export function detectSupplierTopupOutflowUi(tx = {}) {
  if (!tx || typeof tx !== 'object') return null;
  if (!isOutflowRecordUi(tx)) return null;
  if (tx.isSupplierFundTopup === true && tx.supplierTopupCode) {
    return {
      supplierCode: String(tx.supplierTopupCode).toUpperCase(),
      supplierLabel: tx.supplierTopupLabel || (String(tx.supplierTopupCode).toUpperCase() === 'AG' ? 'AG · Thế Giới Vé Rẻ' : String(tx.supplierTopupCode)),
      category30Id: tx.suggestedCategory30Id || 'NAP_QUY_NCC',
      category30Label: tx.suggestedCategory30Label || 'Nạp quỹ NCC'
    };
  }
  const beneficiary = normalizeAsciiTextKey([
    tx.bankPayerName,
    tx.beneficiaryName,
    tx.partnerName,
    tx.receiverName,
    tx.beneficiaryAccount,
    tx.partyName
  ].filter(Boolean).join(' '));
  const memo = normalizeAsciiTextKey([
    tx.description,
    tx.memo,
    tx.note
  ].filter(Boolean).join(' '));
  if (
    beneficiary.includes('the gioi ve re')
    || memo.includes('the gioi ve re')
    || /\bag29\b/.test(memo)
    || /\bmbct\s*ag29\b/.test(memo)
    || /\bnap\s*quy\s*ag\b/.test(memo)
    || /\btopup\s*ag\b/.test(memo)
  ) {
    return {
      supplierCode: 'AG',
      supplierLabel: 'AG · Thế Giới Vé Rẻ',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC'
    };
  }
  if (beneficiary.includes('kkday') || memo.includes('kkday') || /\bnap\s*quy\s*kk\b/.test(memo)) {
    return {
      supplierCode: 'KK',
      supplierLabel: 'KK · KKday',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC'
    };
  }
  return null;
}

/**
 * True surplus ("Tiền thừa chờ") applies ONLY to IN items that ALREADY had a prior order allocation
 * and still have remaining > 0 (allocatedAmount > 0 && remainingAmount > 0), or a PARTIAL_SURPLUS_REMAINDER PTC.
 * Fresh unallocated IN transactions (allocatedAmount === 0) are NEVER "Tiền thừa chờ".
 */
export function isTrueSurplusPendingUi(item = {}) {
  if (!item || typeof item !== 'object') return false;
  if (isOutflowRecordUi(item)) return false;
  const totalAmt = Math.max(0, Math.round(Number(item.allocatable2027Vnd ?? item.amount) || 0));
  const remainingAmt = item.remainingAmount !== undefined && item.remainingAmount !== null
    ? Math.max(0, Math.round(Number(item.remainingAmount) || 0))
    : Math.max(0, totalAmt - Math.max(0, Math.round(Number(item.allocatedAmount) || 0)));
  const allocatedAmt = item.allocatedAmount !== undefined && item.allocatedAmount !== null
    ? Math.max(0, Math.round(Number(item.allocatedAmount) || 0))
    : Math.max(0, totalAmt - remainingAmt);
  if (remainingAmt <= 0) return false;
  if (allocatedAmt > 0 && remainingAmt > 0) return true;
  const reasonUp = String(item.pendingReason || '').trim().toUpperCase();
  if (reasonUp === 'PARTIAL_SURPLUS_REMAINDER') return true;
  return false;
}

export function resolvePendingInflowStatusUi(item = {}, { isPtcVoucher = false } = {}) {
  if (isTrueSurplusPendingUi(item)) {
    return { key: 'SURPLUS', label: 'Tiền thừa chờ', pillClass: 'is-rose', actionLabel: 'Phân bổ' };
  }
  const hasOrder = Boolean(String(item?.orderCode || item?.confirmedCodeCell || '').trim());
  const reasonUp = String(item?.pendingReason || '').trim().toUpperCase();
  const isMissing = reasonUp.includes('MISSING') || (isPtcVoucher && !hasOrder);
  if (isMissing) {
    return { key: 'MISSING_CODE', label: 'Thiếu mã', pillClass: 'is-rose', actionLabel: isPtcVoucher ? 'Gắn đơn' : 'Phân bổ' };
  }
  return { key: 'PENDING', label: 'Chờ đối soát', pillClass: 'is-amber', actionLabel: isPtcVoucher ? 'Đối chiếu' : 'Phân bổ' };
}

export function resolvePendingOutflowMetaUi(tx = {}) {
  const topup = detectSupplierTopupOutflowUi(tx);
  const rawCatId = String(tx?.category30Id || tx?.category30 || '').trim().toUpperCase();
  const catMatch = rawCatId
    ? RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === rawCatId && c.directions.includes('OUT'))
    : null;
  const rawCatLbl = String(tx?.category30Label || '').trim();
  const safeCatLbl = (rawCatLbl && normalizeAsciiTextKey(rawCatLbl) !== 'thu khac') ? rawCatLbl : '';
  const categoryLabel = catMatch?.label
    || safeCatLbl
    || (topup ? topup.category30Label : 'Chi khác');
  return {
    direction: 'OUT',
    category30Id: catMatch?.id || (topup ? topup.category30Id : ''),
    categoryLabel,
    statusKey: 'PENDING_OUTFLOW',
    statusLabel: 'Chờ đối soát chi',
    isSupplierFundTopup: Boolean(topup),
    supplierTopupCode: topup?.supplierCode || '',
    supplierTopupLabel: topup?.supplierLabel || ''
  };
}

/**
 * Partition pending receipts (Phiếu thu chờ — strictly IN only) vs pending outflows (Chi chờ đối soát — strictly OUT only).
 * Guarantees 0 outflow rows leak into Phiếu thu chờ and prevents duplicate counting when a GD tx already has an active PTC.
 */
export function partitionReconcilePendingFeedsUi({
  vouchers = [],
  transactions = [],
  canSeeActualPaid = false,
  voucherFilterFn = null,
  txFilterFn = null
} = {}) {
  const vList = Array.isArray(vouchers) ? vouchers : [];
  const tList = Array.isArray(transactions) ? transactions : [];
  const txById = new Map();
  for (const t of tList) {
    if (!t || typeof t !== 'object') continue;
    for (const k of [t.txId, t.gdCode, t.canonicalTxCode]) {
      if (k) txById.set(String(k).trim(), t);
    }
  }

  const ptcCandidates = vList.filter((v) => {
    if (!v || typeof v !== 'object') return false;
    const vt = normalizeVoucherType(v);
    const st = String(v?.status || '').trim().toLowerCase();
    if (st === 'approved' || st === 'voided' || st === 'cancelled' || st === 'deleted' || st === 'classified_booking_2026') return false;
    if (v?.isPureBooking2026 === true || v?.booking2026Classification === 'PURE_2026') return false;
    if (isOutflowRecordUi(v)) return false;
    const linkedTxKey = String(v?.linkedBankTxId || v?.bankTxId || '').trim();
    const linkedTx = linkedTxKey ? txById.get(linkedTxKey) : null;
    if (linkedTx && isOutflowRecordUi(linkedTx)) return false;
    const isPtcRow = vt === 'PTC' || (vt === 'PT' && !isVerifiedReceiptVoucher(v));
    if (!isPtcRow) return false;
    return typeof voucherFilterFn === 'function' ? voucherFilterFn(v) : true;
  });

  const ptcList = [];
  const seenPtcKeys = new Set();
  const coveredTxIds = new Set();
  const coveredPtcNos = new Set();
  for (const v of ptcCandidates) {
    const key = String(v?.voucherNo || v?.voucherId || v?.id || '').trim().toUpperCase();
    if (key && seenPtcKeys.has(key)) continue;
    if (key) {
      seenPtcKeys.add(key);
      coveredPtcNos.add(key);
    }
    const ltx = String(v?.linkedBankTxId || v?.bankTxId || '').trim();
    if (ltx) coveredTxIds.add(ltx);
    ptcList.push(v);
  }

  const unallocInTxs = [];
  const pendingOutflowTxs = [];
  const seenTxKeys = new Set();
  for (const t of tList) {
    if (!t || typeof t !== 'object') continue;
    const rem = Math.max(0, Math.round(Number(t.remainingAmount) || 0));
    if (rem <= 0) continue;
    if (t.isPureBooking2026 === true || t.booking2026Classification === 'PURE_2026' || String(t.status || '').toLowerCase() === 'classified_booking_2026') continue;
    if (typeof txFilterFn === 'function' && !txFilterFn(t)) continue;
    const dedupKey = String(t.txId || t.gdCode || t.txRef || '').trim();
    if (dedupKey && seenTxKeys.has(dedupKey)) continue;
    if (dedupKey) seenTxKeys.add(dedupKey);

    if (isOutflowRecordUi(t)) {
      if (canSeeActualPaid) {
        pendingOutflowTxs.push({
          ...t,
          direction: 'OUT',
          pendingOutflowMeta: resolvePendingOutflowMetaUi(t)
        });
      }
      continue;
    }

    const linkedPtc = String(t.linkedPtcVoucherNo || '').trim().toUpperCase();
    if ((linkedPtc && coveredPtcNos.has(linkedPtc)) || (t.txId && coveredTxIds.has(String(t.txId).trim()))) {
      continue;
    }
    unallocInTxs.push({ ...t, direction: 'IN' });
  }

  const ptcFeedAll = [
    ...ptcList.map((v) => ({ kind: 'ptc', v })),
    ...unallocInTxs.map((tx) => ({ kind: 'gd', tx }))
  ];

  // v6.11.97 (Mục 4): Strictly separated pending IN vs pending OUT totals (NEVER sum IN + OUT!)
  const pendingInGdCount = unallocInTxs.length;
  const pendingInPtcCount = ptcList.length;
  const pendingInGdAmt = unallocInTxs.reduce((s, t) => s + Math.max(0, Math.round(Number(t?.remainingAmount) || 0)), 0);
  const pendingInPtcAmt = ptcList.reduce((s, v) => {
    if (v?.remainingAmount !== undefined && v?.remainingAmount !== null) {
      return s + Math.max(0, Math.round(Number(v.remainingAmount) || 0));
    }
    const gross = Math.max(0, Math.round(Number(v?.amount) || 0));
    const b26 = Math.max(0, Math.round(Number(v?.booking2026AmountVnd) || 0));
    const alloc = Math.max(0, Math.round(Number(v?.allocatedAmount) || 0));
    return s + Math.max(0, gross - b26 - alloc);
  }, 0);
  const pendingInAmt = pendingInGdAmt + pendingInPtcAmt;
  const pendingOutCount = pendingOutflowTxs.length;
  const pendingOutAmt = pendingOutflowTxs.reduce((s, t) => s + Math.max(0, Math.round(Number(t?.remainingAmount) || 0)), 0);

  return {
    ptcList,
    unallocInTxs,
    ptcFeedAll,
    pendingOutflowTxs,
    pendingInGdCount,
    pendingInPtcCount,
    pendingInGdAmt,
    pendingInPtcAmt,
    pendingInAmt,
    pendingOutCount,
    pendingOutAmt,
    unallocTxsAll: [...unallocInTxs, ...pendingOutflowTxs]
  };
}

function isVoucherQrAutoReceipt(v) {
  if (!v || typeof v !== 'object') return false;
  const tag = String(v.sourceTag || '').trim().toUpperCase();
  return tag === 'QR_AUTO_RECEIPT' || tag === 'TINGEE_QR_AUTO_RECEIPT' || v.isVerifiedDynamicQr === true || String(v.paymentChannel || '').toLowerCase() === 'qr_tingee';
}

const BUSINESS_CATEGORIES_BY_TYPE = Object.freeze({
  PTC: [
    { value: 'ORDER_RECEIPT', label: 'Thu tiền booking theo đơn' },
    { value: 'OFFICE_INCOME', label: 'Thu văn phòng' },
    { value: 'SUPPLIER_REFUND', label: 'NCC hoàn tiền' },
    { value: 'OTHER_INCOME', label: 'Thu khác' }
  ],
  PT: [
    { value: 'ORDER_RECEIPT', label: 'Thu tiền booking theo đơn' },
    { value: 'OFFICE_INCOME', label: 'Thu văn phòng' },
    { value: 'SUPPLIER_REFUND', label: 'NCC hoàn tiền' },
    { value: 'OTHER_INCOME', label: 'Thu khác' }
  ],
  PC: [
    { value: 'ORDER_SUPPLIER_PAYMENT', label: 'Trả tiền NCC theo đơn' },
    { value: 'CUSTOMER_REFUND', label: 'Hoàn tiền khách hủy dịch vụ' },
    { value: 'OPEX_MARKETING', label: 'Chi phí công ty · Marketing & quảng cáo' },
    { value: 'OPEX_OFFICE', label: 'Chi phí công ty · Văn phòng & cố định' },
    { value: 'OPEX_SALARY', label: 'Chi phí công ty · Lương & nhân sự' },
    { value: 'OPEX_OTHER', label: 'Chi phí công ty · Vận hành khác' },
    { value: 'FUND_COMMIT_ADVANCE', label: 'Ứng quỹ / Commit NCC' }
  ],
  CQ: [
    { value: 'PERSONAL_COLLECTION_REMIT', label: 'Nộp tiền thu hộ từ TK cá nhân về công ty' },
    { value: 'PERSONAL_ADVANCE_REIMBURSE', label: 'Hoàn ứng cá nhân đã chi hộ' },
    { value: 'INTERNAL_FUND_MOVE', label: 'Chuyển quỹ nội bộ giữa các tài khoản' }
  ]
});

const BUSINESS_CATEGORY_LABELS = Object.freeze({
  ORDER_RECEIPT: 'Thu tiền đơn',
  OFFICE_INCOME: 'Thu văn phòng',
  SUPPLIER_REFUND: 'NCC hoàn tiền',
  OTHER_INCOME: 'Thu khác',
  ORDER_SUPPLIER_PAYMENT: 'Trả NCC theo đơn',
  CUSTOMER_REFUND: 'Hoàn tiền khách',
  OPEX_MARKETING: 'Chi phí công ty (Marketing)',
  OPEX_OFFICE: 'Chi phí công ty (Văn phòng)',
  OPEX_SALARY: 'Chi phí công ty (Lương)',
  OPEX_OTHER: 'Chi phí công ty (Khác)',
  FUND_COMMIT_ADVANCE: 'Ứng quỹ / Commit NCC',
  PERSONAL_COLLECTION_REMIT: 'Nộp thu hộ cá nhân',
  PERSONAL_ADVANCE_REIMBURSE: 'Hoàn ứng TK cá nhân',
  INTERNAL_FUND_MOVE: 'Chuyển quỹ nội bộ'
});

function formatVndCommaNumber(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${digits}`;
}

function formatDateTimeShortVi(rawDate, rawCreatedAt = '') {
  const dStr = formatDateVi(rawDate || rawCreatedAt || '');
  const timeMatch = /[T\s](\d{2}:\d{2})/.exec(String(rawDate || rawCreatedAt || ''));
  return timeMatch ? `${dStr} \u00b7 ${timeMatch[1]}` : dStr;
}

function formatVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

export function parseMoney(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : NaN;
  }
  const s0 = String(raw ?? '').trim();
  if (!s0) return NaN;
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(s0) || /^\d{4}-\d{2}-\d{2}/.test(s0)) return NaN;
  let s = s0.replace(/[đĐ]|vnd/gi, '').replace(/\s+/g, '').replace(/[^0-9.,+-]/g, '');
  if (!s || s === '-' || s === '+' || s === '.' || s === ',') return NaN;
  let sign = 1;
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  if (!s) return NaN;
  // VN dot-thousands with optional decimal comma: 11.840.000 | 11.840.000,00 | 21.000
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
    s = s.replace(/\./g, '').replace(/,\d{1,2}$/, '');
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) {
    // US comma-thousands with optional decimal dot: 92,286,338 | 92,286,338.00 | 21,000
    s = s.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
  } else if (/^\d+,\d{1,2}$/.test(s)) {
    // Plain decimal comma: 11840000,00
    s = s.replace(',', '.');
  } else if (/^\d+\.\d{1,2}$/.test(s)) {
    // Plain decimal dot: 11840000.00
  } else {
    s = s.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/,/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * sign) : NaN;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateVi(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
  if (!m) return String(raw || '—');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function normalizeDateToIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isValidYmd = (yStr, mStr, dStr) => {
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
    if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
  };
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(s);
  if (iso) {
    return isValidYmd(iso[1], iso[2], iso[3]) ? `${iso[1]}-${iso[2]}-${iso[3]}` : '';
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:$|[T\s])/.exec(s);
  if (dmy) {
    const mm = dmy[2].padStart(2, '0');
    const dd = dmy[1].padStart(2, '0');
    return isValidYmd(dmy[3], mm, dd) ? `${dmy[3]}-${mm}-${dd}` : '';
  }
  const dmyAnywhere = /(?:^|\s)(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:$|[T\s])/.exec(s);
  if (dmyAnywhere) {
    const mm = dmyAnywhere[2].padStart(2, '0');
    const dd = dmyAnywhere[1].padStart(2, '0');
    return isValidYmd(dmyAnywhere[3], mm, dd) ? `${dmyAnywhere[3]}-${mm}-${dd}` : '';
  }
  return '';
}

function normalizeDirection(raw, amountHint = 0) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'IN' || u === 'THU' || u === 'CREDIT' || u === '+' || u === 'VAO' || u === 'VÀO') return 'IN';
  if (u === 'OUT' || u === 'CHI' || u === 'DEBIT' || u === '-' || u === 'RA') return 'OUT';
  return Number(amountHint) < 0 ? 'OUT' : 'IN';
}

function normalizeVoucherType(v) {
  const no = String(v?.voucherNo || '').trim().toUpperCase();
  const u = String(v?.voucherType || v?.type || '').trim().toUpperCase();
  if (u === 'PTC' || u === 'PENDING_RECEIPT' || /^PTC/i.test(no)) return 'PTC';
  if (u === 'CQ' || u === 'FUND_TRANSFER' || /^CQ/i.test(no)) return 'CQ';
  if (u === 'PC' || u === 'PAYMENT' || /^PC/i.test(no)) return 'PC';
  if (u === 'ADJ' || u === 'ADJUSTMENT' || /^ADJ/i.test(no)) return 'ADJ';
  if (u === 'PT' || u === 'RECEIPT' || /^PT\d/i.test(no)) return 'PT';
  return u || '';
}

function extractPendingPtcNosFromPayload(info = {}) {
  const raw = info?.pendingPtcNos
    || info?.conflictingPtcNos
    || info?.matchingPtcNos
    || info?.ptcVoucherNos
    || (info?.ptcVoucherNo ? [info.ptcVoucherNo] : []);
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => String(typeof x === 'string' ? x : (x?.voucherNo || '')).trim().toUpperCase())
    .filter(Boolean);
}

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true) return false;
  if (actor.pilotPersonaActive) {
    const isInteractiveGeneralAcc = Boolean(
      actor.isPilotInteractiveTest === true
      && actor.isPersonaReadOnly === false
      && (actor.pilotPersonaActive === 'accountant' || actor.pilotPersonaActive === 'accountant_general')
    );
    if (!isInteractiveGeneralAcc) return false;
  }
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true || actor.isCeo === true) return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return false;
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (sub === 'accountant_tax' || sub === 'accountant_payment') return false;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  return Boolean(
    actor.canMutateFinanceVouchers === true
    && (actor.isStrictAccountant === true || actor.isGeneralAccountant === true || staffId === 'NV005')
  );
}

function canActorSeeActualPaid(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (typeof actor.canSeeActualPaid === 'boolean') return actor.canSeeActualPaid;
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || actor.isPaymentAccountant === true
    || actor.canDisburseApprovedPayment === true
    || actor.isManager === true
  ) return true;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === 'NV007' || staffId === 'NV005') return true;
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (subrole === 'accountant_payment' || subrole === 'accountant_general') return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return [
    'super_admin', 'founder', 'director', 'agm',
    'accountant', 'ops_accountant', 'accountant_payment', 'ops_payment_only', 'payment_accountant',
    'manager', 'ops_manager'
  ].includes(role);
}

export const BOOKING_2026_SYNC_STATE_META = Object.freeze({
  SYNCED: Object.freeze({ label: 'Đã đồng bộ Sheet', badgeCls: 'is-mint' }),
  PENDING_SHEET_WRITEBACK: Object.freeze({ label: 'Chờ ghi Sheet', badgeCls: 'is-lavender' }),
  CONFLICT_PENDING_VERIFY: Object.freeze({ label: 'Xung đột — Chờ xác minh', badgeCls: 'is-danger' }),
  SHEET_GATE_OFF: Object.freeze({ label: 'Tạm giữ trên Web (chưa bật ghi Sheet)', badgeCls: 'is-peach' })
});

export function canActorViewBooking2026(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    // Backend strictly denies pilot persona preview (403 BOOKING_2026_FORBIDDEN)
    return false;
  }
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === 'NV006' || staffId === 'NV007') return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return false;
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (sub === 'accountant_tax' || sub === 'accountant_payment') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (['sales', 'ctv', 'manager', 'ops_manager', 'ceo', 'accountant_tax', 'ops_vat_only', 'vat_accountant', 'accountant_payment', 'ops_payment_only', 'payment_accountant'].includes(role)) {
    return false;
  }
  if (actor.isCeo === true && actor.isSuperAdmin !== true && actor.isFounderViewer !== true && actor.isFounder !== true) {
    return false;
  }
  const isFounder = Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || role === 'founder'
    || role === 'super_admin'
  );
  if (isFounder) return true;
  const email = String(actor.email || '').trim().toLowerCase();
  if (
    staffId === 'NV005'
    || actor.isGeneralAccountant === true
    || sub === 'accountant_general'
    || email === LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL
    || actor.isStrictAccountant === true
  ) {
    return true;
  }
  return false;
}

export function canActorEditBooking2026(actor = {}) {
  if (!canActorViewBooking2026(actor)) return false;
  if (!canActorMutateFinanceVouchers(actor)) return false;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  if (staffId === 'NV006' || staffId === 'NV007') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true || role === 'founder' || role === 'super_admin') {
    return false;
  }
  return true;
}

export function resolveBooking2026State(row = {}) {
  const r = row && typeof row === 'object' ? row : {};
  const amount = Math.max(0, Math.round(Number(r.amount ?? r.amountVnd ?? 0) || 0));
  const rawClass = String(r.booking2026Classification || '').trim().toUpperCase();
  let classification = 'NONE_2027';
  if (rawClass === 'PURE_2026' || r.isPureBooking2026 === true || (r.isBooking2026 === true && r.isMixedBooking2026 !== true && rawClass !== 'MIXED_2026_2027' && Number(r.allocatable2027Vnd ?? -1) <= 0)) {
    classification = 'PURE_2026';
  } else if (rawClass === 'MIXED_2026_2027' || r.isMixedBooking2026 === true || (Number(r.booking2026AmountVnd || 0) > 0 && (amount === 0 || Number(r.booking2026AmountVnd || 0) < amount))) {
    classification = 'MIXED_2026_2027';
  }
  const isPureBooking2026 = classification === 'PURE_2026';
  const isMixedBooking2026 = classification === 'MIXED_2026_2027';
  const isBooking2026 = isPureBooking2026 || isMixedBooking2026;
  const booking2026AmountVnd = isPureBooking2026
    ? amount
    : (isMixedBooking2026 ? Math.min(amount || Number(r.booking2026AmountVnd || 0), Math.max(0, Math.round(Number(r.booking2026AmountVnd || 0) || 0))) : 0);
  const allocatable2027Vnd = isPureBooking2026
    ? 0
    : (isMixedBooking2026
        ? Math.max(0, amount - booking2026AmountVnd)
        : amount);
  const syncStateRaw = String(r.booking2026SyncState || '').trim().toUpperCase();
  const syncState = BOOKING_2026_SYNC_STATE_META[syncStateRaw] ? syncStateRaw : 'SHEET_GATE_OFF';
  return {
    classification,
    isBooking2026,
    isPureBooking2026,
    isMixedBooking2026,
    amount,
    booking2026AmountVnd,
    allocatable2027Vnd,
    orderRef: String(r.booking2026OrderRef || '').trim(),
    note: String(r.booking2026Note || '').trim(),
    reason: String(r.booking2026Reason || '').trim(),
    version: Math.max(0, Math.floor(Number(r.booking2026Version) || 0)),
    syncState,
    updatedBy: String(r.booking2026UpdatedBy || '').trim(),
    updatedAt: String(r.booking2026UpdatedAt || '').trim()
  };
}

function computeBooking2026Summary(items = []) {
  let pureCount = 0;
  let mixedCount = 0;
  let totalInVnd = 0;
  let totalOutVnd = 0;
  let bankPreservedTotalInVnd = 0;
  let bankPreservedTotalOutVnd = 0;
  for (const raw of (Array.isArray(items) ? items : [])) {
    const st = resolveBooking2026State(raw);
    if (!st.isBooking2026) continue;
    if (st.isPureBooking2026) pureCount += 1;
    if (st.isMixedBooking2026) mixedCount += 1;
    const dir = normalizeDirection(raw?.direction, st.amount);
    if (dir === 'OUT') {
      totalOutVnd += st.booking2026AmountVnd;
      bankPreservedTotalOutVnd += st.amount;
    } else {
      totalInVnd += st.booking2026AmountVnd;
      bankPreservedTotalInVnd += st.amount;
    }
  }
  return {
    totalCount: pureCount + mixedCount,
    pureCount,
    mixedCount,
    totalInVnd,
    totalOutVnd,
    netVnd: totalInVnd - totalOutVnd,
    bankPreservedTotalInVnd,
    bankPreservedTotalOutVnd
  };
}

export function buildBooking2026XlsxSpec(items = []) {
  const list = Array.isArray(items) ? items : [];
  const columns = [
    { key: 'gdCode', header: 'Mã giao dịch', width: 16 },
    { key: 'txDate', header: 'Ngày sao kê', type: 'date', width: 13 },
    { key: 'sourceLabel', header: 'Tài khoản nguồn', width: 16 },
    { key: 'directionLabel', header: 'Chiều', width: 10 },
    { key: 'classificationLabel', header: 'Loại Booking 2026', width: 18 },
    { key: 'totalAmount', header: 'Tổng sao kê (VND)', type: 'number', width: 18 },
    { key: 'booking2026Amount', header: 'Phần 2026 (VND)', type: 'number', width: 18 },
    { key: 'allocatable2027Amount', header: 'Phần 2027 còn phân bổ (VND)', type: 'number', width: 20 },
    { key: 'orderRef', header: 'Mã đơn cũ / Chứng từ', width: 20 },
    { key: 'note', header: 'Ghi chú', width: 30, wrapText: true },
    { key: 'syncLabel', header: 'Trạng thái đồng bộ Sheet', width: 26 },
    { key: 'updatedBy', header: 'Người cập nhật', width: 22 },
    { key: 'updatedAt', header: 'Thời điểm cập nhật', width: 18 }
  ];
  let sumTotal = 0;
  let sum2026 = 0;
  let sum2027 = 0;
  const rows = list.map((it) => {
    const st = resolveBooking2026State(it);
    const dir = normalizeDirection(it?.direction, st.amount);
    const srcMeta = resolveBankSourceMetaUi(it);
    const syncMeta = BOOKING_2026_SYNC_STATE_META[st.syncState] || BOOKING_2026_SYNC_STATE_META.SHEET_GATE_OFF;
    const totalNum = coerceAccountingNumberCell(st.amount) ?? 0;
    const b26Num = coerceAccountingNumberCell(st.booking2026AmountVnd) ?? 0;
    const a27Num = coerceAccountingNumberCell(st.allocatable2027Vnd) ?? 0;
    sumTotal += totalNum;
    sum2026 += b26Num;
    sum2027 += a27Num;
    return {
      gdCode: String(it?.gdCode || it?.txRef || it?.txId || ''),
      txDate: String(it?.txDate || ''),
      sourceLabel: srcMeta.label,
      directionLabel: dir === 'OUT' ? 'Chi' : 'Thu',
      classificationLabel: st.isPureBooking2026 ? 'Thuần 100% 2026' : (st.isMixedBooking2026 ? 'Hỗn hợp 2026 + 2027' : '2027'),
      totalAmount: totalNum,
      booking2026Amount: b26Num,
      allocatable2027Amount: a27Num,
      orderRef: st.orderRef,
      note: st.note || String(it?.description || ''),
      syncLabel: syncMeta.label,
      updatedBy: st.updatedBy,
      updatedAt: st.updatedAt ? formatDateTimeShortVi(st.updatedAt) : ''
    };
  });
  const dataStartRow = 3;
  const dataEndRow = Math.max(dataStartRow, dataStartRow + rows.length - 1);
  return {
    sheetName: 'Doi_Soat_2026',
    columns,
    rows,
    summaryTopRow: {
      gdCode: `TỔNG (${rows.length} dòng)`,
      totalAmount: rows.length > 0 ? { formula: `SUM(F${dataStartRow}:F${dataEndRow})`, value: sumTotal } : 0,
      booking2026Amount: rows.length > 0 ? { formula: `SUM(G${dataStartRow}:G${dataEndRow})`, value: sum2026 } : 0,
      allocatable2027Amount: rows.length > 0 ? { formula: `SUM(H${dataStartRow}:H${dataEndRow})`, value: sum2027 } : 0
    }
  };
}

function splitDelimitedLine(line, delimiter, expectedCols = 0) {
  if (delimiter === '\t') return line.split('\t').map((c) => c.trim());
  const tokens = [];
  let cur = '';
  let inQuotes = false;
  let tokenQuoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        if (!inQuotes && cur.trim() === '') tokenQuoted = true;
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      tokens.push({
        raw: cur,
        val: cur.trim(),
        quoted: tokenQuoted,
        hasLeadingSpace: /^\s/.test(cur),
        hasTrailingSpace: /\s$/.test(cur)
      });
      cur = '';
      tokenQuoted = false;
    } else {
      cur += ch;
    }
  }
  tokens.push({
    raw: cur,
    val: cur.trim(),
    quoted: tokenQuoted,
    hasLeadingSpace: /^\s/.test(cur),
    hasTrailingSpace: /\s$/.test(cur)
  });

  if (delimiter !== ',') {
    return tokens.map((t) => t.val);
  }
  // If header already dictates exact column count and raw split matches it, keep columns verbatim
  if (expectedCols > 0 && tokens.length === expectedCols) {
    return tokens.map((t) => t.val);
  }

  // Re-stitch unquoted comma-thousands numbers (e.g. "92,286,338", "92,286,338.00", "-1,250,000")
  // and unquoted VN decimal-comma numbers (e.g. "11.840.000,00") where NO whitespace touches the comma.
  const merged = [];
  let excessMergesAllowed = expectedCols > 0 ? Math.max(0, tokens.length - expectedCols) : Infinity;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    const canStitch = Boolean(
      prev
      && !prev.quoted
      && !tok.quoted
      && !prev.hasTrailingSpace
      && !tok.hasLeadingSpace
      && excessMergesAllowed > 0
    );
    if (canStitch) {
      const isUsThousandsCont = /^[+-]?\d{1,3}(?:,\d{3})*$/.test(prev.val)
        && /^\d{3}(?:\.\d{1,2})?(?:đ|Đ|vnd|VND)?$/.test(tok.val);
      const isVnDecimalCont = /^[+-]?\d{1,3}(?:\.\d{3})+$/.test(prev.val)
        && /^\d{1,2}(?:đ|Đ|vnd|VND)?$/.test(tok.val);
      if (isUsThousandsCont || isVnDecimalCont) {
        prev.val = `${prev.val},${tok.val}`;
        prev.hasTrailingSpace = tok.hasTrailingSpace;
        excessMergesAllowed -= 1;
        continue;
      }
    }
    merged.push({ ...tok });
  }
  return merged.map((t) => t.val);
}

/**
 * Parse pasted bank statement CSV / Excel TSV text into structured bank transactions.
 * Supports flexible multi-column tables with headers (MB/VCB/Excel/Reconcile 2027) as well as
 * classic 2..6 column headerless pastes, preserving original rawTxDateTime & bank txRef verbatim.
 */
function foldStatementHeaderVi(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[àáạảãâầấậẩẫăằắặẳẵ]/g, 'a')
    .replace(/[èéẹẻẽêềếệểễ]/g, 'e')
    .replace(/[ìíịỉĩ]/g, 'i')
    .replace(/[òóọỏõôồốộổỗơờớợởỡ]/g, 'o')
    .replace(/[ùúụủũưừứựửữ]/g, 'u')
    .replace(/[ỳýỵỷỹ]/g, 'y')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectStatementHeaderMap(cols) {
  if (!Array.isArray(cols) || cols.length < 2) return null;
  const map = {
    dateIdx: -1,
    dirIdx: -1,
    amountIdx: -1,
    debitIdx: -1,
    creditIdx: -1,
    bankAccIdx: -1,
    txRefIdx: -1,
    descIdx: -1,
    payerIdx: -1
  };
  let hits = 0;
  for (let i = 0; i < cols.length; i += 1) {
    const h = foldStatementHeaderVi(cols[i]);
    if (!h) continue;
    if (map.dateIdx < 0 && (h === 'ngay' || h.includes('ngay giao dich') || h.includes('ngay gd') || h === 'date' || h === 'txdate' || h.includes('ngay hach toan'))) {
      map.dateIdx = i;
      hits += 1;
    } else if (map.debitIdx < 0 && (h.includes('ghi no') || h.includes('phat sinh no') || h === 'chi' || h.includes('so tien chi') || h === 'debit')) {
      map.debitIdx = i;
      hits += 1;
    } else if (map.creditIdx < 0 && (h.includes('ghi co') || h.includes('phat sinh co') || h === 'thu' || h.includes('so tien thu') || h === 'credit')) {
      map.creditIdx = i;
      hits += 1;
    } else if (map.dirIdx < 0 && (h === 'chieu' || h === 'direction' || h === 'thu/chi' || h === 'loai gd' || h === 'loai')) {
      map.dirIdx = i;
      hits += 1;
    } else if (map.amountIdx < 0 && (h === 'so tien' || h === 'amount' || h.includes('so tien (vnd)'))) {
      map.amountIdx = i;
      hits += 1;
    } else if (map.txRefIdx < 0 && (h.includes('ma but toan') || h.includes('so but toan') || h.includes('so tham chieu') || h.includes('ma tham chieu') || h === 'txref' || h === 'ref' || h === 'ma gd' || h.includes('ma giao dich'))) {
      map.txRefIdx = i;
      hits += 1;
    } else if (map.descIdx < 0 && (h.includes('noi dung') || h.includes('dien giai') || h.includes('mo ta') || h === 'description' || h === 'memo')) {
      map.descIdx = i;
      hits += 1;
    } else if (map.bankAccIdx < 0 && (h.includes('tai khoan') || h.includes('so tk') || h === 'nguon' || h === 'bankaccount')) {
      map.bankAccIdx = i;
      hits += 1;
    } else if (map.payerIdx < 0 && (h.includes('doi tac') || h.includes('nguoi chuyen') || h.includes('thu huong') || h.includes('doi ung') || h === 'payer')) {
      map.payerIdx = i;
      hits += 1;
    }
  }
  const hasMoneyCol = map.amountIdx >= 0 || map.debitIdx >= 0 || map.creditIdx >= 0;
  return (hits >= 2 && (hasMoneyCol || map.dateIdx >= 0)) ? map : null;
}

export function parseBankStatementLines(rawText, { defaultBankAccount = '', defaultDirection = 'IN' } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed = [];
  let headerMap = null;
  let headerDelim = '';
  let headerColCount = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const delim = headerDelim || (line.includes('\t') ? '\t' : (line.includes(';') ? ';' : ','));
    const cols = splitDelimitedLine(line, delim, headerColCount);
    if (cols.length < 2) continue;

    if (idx === 0) {
      const detected = detectStatementHeaderMap(cols);
      if (detected) {
        headerMap = detected;
        headerDelim = delim;
        headerColCount = cols.length;
        continue;
      }
      const firstLower = cols[0].toLowerCase();
      if (firstLower.includes('ngày') || firstLower === 'date' || firstLower === 'txdate') {
        headerDelim = delim;
        headerColCount = cols.length;
        continue;
      }
    }

    let rawTxDateTime = '';
    let txDate = '';
    let direction = defaultDirection;
    let amount = NaN;
    let bankAccount = defaultBankAccount;
    let txRef = '';
    let description = '';
    let bankPayerName = '';

    if (headerMap) {
      rawTxDateTime = headerMap.dateIdx >= 0 ? String(cols[headerMap.dateIdx] || '').trim() : '';
      txDate = rawTxDateTime ? normalizeDateToIso(rawTxDateTime) : '';
      if (headerMap.debitIdx >= 0 || headerMap.creditIdx >= 0) {
        const debitVal = headerMap.debitIdx >= 0 ? parseMoney(cols[headerMap.debitIdx]) : NaN;
        const creditVal = headerMap.creditIdx >= 0 ? parseMoney(cols[headerMap.creditIdx]) : NaN;
        const hasDebit = Number.isFinite(debitVal) && Math.abs(debitVal) > 0;
        const hasCredit = Number.isFinite(creditVal) && Math.abs(creditVal) > 0;
        if (hasCredit && !hasDebit) {
          direction = 'IN';
          amount = Math.abs(creditVal);
        } else if (hasDebit && !hasCredit) {
          direction = 'OUT';
          amount = Math.abs(debitVal);
        } else if (headerMap.amountIdx >= 0) {
          amount = parseMoney(cols[headerMap.amountIdx]);
          direction = normalizeDirection(headerMap.dirIdx >= 0 ? cols[headerMap.dirIdx] : '', amount);
        }
      } else if (headerMap.amountIdx >= 0) {
        amount = parseMoney(cols[headerMap.amountIdx]);
        direction = normalizeDirection(headerMap.dirIdx >= 0 ? cols[headerMap.dirIdx] : '', amount);
      }
      bankAccount = (headerMap.bankAccIdx >= 0 ? cols[headerMap.bankAccIdx] : '') || defaultBankAccount;
      txRef = headerMap.txRefIdx >= 0 ? String(cols[headerMap.txRefIdx] || '').trim() : '';
      description = headerMap.descIdx >= 0 ? String(cols[headerMap.descIdx] || '').trim() : '';
      bankPayerName = headerMap.payerIdx >= 0 ? String(cols[headerMap.payerIdx] || '').trim() : '';
    } else if (
      cols.length >= 10
      && (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}/.test(String(cols[2] || '').trim()) || /^\d{4}-\d{2}-\d{2}/.test(String(cols[2] || '').trim()))
    ) {
      // Standard 10+ col Reconcile 2027 paste (C=Date, E=Debit, F=Credit, H=Payer, I=Description, J=TxRef)
      rawTxDateTime = String(cols[2] || '').trim();
      txDate = normalizeDateToIso(rawTxDateTime);
      const debitVal = parseMoney(cols[4]);
      const creditVal = parseMoney(cols[5]);
      if (Number.isFinite(creditVal) && Math.abs(creditVal) > 0 && !(Number.isFinite(debitVal) && Math.abs(debitVal) > 0)) {
        direction = 'IN';
        amount = Math.abs(creditVal);
      } else if (Number.isFinite(debitVal) && Math.abs(debitVal) > 0 && !(Number.isFinite(creditVal) && Math.abs(creditVal) > 0)) {
        direction = 'OUT';
        amount = Math.abs(debitVal);
      }
      bankPayerName = String(cols[7] || '').trim();
      description = String(cols[8] || '').trim();
      txRef = String(cols[9] || '').trim();
    } else if (cols.length >= 6) {
      rawTxDateTime = String(cols[0] || '').trim();
      txDate = normalizeDateToIso(rawTxDateTime);
      amount = parseMoney(cols[2]);
      direction = normalizeDirection(cols[1], amount);
      bankAccount = cols[3] || defaultBankAccount;
      txRef = String(cols[4] || '').trim();
      description = cols.slice(5).join(' ');
    } else if (cols.length === 5) {
      rawTxDateTime = String(cols[0] || '').trim();
      txDate = normalizeDateToIso(rawTxDateTime);
      amount = parseMoney(cols[2]);
      direction = normalizeDirection(cols[1], amount);
      txRef = String(cols[3] || '').trim();
      description = cols[4] || '';
    } else if (cols.length === 4) {
      rawTxDateTime = String(cols[0] || '').trim();
      txDate = normalizeDateToIso(rawTxDateTime);
      amount = parseMoney(cols[2]);
      direction = normalizeDirection(cols[1], amount);
      description = cols[3] || '';
    } else if (cols.length === 3) {
      rawTxDateTime = String(cols[0] || '').trim();
      txDate = normalizeDateToIso(rawTxDateTime);
      const maybeAmt = parseMoney(cols[1]);
      if (Number.isFinite(maybeAmt) && maybeAmt !== 0) {
        amount = maybeAmt;
        direction = normalizeDirection('', maybeAmt);
        description = cols[2] || '';
      } else {
        amount = parseMoney(cols[2]);
        direction = normalizeDirection(cols[1], amount);
      }
    } else {
      amount = parseMoney(cols[0]);
      direction = normalizeDirection('', amount);
      description = cols[1] || '';
    }

    const absAmt = Number.isFinite(amount) ? Math.abs(Math.round(amount)) : 0;
    if (absAmt <= 0) continue;

    const txDateCompact = txDate ? txDate.replace(/-/g, '') : 'NODATE';
    parsed.push({
      txDate,
      rawTxDateTime: rawTxDateTime || txDate,
      direction,
      amount: absAmt,
      bankAccount: String(bankAccount || defaultBankAccount || 'Tài khoản chính').trim(),
      txRef: String(txRef || `STMT-${txDateCompact}-${idx + 1}`).trim(),
      description: String(description || 'Sao kê ngân hàng').trim(),
      ...(bankPayerName ? { bankPayerName } : {})
    });
  }

  return parsed;
}

/**
 * Parse File Đối soát / File Vé máy bay pasted rows:
 * Columns: Ngày, Chiều (IN/OUT), Số tiền, Mã đơn (orderCode), Nhóm TK, Tình trạng (VD: AG 2027), Mã Ref, Nội dung
 */
function parseReconcileSheetLines(rawText, { defaultAccountGroup = 'COMPANY_ACCOUNT' } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    const delim = lines[i].includes('\t') ? '\t' : (lines[i].includes(';') ? ';' : ',');
    const cols = splitDelimitedLine(lines[i], delim);
    if (cols.length < 3) continue;
    const firstLower = cols[0].toLowerCase();
    if (i === 0 && (firstLower.includes('ngày') || firstLower === 'date')) continue;

    const txDate = normalizeDateToIso(cols[0]);
    const amount = Math.abs(parseMoney(cols[2]));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const direction = normalizeDirection(cols[1], parseMoney(cols[2]));
    const orderCode = String(cols[3] || '').trim().toUpperCase();
    const rawAccGrp = String(cols[4] || defaultAccountGroup).trim().toUpperCase();
    const accountGroup = ACCOUNT_GROUP_SHORT[rawAccGrp] ? rawAccGrp : defaultAccountGroup;
    const statusColumnLabel = String(cols[5] || '').trim();
    const bankTxRef = String(cols[6] || '').trim();
    const description = String(cols.slice(7).join(' ') || cols[5] || 'Đối soát bảng').trim();

    rows.push({
      txDate,
      direction,
      amount,
      orderCode,
      accountGroup,
      statusColumnLabel,
      bankTxRef,
      description
    });
  }
  return rows;
}

function getConfiguredBanks(ctx) {
  const cfg = ctx?.bootstrap?.config?.financeLiveConfig || {};
  const list = Array.isArray(cfg.bankAccounts) ? cfg.bankAccounts : [];
  const out = [];
  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') {
      if (item.trim()) out.push(item.trim());
    } else if (typeof item === 'object') {
      const label = [item.bankName || item.name, item.accountNumber || item.accountNo || item.number].filter(Boolean).join(' - ').trim();
      if (label) out.push(label);
    }
  }
  return out;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function createIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  if (kind === 'search') {
    addPath('M14.5 14.5L17.5 17.5');
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
  } else if (kind === 'filter') {
    addPath('M3 5h14M5 10h10M8 15h4');
  } else if (kind === 'chevron') {
    addPath('M7.5 5l5 5-5 5');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'check_circle') {
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '10');
    c.setAttribute('cy', '10');
    c.setAttribute('r', '7.5');
    svg.appendChild(c);
    addPath('M6.8 10.2l2.2 2.2 4.4-4.8');
  } else if (kind === 'external_link') {
    addPath('M11 4h5v5');
    addPath('M16 4l-7 7');
    addPath('M14 11v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4');
  } else if (kind === 'alert_triangle') {
    addPath('M10 3.2L17.2 16H2.8L10 3.2z');
    addPath('M10 8v3.5');
    addPath('M10 14h.01');
  } else if (kind === 'clock') {
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '10');
    c.setAttribute('cy', '10');
    c.setAttribute('r', '7.5');
    svg.appendChild(c);
    addPath('M10 6v4l2.8 1.8');
  }
  return svg;
}

function formatIsoDisplayDdMmYyyy(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

export function resolvePcMau4AutoReconcileState(voucher = {}, matchedTx = null, ovMeta = null, opts = {}) {
  const v = voucher && typeof voucher === 'object' ? voucher : {};
  const tx = matchedTx || v.matchedBankTransaction || v.reconciledBankTx || v.bankTransaction || null;
  const fundGrp = resolveUiFundAccountGroup(v);
  const fundSourceLabel = ACCOUNT_GROUP_SHORT[fundGrp]
    || ACCOUNT_GROUP_SHORT[String(v.accountGroup || 'COMPANY_ACCOUNT').toUpperCase()]
    || 'TK Công ty';

  const approvedAmount = Math.max(0, Math.round(Number(v.approvedAmountVnd ?? v.amount ?? 0) || 0));
  const rawActualPaid = v.actualPaidVnd !== undefined && v.actualPaidVnd !== null
    ? Math.max(0, Math.round(Number(v.actualPaidVnd) || 0))
    : (tx ? Math.max(0, Math.round(Number(tx.amount) || 0)) : approvedAmount);
  const remainingToPayVnd = v.remainingToPayVnd !== undefined && v.remainingToPayVnd !== null
    ? Math.max(0, Math.round(Number(v.remainingToPayVnd) || 0))
    : Math.max(0, approvedAmount - rawActualPaid);

  const stLower = String(v.status || '').trim().toLowerCase();
  const disbLower = String(v.disbursementStatus || ovMeta?.disbursementStatus || '').trim().toLowerCase();
  const recLower = String(v.reconcileStatus || v.autoReconcileStatus || '').trim().toLowerCase();
  const mismatchReason = String(v.reconcileMismatchReason || v.mismatchReason || '').trim();

  const isMismatch = Boolean(
    mismatchReason
    || recLower === 'mismatch'
    || stLower === 'mismatch'
    || String(v.reviewStatus || '').toUpperCase() === 'ERR'
  );
  const isPartialPaid = !isMismatch && Boolean(
    stLower === 'partial_paid'
    || disbLower === 'partial_paid'
    || (approvedAmount > 0 && rawActualPaid > 0 && remainingToPayVnd > 0 && (tx || v.reconciled === true || v.actualPaidVnd > 0))
  );
  const isPaid = !isMismatch && !isPartialPaid && Boolean(
    stLower === 'paid'
    || disbLower === 'paid'
    || disbLower === 'matched_paid'
    || disbLower === 'reconciled'
    || recLower === 'matched'
    || (v.reconciled === true && v.waitingBankStatement !== true)
    || (Boolean(tx) && v.waitingBankStatement !== true && remainingToPayVnd === 0)
  );

  let statusKey = 'waiting_transfer';
  let badgeLabel = 'Chờ chuyển';
  let badgeTone = 'is-peach';
  if (isMismatch) {
    statusKey = 'mismatch';
    badgeLabel = 'Lệch đối soát';
    badgeTone = 'is-danger';
  } else if (isPaid) {
    statusKey = 'paid';
    badgeLabel = 'Đã chi';
    badgeTone = 'is-mint';
  } else if (isPartialPaid) {
    statusKey = 'partial_paid';
    badgeLabel = 'Chi một phần';
    badgeTone = 'is-peach';
  }

  const pcNo = String(v.voucherNo || 'PC').trim();
  const orderCode = String(v.orderCode || '').trim();
  const dncNo = String(v.dncNo || v.proposalNo || v.disbursementProposalNo || v.sourceProposalNo || '').trim();
  const requester = String(v.proposalCreatedByName || v.requestedByName || v.proposerName || v.createdByName || '').trim();
  const proposalSummary = dncNo
    ? (requester ? `${dncNo} \u00b7 ${requester}` : dncNo)
    : (requester || 'Lập trực tiếp');

  const normOutsideText = (val, fallback) => {
    const s = String(val || '').trim();
    if (!orderCode) {
      if (!s) return fallback;
      const low = s.toLowerCase();
      if (low === 'chi ngoài đơn' || low === 'chi ngoài đơn hàng' || low === 'chi ngoai don' || low === 'chi ngoai don hang') {
        return 'Chi nội bộ';
      }
    }
    return s || fallback;
  };

  const supplierName = normOutsideText(
    v.supplierName || v.partyName || v.receiverName || v.beneficiaryName,
    orderCode ? 'Nhà cung cấp' : 'Chi nội bộ'
  );

  const rawStmtDate = tx?.statementDate || tx?.txDate || v.statementDate || v.bankTxDate || v.reconciledAt || '';
  const statementDateDisplay = formatIsoDisplayDdMmYyyy(rawStmtDate) || (ovMeta?.statementDateDisplay && ovMeta.statementDateDisplay !== 'Chờ sao kê' ? ovMeta.statementDateDisplay : 'Chờ sao kê');
  const rawPaidDate = v.actualPaidDate || (isPaid || isPartialPaid ? (rawStmtDate || v.voucherDate) : '');
  const actualPaidDateDisplay = formatIsoDisplayDdMmYyyy(rawPaidDate) || 'Chờ sao kê';

  const defaultTransferContent = orderCode ? `${pcNo} ${orderCode}` : pcNo;
  const statementContent = String(
    tx?.description
    || tx?.memo
    || v.bankStatementContent
    || v.statementDescription
    || v.transferContent
    || (isPaid || isPartialPaid ? defaultTransferContent : '')
  ).trim();

  const displayPaidAmount = (isPaid || isPartialPaid) ? rawActualPaid : approvedAmount;
  const statementAmount = tx ? Math.max(0, Math.round(Number(tx.amount) || 0)) : ((isPaid || isPartialPaid) ? rawActualPaid : 0);

  let reconcileNoticeTone = 'warn';
  let reconcileNoticeText = `Chờ sao kê giao dịch Nợ khớp mã ${pcNo}, tài khoản và số tiền. Web sẽ tự ghi Đã chi khi sao kê khớp.`;
  if (isPaid) {
    reconcileNoticeTone = 'mint';
    reconcileNoticeText = 'Đã tự đối soát khớp mã PC, tài khoản và số tiền. Web đã ghi Đã chi.';
  } else if (isPartialPaid) {
    reconcileNoticeTone = 'warn';
    reconcileNoticeText = `Đã khớp một phần qua sao kê Nợ (${formatVnd(rawActualPaid)} / ${formatVnd(approvedAmount)} · còn lại ${formatVnd(remainingToPayVnd)}).`;
  } else if (isMismatch) {
    reconcileNoticeTone = 'danger';
    reconcileNoticeText = `Cảnh báo lệch đối soát: ${mismatchReason || 'Lệch nguồn tài khoản hoặc số tiền so với phiếu duyệt'}. Cần Kế toán tổng hợp kiểm tra.`;
  }

  const configuredUrl = String(opts.sheetUrl || '').trim();
  const sheetId = String(opts.sheetId || DEFAULT_RECONCILE_2027_SHEET_ID).trim() || DEFAULT_RECONCILE_2027_SHEET_ID;
  const tabGid = RECONCILE_2027_TAB_GIDS[fundGrp] || '1503';
  const sheetUrl = configuredUrl || `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit#gid=${tabGid}`;
  const pcMatchFirst = resolveOutflowPcMatchFirstStatusUi({ ...v, direction: 'OUT', matchedPcNo: pcNo });

  return {
    pcNo,
    statusKey,
    badgeLabel,
    badgeTone,
    supplierName,
    orderCode: orderCode || 'Chi nội bộ',
    hasOrderCode: Boolean(orderCode),
    isInternalExpense: !orderCode,
    matchFirstStatus: pcMatchFirst.statusKey,
    matchFirstLabel: pcMatchFirst.badgeLabel,
    matchFirstTone: pcMatchFirst.badgeTone,
    proposalSummary,
    actualPaidDateDisplay,
    fundSourceLabel,
    fundGroup: fundGrp,
    approvedAmount,
    actualPaidAmount: displayPaidAmount,
    remainingToPayVnd,
    statementDirectionLabel: `${fundSourceLabel} \u00b7 Giao dịch Nợ`,
    statementContent: statementContent || 'Chưa có sao kê khớp',
    statementAmount,
    statementDateDisplay,
    reconcileNoticeTone,
    reconcileNoticeText,
    isAutoMatched: isPaid,
    matchedTxId: String(tx?.txId || tx?.gdCode || v.reconciledBankTxId || v.linkedBankTxId || v.bankTxId || '').trim(),
    sheetUrl
  };
}

/**
 * v6.11.68 (Item 6 & 11): Compute mutually-exclusive PC summary KPIs for Thu / Chi 4-cell strip.
 * Strictly guarantees that Chờ chuyển (waiting_transfer / approved_pending_transfer / mismatch) amounts
 * ONLY count in `pendingTransferAmount` and NEVER leak into `confirmedPaidAmount` (`Đã chi xác nhận`).
 */
export function computeThuChiPcSummaryKpis(pcVouchers = [], findMatchedTxFn = null, opts = {}) {
  const list = Array.isArray(pcVouchers) ? pcVouchers : [];
  let pendingTransferAmount = 0;
  let pendingTransferCount = 0;
  let confirmedPaidAmount = 0;
  let confirmedPaidCount = 0;

  for (const v of list) {
    if (!v || typeof v !== 'object') continue;
    const stRaw = String(v.status || '').trim().toLowerCase();
    if (stRaw === 'voided' || stRaw === 'cancelled' || stRaw === 'deleted') continue;
    const vt = normalizeVoucherType(v);
    if (vt === 'ADJ') {
      const adjAmt = Math.round(Number(v.signedAmount ?? v.amount ?? 0) || 0);
      confirmedPaidAmount += adjAmt;
      confirmedPaidCount += 1;
      continue;
    }
    if (vt !== 'PC') continue;
    const ovMeta = getOutsideVoucherStatusMeta(v);
    const matchedTx = typeof findMatchedTxFn === 'function' ? findMatchedTxFn(v) : null;
    const mau4 = resolvePcMau4AutoReconcileState(v, matchedTx, ovMeta, opts);
    if (mau4.statusKey === 'paid') {
      confirmedPaidAmount += Math.max(0, Math.round(Number(mau4.actualPaidAmount || mau4.approvedAmount || 0) || 0));
      confirmedPaidCount += 1;
    } else if (mau4.statusKey === 'partial_paid') {
      const paidPart = Math.max(0, Math.round(Number(v.actualPaidVnd ?? mau4.statementAmount ?? 0) || 0));
      const remPart = Math.max(0, Math.round(Number(mau4.remainingToPayVnd ?? Math.max(0, mau4.approvedAmount - paidPart)) || 0));
      confirmedPaidAmount += paidPart;
      pendingTransferAmount += remPart;
      if (paidPart > 0) confirmedPaidCount += 1;
      if (remPart > 0) pendingTransferCount += 1;
    } else {
      // waiting_transfer or mismatch: strictly ONLY in Chờ chuyển, NEVER in Đã chi xác nhận
      pendingTransferAmount += Math.max(0, Math.round(Number(mau4.approvedAmount || v.amount || 0) || 0));
      pendingTransferCount += 1;
    }
  }

  return {
    pendingTransferAmount,
    pendingTransferCount,
    confirmedPaidAmount,
    confirmedPaidCount
  };
}

const RECONCILE_BRANCH_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả văn phòng' },
  { value: 'HQ', label: 'Trụ sở' },
  { value: 'VPHN', label: 'Hà Nội' },
  { value: 'VPĐN', label: 'Đà Nẵng' },
  { value: 'VPPT', label: 'Phú Thọ' },
  { value: 'ONLINE', label: 'Online' }
]);

const VALID_THUCHI_TABS = new Set([
  'PTC', 'BOOKING_2026', 'PT', 'PC', 'RECONCILE_2027', 'UNALLOCATED', 'CQ', 'FUND_LEDGER', 'REVIEW_QUEUE', 'IMPORT_SHEET', 'QR_STAFF_POINTS'
]);

const THUCHI_TAB_ALIASES = Object.freeze({
  PENDING_RECEIPT: 'PTC',
  RECEIPT: 'PT',
  PAYMENT: 'PC',
  DOI_SOAT_2026: 'BOOKING_2026'
});

function normalizeReconcileBranchCode(raw) {
  const code = String(raw || '').trim();
  if (!code) return '';
  const folded = code
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Z0-9]/g, '');
  if (!folded || folded === 'ALL' || folded === 'TATCA') return '';
  if (folded === 'HQ' || folded === 'HO' || folded === 'HEADOFFICE' || folded.includes('TRUSO')) return 'HQ';
  if (folded === 'VPHN' || folded === 'HN' || folded.includes('HANOI')) return 'VPHN';
  if (folded === 'VPDN' || folded === 'DN' || folded.includes('DANANG')) return 'VPĐN';
  if (folded === 'VPPT' || folded === 'PT' || folded.includes('PHUTHO')) return 'VPPT';
  if (folded === 'ONLINE' || folded === 'OL') return 'ONLINE';
  return code.toUpperCase();
}

function formatReconcileBranchLabel(code) {
  const norm = normalizeReconcileBranchCode(code);
  const found = RECONCILE_BRANCH_OPTIONS.find((b) => b.value === norm);
  return found ? found.label : (norm || 'Tất cả văn phòng');
}

function resolveInitialThuChiTab(params = {}, canSeeActualPaid = true, canViewBooking2026 = false) {
  const p = params && typeof params === 'object' ? params : {};
  const pickValid = (val) => {
    const u = String(val || '').trim().toUpperCase();
    const mapped = THUCHI_TAB_ALIASES[u] || u;
    return VALID_THUCHI_TABS.has(mapped) ? mapped : '';
  };
  const dirLow = String(p.direction || '').trim().toLowerCase();
  const dirFallback = dirLow === 'in' ? 'PT' : (dirLow === 'out' ? 'PC' : '');
  const resolved = pickValid(p.tab)
    || pickValid(p.voucherType)
    || dirFallback
    || (p.qrAutoOnly === true || String(p.voucherFilter || '').toLowerCase() === 'qr_auto_receipt' ? 'PT' : 'PTC');
  if (!canSeeActualPaid && resolved === 'PC') return 'PTC';
  if (!canViewBooking2026 && resolved === 'BOOKING_2026') return 'PTC';
  return resolved;
}

function resolveInitialDebtTab(params = {}, canSeeActualPaid = true) {
  const p = params && typeof params === 'object' ? params : {};
  const rawDebtTab = String(p.debtTab || '').trim().toUpperCase();
  const rawDebtSide = String(p.debtSide || '').trim().toLowerCase();
  const rawDebtType = String(p.debtType || '').trim().toLowerCase();
  const wantsCustomer = (
    rawDebtTab === 'RECEIVABLE'
    || rawDebtTab === 'CUSTOMER'
    || rawDebtSide === 'customer'
    || rawDebtSide === 'receivable'
    || rawDebtType === 'customer_receivable'
    || rawDebtType === 'receivable'
    || p.onlyRemainingPositive === true
  );
  if (wantsCustomer) return 'RECEIVABLE';
  const wantsSupplier = (
    rawDebtTab === 'PAYABLE'
    || rawDebtTab === 'SUPPLIER'
    || rawDebtSide === 'supplier'
    || rawDebtSide === 'payable'
    || rawDebtType === 'supplier_payable'
    || rawDebtType === 'payable'
  );
  if (wantsSupplier && canSeeActualPaid) return 'PAYABLE';
  return canSeeActualPaid ? 'PAYABLE' : 'RECEIVABLE';
}

function shiftYmReconcile(ymStr, deltaMonths) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ymStr || ''));
  const baseIso = todayIso();
  let y = m ? Number(m[1]) : Number(baseIso.slice(0, 4));
  let mo = m ? Number(m[2]) : Number(baseIso.slice(5, 7));
  mo += deltaMonths;
  while (mo <= 0) {
    mo += 12;
    y -= 1;
  }
  while (mo > 12) {
    mo -= 12;
    y += 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/**
 * Render Thu/Chi (Mẫu 2) & Công nợ (Mẫu 3) + Bank Reconciliation N-N screen.
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @param {object} params
 * @returns {Promise<Function>} cleanup function
 */
import { resolveReconcileGuideRoleNotes } from '../../utils/OpsWorkspaceGuideData.js';

function buildReconcileRoleGuideBlock(doc, actor) {
  const roleGuide = resolveReconcileGuideRoleNotes(actor);
  const block = el(doc, 'div', 'ops-help');
  block.setAttribute('data-reconcile-role-guide', 'true');
  block.setAttribute('data-reconcile-guide-role', roleGuide.roleKey);
  block.style.marginTop = '8px';
  block.style.padding = '8px 10px';
  block.style.borderRadius = '8px';
  block.style.background = '#F8FAFC';
  block.style.border = '1px solid #CBD5E1';
  const heading = el(doc, 'div', '', roleGuide.title);
  heading.style.fontWeight = '700';
  heading.style.marginBottom = '4px';
  const ul = doc.createElement('ul');
  ul.style.margin = '0';
  ul.style.paddingLeft = '18px';
  for (const line of roleGuide.notes) {
    ul.appendChild(el(doc, 'li', '', line));
  }
  block.append(heading, ul);
  return block;
}

export async function renderOpsReconcileView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const rootEl = doc.getElementById('tt-ops-root') || doc.body;

  const canMutate = canActorMutateFinanceVouchers(ctx.actor);
  const canSeeActualPaid = canActorSeeActualPaid(ctx.actor);
  const canViewBooking2026 = canActorViewBooking2026(ctx.actor);
  const canEditBooking2026 = canActorEditBooking2026(ctx.actor);
  const activeEnv = String(ctx.bootstrap?.config?.activeDataEnv || 'pilot').trim().toLowerCase();
  const actorStaffId = String(ctx.actor?.staffId || '').trim().toUpperCase();
  const canCreateOutsideVoucher = Boolean(
    canActorCreateOutsideVoucherUi(ctx.actor, { dataEnv: activeEnv })
    || (canMutate && (ctx.actor?.canCreateOutsideVoucher === true || ctx.actor?.isGeneralAccountant === true || actorStaffId === 'NV005'))
  );
  const canApprovePaymentVoucher = canActorApprovePaymentVoucherUi(ctx.actor);
  const canDisburseApprovedPayment = canActorDisburseApprovedPaymentUi(ctx.actor);
  const isPersonaReadOnly = Boolean(
    ctx.actor?.isPersonaReadOnly === true
    || (ctx.actor?.pilotPersonaActive && ctx.actor?.isPilotInteractiveTest !== true)
  );
  const isRealFounder = !isPersonaReadOnly && Boolean(
    ctx.actor?.isSuperAdmin === true
    || ctx.actor?.isFounderViewer === true
    || ctx.actor?.isFounder === true
    || ['founder', 'super_admin'].includes(String(ctx.actor?.staffRole || ctx.actor?.role || '').trim().toLowerCase())
  );
  const isPilotStrictAccountant = activeEnv === 'pilot' && canMutate;
  let initialPtcVoucherNo = String(params?.ptcVoucherNo || '').trim().toUpperCase();
  let initialVoucherNo = String(params?.voucherNo || '').trim().toUpperCase();
  let reviewQueueSourceFilter = 'ALL';
  let reviewQueueErrorFilter = 'ALL';

  let destroyed = false;
  let activeModalBackdrop = null;

  // Top mode: 'thuchi' (Mẫu 2) | 'congno' (Mẫu 3)
  const rawModeParam = String(params?.mode || '').trim().toLowerCase();
  const rawSectionParam = String(params?.section || params?.zone || '').trim().toLowerCase();
  let activeMode = (
    rawModeParam === 'congno'
    || rawModeParam === 'debts'
    || (!rawModeParam && (rawSectionParam === 'debts' || rawSectionParam === 'congno'))
  ) ? 'congno' : 'thuchi';

  // Thu/Chi primary tabs: 'PTC' (pending_receipt) | 'PT' (receipt) | 'PC' (payment) + extended tools
  // Accepts params.tab, params.voucherType AND fallback params.direction ('in' -> 'PT', 'out' -> 'PC')
  let thuchiTab = resolveInitialThuChiTab(params, canSeeActualPaid, canViewBooking2026);

  let booking2026State = {
    loading: false,
    loadedOnce: false,
    error: '',
    forbidden: false,
    items: [],
    summary: {
      totalCount: 0,
      pureCount: 0,
      mixedCount: 0,
      totalInVnd: 0,
      totalOutVnd: 0,
      netVnd: 0,
      bankPreservedTotalInVnd: 0,
      bankPreservedTotalOutVnd: 0
    },
    apiCountHint: null,
    canEdit: canEditBooking2026,
    monthFilter: '',
    sourceFilter: 'ALL',
    directionFilter: 'ALL',
    modeFilter: 'ALL',
    search: ''
  };

  // v6.8.36 Reconcile 2027 Mục 23.1 workspace state (Server pagination + Multi-code preview + Closed-period adjustments)
  let serverPageState = {
    page: 1,
    pageSize: 50,
    totalRows: 0,
    totalPages: 1,
    combinedTotalRows: 0,
    loading: false,
    loadedOnce: false,
    rows: [],
    directionFilter: 'ALL',
    category30Filter: '',
    specialScenarioFilter: 'ALL'
  };
  const commitTagDrafts = new Map();
  let multiCodeState = {
    direction: 'IN',
    accountGroup: 'COMPANY_BANK',
    category30: 'HOAN_UNG',
    amountRaw: '8000000',
    rawCell: 'TIMESBK0127: 3.000.000\nTIMESBK0128 = 4.000.000',
    preview: null,
    loading: false
  };
  let periodAdjustments = [];
  let preCloseChecklistState = {
    loading: false,
    loaded: false,
    ym: todayIso().slice(0, 7),
    data: null,
    error: ''
  };
  let openingBalances2027Cache = null;

  // Công nợ tabs: 'RECEIVABLE' | 'PAYABLE'
  let debtTab = resolveInitialDebtTab(params, canSeeActualPaid);
  let onlyRemainingPositive = params?.onlyRemainingPositive === true;

  // Data stores
  let vouchers = [];
  let transactions = [];
  let allocations = [];
  let orders = [];
  let graceOrders = [];
  let fundLedgers = [];
  let reviewQueue = [];
  let qrStaffPointsData = {
    rows: [],
    totals: { staffCount: 0, qrAutoPaidOrdersCount: 0, qrPointsTotal: 0, qrPointsValueVnd: 0 },
    mbAutoReceiptLiveEnabled: false
  };
  let pendingLoyaltyCount = 0;
  let reconcile2027RowCount = 0;

  let loading = true;
  let loadError = '';
  let busy = false;

  // Filters
  let searchQuery = '';
  let filterPanelOpen = false;
  let reconcile2027ToolsOpen = false;
  let reconcile2027GuideOpen = false;
  let voucherFilter = String(params?.voucherFilter || (params?.qrAutoOnly === true ? 'qr_auto_receipt' : 'ALL')).trim().toLowerCase();
  if (!['all', 'qr_auto_receipt'].includes(voucherFilter)) voucherFilter = 'all';
  // M35.19: Category filter ('Loại thu' on PT / 'Loại chi' on PC), default 'ALL', auto-resets when switching PT/PC/PTC tabs
  let voucherCategoryFilter = String(params?.voucherCategory || params?.categoryFilter || 'ALL').trim() || 'ALL';
  let ptcCategoryFilter = 'ALL';
  let ptcStatusFilter = 'ALL';
  let ptStatusFilter = 'ALL';
  const desktopRowLimitByTab = { PTC: '10', PT: '10', PC: '10' };
  let openRowActionMenuKey = '';
  let sync4TabsBusy = false;
  let sync4TabsResultMsg = '';
  const rowEditDrafts = new Map();

  function setThuchiTab(nextTab) {
    if (thuchiTab !== nextTab && (thuchiTab === 'PT' || thuchiTab === 'PC' || thuchiTab === 'PTC' || nextTab === 'PT' || nextTab === 'PC' || nextTab === 'PTC')) {
      voucherCategoryFilter = 'ALL';
      ptcCategoryFilter = 'ALL';
      ptcStatusFilter = 'ALL';
      ptStatusFilter = 'ALL';
      openRowActionMenuKey = '';
    }
    thuchiTab = nextTab;
  }
  // Strictly NEVER apply bank account filter to customer debt mode
  let accountGroupFilter = (activeMode === 'congno' && (debtTab === 'RECEIVABLE' || onlyRemainingPositive))
    ? 'ALL'
    : (String(params?.accountGroup || params?.fundAccountGroup || params?.fundSource || 'ALL').trim().toUpperCase() || 'ALL');
  const rawPcStatusParam = String(params?.pcStatus || params?.paymentStatus || 'ALL').trim().toUpperCase();
  let pcStatusFilter = ['ALL', 'PAID', 'WAITING_TRANSFER', 'PARTIAL_PAID', 'MISMATCH'].includes(rawPcStatusParam)
    ? rawPcStatusParam
    : 'ALL';
  let branchFilter = normalizeReconcileBranchCode(params?.branch || params?.branchCode || '');
  let periodFilter = String(params?.period || '').trim().toLowerCase();
  const rawDateFrom = String(params?.dateFrom || params?.fromIso || '').trim();
  const rawDateTo = String(params?.dateTo || params?.toIso || '').trim();
  let dateFromFilter = /^\d{4}-\d{2}-\d{2}$/.test(rawDateFrom) ? rawDateFrom : '';
  let dateToFilter = /^\d{4}-\d{2}-\d{2}$/.test(rawDateTo) ? rawDateTo : '';
  const rawYmParam = String(params?.ym || params?.month || '').trim();
  const validYmParam = /^\d{4}-\d{2}$/.test(rawYmParam) ? rawYmParam : '';
  let monthFilter = (validYmParam && periodFilter !== 'this_year' && periodFilter !== 'custom' && periodFilter !== 'today')
    ? validYmParam
    : '';
  if (periodFilter === 'this_year' && !dateFromFilter && !dateToFilter) {
    const yr = (validYmParam || todayIso()).slice(0, 4);
    dateFromFilter = `${yr}-01-01`;
    dateToFilter = `${yr}-12-31`;
  } else if (periodFilter === 'today' && !dateFromFilter && !dateToFilter) {
    const td = todayIso();
    dateFromFilter = td;
    dateToFilter = td;
  } else if (periodFilter === 'last_month' && !monthFilter && !dateFromFilter && !dateToFilter) {
    monthFilter = shiftYmReconcile(todayIso().slice(0, 7), -1);
  }
  let debtFilter = ['ALL', 'OVERDUE', 'DUE_SOON', 'REFUND'].includes(String(params?.debtFilter || '').toUpperCase())
    ? String(params.debtFilter).toUpperCase()
    : 'ALL'; // 'ALL' | 'OVERDUE' | 'DUE_SOON' | 'REFUND'
  let fundLabelFilter = 'ALL';

  // Issue #8: Unified page-size state (10 default | 50 | 100 | Toàn bộ progressive) per filterable list
  const pageStates = {
    PTC: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    BOOKING_2026: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    PT: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    PC: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    CQ: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    UNALLOCATED: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    FUND_LEDGER: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    REVIEW_QUEUE: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    RECEIVABLE: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 }),
    PAYABLE: createOpsPageSizeState({ defaultSize: '10', batchSize: 100 })
  };

  function resetAllVisibleLimits() {
    for (const ps of Object.values(pageStates)) ps.resetVisibleLimit();
  }

  function dedupeByKey(list, keyFn) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const k = String(keyFn(item) || '').trim().toUpperCase();
      if (k) {
        if (seen.has(k)) continue;
        seen.add(k);
      }
      out.push(item);
    }
    return out;
  }

  // Import state
  let importSubTab = 'reconcile_sheet'; // 'reconcile_sheet' | 'flight_ticket_sheet' | 'bank_paste' | 'bank_manual'

  // N-N Allocation state
  let allocMode = params.orderCode ? 'N_TO_1' : '1_TO_N';
  let selectedTxId = '';
  let oneToNTargets = [];
  let orderSearch1N = '';
  let selectedOrderCodeN1 = String(params.orderCode || '').trim();
  let nTo1TxAmounts = new Map();

  // Drain progress state
  let drainState = {
    active: false,
    processed: 0,
    remaining: 0,
    totalEstimate: 0,
    lastMessage: ''
  };

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onGlobalKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) closeModal();
  }
  doc.addEventListener('keydown', onGlobalKeyDown);

  function cleanup() {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onGlobalKeyDown);
  }

  function getOpenReviewQueueItems() {
    return dedupeByKey(
      reviewQueue.filter((it) => {
        if (!it || typeof it !== 'object') return false;
        const st = String(it.status || 'open').trim().toLowerCase();
        return st !== 'resolved' && st !== 'dismissed';
      }),
      (it) => it?.itemId || it?.reviewId || it?.id || `${resolveUiFundAccountGroup(it)}__${it?.sheetRowIndex || it?.rowIndex || ''}__${it?.bankTxRef || ''}`
    );
  }

  function navigateToOrderCode(rawOrderCode) {
    const cleanCode = String(rawOrderCode || '').trim().toUpperCase();
    if (!cleanCode) return;
    if (typeof ctx.onOpenOrderDetail === 'function') {
      ctx.onOpenOrderDetail(cleanCode);
      return;
    }
    if (typeof ctx.onNavigate === 'function') {
      ctx.onNavigate('order-detail', { orderCode: cleanCode });
      return;
    }
    searchQuery = cleanCode;
    resetAllVisibleLimits();
    toast(`Đã lọc theo mã đơn ${cleanCode}.`, 'info');
    render();
  }

  function detectVoucherTabFromNo(voucherNo, hintType = '') {
    const no = String(voucherNo || '').trim().toUpperCase();
    const h = String(hintType || '').trim().toUpperCase();
    if (/^PTC/i.test(no) || h === 'PTC' || h === 'PENDING_RECEIPT') return 'PTC';
    if (/^PC/i.test(no) || h === 'PC' || h === 'PAYMENT') return 'PC';
    if (/^CQ/i.test(no) || h === 'CQ' || h === 'FUND_TRANSFER') return 'CQ';
    if (/^PT/i.test(no) || h === 'PT' || h === 'RECEIPT') return 'PT';
    return 'PT';
  }

  function navigateToVoucherNo(rawVoucherNo, hintType = '') {
    const cleanNo = String(rawVoucherNo || '').trim().toUpperCase();
    if (!cleanNo) return;
    const targetTab = detectVoucherTabFromNo(cleanNo, hintType);
    if (targetTab === 'PC' && !canSeeActualPaid) {
      toast(`Tài khoản hiện tại không có quyền xem chi tiết Phiếu chi ${cleanNo}.`, 'warn');
      return;
    }
    activeMode = 'thuchi';
    setThuchiTab(targetTab);
    accountGroupFilter = 'ALL';
    pcStatusFilter = 'ALL';
    ptStatusFilter = 'ALL';
    ptcStatusFilter = 'ALL';
    voucherCategoryFilter = 'ALL';
    ptcCategoryFilter = 'ALL';
    voucherFilter = 'all';
    searchQuery = cleanNo;
    resetAllVisibleLimits();
    if (typeof ctx.onNavigate === 'function' && ctx.delegateVoucherNavigation === true) {
      ctx.onNavigate('reconcile', { mode: 'thuchi', tab: targetTab, voucherNo: cleanNo });
    }
    toast(`Đang mở chứng từ ${cleanNo} (${targetTab}).`, 'info');
    render();
  }

  function createBankSourceBadgeEl(itemOrKey) {
    const meta = resolveBankSourceMetaUi(itemOrKey);
    const badge = el(doc, 'span', `ops-rec-source-badge ${meta.badgeClass}`, meta.label);
    badge.setAttribute('data-bank-source-badge', meta.id);
    badge.setAttribute('data-bank-source-tab', meta.tabName);
    return badge;
  }

  function createLinkedVoucherBadgeEl(rawVoucherNo, { prefix = '', hintType = '' } = {}) {
    const cleanNo = String(rawVoucherNo || '').trim().toUpperCase();
    if (!cleanNo) return null;
    const vType = detectVoucherTabFromNo(cleanNo, hintType);
    const toneCls = vType === 'PTC' ? 'is-ptc' : (vType === 'PC' ? 'is-pc' : 'is-pt');
    const btn = el(doc, 'button', `ops-rec-vch-link-badge ${toneCls}`, prefix ? `${prefix} ${cleanNo}` : cleanNo);
    btn.type = 'button';
    btn.setAttribute('data-linked-voucher-badge', cleanNo);
    btn.setAttribute('data-linked-voucher-type', vType);
    btn.title = `Mở chứng từ ${cleanNo} (${vType})`;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      navigateToVoucherNo(cleanNo, vType);
    });
    return btn;
  }

  function createOrderDeepLinkEl(rawOrderCode, { label = '' } = {}) {
    const cleanCode = String(rawOrderCode || '').trim().toUpperCase();
    if (!cleanCode) return null;
    const btn = el(doc, 'button', 'ops-rec-order-link-btn', label || cleanCode);
    btn.type = 'button';
    btn.setAttribute('data-nav-order-code', cleanCode);
    btn.title = `Mở chi tiết đơn ${cleanCode}`;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      navigateToOrderCode(cleanCode);
    });
    return btn;
  }

  function extractRowLinkedVoucherNos(item = {}) {
    const out = [];
    const seen = new Set();
    const pushNo = (raw) => {
      const s = String(raw || '').trim().toUpperCase();
      if (!s || s === '—' || s === '-') return;
      const matches = s.match(/\b(?:PTC|PT|PC|CQ)\d{3,}\b/g);
      if (matches && matches.length) {
        for (const m of matches) {
          if (!seen.has(m)) {
            seen.add(m);
            out.push(m);
          }
        }
      } else if (/^(?:PTC|PT|PC|CQ)[A-Z0-9_-]+$/i.test(s) && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    };
    pushNo(item?.webVoucherCode);
    pushNo(item?.voucherNo);
    pushNo(item?.linkedVoucherNo);
    pushNo(item?.matchedPcNo);
    pushNo(item?.matchedOutsideVoucherNo);
    pushNo(item?.surplusPendingVoucherNo);
    pushNo(item?.sourcePtcVoucherNo);
    if (Array.isArray(item?.linkedVoucherNos)) item.linkedVoucherNos.forEach(pushNo);
    if (Array.isArray(item?.linkedPtVoucherNos)) item.linkedPtVoucherNos.forEach(pushNo);
    if (Array.isArray(item?.createdVoucherNos)) item.createdVoucherNos.forEach(pushNo);
    if (Array.isArray(item?.receiptVoucherNos)) item.receiptVoucherNos.forEach(pushNo);
    return out;
  }

  hostEl.innerHTML = '';
  ensureMau4PcStyles(doc, rootEl);
  const container = el(doc, 'div', 'ops-fin-view ops-reconcile-view');
  container.setAttribute('data-ops-reconcile-mode', activeMode);
  hostEl.appendChild(container);

  function normalizeTx(raw) {
    const amount = Math.max(0, Math.round(Number(raw?.amount) || 0));
    const allocatedAmount = Math.max(0, Math.round(Number(raw?.allocatedAmount) || 0));
    const b26 = resolveBooking2026State({ ...raw, amount });
    const max2027Remaining = b26.isPureBooking2026
      ? 0
      : Math.max(0, b26.allocatable2027Vnd - allocatedAmount);
    const rawRemaining = raw?.remainingAmount !== undefined
      ? Math.max(0, Math.round(Number(raw.remainingAmount) || 0))
      : max2027Remaining;
    const remainingAmount = b26.isPureBooking2026
      ? 0
      : (b26.isMixedBooking2026 ? Math.min(rawRemaining, max2027Remaining) : rawRemaining);
    return {
      ...raw,
      txId: String(raw?.txId || raw?.id || ''),
      gdCode: String(raw?.gdCode || raw?.canonicalTxCode || raw?.txCode || raw?.txId || raw?.txRef || ''),
      direction: normalizeDirection(raw?.direction, amount),
      amount,
      allocatedAmount,
      remainingAmount,
      booking2026Classification: b26.classification,
      isBooking2026: b26.isBooking2026,
      isPureBooking2026: b26.isPureBooking2026,
      isMixedBooking2026: b26.isMixedBooking2026,
      booking2026AmountVnd: b26.booking2026AmountVnd,
      allocatable2027Vnd: b26.allocatable2027Vnd,
      booking2026OrderRef: b26.orderRef,
      booking2026Note: b26.note,
      booking2026Reason: b26.reason,
      booking2026Version: b26.version,
      booking2026SyncState: b26.syncState,
      booking2026UpdatedBy: b26.updatedBy,
      booking2026UpdatedAt: b26.updatedAt,
      accountGroup: String(raw?.accountGroup || 'COMPANY_ACCOUNT').toUpperCase(),
      bankAccount: String(raw?.bankAccount || 'TK công ty'),
      txRef: String(raw?.txRef || raw?.reference || raw?.gdCode || raw?.txId || ''),
      txDate: String(raw?.txDate || raw?.createdAt || '').slice(0, 10),
      description: String(raw?.description || raw?.memo || ''),
      allocations: Array.isArray(raw?.allocations) ? raw.allocations : []
    };
  }

  function getGraceDurationInfo(ord) {
    const nowSec = Math.floor(Date.now() / 1000);
    const graceUntil = Number(ord?.graceUntilEpochSec || 0);
    if (!graceUntil) {
      return ord?.isOverdue === true
        ? { overdue: true, label: 'QUÁ HẠN 24 GIỜ (cần xử lý ngay)' }
        : { overdue: false, label: 'Đang chờ kiểm tra (trong hạn 24h)' };
    }
    const diffSec = graceUntil - nowSec;
    if (ord?.isOverdue === true || diffSec <= 0) {
      const overdueHours = Math.max(1, Math.round(Math.abs(diffSec) / 3600));
      return { overdue: true, label: `QUÁ HẠN ${overdueHours} GIỜ (vượt 24h)` };
    }
    const leftHours = Math.max(1, Math.ceil(diffSec / 3600));
    return { overdue: false, label: `Còn ${leftHours} giờ trong hạn 24h` };
  }

  async function loadAllData() {
    if (!ctx.client) return;
    loading = true;
    loadError = '';
    render();
    try {
      const [vRes, txRes, ordRes, flRes, rqRes, qrPtsRes] = await Promise.all([
        typeof ctx.client.listVouchers === 'function'
          ? ctx.client.listVouchers({ includeClosures: true }).catch(() => ({ vouchers: [] }))
          : Promise.resolve({ vouchers: [] }),
        typeof ctx.client.listBankTransactions === 'function'
          ? ctx.client.listBankTransactions({}).catch(() => ({ transactions: [] }))
          : Promise.resolve({ transactions: [] }),
        typeof ctx.client.listOrders === 'function'
          ? ctx.client.listOrders({}).catch(() => ({ orders: [] }))
          : Promise.resolve({ orders: [] }),
        typeof ctx.client.listFundLedgers === 'function'
          ? ctx.client.listFundLedgers({}).catch(() => ({ ledgers: [] }))
          : Promise.resolve({ ledgers: [] }),
        typeof ctx.client.listReconcileReviewQueue === 'function'
          ? ctx.client.listReconcileReviewQueue({}).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
        typeof ctx.client.getQrStaffPointsSummary === 'function'
          ? ctx.client.getQrStaffPointsSummary({}).catch(() => null)
          : (typeof ctx.client.listQrStaffPoints === 'function'
              ? ctx.client.listQrStaffPoints({}).catch(() => null)
              : (typeof ctx.client._request === 'function'
                  ? ctx.client._request('/api/ops-vouchers', { method: 'POST', body: { action: 'qr_staff_points_summary' } }).catch(() => null)
                  : Promise.resolve(null)))
      ]);
      if (destroyed) return;

      const rawVouchers = Array.isArray(vRes?.vouchers) ? vRes.vouchers : (Array.isArray(vRes?.items) ? vRes.items : []);
      vouchers = canSeeActualPaid
        ? rawVouchers
        : rawVouchers.filter((v) => {
            const vt = normalizeVoucherType(v);
            return vt !== 'PC' && vt !== 'CQ';
          });

      const rawTxList = Array.isArray(txRes?.transactions)
        ? txRes.transactions
        : (Array.isArray(txRes?.items) ? txRes.items : []);
      transactions = rawTxList.map(normalizeTx);
      if (canViewBooking2026 && Number.isFinite(Number(txRes?.booking2026Count))) {
        booking2026State.apiCountHint = Math.max(0, Math.floor(Number(txRes.booking2026Count)));
      }
      const apiCapRows = Number(txRes?.reconcile2027Capacity?.currentRows ?? 0);
      reconcile2027RowCount = Math.max(transactions.length, Number.isFinite(apiCapRows) ? apiCapRows : 0);

      const topAllocs = Array.isArray(txRes?.allocations) ? txRes.allocations : [];
      const mergedAllocs = [];
      const seenAlloc = new Set();
      for (const a of topAllocs) {
        const id = String(a?.allocationId || a?.id || '');
        if (id && !seenAlloc.has(id)) {
          seenAlloc.add(id);
          mergedAllocs.push(a);
        }
      }
      for (const t of transactions) {
        for (const a of t.allocations) {
          const id = String(a?.allocationId || a?.id || '');
          if (id && !seenAlloc.has(id)) {
            seenAlloc.add(id);
            mergedAllocs.push({ ...a, txId: a.txId || t.txId, txRef: a.txRef || t.txRef, direction: a.direction || t.direction });
          }
        }
      }
      allocations = mergedAllocs;

      orders = Array.isArray(ordRes?.orders)
        ? ordRes.orders
        : (Array.isArray(ordRes?.items) ? ordRes.items : []);

      fundLedgers = Array.isArray(flRes?.ledgers)
        ? flRes.ledgers
        : (Array.isArray(flRes?.entries) ? flRes.entries : (Array.isArray(flRes?.items) ? flRes.items : []));

      reviewQueue = Array.isArray(rqRes?.items)
        ? rqRes.items
        : (Array.isArray(rqRes?.queue) ? rqRes.queue : []);

      if (qrPtsRes && Array.isArray(qrPtsRes.rows)) {
        qrStaffPointsData = {
          rows: qrPtsRes.rows,
          byBranch: Array.isArray(qrPtsRes.byBranch) ? qrPtsRes.byBranch : [],
          byMonth: Array.isArray(qrPtsRes.byMonth) ? qrPtsRes.byMonth : [],
          totals: qrPtsRes.totals || {
            staffCount: qrPtsRes.rows.length,
            qrAutoPaidOrdersCount: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrAutoPaidOrdersCount) || 0), 0),
            qrPointsTotal: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrPointsTotal) || 0), 0),
            qrPointsValueVnd: qrPtsRes.rows.reduce((s, r) => s + (Number(r.qrPointsValueVnd) || 0), 0)
          },
          mbAutoReceiptLiveEnabled: qrPtsRes.mbAutoReceiptLiveEnabled === true
        };
      } else {
        // Fallback summary derived from verified QR auto-receipt vouchers when API mock omits getQrStaffPointsSummary
        const byStaff = new Map();
        for (const v of vouchers) {
          if (normalizeVoucherType(v) !== 'PT' || v.status === 'voided' || !isVoucherQrAutoReceipt(v)) continue;
          const sid = String(v.salesStaffId || v.staffId || v.salesEmail || '').trim().toUpperCase();
          if (!sid) continue;
          if (!byStaff.has(sid)) {
            byStaff.set(sid, {
              staffId: sid,
              salesName: String(v.salesName || sid),
              salesEmail: String(v.salesEmail || ''),
              branch: String(v.branch || ''),
              orderSet: new Set(),
              qrAutoReceiptAmountVnd: 0
            });
          }
          const rec = byStaff.get(sid);
          if (v.orderCode) rec.orderSet.add(String(v.orderCode).toUpperCase());
          rec.qrAutoReceiptAmountVnd += Math.max(0, Math.round(Number(v.amount) || 0));
        }
        const rows = Array.from(byStaff.values()).map((rec) => {
          const cnt = rec.orderSet.size;
          return {
            staffId: rec.staffId,
            salesName: rec.salesName,
            salesEmail: rec.salesEmail,
            branch: rec.branch || '—',
            qrAutoPaidOrdersCount: cnt,
            qrPointsTotal: cnt,
            qrPointsValueVnd: cnt * 1000,
            qrAutoReceiptAmountVnd: rec.qrAutoReceiptAmountVnd,
            expenseGroup: 'MARKETING_EXPENSE',
            expenseGroupLabel: 'Chi phí Marketing',
            deductedFromCommission: false
          };
        });
        qrStaffPointsData = {
          rows,
          totals: {
            staffCount: rows.length,
            qrAutoPaidOrdersCount: rows.reduce((s, r) => s + r.qrAutoPaidOrdersCount, 0),
            qrPointsTotal: rows.reduce((s, r) => s + r.qrPointsTotal, 0),
            qrPointsValueVnd: rows.reduce((s, r) => s + r.qrPointsValueVnd, 0)
          },
          mbAutoReceiptLiveEnabled: ctx.bootstrap?.config?.financeLiveConfig?.mbAutoReceiptLiveEnabled === true
        };
      }

      const graceMap = new Map();
      const apiGrace = Array.isArray(txRes?.graceOrders)
        ? txRes.graceOrders
        : (Array.isArray(txRes?.pendingGraceOrders) ? txRes.pendingGraceOrders : []);
      for (const g of apiGrace) {
        if (g?.orderCode) graceMap.set(g.orderCode, g);
      }
      for (const o of orders) {
        if (o?.orderCode && o.loyaltySyncState === 'REVERSAL_PENDING_REVIEW') {
          graceMap.set(o.orderCode, { ...o, ...(graceMap.get(o.orderCode) || {}) });
        }
      }
      graceOrders = Array.from(graceMap.values());

      const apiPending = Number(
        txRes?.pendingLoyaltyOrdersCount ?? txRes?.pendingLoyaltyGroups ?? txRes?.remainingLoyaltyGroups ?? 0
      );
      const ordPending = orders.filter((o) => o?.loyaltySyncState === 'PENDING_CREDIT' || o?.loyaltySyncState === 'ADJUSTMENT_PENDING').length;
      pendingLoyaltyCount = Math.max(apiPending, ordPending);

      if (selectedTxId && !transactions.some((t) => t.txId === selectedTxId && t.remainingAmount > 0)) {
        selectedTxId = '';
        oneToNTargets = [];
      }
      if (!selectedTxId) {
        const firstOpen = transactions.find((t) => t.remainingAmount > 0 && !t.isPureBooking2026);
        if (firstOpen) selectedTxId = firstOpen.txId;
      }
      if (canViewBooking2026) {
        await loadBooking2026Data({ silent: true, skipRender: true });
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Không thể tải dữ liệu Thu/Chi và Công nợ';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

  function getBooking2026TabCount() {
    if (!canViewBooking2026) return 0;
    if (booking2026State.forbidden) return 0;
    if (booking2026State.loadedOnce) return Number(booking2026State.summary?.totalCount ?? booking2026State.items.length) || 0;
    if (Number.isFinite(booking2026State.apiCountHint) && booking2026State.apiCountHint !== null) return booking2026State.apiCountHint;
    return transactions.filter((t) => t.isBooking2026).length;
  }

  function resolveLinkedBankTxForPtc(v) {
    const refId = String(v?.linkedBankTxId || v?.reconciledBankTxId || v?.bankTxId || '').trim();
    if (!refId) return null;
    const upper = refId.toUpperCase();
    const matched = transactions.find((t) => (
      String(t.txId || '').toUpperCase() === upper
      || String(t.gdCode || '').toUpperCase() === upper
      || String(t.txRef || '').toUpperCase() === upper
    ));
    if (matched) return matched;
    return normalizeTx({
      txId: refId,
      gdCode: refId,
      txRef: v?.bankRef || refId,
      txDate: v?.statementDate || v?.voucherDate || v?.txDate || '',
      direction: 'IN',
      amount: Math.max(0, Math.round(Number(v?.amount) || 0)),
      allocatedAmount: 0,
      accountGroup: v?.accountGroup || 'COMPANY_ACCOUNT',
      fundAccountGroup: resolveUiFundAccountGroup(v),
      description: v?.reason || '',
      booking2026Classification: v?.booking2026Classification,
      isBooking2026: v?.isBooking2026,
      isPureBooking2026: v?.isPureBooking2026,
      isMixedBooking2026: v?.isMixedBooking2026,
      booking2026AmountVnd: v?.booking2026AmountVnd,
      allocatable2027Vnd: v?.allocatable2027Vnd,
      booking2026OrderRef: v?.booking2026OrderRef,
      booking2026Note: v?.booking2026Note,
      booking2026Version: v?.booking2026Version,
      booking2026SyncState: v?.booking2026SyncState
    });
  }

  function syncLocalBooking2026Tx(txId, patchObj = {}) {
    const targetId = String(txId || '').trim().toUpperCase();
    if (!targetId) return;
    const applyPatch = (row) => {
      const idA = String(row?.txId || '').trim().toUpperCase();
      const idB = String(row?.gdCode || '').trim().toUpperCase();
      if (idA !== targetId && idB !== targetId) return row;
      return normalizeTx({ ...row, ...patchObj });
    };
    transactions = transactions.map(applyPatch);
    if (Array.isArray(serverPageState.rows) && serverPageState.rows.length > 0) {
      serverPageState.rows = serverPageState.rows.map(applyPatch);
    }
    const nextB26 = transactions.filter((t) => t.isBooking2026);
    booking2026State.items = nextB26;
    booking2026State.summary = computeBooking2026Summary(nextB26);
  }

  async function loadBooking2026Data({ silent = false, skipRender = false } = {}) {
    if (!canViewBooking2026) return;
    if (!silent) {
      booking2026State.loading = true;
      booking2026State.error = '';
      if (!skipRender && !destroyed && thuchiTab === 'BOOKING_2026') render();
    }
    try {
      if (ctx.client && typeof ctx.client.listBooking2026 === 'function') {
        const res = await ctx.client.listBooking2026({ dataEnv: activeEnv });
        if (destroyed) return;
        const items = Array.isArray(res?.items)
          ? res.items.map(normalizeTx)
          : (Array.isArray(res?.transactions) ? res.transactions.map(normalizeTx) : []);
        const summary = res?.summary && typeof res.summary === 'object'
          ? {
              totalCount: Math.max(0, Math.round(Number(res.summary.totalCount ?? items.length) || 0)),
              pureCount: Math.max(0, Math.round(Number(res.summary.pureCount) || 0)),
              mixedCount: Math.max(0, Math.round(Number(res.summary.mixedCount) || 0)),
              totalInVnd: Math.max(0, Math.round(Number(res.summary.totalInVnd) || 0)),
              totalOutVnd: Math.max(0, Math.round(Number(res.summary.totalOutVnd) || 0)),
              netVnd: Math.round(Number(res.summary.netVnd ?? ((Number(res.summary.totalInVnd) || 0) - (Number(res.summary.totalOutVnd) || 0))) || 0),
              bankPreservedTotalInVnd: Math.max(0, Math.round(Number(res.summary.bankPreservedTotalInVnd) || 0)),
              bankPreservedTotalOutVnd: Math.max(0, Math.round(Number(res.summary.bankPreservedTotalOutVnd) || 0))
            }
          : computeBooking2026Summary(items);
        booking2026State.items = items;
        booking2026State.summary = summary;
        booking2026State.canEdit = canEditBooking2026 && res?.canEdit !== false;
        booking2026State.forbidden = false;
        booking2026State.error = '';
        booking2026State.loadedOnce = true;
        booking2026State.loading = false;
      } else {
        const localItems = transactions.filter((t) => t.isBooking2026);
        booking2026State.items = localItems;
        booking2026State.summary = computeBooking2026Summary(localItems);
        booking2026State.canEdit = canEditBooking2026;
        booking2026State.forbidden = false;
        booking2026State.error = '';
        booking2026State.loadedOnce = true;
        booking2026State.loading = false;
      }
    } catch (err) {
      if (destroyed) return;
      const errStatus = Number(err?.status || err?.statusCode || 0);
      const errCode = String(err?.code || err?.error || err?.payload?.errorCode || '').toUpperCase();
      if (errStatus === 403 || errCode === 'BOOKING_2026_FORBIDDEN') {
        booking2026State.items = [];
        booking2026State.summary = computeBooking2026Summary([]);
        booking2026State.forbidden = true;
        booking2026State.error = 'Tài khoản không có quyền xem danh sách Đối soát 2026.';
      } else {
        // Fallback to local transactions only when API is unavailable (non-403)
        const localItems = transactions.filter((t) => t.isBooking2026);
        booking2026State.items = localItems;
        booking2026State.summary = computeBooking2026Summary(localItems);
        booking2026State.error = silent ? '' : (err?.message || 'Chưa tải được dữ liệu Đối soát 2026 từ máy chủ.');
      }
      booking2026State.loadedOnce = true;
      booking2026State.loading = false;
    }
    if (!skipRender && !destroyed && thuchiTab === 'BOOKING_2026') render();
  }

  function createBooking2026BadgeEl(row, { compact = false } = {}) {
    if (!canViewBooking2026) return null;
    const st = resolveBooking2026State(row);
    if (!st.isBooking2026 && st.syncState !== 'CONFLICT_PENDING_VERIFY') return null;
    const cls = st.syncState === 'CONFLICT_PENDING_VERIFY'
      ? 'is-danger'
      : (st.isPureBooking2026 ? 'is-pure' : 'is-mixed');
    const txt = st.syncState === 'CONFLICT_PENDING_VERIFY'
      ? 'Booking 2026 · Xung đột'
      : (st.isPureBooking2026
          ? (compact ? 'Thuần 2026' : 'Thuần 100% Booking 2026')
          : (compact
              ? `Hỗn hợp 2026: ${formatVnd(st.booking2026AmountVnd)}`
              : `Hỗn hợp 2026 (${formatVnd(st.booking2026AmountVnd)}) · 2027 còn ${formatVnd(st.allocatable2027Vnd)}`));
    const badge = el(doc, 'span', `ops-b26-badge ${cls}`, txt);
    badge.setAttribute('data-booking-2026-badge', st.classification);
    return badge;
  }

  function createBooking2026ButtonEl(row, { label = 'Booking 2026', onAfterSave = null } = {}) {
    if (!canEditBooking2026) return null;
    const txKey = String(row?.txId || row?.bankTxId || row?.gdCode || '').trim();
    if (!txKey) return null;
    const btn = el(doc, 'button', 'ops-b26-row-btn', label);
    btn.type = 'button';
    btn.disabled = busy;
    btn.setAttribute('data-action', 'open-booking-2026-modal');
    btn.setAttribute('data-tx-id', txKey);
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openClassifyBooking2026Modal(row, { onAfterSave });
    });
    return btn;
  }

  function openClassifyBooking2026Modal(targetRow, { onAfterSave = null } = {}) {
    if (!canEditBooking2026) {
      toast('Chỉ Lan Anh (KTTH) được phân loại hoặc bỏ đánh dấu Booking 2026.', 'warn');
      return;
    }
    const rawTarget = targetRow && typeof targetRow === 'object' ? targetRow : {};
    const row = normalizeTx({
      ...rawTarget,
      txId: String(rawTarget.txId || rawTarget.bankTxId || rawTarget.linkedBankTxId || rawTarget.reconciledBankTxId || rawTarget.id || '')
    });
    if (!row.txId) {
      toast('Không tìm thấy mã giao dịch ngân hàng (txId) để phân loại Booking 2026.', 'warn');
      return;
    }
    const curState = resolveBooking2026State(row);
    const txAmount = curState.amount;
    const allocated2027 = Math.max(0, Math.round(Number(row.allocatedAmount ?? row.allocated2027Vnd ?? 0) || 0));
    const has2027Voucher = Boolean(
      row.webVoucherCode
      || row.voucherNo
      || row.linkedVoucherNo
      || (Array.isArray(row.allocations) && row.allocations.length > 0)
      || allocated2027 > 0
    );

    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop');
    backdrop.setAttribute('data-booking-2026-modal-backdrop', 'true');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Phân loại Booking 2026');
    modal.setAttribute('data-booking-2026-modal', row.txId);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Phân loại Booking 2026'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const infoBox = el(doc, 'div', 'ops-alert ops-alert-blue');
    infoBox.style.marginBottom = '0';
    const srcMeta = resolveBankSourceMetaUi(row);
    const dirLabel = row.direction === 'OUT' ? 'Chi (Báo Nợ)' : 'Thu (Báo Có)';
    const curLabel = curState.isPureBooking2026
      ? 'Thuần 100% Booking 2026'
      : (curState.isMixedBooking2026 ? `Hỗn hợp (2026: ${formatVnd(curState.booking2026AmountVnd)})` : 'Giao dịch 2027');
    infoBox.append(
      el(doc, 'strong', '', `${row.gdCode || row.txId} · ${formatDateVi(row.txDate)} · ${srcMeta.label} · ${dirLabel}`),
      el(doc, 'div', 'ops-help', `Tổng sao kê: ${formatVnd(txAmount)}${allocated2027 > 0 ? ` · Đã phân bổ 2027: ${formatVnd(allocated2027)}` : ''} · Hiện tại: ${curLabel} (v${curState.version})`)
    );
    if (row.description) {
      infoBox.appendChild(el(doc, 'div', 'ops-help', `Nội dung: ${row.description}`));
    }

    const form = el(doc, 'form', 'ops-form-stack');
    let selectedMode = curState.isBooking2026 ? curState.classification : (has2027Voucher ? 'MIXED_2026_2027' : 'PURE_2026');
    let mixedAmtVal = curState.isMixedBooking2026
      ? curState.booking2026AmountVnd
      : 0;
    let pureConfirmed = selectedMode === 'PURE_2026' && !has2027Voucher;

    const radioWrap = el(doc, 'div', 'ops-form-stack');
    const radioDefs = [
      {
        mode: 'PURE_2026',
        title: 'Thuần 100% Booking 2026',
        desc: 'Toàn bộ giao dịch là Booking 2026. Dòng được chuyển khỏi Chờ đối soát 2027 sang Đối soát 2026, vẫn giữ nguyên trong sao kê 2027 để khớp số dư.',
        disabled: has2027Voucher
      },
      {
        mode: 'MIXED_2026_2027',
        title: 'Hỗn hợp 2026 + 2027',
        desc: 'Tách riêng số tiền Booking 2026 (nhỏ hơn tổng sao kê). Phần 2027 còn lại tiếp tục nằm trong Chờ đối soát 2027.',
        disabled: txAmount <= 1
      },
      {
        mode: 'NONE_2027',
        title: 'Bỏ đánh dấu / Trả về Chờ đối soát 2027',
        desc: 'Bắt buộc nhập lý do bỏ đánh dấu để lưu vết kiểm toán.',
        disabled: !curState.isBooking2026
      }
    ];

    const radioInputs = [];
    for (const def of radioDefs) {
      const lbl = el(doc, 'label', 'ops-inline-panel');
      lbl.style.cursor = def.disabled ? 'not-allowed' : 'pointer';
      if (def.disabled) lbl.style.opacity = '0.65';
      const topLine = el(doc, 'div', 'ops-fin-inline-flex');
      const rInp = doc.createElement('input');
      rInp.type = 'radio';
      rInp.name = 'b26-classify-mode';
      rInp.value = def.mode;
      rInp.disabled = def.disabled;
      rInp.checked = selectedMode === def.mode && !def.disabled;
      rInp.setAttribute('data-b26-mode-radio', def.mode);
      topLine.append(rInp, el(doc, 'strong', '', def.title));
      lbl.append(topLine, el(doc, 'div', 'ops-help', def.desc));
      radioInputs.push(rInp);
      radioWrap.appendChild(lbl);
    }

    const pureLockWarn = has2027Voucher
      ? el(doc, 'div', 'ops-alert ops-alert-red', 'Không thể đánh dấu Thuần 100% Booking 2026 vì giao dịch này đã có phiếu hoặc phân bổ 2027. Hãy chọn Hỗn hợp 2026 + 2027 hoặc đảo phân bổ trước.')
      : null;

    const pureCheckRow = el(doc, 'label', 'ops-fin-inline-flex');
    pureCheckRow.style.gap = '6px';
    pureCheckRow.style.cursor = 'pointer';
    const pureCheckbox = doc.createElement('input');
    pureCheckbox.type = 'checkbox';
    pureCheckbox.checked = pureConfirmed;
    pureCheckbox.disabled = has2027Voucher;
    pureCheckbox.setAttribute('data-field', 'b26-pure-confirm');
    pureCheckbox.addEventListener('change', () => { pureConfirmed = pureCheckbox.checked; });
    pureCheckRow.append(
      pureCheckbox,
      el(doc, 'span', 'ops-help', 'Xác nhận 100% giao dịch thuộc Booking 2026 (không lập PT/PC/hoa hồng 2027)')
    );

    // Mixed amount input + live preview
    const mixedWrap = el(doc, 'div', 'ops-form-stack');
    mixedWrap.setAttribute('data-b26-mixed-fields', 'true');
    const mixedField = el(doc, 'label', 'ops-field');
    mixedField.appendChild(el(doc, 'span', 'ops-label', 'Số tiền Booking 2026 (VND) *'));
    const mixedInp = doc.createElement('input');
    mixedInp.type = 'text';
    mixedInp.inputMode = 'numeric';
    mixedInp.className = 'ops-input';
    mixedInp.placeholder = `VD: ${txAmount > 2 ? formatVndNumberDots(Math.floor(txAmount / 2)) : '1.000.000'}`;
    mixedInp.value = mixedAmtVal > 0 ? formatVndNumberDots(mixedAmtVal) : '';
    mixedInp.setAttribute('data-field', 'b26-mixed-amount');
    const mixedErrEl = el(doc, 'div', 'ops-fin-vnd-err');
    mixedErrEl.hidden = true;
    const mixedPreview = el(doc, 'div', 'ops-b26-modal-preview', '');
    mixedPreview.setAttribute('data-b26-mixed-preview', 'true');
    mixedField.append(mixedInp, mixedErrEl);
    mixedWrap.append(mixedField, mixedPreview);

    const updateMixedPreview = () => {
      const part2027 = txAmount - mixedAmtVal;
      const maxFor2026 = Math.max(0, txAmount - allocated2027);
      if (mixedAmtVal <= 0) {
        mixedPreview.className = 'ops-b26-modal-preview is-err';
        mixedPreview.textContent = 'Nhập số tiền Booking 2026 lớn hơn 0 và nhỏ hơn tổng sao kê.';
        return;
      }
      if (mixedAmtVal >= txAmount) {
        mixedPreview.className = 'ops-b26-modal-preview is-err';
        mixedPreview.textContent = `Số tiền 2026 phải nhỏ hơn tổng sao kê (${formatVnd(txAmount)}). Nếu toàn bộ là 2026, hãy chọn Thuần 100%.`;
        return;
      }
      if (allocated2027 > 0 && mixedAmtVal > maxFor2026) {
        mixedPreview.className = 'ops-b26-modal-preview is-err';
        mixedPreview.textContent = `Vượt trần cho phép: đã phân bổ 2027 là ${formatVnd(allocated2027)}, phần 2026 tối đa chỉ còn ${formatVnd(maxFor2026)}.`;
        return;
      }
      mixedPreview.className = 'ops-b26-modal-preview';
      mixedPreview.textContent = `Phần 2026: ${formatVnd(mixedAmtVal)} | Phần 2027 còn phân bổ = ${formatVnd(txAmount)} - ${formatVnd(mixedAmtVal)} = ${formatVnd(part2027)}`;
    };
    bindVndMoneyInput(mixedInp, {
      allowEmpty: true,
      errorEl: mixedErrEl,
      onValidChange: (val, { isEmpty }) => {
        mixedAmtVal = !isEmpty && Number.isFinite(val) && val > 0 ? val : 0;
        updateMixedPreview();
      },
      onError: () => {
        mixedAmtVal = 0;
        updateMixedPreview();
      }
    });

    const refField = el(doc, 'label', 'ops-field');
    refField.appendChild(el(doc, 'span', 'ops-label', 'Mã đơn cũ / Chứng từ tham chiếu'));
    const refInp = doc.createElement('input');
    refInp.type = 'text';
    refInp.className = 'ops-input';
    refInp.placeholder = 'VD: HD2026-089 / TIMESBK2026-102';
    refInp.value = curState.orderRef;
    refInp.setAttribute('data-field', 'b26-order-ref');
    refField.appendChild(refInp);

    const noteField = el(doc, 'label', 'ops-field');
    noteField.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú'));
    const noteArea = doc.createElement('textarea');
    noteArea.className = 'ops-textarea';
    noteArea.rows = 2;
    noteArea.placeholder = 'Ghi chú đối chiếu chứng từ 2026 (nếu có)';
    noteArea.value = curState.note;
    noteArea.setAttribute('data-field', 'b26-note');
    noteField.appendChild(noteArea);

    const reasonField = el(doc, 'label', 'ops-field');
    reasonField.appendChild(el(doc, 'span', 'ops-label', 'Lý do bỏ đánh dấu / thay đổi *'));
    const reasonInp = doc.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'ops-input';
    reasonInp.placeholder = 'VD: Nhầm giao dịch đơn 2027, chuyển lại Chờ đối soát';
    reasonInp.setAttribute('data-field', 'b26-reason');
    reasonField.appendChild(reasonInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.setAttribute('data-b26-modal-error', 'true');

    const conflictBox = el(doc, 'div', 'ops-alert ops-alert-red');
    conflictBox.hidden = true;
    conflictBox.setAttribute('data-b26-conflict-box', 'true');

    const syncModeVisibility = () => {
      pureCheckRow.hidden = selectedMode !== 'PURE_2026';
      mixedWrap.hidden = selectedMode !== 'MIXED_2026_2027';
      refField.hidden = selectedMode === 'NONE_2027';
      noteField.hidden = selectedMode === 'NONE_2027';
      const needsReason = curState.isBooking2026 && (selectedMode === 'NONE_2027' || selectedMode !== curState.classification);
      reasonField.hidden = !needsReason;
      if (selectedMode === 'MIXED_2026_2027') updateMixedPreview();
    };
    for (const rInp of radioInputs) {
      rInp.addEventListener('change', () => {
        if (!rInp.checked) return;
        selectedMode = rInp.value;
        if (selectedMode === 'PURE_2026' && !has2027Voucher) {
          pureConfirmed = true;
          pureCheckbox.checked = true;
        }
        errBox.hidden = true;
        conflictBox.hidden = true;
        syncModeVisibility();
      });
    }
    syncModeVisibility();

    const actRow = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lưu phân loại Booking 2026');
    submitBtn.type = 'submit';
    submitBtn.setAttribute('data-action', 'submit-booking-2026');
    actRow.append(cancelBtn, submitBtn);

    form.append(
      infoBox,
      ...(pureLockWarn ? [pureLockWarn] : []),
      radioWrap,
      pureCheckRow,
      mixedWrap,
      refField,
      noteField,
      reasonField,
      errBox,
      conflictBox,
      actRow
    );

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      conflictBox.hidden = true;

      if (selectedMode === 'PURE_2026') {
        if (has2027Voucher) {
          errBox.textContent = 'Giao dịch đã có phiếu / phân bổ 2027 nên không thể chuyển sang Thuần 100% Booking 2026.';
          errBox.hidden = false;
          return;
        }
        if (!pureCheckbox.checked) {
          errBox.textContent = 'Vui lòng tick ô xác nhận 100% giao dịch thuộc Booking 2026.';
          errBox.hidden = false;
          return;
        }
      }
      if (selectedMode === 'MIXED_2026_2027') {
        if (mixedAmtVal <= 0 || mixedAmtVal >= txAmount) {
          errBox.textContent = `Số tiền Booking 2026 phải > 0 và < tổng sao kê (${formatVnd(txAmount)}).`;
          errBox.hidden = false;
          return;
        }
        if (allocated2027 > 0 && mixedAmtVal > txAmount - allocated2027) {
          errBox.textContent = `Phần Booking 2026 không được vượt ${formatVnd(txAmount - allocated2027)} (do đã phân bổ 2027: ${formatVnd(allocated2027)}).`;
          errBox.hidden = false;
          return;
        }
      }
      const reducingExisting = curState.isBooking2026
        && selectedMode === 'MIXED_2026_2027'
        && mixedAmtVal < curState.booking2026AmountVnd;
      const reasonVal = reasonInp.value.trim();
      if ((selectedMode === 'NONE_2027' || (curState.isBooking2026 && selectedMode !== curState.classification) || reducingExisting) && reasonVal.length < 3) {
        reasonField.hidden = false;
        errBox.textContent = 'Vui lòng nhập lý do bỏ đánh dấu hoặc điều chỉnh (tối thiểu 3 ký tự).';
        errBox.hidden = false;
        return;
      }

      if (!ctx.client || typeof ctx.client.classifyBooking2026 !== 'function') {
        errBox.textContent = 'Chưa kết nối API phân loại Booking 2026 (classifyBooking2026).';
        errBox.hidden = false;
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang lưu...';
      try {
        const payload = {
          txId: row.txId,
          mode: selectedMode,
          ...(selectedMode === 'MIXED_2026_2027' ? { booking2026AmountVnd: mixedAmtVal } : {}),
          ...(selectedMode !== 'NONE_2027' ? { orderRef: refInp.value.trim(), note: noteArea.value.trim() } : {}),
          ...(reasonVal ? { reason: reasonVal } : {}),
          expectedVersion: curState.version,
          dataEnv: activeEnv
        };
        const res = await ctx.client.classifyBooking2026(payload);
        const nextTxPatch = res?.transaction && typeof res.transaction === 'object'
          ? res.transaction
          : {
              booking2026Classification: selectedMode,
              isBooking2026: selectedMode !== 'NONE_2027',
              isPureBooking2026: selectedMode === 'PURE_2026',
              isMixedBooking2026: selectedMode === 'MIXED_2026_2027',
              booking2026AmountVnd: selectedMode === 'PURE_2026' ? txAmount : (selectedMode === 'MIXED_2026_2027' ? mixedAmtVal : 0),
              allocatable2027Vnd: selectedMode === 'PURE_2026' ? 0 : (selectedMode === 'MIXED_2026_2027' ? Math.max(0, txAmount - mixedAmtVal) : txAmount),
              booking2026OrderRef: selectedMode === 'NONE_2027' ? '' : refInp.value.trim(),
              booking2026Note: selectedMode === 'NONE_2027' ? '' : noteArea.value.trim(),
              booking2026Reason: reasonVal,
              booking2026Version: Number(res?.booking2026Version ?? (curState.version + 1)),
              booking2026SyncState: String(res?.booking2026SyncState || 'SHEET_GATE_OFF')
            };
        syncLocalBooking2026Tx(row.txId, nextTxPatch);
        const syncLbl = (BOOKING_2026_SYNC_STATE_META[nextTxPatch.booking2026SyncState] || BOOKING_2026_SYNC_STATE_META.SHEET_GATE_OFF).label;
        closeModal();
        const modeMsg = selectedMode === 'PURE_2026'
          ? 'Đã chuyển giao dịch sang Đối soát 2026 (Thuần 100%).'
          : (selectedMode === 'MIXED_2026_2027'
              ? `Đã tách Booking 2026 (${formatVnd(mixedAmtVal)}); phần 2027 (${formatVnd(txAmount - mixedAmtVal)}) vẫn ở Chờ đối soát.`
              : 'Đã bỏ đánh dấu và trả giao dịch về Chờ đối soát 2027.');
        toast(`${modeMsg} Trạng thái Sheet: ${syncLbl}.`, 'success');
        if (typeof onAfterSave === 'function') onAfterSave(nextTxPatch);
        await loadAllData();
        if (!destroyed && thuchiTab === 'RECONCILE_2027') await loadServerPaginatedReconcile(serverPageState.page);
        if (!destroyed) render();
      } catch (err) {
        const status = Number(err?.status || err?.statusCode || 0);
        const errCode = String(err?.code || err?.error || err?.payload?.errorCode || '').toUpperCase();
        const msg = String(err?.message || 'Lỗi máy chủ');
        if (status === 409 && (errCode === 'BOOKING_2026_CONFLICT' || /BOOKING_2026_CONFLICT/i.test(msg))) {
          syncLocalBooking2026Tx(row.txId, { booking2026SyncState: 'CONFLICT_PENDING_VERIFY' });
          conflictBox.replaceChildren(
            el(doc, 'div', '', 'Xung đột dữ liệu (409 — Chờ xác minh): giao dịch vừa được sửa trên Google Sheet hoặc bởi phiên khác. Dữ liệu được giữ nguyên trạng thái Chờ xác minh để tránh ghi đè.'),
            (() => {
              const refreshRow = el(doc, 'div', 'ops-fin-inline-flex');
              refreshRow.style.marginTop = '8px';
              const rfBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Làm mới dữ liệu');
              rfBtn.type = 'button';
              rfBtn.setAttribute('data-action', 'refresh-after-b26-conflict');
              rfBtn.addEventListener('click', async () => {
                closeModal();
                await loadAllData();
                if (!destroyed && thuchiTab === 'RECONCILE_2027') await loadServerPaginatedReconcile(serverPageState.page);
                if (!destroyed) render();
              });
              refreshRow.appendChild(rfBtn);
              return refreshRow;
            })()
          );
          conflictBox.hidden = false;
        } else {
          errBox.textContent = msg;
          errBox.hidden = false;
        }
        submitBtn.disabled = false;
        submitBtn.textContent = 'Lưu phân loại Booking 2026';
      }
    });

    modal.append(head, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  function buildBooking2026Panel() {
    const wrap = el(doc, 'div', 'ops-b26-wrap');
    wrap.setAttribute('data-booking-2026-panel', 'true');
    if (!canViewBooking2026) return wrap;

    const head = el(doc, 'div', 'ops-b26-head');
    const headLeft = el(doc, 'div', 'ops-fin-inline-flex');
    headLeft.style.flexWrap = 'wrap';
    headLeft.style.gap = '8px';
    headLeft.appendChild(el(doc, 'h2', 'ops-b26-title', 'Đối soát 2026'));
    if (!canEditBooking2026) {
      const roNote = el(
        doc,
        'span',
        'ops-b26-readonly',
        'Chỉ Lan Anh (KTTH) được phân loại hoặc bỏ đánh dấu Booking 2026'
      );
      roNote.setAttribute('data-booking-2026-readonly-note', 'true');
      headLeft.appendChild(roNote);
    }

    const headRight = el(doc, 'div', 'ops-fin-inline-flex');
    headRight.style.flexWrap = 'wrap';
    headRight.style.gap = '8px';

    const refreshBtn = el(
      doc,
      'button',
      'ops-btn ops-btn-outline ops-btn-sm',
      booking2026State.loading ? 'Đang tải...' : 'Làm mới'
    );
    refreshBtn.type = 'button';
    refreshBtn.disabled = booking2026State.loading;
    refreshBtn.setAttribute('data-action', 'refresh-booking-2026');
    refreshBtn.addEventListener('click', () => loadBooking2026Data());

    const allItems = Array.isArray(booking2026State.items) ? booking2026State.items : [];
    const qB26 = booking2026State.search.trim().toLowerCase();
    const filteredItems = allItems.filter((item) => {
      const st = resolveBooking2026State(item);
      if (booking2026State.monthFilter) {
        const ym = String(item?.txDate || item?.createdAt || '').slice(0, 7);
        if (ym !== booking2026State.monthFilter) return false;
      }
      if (booking2026State.sourceFilter !== 'ALL' && resolveUiFundAccountGroup(item) !== booking2026State.sourceFilter) {
        return false;
      }
      if (booking2026State.directionFilter !== 'ALL') {
        const dir = normalizeDirection(item?.direction, st.amount);
        if (dir !== booking2026State.directionFilter) return false;
      }
      if (booking2026State.modeFilter !== 'ALL' && st.classification !== booking2026State.modeFilter) {
        return false;
      }
      if (qB26) {
        const hay = `${st.orderRef} ${item?.gdCode || ''} ${item?.txRef || ''} ${item?.txId || ''} ${item?.bankPayerName || ''} ${item?.partyName || ''} ${st.note} ${item?.description || ''}`.toLowerCase();
        if (!hay.includes(qB26)) return false;
      }
      return true;
    });

    const exportBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xuất danh sách 2026');
    exportBtn.type = 'button';
    exportBtn.disabled = filteredItems.length === 0;
    exportBtn.setAttribute('data-action', 'export-booking-2026');
    exportBtn.addEventListener('click', () => {
      if (!filteredItems.length) return;
      const spec = buildBooking2026XlsxSpec(filteredItems);
      const bytes = buildOpsWorkbookXlsx({
        sheets: [{
          name: spec.sheetName,
          columns: spec.columns,
          rows: spec.rows,
          summaryTopRow: spec.summaryTopRow
        }],
        canViewFinancialColumns: true,
        canViewActualPaid: canSeeActualPaid
      });
      triggerXlsxDownload(bytes, `TimesTravel_DoiSoat2026_${todayIso().replace(/-/g, '')}.xlsx`);
      toast(`Đã xuất danh sách 2026 (${filteredItems.length} dòng).`, 'success');
    });

    headRight.append(refreshBtn, exportBtn);
    head.append(headLeft, headRight);
    wrap.appendChild(head);

    if (booking2026State.error) {
      wrap.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', booking2026State.error));
    }

    // KPI Cards
    const summary = booking2026State.summary || computeBooking2026Summary(allItems);
    const kpiGrid = el(doc, 'div', 'ops-b26-kpis');
    kpiGrid.setAttribute('data-booking-2026-kpis', 'true');
    const addKpi = (lbl, val, cls = '', key = '') => {
      const card = el(doc, 'div', 'ops-b26-kpi');
      if (key) card.setAttribute('data-b26-kpi', key);
      card.append(
        el(doc, 'span', 'ops-b26-kpi-lbl', lbl),
        el(doc, 'strong', `ops-b26-kpi-val${cls ? ` ${cls}` : ''}`, val)
      );
      kpiGrid.appendChild(card);
    };
    addKpi('Tổng thu 2026', formatVnd(summary.totalInVnd), 'is-in', 'total-in');
    addKpi('Tổng chi 2026', formatVnd(summary.totalOutVnd), 'is-out', 'total-out');
    addKpi('Ròng 2026', formatVnd(summary.netVnd, { showPlus: summary.netVnd > 0 }), 'is-net', 'net');
    addKpi('Giao dịch thuần / hỗn hợp', `${summary.pureCount} thuần / ${summary.mixedCount} hỗn hợp`, '', 'counts');
    wrap.appendChild(kpiGrid);

    // Bank-continuity note
    const continuity = el(doc, 'div', 'ops-fin-mint-note');
    continuity.setAttribute('data-booking-2026-continuity-note', 'true');
    continuity.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Bảo toàn sao kê 2027 (không tạo PT/PC/hoa hồng 2027 cho phần 2026)'),
      el(
        doc,
        'div',
        'ops-fin-mint-note-desc',
        `Sao kê 2027 vẫn giữ nguyên 100% dòng tiền thực để khớp số dư tài khoản (Thu sao kê bảo toàn: ${formatVnd(summary.bankPreservedTotalInVnd)} · Chi sao kê bảo toàn: ${formatVnd(summary.bankPreservedTotalOutVnd)}). Không tạo phiếu PT/PC/hoa hồng 2027 cho phần Booking 2026.`
      )
    );
    wrap.appendChild(continuity);

    // Filters bar
    const fBar = el(doc, 'div', 'ops-b26-filters');
    fBar.setAttribute('data-booking-2026-filters', 'true');

    const moSel = doc.createElement('select');
    moSel.className = 'ops-select';
    moSel.setAttribute('aria-label', 'Lọc tháng Booking 2026');
    moSel.setAttribute('data-b26-filter', 'month');
    const b26Months = new Set([todayIso().slice(0, 7)]);
    if (booking2026State.monthFilter) b26Months.add(booking2026State.monthFilter);
    for (const it of allItems) {
      const ym = String(it?.txDate || it?.createdAt || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) b26Months.add(ym);
    }
    const moAll = doc.createElement('option');
    moAll.value = '';
    moAll.textContent = 'Tất cả tháng';
    moSel.appendChild(moAll);
    for (const ym of Array.from(b26Months).sort((a, b) => b.localeCompare(a))) {
      const [y, m] = ym.split('-');
      const o = doc.createElement('option');
      o.value = ym;
      o.textContent = `Tháng ${m}/${y}`;
      if (booking2026State.monthFilter === ym) o.selected = true;
      moSel.appendChild(o);
    }
    moSel.addEventListener('change', () => {
      booking2026State.monthFilter = moSel.value;
      pageStates.BOOKING_2026.resetVisibleLimit();
      render();
    });

    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-select';
    srcSel.setAttribute('aria-label', 'Lọc tài khoản nguồn');
    srcSel.setAttribute('data-b26-filter', 'source');
    populateGroupedAccountSelect(doc, srcSel, {
      selectedValue: booking2026State.sourceFilter,
      includeAll: true,
      includeOffset: false
    });
    srcSel.addEventListener('change', () => {
      booking2026State.sourceFilter = srcSel.value;
      pageStates.BOOKING_2026.resetVisibleLimit();
      render();
    });

    const dirSel = doc.createElement('select');
    dirSel.className = 'ops-select';
    dirSel.setAttribute('aria-label', 'Lọc chiều thu chi');
    dirSel.setAttribute('data-b26-filter', 'direction');
    [
      { value: 'ALL', label: 'Tất cả chiều' },
      { value: 'IN', label: 'Thu' },
      { value: 'OUT', label: 'Chi' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (booking2026State.directionFilter === opt.value) o.selected = true;
      dirSel.appendChild(o);
    });
    dirSel.addEventListener('change', () => {
      booking2026State.directionFilter = dirSel.value;
      pageStates.BOOKING_2026.resetVisibleLimit();
      render();
    });

    const modeSel = doc.createElement('select');
    modeSel.className = 'ops-select';
    modeSel.setAttribute('aria-label', 'Lọc loại Booking 2026');
    modeSel.setAttribute('data-b26-filter', 'mode');
    [
      { value: 'ALL', label: 'Tất cả loại' },
      { value: 'PURE_2026', label: 'Thuần 2026' },
      { value: 'MIXED_2026_2027', label: 'Hỗn hợp' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (booking2026State.modeFilter === opt.value) o.selected = true;
      modeSel.appendChild(o);
    });
    modeSel.addEventListener('change', () => {
      booking2026State.modeFilter = modeSel.value;
      pageStates.BOOKING_2026.resetVisibleLimit();
      render();
    });

    const sInp = doc.createElement('input');
    sInp.type = 'search';
    sInp.className = 'ops-input';
    sInp.value = booking2026State.search;
    sInp.placeholder = 'Tìm mã đơn cũ, bút toán, đối tác, ghi chú...';
    sInp.setAttribute('data-b26-filter', 'search');
    sInp.addEventListener('input', () => {
      booking2026State.search = sInp.value;
      pageStates.BOOKING_2026.resetVisibleLimit();
      render();
    });

    fBar.append(moSel, srcSel, dirSel, modeSel, sInp);
    wrap.appendChild(fBar);

    const sliced = pageStates.BOOKING_2026.slice(filteredItems);
    wrap.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: sliced.totalCount,
        shownCount: sliced.shownCount,
        unitLabel: 'giao dịch',
        pageSize: sliced.pageSize,
        options: RECONCILE_PAGE_SIZE_OPTIONS,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageStates.BOOKING_2026.setPageSize(nextSize);
          render();
        }
      })
    );

    // Desktop Table
    const desktopWrap = el(doc, 'div', 'ops-b26-desktop-only');
    const tblCard = el(doc, 'div', 'ops-vch-table-card');
    const tbl = el(doc, 'table', 'ops-vch-table');
    tbl.setAttribute('data-booking-2026-table', 'true');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    ['GD / Ngày', 'Nguồn & Chiều', 'Loại & Số tiền (VND)', 'Mã đơn cũ / Ghi chú', 'Đồng bộ Sheet', 'Cập nhật bởi / lúc', 'Thao tác'].forEach((h) => {
      hr.appendChild(el(doc, 'th', '', h));
    });
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = doc.createElement('tbody');
    if (!sliced.items.length) {
      const trE = doc.createElement('tr');
      const tdE = el(doc, 'td', 'ops-vch-empty-cell', booking2026State.loading ? 'Đang tải danh sách Booking 2026...' : 'Chưa có giao dịch Booking 2026 nào khớp bộ lọc.');
      tdE.colSpan = 7;
      trE.appendChild(tdE);
      tbody.appendChild(trE);
    } else {
      for (const item of sliced.items) {
        const st = resolveBooking2026State(item);
        const dir = normalizeDirection(item?.direction, st.amount);
        const syncMeta = BOOKING_2026_SYNC_STATE_META[st.syncState] || BOOKING_2026_SYNC_STATE_META.SHEET_GATE_OFF;
        const tr = doc.createElement('tr');
        tr.setAttribute('data-booking-2026-row', item.txId || item.gdCode || '');
        tr.setAttribute('data-b26-classification', st.classification);

        const td1 = doc.createElement('td');
        td1.append(
          el(doc, 'div', 'ops-vch-cell-bold', item.gdCode || item.txRef || item.txId || '—'),
          el(doc, 'div', 'ops-vch-cell-sub', formatDateVi(item.txDate))
        );

        const td2 = doc.createElement('td');
        td2.append(
          createBankSourceBadgeEl(item),
          el(doc, 'div', 'ops-vch-cell-sub', dir === 'OUT' ? 'Chi (Báo Nợ)' : 'Thu (Báo Có)')
        );

        const td3 = doc.createElement('td');
        const split = el(doc, 'div', 'ops-b26-split-grid');
        split.appendChild(
          el(
            doc,
            'span',
            `ops-b26-badge ${st.isPureBooking2026 ? 'is-pure' : 'is-mixed'}`,
            st.isPureBooking2026 ? 'Thuần 2026' : 'Hỗn hợp 2026 + 2027'
          )
        );
        if (st.isMixedBooking2026) {
          split.append(
            el(doc, 'div', '', `Tổng sao kê: ${formatVnd(st.amount)}`),
            el(doc, 'div', '', `Phần 2026: ${formatVnd(st.booking2026AmountVnd)}`),
            el(doc, 'div', '', `Phần 2027: ${formatVnd(st.allocatable2027Vnd)}`)
          );
        } else {
          split.appendChild(el(doc, 'strong', '', formatVnd(st.booking2026AmountVnd)));
        }
        td3.appendChild(split);

        const td4 = doc.createElement('td');
        td4.append(
          el(doc, 'div', 'ops-vch-cell-bold', st.orderRef || '—'),
          el(doc, 'div', 'ops-vch-cell-sub', st.note || item.description || '—')
        );

        const td5 = doc.createElement('td');
        const syncBadge = el(doc, 'span', `ops-b26-badge ${syncMeta.badgeCls}`, syncMeta.label);
        syncBadge.setAttribute('data-b26-sync-state', st.syncState);
        td5.appendChild(syncBadge);

        const td6 = doc.createElement('td');
        td6.append(
          el(doc, 'div', 'ops-vch-cell-bold', st.updatedBy || '—'),
          el(doc, 'div', 'ops-vch-cell-sub', st.updatedAt ? formatDateTimeShortVi(st.updatedAt) : '—')
        );

        const td7 = doc.createElement('td');
        if (canEditBooking2026) {
          const editBtn = createBooking2026ButtonEl(item, { label: 'Sửa / Bỏ đánh dấu' });
          if (editBtn) td7.appendChild(editBtn);
        } else {
          td7.appendChild(el(doc, 'span', 'ops-vch-cell-sub', 'Chỉ xem'));
        }

        tr.append(td1, td2, td3, td4, td5, td6, td7);
        tbody.appendChild(tr);
      }
    }
    tbl.appendChild(tbody);
    tblCard.appendChild(tbl);
    desktopWrap.appendChild(tblCard);
    wrap.appendChild(desktopWrap);

    // Mobile Cards
    const mobWrap = el(doc, 'div', 'ops-b26-mobile-only');
    if (!sliced.items.length) {
      mobWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Chưa có giao dịch Booking 2026 nào khớp bộ lọc.'));
    } else {
      for (const item of sliced.items) {
        const st = resolveBooking2026State(item);
        const dir = normalizeDirection(item?.direction, st.amount);
        const syncMeta = BOOKING_2026_SYNC_STATE_META[st.syncState] || BOOKING_2026_SYNC_STATE_META.SHEET_GATE_OFF;
        const card = el(doc, 'article', 'ops-fin-m-card');
        card.setAttribute('data-booking-2026-card', item.txId || item.gdCode || '');

        const top = el(doc, 'div', 'ops-fin-m-card-top');
        top.style.flexWrap = 'wrap';
        top.style.gap = '6px';
        top.append(
          el(doc, 'span', `ops-b26-badge ${st.isPureBooking2026 ? 'is-pure' : 'is-mixed'}`, st.isPureBooking2026 ? 'Thuần 2026' : 'Hỗn hợp'),
          el(doc, 'strong', 'ops-fin-m-amount', formatVnd(st.booking2026AmountVnd))
        );
        const codeRow = el(doc, 'div', 'ops-fin-m-code-row');
        codeRow.append(
          el(doc, 'strong', 'ops-fin-m-code', item.gdCode || item.txRef || item.txId || 'GD'),
          createBankSourceBadgeEl(item),
          el(doc, 'span', 'ops-help', `${formatDateVi(item.txDate)} · ${dir === 'OUT' ? 'Chi' : 'Thu'}`)
        );
        card.append(top, codeRow);
        if (st.isMixedBooking2026) {
          card.appendChild(
            el(doc, 'div', 'ops-fin-ptc-partial-bar', `Tổng sao kê ${formatVnd(st.amount)} · Phần 2026 ${formatVnd(st.booking2026AmountVnd)} · Phần 2027 ${formatVnd(st.allocatable2027Vnd)}`)
          );
        }
        if (st.orderRef || st.note || item.description) {
          card.appendChild(el(doc, 'div', 'ops-fin-m-meta', `${st.orderRef ? `Đơn cũ: ${st.orderRef}` : ''}${st.orderRef && (st.note || item.description) ? ' · ' : ''}${st.note || item.description || ''}`));
        }
        const foot = el(doc, 'div', 'ops-fin-m-card-foot');
        foot.style.flexWrap = 'wrap';
        foot.style.gap = '6px';
        foot.appendChild(el(doc, 'span', `ops-b26-badge ${syncMeta.badgeCls}`, syncMeta.label));
        if (canEditBooking2026) {
          const editBtn = createBooking2026ButtonEl(item, { label: 'Sửa / Bỏ đánh dấu' });
          if (editBtn) foot.appendChild(editBtn);
        } else {
          foot.appendChild(el(doc, 'span', 'ops-help', 'Chỉ xem'));
        }
        card.appendChild(foot);
        mobWrap.appendChild(card);
      }
    }
    wrap.appendChild(mobWrap);

    if (sliced.isProgressiveAll && sliced.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: sliced.remainingCount,
        batchSize: 100,
        unitLabel: 'giao dịch',
        onLoadMore: () => {
          pageStates.BOOKING_2026.loadMore();
          render();
        }
      });
      if (moreBtn) wrap.appendChild(moreBtn);
    }

    return wrap;
  }

  async function runAutoDrainLoop(initialRemaining = 0) {
    if (!ctx.client || typeof ctx.client.drainPendingLoyalty !== 'function') return;
    let remaining = Math.max(1, Number(initialRemaining) || 1);
    let processed = 0;
    const totalEstimate = remaining;

    drainState = {
      active: true,
      processed: 0,
      remaining,
      totalEstimate,
      lastMessage: 'Đang đồng bộ điểm thưởng CTV theo lô an toàn...'
    };
    render();

    let iter = 0;
    while (!destroyed && iter < MAX_DRAIN_ITERATIONS) {
      iter += 1;
      try {
        const res = await ctx.client.drainPendingLoyalty({});
        const batchDone = Number(res?.processedGroups ?? res?.processed ?? res?.creditedCount ?? 0);
        const rem = Number(res?.remaining ?? res?.remainingLoyaltyGroups ?? 0);
        processed += batchDone > 0 ? batchDone : (rem < remaining ? (remaining - rem) : 0);
        remaining = Math.max(0, rem);

        drainState = {
          active: res?.needsDrain === true || remaining > 0,
          processed,
          remaining,
          totalEstimate: Math.max(totalEstimate, processed + remaining, 1),
          lastMessage: remaining > 0
            ? `Đã đồng bộ ${processed} nhóm CTV, còn ${remaining} nhóm...`
            : `Hoàn tất đồng bộ điểm thưởng CTV (${processed} nhóm đã xử lý).`
        };
        if (!destroyed) render();
        if (remaining === 0 || res?.needsDrain === false) break;
      } catch (err) {
        drainState = {
          ...drainState,
          active: false,
          lastMessage: `Tạm dừng đồng bộ điểm CTV: ${err?.message || 'Lỗi máy chủ'}`
        };
        toast(`Lỗi đồng bộ điểm CTV: ${err?.message || 'Thử lại sau'}`, 'error');
        if (!destroyed) render();
        return;
      }
    }

    drainState.active = false;
    pendingLoyaltyCount = remaining;
    if (!destroyed) {
      toast('Đã hoàn tất tự động đồng bộ toàn bộ điểm thưởng CTV tồn đọng.', 'success');
      render();
    }
  }

  async function handleExportVoucherPdf(v) {
    if (!v?.voucherNo || busy) return;
    if (!isVoucherPdfExportable(v)) {
      toast('Không thể xuất PDF cho phiếu thu chờ (PTC), phiếu chờ xác nhận hoặc phiếu đã hủy.', 'error');
      return;
    }
    if (!ctx.client || typeof ctx.client.getVoucherPdfData !== 'function') {
      toast('Chưa kết nối API xuất phiếu.', 'error');
      return;
    }
    busy = true;
    try {
      const pdfRes = await ctx.client.getVoucherPdfData(v.voucherNo);
      const brandConfig = pdfRes?.brandConfig || ctx.bootstrap?.config?.financeLiveConfig?.brandConfig || {};
      exportOpsVoucherPdf(
        {
          receipt: pdfRes?.receipt || null,
          voucher: pdfRes?.voucher || v,
          order: pdfRes?.order || null,
          companyProfile: pdfRes?.companyProfile || null,
          brand: pdfRes?.brand || null,
          dataEnv: pdfRes?.dataEnv || ctx.bootstrap?.config?.activeDataEnv || ''
        },
        { brandConfig, doc, paperSize: 'A4' }
      );
      toast(`Đã mở bản in phiếu ${v.voucherNo} (chỉ đọc).`, 'success');
    } catch (err) {
      toast(`Không thể xuất phiếu ${v.voucherNo}: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
    }
  }

  function getOrderRemainingReceivable(ord) {
    if (!ord || typeof ord !== 'object') return 0;
    if (ord.remainingReceivable !== undefined && ord.remainingReceivable !== null) {
      return Math.max(0, Math.round(Number(ord.remainingReceivable) || 0));
    }
    const tr = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
    const rp = Math.max(0, Math.round(Number(ord.customerRefundPaid) || 0));
    return Math.max(0, tr - Math.max(0, ar - rp));
  }

  function getPtcRemainingAmount(v) {
    const total = Math.max(0, Math.round(Number(v?.amount) || 0));
    if (v?.remainingAmount !== undefined && v?.remainingAmount !== null) {
      return Math.max(0, Math.round(Number(v.remainingAmount) || 0));
    }
    const alloc = Math.max(0, Math.round(Number(v?.allocatedAmount) || 0));
    return Math.max(0, total - alloc);
  }

  /**
   * Modal: "Chuyển sang đơn hàng" (from PTC pending receipt -> 1 or many existing TIMESBK orders, full or partial).
   * Strictly real Accountant only; supports 409 OVERPAYMENT_CONFIRMATION_REQUIRED confirmation dialog.
   */
  function openConvertPtcToOrderModal(voucher) {
    if (!canMutate || !voucher?.voucherNo) {
      toast('Chế độ Chỉ xem (chỉ Kế toán thực được chuyển phiếu thu chờ sang đơn hàng).', 'warn');
      return;
    }
    if (isOutflowRecordUi(voucher)) {
      toast('Chặn xác nhận: Giao dịch chiều CHI (OUT) tuyệt đối không được chuyển thành Phiếu thu đơn hàng.', 'error');
      return;
    }
    closeModal();

    const ptcRemaining = getPtcRemainingAmount(voucher);
    const ptcTotal = Math.max(0, Math.round(Number(voucher.amount) || 0));
    const ptcAllocated = Math.max(0, ptcTotal - ptcRemaining);
    const eligibleOrders = orders.filter((o) => o && o.orderCode && o.isDeleted !== true && o.status !== 'deleted' && o.status !== 'cancelled');
    const orderByCode = new Map(eligibleOrders.map((o) => [String(o.orderCode).trim().toUpperCase(), o]));

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-convert-ptc-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal ops-fin-ptc-convert-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `Chuyển sang đơn hàng · ${voucher.voucherNo}`);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Chuyển sang đơn hàng · ${voucher.voucherNo}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const infoCard = el(doc, 'div', 'ops-inline-panel');
    infoCard.append(
      el(
        doc,
        'div',
        'ops-fin-m-code-row',
        ''
      )
    );
    const infoLine1 = infoCard.firstChild;
    infoLine1.append(
      el(doc, 'strong', '', voucher.voucherNo),
      el(doc, 'span', 'ops-fin-pill-tag is-peach', `Khả dụng: ${formatVnd(ptcRemaining)}`),
      voucher.linkedBankTxId ? el(doc, 'span', 'ops-fin-pill-tag is-lavender', `GD gốc: ${voucher.linkedBankTxId}`) : el(doc, 'span', 'ops-help', 'Chưa gắn GD sao kê')
    );
    const reasonText = voucher.pendingReason
      ? `Lý do chờ: ${PENDING_REASON_LABELS[voucher.pendingReason] || voucher.pendingReason}`
      : (voucher.reason || 'Phiếu thu chờ gắn vào mã đơn nội bộ TIMESBK tồn tại');
    infoCard.append(
      el(doc, 'div', 'ops-help', ptcAllocated > 0 ? `Tổng phiếu: ${formatVnd(ptcTotal)} · Đã chuyển trước đó: ${formatVnd(ptcAllocated)} · Còn lại: ${formatVnd(ptcRemaining)}` : `Tổng số tiền phiếu chờ: ${formatVnd(ptcTotal)}`),
      el(doc, 'div', 'ops-help', reasonText),
      el(doc, 'div', 'ops-help', 'Chỉ gắn vào mã đơn nội bộ TIMESBK tồn tại trên hệ thống (không tự tạo đơn mới, không ghép theo tên). Hỗ trợ gắn đủ 100%, chia nhiều đơn hoặc phân bổ một phần.')
    );

    // Build initial allocation rows from pre-matched orderCode / suggestedOrderCodes (only existing unlocked orders)
    const rowsState = [];
    const seedCodes = [];
    const primaryCode = String(voucher.orderCode || '').trim().toUpperCase();
    if (primaryCode) seedCodes.push(primaryCode);
    if (Array.isArray(voucher.suggestedOrderCodes)) {
      for (const sc of voucher.suggestedOrderCodes) {
        const clean = String(sc || '').trim().toUpperCase();
        if (clean && !seedCodes.includes(clean)) seedCodes.push(clean);
      }
    }
    let remainingForSeed = ptcRemaining;
    for (const sc of seedCodes) {
      const ord = orderByCode.get(sc);
      if (!ord || ord.isLocked === true) continue;
      const ordRem = getOrderRemainingReceivable(ord);
      const suggestedAmt = remainingForSeed > 0 ? (ordRem > 0 ? Math.min(ordRem, remainingForSeed) : remainingForSeed) : 0;
      if (suggestedAmt > 0) {
        rowsState.push({ orderCode: sc, amount: suggestedAmt, hasError: false });
        remainingForSeed = Math.max(0, remainingForSeed - suggestedAmt);
      }
    }

    const form = el(doc, 'form', 'ops-form-stack');
    form.setAttribute('data-convert-ptc-form', voucher.voucherNo);

    // 3-step Pending Receipt workflow bar (Contract L1)
    const stepsBar = el(doc, 'div', 'ops-inline-panel');
    stepsBar.setAttribute('data-ptc-steps', '3-step');
    stepsBar.append(
      el(doc, 'strong', '', 'Quy trình xử lý Phiếu thu chờ (3 bước): '),
      el(doc, 'span', 'ops-fin-pill-tag is-lavender', '1. Chọn/tìm mã đơn'),
      el(doc, 'span', 'ops-help', ' -> '),
      el(doc, 'span', 'ops-fin-pill-tag is-peach', '2. Xem phân bổ, chênh lệch và còn phải thu'),
      el(doc, 'span', 'ops-help', ' -> '),
      el(doc, 'span', 'ops-fin-pill-tag is-mint', '3. Xác nhận & lập phiếu')
    );
    form.appendChild(stepsBar);

    // Exact TIMESBK lookup bar
    const lookupPanel = el(doc, 'div', 'ops-inline-panel');
    lookupPanel.appendChild(el(doc, 'span', 'ops-label', 'Bước 1 — Chọn/tìm mã đơn nội bộ tồn tại (TIMESBK / TIMESTD / TIMESDVL)'));

    const lookupRow = el(doc, 'div', 'ops-fin-inline-flex');
    lookupRow.style.marginTop = '6px';
    const lookupInp = doc.createElement('input');
    lookupInp.type = 'text';
    lookupInp.className = 'ops-input';
    lookupInp.style.flex = '1';
    lookupInp.placeholder = 'Nhập đúng mã TIMESBK... (VD: TIMESBK0127)';
    lookupInp.setAttribute('data-field', 'ptc-order-lookup');

    const addCodeBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', '+ Thêm mã đơn');
    addCodeBtn.type = 'button';
    addCodeBtn.setAttribute('data-action', 'ptc-add-order');
    lookupRow.append(lookupInp, addCodeBtn);

    const lookupErr = el(doc, 'div', 'ops-fin-vnd-err');
    lookupErr.hidden = true;
    const candWrap = el(doc, 'div', 'ops-fin-chip-wrap');
    lookupPanel.append(lookupRow, lookupErr, candWrap);
    form.appendChild(lookupPanel);

    const allocListWrap = el(doc, 'div', 'ops-form-stack');
    allocListWrap.setAttribute('data-ptc-allocations-list', 'true');
    form.appendChild(el(doc, 'span', 'ops-label', 'Bước 2 — Xem phân bổ, chênh lệch và còn phải thu'));
    form.appendChild(allocListWrap);

    const liveSummary = el(doc, 'div', 'ops-alert ops-alert-blue');
    liveSummary.setAttribute('data-allocation-cap-warning', 'true');
    liveSummary.setAttribute('data-cap-exceeded', 'false');
    liveSummary.style.marginBottom = '0';
    form.appendChild(liveSummary);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú kế toán (tùy chọn)'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    noteInp.placeholder = 'Ghi chú đối soát nội bộ...';
    fNote.appendChild(noteInp);
    form.appendChild(fNote);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    form.appendChild(errBox);

    const overpaymentBox = el(doc, 'div', 'ops-fin-overpayment-box');
    overpaymentBox.hidden = true;
    overpaymentBox.setAttribute('data-overpayment-confirm', 'true');
    form.appendChild(overpaymentBox);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Bước 3: Xác nhận & lập phiếu');
    submitBtn.type = 'submit';
    submitBtn.setAttribute('data-action', 'submit-convert-ptc');
    actions.append(cancelBtn, submitBtn);
    form.appendChild(actions);

    let currentReqId = `ptccnv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    let pendingPayload = null;
    let modalSubmitting = false;

    function refreshSummaryAndButton() {
      const totalAlloc = rowsState.reduce((s, r) => s + (Number.isFinite(r.amount) && r.amount > 0 ? r.amount : 0), 0);
      const afterPtc = ptcRemaining - totalAlloc;
      const anyErr = rowsState.some((r) => r.hasError || !Number.isFinite(r.amount) || r.amount <= 0);
      const isOverCap = afterPtc < 0;
      liveSummary.className = `ops-alert ${isOverCap ? 'ops-alert-red' : 'ops-alert-blue'}`;
      liveSummary.setAttribute('data-cap-exceeded', isOverCap ? 'true' : 'false');
      liveSummary.textContent = isOverCap
        ? `Cảnh báo vượt số tiền nhận (ALLOCATION_EXCEEDS_AMOUNT): Tổng phân bổ (${formatVnd(totalAlloc)}) vượt quá số khả dụng của ${voucher.voucherNo} (${formatVnd(ptcRemaining)}) là ${formatVnd(Math.abs(afterPtc))}. Không được phân bổ vượt số tiền thực nhận.`
        : `Đang phân bổ ${rowsState.length} đơn · Tổng chuyển đợt này: ${formatVnd(totalAlloc)} · Còn lại trên ${voucher.voucherNo} sau chuyển: ${formatVnd(afterPtc)}${afterPtc > 0 ? ' (phân bổ một phần — giữ nguyên PTC gốc)' : ' (đóng đủ 100% PTC)'}.`;
      submitBtn.disabled = modalSubmitting || rowsState.length === 0 || anyErr || totalAlloc <= 0 || isOverCap;
    }

    function addOrderByCode(rawCode) {
      lookupErr.hidden = true;
      overpaymentBox.hidden = true;
      const code = String(rawCode || '').trim().toUpperCase();
      if (!code) {
        lookupErr.textContent = 'Vui lòng nhập mã đơn nội bộ TIMESBK tồn tại.';
        lookupErr.hidden = false;
        return;
      }
      const ord = orderByCode.get(code);
      if (!ord) {
        lookupErr.textContent = `Không tìm thấy mã đơn "${code}" tồn tại trên hệ thống (không tự tạo đơn mới).`;
        lookupErr.hidden = false;
        return;
      }
      if (ord.isLocked === true) {
        lookupErr.textContent = `Đơn ${code} đã khóa bởi Kế toán — không thể phân bổ thêm phiếu thu.`;
        lookupErr.hidden = false;
        return;
      }
      if (rowsState.some((r) => r.orderCode === code)) {
        lookupErr.textContent = `Đơn ${code} đã có trong danh sách phân bổ.`;
        lookupErr.hidden = false;
        return;
      }
      if (rowsState.length >= MAX_ORDERS_PER_CALL) {
        lookupErr.textContent = `Tối đa ${MAX_ORDERS_PER_CALL} đơn trong một lượt chuyển phiếu.`;
        lookupErr.hidden = false;
        return;
      }
      const curUsed = rowsState.reduce((s, r) => s + (Number.isFinite(r.amount) && r.amount > 0 ? r.amount : 0), 0);
      const avail = Math.max(0, ptcRemaining - curUsed);
      const ordRem = getOrderRemainingReceivable(ord);
      const defaultAmt = avail > 0 ? (ordRem > 0 ? Math.min(ordRem, avail) : avail) : (ordRem > 0 ? ordRem : 0);
      rowsState.push({ orderCode: code, amount: defaultAmt, hasError: defaultAmt <= 0 });
      currentReqId = `ptccnv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      lookupInp.value = '';
      renderRows();
      renderCandidates();
    }

    function renderCandidates() {
      candWrap.innerHTML = '';
      const q = lookupInp.value.trim().toUpperCase();
      const picked = new Set(rowsState.map((r) => r.orderCode));
      const matched = eligibleOrders
        .filter((o) => {
          const code = String(o.orderCode || '').toUpperCase();
          if (!code || picked.has(code)) return false;
          if (!q) return true;
          return code.includes(q);
        })
        .slice(0, 8);
      if (!matched.length) {
        candWrap.appendChild(el(doc, 'span', 'ops-help', q ? `Không có mã đơn nào khớp "${q}".` : 'Chưa có đơn khả dụng để chọn.'));
        return;
      }
      for (const o of matched) {
        const rem = getOrderRemainingReceivable(o);
        const btn = el(
          doc,
          'button',
          'ops-pill-btn',
          `${o.orderCode} · ${o.guestRepName || 'Khách'} · Còn thu ${formatVnd(rem)}${o.isLocked ? ' [Khóa]' : ''}`
        );
        btn.type = 'button';
        btn.disabled = o.isLocked === true || rowsState.length >= MAX_ORDERS_PER_CALL;
        btn.addEventListener('click', () => addOrderByCode(o.orderCode));
        candWrap.appendChild(btn);
      }
    }

    function renderRows() {
      allocListWrap.innerHTML = '';
      if (!rowsState.length) {
        allocListWrap.appendChild(el(doc, 'div', 'ops-help', 'Chưa chọn đơn hàng nào. Hãy tra đúng mã TIMESBK phía trên để thêm vào danh sách phân bổ.'));
        refreshSummaryAndButton();
        return;
      }
      rowsState.forEach((item, idx) => {
        const ord = orderByCode.get(item.orderCode) || {};
        const ordRem = getOrderRemainingReceivable(ord);
        const rowCard = el(doc, 'div', 'ops-fin-alloc-row');

        const metaCol = el(doc, 'div', '');
        metaCol.append(
          el(doc, 'strong', '', `${idx + 1}. ${item.orderCode}`),
          el(doc, 'div', 'ops-help', `${ord.guestRepName || 'Khách hàng'} · Còn phải thu: ${formatVnd(ordRem)}`)
        );
        const ovpHint = el(doc, 'div', 'ops-fin-vnd-err', `Vượt Còn phải thu ${formatVnd(Math.max(0, (item.amount || 0) - ordRem))} (sẽ yêu cầu xác nhận thu thừa)`);
        ovpHint.hidden = !(item.amount > ordRem);
        metaCol.appendChild(ovpHint);

        const inpCol = el(doc, 'div', '');
        const amtInp = doc.createElement('input');
        amtInp.type = 'text';
        amtInp.inputMode = 'numeric';
        amtInp.className = 'ops-input';
        amtInp.placeholder = 'Nhập số tiền VND...';
        amtInp.value = item.amount > 0 ? formatVndNumberDots(item.amount) : '';
        const rowErr = el(doc, 'div', 'ops-fin-vnd-err');
        rowErr.hidden = true;
        bindVndMoneyInput(amtInp, {
          allowEmpty: false,
          errorEl: rowErr,
          onValidChange: (val, { isEmpty }) => {
            item.amount = !isEmpty && Number.isFinite(val) ? val : 0;
            item.hasError = isEmpty || !Number.isFinite(val) || val <= 0;
            ovpHint.hidden = !(item.amount > ordRem);
            if (item.amount > ordRem) {
              ovpHint.textContent = `Vượt Còn phải thu ${formatVnd(item.amount - ordRem)} (sẽ yêu cầu xác nhận thu thừa)`;
            }
            overpaymentBox.hidden = true;
            currentReqId = `ptccnv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
            refreshSummaryAndButton();
          },
          onError: () => {
            item.hasError = true;
            refreshSummaryAndButton();
          }
        });
        inpCol.append(amtInp, rowErr);

        const rmBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Bỏ');
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', () => {
          rowsState.splice(idx, 1);
          overpaymentBox.hidden = true;
          currentReqId = `ptccnv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
          renderRows();
          renderCandidates();
        });

        rowCard.append(metaCol, inpCol, rmBtn);
        allocListWrap.appendChild(rowCard);
      });
      refreshSummaryAndButton();
    }

    lookupInp.addEventListener('input', () => {
      lookupErr.hidden = true;
      renderCandidates();
    });
    lookupInp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        addOrderByCode(lookupInp.value);
      }
    });
    addCodeBtn.addEventListener('click', () => addOrderByCode(lookupInp.value));

    async function executeConvert(payloadObj, confirmOverpayment = false) {
      if (modalSubmitting) return;
      modalSubmitting = true;
      errBox.hidden = true;
      overpaymentBox.hidden = true;
      refreshSummaryAndButton();
      try {
        if (typeof ctx.client?.convertPendingReceiptToOrder !== 'function') {
          throw new Error('Chưa kết nối API chuyển phiếu thu chờ sang đơn hàng.');
        }
        const res = await ctx.client.convertPendingReceiptToOrder({
          ...payloadObj,
          confirmOverpayment: Boolean(confirmOverpayment),
          clientRequestId: confirmOverpayment
            ? `ptccnv_ovp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
            : currentReqId
        });
        const createdList = Array.isArray(res?.createdVouchers)
          ? res.createdVouchers
          : (Array.isArray(res?.receiptVouchers)
            ? res.receiptVouchers
            : (res?.receiptVoucher ? [res.receiptVoucher] : []));
        const ptNos = createdList.map((x) => x?.voucherNo || x).filter(Boolean).join(', ');
        toast(
          `Đã chuyển ${voucher.voucherNo} sang ${payloadObj.allocations.length} đơn${ptNos ? ` (${ptNos})` : ''}.`,
          'success'
        );
        closeModal();
        await loadAllData();
      } catch (err) {
        const errCode = err?.code || err?.payload?.error || '';
        if (err?.status === 409 || errCode === 'OVERPAYMENT_CONFIRMATION_REQUIRED') {
          const info = err?.payload || {};
          const oc = info.orderCode || payloadObj.allocations[0]?.orderCode || '';
          const rem = Number(info.remainingReceivable ?? 0);
          const reqAmt = Number(info.requestedAmount ?? 0);
          const excess = Number(info.excessAmount ?? Math.max(0, reqAmt - rem));
          pendingPayload = payloadObj;
          overpaymentBox.innerHTML = '';
          overpaymentBox.append(
            el(doc, 'div', 'ops-fin-overpayment-title', `Cảnh báo thu thừa vượt Còn phải thu (${oc})`),
            el(
              doc,
              'div',
              'ops-fin-overpayment-desc',
              `Đơn ${oc} còn phải thu ${formatVnd(rem)}, số phân bổ là ${formatVnd(reqAmt)} (vượt ${formatVnd(excess)}). Xác nhận lập phiếu thu sẽ tự ghi nhận khoản Cần hoàn khách ${formatVnd(excess)} và không tự đóng đơn thành Hoàn thành.`
            )
          );
          const ovpBtns = el(doc, 'div', 'ops-fin-modal-actions');
          const editBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Quay lại chỉnh số tiền');
          editBtn.type = 'button';
          editBtn.addEventListener('click', () => {
            overpaymentBox.hidden = true;
            pendingPayload = null;
          });
          const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận lập phiếu thu thừa');
          confirmBtn.type = 'button';
          confirmBtn.setAttribute('data-action', 'confirm-overpayment');
          confirmBtn.addEventListener('click', () => {
            if (pendingPayload) executeConvert(pendingPayload, true);
          });
          ovpBtns.append(editBtn, confirmBtn);
          overpaymentBox.appendChild(ovpBtns);
          overpaymentBox.hidden = false;
        } else {
          errBox.textContent = err?.message || 'Không thể chuyển phiếu thu chờ sang đơn hàng.';
          errBox.hidden = false;
        }
      } finally {
        modalSubmitting = false;
        refreshSummaryAndButton();
      }
    }

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (modalSubmitting) return;
      errBox.hidden = true;
      const validAllocs = rowsState
        .filter((r) => r.orderCode && Number.isFinite(r.amount) && r.amount > 0 && !r.hasError)
        .map((r) => ({ orderCode: r.orderCode, amount: Math.round(r.amount) }));
      const sum = validAllocs.reduce((s, a) => s + a.amount, 0);
      if (!validAllocs.length) {
        errBox.textContent = 'Vui lòng chọn ít nhất 1 mã đơn nội bộ tồn tại và nhập số tiền > 0.';
        errBox.hidden = false;
        return;
      }
      if (sum > ptcRemaining) {
        errBox.textContent = `Tổng phân bổ (${formatVnd(sum)}) vượt quá số còn lại của phiếu chờ (${formatVnd(ptcRemaining)}).`;
        errBox.hidden = false;
        return;
      }
      await executeConvert({
        ptcVoucherNo: voucher.voucherNo,
        allocations: validAllocs,
        note: noteInp.value.trim()
      }, false);
    });

    renderRows();
    renderCandidates();

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, infoCard, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  /**
   * Modal: Pilot Bank Movement Simulation (7 scenarios Mục 7.5).
   * STRICTLY rendered & callable ONLY when activeEnv === 'pilot' && strict real Accountant.
   */
  function openPilotSimModal() {
    if (!isPilotStrictAccountant) {
      toast('Chức năng mô phỏng chỉ khả dụng trên môi trường Pilot cho Kế toán thực.', 'warn');
      return;
    }
    closeModal();

    const eligibleOrders = orders.filter((o) => o && o.orderCode && o.isDeleted !== true && o.status !== 'cancelled' && o.isLocked !== true);
    let selectedScenario = PILOT_SIM_SCENARIOS[0].id;
    let selectedOrder1 = eligibleOrders[0]?.orderCode || '';
    let selectedOrder2 = eligibleOrders[1]?.orderCode || eligibleOrders[0]?.orderCode || '';
    let simRunning = false;

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-pilot-sim-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal ops-fin-pilot-sim-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Mô phỏng biến động số dư Pilot (7 ca Mục 7.5)');
    modal.setAttribute('data-pilot-sim-modal', 'true');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Mô phỏng biến động số dư (Pilot · 7 ca Mục 7.5)'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const warnBanner = el(
      doc,
      'div',
      'ops-fin-pilot-sim-banner',
      'MẪU TEST PILOT (PILOT_SIM) — Dữ liệu giả tách biệt hoàn toàn khỏi Live và không dùng tài khoản ngân hàng thật.'
    );

    const form = el(doc, 'form', 'ops-form-stack');
    const scenGrid = el(doc, 'div', 'ops-fin-pilot-sim-grid');

    const orderPickersWrap = el(doc, 'div', 'ops-grid-2');
    const fOrd1 = el(doc, 'label', 'ops-field');
    fOrd1.appendChild(el(doc, 'span', 'ops-label', 'Đơn hàng Pilot thứ 1'));
    const ord1Sel = doc.createElement('select');
    ord1Sel.className = 'ops-select';

    const fOrd2 = el(doc, 'label', 'ops-field');
    fOrd2.appendChild(el(doc, 'span', 'ops-label', 'Đơn hàng Pilot thứ 2 (dùng cho Ca 3 & Ca 4)'));
    const ord2Sel = doc.createElement('select');
    ord2Sel.className = 'ops-select';

    const populateOrderSel = (sel, val) => {
      sel.innerHTML = '';
      if (!eligibleOrders.length) {
        const o = doc.createElement('option');
        o.value = '';
        o.textContent = '-- Chưa có đơn Pilot khả dụng --';
        sel.appendChild(o);
        return;
      }
      for (const ord of eligibleOrders) {
        const o = doc.createElement('option');
        o.value = ord.orderCode;
        o.textContent = `${ord.orderCode} · ${ord.guestRepName || 'Khách'} · Còn thu ${formatVnd(getOrderRemainingReceivable(ord))}`;
        if (ord.orderCode === val) o.selected = true;
        sel.appendChild(o);
      }
    };
    populateOrderSel(ord1Sel, selectedOrder1);
    populateOrderSel(ord2Sel, selectedOrder2);
    ord1Sel.addEventListener('change', () => { selectedOrder1 = ord1Sel.value; });
    ord2Sel.addEventListener('change', () => { selectedOrder2 = ord2Sel.value; });
    fOrd1.appendChild(ord1Sel);
    fOrd2.appendChild(ord2Sel);
    orderPickersWrap.append(fOrd1, fOrd2);

    const syncOrderPickers = () => {
      const meta = PILOT_SIM_SCENARIOS.find((s) => s.id === selectedScenario) || PILOT_SIM_SCENARIOS[0];
      orderPickersWrap.hidden = meta.needsOrders === 0;
      fOrd2.hidden = meta.needsOrders < 2;
    };

    for (const sc of PILOT_SIM_SCENARIOS) {
      const card = el(doc, 'label', `ops-fin-pilot-sim-card${sc.id === selectedScenario ? ' is-selected' : ''}`);
      card.setAttribute('data-sim-scenario', sc.id);
      const top = el(doc, 'div', 'ops-fin-inline-flex');
      const radio = doc.createElement('input');
      radio.type = 'radio';
      radio.name = 'pilot-sim-scenario';
      radio.value = sc.id;
      radio.checked = sc.id === selectedScenario;
      radio.addEventListener('change', () => {
        selectedScenario = sc.id;
        scenGrid.querySelectorAll('.ops-fin-pilot-sim-card').forEach((n) => {
          n.classList.toggle('is-selected', n.getAttribute('data-sim-scenario') === selectedScenario);
        });
        syncOrderPickers();
      });
      top.append(radio, el(doc, 'strong', '', `${sc.code} · ${sc.label}`));
      card.append(top, el(doc, 'div', 'ops-help', sc.desc));
      scenGrid.appendChild(card);
    }
    syncOrderPickers();

    const resultBox = el(doc, 'div', 'ops-alert ops-alert-blue');
    resultBox.hidden = true;
    resultBox.style.marginBottom = '0';

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    const runBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Chạy mô phỏng Pilot');
    runBtn.type = 'submit';
    runBtn.setAttribute('data-action', 'run-pilot-sim');
    actions.append(closeBtn, runBtn);

    form.append(scenGrid, orderPickersWrap, resultBox, errBox, actions);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (simRunning) return;
      errBox.hidden = true;
      resultBox.hidden = true;
      const meta = PILOT_SIM_SCENARIOS.find((s) => s.id === selectedScenario) || PILOT_SIM_SCENARIOS[0];
      const orderCodes = [];
      if (meta.needsOrders >= 1 && selectedOrder1) orderCodes.push(selectedOrder1);
      if (meta.needsOrders >= 2 && selectedOrder2 && selectedOrder2 !== selectedOrder1) orderCodes.push(selectedOrder2);

      simRunning = true;
      runBtn.disabled = true;
      runBtn.textContent = 'Đang chạy mô phỏng...';
      try {
        if (typeof ctx.client?.simulatePilotBankMovement !== 'function') {
          throw new Error('Chưa kết nối API mô phỏng biến động số dư Pilot.');
        }
        const res = await ctx.client.simulatePilotBankMovement({
          scenario: selectedScenario,
          orderCodes
        });
        const ptCnt = Number(res?.createdPtCount ?? res?.createdVouchers?.length ?? res?.autoAllocatedCount ?? 0);
        const ptcCnt = Number(res?.createdPtcCount ?? res?.pendingVouchers?.length ?? 0);
        const dupCnt = Number(res?.skippedDuplicates?.length ?? res?.skippedCount ?? 0);
        const summaryMsg = `${meta.code} (${meta.label}) hoàn tất: +${ptCnt} Phiếu thu (PT), +${ptcCnt} Phiếu thu chờ (PTC), ${dupCnt} bỏ qua trùng.`;
        resultBox.textContent = summaryMsg;
        resultBox.hidden = false;
        toast(summaryMsg, 'success');
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Mô phỏng biến động số dư Pilot thất bại.';
        errBox.hidden = false;
      } finally {
        simRunning = false;
        runBtn.disabled = false;
        runBtn.textContent = 'Chạy mô phỏng Pilot';
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, warnBanner, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  /**
   * Modal: "+ Tạo phiếu" (PTC / PT / PC / CQ) — strictly Accountant only.
   * Separates Nhóm nghiệp vụ (businessCategory) from Nguồn-Đích tiền (accountGroup),
   * and supports non-booking vouchers (Quỹ/NCC + Chi phí công ty) & Customer Refund.
   */
  function openCreateVoucherModal(prefill = {}) {
    if (!canMutate) {
      toast('Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu).', 'warn');
      return;
    }
    closeModal();

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-create-voucher-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Tạo phiếu Thu / Chi / Chuyển quỹ');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', prefill.title || 'Tạo phiếu tài chính mới'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    form.setAttribute('data-create-voucher-modal', 'true');

    // Type selector: PTC / PT / PC / CQ
    const typeGrid = el(doc, 'div', 'ops-grid-2');
    const fType = el(doc, 'label', 'ops-field');
    fType.appendChild(el(doc, 'span', 'ops-label', 'Loại chứng từ *'));
    const typeSel = doc.createElement('select');
    typeSel.className = 'ops-select';
    [
      { v: 'PTC', t: 'Phiếu thu chờ (PTC — chưa cộng Thực thu)' },
      { v: 'PT', t: 'Phiếu thu xác nhận (PT)' },
      { v: 'PC', t: 'Phiếu chi xác nhận (PC)' },
      { v: 'CQ', t: 'Chuyển quỹ nội bộ / Hoàn ứng (CQ)' }
    ].forEach((o) => {
      const opt = doc.createElement('option');
      opt.value = o.v;
      opt.textContent = o.t;
      if ((prefill.voucherType || 'PTC') === o.v) opt.selected = true;
      typeSel.appendChild(opt);
    });
    fType.appendChild(typeSel);

    const fDate = el(doc, 'label', 'ops-field');
    fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày chứng từ'));
    const dateInp = doc.createElement('input');
    dateInp.type = 'date';
    dateInp.className = 'ops-input';
    dateInp.value = prefill.voucherDate || todayIso();
    fDate.appendChild(dateInp);
    typeGrid.append(fType, fDate);
    form.appendChild(typeGrid);

    // STRICT SEPARATION: Nhóm nghiệp vụ vs Nguồn-Đích tiền
    const sepGrid = el(doc, 'div', 'ops-grid-2');
    const fCat = el(doc, 'label', 'ops-field');
    fCat.appendChild(el(doc, 'span', 'ops-label', 'Nhóm nghiệp vụ (tách riêng nguồn tiền) *'));
    const catSel = doc.createElement('select');
    catSel.className = 'ops-select';
    catSel.setAttribute('data-field', 'businessCategory');
    fCat.appendChild(catSel);

    const fAccGrp = el(doc, 'label', 'ops-field');
    const accGrpLbl = el(doc, 'span', 'ops-label', 'Nguồn / Đích tiền *');
    fAccGrp.appendChild(accGrpLbl);
    const accGrpSel = doc.createElement('select');
    accGrpSel.className = 'ops-select';
    accGrpSel.setAttribute('data-field', 'accountGroup');
    populateGroupedAccountSelect(doc, accGrpSel, {
      selectedValue: prefill.accountGroup || 'COMPANY_BANK',
      includeAll: false,
      includeOffset: true
    });
    fAccGrp.appendChild(accGrpSel);
    sepGrid.append(fCat, fAccGrp);
    form.appendChild(sepGrid);

    // Second account selector for CQ (toAccountGroup — 4 real sources ONLY)
    const cqToWrap = el(doc, 'label', 'ops-field');
    cqToWrap.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản đích nhận tiền (Chuyển quỹ CQ) *'));
    const toAccGrpSel = doc.createElement('select');
    toAccGrpSel.className = 'ops-select';
    populateGroupedAccountSelect(doc, toAccGrpSel, {
      selectedValue: 'COMPANY_BANK',
      includeAll: false,
      includeOffset: false
    });
    cqToWrap.appendChild(toAccGrpSel);
    form.appendChild(cqToWrap);

    // Non-booking toggle + OrderCode / Fund-Supplier selector
    const scopeRow = el(doc, 'div', 'ops-grid-2');
    const fOrd = el(doc, 'label', 'ops-field');
    fOrd.appendChild(el(doc, 'span', 'ops-label', 'Mã đơn nội bộ (để trống nếu ngoài booking)'));
    const ordInp = doc.createElement('input');
    ordInp.type = 'text';
    ordInp.className = 'ops-input';
    ordInp.value = String(prefill.orderCode || '');
    ordInp.placeholder = 'VD: TIMESBK0126 hoặc để trống';
    fOrd.appendChild(ordInp);

    const fFund = el(doc, 'label', 'ops-field');
    fFund.appendChild(el(doc, 'span', 'ops-label', 'Quỹ / NCC / Cột Tình trạng (ngoài booking)'));
    const fundInp = doc.createElement('input');
    fundInp.type = 'text';
    fundInp.className = 'ops-input';
    fundInp.value = String(prefill.fundLabel || '');
    fundInp.placeholder = 'VD: AG 2027, Công nợ Giám đốc, Marketing...';
    fFund.appendChild(fundInp);
    scopeRow.append(fOrd, fFund);
    form.appendChild(scopeRow);

    // 30 Mục Thu/Chi direction-filtered selector (Mục 23.1)
    const fCat30 = el(doc, 'label', 'ops-field');
    fCat30.appendChild(el(doc, 'span', 'ops-label', 'Mục Thu/Chi chuẩn 2027 (30 mục — tự lọc theo chiều Báo Có/Báo Nợ)'));
    const cat30Sel = doc.createElement('select');
    cat30Sel.className = 'ops-select';
    cat30Sel.setAttribute('data-field', 'category30');
    const cat30Warn = el(doc, 'div', 'ops-alert ops-alert-red');
    cat30Warn.hidden = true;
    cat30Warn.setAttribute('data-direction-mismatch-warning', 'true');
    cat30Warn.style.marginBottom = '0';
    fCat30.append(cat30Sel, cat30Warn);
    form.appendChild(fCat30);

    // Amount + Counterparty (unified dot-separator VND input via bindVndMoneyInput)
    const amtGrid = el(doc, 'div', 'ops-grid-2');
    const fAmt = el(doc, 'label', 'ops-field');
    fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'text';
    amtInp.inputMode = 'numeric';
    amtInp.className = 'ops-input';
    amtInp.value = prefill.amount ? formatVndNumberDots(prefill.amount) : '';
    amtInp.placeholder = 'VD: 3.600.000';
    const amtErrEl = el(doc, 'div', 'ops-fin-vnd-err');
    amtErrEl.hidden = true;
    bindVndMoneyInput(amtInp, { allowEmpty: false, errorEl: amtErrEl });
    fAmt.append(amtInp, amtErrEl);

    const fParty = el(doc, 'label', 'ops-field');
    fParty.appendChild(el(doc, 'span', 'ops-label', 'Đối tượng (Khách / NCC / Nhân sự) *'));
    const partyInp = doc.createElement('input');
    partyInp.type = 'text';
    partyInp.className = 'ops-input';
    partyInp.value = String(prefill.partyName || '');
    partyInp.placeholder = 'Tên khách hàng, nhà cung cấp hoặc nhân sự';
    fParty.appendChild(partyInp);
    amtGrid.append(fAmt, fParty);
    form.appendChild(amtGrid);

    // Optional link to bank statement GDxxxx (anti double-count)
    const fLinkGd = el(doc, 'label', 'ops-field');
    fLinkGd.appendChild(el(doc, 'span', 'ops-label', 'Liên kết giao dịch sao kê GD (chống đếm trùng, tùy chọn)'));
    const gdSel = doc.createElement('select');
    gdSel.className = 'ops-select';
    const noGdOpt = doc.createElement('option');
    noGdOpt.value = '';
    noGdOpt.textContent = '-- Không liên kết sao kê sẵn có --';
    gdSel.appendChild(noGdOpt);
    for (const tx of transactions.filter((t) => t.remainingAmount > 0)) {
      const o = doc.createElement('option');
      o.value = tx.txId;
      o.textContent = `${tx.gdCode || tx.txRef} · ${formatVnd(tx.remainingAmount)} · ${tx.description.slice(0, 40)}`;
      gdSel.appendChild(o);
    }
    fLinkGd.appendChild(gdSel);
    form.appendChild(fLinkGd);

    // Reason
    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Nội dung / Diễn giải *'));
    const reasonInp = doc.createElement('textarea');
    reasonInp.className = 'ops-textarea';
    reasonInp.rows = 2;
    reasonInp.value = String(prefill.reason || '');
    reasonInp.placeholder = 'Ghi rõ nội dung thu / chi / chuyển quỹ...';
    fReason.appendChild(reasonInp);
    form.appendChild(fReason);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    form.appendChild(errBox);

    const overpaymentBox = el(doc, 'div', 'ops-fin-overpayment-box');
    overpaymentBox.hidden = true;
    overpaymentBox.setAttribute('data-overpayment-confirm', 'true');
    form.appendChild(overpaymentBox);

    const ptcDupGuardBox = el(doc, 'div', 'ops-fin-overpayment-box');
    ptcDupGuardBox.hidden = true;
    ptcDupGuardBox.setAttribute('data-ptc-duplicate-guard', 'true');
    form.appendChild(ptcDupGuardBox);

    function syncCategoriesByType() {
      const t = typeSel.value;
      const list = BUSINESS_CATEGORIES_BY_TYPE[t] || BUSINESS_CATEGORIES_BY_TYPE.PT;
      catSel.innerHTML = '';
      for (const item of list) {
        const o = doc.createElement('option');
        o.value = item.value;
        o.textContent = item.label;
        if (prefill.businessCategory && prefill.businessCategory === item.value) o.selected = true;
        catSel.appendChild(o);
      }
      const dirFor30 = t === 'PC' ? 'OUT' : (t === 'CQ' ? 'ALL' : 'IN');
      const allowed30 = filterCategories30ByDirection(dirFor30);
      cat30Sel.innerHTML = '';
      const blank30 = doc.createElement('option');
      blank30.value = '';
      blank30.textContent = `-- Chọn Mục Thu/Chi (${dirFor30 === 'IN' ? 'Báo Có / Thu' : (dirFor30 === 'OUT' ? 'Báo Nợ / Chi' : 'Nội bộ')}) --`;
      cat30Sel.appendChild(blank30);
      for (const c30 of allowed30) {
        const o = doc.createElement('option');
        o.value = c30.id;
        o.textContent = `${c30.label} (${c30.directions.join('/')})`;
        if (prefill.category30 && prefill.category30 === c30.id) o.selected = true;
        cat30Sel.appendChild(o);
      }
      cat30Warn.hidden = true;
      const isCq = t === 'CQ';
      cqToWrap.hidden = !isCq;
      accGrpLbl.textContent = isCq ? 'Tài khoản nguồn xuất tiền *' : 'Nguồn / Đích tiền *';
    }
    syncCategoriesByType();
    typeSel.addEventListener('change', syncCategoriesByType);
    cat30Sel.addEventListener('change', () => {
      const dirFor30 = typeSel.value === 'PC' ? 'OUT' : (typeSel.value === 'CQ' ? '' : 'IN');
      const check = validateCategory30DirectionUi(cat30Sel.value, dirFor30);
      cat30Warn.hidden = check.ok;
      if (!check.ok) cat30Warn.textContent = check.warningText;
    });

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lưu chứng từ');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);
    form.appendChild(actions);

    let pendingCreatePayload = null;
    let createReqId = `vreq_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    async function executeCreateVoucher(payloadObj, confirmOverpayment = false, extraOpts = {}) {
      saveBtn.disabled = true;
      errBox.hidden = true;
      overpaymentBox.hidden = true;
      ptcDupGuardBox.hidden = true;
      const isIndep = extraOpts?.confirmIndependentInstallment === true;
      const indepReason = String(extraOpts?.independentInstallmentReason || '').trim();
      try {
        if (payloadObj.voucherType === 'CQ') {
          if (typeof ctx.client.createFundTransfer !== 'function') {
            throw new Error('Chưa hỗ trợ API chuyển quỹ nội bộ (CQ).');
          }
          await ctx.client.createFundTransfer(payloadObj);
          toast('Đã lập chứng từ Chuyển quỹ nội bộ (CQ — không đếm trùng doanh thu/chi phí).', 'success');
        } else {
          await ctx.client.createVoucher({
            ...payloadObj,
            confirmOverpayment: Boolean(confirmOverpayment),
            ...(isIndep
              ? {
                  confirmIndependentInstallment: true,
                  independentInstallmentReason: indepReason,
                  reason: indepReason
                    ? `${payloadObj.reason || ''} [Xác nhận đợt thu độc lập: ${indepReason}]`.trim()
                    : payloadObj.reason
                }
              : {}),
            clientRequestId: isIndep
              ? `vreq_ind_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
              : (confirmOverpayment
                ? `vreq_ovp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
                : createReqId)
          });
          toast(`Đã tạo chứng từ ${payloadObj.voucherType} thành công.`, 'success');
        }
        closeModal();
        await loadAllData();
      } catch (err) {
        const errCode = String(err?.code || err?.payload?.error || '').trim().toUpperCase();
        if (payloadObj.voucherType === 'PT' && errCode === 'PENDING_PTC_DUPLICATE_GUARD') {
          const info = err?.payload || {};
          const ptcNos = extractPendingPtcNosFromPayload(info);
          const primaryPtcNo = ptcNos[0] || '';
          const ptcText = ptcNos.length > 0 ? ptcNos.join(', ') : 'PTC đang chờ xác nhận';
          const oc = info.orderCode || payloadObj.orderCode || '';
          pendingCreatePayload = payloadObj;

          ptcDupGuardBox.innerHTML = '';
          ptcDupGuardBox.append(
            el(doc, 'div', 'ops-fin-overpayment-title', `Cảnh báo trùng Phiếu thu chờ (${ptcText})`),
            el(
              doc,
              'div',
              'ops-fin-overpayment-desc',
              `Đơn ${oc} đang có phiếu thu chờ ${ptcText} trùng số tiền ${formatVnd(payloadObj.amount)}. Nên xác nhận chuyển đổi từ ${primaryPtcNo || 'PTC'} sang đơn hàng để tránh cấp đúp phiếu thu. Chỉ lập PT mới nếu đây là đợt thu độc lập khác.`
            )
          );

          const indepWrap = el(doc, 'div', 'ops-form-stack');
          indepWrap.style.marginTop = '8px';
          const chkLbl = el(doc, 'label', 'ops-fin-inline-flex');
          chkLbl.style.cursor = 'pointer';
          const indepChk = doc.createElement('input');
          indepChk.type = 'checkbox';
          indepChk.setAttribute('data-field', 'confirm-independent-installment');
          chkLbl.append(
            indepChk,
            el(doc, 'span', '', `Tôi xác nhận đây là đợt thu độc lập khác (không trùng ${ptcText})`)
          );

          const indepReasonInp = doc.createElement('input');
          indepReasonInp.type = 'text';
          indepReasonInp.className = 'ops-input';
          indepReasonInp.placeholder = 'Nhập lý do xác nhận đợt thu độc lập (bắt buộc)...';
          indepReasonInp.setAttribute('data-field', 'independent-installment-reason');
          indepReasonInp.disabled = true;

          const indepErr = el(doc, 'div', 'ops-fin-vnd-err');
          indepErr.hidden = true;
          indepWrap.append(chkLbl, indepReasonInp, indepErr);
          ptcDupGuardBox.appendChild(indepWrap);

          const guardBtns = el(doc, 'div', 'ops-fin-modal-actions');
          guardBtns.style.marginTop = '8px';

          const convertBtn = el(
            doc,
            'button',
            'ops-btn ops-fin-btn-terracotta ops-btn-sm',
            primaryPtcNo ? `Chuyển từ ${primaryPtcNo} sang đơn hàng` : 'Chuyển từ PTC sang đơn hàng'
          );
          convertBtn.type = 'button';
          convertBtn.setAttribute('data-action', 'switch-to-convert-ptc');
          convertBtn.addEventListener('click', () => {
            const matched = primaryPtcNo
              ? vouchers.find((x) => String(x?.voucherNo || '').trim().toUpperCase() === primaryPtcNo)
              : null;
            if (matched) {
              openConvertPtcToOrderModal(matched);
            } else if (primaryPtcNo) {
              openConvertPtcToOrderModal({
                voucherNo: primaryPtcNo,
                voucherType: 'PTC',
                orderCode: oc,
                amount: payloadObj.amount,
                remainingAmount: payloadObj.amount
              });
            } else {
              closeModal();
              thuchiTab = 'PTC';
              render();
            }
          });

          const confirmIndepBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận lập đợt thu độc lập');
          confirmIndepBtn.type = 'button';
          confirmIndepBtn.disabled = true;
          confirmIndepBtn.setAttribute('data-action', 'confirm-independent-installment');

          indepChk.addEventListener('change', () => {
            indepReasonInp.disabled = !indepChk.checked;
            confirmIndepBtn.disabled = !indepChk.checked;
            indepErr.hidden = true;
            if (indepChk.checked) indepReasonInp.focus();
          });

          confirmIndepBtn.addEventListener('click', () => {
            const reasonVal = indepReasonInp.value.trim();
            if (!indepChk.checked || reasonVal.length < 3) {
              indepErr.textContent = 'Vui lòng tích xác nhận và nhập lý do đợt thu độc lập (tối thiểu 3 ký tự).';
              indepErr.hidden = false;
              indepReasonInp.focus();
              return;
            }
            if (pendingCreatePayload) {
              executeCreateVoucher(pendingCreatePayload, false, {
                confirmIndependentInstallment: true,
                independentInstallmentReason: reasonVal
              });
            }
          });

          const dismissBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng cảnh báo');
          dismissBtn.type = 'button';
          dismissBtn.addEventListener('click', () => {
            ptcDupGuardBox.hidden = true;
            pendingCreatePayload = null;
          });

          guardBtns.append(dismissBtn, convertBtn, confirmIndepBtn);
          ptcDupGuardBox.appendChild(guardBtns);
          ptcDupGuardBox.hidden = false;
        } else if (payloadObj.voucherType === 'PT' && (errCode === 'OVERPAYMENT_CONFIRMATION_REQUIRED' || (err?.status === 409 && !errCode))) {
          const info = err?.payload || {};
          const oc = info.orderCode || payloadObj.orderCode || '';
          const rem = Number(info.remainingReceivable ?? 0);
          const reqAmt = Number(info.requestedAmount ?? payloadObj.amount);
          const excess = Number(info.excessAmount ?? Math.max(0, reqAmt - rem));
          pendingCreatePayload = payloadObj;
          overpaymentBox.innerHTML = '';
          overpaymentBox.append(
            el(doc, 'div', 'ops-fin-overpayment-title', `Cảnh báo thu thừa vượt Còn phải thu (${oc})`),
            el(
              doc,
              'div',
              'ops-fin-overpayment-desc',
              `Đơn ${oc} còn phải thu ${formatVnd(rem)}, nhưng số tiền lập phiếu là ${formatVnd(reqAmt)} (vượt ${formatVnd(excess)}). Xác nhận sẽ tự ghi nhận Cần hoàn khách ${formatVnd(excess)} và không tự đóng đơn thành Hoàn thành.`
            )
          );
          const ovpBtns = el(doc, 'div', 'ops-fin-modal-actions');
          const backBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Quay lại chỉnh số tiền');
          backBtn.type = 'button';
          backBtn.addEventListener('click', () => {
            overpaymentBox.hidden = true;
            pendingCreatePayload = null;
          });
          const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận lập phiếu thu thừa');
          confirmBtn.type = 'button';
          confirmBtn.setAttribute('data-action', 'confirm-overpayment');
          confirmBtn.addEventListener('click', () => {
            if (pendingCreatePayload) executeCreateVoucher(pendingCreatePayload, true);
          });
          ovpBtns.append(backBtn, confirmBtn);
          overpaymentBox.appendChild(ovpBtns);
          overpaymentBox.hidden = false;
        } else {
          errBox.textContent = err?.message || 'Không thể lưu chứng từ.';
          errBox.hidden = false;
        }
        saveBtn.disabled = false;
      }
    }

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      overpaymentBox.hidden = true;
      ptcDupGuardBox.hidden = true;
      const vt = typeSel.value;
      const parsedAmt = parseStrictVndInput(amtInp.value, { allowEmpty: false });
      if (!parsedAmt.ok) {
        errBox.textContent = parsedAmt.message || 'Định dạng số tiền VND không hợp lệ.';
        errBox.hidden = false;
        return;
      }
      const amount = parsedAmt.value;
      const partyName = partyInp.value.trim();
      const reason = reasonInp.value.trim();
      const orderCode = ordInp.value.trim().toUpperCase();
      const fundLabel = fundInp.value.trim();
      const businessCategory = catSel.value;
      const category30 = cat30Sel.value;
      const accountGroup = accGrpSel.value;

      if (vt !== 'CQ' && category30) {
        const dirCheck = validateCategory30DirectionUi(category30, vt === 'PC' ? 'OUT' : 'IN');
        if (!dirCheck.ok) {
          cat30Warn.textContent = dirCheck.warningText;
          cat30Warn.hidden = false;
          errBox.textContent = dirCheck.warningText;
          errBox.hidden = false;
          return;
        }
      }

      if (!Number.isFinite(amount) || amount <= 0) {
        errBox.textContent = 'Vui lòng nhập số tiền dương hợp lệ.';
        errBox.hidden = false;
        return;
      }
      if (!partyName || !reason) {
        errBox.textContent = 'Vui lòng nhập đầy đủ Đối tượng và Nội dung diễn giải.';
        errBox.hidden = false;
        return;
      }

      if (vt === 'CQ') {
        await executeCreateVoucher({
          voucherType: 'CQ',
          businessCategory,
          category30: category30 || 'CHUYEN_TIEN_NOI_BO',
          fromAccountGroup: accountGroup,
          toAccountGroup: toAccGrpSel.value,
          amount,
          voucherDate: dateInp.value || todayIso(),
          partyName,
          reason,
          bankTxId: gdSel.value || '',
          linkedTxId: gdSel.value || ''
        }, false);
      } else {
        const isOpex = businessCategory.startsWith('OPEX_') && !orderCode;
        await executeCreateVoucher({
          voucherType: vt,
          ...(vt === 'PT' ? { requireBankProof: true } : {}),
          voucherScope: isOpex ? 'operating_expense' : 'order_payment',
          opexGroup: isOpex ? businessCategory : '',
          businessCategory,
          category30,
          accountGroup,
          orderCode,
          fundLabel,
          statusColumnLabel: fundLabel,
          bankTxId: gdSel.value || '',
          linkedTxId: gdSel.value || '',
          amount,
          voucherDate: dateInp.value || todayIso(),
          partyName,
          payerName: (vt === 'PT' || vt === 'PTC') ? partyName : '',
          receiverName: vt === 'PC' ? partyName : '',
          paymentMethod: accountGroup === 'CASH' ? 'cash' : (accountGroup === 'SUPPLIER_FUND_OFFSET' ? 'supplier_fund' : 'bank_transfer'),
          reason
        }, false);
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  function openApproveOutsidePcModal(v, decision = 'approve') {
    if (!canApprovePaymentVoucher) {
      toast('Chỉ Founder mới có quyền duyệt hoặc từ chối phiếu chi nội bộ.', 'warn');
      return;
    }
    const isReject = decision === 'reject';
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-outside-approval-backdrop');
    backdrop.setAttribute('data-outside-pc-approval-modal', 'true');
    backdrop.setAttribute('data-decision', isReject ? 'reject' : 'approve');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', isReject ? 'Từ chối duyệt Phiếu chi nội bộ' : 'Duyệt chi Phiếu chi nội bộ');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(
      doc,
      'h3',
      'ops-modal-title',
      isReject ? `Từ chối duyệt ${v.voucherNo || 'PC'}` : `Duyệt chi ${v.voucherNo || 'PC'}`
    ));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    form.appendChild(el(
      doc,
      'div',
      'ops-alert ops-alert-amber',
      `Mã phiếu: ${v.voucherNo || 'PC'} · Số tiền: ${formatVnd(v.amount)} · Đối tượng: ${v.partyName || v.receiverName || '—'} · Nội dung: ${v.reason || '—'}`
    ));

    const noteField = el(doc, 'label', 'ops-field');
    noteField.appendChild(el(
      doc,
      'span',
      'ops-label',
      isReject ? 'Lý do từ chối duyệt *' : 'Ghi chú duyệt chi (tùy chọn)'
    ));
    const noteInp = doc.createElement('textarea');
    noteInp.className = 'ops-textarea';
    noteInp.rows = 2;
    noteInp.setAttribute('data-field', 'approvalNote');
    noteInp.placeholder = isReject ? 'Nhập lý do từ chối duyệt phiếu chi...' : 'Ghi chú cho Kế toán thanh toán Phương Linh (nếu có)...';
    noteField.appendChild(noteInp);
    form.appendChild(noteField);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    form.appendChild(errBox);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const submitBtn = el(
      doc,
      'button',
      `ops-btn ${isReject ? 'ops-btn-danger-soft' : 'ops-fin-btn-terracotta'} ops-btn-sm`,
      isReject ? 'Xác nhận từ chối' : 'Xác nhận duyệt chi'
    );
    submitBtn.type = 'submit';
    submitBtn.setAttribute('data-action', isReject ? 'confirm-reject-outside-pc' : 'confirm-approve-outside-pc');
    actions.append(cancelBtn, submitBtn);
    form.appendChild(actions);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const note = String(noteInp.value || '').trim();
      if (isReject && note.length < 3) {
        errBox.textContent = 'Vui lòng nhập lý do từ chối duyệt (tối thiểu 3 ký tự).';
        errBox.hidden = false;
        return;
      }
      if (!ctx.client || typeof ctx.client.approvePaymentVoucher !== 'function') {
        errBox.textContent = 'Chưa kết nối API duyệt phiếu chi (approvePaymentVoucher).';
        errBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        await ctx.client.approvePaymentVoucher({
          voucherNo: v.voucherNo,
          decision: isReject ? 'reject' : 'approve',
          approvalNote: note,
          note
        });
        toast(
          isReject ? `Đã từ chối duyệt phiếu chi ${v.voucherNo}.` : `Đã duyệt chi ${v.voucherNo} (chuyển Chờ thanh toán cho NV007).`,
          'success'
        );
        closeModal();
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể cập nhật trạng thái duyệt phiếu chi.';
        errBox.hidden = false;
        submitBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  function openDisburseApprovedPcModal(v) {
    if (!canDisburseApprovedPayment) {
      toast('Chỉ Kế toán thanh toán Phương Linh (NV007) mới có quyền xác nhận đã chuyển tiền và tải UNC.', 'warn');
      return;
    }
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-disburse-pc-backdrop');
    backdrop.setAttribute('data-disburse-pc-modal', 'true');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Xác nhận đã chuyển tiền và tải UNC');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Xác nhận đã chuyển + UNC · ${v.voucherNo || 'PC'}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    form.appendChild(el(
      doc,
      'div',
      'ops-alert ops-alert-amber',
      `Phiếu ${v.voucherNo || 'PC'} (${formatVnd(v.amount)} · ${v.partyName || v.receiverName || '—'}) đã được Founder duyệt. Lưu xác nhận sẽ chuyển sang "Đã chuyển – chờ sao kê" (chưa cộng Thực chi cho đến khi khớp sao kê Nợ ngân hàng).`
    ));

    const refField = el(doc, 'label', 'ops-field');
    refField.appendChild(el(doc, 'span', 'ops-label', 'Mã UNC / Số tham chiếu giao dịch *'));
    const refInp = doc.createElement('input');
    refInp.type = 'text';
    refInp.className = 'ops-input';
    refInp.setAttribute('data-field', 'uncRef');
    refInp.placeholder = 'VD: UNC-20270105-01 hoặc mã FT ngân hàng';
    refField.appendChild(refInp);
    form.appendChild(refField);

    const noteField = el(doc, 'label', 'ops-field');
    noteField.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú chuyển tiền / Tên tệp UNC (tùy chọn)'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    noteInp.setAttribute('data-field', 'transferNote');
    noteInp.placeholder = 'VD: Đã chuyển từ TK Công ty, đính kèm UNC';
    noteField.appendChild(noteInp);
    form.appendChild(noteField);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    form.appendChild(errBox);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận đã chuyển + UNC');
    submitBtn.type = 'submit';
    submitBtn.setAttribute('data-action', 'confirm-mark-pc-transferred');
    actions.append(cancelBtn, submitBtn);
    form.appendChild(actions);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const uncRef = String(refInp.value || '').trim();
      const note = String(noteInp.value || '').trim();
      if (!uncRef) {
        errBox.textContent = 'Vui lòng nhập Mã UNC hoặc số tham chiếu chuyển khoản.';
        errBox.hidden = false;
        return;
      }
      if (!ctx.client || typeof ctx.client.markPcTransferred !== 'function') {
        errBox.textContent = 'Chưa kết nối API xác nhận chuyển tiền (markPcTransferred).';
        errBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        await ctx.client.markPcTransferred({
          voucherNo: v.voucherNo,
          uncRef,
          note
        });
        toast(`Đã ghi nhận ${v.voucherNo} chuyển sang trạng thái Đã chuyển – chờ sao kê.`, 'success');
        closeModal();
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể xác nhận chuyển tiền cho phiếu chi.';
        errBox.hidden = false;
        submitBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  function openConfirmGatedReversalModal(alloc) {
    if (!canMutate) return;
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-reversal-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Đảo phân bổ giao dịch');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Xác nhận đảo phân bổ (Confirm-Gated Reversal)'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const summary = el(doc, 'div', 'ops-alert ops-alert-amber');
    summary.style.marginBottom = '0';
    summary.textContent = `Đơn ${alloc.orderCode} · Mã phân bổ ${alloc.allocationId || alloc.id} · Số tiền ${formatVnd(alloc.amount)} (${alloc.direction === 'OUT' ? 'Chi' : 'Thu'}).`;

    const form = el(doc, 'form', 'ops-form-stack');
    let selectedMode = 'KEEP_GRACE_24H';
    const modeOptions = [
      {
        value: 'KEEP_GRACE_24H',
        title: 'KEEP_GRACE_24H — Giữ điểm tạm 24 giờ chờ kiểm tra',
        desc: 'Không trừ điểm CTV ngay, tránh hạ hạng oan nếu đảo nhầm giao dịch.'
      },
      {
        value: 'REVERSE_NOW',
        title: 'REVERSE_NOW — Thu hồi điểm ngay lập tức',
        desc: 'Thu hồi ngay lập tức số điểm thưởng đã cộng cho đơn này trên sổ điểm CTV.'
      }
    ];

    const radioGroup = el(doc, 'div', 'ops-form-stack');
    for (const opt of modeOptions) {
      const card = el(doc, 'label', 'ops-inline-panel');
      card.style.cursor = 'pointer';
      const topLine = el(doc, 'div', 'ops-fin-inline-flex');
      const radio = doc.createElement('input');
      radio.type = 'radio';
      radio.name = 'ops-reversal-mode';
      radio.value = opt.value;
      radio.checked = opt.value === selectedMode;
      radio.addEventListener('change', () => { selectedMode = opt.value; });
      topLine.append(radio, el(doc, 'strong', '', opt.title));
      card.append(topLine, el(doc, 'span', 'ops-help', opt.desc));
      radioGroup.appendChild(card);
    }

    const reasonField = el(doc, 'label', 'ops-field');
    reasonField.appendChild(el(doc, 'span', 'ops-label', 'Lý do đảo phân bổ (bắt buộc) *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 3;
    reasonInput.placeholder = 'VD: Khách chuyển nhầm mã đơn, cần tách lại...';
    reasonField.appendChild(reasonInput);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const btnRow = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận đảo phân bổ');
    confirmBtn.type = 'submit';
    btnRow.append(cancelBtn, confirmBtn);

    form.append(radioGroup, reasonField, errBox, btnRow);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const reason = reasonInput.value.trim();
      if (reason.length < 3) {
        errBox.textContent = 'Vui lòng nhập rõ lý do đảo phân bổ (tối thiểu 3 ký tự).';
        errBox.hidden = false;
        return;
      }
      confirmBtn.disabled = true;
      try {
        await ctx.client.reverseAllocation({
          allocationId: alloc.allocationId || alloc.id,
          reversalMode: selectedMode,
          reason
        });
        toast(`Đã đảo phân bổ đơn ${alloc.orderCode} (${selectedMode}).`, 'success');
        closeModal();
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể đảo phân bổ.';
        errBox.hidden = false;
        confirmBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, summary, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  function openResolveGraceModal(ord, defaultDecision = 'REVERSE_NOW') {
    if (!canMutate) return;
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-grace-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Xử lý cảnh báo 24h · ${ord.orderCode}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    const fDec = el(doc, 'label', 'ops-field');
    fDec.appendChild(el(doc, 'span', 'ops-label', 'Quyết định xử lý điểm CTV *'));
    const decSel = doc.createElement('select');
    decSel.className = 'ops-select';
    [
      { value: 'REVERSE_NOW', label: 'REVERSE_NOW — Thu hồi điểm thưởng ngay lập tức' },
      { value: 'KEEP_CREDITED', label: 'KEEP_CREDITED — Xác nhận giữ nguyên điểm đã cộng' }
    ].forEach((o) => {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (o.value === defaultDecision) opt.selected = true;
      decSel.appendChild(opt);
    });
    fDec.appendChild(decSel);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Lý do quyết định (bắt buộc) *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 3;
    fReason.appendChild(reasonInput);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const btnRow = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận xử lý');
    saveBtn.type = 'submit';
    btnRow.append(cancelBtn, saveBtn);

    form.append(fDec, fReason, errBox, btnRow);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const reason = reasonInput.value.trim();
      if (reason.length < 3) {
        errBox.textContent = 'Vui lòng nhập lý do xác nhận (tối thiểu 3 ký tự).';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        await ctx.client.resolveGraceOrder({ orderCode: ord.orderCode, decision: decSel.value, reason });
        toast(`Đã xử lý cảnh báo 24h cho đơn ${ord.orderCode}.`, 'success');
        closeModal();
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể xử lý đơn chờ kiểm tra.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  function buildGraceAlertBanner() {
    if (!graceOrders.length) return null;
    const enriched = graceOrders.map((ord) => ({ ord, info: getGraceDurationInfo(ord) }));
    const overdueList = enriched.filter((x) => x.info.overdue);

    const banner = el(doc, 'section', 'ops-alert ops-alert-red ops-fin-grace-banner');
    banner.setAttribute('role', 'alert');
    banner.style.marginBottom = '0';
    banner.appendChild(el(
      doc,
      'strong',
      '',
      overdueList.length > 0
        ? `CẢNH BÁO ĐỎ: ${overdueList.length} đơn đang REVERSAL_PENDING_REVIEW đã QUÁ HẠN 24 giờ`
        : `Đang có ${graceOrders.length} đơn giữ điểm tạm 24h chờ kiểm tra`
    ));

    const list = el(doc, 'div', 'ops-form-stack');
    list.style.marginTop = '6px';
    for (const { ord, info } of enriched) {
      const row = el(doc, 'div', 'ops-fin-compact-card');
      const top = el(doc, 'div', 'ops-fin-card-top');
      top.append(
        el(doc, 'strong', '', ord.orderCode),
        el(doc, 'span', `ops-fin-badge ${info.overdue ? 'is-red' : 'is-amber'}`, info.label)
      );
      row.appendChild(top);
      if (canMutate) {
        const acts = el(doc, 'div', 'ops-fin-card-actions');
        const revBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Thu hồi điểm ngay');
        revBtn.type = 'button';
        revBtn.addEventListener('click', () => openResolveGraceModal(ord, 'REVERSE_NOW'));
        const keepBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Giữ điểm đã cộng');
        keepBtn.type = 'button';
        keepBtn.addEventListener('click', () => openResolveGraceModal(ord, 'KEEP_CREDITED'));
        acts.append(revBtn, keepBtn);
        row.appendChild(acts);
      }
      list.appendChild(row);
    }
    banner.appendChild(list);
    return banner;
  }

  function buildDrainProgressPanel() {
    if (!drainState.active && !drainState.lastMessage && pendingLoyaltyCount <= 0) return null;
    const box = el(doc, 'section', 'ops-alert ops-alert-blue ops-fin-drain-panel');
    box.style.marginBottom = '0';
    const head = el(doc, 'div', 'ops-fin-card-top');
    const msg = drainState.active
      ? drainState.lastMessage
      : (drainState.lastMessage || `Có ${pendingLoyaltyCount} đơn/nhóm CTV đang chờ đồng bộ điểm thưởng.`);
    head.appendChild(el(doc, 'strong', '', msg));
    if (!drainState.active && pendingLoyaltyCount > 0 && canMutate) {
      const manualDrainBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Đồng bộ điểm CTV ngay');
      manualDrainBtn.type = 'button';
      manualDrainBtn.addEventListener('click', async () => {
        await runAutoDrainLoop(pendingLoyaltyCount);
        await loadAllData();
      });
      head.appendChild(manualDrainBtn);
    }
    box.appendChild(head);
    return box;
  }

  function buildAllocationPanel() {
    const card = el(doc, 'section', 'ops-card ops-fin-alloc-panel');
    const head = el(doc, 'div', 'ops-fin-card-top');
    const titleWrap = el(doc, 'div', '');
    titleWrap.append(
      el(doc, 'h2', 'ops-section-title', 'Phân bổ tiền thực (GD) vào 1–N đơn'),
      el(doc, 'p', 'ops-help', `1 giao dịch GD chia nhiều đơn (tối đa ${MAX_ORDERS_PER_CALL} đơn/lượt) hoặc nhiều giao dịch ghép 1 đơn.`)
    );

    const modeTabs = el(doc, 'div', 'ops-fin-seg-tabs is-compact');
    [
      { key: '1_TO_N', label: '1 GD -> Nhiều đơn' },
      { key: 'N_TO_1', label: 'Nhiều GD -> 1 đơn' }
    ].forEach((m) => {
      const btn = el(doc, 'button', `ops-fin-seg-btn${allocMode === m.key ? ' is-active' : ''}`, m.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        allocMode = m.key;
        render();
      });
      modeTabs.appendChild(btn);
    });
    head.append(titleWrap, modeTabs);
    card.appendChild(head);

    const openTxs = transactions.filter((t) => t.remainingAmount > 0 && !t.isPureBooking2026);
    const unlockedOrders = orders.filter((o) => o && o.status !== 'cancelled' && o.isDeleted !== true);

    if (allocMode === '1_TO_N') {
      const selectedTx = openTxs.find((t) => t.txId === selectedTxId) || null;
      const txField = el(doc, 'label', 'ops-field');
      txField.appendChild(el(doc, 'span', 'ops-label', '1. Chọn giao dịch chưa phân bổ (GD)'));
      const txSel = doc.createElement('select');
      txSel.className = 'ops-select';
      const emptyOpt = doc.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = openTxs.length ? '-- Chọn giao dịch GD --' : 'Không còn tiền chưa phân bổ';
      txSel.appendChild(emptyOpt);

      for (const tx of openTxs) {
        const opt = doc.createElement('option');
        opt.value = tx.txId;
        opt.textContent = `${tx.gdCode || tx.txRef} [${tx.direction}] · Còn ${formatVnd(tx.remainingAmount)} — ${tx.description.slice(0, 42)}`;
        if (tx.txId === selectedTxId) opt.selected = true;
        txSel.appendChild(opt);
      }
      txSel.addEventListener('change', () => {
        selectedTxId = txSel.value;
        oneToNTargets = [];
        render();
      });
      txField.appendChild(txSel);
      card.appendChild(txField);

      if (!selectedTx) {
        card.appendChild(el(doc, 'p', 'ops-help', 'Chọn một giao dịch GD hoặc bấm nút "Phân bổ" trên thẻ CHƯA PHÂN BỔ.'));
        return card;
      }

      const usedAmt = oneToNTargets.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
      const afterAmt = selectedTx.remainingAmount - usedAmt;
      const selB26Badge = createBooking2026BadgeEl(selectedTx);
      const selB26Btn = createBooking2026ButtonEl(selectedTx);
      if (selB26Badge || selB26Btn) {
        const b26Bar = el(doc, 'div', 'ops-fin-inline-flex');
        b26Bar.style.flexWrap = 'wrap';
        b26Bar.style.gap = '6px';
        b26Bar.style.marginTop = '8px';
        if (selB26Badge) b26Bar.appendChild(selB26Badge);
        if (selB26Btn) b26Bar.appendChild(selB26Btn);
        card.appendChild(b26Bar);
      }

      const summaryStrip = el(doc, 'div', `ops-alert ${afterAmt < 0 ? 'ops-alert-red' : 'ops-alert-blue'}`);
      summaryStrip.setAttribute('data-allocation-cap-warning', 'true');
      summaryStrip.setAttribute('data-cap-exceeded', afterAmt < 0 ? 'true' : 'false');
      summaryStrip.style.margin = '10px 0';
      summaryStrip.textContent = afterAmt < 0
        ? `Cảnh báo vượt số tiền nhận (ALLOCATION_EXCEEDS_AMOUNT): ${selectedTx.gdCode || selectedTx.txRef} khả dụng ${formatVnd(selectedTx.remainingAmount)} nhưng đang chia ${formatVnd(usedAmt)} (vượt ${formatVnd(Math.abs(afterAmt))}). Không được phân bổ vượt số tiền thực nhận.`
        : `${selectedTx.gdCode || selectedTx.txRef} · Khả dụng: ${formatVnd(selectedTx.remainingAmount)} · Đang chia: ${formatVnd(usedAmt)} · Còn dư (giữ PTC): ${formatVnd(afterAmt)} (${oneToNTargets.length}/${MAX_ORDERS_PER_CALL} đơn).`;
      card.appendChild(summaryStrip);

      if (canMutate) {
        const pickWrap = el(doc, 'div', 'ops-inline-panel');
        pickWrap.style.marginBottom = '10px';
        pickWrap.appendChild(el(doc, 'div', 'ops-label', `2. Thêm đơn hàng vào lô phân bổ (${oneToNTargets.length}/${MAX_ORDERS_PER_CALL})`));

        const searchInp = doc.createElement('input');
        searchInp.type = 'text';
        searchInp.className = 'ops-input';
        searchInp.value = orderSearch1N;
        searchInp.placeholder = 'Tìm mã đơn (TIMESBK...), tên khách...';
        pickWrap.appendChild(searchInp);

        const candList = el(doc, 'div', 'ops-fin-chip-wrap');
        pickWrap.appendChild(candList);

        const renderCandidates = () => {
          candList.innerHTML = '';
          const q = orderSearch1N.trim().toLowerCase();
          const pickedSet = new Set(oneToNTargets.map((t) => t.orderCode));
          const filtered = unlockedOrders
            .filter((o) => {
              if (!o.orderCode || pickedSet.has(o.orderCode)) return false;
              if (!q) return true;
              return `${o.orderCode} ${o.guestRepName || ''} ${o.primaryServiceName || ''}`.toLowerCase().includes(q);
            })
            .slice(0, 8);
          if (!filtered.length) {
            candList.appendChild(el(doc, 'span', 'ops-help', 'Không tìm thấy đơn phù hợp.'));
            return;
          }
          for (const o of filtered) {
            const due = selectedTx.direction === 'IN'
              ? Math.max(0, (Number(o.totalReceivable) || 0) - (Number(o.actualReceived) || 0))
              : Math.max(0, (Number(o.totalPayable ?? o.totalNet) || 0) - (Number(o.actualPaid) || 0));
            const btn = el(doc, 'button', 'ops-pill-btn', `${o.orderCode} · ${o.guestRepName || 'Khách'} (${formatVnd(due)})`);
            btn.type = 'button';
            btn.disabled = o.isLocked === true || oneToNTargets.length >= MAX_ORDERS_PER_CALL;
            btn.addEventListener('click', () => {
              if (o.isLocked || oneToNTargets.length >= MAX_ORDERS_PER_CALL) return;
              const curUsed = oneToNTargets.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
              const avail = Math.max(0, selectedTx.remainingAmount - curUsed);
              oneToNTargets.push({ orderCode: o.orderCode, amount: due > 0 ? Math.min(due, avail) : avail });
              render();
            });
            candList.appendChild(btn);
          }
        };
        searchInp.addEventListener('input', () => {
          orderSearch1N = searchInp.value;
          renderCandidates();
        });
        renderCandidates();
        card.appendChild(pickWrap);
      }

      let submitBtn1N = null;
      const update1NSummary = () => {
        const curUsed = oneToNTargets.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
        const curAfter = selectedTx.remainingAmount - curUsed;
        const isOverCap = curAfter < 0;
        summaryStrip.className = `ops-alert ${isOverCap ? 'ops-alert-red' : 'ops-alert-blue'}`;
        summaryStrip.setAttribute('data-cap-exceeded', isOverCap ? 'true' : 'false');
        summaryStrip.textContent = isOverCap
          ? `Cảnh báo vượt số tiền nhận (ALLOCATION_EXCEEDS_AMOUNT): ${selectedTx.gdCode || selectedTx.txRef} khả dụng ${formatVnd(selectedTx.remainingAmount)} nhưng đang chia ${formatVnd(curUsed)} (vượt ${formatVnd(Math.abs(curAfter))}). Không được phân bổ vượt số tiền thực nhận.`
          : `${selectedTx.gdCode || selectedTx.txRef} · Khả dụng: ${formatVnd(selectedTx.remainingAmount)} · Đang chia: ${formatVnd(curUsed)} · Còn dư (giữ PTC): ${formatVnd(curAfter)} (${oneToNTargets.length}/${MAX_ORDERS_PER_CALL} đơn).`;
        if (submitBtn1N) {
          const vRows = oneToNTargets.filter((t) => t.orderCode && Number(t.amount) > 0 && !t._hasVndError);
          submitBtn1N.textContent = `Xác nhận phân bổ (${vRows.length} đơn)`;
          submitBtn1N.disabled = busy || vRows.length === 0 || vRows.length > MAX_ORDERS_PER_CALL || isOverCap || oneToNTargets.some((t) => t._hasVndError);
        }
      };

      if (oneToNTargets.length > 0) {
        const list = el(doc, 'div', 'ops-form-stack');
        oneToNTargets.forEach((item, idx) => {
          const row = el(doc, 'div', 'ops-fin-alloc-row');
          row.appendChild(el(doc, 'strong', '', `${idx + 1}. ${item.orderCode}`));
          const inpWrap = el(doc, 'div', '');
          const amtInp = doc.createElement('input');
          amtInp.type = 'text';
          amtInp.className = 'ops-input';
          amtInp.inputMode = 'numeric';
          amtInp.disabled = !canMutate;
          amtInp.value = item.amount > 0 ? formatVndNumberDots(item.amount) : '';
          const rowErr = el(doc, 'div', 'ops-fin-vnd-err');
          rowErr.hidden = true;
          bindVndMoneyInput(amtInp, {
            allowEmpty: true,
            errorEl: rowErr,
            onValidChange: (val, { isEmpty }) => {
              item._hasVndError = false;
              item.amount = !isEmpty && Number.isFinite(val) && val > 0 ? val : 0;
              update1NSummary();
            },
            onError: () => {
              item._hasVndError = true;
              update1NSummary();
            }
          });
          inpWrap.append(amtInp, rowErr);
          row.appendChild(inpWrap);
          if (canMutate) {
            const rmBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Bỏ');
            rmBtn.type = 'button';
            rmBtn.addEventListener('click', () => {
              oneToNTargets.splice(idx, 1);
              render();
            });
            row.appendChild(rmBtn);
          }
          list.appendChild(row);
        });
        card.appendChild(list);
      }

      if (canMutate) {
        const foot = el(doc, 'div', 'ops-fin-modal-actions');
        foot.style.marginTop = '10px';
        submitBtn1N = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận phân bổ (0 đơn)');
        submitBtn1N.type = 'button';
        update1NSummary();
        submitBtn1N.addEventListener('click', async () => {
          const validRows = oneToNTargets.filter((t) => t.orderCode && Number(t.amount) > 0 && !t._hasVndError);
          if (busy || !validRows.length) return;
          busy = true;
          render();
          try {
            const res = await ctx.client.allocatePayments({
              txId: selectedTx.txId,
              allocations: validRows.map((t) => ({ orderCode: t.orderCode, amount: Math.round(Number(t.amount)) }))
            });
            toast(`Đã phân bổ ${selectedTx.gdCode || selectedTx.txRef} vào ${validRows.length} đơn.`, 'success');
            oneToNTargets = [];
            if (res?.needsDrain === true || Number(res?.remainingLoyaltyGroups || 0) > 0) {
              await runAutoDrainLoop(Number(res?.remainingLoyaltyGroups || 1));
            }
            await loadAllData();
          } catch (err) {
            toast(`Phân bổ thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
          } finally {
            busy = false;
            if (!destroyed) render();
          }
        });
        foot.appendChild(submitBtn1N);
        card.appendChild(foot);
      }
    } else {
      // N -> 1 mode
      const ordField = el(doc, 'label', 'ops-field');
      ordField.appendChild(el(doc, 'span', 'ops-label', '1. Chọn đơn hàng cần ghép nhiều giao dịch GD'));
      const ordSel = doc.createElement('select');
      ordSel.className = 'ops-select';
      const emptyOpt = doc.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = '-- Chọn đơn hàng --';
      ordSel.appendChild(emptyOpt);

      for (const o of unlockedOrders) {
        const opt = doc.createElement('option');
        opt.value = o.orderCode;
        const due = Math.max(0, (Number(o.totalReceivable) || 0) - (Number(o.actualReceived) || 0));
        opt.textContent = `${o.orderCode} · ${o.guestRepName || 'Khách'} · Còn thu ${formatVnd(due)}${o.isLocked ? ' [Đã khóa]' : ''}`;
        if (o.orderCode === selectedOrderCodeN1) opt.selected = true;
        if (o.isLocked) opt.disabled = true;
        ordSel.appendChild(opt);
      }
      ordSel.addEventListener('change', () => {
        selectedOrderCodeN1 = ordSel.value;
        nTo1TxAmounts = new Map();
        render();
      });
      ordField.appendChild(ordSel);
      card.appendChild(ordField);

      const targetOrder = unlockedOrders.find((o) => o.orderCode === selectedOrderCodeN1) || null;
      if (!targetOrder) {
        card.appendChild(el(doc, 'p', 'ops-help', 'Chọn một đơn chưa khóa để ghép nhiều giao dịch GD.'));
        return card;
      }

      const listWrap = el(doc, 'div', 'ops-form-stack');
      listWrap.style.marginTop = '10px';
      let n1SummarySpan = null;
      let n1SubmitBtn = null;
      const n1Errors = new Set();

      const getN1Chosen = () => {
        const list = [];
        let sum = 0;
        for (const tx of openTxs) {
          const amt = nTo1TxAmounts.get(tx.txId) || 0;
          if (amt > 0) {
            sum += amt;
            list.push({ tx, amount: amt });
          }
        }
        return { list, sum };
      };

      const syncN1Footer = () => {
        const { list, sum } = getN1Chosen();
        if (n1SummarySpan) n1SummarySpan.textContent = `Đang ghép ${list.length} giao dịch · Tổng: ${formatVnd(sum)}`;
        if (n1SubmitBtn) n1SubmitBtn.disabled = busy || list.length === 0 || n1Errors.size > 0 || targetOrder.isLocked === true;
      };

      for (const tx of openTxs) {
        const assigned = nTo1TxAmounts.get(tx.txId) || 0;
        const row = el(doc, 'div', 'ops-fin-alloc-row');
        const cb = doc.createElement('input');
        cb.type = 'checkbox';
        cb.checked = assigned > 0;
        cb.disabled = !canMutate;
        const info = el(doc, 'div', '');
        info.append(
          el(doc, 'strong', '', `${tx.gdCode || tx.txRef} · Dư ${formatVnd(tx.remainingAmount)}`),
          el(doc, 'div', 'ops-help', `${formatDateVi(tx.txDate)} · ${tx.description}`)
        );
        const txB26Badge = createBooking2026BadgeEl(tx, { compact: true });
        const txB26Btn = createBooking2026ButtonEl(tx);
        if (txB26Badge || txB26Btn) {
          const b26Row = el(doc, 'div', 'ops-fin-inline-flex');
          b26Row.style.flexWrap = 'wrap';
          b26Row.style.gap = '6px';
          b26Row.style.marginTop = '4px';
          if (txB26Badge) b26Row.appendChild(txB26Badge);
          if (txB26Btn) b26Row.appendChild(txB26Btn);
          info.appendChild(b26Row);
        }
        const inpWrap = el(doc, 'div', '');
        const amtInp = doc.createElement('input');
        amtInp.type = 'text';
        amtInp.className = 'ops-input';
        amtInp.inputMode = 'numeric';
        amtInp.disabled = !canMutate;
        amtInp.value = assigned > 0 ? formatVndNumberDots(assigned) : '';
        const rowErr = el(doc, 'div', 'ops-fin-vnd-err');
        rowErr.hidden = true;
        const amtCtrl = bindVndMoneyInput(amtInp, {
          allowEmpty: true,
          errorEl: rowErr,
          onValidChange: (val, { isEmpty }) => {
            n1Errors.delete(tx.txId);
            if (!isEmpty && Number.isFinite(val) && val > 0) {
              const capped = Math.min(val, tx.remainingAmount);
              nTo1TxAmounts.set(tx.txId, capped);
              cb.checked = true;
            } else {
              nTo1TxAmounts.delete(tx.txId);
              cb.checked = false;
            }
            syncN1Footer();
          },
          onError: () => {
            n1Errors.add(tx.txId);
            syncN1Footer();
          }
        });
        cb.addEventListener('change', () => {
          n1Errors.delete(tx.txId);
          if (cb.checked) {
            nTo1TxAmounts.set(tx.txId, tx.remainingAmount);
            amtCtrl.setValue(tx.remainingAmount, { silent: true });
          } else {
            nTo1TxAmounts.delete(tx.txId);
            amtCtrl.setValue('', { silent: true });
          }
          syncN1Footer();
        });
        inpWrap.append(amtInp, rowErr);
        row.append(cb, info, inpWrap);
        listWrap.appendChild(row);
      }
      card.appendChild(listWrap);

      if (canMutate) {
        const foot = el(doc, 'div', 'ops-fin-card-top');
        foot.style.marginTop = '10px';
        n1SummarySpan = el(doc, 'span', 'ops-help', '');
        foot.appendChild(n1SummarySpan);
        n1SubmitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', `Phân bổ vào ${targetOrder.orderCode}`);
        n1SubmitBtn.type = 'button';
        syncN1Footer();
        n1SubmitBtn.addEventListener('click', async () => {
          const { list: chosenTxs } = getN1Chosen();
          if (busy || !chosenTxs.length || n1Errors.size > 0) return;
          busy = true;
          render();
          let anyNeedsDrain = false;
          let maxRem = 0;
          try {
            for (const item of chosenTxs) {
              const res = await ctx.client.allocatePayments({
                txId: item.tx.txId,
                allocations: [{ orderCode: targetOrder.orderCode, amount: item.amount }]
              });
              if (res?.needsDrain === true || Number(res?.remainingLoyaltyGroups || 0) > 0) {
                anyNeedsDrain = true;
                maxRem = Math.max(maxRem, Number(res?.remainingLoyaltyGroups || 1));
              }
            }
            toast(`Đã phân bổ ${chosenTxs.length} giao dịch vào ${targetOrder.orderCode}.`, 'success');
            nTo1TxAmounts = new Map();
            if (anyNeedsDrain) await runAutoDrainLoop(maxRem);
            await loadAllData();
          } catch (err) {
            toast(`Phân bổ lỗi: ${err?.message || 'Lỗi máy chủ'}`, 'error');
            await loadAllData();
          } finally {
            busy = false;
            if (!destroyed) render();
          }
        });
        foot.appendChild(n1SubmitBtn);
        card.appendChild(foot);
      }
    }
    return card;
  }

  function buildReconcile2027StatusStrip(rowCountOverride = null, opts = {}) {
    const effectiveRows = rowCountOverride !== null
      ? Math.max(0, Math.floor(Number(rowCountOverride) || 0))
      : Math.max(reconcile2027RowCount, transactions.length);
    const st = computeReconcile2027BannerState(effectiveRows);
    const extraTabs = Array.isArray(opts?.extraTabs) ? opts.extraTabs : [];
    const hasToolsPanel = extraTabs.length > 0;

    const box = el(doc, 'section', 'ops-card ops-reconcile-2027-strip');
    box.setAttribute('data-reconcile-2027-strip', 'true');
    box.style.margin = '8px 0';
    box.style.padding = '8px 12px';
    box.style.borderLeft = st.warnCapacity80 ? '3px solid #b45309' : '3px solid #0f766e';
    box.style.background = st.warnCapacity80 ? '#fffbeb' : '#f8fafc';

    // Single compact bar row (closed by default on Desktop & iPhone so list starts immediately)
    const compactBar = el(doc, 'div', 'ops-fin-m-card-top');
    compactBar.setAttribute('data-reconcile-2027-compact-bar', 'true');
    compactBar.style.display = 'flex';
    compactBar.style.alignItems = 'center';
    compactBar.style.justifyContent = 'space-between';
    compactBar.style.gap = '8px';
    compactBar.style.flexWrap = 'wrap';

    const leftGroup = el(doc, 'div', 'ops-fin-inline-flex');
    leftGroup.style.display = 'flex';
    leftGroup.style.alignItems = 'center';
    leftGroup.style.gap = '6px';
    leftGroup.style.flexWrap = 'wrap';
    const counterBadge = el(
      doc,
      'span',
      `ops-fin-pill-tag ${st.warnCapacity80 ? 'is-peach' : 'is-mint'}`,
      `${st.counterLabel} (${st.usagePct}%)`
    );
    counterBadge.setAttribute('data-reconcile-2027-counter', String(st.currentRows));
    leftGroup.append(
      el(doc, 'strong', 'ops-fin-m-code', 'Đối soát 2027'),
      counterBadge
    );
    if (st.warnCapacity80) {
      const warnTag = el(doc, 'span', 'ops-fin-pill-tag is-peach', st.warningText);
      warnTag.setAttribute('data-reconcile-2027-warn', 'true');
      leftGroup.appendChild(warnTag);
    }

    const actionsGroup = el(doc, 'div', 'ops-fin-inline-flex');
    actionsGroup.style.display = 'flex';
    actionsGroup.style.alignItems = 'center';
    actionsGroup.style.gap = '6px';
    actionsGroup.style.flexWrap = 'wrap';

    let toolsToggleBtn = null;
    let toolsPanel = null;
    if (hasToolsPanel) {
      toolsToggleBtn = el(
        doc,
        'button',
        `ops-btn ops-btn-outline ops-btn-sm${reconcile2027ToolsOpen ? ' is-active' : ''}`,
        'Nhập sao kê · Đối soát 2027'
      );
      toolsToggleBtn.type = 'button';
      toolsToggleBtn.setAttribute('data-action', 'toggle-reconcile-2027-tools');
      toolsToggleBtn.setAttribute('aria-expanded', reconcile2027ToolsOpen ? 'true' : 'false');
      actionsGroup.appendChild(toolsToggleBtn);
    }

    const guideToggleBtn = el(
      doc,
      'button',
      `ops-btn ops-btn-outline ops-btn-sm${reconcile2027GuideOpen ? ' is-active' : ''}`,
      'Hướng dẫn'
    );
    guideToggleBtn.type = 'button';
    guideToggleBtn.setAttribute('data-action', 'toggle-reconcile-2027-guide');
    guideToggleBtn.setAttribute('aria-expanded', reconcile2027GuideOpen ? 'true' : 'false');
    actionsGroup.appendChild(guideToggleBtn);

    compactBar.append(leftGroup, actionsGroup);
    box.appendChild(compactBar);

    // Collapsible Inline Tools Panel (closed by default: reconcile2027ToolsOpen === false)
    if (hasToolsPanel) {
      toolsPanel = el(doc, 'div', 'ops-reconcile-2027-tools-panel');
      toolsPanel.setAttribute('data-reconcile-2027-tools-panel', 'true');
      toolsPanel.setAttribute('data-open', reconcile2027ToolsOpen ? 'true' : 'false');
      toolsPanel.hidden = !reconcile2027ToolsOpen;
      toolsPanel.style.display = reconcile2027ToolsOpen ? '' : 'none';
      toolsPanel.style.marginTop = '8px';
      toolsPanel.style.paddingTop = '8px';
      toolsPanel.style.borderTop = '1px solid #e2e8f0';

      const utilPills = el(doc, 'div', 'ops-fin-pill-row');
      utilPills.setAttribute('data-reconcile-2027-tool-pills', 'true');
      for (const et of extraTabs) {
        const p = el(doc, 'button', `ops-fin-pill-btn${thuchiTab === et.key ? ' is-active' : ''}`, et.label);
        p.type = 'button';
        p.setAttribute('data-thuchi-tool', et.key);
        p.addEventListener('click', () => {
          thuchiTab = et.key;
          if (et.key === 'RECONCILE_2027' && !serverPageState.loadedOnce) {
            loadServerPaginatedReconcile(1);
          } else {
            render();
          }
        });
        utilPills.appendChild(p);
      }

      const quickBar = el(doc, 'div', 'ops-fin-inline-flex');
      quickBar.style.marginTop = '6px';
      quickBar.style.flexWrap = 'wrap';
      quickBar.style.gap = '6px';
      const quickPreCloseBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Việc cần xử lý trước khóa kỳ');
      quickPreCloseBtn.type = 'button';
      quickPreCloseBtn.setAttribute('data-action', 'jump-pre-close-checklist');
      quickPreCloseBtn.addEventListener('click', () => {
        thuchiTab = 'RECONCILE_2027';
        loadPeriodPreCloseChecklist(preCloseChecklistState.ym);
      });
      const quickOpeningBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Số dư đầu kỳ 2027');
      quickOpeningBtn.type = 'button';
      quickOpeningBtn.setAttribute('data-action', 'quick-open-opening-2027');
      quickOpeningBtn.addEventListener('click', () => openOpeningBalances2027Drawer());
      quickBar.append(quickPreCloseBtn, quickOpeningBtn);

      toolsPanel.append(utilPills, quickBar);
      box.appendChild(toolsPanel);

      toolsToggleBtn.addEventListener('click', () => {
        reconcile2027ToolsOpen = !reconcile2027ToolsOpen;
        toolsPanel.hidden = !reconcile2027ToolsOpen;
        toolsPanel.style.display = reconcile2027ToolsOpen ? '' : 'none';
        toolsPanel.setAttribute('data-open', reconcile2027ToolsOpen ? 'true' : 'false');
        toolsToggleBtn.setAttribute('aria-expanded', reconcile2027ToolsOpen ? 'true' : 'false');
        toolsToggleBtn.classList.toggle('is-active', reconcile2027ToolsOpen);
      });
    }

    // Collapsible Inline Technical Guide Panel (closed by default: reconcile2027GuideOpen === false)
    const guidePanel = el(doc, 'div', 'ops-reconcile-2027-guide-panel');
    guidePanel.setAttribute('data-reconcile-2027-guide-panel', 'true');
    guidePanel.setAttribute('data-open', reconcile2027GuideOpen ? 'true' : 'false');
    guidePanel.hidden = !reconcile2027GuideOpen;
    guidePanel.style.display = reconcile2027GuideOpen ? '' : 'none';
    guidePanel.style.marginTop = '8px';
    guidePanel.style.paddingTop = '8px';
    guidePanel.style.borderTop = '1px solid #e2e8f0';

    const track = el(doc, 'div', '');
    track.style.height = '6px';
    track.style.borderRadius = '999px';
    track.style.background = '#e2e8f0';
    track.style.margin = '4px 0 8px';
    track.style.overflow = 'hidden';
    const fill = el(doc, 'div', '');
    fill.style.height = '100%';
    fill.style.width = `${st.barWidthPct}%`;
    fill.style.background = st.overCapacity ? '#dc2626' : (st.warnCapacity80 ? '#d97706' : '#0f766e');
    track.appendChild(fill);
    guidePanel.appendChild(track);

    const pasteNote = el(
      doc,
      'div',
      'ops-help',
      'Vùng dán sao kê 2027: TK Công ty dán A:J (A2:J5000, không đè cột K); TK Phương Linh dán A:U (A2:U5000, không đè cột V). Hỗ trợ dán vượt dòng 500 tới 5.000 dòng, cảnh báo từ 80% (4.000 dòng); không quét email, không dùng Tourkit, không đổi file 2026.'
    );
    const sourcesGuide = el(doc, 'div', 'ops-help');
    sourcesGuide.setAttribute('data-reconcile-4-sources-guide', 'true');
    sourcesGuide.style.marginTop = '6px';
    sourcesGuide.style.padding = '8px 10px';
    sourcesGuide.style.borderRadius = '8px';
    sourcesGuide.style.background = '#FFFFFF';
    sourcesGuide.style.border = '1px solid #E2E8F0';
    sourcesGuide.append(
      el(
        doc,
        'div',
        '',
        'Hướng dẫn 4 nguồn tiền chuẩn khi dán sao kê: (1) TK Công ty (COMPANY_BANK — duy nhất hỗ trợ VietQR động), (2) TK PL (PL_ACCOUNT), (3) TK NTS (NTS_ACCOUNT), (4) Nguồn khác (OTHER_SOURCE — tiền mặt / TK ngoài 3 nhóm trên).'
      ),
      el(
        doc,
        'div',
        '',
        'Tách riêng: Bù trừ Quỹ/Công nợ NCC (SUPPLIER_FUND_OFFSET) — không tính vào 4 nguồn tiền ngân hàng/tiền mặt để tránh phồng dòng tiền thực.'
      )
    );
    sourcesGuide.lastChild.style.marginTop = '4px';
    sourcesGuide.lastChild.style.fontWeight = '600';
    const yellowNote = el(
      doc,
      'div',
      'ops-help',
      'Kích hoạt lập Phiếu thu: Chỉ ô vàng xác nhận L (TK Công ty/NTS/Khác) hoặc W (TK Phương Linh) mới tự lập/xuất Phiếu thu nguyên tử (cột gợi ý M/X chỉ đọc; TK PL ghi đồng bộ Web tại AC: Mã PT/PC Web và AD: Trạng thái đồng bộ). Hệ thống không tự gửi Phiếu thu cho khách và không tự tính VAT theo ngày tiền về.'
    );
    yellowNote.style.marginTop = '4px';

    // Mục 23.1 Column Mapping Badges & Row Color Legend
    const colBadgeRow = el(doc, 'div', 'ops-fin-pill-row');
    colBadgeRow.setAttribute('data-reconcile-v23-1-badges', 'true');
    colBadgeRow.style.marginTop = '8px';
    [
      { cls: 'is-lavender', text: 'TK Công ty/NTS/Khác: L (Xác nhận) · M (Gợi ý chỉ đọc) · N (30 Mục) · O (Ghi chú)' },
      { cls: 'is-lavender', text: 'TK PL: W (Xác nhận) · X (Gợi ý chỉ đọc) · Y (30 Mục) · Z (Ghi chú) · AC (Mã PT/PC Web) · AD (Trạng thái đồng bộ)' },
      { cls: 'is-mint', text: 'AF (Soát mã) · AG (Kiểm soát) · AI (GĐ) · AJ (Quỹ DP)' },
      { cls: 'is-mint', text: 'Xanh nhạt: Khớp & xuất phiếu' },
      { cls: 'is-peach', text: 'Đỏ: Lỗi / lệch / sai chiều' }
    ].forEach((b) => {
      colBadgeRow.appendChild(el(doc, 'span', `ops-fin-pill-tag ${b.cls}`, b.text));
    });

    guidePanel.append(pasteNote, sourcesGuide, yellowNote, colBadgeRow, buildReconcileRoleGuideBlock(doc, ctx.actor));
    box.appendChild(guidePanel);

    guideToggleBtn.addEventListener('click', () => {
      reconcile2027GuideOpen = !reconcile2027GuideOpen;
      guidePanel.hidden = !reconcile2027GuideOpen;
      guidePanel.style.display = reconcile2027GuideOpen ? '' : 'none';
      guidePanel.setAttribute('data-open', reconcile2027GuideOpen ? 'true' : 'false');
      guideToggleBtn.setAttribute('aria-expanded', reconcile2027GuideOpen ? 'true' : 'false');
      guideToggleBtn.classList.toggle('is-active', reconcile2027GuideOpen);
    });

    return box;
  }

  async function loadPeriodPreCloseChecklist(targetYm = preCloseChecklistState.ym) {
    const cleanYm = /^\d{4}-\d{2}$/.test(String(targetYm || '').trim())
      ? String(targetYm).trim()
      : todayIso().slice(0, 7);
    preCloseChecklistState = {
      ...preCloseChecklistState,
      ym: cleanYm,
      loading: true,
      error: ''
    };
    if (!destroyed) render();
    try {
      if (typeof ctx.client?.getPeriodPreCloseChecklist !== 'function') {
        throw new Error('Chưa kết nối API kiểm tra Việc cần xử lý trước khóa kỳ.');
      }
      const res = await ctx.client.getPeriodPreCloseChecklist({ ym: cleanYm });
      if (destroyed) return;
      preCloseChecklistState = {
        loading: false,
        loaded: true,
        ym: cleanYm,
        data: res || null,
        error: res?.ok === false ? (res?.message || res?.error || 'Không thể tải danh sách kiểm tra khóa kỳ.') : ''
      };
      if (res?.openingBalances2027 && typeof res.openingBalances2027 === 'object') {
        openingBalances2027Cache = res.openingBalances2027;
      }
    } catch (err) {
      if (destroyed) return;
      preCloseChecklistState = {
        ...preCloseChecklistState,
        loading: false,
        loaded: true,
        error: err?.message || 'Không thể tải danh sách việc cần xử lý trước khóa kỳ.'
      };
    }
    if (!destroyed) render();
  }

  function openOpeningBalances2027Drawer() {
    closeModal();
    const canSaveOpening = Boolean(
      !isPersonaReadOnly
      && (canMutate || ctx?.actor?.isSuperAdmin === true)
    );
    const existing = openingBalances2027Cache || preCloseChecklistState?.data?.openingBalances2027 || null;
    const findBankBal = (grp) => {
      const list = Array.isArray(existing?.bankAccounts) ? existing.bankAccounts : [];
      const found = list.find((b) => String(b?.accountGroup || '').toUpperCase() === grp);
      return found ? String(Math.round(Number(found.balanceVnd) || 0)) : '0';
    };

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-opening-2027-backdrop');
    backdrop.setAttribute('data-opening-balances-2027-drawer', 'true');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal ops-fin-opening-2027-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Số dư đầu kỳ 2027');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', 'Số dư đầu kỳ 2027 (Mốc đối chiếu 01/01/2027)'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const guardNote = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Số dư đầu kỳ 2027 được lưu tại ops_system_config/opening_balances_2027 làm mốc đối chiếu đầu năm — KHÔNG tạo doanh thu ảo và KHÔNG tạo dòng tiền ảo năm 2027 (affects2027Revenue: false, affects2027Cashflow: false).'
    );
    guardNote.setAttribute('data-opening-2027-no-fake-flow-note', 'true');

    const form = el(doc, 'form', 'ops-form-stack');
    const makeNumField = (label, fieldKey, initVal) => {
      const wrap = el(doc, 'label', 'ops-field');
      wrap.appendChild(el(doc, 'span', 'ops-label', label));
      const inp = doc.createElement('input');
      inp.type = 'number';
      inp.className = 'ops-input';
      inp.value = String(initVal ?? '0');
      inp.disabled = !canSaveOpening;
      inp.setAttribute('data-field', fieldKey);
      wrap.appendChild(inp);
      return { wrap, inp };
    };

    const fAsOf = el(doc, 'label', 'ops-field');
    fAsOf.appendChild(el(doc, 'span', 'ops-label', 'Ngày chốt số dư đầu kỳ'));
    const asOfInp = doc.createElement('input');
    asOfInp.type = 'date';
    asOfInp.className = 'ops-input';
    asOfInp.value = String(existing?.asOfDate || '2027-01-01').slice(0, 10);
    asOfInp.disabled = !canSaveOpening;
    asOfInp.setAttribute('data-field', 'opening-as-of-date');
    fAsOf.appendChild(asOfInp);

    const gBank = el(doc, 'div', 'ops-grid-2');
    const fCty = makeNumField('Số dư đầu kỳ TK Công ty (VND)', 'opening-bank-company', findBankBal('COMPANY_BANK'));
    const fPl = makeNumField('Số dư đầu kỳ TK PL (VND)', 'opening-bank-pl', findBankBal('PL_ACCOUNT'));
    const fNts = makeNumField('Số dư đầu kỳ TK NTS (VND)', 'opening-bank-nts', findBankBal('NTS_ACCOUNT'));
    const fOther = makeNumField('Số dư đầu kỳ Nguồn khác (VND)', 'opening-bank-other', findBankBal('OTHER_SOURCE'));
    gBank.append(fCty.wrap, fPl.wrap, fNts.wrap, fOther.wrap);

    const gArAp = el(doc, 'div', 'ops-grid-3');
    const fRecv = makeNumField(
      'Công nợ phải thu khách đầu kỳ (VND)',
      'opening-customer-receivables',
      String(Math.round(Number(existing?.totals?.customerReceivablesVnd) || 0))
    );
    const fPay = makeNumField(
      'Công nợ phải trả NCC đầu kỳ (VND)',
      'opening-supplier-payables',
      String(Math.round(Number(existing?.totals?.supplierPayablesVnd) || 0))
    );
    const fCred = makeNumField(
      'Khoản dư / Cấn trừ NCC đầu kỳ (VND)',
      'opening-supplier-credits',
      String(Math.round(Number(existing?.totals?.supplierCreditsVnd) || 0))
    );
    gArAp.append(fRecv.wrap, fPay.wrap, fCred.wrap);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú kiểm toán số dư đầu kỳ'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input';
    noteInp.value = String(existing?.note || '');
    noteInp.placeholder = 'VD: Đã đối chiếu sao kê chốt ngày 31/12/2026';
    noteInp.disabled = !canSaveOpening;
    noteInp.setAttribute('data-field', 'opening-note');
    fNote.appendChild(noteInp);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;

    const btnRow = el(doc, 'div', 'ops-fin-modal-actions');
    const closeBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    btnRow.appendChild(closeBtn);

    if (canSaveOpening) {
      const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lưu số dư đầu kỳ 2027');
      saveBtn.type = 'submit';
      saveBtn.setAttribute('data-action', 'save-opening-balances-2027');
      btnRow.appendChild(saveBtn);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errBox.hidden = true;
        saveBtn.disabled = true;
        try {
          if (typeof ctx.client?.saveOpeningBalances2027 !== 'function') {
            throw new Error('Chưa kết nối API lưu Số dư đầu kỳ 2027.');
          }
          const res = await ctx.client.saveOpeningBalances2027({
            asOfDate: asOfInp.value || '2027-01-01',
            bankAccounts: [
              { accountGroup: 'COMPANY_BANK', accountName: 'TK Công ty', balanceVnd: Math.round(Number(fCty.inp.value) || 0) },
              { accountGroup: 'PL_ACCOUNT', accountName: 'TK PL', balanceVnd: Math.round(Number(fPl.inp.value) || 0) },
              { accountGroup: 'NTS_ACCOUNT', accountName: 'TK NTS', balanceVnd: Math.round(Number(fNts.inp.value) || 0) },
              { accountGroup: 'OTHER_SOURCE', accountName: 'Nguồn khác', balanceVnd: Math.round(Number(fOther.inp.value) || 0) }
            ],
            customerReceivablesTotalVnd: Math.max(0, Math.round(Number(fRecv.inp.value) || 0)),
            supplierPayablesTotalVnd: Math.max(0, Math.round(Number(fPay.inp.value) || 0)),
            supplierCreditsTotalVnd: Math.max(0, Math.round(Number(fCred.inp.value) || 0)),
            note: noteInp.value.trim()
          });
          openingBalances2027Cache = res?.openingBalances || null;
          toast('Đã lưu Số dư đầu kỳ 2027 (không tạo doanh thu / dòng tiền ảo 2027).', 'success');
          closeModal();
          if (!destroyed) render();
        } catch (err) {
          errBox.textContent = err?.message || 'Lưu Số dư đầu kỳ 2027 thất bại.';
          errBox.hidden = false;
          saveBtn.disabled = false;
        }
      });
    }

    form.append(fAsOf, gBank, gArAp, fNote, errBox, btnRow);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    modal.append(head, guardNote, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  function buildPeriodPreCloseChecklistCard() {
    const card = el(doc, 'section', 'ops-card');
    card.setAttribute('data-period-pre-close-checklist', 'true');

    const headRow = el(doc, 'div', 'ops-fin-m-card-top');
    headRow.style.flexWrap = 'wrap';
    headRow.style.gap = '8px';
    const titleWrap = el(doc, 'div', '');
    titleWrap.append(
      el(doc, 'h2', 'ops-section-title', 'Việc cần xử lý trước khóa kỳ'),
      el(doc, 'p', 'ops-help', 'Kiểm tra toàn bộ 6 hạng mục trước khi khóa sổ kỳ kế toán (chặn khóa kỳ nếu còn tồn đọng trọng yếu chưa có ngoại lệ duyệt).')
    );

    const ctrlRow = el(doc, 'div', 'ops-fin-inline-flex');
    ctrlRow.style.flexWrap = 'wrap';
    ctrlRow.style.gap = '6px';

    const ymInp = doc.createElement('input');
    ymInp.type = 'month';
    ymInp.className = 'ops-input';
    ymInp.style.width = 'auto';
    ymInp.value = preCloseChecklistState.ym;
    ymInp.setAttribute('data-field', 'pre-close-ym');
    ymInp.addEventListener('change', () => {
      preCloseChecklistState.ym = ymInp.value || todayIso().slice(0, 7);
    });

    const scanBtn = el(
      doc,
      'button',
      'ops-btn ops-fin-btn-terracotta ops-btn-sm',
      preCloseChecklistState.loading ? 'Đang kiểm tra...' : 'Kiểm tra trước khóa kỳ'
    );
    scanBtn.type = 'button';
    scanBtn.disabled = preCloseChecklistState.loading;
    scanBtn.setAttribute('data-action', 'run-pre-close-checklist');
    scanBtn.addEventListener('click', () => loadPeriodPreCloseChecklist(ymInp.value));

    const openingBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Số dư đầu kỳ 2027');
    openingBtn.type = 'button';
    openingBtn.setAttribute('data-action', 'open-opening-balances-2027');
    openingBtn.addEventListener('click', () => openOpeningBalances2027Drawer());

    ctrlRow.append(ymInp, scanBtn, openingBtn);
    headRow.append(titleWrap, ctrlRow);
    card.appendChild(headRow);

    if (preCloseChecklistState.error) {
      const errEl = el(doc, 'div', 'ops-alert ops-alert-red', preCloseChecklistState.error);
      errEl.style.marginTop = '8px';
      card.appendChild(errEl);
    }

    const data = preCloseChecklistState.data;
    if (data && Array.isArray(data.items)) {
      const canClose = data.canClosePeriod === true;
      const blockersCount = Array.isArray(data.materialBlockers) ? data.materialBlockers.length : 0;
      const statusBanner = el(
        doc,
        'div',
        `ops-alert ${canClose ? 'ops-alert-blue' : 'ops-alert-red'}`,
        canClose
          ? `Kỳ ${data.ym}: Sẵn sàng khóa kỳ (0 mục trọng yếu tồn đọng).`
          : `Kỳ ${data.ym}: Chặn khóa kỳ — còn ${blockersCount} hạng mục trọng yếu chưa xử lý.`
      );
      statusBanner.setAttribute('data-can-close-period', String(canClose));
      statusBanner.style.margin = '8px 0';
      card.appendChild(statusBanner);

      const listWrap = el(doc, 'div', 'ops-form-stack');
      for (const item of data.items) {
        const row = el(doc, 'div', 'ops-fin-ledger-entry');
        row.setAttribute('data-checklist-item', item.id);
        const left = el(doc, 'div', '');
        left.append(
          el(doc, 'strong', '', item.label),
          el(
            doc,
            'div',
            'ops-help',
            item.isBlocker
              ? 'Mục trọng yếu — bắt buộc xử lý hoặc có ngoại lệ duyệt trước khi khóa kỳ.'
              : (item.material ? 'Mục trọng yếu — đã sạch hoặc có ngoại lệ duyệt.' : 'Lưu ý theo dõi (không chặn cứng khóa kỳ).')
          )
        );
        const badgeCls = item.isBlocker ? 'is-peach' : (item.count > 0 ? 'is-lavender' : 'is-mint');
        const badgeTxt = item.isBlocker ? `Chặn khóa kỳ: ${item.count}` : `${item.count} mục`;
        row.append(left, el(doc, 'span', `ops-fin-pill-tag ${badgeCls}`, badgeTxt));
        listWrap.appendChild(row);
      }
      card.appendChild(listWrap);
    } else {
      card.appendChild(
        el(
          doc,
          'div',
          'ops-help',
          'Bấm "Kiểm tra trước khóa kỳ" để quét tự động giao dịch sao kê chưa đối soát, lệnh đã chuyển chưa lên sao kê, tạm ứng quá hạn, cấn trừ NCC chờ duyệt, VAT đến hạn và đơn thiếu giá NET.'
        )
      );
    }

    return card;
  }

  async function loadServerPaginatedReconcile(targetPage = serverPageState.page) {
    serverPageState.loading = true;
    serverPageState.page = Math.max(1, Math.floor(Number(targetPage) || 1));
    try {
      if (ctx.client && typeof ctx.client.listReconcileTransactionsPaginated === 'function') {
        const res = await ctx.client.listReconcileTransactionsPaginated({
          page: serverPageState.page,
          pageSize: serverPageState.pageSize,
          accountGroup: accountGroupFilter === 'ALL' ? '' : accountGroupFilter,
          direction: serverPageState.directionFilter === 'ALL' ? '' : serverPageState.directionFilter,
          category30: serverPageState.category30Filter || '',
          search: searchQuery.trim()
        });
        if (destroyed) return;
        const rows = Array.isArray(res?.rows)
          ? res.rows
          : (Array.isArray(res?.transactions) ? res.transactions : (Array.isArray(res?.items) ? res.items : []));
        const totalRows = Math.max(rows.length, Math.floor(Number(res?.totalItems ?? res?.totalRows ?? res?.total ?? rows.length) || 0));
        const combinedTotalRows = Math.max(totalRows, Math.floor(Number(res?.capacity?.summaryCurrentRows ?? res?.combinedTotalRows ?? res?.summaryTotalRows ?? totalRows) || 0));
        const totalPages = Math.max(1, Math.floor(Number(res?.totalPages) || 0) || Math.ceil(totalRows / serverPageState.pageSize));
        serverPageState = {
          ...serverPageState,
          rows,
          totalRows,
          combinedTotalRows,
          totalPages,
          page: Math.min(serverPageState.page, totalPages),
          loadedOnce: true,
          loading: false
        };
        reconcile2027RowCount = Math.max(reconcile2027RowCount, totalRows);
      } else {
        const filteredLocal = transactions.filter((t) => {
          if (accountGroupFilter !== 'ALL' && resolveUiFundAccountGroup(t) !== accountGroupFilter) return false;
          if (serverPageState.directionFilter !== 'ALL' && t.direction !== serverPageState.directionFilter) return false;
          if (serverPageState.category30Filter && String(t.category30 || '') !== serverPageState.category30Filter) return false;
          return true;
        });
        const totalRows = filteredLocal.length;
        const totalPages = Math.max(1, Math.ceil(totalRows / serverPageState.pageSize));
        const safePage = Math.min(serverPageState.page, totalPages);
        const startIdx = (safePage - 1) * serverPageState.pageSize;
        serverPageState = {
          ...serverPageState,
          rows: filteredLocal.slice(startIdx, startIdx + serverPageState.pageSize),
          totalRows,
          combinedTotalRows: Math.max(totalRows, reconcile2027RowCount),
          totalPages,
          page: safePage,
          loadedOnce: true,
          loading: false
        };
      }
    } catch (err) {
      serverPageState.loading = false;
      serverPageState.loadedOnce = true;
      toast(`Tải trang Đối soát 2027 thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    }
    if (!destroyed && thuchiTab === 'RECONCILE_2027') render();
  }

  function resolveReconcile2027RowColor(row) {
    const explicit = String(row?.rowColorState || row?.rowColor || '').trim().toLowerCase();
    if (explicit === 'green' || explicit === 'matched' || explicit === 'issued') return 'green';
    if (
      explicit === 'red'
      || explicit === 'error'
      || explicit === 'mismatch'
      || explicit === 'duplicate'
      || explicit === 'green_partial_surplus'
      || explicit === 'partial_surplus'
      || Number(row?.surplusAmount || row?.surplusPendingAmount || 0) > 0
      || Boolean(row?.errorCode)
    ) {
      return 'red';
    }
    if (explicit === 'white' || explicit === 'missing') return 'white';
    if (row?.category30) {
      const check = validateCategory30DirectionUi(row.category30, row.direction);
      if (!check.ok) return 'red';
    }
    const ag = String(row?.allocationControl || row?.agStatus || row?.status || '').toUpperCase();
    if (ag.includes('ERR') || ag.includes('MISMATCH') || ag.includes('RED') || ag.includes('LOI') || ag.includes('PARTIAL') || ag.includes('DUP')) return 'red';
    if (ag.includes('ALLOCATED') || ag.includes('MATCHED') || ag.includes('GREEN') || ag.includes('KHOP')) return 'green';
    return 'white';
  }

  function formatRowColorBadgeMeta(rowColor) {
    if (rowColor === 'green') {
      return { bg: RECONCILE_2027_ROW_COLOR_HEX_UI.green, border: '#10B981', tone: 'is-mint', label: 'Đã khớp & lập phiếu' };
    }
    if (rowColor === 'red') {
      return { bg: RECONCILE_2027_ROW_COLOR_HEX_UI.red, border: '#DC2626', tone: 'is-danger', label: 'Lỗi / Lệch / Dư chưa đối soát' };
    }
    return { bg: RECONCILE_2027_ROW_COLOR_HEX_UI.white, border: '#CBD5E1', tone: 'is-muted', label: 'Thiếu thông tin' };
  }

  function buildReconcile2027WorkspacePanel() {
    const rootWrap = el(doc, 'div', 'ops-form-stack');
    rootWrap.setAttribute('data-reconcile-2027-workspace', 'true');
    const openReviewItems = getOpenReviewQueueItems();

    // 0. 4-Source Bank Statement Tab Bar (M01: TK công ty | TK PL | TK NTS | Nguồn khác)
    const sourceBarCard = el(doc, 'section', 'ops-card');
    sourceBarCard.setAttribute('data-reconcile-source-tabs-card', 'true');
    const sourceCounts = { ALL: transactions.length, COMPANY_BANK: 0, PL_ACCOUNT: 0, NTS_ACCOUNT: 0, OTHER_SOURCE: 0 };
    for (const tx of transactions) {
      const grp = resolveUiFundAccountGroup(tx);
      if (sourceCounts[grp] !== undefined) sourceCounts[grp] += 1;
    }
    const reviewCountsBySrc = { ALL: openReviewItems.length, COMPANY_BANK: 0, PL_ACCOUNT: 0, NTS_ACCOUNT: 0, OTHER_SOURCE: 0 };
    for (const rq of openReviewItems) {
      const grp = resolveUiFundAccountGroup(rq);
      if (reviewCountsBySrc[grp] !== undefined) reviewCountsBySrc[grp] += 1;
    }
    sourceBarCard.appendChild(el(doc, 'h2', 'ops-section-title', '4 nguồn sao kê Đối soát 2027 (TK công ty · TK PL · TK NTS · Nguồn khác)'));
    const sourceTabsBar = el(doc, 'div', 'ops-rec-source-tabs');
    sourceTabsBar.setAttribute('data-reconcile-source-tabs', '4');
    sourceTabsBar.setAttribute('role', 'tablist');
    const srcTabDefs = [
      { id: 'ALL', label: 'Tất cả 4 nguồn' },
      ...RECONCILE_4_BANK_SOURCES_UI.map((s) => ({ id: s.id, label: s.label }))
    ];
    for (const stDef of srcTabDefs) {
      const isAct = accountGroupFilter === stDef.id;
      const errCnt = reviewCountsBySrc[stDef.id] || 0;
      const btnText = errCnt > 0
        ? `${stDef.label} (${sourceCounts[stDef.id] || 0} · ${errCnt} lỗi)`
        : `${stDef.label} (${sourceCounts[stDef.id] || 0})`;
      const btn = el(doc, 'button', `ops-fin-pill-btn${isAct ? ' is-active' : ''}`, btnText);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      btn.setAttribute('data-source-tab', stDef.id);
      btn.addEventListener('click', () => {
        accountGroupFilter = stDef.id;
        reviewQueueSourceFilter = stDef.id;
        loadServerPaginatedReconcile(1);
      });
      sourceTabsBar.appendChild(btn);
    }
    sourceBarCard.appendChild(sourceTabsBar);
    rootWrap.appendChild(sourceBarCard);

    // 0b. Prominent embedded ops_reconcile_review_queue (M03/M09: NEVER hide error/incomplete rows!)
    if (openReviewItems.length > 0) {
      rootWrap.appendChild(buildReviewQueuePanel({ embedded: true }));
    }

    // A. Multi-code Allocation Preview Box + 30 Mục Thu/Chi Direction Validator
    const previewCard = el(doc, 'section', 'ops-card');
    previewCard.setAttribute('data-multi-code-preview-box', 'true');
    previewCard.append(
      el(doc, 'h2', 'ops-section-title', 'Xem trước phân bổ nhiều mã & khớp ưu tiên PC (Hỗ trợ :, =, xuống dòng và ;)'),
      el(doc, 'p', 'ops-help', 'Kiểm tra tức thời phân bổ nhiều mã đơn (L/W), cảnh báo nếu tổng phân bổ vượt số tiền ngân hàng, nhận diện khớp ưu tiên PCxxxx cho giao dịch Chi và tách rõ phần tiền dư giữ tại Phiếu thu chờ (PTC).')
    );

    const gTop = el(doc, 'div', 'ops-grid-3');

    const fDir = el(doc, 'label', 'ops-field');
    fDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều giao dịch *'));
    const dirSel = doc.createElement('select');
    dirSel.className = 'ops-select';
    dirSel.setAttribute('data-field', 'mc-direction');
    [
      { v: 'IN', t: 'Báo Có (Thu · IN)' },
      { v: 'OUT', t: 'Báo Nợ (Chi · OUT)' }
    ].forEach((d) => {
      const o = doc.createElement('option');
      o.value = d.v;
      o.textContent = d.t;
      if (multiCodeState.direction === d.v) o.selected = true;
      dirSel.appendChild(o);
    });
    fDir.appendChild(dirSel);

    const fSrc = el(doc, 'label', 'ops-field');
    fSrc.appendChild(el(doc, 'span', 'ops-label', 'Nguồn tiền (4 nguồn thực / Bù trừ tách riêng)'));
    const srcSel = doc.createElement('select');
    srcSel.className = 'ops-select';
    srcSel.setAttribute('data-field', 'mc-source');
    const ogReal = doc.createElement('optgroup');
    ogReal.label = '4 nguồn tiền thực';
    for (const s of RECONCILE_2027_V23_1_UI_SPEC.realSources) {
      const o = doc.createElement('option');
      o.value = s.id;
      o.textContent = `${s.label}${s.allowQrAndCtv ? ' (hỗ trợ QR/CTV)' : ''}`;
      if (multiCodeState.accountGroup === s.id) o.selected = true;
      ogReal.appendChild(o);
    }
    const ogOffset = doc.createElement('optgroup');
    ogOffset.label = 'Tách riêng khỏi 4 nguồn ngân hàng';
    const oOff = doc.createElement('option');
    oOff.value = 'SUPPLIER_FUND_OFFSET';
    oOff.textContent = 'Bù trừ Quỹ/Công nợ NCC (SUPPLIER_FUND_OFFSET)';
    if (multiCodeState.accountGroup === 'SUPPLIER_FUND_OFFSET') oOff.selected = true;
    ogOffset.appendChild(oOff);
    srcSel.append(ogReal, ogOffset);
    fSrc.appendChild(srcSel);

    const fAmt = el(doc, 'label', 'ops-field');
    fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền giao dịch (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '0';
    amtInp.className = 'ops-input';
    amtInp.value = multiCodeState.amountRaw;
    amtInp.setAttribute('data-field', 'mc-amount');
    fAmt.appendChild(amtInp);

    gTop.append(fDir, fSrc, fAmt);
    previewCard.appendChild(gTop);

    // 30 Mục Thu/Chi dropdown filtered by direction
    const fCat30 = el(doc, 'label', 'ops-field');
    fCat30.style.marginTop = '8px';
    fCat30.appendChild(el(doc, 'span', 'ops-label', '30 Mục Thu/Chi (tự động lọc theo Báo Có / Báo Nợ)'));
    const cat30Sel = doc.createElement('select');
    cat30Sel.className = 'ops-select';
    cat30Sel.setAttribute('data-field', 'mc-category30');
    const dirWarnBox = el(doc, 'div', 'ops-alert ops-alert-red');
    dirWarnBox.hidden = true;
    dirWarnBox.setAttribute('data-direction-mismatch-warning', 'true');
    dirWarnBox.style.marginTop = '6px';
    dirWarnBox.style.marginBottom = '0';

    const populateCat30 = () => {
      const allowed = filterCategories30ByDirection(multiCodeState.direction);
      cat30Sel.innerHTML = '';
      for (const c of allowed) {
        const o = doc.createElement('option');
        o.value = c.id;
        o.textContent = `${c.label} (${c.directions.join('/')})`;
        if (multiCodeState.category30 === c.id) o.selected = true;
        cat30Sel.appendChild(o);
      }
      // If current selection was a wrong-direction category, check & display red warning
      const check = validateCategory30DirectionUi(multiCodeState.category30, multiCodeState.direction);
      if (!check.ok) {
        const invalidOpt = doc.createElement('option');
        invalidOpt.value = multiCodeState.category30;
        invalidOpt.textContent = `${check.category ? check.category.label : multiCodeState.category30} [SAI CHIỀU]`;
        invalidOpt.selected = true;
        cat30Sel.insertBefore(invalidOpt, cat30Sel.firstChild);
        dirWarnBox.textContent = check.warningText;
        dirWarnBox.hidden = false;
      } else {
        dirWarnBox.hidden = true;
        if (!allowed.some((c) => c.id === multiCodeState.category30) && allowed.length > 0) {
          multiCodeState.category30 = allowed[0].id;
          cat30Sel.value = allowed[0].id;
        }
      }
    };
    populateCat30();
    dirSel.addEventListener('change', () => {
      multiCodeState.direction = dirSel.value;
      populateCat30();
    });
    srcSel.addEventListener('change', () => { multiCodeState.accountGroup = srcSel.value; });
    amtInp.addEventListener('input', () => { multiCodeState.amountRaw = amtInp.value; });
    cat30Sel.addEventListener('change', () => {
      multiCodeState.category30 = cat30Sel.value;
      const check = validateCategory30DirectionUi(multiCodeState.category30, multiCodeState.direction);
      dirWarnBox.hidden = check.ok;
      if (!check.ok) dirWarnBox.textContent = check.warningText;
    });
    fCat30.append(cat30Sel, dirWarnBox);
    previewCard.appendChild(fCat30);

    const fCell = el(doc, 'label', 'ops-field');
    fCell.style.marginTop = '8px';
    fCell.appendChild(el(doc, 'span', 'ops-label', 'Ô mã xác nhận L / W (hỗ trợ đa loại: TIMESBK, TIMESTD, TIMESDVL, vé, landtour, air · dấu ":" / "=", xuống dòng hoặc ";")'));
    const cellArea = doc.createElement('textarea');
    cellArea.className = 'ops-textarea';
    cellArea.rows = 3;
    cellArea.value = multiCodeState.rawCell;
    cellArea.placeholder = 'TIMESBK0127: 3.000.000\nTIMESTD0005 = 2.000.000; PC0001 (khớp ưu tiên Chi)';
    cellArea.setAttribute('data-field', 'mc-raw-cell');

    const liveCapBox = el(doc, 'div', 'ops-rec-cap-warn');
    liveCapBox.setAttribute('data-allocation-cap-warning', 'true');
    liveCapBox.setAttribute('data-cap-exceeded', 'false');
    liveCapBox.hidden = true;

    const refreshLiveMultiCodeCap = () => {
      const amtNum = Math.max(0, Math.round(Number(multiCodeState.amountRaw) || 0));
      const b26Num = Math.max(0, Math.round(Number(multiCodeState.booking2026AmountVnd) || 0));
      const localCheck = parseMultiCodeAllocationLocal(multiCodeState.rawCell, amtNum, { direction: multiCodeState.direction, booking2026AmountVnd: b26Num });
      if (localCheck.exceedsAmountCap) {
        liveCapBox.className = 'ops-rec-cap-warn';
        liveCapBox.setAttribute('data-cap-exceeded', 'true');
        liveCapBox.textContent = localCheck.capWarningText;
        liveCapBox.hidden = false;
      } else if (localCheck.isPcMatchFirst) {
        liveCapBox.className = 'ops-alert ops-alert-blue';
        liveCapBox.setAttribute('data-cap-exceeded', 'false');
        liveCapBox.textContent = `Nhận diện khớp ưu tiên phiếu chi (Match-First): ${localCheck.matchedPcNos.join(', ')} — hệ thống sẽ đối soát vào phiếu chi hiện hữu (0 tạo PC trùng).`;
        liveCapBox.hidden = false;
      } else if (localCheck.ok && localCheck.surplusToPendingVnd > 0 && multiCodeState.direction === 'IN') {
        liveCapBox.className = 'ops-alert ops-alert-amber';
        liveCapBox.setAttribute('data-cap-exceeded', 'false');
        liveCapBox.textContent = `Tổng phân bổ ${formatVnd(localCheck.allocatedTotal)} / ${formatVnd(amtNum)} · Phần dư ${formatVnd(localCheck.surplusToPendingVnd)} sẽ giữ tại Phiếu thu chờ (PTC).`;
        liveCapBox.hidden = false;
      } else {
        liveCapBox.setAttribute('data-cap-exceeded', 'false');
        liveCapBox.hidden = true;
      }
    };
    cellArea.addEventListener('input', () => {
      multiCodeState.rawCell = cellArea.value;
      refreshLiveMultiCodeCap();
    });
    amtInp.addEventListener('input', () => {
      multiCodeState.amountRaw = amtInp.value;
      refreshLiveMultiCodeCap();
    });
    dirSel.addEventListener('change', () => {
      refreshLiveMultiCodeCap();
    });
    refreshLiveMultiCodeCap();
    fCell.append(cellArea, liveCapBox);
    previewCard.appendChild(fCell);

    const mcActions = el(doc, 'div', 'ops-fin-modal-actions');
    mcActions.style.marginTop = '8px';
    const previewBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', multiCodeState.loading ? 'Đang phân tích...' : 'Xem trước phân bổ nhiều mã');
    previewBtn.type = 'button';
    previewBtn.disabled = multiCodeState.loading;
    previewBtn.setAttribute('data-action', 'run-multi-code-preview');
    previewBtn.addEventListener('click', async () => {
      multiCodeState.loading = true;
      render();
      const amountVnd = Math.max(0, Math.round(Number(multiCodeState.amountRaw) || 0));
      try {
        if (ctx.client && typeof ctx.client.previewMultiCodeAllocation === 'function') {
          const res = await ctx.client.previewMultiCodeAllocation({
            rawCell: multiCodeState.rawCell,
            amountVnd,
            direction: multiCodeState.direction,
            accountGroup: multiCodeState.accountGroup,
            category30: multiCodeState.category30
          });
          const rawErrs = Array.isArray(res?.errors) ? res.errors : (res?.error ? [res.message || res.error] : []);
          const formattedErrs = rawErrs.map((e) => (typeof e === 'string' ? e : (e?.message || e?.code || String(e)))).filter(Boolean);
          const surplusVal = Math.max(0, Math.round(Number(res?.surplusAmount ?? res?.surplusToPendingVnd ?? res?.surplusVnd ?? res?.pendingAmountVnd) || 0));
          multiCodeState.preview = {
            ok: res?.ok !== false && formattedErrs.length === 0,
            allocations: Array.isArray(res?.allocations) ? res.allocations : (Array.isArray(res?.lines) ? res.lines : []),
            allocatedTotal: Math.max(0, Math.round(Number(res?.totalAllocated ?? res?.allocatedTotal ?? res?.allocatedVnd) || 0)),
            surplusToPendingVnd: surplusVal,
            errors: formattedErrs,
            rowColor: res?.rowColorState || res?.rowColor || (res?.ok === false ? 'red' : (surplusVal > 0 ? 'green_partial_surplus' : 'green'))
          };
        } else {
          const b26Num = Math.max(0, Math.round(Number(multiCodeState.booking2026AmountVnd) || 0));
          multiCodeState.preview = parseMultiCodeAllocationLocal(multiCodeState.rawCell, amountVnd, { direction: multiCodeState.direction, booking2026AmountVnd: b26Num });
        }
      } catch (err) {
        multiCodeState.preview = {
          ok: false,
          allocations: [],
          allocatedTotal: 0,
          surplusToPendingVnd: amountVnd,
          errors: [err?.message || 'Lỗi xem trước phân bổ nhiều mã'],
          rowColor: 'red'
        };
      } finally {
        multiCodeState.loading = false;
        if (!destroyed) render();
      }
    });
    mcActions.appendChild(previewBtn);
    previewCard.appendChild(mcActions);

    if (multiCodeState.preview) {
      const pv = multiCodeState.preview;
      const pvBox = el(doc, 'div', `ops-alert ${pv.errors?.length ? 'ops-alert-red' : (pv.surplusToPendingVnd > 0 ? 'ops-alert-amber' : 'ops-alert-blue')}`);
      pvBox.setAttribute('data-multi-code-preview-result', 'true');
      pvBox.setAttribute('data-preview-color', pv.rowColor || 'white');
      pvBox.style.marginTop = '8px';
      pvBox.style.marginBottom = '0';
      if (pv.errors?.length) {
        pvBox.appendChild(el(doc, 'strong', '', `Lỗi phân bổ: ${pv.errors.join(' · ')}`));
      } else {
        const lineTxt = (pv.allocations || [])
          .map((a) => `${a.orderCode}: ${formatVnd(a.amountVnd ?? a.amount ?? 0)}`)
          .join(' | ');
        pvBox.append(
          el(doc, 'strong', '', `Phân bổ xác nhận (${pv.allocations.length} mã · Tổng ${formatVnd(pv.allocatedTotal)}): ${lineTxt || '—'}`),
          el(
            doc,
            'div',
            'ops-help',
            pv.surplusToPendingVnd > 0
              ? `Tiền dư chưa phân bổ: ${formatVnd(pv.surplusToPendingVnd)} -> Giữ tại Phiếu thu/chi chờ (không làm lệch sổ).`
              : 'Khớp 100% số tiền giao dịch -> Trạng thái xanh nhạt (sẵn sàng xuất phiếu).'
          )
        );
      }
      previewCard.appendChild(pvBox);
    }
    rootWrap.appendChild(previewCard);

    // A2. Plan B Commit Pool Notice & 5 Special Reconcile Scenarios Filter Strip (v6.8.38 #20)
    const specialCard = el(doc, 'section', 'ops-card');
    specialCard.setAttribute('data-reconcile-special-scenarios-panel', 'true');
    specialCard.appendChild(el(doc, 'h2', 'ops-section-title', 'Cọc chung Commit (Phương án B) & 5 tình huống đối soát đặc biệt'));

    const planBNotice = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Phương án B Cọc chung Commit: Trên File Đối soát 2027 chỉ cần chọn đúng Mục Thu/Chi cột N/Y (Nhận cọc đối tác Commit / Hoàn cọc đối tác Commit / Cọc - trả trước NCC) rồi gắn Hợp đồng Commit & Đối tác góp cọc ngay tại bảng dưới. Bảo toàn nguyên vẹn cột AJ:AM cho Quỹ Dự phòng (không chèn cột phá mapping cũ).'
    );
    planBNotice.setAttribute('data-commit-plan-b-notice', 'true');
    planBNotice.style.margin = '8px 0';
    specialCard.appendChild(planBNotice);

    const scenarioBar = el(doc, 'div', 'ops-fin-pill-row');
    scenarioBar.setAttribute('data-special-scenarios-filter', 'true');
    scenarioBar.style.margin = '6px 0';
    const allScBtn = el(
      doc,
      'button',
      `ops-fin-pill-btn${serverPageState.specialScenarioFilter === 'ALL' ? ' is-active' : ''}`,
      'Tất cả tình huống'
    );
    allScBtn.type = 'button';
    allScBtn.setAttribute('data-special-scenario-chip', 'ALL');
    allScBtn.addEventListener('click', () => {
      serverPageState.specialScenarioFilter = 'ALL';
      render();
    });
    scenarioBar.appendChild(allScBtn);

    for (const sc of RECONCILE_SPECIAL_SCENARIOS_5_UI) {
      const scBtn = el(
        doc,
        'button',
        `ops-fin-pill-btn${serverPageState.specialScenarioFilter === sc.code ? ' is-active' : ''}`,
        sc.label
      );
      scBtn.type = 'button';
      scBtn.setAttribute('data-special-scenario-chip', sc.code);
      scBtn.addEventListener('click', () => {
        serverPageState.specialScenarioFilter = sc.code;
        render();
      });
      scenarioBar.appendChild(scBtn);
    }
    specialCard.appendChild(scenarioBar);

    const sepNote = el(
      doc,
      'div',
      'ops-help',
      'Phân tách hạch toán: "Hoàn chuyển nhầm/thừa" luôn đi vào tài khoản "Tiền chờ xử lý", tách biệt hoàn toàn với "Hoàn tiền NCC". Chấp nhận nhập đa mã khác loại (TIMESBK, TIMESTD, TIMESDVL, vé, landtour, air).'
    );
    sepNote.setAttribute('data-pending-settlement-note', 'true');
    specialCard.appendChild(sepNote);
    rootWrap.appendChild(specialCard);

    // B. Server-Side Paginated Table (5.000 rows/tab & 10.005+ combined rows) + 2-Way Sheet Sync
    const tableCard = el(doc, 'section', 'ops-card');
    tableCard.setAttribute('data-reconcile-server-pagination', 'true');

    const cap = computeReconcile2027BannerState(serverPageState.totalRows || reconcile2027RowCount);
    const tHeadRow = el(doc, 'div', 'ops-fin-m-card-top');
    tHeadRow.append(
      el(doc, 'h2', 'ops-section-title', `Bảng Đối soát 2027 phân trang máy chủ (5.000 dòng/tab · Tổng hợp ${Math.max(serverPageState.combinedTotalRows, serverPageState.totalRows).toLocaleString('vi-VN')} / 10.005+ dòng)`),
      el(doc, 'span', `ops-fin-pill-tag ${cap.warnCapacity80 ? 'is-peach' : 'is-mint'}`, `${cap.counterLabel}`)
    );
    tableCard.appendChild(tHeadRow);

    if (cap.warnCapacity80) {
      const capWarn = el(doc, 'div', 'ops-alert ops-alert-amber', cap.warningText);
      capWarn.setAttribute('data-reconcile-capacity-80-banner', 'true');
      capWarn.style.margin = '8px 0';
      tableCard.appendChild(capWarn);
    }

    // Pagination & Filter controls bar
    const pgBar = el(doc, 'div', 'ops-fin-m-card-top');
    pgBar.style.margin = '8px 0';
    pgBar.style.flexWrap = 'wrap';
    pgBar.style.gap = '8px';

    const pgLeft = el(doc, 'div', 'ops-fin-inline-flex');
    const dirFiltSel = doc.createElement('select');
    dirFiltSel.className = 'ops-select';
    dirFiltSel.style.width = 'auto';
    dirFiltSel.setAttribute('data-server-direction-filter', 'true');
    [
      { v: 'ALL', t: 'Tất cả chiều (Thu/Chi)' },
      { v: 'IN', t: 'Báo Có (Thu)' },
      { v: 'OUT', t: 'Báo Nợ (Chi)' }
    ].forEach((d) => {
      const o = doc.createElement('option');
      o.value = d.v;
      o.textContent = d.t;
      if (serverPageState.directionFilter === d.v) o.selected = true;
      dirFiltSel.appendChild(o);
    });
    dirFiltSel.addEventListener('change', () => {
      serverPageState.directionFilter = dirFiltSel.value;
      loadServerPaginatedReconcile(1);
    });

    const sizeSel = doc.createElement('select');
    sizeSel.className = 'ops-select';
    sizeSel.style.width = 'auto';
    sizeSel.setAttribute('data-server-page-size', 'true');
    [
      { value: '10', label: '10 dòng' },
      { value: '50', label: '50 dòng' },
      { value: 'all', label: 'Tất cả' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      const curStr = serverPageState.pageSize >= 5000 ? 'all' : String(serverPageState.pageSize);
      if (curStr === opt.value) o.selected = true;
      sizeSel.appendChild(o);
    });
    sizeSel.addEventListener('change', () => {
      serverPageState.pageSize = sizeSel.value === 'all' ? 5000 : (Number(sizeSel.value) || 50);
      loadServerPaginatedReconcile(1);
    });
    pgLeft.append(dirFiltSel, sizeSel);

    const pgRight = el(doc, 'div', 'ops-fin-inline-flex');
    const prevBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Trang trước');
    prevBtn.type = 'button';
    prevBtn.disabled = serverPageState.loading || serverPageState.page <= 1;
    prevBtn.setAttribute('data-action', 'server-page-prev');
    prevBtn.addEventListener('click', () => loadServerPaginatedReconcile(serverPageState.page - 1));

    const pgLbl = el(doc, 'strong', 'ops-help', `Trang ${serverPageState.page} / ${serverPageState.totalPages}`);
    pgLbl.setAttribute('data-pagination-label', 'true');

    const nextBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Trang sau');
    nextBtn.type = 'button';
    nextBtn.disabled = serverPageState.loading || serverPageState.page >= serverPageState.totalPages;
    nextBtn.setAttribute('data-action', 'server-page-next');
    nextBtn.addEventListener('click', () => loadServerPaginatedReconcile(serverPageState.page + 1));

    const reloadBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', serverPageState.loading ? 'Đang tải...' : 'Tải lại trang');
    reloadBtn.type = 'button';
    reloadBtn.disabled = serverPageState.loading;
    reloadBtn.addEventListener('click', () => loadServerPaginatedReconcile(serverPageState.page));

    const sync4TabsBtn = el(
      doc,
      'button',
      'ops-btn ops-fin-btn-terracotta ops-btn-sm',
      sync4TabsBusy ? 'Đang đồng bộ 4 tài khoản...' : 'Đồng bộ 2 chiều 4 tài khoản'
    );
    sync4TabsBtn.type = 'button';
    sync4TabsBtn.disabled = !canMutate || isPersonaReadOnly || sync4TabsBusy || busy;
    sync4TabsBtn.setAttribute('data-action', 'sync-reconcile-2027-4tabs');
    sync4TabsBtn.addEventListener('click', async () => {
      if (!canMutate || isPersonaReadOnly || sync4TabsBusy) return;
      if (typeof ctx.client?.syncReconcile2027Sheet !== 'function') {
        toast('Chưa kết nối API đồng bộ 2 chiều 4 tài khoản (syncReconcile2027Sheet).', 'error');
        return;
      }
      sync4TabsBusy = true;
      sync4TabsResultMsg = '';
      render();
      try {
        const res = await ctx.client.syncReconcile2027Sheet({
          dataEnv: activeEnv,
          tabs: ['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']
        });
        const issued = Number(res?.issuedCount || 0);
        const errs = Number(res?.errorCount || 0);
        const miss = Number(res?.missingInfoCount || 0);
        const dups = Number(res?.duplicateCount || 0);
        const queuedErrs = Array.isArray(res?.reviewQueueItems)
          ? res.reviewQueueItems
          : (Array.isArray(res?.errorRows) ? res.errorRows : []);
        if (queuedErrs.length > 0) {
          reviewQueue = dedupeByKey(
            [...queuedErrs, ...reviewQueue],
            (it) => it?.itemId || it?.reviewId || it?.id || `${resolveUiFundAccountGroup(it)}__${it?.sheetRowIndex || it?.rowIndex || ''}__${it?.bankTxRef || ''}`
          );
        }
        sync4TabsResultMsg = `Đã đồng bộ 4 tài khoản: ${issued} khớp lập phiếu (xanh) · ${miss} thiếu thông tin (trắng) · ${errs + dups} lỗi/trùng/dư (đỏ)${queuedErrs.length > 0 ? ` · ${queuedErrs.length} dòng đưa vào hàng chờ lỗi` : ''}.`;
        toast(sync4TabsResultMsg, (errs + dups + queuedErrs.length) > 0 ? 'warn' : 'success');
        await loadAllData();
        await loadServerPaginatedReconcile(serverPageState.page);
      } catch (err) {
        sync4TabsResultMsg = `Đồng bộ 4 tài khoản thất bại: ${err?.message || 'Lỗi máy chủ'}`;
        toast(sync4TabsResultMsg, 'error');
      } finally {
        sync4TabsBusy = false;
        if (!destroyed) render();
      }
    });

    pgRight.append(prevBtn, pgLbl, nextBtn, reloadBtn, sync4TabsBtn);
    pgBar.append(pgLeft, pgRight);
    tableCard.appendChild(pgBar);

    // 3-color legend + latest 4-tab sync result banner
    const legendBar = el(doc, 'div', 'ops-fin-pill-row');
    legendBar.setAttribute('data-reconcile-color-legend', 'true');
    legendBar.style.marginBottom = '8px';
    const mkLegend = (bg, label) => {
      const sp = el(doc, 'span', 'ops-fin-pill-tag', label);
      sp.style.background = bg;
      sp.style.border = '1px solid #CBD5E1';
      sp.style.color = '#182420';
      return sp;
    };
    legendBar.append(
      mkLegend(RECONCILE_2027_ROW_COLOR_HEX_UI.white, 'Trắng: Thiếu thông tin'),
      mkLegend(RECONCILE_2027_ROW_COLOR_HEX_UI.red, 'Đỏ nhạt: Sai mã / Lệch tiền / Trùng / Dư chưa đối soát'),
      mkLegend(RECONCILE_2027_ROW_COLOR_HEX_UI.green, 'Xanh nhạt: Đã khớp & lập phiếu')
    );
    tableCard.appendChild(legendBar);
    if (sync4TabsResultMsg) {
      const sBanner = el(doc, 'div', 'ops-alert ops-alert-blue', sync4TabsResultMsg);
      sBanner.setAttribute('data-sync-4tabs-result', 'true');
      sBanner.style.marginBottom = '8px';
      tableCard.appendChild(sBanner);
    }

    const tblWrap = el(doc, 'div', 'ops-table-wrap');
    const tbl = el(doc, 'table', 'ops-table');
    tbl.setAttribute('data-reconcile-2027-table', 'true');
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    ['GD / Ngày', 'Nguồn & Chiều', 'Số tiền', 'Cột L/M/N/O · W/X/Y/Z · AC/AD', 'AF · AG · AI · AJ', 'Đồng bộ 2 chiều'].forEach((h) => {
      hr.appendChild(el(doc, 'th', '', h));
    });
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = doc.createElement('tbody');
    const rawPageRows = Array.isArray(serverPageState.rows) ? serverPageState.rows : [];
    const resolveRowSpecialScenario = (r) => {
      if (!r) return null;
      return classifyReconcileSpecialScenarioUi(r.specialScenarioCode)
        || classifyReconcileSpecialScenarioUi(r.specialScenario)
        || classifyReconcileSpecialScenarioUi(r.scenarioCode)
        || classifyReconcileSpecialScenarioUi(r.category30)
        || classifyReconcileSpecialScenarioUi(r.categoryLabel)
        || classifyReconcileSpecialScenarioUi(r.note)
        || classifyReconcileSpecialScenarioUi(r.description);
    };
    const pageRows = serverPageState.specialScenarioFilter === 'ALL'
      ? rawPageRows
      : rawPageRows.filter((r) => resolveRowSpecialScenario(r)?.code === serverPageState.specialScenarioFilter);

    if (!pageRows.length) {
      const tr = doc.createElement('tr');
      const emptyMsg = openReviewItems.length > 0
        ? `Chưa có dòng đã đối soát khớp bộ lọc trên trang này, nhưng đang có ${openReviewItems.length} dòng lỗi / chưa đủ chứng cứ cần kiểm tra ở bảng ops_reconcile_review_queue phía trên (không ẩn về 0).`
        : 'Chưa có dòng giao dịch 2027 nào phù hợp bộ lọc trên trang này.';
      const td = el(doc, 'td', 'ops-help', emptyMsg);
      td.colSpan = 6;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const row of pageRows) {
        const rowColor = resolveReconcile2027RowColor(row);
        const colorMeta = formatRowColorBadgeMeta(rowColor);
        const txKey = String(row.txId || row.gdCode || '');
        const tr = doc.createElement('tr');
        tr.setAttribute('data-reconcile-row-id', txKey);
        tr.setAttribute('data-row-color', rowColor);
        tr.setAttribute('data-row-color-hex', colorMeta.bg);
        tr.style.background = colorMeta.bg;
        tr.style.borderLeft = `3px solid ${colorMeta.border}`;

        const isPl = resolveUiFundAccountGroup(row) === 'PL_ACCOUNT';
        const colSet = isPl ? RECONCILE_2027_V23_1_UI_SPEC.plCols : RECONCILE_2027_V23_1_UI_SPEC.standardCols;
        const specialInfo = resolveRowSpecialScenario(row);
        const isCommitRow = isCommitPoolReconcileCategory(row.category30 || row.categoryLabel || '');
        const rowDraft = rowEditDrafts.get(txKey) || {
          confirmedCode: String(row.confirmedCodeCell || row.orderCode || ''),
          category30: String(row.category30Id || row.category30 || '')
        };

        const tdId = doc.createElement('td');
        tdId.append(
          el(doc, 'div', '', `${row.gdCode || row.txId || '—'} · ${formatDateVi(row.txDate)}`),
          ...(row.bankPayerName ? [el(doc, 'div', 'ops-help', `Bên chuyển (H/O): ${row.bankPayerName}`)] : [])
        );
        tr.appendChild(tdId);
        const tdSrc = doc.createElement('td');
        const srcRowTop = el(doc, 'div', 'ops-fin-inline-flex');
        srcRowTop.style.gap = '4px';
        srcRowTop.style.flexWrap = 'wrap';
        srcRowTop.append(
          createBankSourceBadgeEl(row),
          el(doc, 'span', 'ops-help', row.direction === 'OUT' ? 'Báo Nợ (Chi)' : 'Báo Có (Thu)')
        );
        tdSrc.append(
          srcRowTop,
          el(doc, 'span', `ops-fin-pill-tag ${colorMeta.tone}`, colorMeta.label)
        );
        if (row.direction === 'OUT') {
          const pcMf = resolveOutflowPcMatchFirstStatusUi(row);
          if (pcMf.badgeLabel) {
            const mfBadge = el(doc, 'div', `ops-rec-pc-mf-badge ${pcMf.badgeTone}`, pcMf.badgeLabel);
            mfBadge.setAttribute('data-pc-match-first-badge', 'true');
            mfBadge.setAttribute('data-pc-match-first-status', pcMf.statusKey);
            mfBadge.title = pcMf.detailText;
            tdSrc.appendChild(mfBadge);
          }
        }
        const recB26Badge = createBooking2026BadgeEl(row, { compact: true });
        if (recB26Badge) {
          recB26Badge.style.marginTop = '4px';
          tdSrc.appendChild(recB26Badge);
        }
        tr.appendChild(tdSrc);
        tr.appendChild(el(doc, 'td', 'is-num', formatVnd(row.amount || 0)));

        const tdCols = doc.createElement('td');
        tdCols.append(
          el(doc, 'span', 'ops-fin-pill-tag is-lavender', `${colSet.confirm}: ${rowDraft.confirmedCode || '—'}`),
          el(doc, 'span', 'ops-help', ` ${colSet.suggest}(chỉ đọc): ${row.suggestedCode || '—'} · ${colSet.category}: ${row.category30Label || row.category30 || '—'} · ${colSet.note}: ${row.note || row.description || '—'}`)
        );
        const voucherNumDisplay = row.webVoucherCode || row.voucherNo || row.linkedVoucherNo || row.matchedPcNo || '—';
        const voucherStatusDisplay = row.webSyncStatus || row.statusLabel || colorMeta.label;
        const allocAmtDisplay = Number(row.allocatedAmount || row.webVoucherAmount || 0) > 0
          ? formatVnd(row.allocatedAmount || row.webVoucherAmount)
          : '—';
        if (isPl) {
          const plSyncBadge = el(
            doc,
            'div',
            'ops-help',
            `${colSet.webVoucherCode || 'AC'} (Mã phiếu Web): ${voucherNumDisplay} · ${colSet.webSyncStatus || 'AD'} (Trạng thái): ${voucherStatusDisplay} · AE (Tiền phân bổ): ${allocAmtDisplay}`
          );
          plSyncBadge.setAttribute('data-pl-ac-ad', txKey);
          plSyncBadge.setAttribute('data-row-voucher-info', txKey);
          tdCols.appendChild(plSyncBadge);
        } else {
          const stdSyncBadge = el(
            doc,
            'div',
            'ops-help',
            `U (Mã phiếu): ${voucherNumDisplay} · V (Trạng thái): ${voucherStatusDisplay} · W (Tiền trên phiếu): ${allocAmtDisplay}`
          );
          stdSyncBadge.setAttribute('data-std-uvw', txKey);
          stdSyncBadge.setAttribute('data-row-voucher-info', txKey);
          tdCols.appendChild(stdSyncBadge);
        }

        // Clickable linked PT / PTC / PC voucher badges & order deep-links (M04/M06)
        const linkedVoucherNos = extractRowLinkedVoucherNos(row);
        const linkedOrderCodes = [];
        const pushOrderCode = (c) => {
          const clean = String(c || '').trim().toUpperCase();
          if (clean && !/^PC\d{3,}$/i.test(clean) && !linkedOrderCodes.includes(clean)) linkedOrderCodes.push(clean);
        };
        pushOrderCode(row.orderCode);
        if (Array.isArray(row.allocations)) row.allocations.forEach((a) => pushOrderCode(a?.orderCode));
        if (linkedVoucherNos.length > 0 || linkedOrderCodes.length > 0) {
          const linksRow = el(doc, 'div', 'ops-fin-inline-flex');
          linksRow.setAttribute('data-reconcile-row-links', txKey);
          linksRow.style.gap = '6px';
          linksRow.style.flexWrap = 'wrap';
          linksRow.style.marginTop = '4px';
          for (const vNo of linkedVoucherNos) {
            const vBadge = createLinkedVoucherBadgeEl(vNo);
            if (vBadge) linksRow.appendChild(vBadge);
          }
          for (const oCode of linkedOrderCodes) {
            const oBtn = createOrderDeepLinkEl(oCode, { label: `Đơn ${oCode}` });
            if (oBtn) linksRow.appendChild(oBtn);
          }
          tdCols.appendChild(linksRow);
        }

        if (canMutate && !isPersonaReadOnly) {
          const inlineEditRow = el(doc, 'div', 'ops-fin-inline-flex');
          inlineEditRow.style.flexWrap = 'wrap';
          inlineEditRow.style.gap = '6px';
          inlineEditRow.style.marginTop = '6px';

          const codeEditInp = doc.createElement('input');
          codeEditInp.type = 'text';
          codeEditInp.className = 'ops-input';
          codeEditInp.style.width = '155px';
          codeEditInp.placeholder = `Sửa ${colSet.confirm} (VD: TIMESBK0127)`;
          codeEditInp.value = rowDraft.confirmedCode;
          codeEditInp.setAttribute('data-field', 'rec-row-confirmed-code');
          codeEditInp.setAttribute('data-tx-id', txKey);
          codeEditInp.addEventListener('input', () => {
            rowEditDrafts.set(txKey, { confirmedCode: codeEditInp.value, category30: catEditSel.value });
          });

          const catEditSel = doc.createElement('select');
          catEditSel.className = 'ops-select';
          catEditSel.style.width = '175px';
          catEditSel.setAttribute('data-field', 'rec-row-category30');
          catEditSel.setAttribute('data-tx-id', txKey);
          const emptyCatOpt = doc.createElement('option');
          emptyCatOpt.value = '';
          emptyCatOpt.textContent = `-- ${colSet.category}: Loại thu/chi --`;
          catEditSel.appendChild(emptyCatOpt);
          const dirCats = filterCategories30ByDirection(row.direction === 'OUT' ? 'OUT' : 'IN');
          for (const dc of dirCats) {
            const optEl = doc.createElement('option');
            optEl.value = dc.id;
            optEl.textContent = dc.label;
            if (rowDraft.category30 === dc.id || normalizeAsciiTextKey(rowDraft.category30) === normalizeAsciiTextKey(dc.label)) {
              optEl.selected = true;
            }
            catEditSel.appendChild(optEl);
          }
          catEditSel.addEventListener('change', () => {
            rowEditDrafts.set(txKey, { confirmedCode: codeEditInp.value, category30: catEditSel.value });
          });

          inlineEditRow.append(codeEditInp, catEditSel);
          tdCols.appendChild(inlineEditRow);
        }

        if (specialInfo) {
          const scBadge = el(
            doc,
            'div',
            `ops-fin-pill-tag ${specialInfo.tone}`,
            `${specialInfo.label} (${specialInfo.accountingBucketLabel})`
          );
          scBadge.setAttribute('data-row-special-scenario', specialInfo.code);
          scBadge.setAttribute('data-accounting-bucket', specialInfo.accountingBucket);
          scBadge.style.marginTop = '4px';
          scBadge.style.display = 'inline-block';
          tdCols.appendChild(scBadge);
        }

        if (isCommitRow) {
          const currentContractId = String(row.commitContractId || row.contractId || '').trim();
          const currentPartnerName = String(row.commitPartnerName || row.partnerName || '').trim();
          const isTagged = Boolean(currentContractId && currentPartnerName);
          const draft = commitTagDrafts.get(txKey) || {
            contractId: currentContractId,
            partnerName: currentPartnerName
          };

          const commitBox = el(doc, 'div', 'ops-form-stack');
          commitBox.setAttribute('data-commit-pool-tag-box', txKey);
          commitBox.style.marginTop = '6px';
          commitBox.style.padding = '6px 8px';
          commitBox.style.borderRadius = '8px';
          commitBox.style.background = isTagged ? '#EFF6FF' : '#FFFBEB';
          commitBox.style.border = `1px solid ${isTagged ? '#BFDBFE' : '#FDE68A'}`;

          const statusPill = el(
            doc,
            'span',
            `ops-fin-pill-tag ${isTagged ? 'is-mint' : 'is-peach'}`,
            isTagged
              ? `HĐ Commit: ${currentContractId} · Đối tác: ${currentPartnerName}`
              : 'Chờ bổ sung HĐ Commit'
          );
          statusPill.setAttribute('data-commit-pool-status', isTagged ? 'tagged' : 'pending');
          commitBox.appendChild(statusPill);

          const inpRow = el(doc, 'div', 'ops-fin-inline-flex');
          inpRow.style.flexWrap = 'wrap';
          inpRow.style.gap = '6px';
          inpRow.style.marginTop = '4px';

          const contractInp = doc.createElement('input');
          contractInp.type = 'text';
          contractInp.className = 'ops-input';
          contractInp.style.width = '140px';
          contractInp.placeholder = 'Hợp đồng Commit (VD: CP01)';
          contractInp.value = draft.contractId;
          contractInp.disabled = !canMutate || isPersonaReadOnly;
          contractInp.setAttribute('data-field', 'commit-contract-id');
          contractInp.setAttribute('data-tx-id', txKey);
          contractInp.addEventListener('input', () => {
            commitTagDrafts.set(txKey, { contractId: contractInp.value, partnerName: partnerInp.value });
          });

          const partnerInp = doc.createElement('input');
          partnerInp.type = 'text';
          partnerInp.className = 'ops-input';
          partnerInp.style.width = '150px';
          partnerInp.placeholder = 'Đối tác góp cọc';
          partnerInp.value = draft.partnerName;
          partnerInp.disabled = !canMutate || isPersonaReadOnly;
          partnerInp.setAttribute('data-field', 'commit-partner-name');
          partnerInp.setAttribute('data-tx-id', txKey);
          partnerInp.addEventListener('input', () => {
            commitTagDrafts.set(txKey, { contractId: contractInp.value, partnerName: partnerInp.value });
          });

          const tagBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Gắn HĐ Commit');
          tagBtn.type = 'button';
          tagBtn.disabled = !canMutate || isPersonaReadOnly || busy;
          tagBtn.setAttribute('data-action', 'tag-commit-pool-bank-tx');
          tagBtn.setAttribute('data-tx-id', txKey);
          tagBtn.addEventListener('click', async () => {
            const cId = contractInp.value.trim();
            const pName = partnerInp.value.trim();
            if (!cId || !pName) {
              toast('Vui lòng nhập đầy đủ Hợp đồng Commit và Đối tác góp cọc.', 'warn');
              return;
            }
            if (typeof ctx.client?.tagCommitPoolBankTx !== 'function') {
              toast('Chưa kết nối API gắn HĐ Commit (tagCommitPoolBankTx).', 'error');
              return;
            }
            tagBtn.disabled = true;
            try {
              await ctx.client.tagCommitPoolBankTx({
                txId: txKey,
                commitContractId: cId,
                contractId: cId,
                partnerName: pName,
                sheetCategory: row.category30 || '',
                category30: row.category30 || '',
                direction: row.direction || '',
                amountVnd: Math.round(Number(row.amount) || 0)
              });
              row.commitContractId = cId;
              row.contractId = cId;
              row.commitPartnerName = pName;
              row.partnerName = pName;
              commitTagDrafts.set(txKey, { contractId: cId, partnerName: pName });
              toast(`Đã gắn giao dịch ${txKey} vào HĐ Commit ${cId} (${pName}).`, 'success');
              if (!destroyed) render();
            } catch (err) {
              toast(`Gắn HĐ Commit thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
              tagBtn.disabled = !canMutate || isPersonaReadOnly;
            }
          });

          inpRow.append(contractInp, partnerInp, tagBtn);
          commitBox.appendChild(inpRow);
          commitBox.appendChild(el(doc, 'div', 'ops-help', 'PA-B: Bảo toàn cột AJ:AM cho Quỹ Dự phòng.'));
          tdCols.appendChild(commitBox);
        }

        tr.appendChild(tdCols);

        const tdRight = doc.createElement('td');
        tdRight.textContent = `AF: ${row.reviewStatus || '—'} | AG: ${row.allocationControl || rowColor} | AI: ${row.directorParty || '—'} | AJ: ${row.reserveFundCode || '—'}`;
        tr.appendChild(tdRight);

        const tdSync = doc.createElement('td');
        const syncBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Đồng bộ dòng lên Sheet 2027');
        syncBtn.type = 'button';
        syncBtn.disabled = !canMutate || isPersonaReadOnly || busy;
        syncBtn.setAttribute('data-action', 'sync-reconcile-2027-sheet-row');
        syncBtn.addEventListener('click', async () => {
          if (!canMutate || isPersonaReadOnly) return;
          if (typeof ctx.client?.syncReconcile2027SheetRow !== 'function') {
            toast('Chưa kết nối API đồng bộ 2 chiều Sheet 2027.', 'error');
            return;
          }
          syncBtn.disabled = true;
          try {
            const grp = resolveUiFundAccountGroup(row);
            const curDraft = rowEditDrafts.get(txKey);
            const codeText = (curDraft ? curDraft.confirmedCode : (row.confirmedCodeCell || row.orderCode || '')).trim();
            const catVal = curDraft ? curDraft.category30 : (row.category30 || '');
            await ctx.client.syncReconcile2027SheetRow({
              txId: row.txId || row.gdCode,
              rowIndex: Math.max(2, Math.floor(Number(row.sheetRowIndex || row.rowIndex) || 2)),
              sheetRowIndex: Math.max(2, Math.floor(Number(row.sheetRowIndex || row.rowIndex) || 2)),
              fundAccountGroup: grp,
              accountGroup: grp,
              confirmedCode: codeText,
              confirmedCodeCell: codeText,
              category30: catVal,
              note: row.note || '',
              rowColorState: rowColor,
              ...(isPl ? {
                webVoucherCode: row.webVoucherCode || row.voucherNo || '',
                webSyncStatus: row.webSyncStatus || 'Đã đồng bộ'
              } : {
                ...(row.webVoucherCode || row.voucherNo ? {
                  webVoucherCode: row.webVoucherCode || row.voucherNo,
                  webSyncStatus: row.webSyncStatus || 'Đã đồng bộ',
                  voucherAmount: Math.max(0, Math.round(Number(row.allocatedAmount || row.amount) || 0))
                } : {})
              }),
              directorParty: row.directorParty || '',
              reserveFundCode: row.reserveFundCode || ''
            });
            row.confirmedCodeCell = codeText;
            if (catVal) row.category30 = catVal;
            toast(`Đã đồng bộ dòng ${row.gdCode || row.txId} lên Sheet 2027.`, 'success');
            if (!destroyed) render();
          } catch (err) {
            toast(`Đồng bộ Sheet 2027 thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
          } finally {
            syncBtn.disabled = !canMutate || isPersonaReadOnly;
          }
        });
        tdSync.appendChild(syncBtn);
        const recB26Btn = createBooking2026ButtonEl(row);
        if (recB26Btn) {
          recB26Btn.style.marginTop = '6px';
          recB26Btn.style.display = 'inline-block';
          tdSync.appendChild(recB26Btn);
        }
        tr.appendChild(tdSync);
        tbody.appendChild(tr);
      }
    }
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    tableCard.appendChild(tblWrap);
    rootWrap.appendChild(tableCard);

    // C. Closed-Period Adjustment Panel (Accountant creates in open period, Founder approves)
    const adjCard = el(doc, 'section', 'ops-card');
    adjCard.setAttribute('data-closed-period-adjustment-panel', 'true');
    adjCard.append(
      el(doc, 'h2', 'ops-section-title', 'Điều chỉnh kỳ đã khóa (Kế toán lập ở kỳ mở · Founder duyệt)'),
      el(doc, 'p', 'ops-help', 'Không sửa trực tiếp dữ liệu trong kỳ đã khóa. Kế toán lập bút toán điều chỉnh vào kỳ đang mở, gửi Founder phê duyệt và tự lưu vết kiểm toán.')
    );

    if (canMutate) {
      const adjForm = el(doc, 'form', 'ops-form-stack');
      adjForm.style.marginTop = '8px';
      const ag1 = el(doc, 'div', 'ops-grid-3');

      const fClosed = el(doc, 'label', 'ops-field');
      fClosed.appendChild(el(doc, 'span', 'ops-label', 'Kỳ đã khóa cần tham chiếu *'));
      const closedInp = doc.createElement('input');
      closedInp.type = 'month';
      closedInp.className = 'ops-input';
      closedInp.value = '2027-01';
      closedInp.setAttribute('data-field', 'adj-closed-period');
      fClosed.appendChild(closedInp);

      const fOpen = el(doc, 'label', 'ops-field');
      fOpen.appendChild(el(doc, 'span', 'ops-label', 'Kỳ đang mở ghi nhận *'));
      const openInp = doc.createElement('input');
      openInp.type = 'month';
      openInp.className = 'ops-input';
      openInp.value = '2027-02';
      openInp.setAttribute('data-field', 'adj-open-period');
      fOpen.appendChild(openInp);

      const fAdjAmt = el(doc, 'label', 'ops-field');
      fAdjAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền điều chỉnh (VND) *'));
      const adjAmtInp = doc.createElement('input');
      adjAmtInp.type = 'number';
      adjAmtInp.className = 'ops-input';
      adjAmtInp.placeholder = 'VD: 500000';
      adjAmtInp.setAttribute('data-field', 'adj-amount');
      fAdjAmt.appendChild(adjAmtInp);
      ag1.append(fClosed, fOpen, fAdjAmt);

      const fAdjReason = el(doc, 'label', 'ops-field');
      fAdjReason.appendChild(el(doc, 'span', 'ops-label', 'Lý do điều chỉnh kỳ đã khóa *'));
      const adjReasonInp = doc.createElement('input');
      adjReasonInp.type = 'text';
      adjReasonInp.className = 'ops-input';
      adjReasonInp.placeholder = 'VD: Điều chỉnh chênh lệch phí ngân hàng kỳ 2027-01 sang kỳ mở 2027-02';
      adjReasonInp.setAttribute('data-field', 'adj-reason');
      fAdjReason.appendChild(adjReasonInp);

      const adjAct = el(doc, 'div', 'ops-fin-modal-actions');
      const createAdjBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lập điều chỉnh kỳ đã khóa');
      createAdjBtn.type = 'submit';
      createAdjBtn.setAttribute('data-action', 'create-period-adjustment');
      adjAct.appendChild(createAdjBtn);

      adjForm.append(ag1, fAdjReason, adjAct);
      adjForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const amt = Math.round(Number(adjAmtInp.value) || 0);
        const reason = adjReasonInp.value.trim();
        if (!amt || reason.length < 3) {
          toast('Vui lòng nhập số tiền khác 0 và lý do điều chỉnh (tối thiểu 3 ký tự).', 'warn');
          return;
        }
        createAdjBtn.disabled = true;
        try {
          if (typeof ctx.client?.createPeriodAdjustment !== 'function') {
            throw new Error('Chưa kết nối API lập điều chỉnh kỳ đã khóa.');
          }
          const res = await ctx.client.createPeriodAdjustment({
            closedPeriodKey: closedInp.value,
            targetOpenPeriodKey: openInp.value,
            openPeriodKey: openInp.value,
            amount: amt,
            signedAmount: amt,
            beforeSnapshot: { closedPeriodKey: closedInp.value, amount: 0 },
            afterSnapshot: { targetOpenPeriodKey: openInp.value, amount: amt, reason },
            reason
          });
          periodAdjustments.unshift({
            adjustmentId: res?.adjustmentId || res?.adjustment?.adjustmentId || `PADJ_${Date.now()}`,
            closedPeriodKey: closedInp.value,
            openPeriodKey: openInp.value,
            amount: amt,
            reason,
            status: 'pending_founder_approval'
          });
          adjAmtInp.value = '';
          adjReasonInp.value = '';
          toast('Đã lập bút toán điều chỉnh kỳ đã khóa — chờ Founder duyệt.', 'success');
          render();
        } catch (err) {
          toast(`Lập điều chỉnh thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          createAdjBtn.disabled = false;
        }
      });
      adjCard.appendChild(adjForm);
    }

    if (periodAdjustments.length > 0 || isRealFounder) {
      const listEl = el(doc, 'div', 'ops-form-stack');
      listEl.style.marginTop = '10px';
      const displayAdj = periodAdjustments.length
        ? periodAdjustments
        : (Array.isArray(params?.periodAdjustments) ? params.periodAdjustments : []);
      for (const adj of displayAdj) {
        const row = el(doc, 'div', 'ops-fin-ledger-entry');
        const left = el(doc, 'div', '');
        left.append(
          el(doc, 'strong', '', `${adj.adjustmentId} · Kỳ khóa ${adj.closedPeriodKey} -> Kỳ mở ${adj.openPeriodKey} · ${formatVnd(adj.amount)}`),
          el(doc, 'div', 'ops-help', `${adj.reason || ''} · Trạng thái: ${adj.status === 'approved' ? 'Đã duyệt' : 'Chờ Founder duyệt'}`)
        );
        row.appendChild(left);
        if (isRealFounder && adj.status !== 'approved') {
          const apprBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Duyệt điều chỉnh kỳ đã khóa');
          apprBtn.type = 'button';
          apprBtn.setAttribute('data-action', 'approve-period-adjustment');
          apprBtn.addEventListener('click', async () => {
            apprBtn.disabled = true;
            try {
              if (typeof ctx.client?.approvePeriodAdjustment === 'function') {
                await ctx.client.approvePeriodAdjustment({ adjustmentId: adj.adjustmentId });
              }
              adj.status = 'approved';
              toast(`Founder đã phê duyệt điều chỉnh ${adj.adjustmentId}.`, 'success');
              render();
            } catch (err) {
              toast(`Phê duyệt thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
              apprBtn.disabled = false;
            }
          });
          row.appendChild(apprBtn);
        }
        listEl.appendChild(row);
      }
      adjCard.appendChild(listEl);
    }

    rootWrap.appendChild(adjCard);
    rootWrap.appendChild(buildPeriodPreCloseChecklistCard());
    return rootWrap;
  }

  function buildImportSheetsPanel() {
    const card = el(doc, 'section', 'ops-card');
    card.appendChild(el(doc, 'h2', 'ops-section-title', 'Nhập File Đối soát / File Vé máy bay & Sao kê NH'));
    card.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Tự động đồng bộ Thực thu/Thực chi theo Mã đơn nội bộ (orderCode), cập nhật Sổ quỹ theo cột Tình trạng (+chi / -thu), khóa chống trùng 3 tầng GDxxxx; dòng thiếu/trùng mã tự đẩy vào Hàng chờ đối soát.'
    ));

    const tabs = el(doc, 'div', 'ops-fin-pill-row');
    tabs.style.margin = '10px 0';
    [
      { key: 'reconcile_sheet', label: 'File Đối soát' },
      { key: 'flight_ticket_sheet', label: 'File Vé máy bay' },
      { key: 'bank_paste', label: 'Sao kê NH (CSV/TSV)' },
      { key: 'bank_manual', label: 'Thêm tay 1 dòng sao kê' }
    ].forEach((t) => {
      const b = el(doc, 'button', `ops-fin-pill-btn${importSubTab === t.key ? ' is-active' : ''}`, t.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        importSubTab = t.key;
        render();
      });
      tabs.appendChild(b);
    });
    card.appendChild(tabs);

    if (!canMutate) {
      return card;
    }

    if (importSubTab === 'reconcile_sheet' || importSubTab === 'flight_ticket_sheet') {
      const stripHost = el(doc, 'div', '');
      stripHost.appendChild(buildReconcile2027StatusStrip(Math.max(reconcile2027RowCount, transactions.length)));
      card.appendChild(stripHost);

      const form = el(doc, 'form', 'ops-form-stack');
      const isFlight = importSubTab === 'flight_ticket_sheet';

      const fAccGrp = el(doc, 'label', 'ops-field');
      fAccGrp.appendChild(el(doc, 'span', 'ops-label', 'Nguồn tiền ngân hàng mặc định (4 nguồn chuẩn)'));
      const agSel = doc.createElement('select');
      agSel.className = 'ops-select';
      populateGroupedAccountSelect(doc, agSel, {
        selectedValue: 'COMPANY_BANK',
        includeAll: false,
        includeOffset: false
      });
      fAccGrp.appendChild(agSel);

      const fArea = el(doc, 'label', 'ops-field');
      fArea.appendChild(el(
        doc,
        'span',
        'ops-label',
        isFlight
          ? 'Dán dòng File Vé máy bay (Ngày, IN/OUT, Số tiền, Mã đơn, Nhóm TK, Tình trạng, Mã Ref, Nội dung)'
          : 'Dán dòng File Đối soát (Ngày, IN/OUT, Số tiền, Mã đơn, Nhóm TK, Tình trạng, Mã Ref, Nội dung)'
      ));
      const area = doc.createElement('textarea');
      area.className = 'ops-textarea';
      area.rows = 5;
      area.placeholder = isFlight
        ? '2026-12-20, OUT, 3450000, TIMESBK9001, COMPANY_ACCOUNT, AG 2027, VNA-8821, Xuat ve khu hoi HAN-DAD'
        : '2027-01-05, OUT, 10000000, TIMESBK9001, COMPANY_BANK, AG 2027, FT9901, Ung quy AG 2027\n2027-01-05, IN, 10000000, TIMESBK9002, OTHER_SOURCE, Công nợ Giám đốc, FT9902, Thu ho khach';
      fArea.appendChild(area);

      const preview = el(doc, 'div', 'ops-help', 'Chưa có dòng dữ liệu hợp lệ.');
      const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', isFlight ? 'Nhập File Vé máy bay (0 dòng)' : 'Nhập File Đối soát (0 dòng)');
      submitBtn.type = 'submit';
      submitBtn.disabled = true;

      const updatePrev = () => {
        const rows = parseReconcileSheetLines(area.value, { defaultAccountGroup: agSel.value });
        const projectedRows = Math.max(rows.length, reconcile2027RowCount, transactions.length);
        stripHost.innerHTML = '';
        stripHost.appendChild(buildReconcile2027StatusStrip(projectedRows));
        const capState = computeReconcile2027BannerState(rows.length);
        submitBtn.textContent = `${isFlight ? 'Nhập File Vé máy bay' : 'Nhập File Đối soát'} (${rows.length} dòng)`;
        submitBtn.disabled = busy || rows.length === 0 || capState.overCapacity;
        const missingCode = rows.filter((r) => !r.orderCode).length;
        const fundRows = rows.filter((r) => r.statusColumnLabel).length;
        const capSuffix = capState.overCapacity
          ? ' · VƯỢT GIỚI HẠN 5.000 DÒNG (cần tách bớt).'
          : (capState.warnCapacity80 ? ` · Cảnh báo >= 80% (${capState.counterLabel}).` : '');
        preview.textContent = rows.length
          ? `Nhận diện ${rows.length} dòng · ${fundRows} dòng ghi Sổ quỹ Tình trạng · ${missingCode} dòng thiếu Mã đơn (sẽ đẩy vào Hàng chờ đối soát)${capSuffix}`
          : 'Chưa có dòng dữ liệu hợp lệ.';
      };
      area.addEventListener('input', updatePrev);
      agSel.addEventListener('change', updatePrev);

      form.append(fAccGrp, fArea, preview);
      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
      actRow.appendChild(submitBtn);
      form.appendChild(actRow);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy) return;
        const rows = parseReconcileSheetLines(area.value, { defaultAccountGroup: agSel.value });
        if (!rows.length) return;
        busy = true;
        submitBtn.disabled = true;
        try {
          if (typeof ctx.client.importReconcileSheetRows === 'function') {
            const res = await ctx.client.importReconcileSheetRows({
              sourceType: importSubTab,
              rows
            });
            const queued = Number(res?.reviewQueueCount ?? res?.queuedForReviewCount ?? res?.reviewQueueAdded ?? 0);
            toast(`Đã nhập ${rows.length} dòng (${queued} dòng chuyển Hàng chờ đối soát).`, 'success');
          } else {
            await ctx.client.importBankTransactions(rows);
            toast(`Đã nạp ${rows.length} giao dịch.`, 'success');
          }
          area.value = '';
          await loadAllData();
        } catch (err) {
          toast(`Nhập dữ liệu thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });
      card.appendChild(form);
    } else if (importSubTab === 'bank_paste') {
      const banks = getConfiguredBanks(ctx);
      const defaultBank = banks[0] || 'Tài khoản chính Times Travel';
      const pasteGuide = el(
        doc,
        'div',
        'ops-alert ops-alert-blue',
        'Hướng dẫn dán sao kê 4 nguồn tiền chuẩn: TK Công ty · TK PL · TK NTS · Nguồn khác. Khoản Bù trừ Quỹ/Công nợ NCC (SUPPLIER_FUND_OFFSET) được theo dõi tách riêng, không trộn vào 4 nguồn tiền ngân hàng.'
      );
      pasteGuide.setAttribute('data-bank-paste-4-sources', 'true');
      card.appendChild(pasteGuide);
      const form = el(doc, 'form', 'ops-form-stack');
      const cfgRow = el(doc, 'div', 'ops-grid-2');

      const fBank = el(doc, 'label', 'ops-field');
      fBank.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản ngân hàng mặc định'));
      const bankInput = doc.createElement('input');
      bankInput.type = 'text';
      bankInput.className = 'ops-input';
      bankInput.value = defaultBank;
      fBank.appendChild(bankInput);

      const fDir = el(doc, 'label', 'ops-field');
      fDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều mặc định'));
      const dirSel = doc.createElement('select');
      dirSel.className = 'ops-select';
      [
        { value: 'IN', label: 'IN — Tiền vào (Thu khách)' },
        { value: 'OUT', label: 'OUT — Tiền ra (Chi NCC)' }
      ].forEach((d) => {
        const o = doc.createElement('option');
        o.value = d.value;
        o.textContent = d.label;
        dirSel.appendChild(o);
      });
      fDir.appendChild(dirSel);
      cfgRow.append(fBank, fDir);

      const fArea = el(doc, 'label', 'ops-field');
      fArea.appendChild(el(doc, 'span', 'ops-label', 'Dán sao kê NH (Ngày, IN/OUT, Số tiền, TK NH, Mã Ref, Nội dung)'));
      const pasteArea = doc.createElement('textarea');
      pasteArea.className = 'ops-textarea';
      pasteArea.rows = 4;
      pasteArea.placeholder = '2026-12-20, IN, 7120000, VCB-0011, FT26354001, Nguyen Mai An TT 2 don';
      fArea.appendChild(pasteArea);

      const previewBox = el(doc, 'div', 'ops-help', 'Chưa có dòng dữ liệu hợp lệ.');
      const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Nạp sao kê (0 dòng)');
      submitBtn.type = 'submit';
      submitBtn.disabled = true;

      const updatePreview = () => {
        const rows = parseBankStatementLines(pasteArea.value, {
          defaultBankAccount: bankInput.value.trim() || defaultBank,
          defaultDirection: dirSel.value
        });
        submitBtn.textContent = `Nạp sao kê (${rows.length} dòng)`;
        submitBtn.disabled = busy || rows.length === 0;
        previewBox.textContent = rows.length ? `Nhận diện ${rows.length} giao dịch sao kê hợp lệ.` : 'Chưa có dòng dữ liệu hợp lệ.';
      };
      pasteArea.addEventListener('input', updatePreview);
      bankInput.addEventListener('input', updatePreview);
      dirSel.addEventListener('change', updatePreview);

      form.append(cfgRow, fArea, previewBox);
      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
      actRow.appendChild(submitBtn);
      form.appendChild(actRow);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy) return;
        const rows = parseBankStatementLines(pasteArea.value, {
          defaultBankAccount: bankInput.value.trim() || defaultBank,
          defaultDirection: dirSel.value
        });
        if (!rows.length) return;
        busy = true;
        submitBtn.disabled = true;
        try {
          await ctx.client.importBankTransactions(rows);
          toast(`Đã nạp thành công ${rows.length} giao dịch sao kê.`, 'success');
          pasteArea.value = '';
          await loadAllData();
        } catch (err) {
          toast(`Nạp sao kê lỗi: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });
      card.appendChild(form);
    } else {
      const banks = getConfiguredBanks(ctx);
      const defaultBank = banks[0] || 'Tài khoản chính Times Travel';
      const form = el(doc, 'form', 'ops-form-stack');
      const g1 = el(doc, 'div', 'ops-grid-3');

      const fDir = el(doc, 'label', 'ops-field');
      fDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều giao dịch *'));
      const dirSel = doc.createElement('select');
      dirSel.className = 'ops-select';
      [{ value: 'IN', label: 'IN — Tiền vào' }, { value: 'OUT', label: 'OUT — Tiền ra' }].forEach((d) => {
        const o = doc.createElement('option');
        o.value = d.value;
        o.textContent = d.label;
        dirSel.appendChild(o);
      });
      fDir.appendChild(dirSel);

      const fAmt = el(doc, 'label', 'ops-field');
      fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền (VND) *'));
      const amtInput = doc.createElement('input');
      amtInput.type = 'text';
      amtInput.inputMode = 'numeric';
      amtInput.className = 'ops-input';
      amtInput.placeholder = 'VD: 7.120.000';
      const manAmtErr = el(doc, 'div', 'ops-fin-vnd-err');
      manAmtErr.hidden = true;
      bindVndMoneyInput(amtInput, { allowEmpty: false, errorEl: manAmtErr });
      fAmt.append(amtInput, manAmtErr);

      const fDate = el(doc, 'label', 'ops-field');
      fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày'));
      const dateInput = doc.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'ops-input';
      dateInput.value = todayIso();
      fDate.appendChild(dateInput);
      g1.append(fDir, fAmt, fDate);

      const fDesc = el(doc, 'label', 'ops-field');
      fDesc.appendChild(el(doc, 'span', 'ops-label', 'Nội dung chuyển khoản *'));
      const descInput = doc.createElement('input');
      descInput.type = 'text';
      descInput.className = 'ops-input';
      descInput.placeholder = 'VD: Khach chuyen khoan 7.120.000 cho 2 don';
      fDesc.appendChild(descInput);

      const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Thêm giao dịch sao kê');
      saveBtn.type = 'submit';
      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
      actRow.appendChild(saveBtn);
      form.append(g1, fDesc, actRow);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const parsedAmt = parseStrictVndInput(amtInput.value, { allowEmpty: false });
        if (!parsedAmt.ok) {
          toast(parsedAmt.message || 'Định dạng số tiền VND không hợp lệ.', 'error');
          return;
        }
        const amount = parsedAmt.value;
        const description = descInput.value.trim();
        if (!Number.isFinite(amount) || amount <= 0 || !description) {
          toast('Vui lòng nhập Số tiền và Nội dung chuyển khoản.', 'error');
          return;
        }
        busy = true;
        saveBtn.disabled = true;
        try {
          await ctx.client.importBankTransactions([{
            direction: dirSel.value,
            amount,
            txDate: dateInput.value || todayIso(),
            bankAccount: defaultBank,
            txRef: `MAN-${Date.now()}`,
            description
          }]);
          toast('Đã thêm giao dịch sao kê (GD).', 'success');
          await loadAllData();
        } catch (err) {
          toast(`Lỗi thêm giao dịch: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });
      card.appendChild(form);
    }
    return card;
  }

  function buildFundLedgersPanel() {
    const card = el(doc, 'section', 'ops-card');
    card.setAttribute('data-panel', 'fund-ledgers');
    card.appendChild(el(doc, 'h2', 'ops-section-title', 'Sổ Quỹ & Công nợ NCC theo cột Tình trạng (+chi / -thu)'));
    card.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Quy ước dấu sổ quỹ: Phát sinh nợ (Chi) ghi cộng (+), Phát sinh có (Thu) ghi trừ (-). Không làm đảo chiều Thực thu / Thực chi gốc của đơn hàng.'
    ));

    // Aggregate by fundLabel (migrate legacy "Công nợ Linh Huy" -> "Công nợ Giám đốc" #22)
    const byFund = new Map();
    for (const item of fundLedgers) {
      const rawLabel = String(item?.fundLabel || item?.statusColumnLabel || item?.fundKey || 'Quỹ khác').trim();
      const normInfo = normalizeLegacyDirectorDebtLabel(rawLabel);
      const label = normInfo.label;
      if (!byFund.has(label)) {
        byFund.set(label, {
          label,
          isDirectorDebt: normInfo.isDirectorDebt,
          isLegacyMigrated: normInfo.isLegacyMigrated,
          balance: 0,
          entries: []
        });
      }
      const grp = byFund.get(label);
      if (normInfo.isLegacyMigrated) grp.isLegacyMigrated = true;
      const delta = Number(item?.signedDelta ?? (item?.direction === 'IN' ? -Math.abs(Number(item?.amount) || 0) : Math.abs(Number(item?.amount) || 0))) || 0;
      grp.balance += delta;
      grp.entries.push({ ...item, signedDelta: delta });
    }

    const groups = Array.from(byFund.values());
    if (!groups.length) {
      card.appendChild(el(doc, 'div', 'ops-fin-empty', 'Chưa có phát sinh Sổ quỹ theo cột Tình trạng (như AG 2027, Công nợ Giám đốc).'));
      return card;
    }

    const filterRow = el(doc, 'div', 'ops-fin-pill-row');
    filterRow.style.margin = '10px 0';
    const allPill = el(doc, 'button', `ops-fin-pill-btn${fundLabelFilter === 'ALL' ? ' is-active' : ''}`, `Tất cả quỹ (${groups.length})`);
    allPill.type = 'button';
    allPill.addEventListener('click', () => { fundLabelFilter = 'ALL'; pageStates.FUND_LEDGER.resetVisibleLimit(); render(); });
    filterRow.appendChild(allPill);
    for (const g of groups) {
      const b = el(doc, 'button', `ops-fin-pill-btn${fundLabelFilter === g.label ? ' is-active' : ''}`, `${g.label} (${formatVnd(g.balance, { showPlus: true })})`);
      b.type = 'button';
      b.addEventListener('click', () => { fundLabelFilter = g.label; pageStates.FUND_LEDGER.resetVisibleLimit(); render(); });
      filterRow.appendChild(b);
    }
    card.appendChild(filterRow);

    const qFund = searchQuery.trim().toLowerCase();
    const visibleGroups = groups.filter((g) => {
      if (fundLabelFilter !== 'ALL' && g.label !== fundLabelFilter) return false;
      if (qFund) {
        const hay = `${g.label} ${g.entries.map((e) => `${e.voucherNo || ''} ${e.gdCode || ''} ${e.orderCode || ''} ${e.description || ''} ${e.reason || ''}`).join(' ')}`.toLowerCase();
        if (!hay.includes(qFund)) return false;
      }
      return true;
    });
    const slicedFunds = pageStates.FUND_LEDGER.slice(visibleGroups);
    card.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: slicedFunds.totalCount,
        shownCount: slicedFunds.shownCount,
        unitLabel: 'phiếu',
        pageSize: slicedFunds.pageSize,
        options: RECONCILE_PAGE_SIZE_OPTIONS,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageStates.FUND_LEDGER.setPageSize(nextSize);
          render();
        }
      })
    );

    const listWrap = el(doc, 'div', 'ops-form-stack');
    for (const g of slicedFunds.items) {
      const box = el(doc, 'div', 'ops-fin-m-card');
      const top = el(doc, 'div', 'ops-fin-m-card-top');
      const titleBadgeWrap = el(doc, 'div', 'ops-fin-inline-flex');
      titleBadgeWrap.appendChild(el(doc, 'span', 'ops-fin-pill-tag is-lavender', g.label));
      if (g.isDirectorDebt) {
        const dirLink = el(
          doc,
          'button',
          'ops-btn ops-btn-outline ops-btn-sm',
          'Mở Công nợ Giám đốc (#22)'
        );
        dirLink.type = 'button';
        dirLink.setAttribute('data-legacy-director-debt-link', 'true');
        dirLink.addEventListener('click', () => {
          if (typeof ctx.onOpenFinanceSection === 'function') {
            ctx.onOpenFinanceSection('debts', { subTab: 'director_debt' });
          }
        });
        titleBadgeWrap.appendChild(dirLink);
      }
      top.append(
        titleBadgeWrap,
        el(doc, 'strong', `ops-fin-m-amount ${g.balance >= 0 ? 'is-terracotta' : 'is-emerald'}`, formatVnd(g.balance, { showPlus: true }))
      );
      box.appendChild(top);

      const maxEntries = slicedFunds.isProgressiveAll ? g.entries.length : 12;
      for (const e of g.entries.slice(0, maxEntries)) {
        const line = el(doc, 'div', 'ops-fin-ledger-entry');
        const left = el(doc, 'div', '');
        left.append(
          el(doc, 'strong', '', `${e.voucherNo || e.gdCode || e.orderCode || 'Phát sinh'} · ${e.direction === 'IN' ? 'Thu (-)' : 'Chi (+)'}`),
          el(doc, 'div', 'ops-help', `${formatDateVi(e.txDate || e.createdAt)} · ${e.description || e.reason || ''}`)
        );
        const right = el(doc, 'strong', e.signedDelta >= 0 ? 'is-terracotta' : 'is-emerald', formatVnd(e.signedDelta, { showPlus: true }));
        line.append(left, right);
        box.appendChild(line);
      }
      listWrap.appendChild(box);
    }
    card.appendChild(listWrap);
    if (slicedFunds.isProgressiveAll && slicedFunds.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: slicedFunds.remainingCount,
        batchSize: 100,
        unitLabel: 'phiếu',
        onLoadMore: () => {
          pageStates.FUND_LEDGER.loadMore();
          render();
        }
      });
      if (moreBtn) card.appendChild(moreBtn);
    }
    return card;
  }

  function buildReviewQueuePanel({ embedded = false } = {}) {
    const card = el(doc, 'section', 'ops-card');
    card.setAttribute('data-panel', 'review-queue');
    card.setAttribute('data-ops-reconcile-review-queue', 'true');
    if (embedded) card.setAttribute('data-review-queue-embedded', 'true');

    const allOpenItems = getOpenReviewQueueItems();
    const countsBySrc = { ALL: allOpenItems.length, COMPANY_BANK: 0, PL_ACCOUNT: 0, NTS_ACCOUNT: 0, OTHER_SOURCE: 0 };
    for (const it of allOpenItems) {
      const grp = resolveUiFundAccountGroup(it);
      if (countsBySrc[grp] !== undefined) countsBySrc[grp] += 1;
    }

    card.appendChild(
      el(
        doc,
        'h2',
        'ops-section-title',
        `Hàng chờ đối soát lỗi / chưa đủ chứng cứ — ops_reconcile_review_queue (${allOpenItems.length})`
      )
    );
    card.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Hiển thị toàn bộ dòng sao kê 4 nguồn chưa đủ chứng cứ hoặc lỗi (thiếu mã bút toán, sai ngày, sai năm ≠ 2027, thiếu mã đơn, trùng bút toán). Hệ thống tuyệt đối không tự lập PT/PC và không ẩn các dòng lỗi về 0.'
    ));

    // Prominent non-zero summary strip whenever any error rows exist
    const summaryStrip = el(
      doc,
      'div',
      allOpenItems.length > 0 ? 'ops-alert ops-alert-red' : 'ops-alert ops-alert-blue'
    );
    summaryStrip.setAttribute('data-review-queue-summary', 'true');
    summaryStrip.setAttribute('data-review-queue-total-open', String(allOpenItems.length));
    summaryStrip.style.margin = '8px 0';
    summaryStrip.textContent = allOpenItems.length > 0
      ? `Đang có ${allOpenItems.length} dòng sao kê lỗi / chưa đủ chứng cứ trên 4 nguồn (TK công ty: ${countsBySrc.COMPANY_BANK} · TK PL: ${countsBySrc.PL_ACCOUNT} · TK NTS: ${countsBySrc.NTS_ACCOUNT} · Nguồn khác: ${countsBySrc.OTHER_SOURCE}).`
      : 'Hiện chưa có dòng sao kê lỗi / chưa đủ chứng cứ nào trong hàng chờ đối soát.';
    card.appendChild(summaryStrip);

    // 4-Source filter tabs + Error-type filter
    const filtBar = el(doc, 'div', 'ops-fin-m-card-top');
    filtBar.style.flexWrap = 'wrap';
    filtBar.style.gap = '8px';
    filtBar.style.margin = '8px 0';

    const srcTabs = el(doc, 'div', 'ops-rec-source-tabs');
    srcTabs.setAttribute('data-review-queue-source-tabs', '4');
    srcTabs.style.margin = '0';
    [
      { id: 'ALL', label: 'Tất cả 4 nguồn' },
      ...RECONCILE_4_BANK_SOURCES_UI.map((s) => ({ id: s.id, label: s.label }))
    ].forEach((st) => {
      const isAct = reviewQueueSourceFilter === st.id;
      const b = el(doc, 'button', `ops-fin-pill-btn${isAct ? ' is-active' : ''}`, `${st.label} (${countsBySrc[st.id] || 0})`);
      b.type = 'button';
      b.setAttribute('data-review-source-tab', st.id);
      b.addEventListener('click', () => {
        reviewQueueSourceFilter = st.id;
        pageStates.REVIEW_QUEUE.resetVisibleLimit();
        render();
      });
      srcTabs.appendChild(b);
    });

    const errSel = doc.createElement('select');
    errSel.className = 'ops-select';
    errSel.style.width = 'auto';
    errSel.setAttribute('aria-label', 'Lọc theo mã lỗi đối soát');
    errSel.setAttribute('data-review-queue-error-filter', 'true');
    [
      { value: 'ALL', label: 'Tất cả loại lỗi' },
      { value: 'missing_tx_ref', label: 'Thiếu mã bút toán (missing_tx_ref)' },
      { value: 'invalid_date', label: 'Ngày không hợp lệ (invalid_date)' },
      { value: 'wrong_year_not_2027', label: 'Sai năm ≠ 2027 (wrong_year_not_2027)' },
      { value: 'missing_code', label: 'Thiếu mã đơn (missing_code)' },
      { value: 'duplicate_tx_ref', label: 'Trùng mã bút toán (duplicate_tx_ref)' },
      { value: 'invalid_amount', label: 'Số tiền không hợp lệ (invalid_amount)' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (reviewQueueErrorFilter === opt.value) o.selected = true;
      errSel.appendChild(o);
    });
    errSel.addEventListener('change', () => {
      reviewQueueErrorFilter = errSel.value || 'ALL';
      pageStates.REVIEW_QUEUE.resetVisibleLimit();
      render();
    });
    filtBar.append(srcTabs, errSel);
    card.appendChild(filtBar);

    const qReview = searchQuery.trim().toLowerCase();
    const openItems = allOpenItems.filter((it) => {
      const itemErrors = extractReconcileReviewItemErrors(it);
      const hasDateOrYearError = itemErrors.some((e) => e.canonicalCode === 'invalid_date' || e.canonicalCode === 'wrong_year_not_2027');
      if (reviewQueueSourceFilter !== 'ALL' && resolveUiFundAccountGroup(it) !== reviewQueueSourceFilter) {
        return false;
      }
      if (reviewQueueErrorFilter !== 'ALL' && !itemErrors.some((e) => e.canonicalCode === reviewQueueErrorFilter)) {
        return false;
      }
      // M03: NEVER hide invalid_date / wrong_year_not_2027 error rows due to monthFilter!
      if (monthFilter && !hasDateOrYearError) {
        const dt = String(it?.txDate || it?.createdAt || '').slice(0, 7);
        if (dt && dt !== monthFilter) return false;
      }
      if (qReview) {
        const errText = itemErrors.map((e) => `${e.canonicalCode} ${e.label}`).join(' ');
        const hay = `${it?.bankTxRef || ''} ${it?.itemId || ''} ${it?.id || ''} ${it?.suggestedOrderCode || ''} ${it?.orderCode || ''} ${it?.bankPayerName || ''} ${it?.description || ''} ${it?.reason || ''} ${errText}`.toLowerCase();
        if (!hay.includes(qReview)) return false;
      }
      return true;
    });

    const slicedReview = pageStates.REVIEW_QUEUE.slice(openItems);
    card.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: slicedReview.totalCount,
        shownCount: slicedReview.shownCount,
        unitLabel: 'giao dịch',
        pageSize: slicedReview.pageSize,
        options: RECONCILE_PAGE_SIZE_OPTIONS,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageStates.REVIEW_QUEUE.setPageSize(nextSize);
          render();
        }
      })
    );

    if (!openItems.length) {
      if (allOpenItems.length > 0) {
        const filtEmpty = el(doc, 'div', 'ops-alert ops-alert-amber');
        filtEmpty.setAttribute('data-review-queue-filtered-empty', 'true');
        filtEmpty.append(
          el(doc, 'span', '', `Không có dòng lỗi khớp bộ lọc hiện tại — vẫn đang có ${allOpenItems.length} dòng lỗi / chưa đủ chứng cứ trên toàn bộ 4 nguồn (không ẩn về 0). `),
          (() => {
            const rst = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', `Hiện đủ ${allOpenItems.length} dòng lỗi`);
            rst.type = 'button';
            rst.addEventListener('click', () => {
              reviewQueueSourceFilter = 'ALL';
              reviewQueueErrorFilter = 'ALL';
              searchQuery = '';
              render();
            });
            return rst;
          })()
        );
        card.appendChild(filtEmpty);
      } else {
        card.appendChild(el(doc, 'div', 'ops-fin-empty', 'Không có dòng nào đang chờ kiểm tra đối soát.'));
      }
      return card;
    }

    const sheetIdCfg = String(ctx.bootstrap?.config?.reconcile2027SheetId || DEFAULT_RECONCILE_2027_SHEET_ID).trim() || DEFAULT_RECONCILE_2027_SHEET_ID;
    const list = el(doc, 'div', 'ops-form-stack');
    for (const item of slicedReview.items) {
      const itemErrors = extractReconcileReviewItemErrors(item);
      const srcMeta = resolveBankSourceMetaUi(item);
      const rowNum = Number(item.sheetRowIndex || item.rowIndex || 0);
      const dir = normalizeDirection(item.direction || 'IN', item.amount || 0);
      const box = el(doc, 'article', 'ops-fin-m-card');
      box.setAttribute('data-review-queue-item', String(item.itemId || item.reviewId || item.id || ''));
      box.setAttribute('data-review-source', srcMeta.id);
      box.style.borderLeft = itemErrors.some((e) => e.severity === 'danger') ? '4px solid #DC2626' : '4px solid #D97706';

      const top = el(doc, 'div', 'ops-fin-m-card-top');
      const topBadges = el(doc, 'div', 'ops-fin-inline-flex');
      topBadges.style.gap = '6px';
      topBadges.style.flexWrap = 'wrap';
      topBadges.appendChild(createBankSourceBadgeEl(item));
      if (rowNum > 0) {
        topBadges.appendChild(el(doc, 'span', 'ops-fin-pill-tag is-lavender', `Hàng ${rowNum}`));
      }
      topBadges.appendChild(el(doc, 'span', 'ops-fin-pill-tag is-muted', dir === 'OUT' ? 'Báo Nợ (Chi)' : 'Báo Có (Thu)'));
      top.append(
        topBadges,
        el(doc, 'strong', 'ops-fin-m-amount', formatVnd(item.amount ?? item.amountVnd ?? 0))
      );
      box.appendChild(top);

      // Explicit Vietnamese error reasons badges (ALL reasons preserved, never hidden)
      const errBadgesRow = el(doc, 'div', 'ops-fin-pill-row');
      errBadgesRow.setAttribute('data-review-error-reasons', 'true');
      errBadgesRow.style.margin = '6px 0';
      for (const er of itemErrors) {
        const pill = el(
          doc,
          'span',
          `ops-fin-pill-tag ${er.severity === 'danger' ? 'is-danger' : 'is-peach'}`,
          er.label
        );
        pill.setAttribute('data-error-reason-code', er.canonicalCode);
        if (er.detail) pill.title = er.detail;
        errBadgesRow.appendChild(pill);
      }
      const rqB26Badge = createBooking2026BadgeEl(item, { compact: true });
      if (rqB26Badge) errBadgesRow.appendChild(rqB26Badge);
      box.appendChild(errBadgesRow);

      const txRefDisplay = String(item.bankTxRef || item.txRef || '').trim() || 'Thiếu mã bút toán (trống cột J/F)';
      const rawDateDisplay = String(item.rawTxDate || item.txDate || item.statementDate || '').trim();
      const dateText = rawDateDisplay
        ? (/^\d{4}-\d{2}-\d{2}/.test(rawDateDisplay) ? formatDateVi(rawDateDisplay) : rawDateDisplay)
        : 'Trống / Ngày không hợp lệ';
      box.append(
        el(doc, 'div', 'ops-fin-m-code', `Bút toán: ${txRefDisplay} · Ngày sao kê: ${dateText}`),
        ...(item.bankPayerName ? [el(doc, 'div', 'ops-fin-m-meta', `Bên chuyển / Đối tác (cột H/O): ${item.bankPayerName}`)] : []),
        el(doc, 'div', 'ops-fin-m-meta', item.description || item.content || item.errorMessage || item.reason || '')
      );

      // Outflow PC match-first hint if applicable + linked voucher/order deep-links + Sheet tab link
      const linksRow = el(doc, 'div', 'ops-fin-inline-flex');
      linksRow.style.gap = '6px';
      linksRow.style.flexWrap = 'wrap';
      linksRow.style.marginTop = '4px';
      for (const vNo of extractRowLinkedVoucherNos(item)) {
        const vBadge = createLinkedVoucherBadgeEl(vNo);
        if (vBadge) linksRow.appendChild(vBadge);
      }
      const itemOrderCode = String(item.orderCode || item.suggestedOrderCode || '').trim().toUpperCase();
      if (itemOrderCode && !/^PC\d{3,}$/i.test(itemOrderCode)) {
        const oBtn = createOrderDeepLinkEl(itemOrderCode, { label: `Đơn ${itemOrderCode}` });
        if (oBtn) linksRow.appendChild(oBtn);
      }
      const sheetLink = doc.createElement('a');
      sheetLink.href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetIdCfg)}/edit#gid=${srcMeta.sheetGid}`;
      sheetLink.target = '_blank';
      sheetLink.rel = 'noopener noreferrer';
      sheetLink.className = 'ops-btn ops-btn-outline ops-btn-sm';
      sheetLink.textContent = `Mở tab ${srcMeta.tabName} trên Sheet 2027`;
      linksRow.appendChild(sheetLink);
      box.appendChild(linksRow);

      if (canMutate && typeof ctx.client.resolveReconcileReviewItem === 'function') {
        const actRow = el(doc, 'div', 'ops-fin-m-card-foot');
        const codeInp = doc.createElement('input');
        codeInp.type = 'text';
        codeInp.className = 'ops-input';
        codeInp.style.maxWidth = '170px';
        codeInp.placeholder = dir === 'OUT' ? 'Nhập PCxxxx hoặc TIMESBK...' : 'Nhập mã TIMESBK...';
        codeInp.value = String(item.suggestedOrderCode || item.orderCode || item.matchedPcNo || '');

        const btnGroup = el(doc, 'div', 'ops-fin-inline-flex');
        const resolveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Gán đơn & Xác nhận');
        resolveBtn.type = 'button';
        resolveBtn.disabled = busy;
        resolveBtn.addEventListener('click', async () => {
          const targetCode = codeInp.value.trim().toUpperCase();
          if (!targetCode) {
            toast('Vui lòng nhập mã đơn nội bộ hoặc mã PC để gắn dòng này.', 'warn');
            return;
          }
          busy = true;
          render();
          try {
            await ctx.client.resolveReconcileReviewItem({
              itemId: item.itemId || item.reviewId || item.id,
              resolution: /^PC\d{3,}$/i.test(targetCode) ? 'match_pc' : 'allocate_order',
              orderCode: targetCode,
              pcVoucherNo: /^PC\d{3,}$/i.test(targetCode) ? targetCode : ''
            });
            toast(`Đã gắn dòng đối soát vào ${targetCode}.`, 'success');
            await loadAllData();
          } catch (err) {
            toast(`Xử lý thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
          } finally {
            busy = false;
            if (!destroyed) render();
          }
        });

        const dismissBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Bỏ qua trùng');
        dismissBtn.type = 'button';
        dismissBtn.disabled = busy;
        dismissBtn.addEventListener('click', async () => {
          busy = true;
          render();
          try {
            await ctx.client.resolveReconcileReviewItem({
              itemId: item.itemId || item.reviewId || item.id,
              resolution: 'mark_duplicate'
            });
            toast('Đã đánh dấu bỏ qua dòng trùng.', 'success');
            await loadAllData();
          } catch (err) {
            toast(`Thao tác thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
          } finally {
            busy = false;
            if (!destroyed) render();
          }
        });

        btnGroup.append(resolveBtn, dismissBtn);
        const rqB26Btn = createBooking2026ButtonEl(item);
        if (rqB26Btn) btnGroup.appendChild(rqB26Btn);
        actRow.append(codeInp, btnGroup);
        box.appendChild(actRow);
      } else {
        const rqB26BtnOnly = createBooking2026ButtonEl(item);
        if (rqB26BtnOnly) {
          const b26ActRow = el(doc, 'div', 'ops-fin-m-card-foot');
          b26ActRow.appendChild(rqB26BtnOnly);
          box.appendChild(b26ActRow);
        }
      }
      list.appendChild(box);
    }
    card.appendChild(list);
    if (slicedReview.isProgressiveAll && slicedReview.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: slicedReview.remainingCount,
        batchSize: 100,
        unitLabel: 'giao dịch',
        onLoadMore: () => {
          pageStates.REVIEW_QUEUE.loadMore();
          render();
        }
      });
      if (moreBtn) card.appendChild(moreBtn);
    }
    return card;
  }

  function buildQrStaffPointsPanel() {
    const card = el(doc, 'section', 'ops-card');
    card.setAttribute('data-panel', 'qr-staff-points');
    card.setAttribute('data-qr-staff-points-section', 'true');

    const headRow = el(doc, 'div', 'ops-fin-m-card-top');
    headRow.append(
      el(doc, 'h2', 'ops-section-title', 'Điểm QR nhân sự'),
      el(
        doc,
        'span',
        `ops-fin-pill-tag ${qrStaffPointsData.mbAutoReceiptLiveEnabled ? 'is-mint' : 'is-peach'}`,
        qrStaffPointsData.mbAutoReceiptLiveEnabled
          ? 'Tự lập phiếu QR Live: ĐANG BẬT'
          : 'Tự lập phiếu QR Live: ĐANG TẮT (chờ chứng nhận MB Bank)'
      )
    );
    card.appendChild(headRow);

    const policyNote = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      'Quy tắc điểm QR (+1 điểm/đơn): Khi Tingee xác nhận giao dịch QR thành công, tự cộng +1 điểm cho Sales phụ trách đơn (tối đa 1 điểm/đơn gốc dù khách chuyển nhiều lần · Chi phí Marketing, không trừ hoa hồng). Chuyển khoản thường hoặc chỉ tạo QR chưa thanh toán được 0 điểm QR.'
    );
    policyNote.style.margin = '8px 0 12px';
    card.appendChild(policyNote);

    const byBranch = Array.isArray(qrStaffPointsData.byBranch) ? qrStaffPointsData.byBranch : [];
    const byMonth = Array.isArray(qrStaffPointsData.byMonth) ? qrStaffPointsData.byMonth : [];
    if (byBranch.length || byMonth.length) {
      const strip = el(doc, 'div', 'ops-qr-breakdown-strip');
      strip.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px;font-size:12px;';
      byBranch.forEach((b) => {
        const pill = el(doc, 'span', '', `VP ${b.branch}: ${b.qrAutoPaidOrdersCount} đơn QR (+${b.qrPointsTotal}đ)`);
        pill.style.cssText = 'padding:3px 9px;border-radius:999px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-weight:600;';
        strip.appendChild(pill);
      });
      byMonth.forEach((m) => {
        const pill = el(doc, 'span', '', `Tháng ${m.month}: ${m.qrAutoPaidOrdersCount} đơn QR (+${m.qrPointsTotal}đ)`);
        pill.style.cssText = 'padding:3px 9px;border-radius:999px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-weight:600;';
        strip.appendChild(pill);
      });
      card.appendChild(strip);
    }

    const rows = Array.isArray(qrStaffPointsData.rows) ? qrStaffPointsData.rows : [];
    const tableWrap = el(doc, 'div', 'ops-table-wrap');
    const table = el(doc, 'table', 'ops-table');
    table.setAttribute('data-qr-staff-points-table', 'true');
    const thead = doc.createElement('thead');
    const trHead = doc.createElement('tr');
    ['Mã NV', 'Nhân sự', 'Văn phòng', 'Đơn QR thành công', 'Điểm QR (+1/đơn)', 'Chi phí Marketing'].forEach((h) => {
      const th = doc.createElement('th');
      th.textContent = h;
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    if (!rows.length) {
      const tr = doc.createElement('tr');
      const td = doc.createElement('td');
      td.colSpan = 6;
      td.className = 'ops-help';
      td.textContent = 'Chưa có đơn hàng xác nhận thanh toán qua QR Tingee trong kỳ này (chuyển khoản thường được 0 điểm QR).';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of rows) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-qr-staff-row', String(r.staffId || ''));
        const cells = [
          String(r.staffId || '—'),
          String(r.salesName || r.salesEmail || '—'),
          String(r.branch || '—'),
          String(Number(r.qrAutoPaidOrdersCount) || 0),
          `+${Number(r.qrPointsTotal) || 0} điểm`,
          `${formatVnd(Number(r.qrPointsValueVnd) || (Number(r.qrPointsTotal) || 0) * 1000)} (Chi phí Marketing)`
        ];
        cells.forEach((txt) => {
          const td = doc.createElement('td');
          td.textContent = txt;
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    card.appendChild(tableWrap);
    return card;
  }

  function buildOrderByCodeMap() {
    const map = new Map();
    for (const o of orders) {
      const code = String(o?.orderCode || '').trim().toUpperCase();
      if (code) map.set(code, o);
    }
    return map;
  }

  function matchesBranchFilter(item, orderByCodeMap = null) {
    if (!branchFilter) return true;
    const directBranch = item?.officeBranchCode || item?.branch || item?.branchCode || item?.branchOffice || item?.officeCode || item?.office || '';
    let resolvedRaw = directBranch;
    if (!resolvedRaw && orderByCodeMap && item?.orderCode) {
      const linked = orderByCodeMap.get(String(item.orderCode).trim().toUpperCase());
      if (linked) resolvedRaw = linked.branchCode || linked.branch || linked.officeCode || '';
    }
    return normalizeReconcileBranchCode(resolvedRaw) === branchFilter;
  }

  function matchesPeriodAndDateFilter(rawDateVal) {
    if (!dateFromFilter && !dateToFilter && !monthFilter) return true;
    const s = String(rawDateVal || '').trim();
    if (!s) return true;
    const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(s);
    const ymMatch = /^(\d{4}-\d{2})/.exec(s);
    const dtIso = isoMatch ? isoMatch[1] : '';
    const dtYm = ymMatch ? ymMatch[1] : '';
    if (!dtIso && !dtYm) return true;
    if (dateFromFilter || dateToFilter) {
      if (dtIso) {
        if (dateFromFilter && dtIso < dateFromFilter) return false;
        if (dateToFilter && dtIso > dateToFilter) return false;
        return true;
      }
      if (dtYm) {
        if (dateFromFilter && dtYm < dateFromFilter.slice(0, 7)) return false;
        if (dateToFilter && dtYm > dateToFilter.slice(0, 7)) return false;
        return true;
      }
    }
    if (monthFilter && dtYm && dtYm !== monthFilter) return false;
    return true;
  }

  function formatActiveDateFilterLabel() {
    if (periodFilter === 'this_year' && dateFromFilter) {
      return `Năm ${dateFromFilter.slice(0, 4)}`;
    }
    if (periodFilter === 'custom' && dateFromFilter && dateToFilter) {
      return `Kỳ ${formatIsoDisplayDdMmYyyy(dateFromFilter)} - ${formatIsoDisplayDdMmYyyy(dateToFilter)}`;
    }
    if (periodFilter === 'today' && dateFromFilter) {
      return `Hôm nay (${formatIsoDisplayDdMmYyyy(dateFromFilter)})`;
    }
    if (monthFilter) {
      const [y, m] = monthFilter.split('-');
      return `Tháng ${m}/${y}`;
    }
    if (dateFromFilter || dateToFilter) {
      return `${dateFromFilter ? formatIsoDisplayDdMmYyyy(dateFromFilter) : '...'} - ${dateToFilter ? formatIsoDisplayDdMmYyyy(dateToFilter) : '...'}`;
    }
    return '';
  }

  function renderThuChiMode() {
    const q = searchQuery.trim().toLowerCase();
    const orderByCodeMap = buildOrderByCodeMap();
    const matchesCommonFilters = (item) => {
      if (accountGroupFilter !== 'ALL') {
        const rawFilter = String(accountGroupFilter || '').toUpperCase();
        const fundGrp = resolveUiFundAccountGroup(item);
        const rawItemGrp = String(item?.accountGroup || 'COMPANY_ACCOUNT').toUpperCase();
        if (['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE', 'SUPPLIER_FUND_OFFSET'].includes(rawFilter)) {
          if (fundGrp !== rawFilter) return false;
        } else if (rawFilter === 'COMPANY_ACCOUNT') {
          if (rawItemGrp !== 'COMPANY_ACCOUNT' && fundGrp !== 'COMPANY_BANK') return false;
        } else if (rawItemGrp !== rawFilter) {
          return false;
        }
      }
      if (!matchesBranchFilter(item, orderByCodeMap)) return false;
      const rawDt = item?.voucherDate || item?.statementDate || item?.txDate || item?.createdAt || '';
      if (!matchesPeriodAndDateFilter(rawDt)) return false;
      if (q) {
        const hay = `${item?.voucherNo || ''} ${item?.gdCode || ''} ${item?.txRef || ''} ${item?.orderCode || ''} ${item?.partyName || ''} ${item?.payerName || ''} ${item?.receiverName || ''} ${item?.description || ''} ${item?.reason || ''} ${item?.salesName || ''} ${item?.qrRef || ''} ${item?.bankRef || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    function findMatchedDebitTxForPc(v) {
      if (v?.matchedBankTransaction && typeof v.matchedBankTransaction === 'object') return v.matchedBankTransaction;
      if (v?.reconciledBankTx && typeof v.reconciledBankTx === 'object') return v.reconciledBankTx;
      const candidateIds = [v?.reconciledBankTxId, v?.linkedBankTxId, v?.bankTxId]
        .map((x) => String(x || '').trim().toUpperCase())
        .filter(Boolean);
      if (candidateIds.length > 0) {
        const found = transactions.find((t) => {
          const tid = String(t.txId || '').trim().toUpperCase();
          const gd = String(t.gdCode || '').trim().toUpperCase();
          return candidateIds.includes(tid) || (gd && candidateIds.includes(gd));
        });
        if (found) return found;
      }
      const pcCode = String(v?.voucherNo || '').trim().toUpperCase();
      if (pcCode) {
        const alloc = allocations.find((a) => String(a?.voucherNo || a?.pcVoucherNo || '').trim().toUpperCase() === pcCode);
        if (alloc && alloc.txId) {
          const found = transactions.find((t) => String(t.txId || '').trim().toUpperCase() === String(alloc.txId).trim().toUpperCase());
          if (found) return found;
        }
        const byDesc = transactions.find((t) => t.direction === 'OUT' && String(t.description || '').toUpperCase().includes(pcCode));
        if (byDesc) return byDesc;
      }
      return null;
    }

    function openPcDocumentModal(v, mau4) {
      closeModal();
      const backdrop = el(doc, 'div', 'ops-modal-backdrop');
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeModal();
      });
      const modal = el(doc, 'div', 'ops-modal');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', `Chứng từ ${mau4.pcNo}`);
      modal.setAttribute('data-modal', 'pc-document-detail');

      const mHead = el(doc, 'div', 'ops-modal-head');
      mHead.appendChild(el(doc, 'h3', 'ops-modal-title', `Chứng từ · Phiếu chi ${mau4.pcNo}`));
      const closeX = el(doc, 'button', 'ops-modal-close', '\u00d7');
      closeX.type = 'button';
      closeX.setAttribute('aria-label', 'Đóng');
      closeX.addEventListener('click', closeModal);
      mHead.appendChild(closeX);

      const kv = el(doc, 'div', 'ops-pc-mau4-kv');
      [
        ['Nhà cung cấp / Đối tượng', mau4.supplierName],
        ['Mã đơn', mau4.orderCode],
        ['Đề nghị chi', mau4.proposalSummary],
        ['Nguồn chi', mau4.fundSourceLabel],
        ['Số tiền thực chi', formatVnd(mau4.actualPaidAmount)],
        ['Ngày thực chi', mau4.actualPaidDateDisplay],
        ['Tệp đính kèm / UNC', v.uncFileName || v.attachmentName || v.uncFileId || 'Chưa đính kèm ảnh UNC riêng']
      ].forEach(([lbl, val]) => {
        const r = el(doc, 'div', 'ops-pc-mau4-kv-row');
        r.append(el(doc, 'span', 'ops-pc-mau4-kv-lbl', lbl), el(doc, 'span', 'ops-pc-mau4-kv-val', val));
        kv.appendChild(r);
      });

      const actions = el(doc, 'div', 'ops-modal-actions');
      const attUrl = String(v.attachmentUrl || v.documentUrl || v.uncUrl || '').trim();
      if (attUrl) {
        const openAtt = doc.createElement('a');
        openAtt.href = attUrl;
        openAtt.target = '_blank';
        openAtt.rel = 'noopener noreferrer';
        openAtt.className = 'ops-btn ops-btn-outline ops-btn-sm';
        openAtt.textContent = 'Mở tệp chứng từ gốc';
        actions.appendChild(openAtt);
      }
      if (isVoucherPdfExportable(v)) {
        const pdfBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xuất PDF phiếu chi');
        pdfBtn.type = 'button';
        pdfBtn.addEventListener('click', () => {
          closeModal();
          handleExportVoucherPdf(v);
        });
        actions.appendChild(pdfBtn);
      }
      const closeBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Đóng');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', closeModal);
      actions.appendChild(closeBtn);

      modal.append(mHead, kv, actions);
      backdrop.appendChild(modal);
      rootEl.appendChild(backdrop);
      activeModalBackdrop = backdrop;
    }

    function openPcBankTxModal(v, matchedTx, mau4) {
      closeModal();
      const backdrop = el(doc, 'div', 'ops-modal-backdrop');
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeModal();
      });
      const modal = el(doc, 'div', 'ops-modal');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', `Giao dịch sao kê ${mau4.pcNo}`);
      modal.setAttribute('data-modal', 'pc-bank-tx-detail');

      const mHead = el(doc, 'div', 'ops-modal-head');
      mHead.appendChild(el(doc, 'h3', 'ops-modal-title', `Giao dịch sao kê · ${mau4.pcNo}`));
      const closeX = el(doc, 'button', 'ops-modal-close', '\u00d7');
      closeX.type = 'button';
      closeX.setAttribute('aria-label', 'Đóng');
      closeX.addEventListener('click', closeModal);
      mHead.appendChild(closeX);

      const kv = el(doc, 'div', 'ops-pc-mau4-kv');
      const sheetCols = mau4.fundGroup === 'PL_ACCOUNT' ? 'AC (Mã PC) · AD (Trạng thái)' : 'U (Mã PC) · V (Trạng thái)';
      [
        ['Mã giao dịch sao kê', mau4.matchedTxId || 'Chưa có giao dịch khớp'],
        ['Nguồn tài khoản', mau4.statementDirectionLabel],
        ['Nội dung sao kê', mau4.statementContent],
        ['Số tiền thực chi', mau4.statementAmount > 0 ? formatVnd(mau4.statementAmount) : 'Chờ sao kê'],
        ['Ngày sao kê', mau4.statementDateDisplay],
        ['Cột đồng bộ Sheet Đối soát 2027', sheetCols]
      ].forEach(([lbl, val]) => {
        const r = el(doc, 'div', 'ops-pc-mau4-kv-row');
        r.append(el(doc, 'span', 'ops-pc-mau4-kv-lbl', lbl), el(doc, 'span', 'ops-pc-mau4-kv-val', val));
        kv.appendChild(r);
      });

      const noticeClass = mau4.reconcileNoticeTone === 'mint'
        ? 'ops-pc-mau4-mint-box'
        : (mau4.reconcileNoticeTone === 'danger' ? 'ops-pc-mau4-danger-box' : 'ops-pc-mau4-warn-box');
      const noticeEl = el(doc, 'div', noticeClass, mau4.reconcileNoticeText);

      const actions = el(doc, 'div', 'ops-modal-actions');
      const jumpSheet = doc.createElement('a');
      jumpSheet.href = mau4.sheetUrl;
      jumpSheet.target = '_blank';
      jumpSheet.rel = 'noopener noreferrer';
      jumpSheet.className = 'ops-btn ops-btn-outline ops-btn-sm';
      jumpSheet.textContent = 'Mở file Đối soát 2027';
      actions.appendChild(jumpSheet);

      const jumpRecBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Mở bảng Đối soát 2027');
      jumpRecBtn.type = 'button';
      jumpRecBtn.addEventListener('click', () => {
        closeModal();
        thuchiTab = 'RECONCILE_2027';
        if (!serverPageState.loadedOnce) {
          loadServerPaginatedReconcile(1);
        } else {
          render();
        }
      });
      actions.appendChild(jumpRecBtn);

      const closeBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Đóng');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', closeModal);
      actions.appendChild(closeBtn);

      modal.append(mHead, kv, noticeEl, actions);
      backdrop.appendChild(modal);
      rootEl.appendChild(backdrop);
      activeModalBackdrop = backdrop;
    }

    const sheetConfigUrl = String(ctx.bootstrap?.config?.reconcile2027SheetUrl || '').trim();
    const sheetConfigId = String(ctx.bootstrap?.config?.reconcile2027SheetId || DEFAULT_RECONCILE_2027_SHEET_ID).trim();

    function resolveRowColorStateForItem(item) {
      const raw = String(item?.rowColorState || item?.reconcileRowColor || '').trim().toLowerCase();
      if (raw === 'green' || raw === 'red' || raw === 'white') return raw;
      if (raw === 'green_partial_surplus' || raw === 'partial_surplus' || raw === 'mismatch' || raw === 'error') return 'red';
      return '';
    }

    function resolveDesktopCategoryLabel(v, tabKey) {
      const catId = String(v?.category30Id || v?.category30 || v?.reconcileCategory30 || '').trim().toUpperCase();
      const catMatch = catId ? RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === catId) : null;
      if (catMatch) {
        if (catMatch.isOfficeIncome) return 'Thu văn phòng';
        return catMatch.label;
      }
      const rawLabel = String(v?.category30Label || '').trim();
      if (rawLabel) {
        if (normalizeAsciiTextKey(rawLabel).startsWith('thu van phong')) return 'Thu văn phòng';
        return rawLabel;
      }
      const biz = String(v?.businessCategory || '').trim().toUpperCase();
      if (biz && BUSINESS_CATEGORY_LABELS[biz]) return BUSINESS_CATEGORY_LABELS[biz];
      if (tabKey === 'PC') {
        return v?.voucherScope === 'operating_expense' ? 'Chi phí công ty' : 'Thanh toán NCC';
      }
      if (tabKey === 'PTC') {
        if (v?.orderCode) return 'Thu tiền đơn';
        return 'Chưa xác định';
      }
      return v?.orderCode ? 'Thu tiền đơn' : 'Thu khác';
    }

    function resolveDesktopBranchDisplay(item) {
      const rawBr = item?.officeBranchCode || item?.branchCode || item?.branchOffice || item?.branch || '';
      if (!rawBr && item?.orderCode) {
        const linkedOrd = orderByCodeMap.get(String(item.orderCode).trim().toUpperCase());
        if (linkedOrd) {
          const ordBr = linkedOrd.branchCode || linkedOrd.branch || '';
          if (ordBr) {
            const norm = normalizeReconcileBranchCode(ordBr);
            if (norm === 'HQ') return 'Trụ sở';
            return `VP ${formatReconcileBranchLabel(norm)}`;
          }
        }
      }
      if (!rawBr) return '—';
      const norm = normalizeReconcileBranchCode(rawBr);
      if (norm === 'HQ') return 'Trụ sở';
      const lbl = formatReconcileBranchLabel(norm);
      if (!lbl || lbl === 'Tất cả văn phòng') return '—';
      return lbl.startsWith('VP ') || lbl === 'Trụ sở' || lbl === 'Online' ? lbl : `VP ${lbl}`;
    }

    function navigateToVatInvoices() {
      if (typeof ctx.onNavigate === 'function') {
        ctx.onNavigate('invoices', { section: 'invoices', subTab: 'vat_invoices' });
        return;
      }
      const vatSubBtn = rootEl?.querySelector?.('[data-finance-subtab="vat_invoices"], [data-subtab="vat_invoices"]');
      if (vatSubBtn && typeof vatSubBtn.click === 'function') {
        vatSubBtn.click();
        return;
      }
      toast('Đang mở phân hệ Hóa đơn VAT.', 'info');
    }

    function openPtDetailModal(v) {
      closeModal();
      const ovMeta = getOutsideVoucherStatusMeta(v);
      const backdrop = el(doc, 'div', 'ops-modal-backdrop');
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeModal();
      });
      const modal = el(doc, 'div', 'ops-modal');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', `Chi tiết phiếu thu ${v.voucherNo || ''}`);
      modal.setAttribute('data-modal', 'pt-voucher-detail');

      const mHead = el(doc, 'div', 'ops-modal-head');
      mHead.appendChild(el(doc, 'h3', 'ops-modal-title', `Phiếu thu ${v.voucherNo || 'PT'}`));
      const closeX = el(doc, 'button', 'ops-modal-close', '\u00d7');
      closeX.type = 'button';
      closeX.setAttribute('aria-label', 'Đóng');
      closeX.addEventListener('click', closeModal);
      mHead.appendChild(closeX);

      const kv = el(doc, 'div', 'ops-pc-mau4-kv');
      const srcMeta = resolveBankSourceMetaUi(v);
      [
        ['Loại thu', v.category30Label || resolveDesktopCategoryLabel(v, 'PT')],
        ['Người nộp', v.payerName || v.partyName || '—'],
        ...(v.bankPayerName ? [['Bên chuyển thực tế (sao kê H/O)', v.bankPayerName]] : []),
        ['Mã đơn', v.orderCode || 'Ngoài đơn hàng'],
        ['Nguồn tiền', srcMeta.label],
        ['Văn phòng', resolveDesktopBranchDisplay(v)],
        ['Số tiền', formatVnd(v.amount || 0)],
        ['Ngày thu/chi', ovMeta.voucherDateDisplay],
        ['Ngày chứng từ', ovMeta.statementDateDisplay],
        ['Nội dung', v.reason || v.note || (isVoucherQrAutoReceipt(v) ? 'QR tự lập phiếu' : '—')]
      ].forEach(([lbl, val]) => {
        const r = el(doc, 'div', 'ops-pc-mau4-kv-row');
        r.append(el(doc, 'span', 'ops-pc-mau4-kv-lbl', lbl), el(doc, 'span', 'ops-pc-mau4-kv-val', val));
        kv.appendChild(r);
      });

      const actions = el(doc, 'div', 'ops-modal-actions');
      if (v.orderCode) {
        const ordBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', `Mở đơn ${v.orderCode}`);
        ordBtn.type = 'button';
        ordBtn.setAttribute('data-nav-order-code', String(v.orderCode).trim().toUpperCase());
        ordBtn.addEventListener('click', () => {
          closeModal();
          navigateToOrderCode(v.orderCode);
        });
        actions.appendChild(ordBtn);
      }
      if (v.sourcePtcVoucherNo) {
        const ptcLinkBtn = createLinkedVoucherBadgeEl(v.sourcePtcVoucherNo, { prefix: 'Từ phiếu chờ' });
        if (ptcLinkBtn) {
          ptcLinkBtn.addEventListener('click', () => closeModal());
          actions.appendChild(ptcLinkBtn);
        }
      }
      if (isVoucherPdfExportable(v)) {
        const pdfBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xuất PDF phiếu thu');
        pdfBtn.type = 'button';
        pdfBtn.addEventListener('click', () => {
          closeModal();
          handleExportVoucherPdf(v);
        });
        actions.appendChild(pdfBtn);
      }
      const closeBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Đóng');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', closeModal);
      actions.appendChild(closeBtn);

      modal.append(mHead, kv, actions);
      backdrop.appendChild(modal);
      rootEl.appendChild(backdrop);
      activeModalBackdrop = backdrop;
    }

    function openPcFullDetailModal(v, matchedTx, mau4) {
      closeModal();
      const ovMeta = getOutsideVoucherStatusMeta(v);
      const isOutsidePc = normalizeVoucherType(v) === 'PC' && ovMeta.isOutsideVoucher;
      const backdrop = el(doc, 'div', 'ops-modal-backdrop');
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) closeModal();
      });
      const modal = el(doc, 'div', 'ops-modal');
      modal.style.maxWidth = '780px';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', `Chi tiết phiếu chi ${mau4.pcNo}`);
      modal.setAttribute('data-modal', 'pc-full-detail');

      const mHead = el(doc, 'div', 'ops-modal-head');
      mHead.appendChild(el(doc, 'h3', 'ops-modal-title', `Phiếu chi ${mau4.pcNo} · Đối soát tự động`));
      const closeX = el(doc, 'button', 'ops-modal-close', '\u00d7');
      closeX.type = 'button';
      closeX.setAttribute('aria-label', 'Đóng');
      closeX.addEventListener('click', closeModal);
      mHead.appendChild(closeX);

      const kv = el(doc, 'div', 'ops-pc-mau4-kv');
      [
        ['Loại chi', v.category30Label || resolveDesktopCategoryLabel(v, 'PC')],
        ['Đơn vị nhận', mau4.supplierName],
        ['Mã đơn', mau4.orderCode],
        ['Đề nghị chi', mau4.proposalSummary],
        ['Nguồn chi', `${mau4.fundSourceLabel} · ${resolveDesktopBranchDisplay(v)}`],
        ['Số tiền thực chi', formatVnd(mau4.actualPaidAmount)],
        ['Ngày thực chi', mau4.actualPaidDateDisplay],
        ['Cơ chế khớp sao kê', mau4.matchFirstLabel || (mau4.isInternalExpense ? 'Chi nội bộ (không cần mã đơn)' : 'Khớp ưu tiên mã PC')],
        ['Trạng thái đối soát', `${mau4.badgeLabel} — ${mau4.reconcileNoticeText}`],
        ['Nội dung sao kê', mau4.statementContent]
      ].forEach(([lbl, val]) => {
        const r = el(doc, 'div', 'ops-pc-mau4-kv-row');
        r.append(el(doc, 'span', 'ops-pc-mau4-kv-lbl', lbl), el(doc, 'span', 'ops-pc-mau4-kv-val', val));
        kv.appendChild(r);
      });

      const actions = el(doc, 'div', 'ops-modal-actions');
      if (mau4.hasOrderCode && v.orderCode) {
        const ordBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', `Mở đơn ${v.orderCode}`);
        ordBtn.type = 'button';
        ordBtn.setAttribute('data-nav-order-code', String(v.orderCode).trim().toUpperCase());
        ordBtn.addEventListener('click', () => {
          closeModal();
          navigateToOrderCode(v.orderCode);
        });
        actions.appendChild(ordBtn);
      }
      const sheetA = doc.createElement('a');
      sheetA.href = mau4.sheetUrl;
      sheetA.target = '_blank';
      sheetA.rel = 'noopener noreferrer';
      sheetA.className = 'ops-btn ops-btn-outline ops-btn-sm';
      sheetA.textContent = 'Mở file Đối soát 2027';
      actions.appendChild(sheetA);

      if (isOutsidePc && canApprovePaymentVoucher && ovMeta.approvalStatus === 'pending_approval') {
        const approveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Duyệt chi');
        approveBtn.type = 'button';
        approveBtn.addEventListener('click', () => {
          closeModal();
          openApproveOutsidePcModal(v, 'approve');
        });
        actions.appendChild(approveBtn);
      }
      if (isOutsidePc && canDisburseApprovedPayment && ovMeta.approvalStatus === 'approved_waiting_payment' && ovMeta.disbursementStatus === 'unpaid') {
        const disbBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận đã chuyển + UNC');
        disbBtn.type = 'button';
        disbBtn.addEventListener('click', () => {
          closeModal();
          openDisburseApprovedPcModal(v);
        });
        actions.appendChild(disbBtn);
      }
      if (isVoucherPdfExportable(v)) {
        const pdfBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xuất PDF');
        pdfBtn.type = 'button';
        pdfBtn.addEventListener('click', () => {
          closeModal();
          handleExportVoucherPdf(v);
        });
        actions.appendChild(pdfBtn);
      }
      const closeBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Đóng');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', closeModal);
      actions.appendChild(closeBtn);

      modal.append(mHead, kv, actions);
      backdrop.appendChild(modal);
      rootEl.appendChild(backdrop);
      activeModalBackdrop = backdrop;
    }

    function sliceWithDesktopLimit(itemsList, tabKey) {
      const limitStr = String(desktopRowLimitByTab[tabKey] || '10');
      const totalCount = itemsList.length;
      if (limitStr === 'all') {
        const psObj = pageStates[tabKey];
        const sliced = psObj ? psObj.slice(itemsList) : { items: itemsList, shownCount: totalCount, totalCount, hasMore: false, remainingCount: 0, pageSize: 'all', isProgressiveAll: true };
        return sliced;
      }
      const cap = Math.max(1, Number(limitStr) || 10);
      const shownItems = itemsList.slice(0, cap);
      return {
        items: shownItems,
        shownCount: shownItems.length,
        totalCount,
        hasMore: shownItems.length < totalCount,
        remainingCount: Math.max(0, totalCount - shownItems.length),
        pageSize: limitStr,
        isProgressiveAll: false
      };
    }

    const partitionedFeeds = partitionReconcilePendingFeedsUi({
      vouchers,
      transactions,
      canSeeActualPaid,
      voucherFilterFn: matchesCommonFilters,
      txFilterFn: matchesCommonFilters
    });
    const ptcList = partitionedFeeds.ptcList;
    // The 20 #14 P0.2: HARD-EXCLUDE 100% of PTC & pending/pending_verify/unverified receipts from Phiếu thu (PT) tab
    const allPtList = dedupeByKey(
      vouchers.filter((v) => {
        const vt = normalizeVoucherType(v);
        const st = String(v?.status || 'active').trim().toLowerCase();
        if (vt !== 'PT') return false;
        if (st === 'voided' || st === 'cancelled' || st === 'deleted') return false;
        if (isOutflowRecordUi(v)) return false;
        if (isPendingOrUnverifiedVoucher(v)) return false;
        return true;
      }).filter(matchesCommonFilters),
      (v) => v?.voucherNo || v?.voucherId || v?.id
    );
    const qrAutoPtCount = allPtList.filter(isVoucherQrAutoReceipt).length;
    const ptListBase = (voucherFilter === 'qr_auto_receipt' || ptStatusFilter === 'QR_AUTO')
      ? allPtList.filter(isVoucherQrAutoReceipt)
      : allPtList;
    const ptList = (thuchiTab === 'PT' && voucherCategoryFilter && voucherCategoryFilter !== 'ALL')
      ? ptListBase.filter((v) => matchesVoucherCategoryFilterUi(v, voucherCategoryFilter, 'PT'))
      : ptListBase;
    const pcListBase = canSeeActualPaid
      ? dedupeByKey(
          vouchers.filter((v) => (normalizeVoucherType(v) === 'PC' || normalizeVoucherType(v) === 'ADJ') && v.status !== 'voided').filter(matchesCommonFilters),
          (v) => v?.voucherNo || v?.voucherId || v?.id
        )
      : [];
    const pcListCatFiltered = (thuchiTab === 'PC' && voucherCategoryFilter && voucherCategoryFilter !== 'ALL')
      ? pcListBase.filter((v) => matchesVoucherCategoryFilterUi(v, voucherCategoryFilter, 'PC'))
      : pcListBase;
    const pcList = (thuchiTab === 'PC' && pcStatusFilter !== 'ALL' && pcStatusFilter !== 'PENDING_OUTFLOW')
      ? pcListCatFiltered.filter((v) => {
          if (normalizeVoucherType(v) !== 'PC') return false;
          const ovM = getOutsideVoucherStatusMeta(v);
          const mTx = findMatchedDebitTxForPc(v);
          const st = resolvePcMau4AutoReconcileState(v, mTx, ovM, { sheetUrl: sheetConfigUrl, sheetId: sheetConfigId });
          return st.statusKey.toUpperCase() === pcStatusFilter;
        })
      : (pcStatusFilter === 'PENDING_OUTFLOW' ? [] : pcListCatFiltered);
    const pendingOutflowTxs = partitionedFeeds.pendingOutflowTxs;
    const pendingOutflowFiltered = (thuchiTab === 'PC' && voucherCategoryFilter && voucherCategoryFilter !== 'ALL')
      ? pendingOutflowTxs.filter((tx) => {
          const meta = tx.pendingOutflowMeta || resolvePendingOutflowMetaUi(tx);
          return matchesVoucherCategoryFilterUi({ ...tx, direction: 'OUT', category30Id: meta.category30Id, category30Label: meta.categoryLabel }, voucherCategoryFilter, 'PC');
        })
      : pendingOutflowTxs;
    const cqList = canSeeActualPaid
      ? dedupeByKey(
          vouchers.filter((v) => normalizeVoucherType(v) === 'CQ' && v.status !== 'voided').filter(matchesCommonFilters),
          (v) => v?.voucherNo || v?.voucherId || v?.id
        )
      : [];
    const unallocTxs = partitionedFeeds.unallocTxsAll;
    const {
      pendingInGdCount,
      pendingInPtcCount,
      pendingInGdAmt,
      pendingInPtcAmt,
      pendingInAmt,
      pendingOutCount,
      pendingOutAmt
    } = partitionedFeeds;
    const openReviewItems = getOpenReviewQueueItems();
    const openReviewCount = openReviewItems.length;

    // Phiếu thu chờ (PTC) feed: STRICTLY IN-ONLY (0 outflow rows!)
    const ptcFeedAll = partitionedFeeds.ptcFeedAll;
    const ptcFeed = ptcFeedAll.filter((entry) => {
      if (ptcStatusFilter !== 'ALL') {
        const stInfo = entry.kind === 'gd'
          ? resolvePendingInflowStatusUi(entry.tx, { isPtcVoucher: false })
          : resolvePendingInflowStatusUi(entry.v, { isPtcVoucher: true });
        if (ptcStatusFilter === 'MISSING_CODE' && stInfo.key !== 'MISSING_CODE') return false;
        if (ptcStatusFilter === 'SURPLUS' && stInfo.key !== 'SURPLUS') return false;
        if (ptcStatusFilter === 'PENDING' && stInfo.key !== 'PENDING') return false;
      }
      if (ptcCategoryFilter !== 'ALL') {
        if (entry.kind === 'gd') {
          const tx = entry.tx;
          if (ptcCategoryFilter === 'UNKNOWN') {
            if (String(tx.orderCode || '').trim() || String(tx.category30Id || '').trim()) return false;
          } else if (!matchesVoucherCategoryFilterUi(tx, ptcCategoryFilter, 'PT')) {
            return false;
          }
        } else {
          const v = entry.v;
          if (ptcCategoryFilter === 'UNKNOWN') {
            if (String(v.orderCode || '').trim() || String(v.category30Id || '').trim()) return false;
          } else if (!matchesVoucherCategoryFilterUi(v, ptcCategoryFilter, 'PT')) {
            return false;
          }
        }
      }
      return true;
    });

    const activeExportTab = thuchiTab === 'PC' ? 'PC' : (thuchiTab === 'PTC' ? 'PTC' : 'PT');
    const activeExportList = activeExportTab === 'PC'
      ? pcList
      : (activeExportTab === 'PTC'
          ? ptcFeed.map((e) => {
              if (e.kind === 'ptc') return e.v;
              const gdStatus = resolvePendingInflowStatusUi(e.tx, { isPtcVoucher: false });
              return {
                voucherNo: e.tx.gdCode || e.tx.txId || 'GD',
                voucherType: 'PTC',
                voucherDate: e.tx.txDate || '',
                statementDate: e.tx.txDate || '',
                businessCategory: e.tx.businessCategory || '',
                category30Id: e.tx.category30Id || '',
                category30Label: e.tx.category30Label || (e.tx.orderCode ? 'Thu tiền đơn' : 'Chưa xác định'),
                orderCode: e.tx.orderCode || '',
                fundAccountGroup: resolveUiFundAccountGroup(e.tx),
                branchOffice: e.tx.branchCode || e.tx.branch || '',
                partyName: e.tx.bankPayerName || e.tx.payerName || 'Chưa phân bổ',
                amount: e.tx.remainingAmount || e.tx.amount || 0,
                reason: e.tx.description || (gdStatus.key === 'SURPLUS' ? 'Tiền thừa chờ xử lý' : 'Chờ đối soát')
              };
            })
          : ptList);
    const activeExportTotalAmt = activeExportList.reduce((sum, item) => {
      const vtItem = normalizeVoucherType(item);
      const vAmt = vtItem === 'ADJ'
        ? (Number(item?.signedAmount ?? item?.amount) || 0)
        : (activeExportTab === 'PTC' && item?.remainingAmount !== undefined ? getPtcRemainingAmount(item) : (Number(item?.amount) || 0));
      return sum + Math.round(vAmt);
    }, 0);

    function handleExportActiveTabXlsx() {
      if (!activeExportList.length) return;
      const specTab = activeExportTab === 'PC' ? 'PC' : 'PT';
      const catOptLabel = activeExportTab === 'PTC'
        ? (ptcCategoryFilter === 'ALL' ? 'Tất cả' : ptcCategoryFilter)
        : (getVoucherCategoryFilterOptionsUi(specTab).find((o) => o.id === voucherCategoryFilter)?.label || 'Tất cả');
      const accLabel = FUND_ACCOUNT_GROUP_CHIPS.find((g) => g.value === accountGroupFilter)?.label || accountGroupFilter || 'Tất cả';
      const spec = buildFilteredVouchersXlsxSpec(activeExportList, {
        tabKey: specTab,
        categoryFilterLabel: catOptLabel,
        accountGroupLabel: accLabel,
        branchLabel: formatReconcileBranchLabel(branchFilter)
      });
      const bytes = buildOpsWorkbookXlsx({
        sheets: [{
          name: activeExportTab === 'PTC' ? 'Phieu_Thu_Cho' : spec.sheetName,
          columns: spec.columns,
          rows: spec.rows,
          summaryTopRow: spec.summaryTopRow
        }],
        canViewFinancialColumns: true,
        canViewActualPaid: canSeeActualPaid
      });
      const fileTag = activeExportTab === 'PC' ? 'Phieu_Chi' : (activeExportTab === 'PTC' ? 'Phieu_Thu_Cho' : 'Phieu_Thu');
      const dateTag = todayIso().replace(/-/g, '');
      triggerXlsxDownload(bytes, `TimesTravel_${fileTag}_${dateTag}.xlsx`);
      const kindLbl = activeExportTab === 'PC' ? 'phiếu chi' : (activeExportTab === 'PTC' ? 'phiếu thu chờ' : 'phiếu thu');
      toast(`Đã xuất Excel ${activeExportList.length} ${kindLbl} (${formatVnd(activeExportTotalAmt)}).`, 'success');
    }

    // ==================== COMPACT 3-ROW HEADER (C01..C03, <= ~210px on Desktop 1366x768) ====================
    const compactHeader = el(doc, 'header', 'ops-vch-compact-header');
    compactHeader.setAttribute('data-vouchers-compact-header', 'true');
    compactHeader.setAttribute('data-active-thuchi-tab', thuchiTab);

    // ROW 1: Title 'Thu / Chi' + 3 Tab Pills with Counts + Quick 'Hóa đơn VAT' | Right: '+ Lập phiếu' (RBAC) + 'Nhập sao kê' + 'Xuất Excel'
    const row1 = el(doc, 'div', 'ops-vch-row1');
    row1.setAttribute('data-vch-header-row', '1');

    const row1Left = el(doc, 'div', 'ops-vch-row1-left');
    row1Left.appendChild(el(doc, 'h1', 'ops-vch-title', 'Thu / Chi'));

    const booking2026TabCount = getBooking2026TabCount();
    const segBar = el(doc, 'div', 'ops-vch-tab-group');
    segBar.setAttribute('role', 'tablist');
    const primaryTabs = [
      { key: 'PTC', tabKey: 'pending_receipt', label: 'Phiếu thu chờ', count: ptcFeedAll.length }
    ];
    if (canViewBooking2026) {
      primaryTabs.push({ key: 'BOOKING_2026', tabKey: 'booking_2026', label: 'Đối soát 2026', count: booking2026TabCount });
    }
    primaryTabs.push({ key: 'PT', tabKey: 'receipt', label: 'Phiếu thu', count: allPtList.length });
    if (canSeeActualPaid) {
      primaryTabs.push({ key: 'PC', tabKey: 'payment', label: 'Phiếu chi', count: pcListBase.length });
    }
    segBar.setAttribute('data-voucher-tabs', String(primaryTabs.length));
    for (const t of primaryTabs) {
      const btn = el(doc, 'button', `ops-vch-tab-pill${thuchiTab === t.key ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', thuchiTab === t.key ? 'true' : 'false');
      btn.setAttribute('data-thuchi-tab', t.key);
      btn.setAttribute('data-voucher-tab', t.tabKey);
      btn.setAttribute('data-voucher-tab-count', String(t.count));
      if (t.key === 'BOOKING_2026') btn.setAttribute('data-booking-2026-tab', 'true');
      btn.append(
        el(doc, 'span', 'ops-vch-tab-lbl', t.label),
        el(doc, 'span', 'ops-vch-tab-cnt', String(t.count))
      );
      btn.addEventListener('click', () => {
        setThuchiTab(t.key);
        resetAllVisibleLimits();
        if (t.key === 'BOOKING_2026' && canViewBooking2026 && !booking2026State.loadedOnce) {
          loadBooking2026Data();
          return;
        }
        render();
      });
      segBar.appendChild(btn);
    }
    row1Left.appendChild(segBar);

    const vatQuickBtn = el(doc, 'button', 'ops-vch-vat-btn', 'Hóa đơn VAT');
    vatQuickBtn.type = 'button';
    vatQuickBtn.setAttribute('data-action', 'open-vat-invoices');
    vatQuickBtn.addEventListener('click', navigateToVatInvoices);
    row1Left.appendChild(vatQuickBtn);

    const row1Right = el(doc, 'div', 'ops-vch-row1-right');
    row1Right.setAttribute('data-voucher-tab-action', 'true');
    row1Right.setAttribute('data-thuchi-tab', thuchiTab);

    if (isPilotStrictAccountant) {
      const simBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Mô phỏng Pilot');
      simBtn.type = 'button';
      simBtn.setAttribute('data-action', 'open-pilot-sim');
      simBtn.addEventListener('click', () => openPilotSimModal());
      row1Right.appendChild(simBtn);
    }
    if (canCreateOutsideVoucher && thuchiTab === 'PT') {
      const addPtBtn = el(doc, 'button', 'ops-vch-btn-create', '+ Lập phiếu thu');
      addPtBtn.type = 'button';
      addPtBtn.setAttribute('data-action', 'open-create-pt');
      addPtBtn.setAttribute('data-outside-voucher-btn', 'PT');
      addPtBtn.addEventListener('click', () => {
        openOutsideVoucherModal({
          voucherType: 'PT',
          client: ctx.client,
          actor: ctx.actor,
          doc,
          hostEl: rootEl,
          toast,
          dataEnv: activeEnv,
          onSaved: () => { loadAllData(); }
        });
      });
      row1Right.appendChild(addPtBtn);
    } else if (canCreateOutsideVoucher && thuchiTab === 'PC') {
      const addPcBtn = el(doc, 'button', 'ops-vch-btn-create', '+ Lập phiếu chi');
      addPcBtn.type = 'button';
      addPcBtn.setAttribute('data-action', 'open-create-pc');
      addPcBtn.setAttribute('data-outside-voucher-btn', 'PC');
      addPcBtn.addEventListener('click', () => {
        openOutsideVoucherModal({
          voucherType: 'PC',
          client: ctx.client,
          actor: ctx.actor,
          doc,
          hostEl: rootEl,
          toast,
          dataEnv: activeEnv,
          onSaved: () => { loadAllData(); }
        });
      });
      row1Right.appendChild(addPcBtn);
    }

    const importStmtBtn = el(
      doc,
      'button',
      `ops-vch-btn-statement${reconcile2027ToolsOpen ? ' is-active' : ''}`,
      'Nhập sao kê'
    );
    importStmtBtn.type = 'button';
    importStmtBtn.setAttribute('data-action', 'toggle-reconcile-2027-tools');
    importStmtBtn.setAttribute('aria-expanded', reconcile2027ToolsOpen ? 'true' : 'false');
    row1Right.appendChild(importStmtBtn);

    const guideBtn = el(
      doc,
      'button',
      `ops-vch-guide-btn${reconcile2027GuideOpen ? ' is-active' : ''}`,
      'Hướng dẫn'
    );
    guideBtn.type = 'button';
    guideBtn.setAttribute('data-action', 'toggle-reconcile-2027-guide');
    guideBtn.setAttribute('aria-expanded', reconcile2027GuideOpen ? 'true' : 'false');
    row1Right.appendChild(guideBtn);

    if (thuchiTab !== 'BOOKING_2026') {
      const exportXlsxBtn = el(doc, 'button', 'ops-vch-btn-excel', 'Xuất Excel');
      exportXlsxBtn.type = 'button';
      exportXlsxBtn.disabled = activeExportList.length === 0;
      exportXlsxBtn.setAttribute('data-action', 'export-vouchers-xlsx');
      exportXlsxBtn.addEventListener('click', handleExportActiveTabXlsx);
      row1Right.appendChild(exportXlsxBtn);
    }

    row1.append(row1Left, row1Right);
    compactHeader.appendChild(row1);

    // ROW 2: Thin Reconcile 2027 Metadata Line + Page Size Selector (matches 02-Thu-chi-desktop-gon.png)
    const effectiveRecRows = Math.max(reconcile2027RowCount, transactions.length);
    const recSt = computeReconcile2027BannerState(effectiveRecRows);
    const extraTabs = [
      { key: 'RECONCILE_2027', label: 'Đối soát 2027' },
      ...(canViewBooking2026 ? [{ key: 'BOOKING_2026', label: `Đối soát 2026 (${booking2026TabCount})` }] : []),
      { key: 'UNALLOCATED', label: `Chưa phân bổ GD (${unallocTxs.length})` },
      { key: 'QR_STAFF_POINTS', label: `Điểm QR nhân sự (${qrStaffPointsData.totals?.qrPointsTotal || 0})` }
    ];
    if (canSeeActualPaid) {
      extraTabs.push({ key: 'CQ', label: `Chuyển quỹ nội bộ CQ (${cqList.length})` });
      extraTabs.push({ key: 'FUND_LEDGER', label: `Sổ quỹ Tình trạng (${fundLedgers.length})` });
      extraTabs.push({ key: 'REVIEW_QUEUE', label: `Hàng chờ đối soát (${openReviewCount})` });
      extraTabs.push({ key: 'IMPORT_SHEET', label: 'Nhập File Đối soát / Vé MB' });
    }

    const pcSummaryKpis = computeThuChiPcSummaryKpis(
      pcListBase,
      (v) => findMatchedDebitTxForPc(v),
      { sheetUrl: sheetConfigUrl, sheetId: sheetConfigId }
    );

    const row2Wrap = el(doc, 'div', `ops-vch-row2-wrap${recSt.warnCapacity80 ? ' is-warn' : ''}`);
    row2Wrap.setAttribute('data-reconcile-2027-strip', 'true');

    const row2 = el(doc, 'div', `ops-vch-row2${thuchiTab === 'PT' ? ' is-pt-tab' : ''}`);
    row2.setAttribute('data-vch-header-row', '2');
    row2.setAttribute('data-reconcile-2027-compact-bar', 'true');
    row2.setAttribute('data-thuchi-tab', thuchiTab);

    const recLeft = el(doc, 'div', 'ops-vch-row2-seg');
    recLeft.appendChild(el(doc, 'strong', 'ops-vch-row2-brand', 'Đối soát 2027'));
    const counterSpan = el(doc, 'span', 'ops-vch-row2-counter', `${formatVndCommaNumber(recSt.currentRows)} / ${formatVndCommaNumber(recSt.maxRows)} dòng`);
    counterSpan.setAttribute('data-reconcile-2027-counter', String(recSt.currentRows));
    recLeft.appendChild(counterSpan);

    const progTrack = el(doc, 'div', 'ops-vch-prog-track');
    progTrack.setAttribute('role', 'progressbar');
    progTrack.setAttribute('aria-valuenow', String(recSt.currentRows));
    progTrack.setAttribute('aria-valuemax', String(recSt.maxRows));
    const progFill = el(doc, 'div', `ops-vch-prog-fill${recSt.overCapacity ? ' is-over' : (recSt.warnCapacity80 ? ' is-warn' : '')}`);
    progFill.style.width = `${Math.max(recSt.currentRows > 0 ? 8 : 0, recSt.barWidthPct)}%`;
    progTrack.appendChild(progFill);
    recLeft.appendChild(progTrack);

    if (recSt.warnCapacity80) {
      const warnTag = el(doc, 'span', 'ops-fin-pill-tag is-peach', recSt.warningText);
      warnTag.setAttribute('data-reconcile-2027-warn', 'true');
      recLeft.appendChild(warnTag);
    }
    if (openReviewCount > 0) {
      const errPillBtn = el(
        doc,
        'button',
        'ops-fin-pill-tag is-danger',
        `${openReviewCount} dòng lỗi / chưa đủ chứng cứ`
      );
      errPillBtn.type = 'button';
      errPillBtn.style.cursor = 'pointer';
      errPillBtn.setAttribute('data-review-queue-pill', String(openReviewCount));
      errPillBtn.addEventListener('click', () => {
        thuchiTab = 'REVIEW_QUEUE';
        render();
      });
      recLeft.appendChild(errPillBtn);
    }

    const row2Right = el(doc, 'div', 'ops-vch-row2-right');
    if (thuchiTab === 'PT') {
      const qrToggleWrap = el(doc, 'div', 'ops-vch-qr-toggle');
      qrToggleWrap.setAttribute('data-reconcile-qr-chips', 'true');
      [
        { key: 'all', label: 'Tất cả phiếu', targetTab: null },
        { key: 'qr_auto_receipt', label: `QR tự lập phiếu (${qrAutoPtCount})`, targetTab: 'PT' }
      ].forEach((chip) => {
        const isAct = voucherFilter === chip.key;
        const b = el(doc, 'button', `ops-vch-qr-btn${isAct ? ' is-active' : ''}`, chip.label);
        b.type = 'button';
        b.setAttribute('data-voucher-filter', chip.key);
        b.addEventListener('click', () => {
          voucherFilter = chip.key;
          ptStatusFilter = chip.key === 'qr_auto_receipt' ? 'QR_AUTO' : 'ALL';
          if (chip.targetTab) setThuchiTab(chip.targetTab);
          resetAllVisibleLimits();
          render();
        });
        qrToggleWrap.appendChild(b);
      });
      row2Right.appendChild(qrToggleWrap);
    } else {
      row2Right.appendChild(el(doc, 'span', 'ops-vch-row2-hint', 'Bấm số liệu để lọc nhanh'));
    }

    // Row Limit Select (Hiển thị 10 / 25 / 50 dòng / Tất cả) placed on thin metadata line right (02-Thu-chi-desktop-gon.png)
    if (thuchiTab === 'PTC' || thuchiTab === 'PT' || thuchiTab === 'PC') {
      const barPgSel = doc.createElement('select');
      barPgSel.className = 'ops-vch-bar-select ops-vch-bar-select-sm ops-vch-meta-pagesize';
      barPgSel.setAttribute('aria-label', 'Số dòng hiển thị');
      barPgSel.setAttribute('data-vch-bar-filter', 'pageSize');
      const curLim = desktopRowLimitByTab[thuchiTab] || '10';
      [
        { value: '10', label: 'Hiển thị 10 dòng' },
        { value: '25', label: 'Hiển thị 25 dòng' },
        { value: '50', label: 'Hiển thị 50 dòng' },
        { value: 'all', label: 'Tất cả dòng' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (curLim === opt.value) o.selected = true;
        barPgSel.appendChild(o);
      });
      barPgSel.addEventListener('change', () => {
        const val = barPgSel.value || '10';
        desktopRowLimitByTab[thuchiTab] = val;
        if (val !== '25' && pageStates[thuchiTab]) {
          pageStates[thuchiTab].setPageSize(val);
        }
        render();
      });
      row2Right.appendChild(barPgSel);
      // Row 2 Mobile quick 'Nhập sao kê' + 'Xuất Excel' buttons (Rev3: 0 separate Xuất Excel row on mobile!)
      const mobStmtBtn = el(
        doc,
        'button',
        `ops-vch-mobile-stmt-btn${reconcile2027ToolsOpen ? ' is-active' : ''}`,
        'Nhập sao kê'
      );
      mobStmtBtn.type = 'button';
      mobStmtBtn.setAttribute('data-action', 'toggle-reconcile-2027-tools-mobile');
      mobStmtBtn.addEventListener('click', () => {
        reconcile2027ToolsOpen = !reconcile2027ToolsOpen;
        render();
      });
      row2Right.appendChild(mobStmtBtn);

      const mobExportXlsxBtn = el(doc, 'button', 'ops-vch-btn-excel ops-vch-mobile-excel-btn', 'Xuất Excel');
      mobExportXlsxBtn.type = 'button';
      mobExportXlsxBtn.disabled = activeExportList.length === 0;
      mobExportXlsxBtn.setAttribute('data-action', 'export-vouchers-xlsx-mobile');
      mobExportXlsxBtn.addEventListener('click', handleExportActiveTabXlsx);
      if (thuchiTab === 'PT') {
        // Phiếu thu Mobile Row 1: Đối soát 2027 | Xuất Excel; Row 2: Tất cả phiếu | QR tự lập phiếu | Nhập sao kê
        recLeft.appendChild(mobExportXlsxBtn);
      } else {
        // Phiếu thu chờ & Phiếu chi Mobile Single Row: Đối soát 2027 | Nhập sao kê | Xuất Excel
        row2Right.appendChild(mobExportXlsxBtn);
      }
    }

    row2.append(recLeft, row2Right);
    row2Wrap.appendChild(row2);

    // Collapsible Tools Panel (closed by default; opened via Row 1 'Nhập sao kê')
    const toolsPanel = el(doc, 'div', 'ops-reconcile-2027-tools-panel');
    toolsPanel.setAttribute('data-reconcile-2027-tools-panel', 'true');
    toolsPanel.setAttribute('data-open', reconcile2027ToolsOpen ? 'true' : 'false');
    toolsPanel.hidden = !reconcile2027ToolsOpen;
    toolsPanel.style.display = reconcile2027ToolsOpen ? '' : 'none';

    const utilPills = el(doc, 'div', 'ops-fin-pill-row');
    utilPills.setAttribute('data-reconcile-2027-tool-pills', 'true');
    for (const et of extraTabs) {
      const p = el(doc, 'button', `ops-fin-pill-btn${thuchiTab === et.key ? ' is-active' : ''}`, et.label);
      p.type = 'button';
      p.setAttribute('data-thuchi-tool', et.key);
      p.addEventListener('click', () => {
        thuchiTab = et.key;
        if (et.key === 'RECONCILE_2027' && !serverPageState.loadedOnce) {
          loadServerPaginatedReconcile(1);
        } else if (et.key === 'BOOKING_2026' && canViewBooking2026 && !booking2026State.loadedOnce) {
          loadBooking2026Data();
        } else {
          render();
        }
      });
      utilPills.appendChild(p);
    }
    const quickBar = el(doc, 'div', 'ops-fin-inline-flex');
    quickBar.style.marginTop = '6px';
    quickBar.style.gap = '6px';
    const quickPreCloseBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Việc cần xử lý trước khóa kỳ');
    quickPreCloseBtn.type = 'button';
    quickPreCloseBtn.setAttribute('data-action', 'jump-pre-close-checklist');
    quickPreCloseBtn.addEventListener('click', () => {
      thuchiTab = 'RECONCILE_2027';
      loadPeriodPreCloseChecklist(preCloseChecklistState.ym);
    });
    const quickOpeningBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Số dư đầu kỳ 2027');
    quickOpeningBtn.type = 'button';
    quickOpeningBtn.setAttribute('data-action', 'quick-open-opening-2027');
    quickOpeningBtn.addEventListener('click', () => openOpeningBalances2027Drawer());
    quickBar.append(quickPreCloseBtn, quickOpeningBtn);
    toolsPanel.append(utilPills, quickBar);
    row2Wrap.appendChild(toolsPanel);

    importStmtBtn.addEventListener('click', () => {
      reconcile2027ToolsOpen = !reconcile2027ToolsOpen;
      toolsPanel.hidden = !reconcile2027ToolsOpen;
      toolsPanel.style.display = reconcile2027ToolsOpen ? '' : 'none';
      toolsPanel.setAttribute('data-open', reconcile2027ToolsOpen ? 'true' : 'false');
      importStmtBtn.setAttribute('aria-expanded', reconcile2027ToolsOpen ? 'true' : 'false');
      importStmtBtn.classList.toggle('is-active', reconcile2027ToolsOpen);
    });

    // Collapsible Technical Guide Panel (closed by default; opened via Row 2 'Hướng dẫn')
    const guidePanel = el(doc, 'div', 'ops-reconcile-2027-guide-panel');
    guidePanel.setAttribute('data-reconcile-2027-guide-panel', 'true');
    guidePanel.setAttribute('data-open', reconcile2027GuideOpen ? 'true' : 'false');
    guidePanel.hidden = !reconcile2027GuideOpen;
    guidePanel.style.display = reconcile2027GuideOpen ? '' : 'none';

    const pasteNote = el(
      doc,
      'div',
      'ops-help',
      'Vùng dán sao kê 2027: TK Công ty dán A:J (A2:J5000, không đè cột K); TK Phương Linh dán A:U (A2:U5000, không đè cột V). Hỗ trợ dán vượt dòng 500 tới 5.000 dòng, cảnh báo từ 80% (4.000 dòng); không quét email, không dùng Tourkit, không đổi file 2026.'
    );
    const sourcesGuide = el(doc, 'div', 'ops-help');
    sourcesGuide.setAttribute('data-reconcile-4-sources-guide', 'true');
    sourcesGuide.style.marginTop = '6px';
    sourcesGuide.append(
      el(
        doc,
        'div',
        '',
        'Hướng dẫn 4 nguồn tiền chuẩn khi dán sao kê: (1) TK Công ty (COMPANY_BANK — duy nhất hỗ trợ VietQR động), (2) TK PL (PL_ACCOUNT), (3) TK NTS (NTS_ACCOUNT), (4) Nguồn khác (OTHER_SOURCE — tiền mặt / TK ngoài 3 nhóm trên).'
      ),
      el(
        doc,
        'div',
        '',
        'Tách riêng: Bù trừ Quỹ/Công nợ NCC (SUPPLIER_FUND_OFFSET) — không tính vào 4 nguồn tiền ngân hàng/tiền mặt để tránh phồng dòng tiền thực.'
      )
    );
    const yellowNote = el(
      doc,
      'div',
      'ops-help',
      'Kích hoạt lập Phiếu thu: Chỉ ô vàng xác nhận L (TK Công ty/NTS/Khác) hoặc W (TK Phương Linh) mới tự lập/xuất Phiếu thu nguyên tử (cột gợi ý M/X chỉ đọc; TK PL ghi đồng bộ Web tại AC: Mã PT/PC Web và AD: Trạng thái đồng bộ). Hỗ trợ 4 mục Thu văn phòng (Trụ sở/Hà Nội/Đà Nẵng/Phú Thọ) tách biệt Thu tiền đơn.'
    );
    yellowNote.style.marginTop = '4px';
    const colBadgeRow = el(doc, 'div', 'ops-fin-pill-row');
    colBadgeRow.setAttribute('data-reconcile-v23-1-badges', 'true');
    colBadgeRow.style.marginTop = '6px';
    [
      { cls: 'is-lavender', text: 'TK Công ty/NTS/Khác: L (Xác nhận) · M (Gợi ý chỉ đọc) · N (Mục Thu/Chi) · O (Ghi chú)' },
      { cls: 'is-lavender', text: 'TK PL: W (Xác nhận) · X (Gợi ý chỉ đọc) · Y (Mục Thu/Chi) · Z (Ghi chú) · AC (Mã PT/PC Web) · AD (Trạng thái đồng bộ)' },
      { cls: 'is-mint', text: 'AF (Soát mã) · AG (Kiểm soát) · AI (GĐ) · AJ (Quỹ DP)' },
      { cls: 'is-mint', text: 'Xanh nhạt (#E6F4EA): Khớp & xuất phiếu' },
      { cls: 'is-peach', text: 'Đỏ nhạt (#FCE8E6): Lỗi / lệch / dư chưa đối soát' }
    ].forEach((b) => {
      colBadgeRow.appendChild(el(doc, 'span', `ops-fin-pill-tag ${b.cls}`, b.text));
    });
    guidePanel.append(pasteNote, sourcesGuide, yellowNote, colBadgeRow, buildReconcileRoleGuideBlock(doc, ctx.actor));
    row2Wrap.appendChild(guidePanel);

    guideBtn.addEventListener('click', () => {
      reconcile2027GuideOpen = !reconcile2027GuideOpen;
      guidePanel.hidden = !reconcile2027GuideOpen;
      guidePanel.style.display = reconcile2027GuideOpen ? '' : 'none';
      guidePanel.setAttribute('data-open', reconcile2027GuideOpen ? 'true' : 'false');
      guideBtn.setAttribute('aria-expanded', reconcile2027GuideOpen ? 'true' : 'false');
      guideBtn.classList.toggle('is-active', reconcile2027GuideOpen);
    });

    compactHeader.appendChild(row2Wrap);

    // ROW 3: Single Horizontal Compact Filter Bar (02-Thu-chi-desktop-gon.png: Month ~150px | Account | Status | Search | Bộ lọc overlay popover)
    if (thuchiTab !== 'BOOKING_2026') {
    const row3 = el(doc, 'div', 'ops-vch-row3');
    row3.setAttribute('data-vch-header-row', '3');

    // Month Select (Tháng MM/YYYY ~150px)
    const barMoSel = doc.createElement('select');
    barMoSel.className = 'ops-vch-bar-select ops-vch-bar-month';
    barMoSel.setAttribute('aria-label', 'Lọc tháng');
    barMoSel.setAttribute('data-vch-bar-filter', 'month');
    const monthCandidates = new Set();
    const curYm = todayIso().slice(0, 7);
    monthCandidates.add(curYm);
    if (monthFilter) monthCandidates.add(monthFilter);
    for (const v of vouchers) {
      const ym = String(v?.voucherDate || v?.statementDate || v?.txDate || v?.createdAt || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) monthCandidates.add(ym);
    }
    for (const t of transactions) {
      const ym = String(t?.txDate || t?.createdAt || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) monthCandidates.add(ym);
    }
    const sortedMonths = Array.from(monthCandidates).sort((a, b) => b.localeCompare(a)).slice(0, 18);
    const allMoOpt = doc.createElement('option');
    allMoOpt.value = '';
    allMoOpt.textContent = 'Tất cả tháng';
    if (!monthFilter) allMoOpt.selected = true;
    barMoSel.appendChild(allMoOpt);
    for (const ym of sortedMonths) {
      const [y, m] = ym.split('-');
      const o = doc.createElement('option');
      o.value = ym;
      o.textContent = `Tháng ${m}/${y}`;
      if (monthFilter === ym) o.selected = true;
      barMoSel.appendChild(o);
    }
    barMoSel.addEventListener('change', () => {
      monthFilter = barMoSel.value;
      periodFilter = '';
      dateFromFilter = '';
      dateToFilter = '';
      resetAllVisibleLimits();
      render();
    });
    row3.appendChild(barMoSel);

    // Account Select (Tất cả tài khoản)
    const barAccSel = doc.createElement('select');
    barAccSel.className = 'ops-vch-bar-select';
    barAccSel.setAttribute('aria-label', 'Lọc tài khoản');
    barAccSel.setAttribute('data-vch-bar-filter', 'account');
    barAccSel.setAttribute('data-fund-account-group-filter', 'true');
    populateGroupedAccountSelect(doc, barAccSel, {
      selectedValue: accountGroupFilter,
      includeAll: true,
      includeOffset: true
    });
    barAccSel.addEventListener('change', () => {
      accountGroupFilter = barAccSel.value;
      resetAllVisibleLimits();
      render();
    });
    row3.appendChild(barAccSel);

    // Status Select (Tất cả trạng thái)
    const barStSel = doc.createElement('select');
    barStSel.className = 'ops-vch-bar-select';
    barStSel.setAttribute('aria-label', 'Lọc trạng thái');
    barStSel.setAttribute('data-vch-bar-filter', 'status');
    if (thuchiTab === 'PC') {
      barStSel.setAttribute('data-pc-filter', 'status');
      [
        { value: 'ALL', label: 'Tất cả trạng thái' },
        { value: 'PENDING_OUTFLOW', label: `Chi chờ đối soát (${pendingOutflowTxs.length})` },
        { value: 'PAID', label: 'Đã chi' },
        { value: 'WAITING_TRANSFER', label: 'Chờ chuyển' },
        { value: 'PARTIAL_PAID', label: 'Chi một phần' },
        { value: 'MISMATCH', label: 'Lệch đối soát' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (pcStatusFilter === opt.value) o.selected = true;
        barStSel.appendChild(o);
      });
      barStSel.addEventListener('change', () => {
        pcStatusFilter = barStSel.value;
        pageStates.PC.resetVisibleLimit();
        render();
      });
    } else if (thuchiTab === 'PT') {
      [
        { value: 'ALL', label: 'Tất cả trạng thái' },
        { value: 'COLLECTED', label: 'Đã thu' },
        { value: 'QR_AUTO', label: 'QR tự lập phiếu' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (ptStatusFilter === opt.value) o.selected = true;
        barStSel.appendChild(o);
      });
      barStSel.addEventListener('change', () => {
        ptStatusFilter = barStSel.value;
        voucherFilter = ptStatusFilter === 'QR_AUTO' ? 'qr_auto_receipt' : 'all';
        resetAllVisibleLimits();
        render();
      });
    } else {
      [
        { value: 'ALL', label: 'Tất cả trạng thái' },
        { value: 'PENDING', label: 'Chờ đối soát' },
        { value: 'MISSING_CODE', label: 'Thiếu mã' },
        { value: 'SURPLUS', label: 'Tiền thừa chờ' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (ptcStatusFilter === opt.value) o.selected = true;
        barStSel.appendChild(o);
      });
      barStSel.addEventListener('change', () => {
        ptcStatusFilter = barStSel.value;
        resetAllVisibleLimits();
        render();
      });
    }
    row3.appendChild(barStSel);

    // Search Input (flex: 1)
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap ops-vch-search-wrap');
    searchBox.appendChild(createIconSvg(doc, 'search'));
    const sInp = doc.createElement('input');
    sInp.type = 'search';
    sInp.className = 'ops-fin-search-input';
    sInp.value = searchQuery;
    sInp.placeholder = 'Tìm mã phiếu, mã đơn, tên...';
    sInp.addEventListener('input', () => {
      searchQuery = sInp.value;
      resetAllVisibleLimits();
      render();
    });
    searchBox.appendChild(sInp);
    row3.appendChild(searchBox);

    // Popover Toggle Button ('Bộ lọc') with floating 2-row overlay (NEVER pushes table down!)
    const filtAnchor = el(doc, 'div', 'ops-vch-filter-anchor');
    const filtBtn = el(doc, 'button', `ops-fin-filter-btn ops-vch-more-filter-btn${filterPanelOpen ? ' is-active' : ''}`);
    filtBtn.type = 'button';
    filtBtn.setAttribute('data-action', 'toggle-vch-filter-popover');
    filtBtn.setAttribute('aria-expanded', filterPanelOpen ? 'true' : 'false');
    filtBtn.append(createIconSvg(doc, 'filter'), el(doc, 'span', '', 'Bộ lọc'));
    filtBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      filterPanelOpen = !filterPanelOpen;
      render();
    });
    filtAnchor.appendChild(filtBtn);

    if (filterPanelOpen) {
      const fPanel = el(doc, 'div', 'ops-card ops-grid-2 ops-vch-filter-popover');
      fPanel.setAttribute('data-vch-filter-popover', 'true');

      const fAg = el(doc, 'label', 'ops-field');
      fAg.appendChild(el(doc, 'span', 'ops-label', 'Nguồn / Đích tiền'));
      const agSel = doc.createElement('select');
      agSel.className = 'ops-select';
      populateGroupedAccountSelect(doc, agSel, {
        selectedValue: accountGroupFilter,
        includeAll: true,
        includeOffset: true
      });
      agSel.addEventListener('change', () => { accountGroupFilter = agSel.value; resetAllVisibleLimits(); render(); });
      fAg.appendChild(agSel);

      const fMo = el(doc, 'label', 'ops-field');
      fMo.appendChild(el(doc, 'span', 'ops-label', 'Tháng chứng từ'));
      const moInp = doc.createElement('input');
      moInp.type = 'month';
      moInp.className = 'ops-input';
      moInp.setAttribute('data-reconcile-filter', 'month');
      moInp.value = monthFilter;
      moInp.addEventListener('change', () => {
        monthFilter = moInp.value;
        periodFilter = '';
        dateFromFilter = '';
        dateToFilter = '';
        resetAllVisibleLimits();
        render();
      });
      fMo.appendChild(moInp);

      const fBr = el(doc, 'label', 'ops-field');
      fBr.appendChild(el(doc, 'span', 'ops-label', 'Văn phòng'));
      const brSel = doc.createElement('select');
      brSel.className = 'ops-select';
      brSel.setAttribute('data-reconcile-filter', 'branch');
      for (const opt of RECONCILE_BRANCH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (branchFilter === opt.value) o.selected = true;
        brSel.appendChild(o);
      }
      brSel.addEventListener('change', () => {
        branchFilter = normalizeReconcileBranchCode(brSel.value);
        resetAllVisibleLimits();
        render();
      });
      fBr.appendChild(brSel);

      fPanel.append(fAg, fMo, fBr);

      // M35.19: 4th slot right next to Văn phòng (Loại thu on PTC/PT | Loại chi on PC)
      if (thuchiTab === 'PT' || thuchiTab === 'PC') {
        const fCat = el(doc, 'label', 'ops-field');
        fCat.setAttribute('data-voucher-category-field', thuchiTab);
        fCat.appendChild(el(doc, 'span', 'ops-label', thuchiTab === 'PC' ? 'Loại chi' : 'Loại thu'));
        const catSel = doc.createElement('select');
        catSel.className = 'ops-select';
        catSel.setAttribute('data-reconcile-filter', 'voucher-category');
        catSel.setAttribute('data-reconcile-filter-popover', 'voucher-category');
        catSel.setAttribute('data-voucher-category-mode', thuchiTab);
        const catOpts = getVoucherCategoryFilterOptionsUi(thuchiTab);
        if (!catOpts.some((opt) => opt.id === voucherCategoryFilter)) voucherCategoryFilter = 'ALL';
        for (const opt of catOpts) {
          const o = doc.createElement('option');
          o.value = opt.id;
          o.textContent = opt.label;
          if (voucherCategoryFilter === opt.id) o.selected = true;
          catSel.appendChild(o);
        }
        catSel.addEventListener('change', () => {
          voucherCategoryFilter = catSel.value || 'ALL';
          resetAllVisibleLimits();
          render();
        });
        fCat.appendChild(catSel);
        fPanel.appendChild(fCat);
      } else if (thuchiTab === 'PTC') {
        const fCat = el(doc, 'label', 'ops-field');
        fCat.appendChild(el(doc, 'span', 'ops-label', 'Loại thu'));
        const ptcCatSel = doc.createElement('select');
        ptcCatSel.className = 'ops-select';
        ptcCatSel.setAttribute('data-reconcile-filter', 'ptc-category');
        [
          { id: 'ALL', label: 'Tất cả loại thu' },
          { id: VOUCHER_ORDER_RECEIPT_FILTER_ID, label: 'Thu tiền đơn' },
          ...OFFICE_INCOME_CATEGORIES_4_UI.map((c) => ({ id: c.id, label: c.label })),
          { id: 'THU_KHAC', label: 'Thu khác' },
          { id: 'UNKNOWN', label: 'Chưa xác định' }
        ].forEach((opt) => {
          const o = doc.createElement('option');
          o.value = opt.id;
          o.textContent = opt.label;
          if (ptcCategoryFilter === opt.id) o.selected = true;
          ptcCatSel.appendChild(o);
        });
        ptcCatSel.addEventListener('change', () => {
          ptcCategoryFilter = ptcCatSel.value || 'ALL';
          resetAllVisibleLimits();
          render();
        });
        fCat.appendChild(ptcCatSel);
        fPanel.appendChild(fCat);
      }

      filtAnchor.appendChild(fPanel);
    }

    row3.appendChild(filtAnchor);
    compactHeader.appendChild(row3);

    // ROW 4: Slim KPI Strip — strictly separated Thu chờ vs Chi chờ (NEVER sums IN + OUT!)
    const kpiStrip = el(doc, 'div', 'ops-vch-kpi-strip-4');
    kpiStrip.setAttribute('data-vch-kpi-strip', canSeeActualPaid ? '5' : '2');
    kpiStrip.style.gridTemplateColumns = 'repeat(auto-fit, minmax(170px, 1fr))';

    const totalPendingGdAll = pendingInGdCount + (canSeeActualPaid ? pendingOutCount : 0);
    let pendingSummaryValText = '0 phiếu';
    if (pendingInPtcCount > 0 && totalPendingGdAll > 0) {
      pendingSummaryValText = `${pendingInPtcCount} phiếu · ${totalPendingGdAll} GD`;
    } else if (pendingInPtcCount > 0) {
      pendingSummaryValText = `${pendingInPtcCount} phiếu`;
    } else if (totalPendingGdAll > 0) {
      pendingSummaryValText = canSeeActualPaid && pendingOutCount > 0
        ? `${totalPendingGdAll} GD (${pendingInGdCount} thu · ${pendingOutCount} chi)`
        : `${pendingInGdCount} GD thu`;
    }

    const kpiPtcBtn = el(doc, 'button', 'ops-vch-kpi-cell');
    kpiPtcBtn.type = 'button';
    kpiPtcBtn.setAttribute('data-kpi-card', 'pending-ptc');
    kpiPtcBtn.setAttribute('data-kpi-ptc-count', String(pendingInPtcCount));
    kpiPtcBtn.setAttribute('data-kpi-gd-in-count', String(pendingInGdCount));
    kpiPtcBtn.setAttribute('data-kpi-gd-out-count', String(canSeeActualPaid ? pendingOutCount : 0));
    kpiPtcBtn.append(
      el(doc, 'span', 'ops-vch-kpi-cell-lbl', 'Chờ đối soát'),
      el(doc, 'strong', 'ops-vch-kpi-cell-val', pendingSummaryValText)
    );
    kpiPtcBtn.addEventListener('click', () => {
      setThuchiTab('PTC');
      resetAllVisibleLimits();
      render();
    });

    const pendingInSubText = (pendingInGdCount > 0 && pendingInPtcCount > 0)
      ? `${pendingInGdCount} GD (${formatVndCommaNumber(pendingInGdAmt)}đ) · ${pendingInPtcCount} phiếu PTC`
      : `${pendingInGdCount} GD · ${pendingInPtcCount} phiếu PTC`;
    const kpiInBtn = el(doc, 'button', 'ops-vch-kpi-cell');
    kpiInBtn.type = 'button';
    kpiInBtn.setAttribute('data-kpi-card', 'unallocated-gd');
    kpiInBtn.setAttribute('data-kpi-role', 'pending-in');
    kpiInBtn.setAttribute('data-kpi-amount', String(pendingInAmt));
    kpiInBtn.setAttribute('data-kpi-gd-count', String(pendingInGdCount));
    kpiInBtn.setAttribute('data-kpi-ptc-count', String(pendingInPtcCount));
    kpiInBtn.append(
      el(doc, 'span', 'ops-vch-kpi-cell-lbl', 'Thu chờ'),
      el(doc, 'strong', 'ops-vch-kpi-cell-val is-forest', `${formatVndCommaNumber(pendingInAmt)}đ`),
      el(doc, 'span', 'ops-vch-cell-sub', pendingInSubText)
    );
    kpiInBtn.addEventListener('click', () => {
      setThuchiTab('PTC');
      resetAllVisibleLimits();
      render();
    });

    kpiStrip.append(kpiPtcBtn, kpiInBtn);

    if (canSeeActualPaid) {
      const kpiOutBtn = el(doc, 'button', 'ops-vch-kpi-cell');
      kpiOutBtn.type = 'button';
      kpiOutBtn.setAttribute('data-kpi-card', 'pending-outflow');
      kpiOutBtn.setAttribute('data-kpi-role', 'pending-out');
      kpiOutBtn.setAttribute('data-kpi-amount', String(pendingOutAmt));
      kpiOutBtn.setAttribute('data-kpi-gd-count', String(pendingOutCount));
      kpiOutBtn.append(
        el(doc, 'span', 'ops-vch-kpi-cell-lbl', 'Chi chờ'),
        el(doc, 'strong', 'ops-vch-kpi-cell-val is-amber', `${formatVndCommaNumber(pendingOutAmt)}đ`),
        el(doc, 'span', 'ops-vch-cell-sub', `${pendingOutCount} GD`)
      );
      kpiOutBtn.addEventListener('click', () => {
        setThuchiTab('PC');
        pcStatusFilter = 'PENDING_OUTFLOW';
        resetAllVisibleLimits();
        render();
      });

      const kpiWaitPcBtn = el(doc, 'button', 'ops-vch-kpi-cell');
      kpiWaitPcBtn.type = 'button';
      kpiWaitPcBtn.setAttribute('data-kpi-card', 'pending-transfer-pc');
      kpiWaitPcBtn.setAttribute('data-kpi-amount', String(pcSummaryKpis.pendingTransferAmount));
      kpiWaitPcBtn.append(
        el(doc, 'span', 'ops-vch-kpi-cell-lbl', 'Chờ chuyển'),
        el(doc, 'strong', 'ops-vch-kpi-cell-val is-amber', `${formatVndCommaNumber(pcSummaryKpis.pendingTransferAmount)}đ`)
      );
      kpiWaitPcBtn.addEventListener('click', () => {
        setThuchiTab('PC');
        pcStatusFilter = 'WAITING_TRANSFER';
        resetAllVisibleLimits();
        render();
      });

      const kpiPaidPcBtn = el(doc, 'button', 'ops-vch-kpi-cell');
      kpiPaidPcBtn.type = 'button';
      kpiPaidPcBtn.setAttribute('data-kpi-card', 'confirmed-paid-pc');
      kpiPaidPcBtn.setAttribute('data-kpi-amount', String(pcSummaryKpis.confirmedPaidAmount));
      kpiPaidPcBtn.append(
        el(doc, 'span', 'ops-vch-kpi-cell-lbl', 'Đã chi xác nhận'),
        el(doc, 'strong', 'ops-vch-kpi-cell-val is-forest', `${formatVndCommaNumber(pcSummaryKpis.confirmedPaidAmount)}đ`)
      );
      kpiPaidPcBtn.addEventListener('click', () => {
        setThuchiTab('PC');
        pcStatusFilter = 'PAID';
        resetAllVisibleLimits();
        render();
      });

      kpiStrip.append(kpiOutBtn, kpiWaitPcBtn, kpiPaidPcBtn);
    }

    compactHeader.appendChild(kpiStrip);

    // Active filter chips strip (only renders when custom date/branch/category filter is active)
    const activeDateLbl = formatActiveDateFilterLabel();
    const activeCatOption = (thuchiTab === 'PT' || thuchiTab === 'PC') && voucherCategoryFilter && voucherCategoryFilter !== 'ALL'
      ? getVoucherCategoryFilterOptionsUi(thuchiTab).find((opt) => opt.id === voucherCategoryFilter)
      : null;
    if (activeDateLbl || branchFilter || activeCatOption) {
      const activeStrip = el(doc, 'div', 'ops-fin-pill-row ops-vch-active-chips');
      activeStrip.setAttribute('data-reconcile-active-filters', 'true');
      if (activeDateLbl) {
        const dChip = el(doc, 'button', 'ops-fin-pill-btn is-active', `${activeDateLbl} \u00d7`);
        dChip.type = 'button';
        dChip.setAttribute('data-active-filter-chip', 'period');
        dChip.addEventListener('click', () => {
          monthFilter = '';
          periodFilter = '';
          dateFromFilter = '';
          dateToFilter = '';
          resetAllVisibleLimits();
          render();
        });
        activeStrip.appendChild(dChip);
      }
      if (branchFilter) {
        const bChip = el(doc, 'button', 'ops-fin-pill-btn is-active', `VP: ${formatReconcileBranchLabel(branchFilter)} \u00d7`);
        bChip.type = 'button';
        bChip.setAttribute('data-active-filter-chip', 'branch');
        bChip.addEventListener('click', () => {
          branchFilter = '';
          resetAllVisibleLimits();
          render();
        });
        activeStrip.appendChild(bChip);
      }
      if (activeCatOption) {
        const cPrefix = thuchiTab === 'PC' ? 'Loại chi' : 'Loại thu';
        const cChip = el(doc, 'button', 'ops-fin-pill-btn is-active', `${cPrefix}: ${activeCatOption.label} \u00d7`);
        cChip.type = 'button';
        cChip.setAttribute('data-active-filter-chip', 'voucher-category');
        cChip.addEventListener('click', () => {
          voucherCategoryFilter = 'ALL';
          resetAllVisibleLimits();
          render();
        });
        activeStrip.appendChild(cChip);
      }
      compactHeader.appendChild(activeStrip);
    }
    }

    container.appendChild(compactHeader);

    // M03/M09: Prominent ops_reconcile_review_queue alert banner whenever error/incomplete rows exist (NEVER hide or claim 0!)
    if (openReviewCount > 0 && thuchiTab !== 'REVIEW_QUEUE' && thuchiTab !== 'RECONCILE_2027') {
      const reasonSummarySet = new Set();
      const srcCounts = { COMPANY_BANK: 0, PL_ACCOUNT: 0, NTS_ACCOUNT: 0, OTHER_SOURCE: 0 };
      for (const rq of openReviewItems) {
        const grp = resolveUiFundAccountGroup(rq);
        if (srcCounts[grp] !== undefined) srcCounts[grp] += 1;
        for (const er of extractReconcileReviewItemErrors(rq)) {
          reasonSummarySet.add(er.label);
        }
      }
      const errBanner = el(doc, 'div', 'ops-rec-err-banner');
      errBanner.setAttribute('data-reconcile-error-queue-banner', 'true');
      errBanner.setAttribute('data-open-review-count', String(openReviewCount));
      const errBody = el(doc, 'div', 'ops-rec-err-banner-body');
      errBody.append(
        el(
          doc,
          'div',
          'ops-rec-err-banner-title',
          `Cảnh báo Đối soát 2027: Đang có ${openReviewCount} dòng sao kê lỗi / chưa đủ chứng cứ cần kiểm tra (không ẩn về 0)`
        ),
        el(
          doc,
          'div',
          '',
          `Phân bổ 4 nguồn: TK công ty (${srcCounts.COMPANY_BANK}) · TK PL (${srcCounts.PL_ACCOUNT}) · TK NTS (${srcCounts.NTS_ACCOUNT}) · Nguồn khác (${srcCounts.OTHER_SOURCE}). Lý do: ${Array.from(reasonSummarySet).slice(0, 4).join(' · ')}.`
        )
      );
      const openErrBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', `Xem danh sách lỗi (${openReviewCount})`);
      openErrBtn.type = 'button';
      openErrBtn.setAttribute('data-action', 'open-review-queue');
      openErrBtn.addEventListener('click', () => {
        thuchiTab = 'REVIEW_QUEUE';
        render();
      });
      errBanner.append(errBody, openErrBtn);
      container.appendChild(errBanner);
    }

    // Mobile-only quick account group chips (hidden on Desktop >= 1024px where Row 3 dropdown handles account filtering)
    const mobileFundGrpRow = el(doc, 'div', 'ops-fin-pill-row ops-vch-mobile-only');
    mobileFundGrpRow.setAttribute('data-mobile-fund-chips', 'true');
    for (const grp of FUND_ACCOUNT_GROUP_CHIPS) {
      const isAct = accountGroupFilter === grp.value;
      const b = el(doc, 'button', `ops-fin-pill-btn${isAct ? ' is-active' : ''}`, grp.label);
      b.type = 'button';
      b.setAttribute('data-account-group-filter', grp.value);
      b.addEventListener('click', () => {
        accountGroupFilter = grp.value;
        resetAllVisibleLimits();
        render();
      });
      mobileFundGrpRow.appendChild(b);
    }
    const mobileOffsetBtn = el(
      doc,
      'button',
      `ops-fin-pill-btn${accountGroupFilter === 'SUPPLIER_FUND_OFFSET' ? ' is-active' : ''}`,
      'Bù trừ Quỹ/Công nợ NCC'
    );
    mobileOffsetBtn.type = 'button';
    mobileOffsetBtn.setAttribute('data-account-group-filter', 'SUPPLIER_FUND_OFFSET');
    mobileOffsetBtn.setAttribute('data-fund-offset-separated', 'true');
    mobileOffsetBtn.addEventListener('click', () => {
      accountGroupFilter = 'SUPPLIER_FUND_OFFSET';
      resetAllVisibleLimits();
      render();
    });
    mobileFundGrpRow.appendChild(mobileOffsetBtn);
    container.appendChild(mobileFundGrpRow);

    // Helper: Render unified Footer Summary Bar (C01..C03)
    function buildVouchersFooterBar(tabKey, totalCount, shownCount, totalAmt) {
      const foot = el(doc, 'div', 'ops-vch-table-footer');
      foot.setAttribute('data-voucher-filtered-summary', 'true');
      foot.setAttribute('data-voucher-summary-tab', tabKey);
      foot.setAttribute('data-filtered-count', String(totalCount));
      foot.setAttribute('data-filtered-total', String(totalAmt));

      const left = el(doc, 'div', 'ops-vch-footer-left');
      left.append(
        el(doc, 'strong', 'ops-vch-footer-lbl', `Tổng theo bộ lọc: ${totalCount} phiếu`),
        el(doc, 'strong', 'ops-vch-footer-amt', `${formatVndCommaNumber(totalAmt)}đ`)
      );
      const rangeText = shownCount > 0
        ? `Hiển thị 1–${shownCount} / ${totalCount} phiếu`
        : `Hiển thị 0 / ${totalCount} phiếu`;
      const right = el(doc, 'span', 'ops-vch-footer-range', rangeText);
      foot.append(left, right);
      return foot;
    }

    // 6. Tab Content
    if (thuchiTab === 'PTC') {
      const slicedDesktopPtc = sliceWithDesktopLimit(ptcFeed, 'PTC');
      const ptcTotalAmt = ptcFeed.reduce((sum, entry) => {
        if (entry.kind === 'gd') return sum + Math.max(0, Math.round(Number(entry.tx.remainingAmount || entry.tx.amount) || 0));
        return sum + getPtcRemainingAmount(entry.v);
      }, 0);

      // DESKTOP 8-COLUMN TABLE (C01: Phiếu thu chờ)
      const desktopWrap = el(doc, 'div', 'ops-vch-desktop-only');
      const tableCard = el(doc, 'div', 'ops-vch-table-card');
      tableCard.style.overflowX = 'auto';
      const table = el(doc, 'table', 'ops-vch-table');
      table.setAttribute('data-vch-desktop-table', 'PTC');
      const thead = doc.createElement('thead');
      const trh = doc.createElement('tr');
      ['Mã đơn / Ngày', 'Loại thu', 'Người chuyển / Mã đơn', 'Nội dung', 'Nguồn tiền', 'Số tiền (VND)', 'Trạng thái', 'Thao tác'].forEach((h, idx) => {
        const th = doc.createElement('th');
        th.textContent = h;
        if (idx === 5) th.className = 'is-num';
        if (idx === 3) th.style.maxWidth = '210px';
        if (idx === 6) {
          th.style.minWidth = '132px';
          th.style.whiteSpace = 'nowrap';
        }
        if (idx === 7) th.style.minWidth = '112px';
        trh.appendChild(th);
      });
      thead.appendChild(trh);
      table.appendChild(thead);

      const tbody = doc.createElement('tbody');
      if (!slicedDesktopPtc.items.length) {
        const trE = doc.createElement('tr');
        const tdE = doc.createElement('td');
        tdE.colSpan = 8;
        tdE.className = 'ops-vch-empty-cell';
        tdE.textContent = 'Hiện chưa có Phiếu thu chờ (PTC) hay Tiền chưa phân bổ (GD) nào khớp bộ lọc.';
        trE.appendChild(tdE);
        tbody.appendChild(trE);
      } else {
        for (const entry of slicedDesktopPtc.items) {
          const tr = doc.createElement('tr');
          if (entry.kind === 'ptc') {
            const v = entry.v;
            const ptcRem = getPtcRemainingAmount(v);
            const rowClr = resolveRowColorStateForItem(v);
            if (rowClr) {
              tr.setAttribute('data-row-color-state', rowClr);
              tr.classList.add(`is-row-${rowClr}`);
            }
            tr.setAttribute('data-desktop-voucher-no', v.voucherNo || '');
            const hasOrder = Boolean(String(v.orderCode || '').trim());
            const ptcStatusInfo = resolvePendingInflowStatusUi({ ...v, remainingAmount: ptcRem }, { isPtcVoucher: true });
            const isSurplus = ptcStatusInfo.key === 'SURPLUS';
            const statusText = ptcStatusInfo.label;
            const statusCls = ptcStatusInfo.pillClass;
            const btnText = ptcStatusInfo.actionLabel;
            const rowKey = `ptc_${v.voucherNo || v.id || ''}`;

            const td1 = doc.createElement('td');
            const codeBtn = el(doc, 'button', 'ops-vch-code-link', hasOrder ? v.orderCode : (isSurplus ? 'Chưa phân bổ' : 'Chưa gắn đơn'));
            codeBtn.type = 'button';
            codeBtn.addEventListener('click', () => {
              if (canMutate && ptcRem > 0) openConvertPtcToOrderModal(v);
            });
            td1.append(codeBtn, el(doc, 'div', 'ops-vch-cell-sub', formatDateTimeShortVi(v.voucherDate || v.txDate, v.createdAt)));

            const td2 = el(doc, 'td', 'ops-vch-cell-bold', resolveDesktopCategoryLabel(v, 'PTC'));

            const td3 = doc.createElement('td');
            td3.appendChild(el(doc, 'div', 'ops-vch-cell-bold', v.payerName || v.partyName || v.salesName || 'Khách hàng'));
            if (hasOrder) {
              const ordLink = createOrderDeepLinkEl(v.orderCode);
              if (ordLink) td3.appendChild(ordLink);
            } else {
              td3.appendChild(el(doc, 'div', 'ops-vch-cell-sub', v.voucherNo || 'Chưa có mã đơn'));
            }
            const linkedPtNos = extractRowLinkedVoucherNos({
              linkedPtVoucherNos: v.linkedPtVoucherNos,
              createdVoucherNos: v.createdVoucherNos,
              receiptVoucherNos: v.receiptVoucherNos
            }).filter((no) => no !== String(v.voucherNo || '').toUpperCase());
            if (linkedPtNos.length > 0) {
              const ptRow = el(doc, 'div', 'ops-fin-inline-flex');
              ptRow.style.gap = '4px';
              ptRow.style.marginTop = '3px';
              for (const ptNo of linkedPtNos) {
                const b = createLinkedVoucherBadgeEl(ptNo);
                if (b) ptRow.appendChild(b);
              }
              td3.appendChild(ptRow);
            }

            const td4 = el(doc, 'td', 'ops-vch-cell-note', v.reason || (v.pendingReason ? (PENDING_REASON_LABELS[v.pendingReason] || v.pendingReason) : (v.hasUnc ? 'UNC gửi từ Sales' : 'Chuyển khoản thường')));

            const td5 = doc.createElement('td');
            td5.append(
              createBankSourceBadgeEl(v),
              el(doc, 'div', 'ops-vch-cell-sub', resolveDesktopBranchDisplay(v))
            );

            const td6 = el(doc, 'td', 'is-num ops-vch-cell-amt', formatVndCommaNumber(ptcRem));

            const td7 = doc.createElement('td');
            td7.appendChild(el(doc, 'span', `ops-vch-status-pill ${statusCls}`, statusText));
            const ptcLinkedTx = resolveLinkedBankTxForPtc(v);
            const ptcB26Badge = ptcLinkedTx ? createBooking2026BadgeEl(ptcLinkedTx, { compact: true }) : null;
            if (ptcB26Badge) {
              ptcB26Badge.style.marginTop = '4px';
              td7.appendChild(ptcB26Badge);
            }

            const td8 = el(doc, 'td', 'ops-vch-cell-actions');
            const actWrap = el(doc, 'div', 'ops-vch-act-wrap');
            if (canMutate) {
              const actBtn = el(doc, 'button', 'ops-vch-row-btn', btnText);
              actBtn.type = 'button';
              actBtn.disabled = busy || ptcRem <= 0;
              actBtn.addEventListener('click', () => openConvertPtcToOrderModal(v));
              actWrap.appendChild(actBtn);
            } else {
              actWrap.appendChild(el(doc, 'span', 'ops-vch-cell-sub', 'Chỉ xem'));
            }
            if (ptcLinkedTx) {
              const ptcB26Btn = createBooking2026ButtonEl(ptcLinkedTx);
              if (ptcB26Btn) actWrap.appendChild(ptcB26Btn);
            }
            const moreBtn = el(doc, 'button', 'ops-vch-dots-btn', '...');
            moreBtn.type = 'button';
            moreBtn.setAttribute('aria-label', 'Thao tác khác');
            moreBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              openRowActionMenuKey = openRowActionMenuKey === rowKey ? '' : rowKey;
              render();
            });
            actWrap.appendChild(moreBtn);
            if (openRowActionMenuKey === rowKey) {
              const menu = el(doc, 'div', 'ops-vch-row-menu');
              if (canMutate && ptcRem > 0) {
                const m1 = el(doc, 'button', 'ops-vch-row-menu-item', 'Chuyển sang đơn hàng');
                m1.type = 'button';
                m1.addEventListener('click', () => { openRowActionMenuKey = ''; openConvertPtcToOrderModal(v); });
                menu.appendChild(m1);
              }
              const m2 = el(doc, 'button', 'ops-vch-row-menu-item', 'Mở Đối soát 2027');
              m2.type = 'button';
              m2.addEventListener('click', () => {
                openRowActionMenuKey = '';
                thuchiTab = 'RECONCILE_2027';
                if (!serverPageState.loadedOnce) loadServerPaginatedReconcile(1);
                else render();
              });
              menu.appendChild(m2);
              actWrap.appendChild(menu);
            }
            td8.appendChild(actWrap);

            tr.append(td1, td2, td3, td4, td5, td6, td7, td8);
          } else {
            const tx = entry.tx;
            const gdStatusInfo = resolvePendingInflowStatusUi(tx, { isPtcVoucher: false });
            const rowClr = resolveRowColorStateForItem(tx);
            if (rowClr) {
              tr.setAttribute('data-row-color-state', rowClr);
              tr.classList.add(`is-row-${rowClr}`);
            }
            tr.setAttribute('data-desktop-tx-id', tx.txId || '');
            tr.setAttribute('data-tx-direction', 'IN');
            const rowKey = `gd_${tx.txId}`;

            const td1 = doc.createElement('td');
            const codeBtn = el(doc, 'button', 'ops-vch-code-link', tx.orderCode || 'Chưa phân bổ');
            codeBtn.type = 'button';
            codeBtn.addEventListener('click', () => {
              selectedTxId = tx.txId;
              allocMode = '1_TO_N';
              thuchiTab = 'UNALLOCATED';
              render();
            });
            td1.append(codeBtn, el(doc, 'div', 'ops-vch-cell-sub', formatDateTimeShortVi(tx.txDate, tx.createdAt)));

            const gdCatLabel = tx.category30Label || (tx.orderCode ? 'Thu tiền đơn' : 'Chưa xác định');
            const td2 = el(doc, 'td', 'ops-vch-cell-bold', gdCatLabel);

            const td3 = doc.createElement('td');
            td3.append(
              el(doc, 'div', 'ops-vch-cell-bold', tx.bankPayerName || tx.payerName || tx.gdCode || tx.txRef || 'Giao dịch'),
              el(doc, 'div', 'ops-vch-cell-sub', tx.gdCode || tx.txRef || 'Chưa phân bổ')
            );

            const td4 = el(doc, 'td', 'ops-vch-cell-note', tx.description || (gdStatusInfo.key === 'SURPLUS' ? 'Tiền thừa chờ xử lý' : 'Chờ đối soát'));

            const td5 = doc.createElement('td');
            td5.append(
              createBankSourceBadgeEl(tx),
              el(doc, 'div', 'ops-vch-cell-sub', resolveDesktopBranchDisplay(tx))
            );

            const td6 = el(doc, 'td', 'is-num ops-vch-cell-amt', formatVndCommaNumber(tx.remainingAmount));

            const td7 = doc.createElement('td');
            const gdStatusPill = el(doc, 'span', `ops-vch-status-pill ${gdStatusInfo.pillClass}`, gdStatusInfo.label);
            gdStatusPill.setAttribute('data-ptc-gd-status', gdStatusInfo.key);
            td7.appendChild(gdStatusPill);
            const gdB26Badge = createBooking2026BadgeEl(tx, { compact: true });
            if (gdB26Badge) {
              gdB26Badge.style.marginTop = '4px';
              td7.appendChild(gdB26Badge);
            }

            const td8 = el(doc, 'td', 'ops-vch-cell-actions');
            const actWrap = el(doc, 'div', 'ops-vch-act-wrap');
            if (canMutate) {
              const actBtn = el(doc, 'button', 'ops-vch-row-btn', 'Phân bổ');
              actBtn.type = 'button';
              actBtn.addEventListener('click', () => {
                selectedTxId = tx.txId;
                allocMode = '1_TO_N';
                thuchiTab = 'UNALLOCATED';
                render();
              });
              actWrap.appendChild(actBtn);
            } else {
              actWrap.appendChild(el(doc, 'span', 'ops-vch-cell-sub', 'Chỉ xem'));
            }
            const gdB26Btn = createBooking2026ButtonEl(tx);
            if (gdB26Btn) actWrap.appendChild(gdB26Btn);
            const moreBtn = el(doc, 'button', 'ops-vch-dots-btn', '...');
            moreBtn.type = 'button';
            moreBtn.setAttribute('aria-label', 'Thao tác khác');
            moreBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              openRowActionMenuKey = openRowActionMenuKey === rowKey ? '' : rowKey;
              render();
            });
            actWrap.appendChild(moreBtn);
            if (openRowActionMenuKey === rowKey) {
              const menu = el(doc, 'div', 'ops-vch-row-menu');
              const m1 = el(doc, 'button', 'ops-vch-row-menu-item', 'Mở màn hình Phân bổ');
              m1.type = 'button';
              m1.addEventListener('click', () => {
                openRowActionMenuKey = '';
                selectedTxId = tx.txId;
                allocMode = '1_TO_N';
                thuchiTab = 'UNALLOCATED';
                render();
              });
              menu.appendChild(m1);
              actWrap.appendChild(menu);
            }
            td8.appendChild(actWrap);

            tr.append(td1, td2, td3, td4, td5, td6, td7, td8);
          }
          tbody.appendChild(tr);
        }
      }
      table.appendChild(tbody);
      tableCard.appendChild(table);
      desktopWrap.appendChild(tableCard);
      container.appendChild(desktopWrap);

      // FOOTER TOTAL BAR (C01)
      container.appendChild(buildVouchersFooterBar('PTC', slicedDesktopPtc.totalCount, slicedDesktopPtc.shownCount, ptcTotalAmt));

      // MOBILE CARDS (100% preserved for < 1024px)
      const mobileWrap = el(doc, 'div', 'ops-vch-mobile-only');
      const secHead = el(doc, 'div', 'ops-fin-m-sec-head');
      secHead.append(
        el(doc, 'span', 'ops-fin-m1-sec-label', 'PHIẾU CẦN XỬ LÝ'),
        el(doc, 'span', 'ops-help', 'Ưu tiên việc đã có UNC')
      );
      mobileWrap.appendChild(secHead);

      const slicedPtc = pageStates.PTC.slice(ptcFeed);
      mobileWrap.appendChild(
        renderOpsPageSizeBar({
          doc,
          totalCount: slicedPtc.totalCount,
          shownCount: slicedPtc.shownCount,
          unitLabel: 'phiếu',
          pageSize: slicedPtc.pageSize,
          options: RECONCILE_PAGE_SIZE_OPTIONS,
          extraClass: 'ops-fin-page-size-bar',
          onPageSizeChange: (nextSize) => {
            pageStates.PTC.setPageSize(nextSize);
            desktopRowLimitByTab.PTC = nextSize;
            render();
          }
        })
      );

      const cardsWrap = el(doc, 'div', 'ops-form-stack');
      for (const entry of slicedPtc.items) {
        if (entry.kind === 'ptc') {
          const v = entry.v;
          const ptcRem = getPtcRemainingAmount(v);
          const ptcTotal = Math.max(0, Math.round(Number(v.amount) || 0));
          const ptcAllocated = Math.max(0, ptcTotal - ptcRem);
          const card = el(doc, 'article', 'ops-fin-m-card');
          card.setAttribute('data-voucher-no', v.voucherNo || '');
          const top = el(doc, 'div', 'ops-fin-m-card-top');
          const isUnverifiedPtInPtc = normalizeVoucherType(v) === 'PT' && !isVerifiedReceiptVoucher(v);
          top.append(
            el(
              doc,
              'span',
              isUnverifiedPtInPtc ? 'ops-fin-pill-tag is-danger' : 'ops-fin-pill-tag is-peach',
              isUnverifiedPtInPtc ? UNVERIFIED_RECEIPT_LABEL : (ptcAllocated > 0 ? 'PHÂN BỔ MỘT PHẦN' : 'CHỜ ĐỐI SOÁT')
            ),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(ptcRem))
          );
          if (isUnverifiedPtInPtc) {
            card.setAttribute('data-unverified-receipt', 'true');
          }
          const codeRow = el(doc, 'div', 'ops-fin-m-code-row');
          codeRow.append(
            el(doc, 'strong', 'ops-fin-m-code', v.voucherNo || 'PTC'),
            el(doc, 'span', 'ops-fin-m-subcode', v.orderCode ? `Gợi ý đơn ${v.orderCode}` : 'Chưa gắn mã đơn TIMESBK'),
            v.linkedBankTxId ? el(doc, 'span', 'ops-fin-pill-tag is-lavender', v.linkedBankTxId) : el(doc, 'span', '', '')
          );
          const accLbl = ACCOUNT_GROUP_SHORT[String(v.accountGroup || 'COMPANY_ACCOUNT').toUpperCase()] || 'TK công ty';
          const reasonLbl = v.pendingReason ? ` \u00b7 ${PENDING_REASON_LABELS[v.pendingReason] || v.pendingReason}` : '';
          const meta = el(doc, 'div', 'ops-fin-m-meta', `${accLbl} \u00b7 ${v.salesName ? `NVPT: ${v.salesName}` : (v.partyName || 'Khách hàng')}${reasonLbl}`);

          if (ptcAllocated > 0) {
            const partialBar = el(
              doc,
              'div',
              'ops-fin-ptc-partial-bar',
              `Tổng phiếu ${formatVnd(ptcTotal)} \u00b7 Đã chuyển ${formatVnd(ptcAllocated)} \u00b7 Còn lại ${formatVnd(ptcRem)}`
            );
            card.append(top, codeRow, meta, partialBar);
          } else {
            card.append(top, codeRow, meta);
          }

          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          foot.style.flexWrap = 'wrap';
          foot.style.gap = '6px';
          const hasUnc = Boolean(v.hasUnc || v.uncFileId || v.uncAttached);
          const uncWrap = el(doc, 'span', `ops-fin-dot-label ${hasUnc ? 'is-emerald' : 'is-muted'}`);
          uncWrap.append(el(doc, 'span', 'ops-fin-dot'), el(doc, 'span', '', hasUnc ? 'Đã có UNC' : 'Chưa có UNC'));
          foot.appendChild(uncWrap);

          const ptcMobLinkedTx = resolveLinkedBankTxForPtc(v);
          const ptcMobB26Badge = ptcMobLinkedTx ? createBooking2026BadgeEl(ptcMobLinkedTx, { compact: true }) : null;
          if (ptcMobB26Badge) card.appendChild(ptcMobB26Badge);

          const ptcMobBtns = el(doc, 'div', 'ops-fin-inline-flex');
          ptcMobBtns.style.flexWrap = 'wrap';
          ptcMobBtns.style.gap = '6px';
          if (canMutate) {
            const btn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Chuyển sang đơn hàng');
            btn.type = 'button';
            btn.disabled = busy || ptcRem <= 0;
            btn.setAttribute('data-action', 'convert-ptc-to-order');
            btn.addEventListener('click', () => openConvertPtcToOrderModal(v));
            ptcMobBtns.appendChild(btn);
          }
          if (ptcMobLinkedTx) {
            const ptcMobB26Btn = createBooking2026ButtonEl(ptcMobLinkedTx);
            if (ptcMobB26Btn) ptcMobBtns.appendChild(ptcMobB26Btn);
          }
          if (ptcMobBtns.childNodes.length) foot.appendChild(ptcMobBtns);

          card.appendChild(foot);
          cardsWrap.appendChild(card);
        } else {
          const tx = entry.tx;
          const gdMobStatus = resolvePendingInflowStatusUi(tx, { isPtcVoucher: false });
          const card = el(doc, 'article', 'ops-fin-m-card');
          card.setAttribute('data-gd-id', tx.txId);
          card.setAttribute('data-tx-direction', 'IN');
          const top = el(doc, 'div', 'ops-fin-m-card-top');
          top.append(
            el(doc, 'span', `ops-fin-pill-tag ${gdMobStatus.key === 'SURPLUS' ? 'is-peach' : 'is-lavender'}`, gdMobStatus.label.toUpperCase()),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(tx.remainingAmount))
          );
          const codeRow = el(doc, 'div', 'ops-fin-m-code-row');
          codeRow.append(
            el(doc, 'strong', 'ops-fin-m-code', tx.gdCode || tx.txRef || 'GD'),
            el(doc, 'span', 'ops-fin-m-subcode', 'Chưa gắn đơn')
          );
          const accLbl = ACCOUNT_GROUP_SHORT[tx.accountGroup] || 'TK công ty';
          const meta = el(doc, 'div', 'ops-fin-m-meta', `${accLbl} \u00b7 Tiền đã xác nhận${tx.description ? ` \u00b7 ${tx.description}` : ''}`);

          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          foot.style.flexWrap = 'wrap';
          foot.style.gap = '6px';
          foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', 'Chưa trừ công nợ đơn'));
          const gdMobB26Badge = createBooking2026BadgeEl(tx, { compact: true });
          if (gdMobB26Badge) card.appendChild(gdMobB26Badge);
          const gdMobBtns = el(doc, 'div', 'ops-fin-inline-flex');
          gdMobBtns.style.flexWrap = 'wrap';
          gdMobBtns.style.gap = '6px';
          if (canMutate) {
            const btn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Phân bổ');
            btn.type = 'button';
            btn.setAttribute('data-action', 'allocate-gd');
            btn.addEventListener('click', () => {
              selectedTxId = tx.txId;
              allocMode = '1_TO_N';
              thuchiTab = 'UNALLOCATED';
              render();
            });
            gdMobBtns.appendChild(btn);
          }
          const gdMobB26Btn = createBooking2026ButtonEl(tx);
          if (gdMobB26Btn) gdMobBtns.appendChild(gdMobB26Btn);
          if (gdMobBtns.childNodes.length) foot.appendChild(gdMobBtns);
          card.append(top, codeRow, meta, foot);
          cardsWrap.appendChild(card);
        }
      }

      if (!ptcFeed.length) {
        cardsWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Hiện chưa có Phiếu thu chờ (PTC) hay Tiền chưa phân bổ (GD) nào.'));
      }
      mobileWrap.appendChild(cardsWrap);

      if (slicedPtc.isProgressiveAll && slicedPtc.hasMore) {
        const moreBtn = renderOpsLoadMoreButton({
          doc,
          remainingCount: slicedPtc.remainingCount,
          batchSize: 100,
          unitLabel: 'phiếu',
          onLoadMore: () => {
            pageStates.PTC.loadMore();
            render();
          }
        });
        if (moreBtn) mobileWrap.appendChild(moreBtn);
      }

      const mintNote = el(doc, 'div', 'ops-fin-mint-note is-single');
      mintNote.append(el(doc, 'span', 'ops-fin-dot is-emerald'), el(doc, 'strong', 'ops-fin-mint-note-title', 'Có UNC không đồng nghĩa đã thực thu.'));
      mobileWrap.appendChild(mintNote);
      container.appendChild(mobileWrap);
    } else if (thuchiTab === 'PT' || thuchiTab === 'PC') {
      const list = thuchiTab === 'PT' ? ptList : pcList;
      const ps = thuchiTab === 'PT' ? pageStates.PT : pageStates.PC;
      const slicedDesktop = sliceWithDesktopLimit(list, thuchiTab);
      const sliced = ps.slice(list);
      const filteredTotalAmt = list.reduce((sum, item) => {
        const vtItem = normalizeVoucherType(item);
        const vAmt = vtItem === 'ADJ' ? (Number(item?.signedAmount ?? item?.amount) || 0) : (Number(item?.amount) || 0);
        return sum + Math.round(vAmt);
      }, 0);

      // DESKTOP 8-COLUMN TABLE (C02: Phiếu thu | C03: Phiếu chi)
      const desktopWrap = el(doc, 'div', 'ops-vch-desktop-only');
      const tableCard = el(doc, 'div', 'ops-vch-table-card');
      tableCard.style.overflowX = 'auto';
      const table = el(doc, 'table', 'ops-vch-table');
      table.setAttribute('data-vch-desktop-table', thuchiTab);
      const thead = doc.createElement('thead');
      const trh = doc.createElement('tr');
      const cols = thuchiTab === 'PC'
        ? ['Mã phiếu / Ngày', 'Loại chi', 'Người nhận / Mã đơn', 'Nội dung', 'Nguồn chi', 'Số tiền (VND)', 'Trạng thái', 'Thao tác']
        : ['Mã phiếu / Ngày', 'Loại thu', 'Người nộp / Mã đơn', 'Nội dung', 'Nguồn tiền', 'Số tiền (VND)', 'Trạng thái', 'Thao tác'];
      cols.forEach((h, idx) => {
        const th = doc.createElement('th');
        th.textContent = h;
        if (idx === 5) th.className = 'is-num';
        if (idx === 3) th.style.maxWidth = '210px';
        if (idx === 6) {
          th.style.minWidth = '132px';
          th.style.whiteSpace = 'nowrap';
        }
        if (idx === 7) th.style.minWidth = '112px';
        trh.appendChild(th);
      });
      thead.appendChild(trh);
      table.appendChild(thead);

      const tbody = doc.createElement('tbody');
      if (!slicedDesktop.items.length) {
        const trE = doc.createElement('tr');
        const tdE = doc.createElement('td');
        tdE.colSpan = 8;
        tdE.className = 'ops-vch-empty-cell';
        tdE.textContent = `Chưa có ${thuchiTab === 'PT' ? 'Phiếu thu (PT)' : 'Phiếu chi (PC)'} nào khớp bộ lọc.`;
        trE.appendChild(tdE);
        tbody.appendChild(trE);
      } else {
        for (const v of slicedDesktop.items) {
          const vt = normalizeVoucherType(v);
          const ovMeta = getOutsideVoucherStatusMeta(v);
          const matchedTx = thuchiTab === 'PC' && vt === 'PC' ? findMatchedDebitTxForPc(v) : null;
          const mau4 = thuchiTab === 'PC' && vt === 'PC'
            ? resolvePcMau4AutoReconcileState(v, matchedTx, ovMeta, { sheetUrl: sheetConfigUrl, sheetId: sheetConfigId })
            : null;
          const tr = doc.createElement('tr');
          const rowClr = resolveRowColorStateForItem(v);
          if (rowClr) {
            tr.setAttribute('data-row-color-state', rowClr);
            tr.classList.add(`is-row-${rowClr}`);
          }
          tr.setAttribute('data-desktop-voucher-no', v.voucherNo || '');
          const rowKey = `${thuchiTab}_${v.voucherNo || v.id || ''}`;

          // Col 1: Mã phiếu / Ngày
          const td1 = doc.createElement('td');
          const codeBtn = el(doc, 'button', 'ops-vch-code-link', v.voucherNo || vt);
          codeBtn.type = 'button';
          codeBtn.addEventListener('click', () => {
            if (mau4) openPcFullDetailModal(v, matchedTx, mau4);
            else openPtDetailModal(v);
          });
          td1.append(
            codeBtn,
            el(doc, 'div', 'ops-vch-cell-sub', formatDateTimeShortVi(v.voucherDate || v.statementDate || v.txDate, v.createdAt))
          );

          // Col 2: Loại thu / Loại chi
          const td2 = el(doc, 'td', 'ops-vch-cell-bold', resolveDesktopCategoryLabel(v, thuchiTab));

          // Col 3: Người nộp/nhận / Mã đơn
          const td3 = doc.createElement('td');
          const normLegacyStr = (s) => {
            const clean = String(s || '').trim();
            if (!v.orderCode) {
              const low = clean.toLowerCase();
              if (low === 'chi ngoài đơn' || low === 'chi ngoài đơn hàng' || low === 'chi ngoai don' || low === 'chi ngoai don hang') {
                return 'Chi nội bộ';
              }
            }
            return clean;
          };
          const partyText = thuchiTab === 'PC'
            ? (normLegacyStr(mau4?.supplierName || v.receiverName || v.supplierName || v.partyName) || '—')
            : (v.payerName || v.partyName || '—');
          const subPartyText = v.orderCode
            ? v.orderCode
            : (String(v.businessCategory || '').toUpperCase() === 'OFFICE_INCOME' || v.isOfficeIncome
                ? resolveDesktopBranchDisplay(v)
                : (thuchiTab === 'PC' ? 'Chi nội bộ' : '—'));
          td3.appendChild(el(doc, 'div', 'ops-vch-cell-bold', partyText));
          if (v.orderCode) {
            const ordLink = createOrderDeepLinkEl(v.orderCode);
            if (ordLink) td3.appendChild(ordLink);
          } else {
            td3.appendChild(el(doc, 'div', 'ops-vch-cell-sub', subPartyText));
          }
          if (thuchiTab === 'PT' && v.sourcePtcVoucherNo) {
            const ptcBadge = createLinkedVoucherBadgeEl(v.sourcePtcVoucherNo, { prefix: 'Từ' });
            if (ptcBadge) {
              ptcBadge.style.marginTop = '3px';
              td3.appendChild(ptcBadge);
            }
          }

          // Col 4: Nội dung
          const rawReason = normLegacyStr(v.reason || v.note);
          const contentText = rawReason
            || (v.category30Label && normalizeAsciiTextKey(v.category30Label).startsWith('thu van phong') ? v.category30Label : '')
            || (isVoucherQrAutoReceipt(v) ? 'QR tự lập phiếu' : (thuchiTab === 'PC' ? 'Chi nội bộ' : 'Thu tiền booking'));
          const td4 = el(doc, 'td', 'ops-vch-cell-note', contentText);

          // Col 5: Nguồn tiền / Nguồn chi
          const td5 = doc.createElement('td');
          td5.append(
            createBankSourceBadgeEl(v),
            el(doc, 'div', 'ops-vch-cell-sub', resolveDesktopBranchDisplay(v))
          );

          // Col 6: Số tiền (VND)
          const rawAmt = vt === 'ADJ' ? (v.signedAmount ?? v.amount) : v.amount;
          const td6 = el(doc, 'td', 'is-num ops-vch-cell-amt', formatVndCommaNumber(rawAmt, { showPlus: vt === 'ADJ' }));

          // Col 7: Trạng thái
          const td7 = doc.createElement('td');
          if (mau4) {
            const stCls = mau4.statusKey === 'paid'
              ? 'is-mint'
              : (mau4.statusKey === 'mismatch' ? 'is-rose' : 'is-amber');
            td7.appendChild(el(doc, 'span', `ops-vch-status-pill ${stCls}`, mau4.badgeLabel));
            if (mau4.matchFirstLabel) {
              const mfEl = el(doc, 'div', `ops-rec-pc-mf-badge ${mau4.matchFirstTone || 'is-mint'}`, mau4.matchFirstLabel);
              mfEl.setAttribute('data-pc-match-first-badge', 'true');
              mfEl.setAttribute('data-pc-match-first-status', mau4.matchFirstStatus || mau4.statusKey);
              td7.appendChild(mfEl);
            }
          } else {
            const canExp = isVoucherPdfExportable(v);
            const isQrVerified = Boolean(
              v.qrReconcileStatusLabel === 'Đã đối soát QR'
              || (isVoucherQrAutoReceipt(v) && v.statementVerified === true)
            );
            const ptPill = el(
              doc,
              'span',
              `ops-vch-status-pill ${canExp ? 'is-mint' : 'is-amber'}`,
              isQrVerified ? 'Đã đối soát QR' : (canExp ? 'Đã thu' : 'Chờ xác nhận')
            );
            if (isQrVerified) ptPill.setAttribute('data-qr-reconcile-badge', 'true');
            td7.appendChild(ptPill);
          }

          // Col 8: Thao tác
          const td8 = el(doc, 'td', 'ops-vch-cell-actions');
          const actWrap = el(doc, 'div', 'ops-vch-act-wrap');
          const viewBtn = el(doc, 'button', 'ops-vch-row-btn', 'Xem');
          viewBtn.type = 'button';
          viewBtn.addEventListener('click', () => {
            if (mau4) openPcFullDetailModal(v, matchedTx, mau4);
            else openPtDetailModal(v);
          });
          actWrap.appendChild(viewBtn);

          const moreBtn = el(doc, 'button', 'ops-vch-dots-btn', '...');
          moreBtn.type = 'button';
          moreBtn.setAttribute('aria-label', 'Thao tác khác');
          moreBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openRowActionMenuKey = openRowActionMenuKey === rowKey ? '' : rowKey;
            render();
          });
          actWrap.appendChild(moreBtn);

          if (openRowActionMenuKey === rowKey) {
            const menu = el(doc, 'div', 'ops-vch-row-menu');
            const mView = el(doc, 'button', 'ops-vch-row-menu-item', 'Xem chi tiết');
            mView.type = 'button';
            mView.addEventListener('click', () => {
              openRowActionMenuKey = '';
              if (mau4) openPcFullDetailModal(v, matchedTx, mau4);
              else openPtDetailModal(v);
            });
            menu.appendChild(mView);

            if (isVoucherPdfExportable(v)) {
              const mPdf = el(doc, 'button', 'ops-vch-row-menu-item', 'Xuất PDF');
              mPdf.type = 'button';
              mPdf.addEventListener('click', () => {
                openRowActionMenuKey = '';
                handleExportVoucherPdf(v);
              });
              menu.appendChild(mPdf);
            }
            if (mau4) {
              const mTx = el(doc, 'button', 'ops-vch-row-menu-item', 'Xem giao dịch sao kê');
              mTx.type = 'button';
              mTx.addEventListener('click', () => {
                openRowActionMenuKey = '';
                openPcBankTxModal(v, matchedTx, mau4);
              });
              menu.appendChild(mTx);
            }
            actWrap.appendChild(menu);
          }
          td8.appendChild(actWrap);

          tr.append(td1, td2, td3, td4, td5, td6, td7, td8);
          tbody.appendChild(tr);
        }
      }
      table.appendChild(tbody);
      tableCard.appendChild(table);
      desktopWrap.appendChild(tableCard);
      container.appendChild(desktopWrap);

      // Dedicated Chi chờ đối soát (OUTFLOW) section on Phiếu chi (PC) tab — strictly separated from Phiếu thu chờ!
      if (thuchiTab === 'PC' && canSeeActualPaid && pendingOutflowFiltered.length > 0 && (pcStatusFilter === 'ALL' || pcStatusFilter === 'PENDING_OUTFLOW')) {
        const outTotalAmt = pendingOutflowFiltered.reduce((s, t) => s + Math.max(0, Math.round(Number(t.remainingAmount ?? t.amount) || 0)), 0);
        const outSec = el(doc, 'section', 'ops-card');
        outSec.style.marginTop = '12px';
        outSec.setAttribute('data-pending-outflow-section', 'true');
        outSec.setAttribute('data-pending-outflow-count', String(pendingOutflowFiltered.length));
        outSec.setAttribute('data-pending-outflow-total', String(outTotalAmt));

        const outHead = el(doc, 'div', 'ops-b26-head');
        outHead.append(
          el(doc, 'h2', 'ops-b26-title', `Chi chờ đối soát (${pendingOutflowFiltered.length} giao dịch · ${formatVndCommaNumber(outTotalAmt)}đ)`),
          el(doc, 'span', 'ops-fin-pill-tag is-peach', 'Tách riêng khỏi Phiếu thu chờ')
        );
        outSec.appendChild(outHead);

        const outTableCard = el(doc, 'div', 'ops-vch-table-card');
        outTableCard.style.overflowX = 'auto';
        const outTable = el(doc, 'table', 'ops-vch-table');
        outTable.setAttribute('data-pending-outflow-table', 'true');
        const outThead = doc.createElement('thead');
        const outTrh = doc.createElement('tr');
        ['Mã GD / Ngày', 'Loại chi', 'Đơn vị thụ hưởng', 'Nội dung sao kê', 'Nguồn chi', 'Số tiền chi (VND)', 'Trạng thái', 'Thao tác'].forEach((h, idx) => {
          const th = doc.createElement('th');
          th.textContent = h;
          if (idx === 5) th.className = 'is-num';
          if (idx === 3) th.style.maxWidth = '210px';
          if (idx === 6) {
            th.style.minWidth = '132px';
            th.style.whiteSpace = 'nowrap';
          }
          if (idx === 7) th.style.minWidth = '112px';
          outTrh.appendChild(th);
        });
        outThead.appendChild(outTrh);
        outTable.appendChild(outThead);

        const outTbody = doc.createElement('tbody');
        for (const tx of pendingOutflowFiltered) {
          const oMeta = tx.pendingOutflowMeta || resolvePendingOutflowMetaUi(tx);
          const tr = doc.createElement('tr');
          tr.setAttribute('data-pending-outflow-tx-id', tx.txId || '');
          tr.setAttribute('data-tx-direction', 'OUT');
          if (oMeta.supplierTopupCode) tr.setAttribute('data-supplier-topup-code', oMeta.supplierTopupCode);

          const td1 = doc.createElement('td');
          td1.append(
            el(doc, 'div', 'ops-vch-cell-bold', tx.gdCode || tx.txRef || tx.txId || 'GD'),
            el(doc, 'div', 'ops-vch-cell-sub', formatDateTimeShortVi(tx.txDate, tx.createdAt))
          );

          const td2 = el(doc, 'td', 'ops-vch-cell-bold', oMeta.categoryLabel);
          if (oMeta.supplierTopupLabel) {
            td2.appendChild(el(doc, 'div', 'ops-vch-cell-sub', oMeta.supplierTopupLabel));
          }

          const td3 = doc.createElement('td');
          td3.appendChild(el(doc, 'div', 'ops-vch-cell-bold', tx.bankPayerName || tx.beneficiaryName || tx.partnerName || '—'));

          const td4 = el(doc, 'td', 'ops-vch-cell-note', tx.description || 'Giao dịch chi chờ đối soát');

          const td5 = doc.createElement('td');
          td5.append(
            createBankSourceBadgeEl(tx),
            el(doc, 'div', 'ops-vch-cell-sub', resolveDesktopBranchDisplay(tx))
          );

          const td6 = el(doc, 'td', 'is-num ops-vch-cell-amt', formatVndCommaNumber(tx.remainingAmount ?? tx.amount));

          const td7 = doc.createElement('td');
          td7.appendChild(el(doc, 'span', 'ops-vch-status-pill is-amber', oMeta.statusLabel));

          const td8 = el(doc, 'td', 'ops-vch-cell-actions');
          const actWrap = el(doc, 'div', 'ops-vch-act-wrap');
          if (canMutate) {
            const actBtn = el(doc, 'button', 'ops-vch-row-btn', 'Đối soát chi');
            actBtn.type = 'button';
            actBtn.addEventListener('click', () => {
              selectedTxId = tx.txId;
              allocMode = '1_TO_N';
              thuchiTab = 'UNALLOCATED';
              render();
            });
            actWrap.appendChild(actBtn);
          } else {
            actWrap.appendChild(el(doc, 'span', 'ops-vch-cell-sub', 'Chỉ xem'));
          }
          const outB26Btn = createBooking2026ButtonEl(tx);
          if (outB26Btn) actWrap.appendChild(outB26Btn);
          td8.appendChild(actWrap);

          tr.append(td1, td2, td3, td4, td5, td6, td7, td8);
          outTbody.appendChild(tr);
        }
        outTable.appendChild(outTbody);
        outTableCard.appendChild(outTable);
        outSec.appendChild(outTableCard);
        container.appendChild(outSec);
      }

      // FOOTER TOTAL BAR (C02 / C03)
      container.appendChild(buildVouchersFooterBar(thuchiTab, slicedDesktop.totalCount, slicedDesktop.shownCount, filteredTotalAmt));

      // MOBILE CARDS & MẪU 4 2-CARD PC LAYOUT (100% preserved for < 1024px)
      const mobileWrap = el(doc, 'div', 'ops-vch-mobile-only');
      if (thuchiTab === 'PC') {
        const pcFilterBar = el(doc, 'div', 'ops-pc-mau4-filter-bar');
        pcFilterBar.setAttribute('data-pc-mau4-filter-bar', 'true');

        const stSel = doc.createElement('select');
        stSel.className = 'ops-select';
        stSel.setAttribute('aria-label', 'Lọc trạng thái phiếu chi');
        stSel.setAttribute('data-pc-filter-mobile', 'status');
        [
          { value: 'ALL', label: 'Tất cả trạng thái' },
          { value: 'PENDING_OUTFLOW', label: `Chi chờ đối soát (${pendingOutflowTxs.length})` },
          { value: 'PAID', label: 'Đã chi' },
          { value: 'WAITING_TRANSFER', label: 'Chờ chuyển' },
          { value: 'PARTIAL_PAID', label: 'Chi một phần' },
          { value: 'MISMATCH', label: 'Lệch đối soát' }
        ].forEach((opt) => {
          const o = doc.createElement('option');
          o.value = opt.value;
          o.textContent = opt.label;
          if (pcStatusFilter === opt.value) o.selected = true;
          stSel.appendChild(o);
        });
        stSel.addEventListener('change', () => {
          pcStatusFilter = stSel.value;
          pageStates.PC.resetVisibleLimit();
          render();
        });

        const srcSel = doc.createElement('select');
        srcSel.className = 'ops-select';
        srcSel.setAttribute('aria-label', 'Lọc nguồn chi');
        srcSel.setAttribute('data-pc-filter', 'accountGroup');
        FUND_ACCOUNT_GROUP_CHIPS.forEach((grp) => {
          const o = doc.createElement('option');
          o.value = grp.value;
          o.textContent = grp.label;
          if (accountGroupFilter === grp.value) o.selected = true;
          srcSel.appendChild(o);
        });
        srcSel.addEventListener('change', () => {
          accountGroupFilter = srcSel.value;
          resetAllVisibleLimits();
          render();
        });

        pcFilterBar.append(stSel, srcSel);
        mobileWrap.appendChild(pcFilterBar);
      }

      mobileWrap.appendChild(
        renderOpsPageSizeBar({
          doc,
          totalCount: sliced.totalCount,
          shownCount: sliced.shownCount,
          unitLabel: 'phiếu',
          pageSize: sliced.pageSize,
          options: RECONCILE_PAGE_SIZE_OPTIONS,
          extraClass: 'ops-fin-page-size-bar',
          onPageSizeChange: (nextSize) => {
            ps.setPageSize(nextSize);
            desktopRowLimitByTab[thuchiTab] = nextSize;
            render();
          }
        })
      );
      if (!list.length) {
        mobileWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', `Chưa có ${thuchiTab === 'PT' ? 'Phiếu thu (PT)' : 'Phiếu chi (PC)'} nào khớp bộ lọc.`));
      } else {
        const wrap = el(doc, 'div', 'ops-form-stack');
        for (const v of sliced.items) {
          const vt = normalizeVoucherType(v);
          const ovMeta = getOutsideVoucherStatusMeta(v);
          const isOutsidePc = vt === 'PC' && ovMeta.isOutsideVoucher;
          const isOffsetSource = resolveUiFundAccountGroup(v) === 'SUPPLIER_FUND_OFFSET' || v.isCostAllocationOnly === true;

          // M07 Mẫu 4 (IMG_09 Mobile / IMG_10 Desktop) 2-card detail layout for PC vouchers
          if (thuchiTab === 'PC' && vt === 'PC') {
            const matchedTx = findMatchedDebitTxForPc(v);
            const mau4 = resolvePcMau4AutoReconcileState(v, matchedTx, ovMeta, {
              sheetUrl: sheetConfigUrl,
              sheetId: sheetConfigId
            });

            const pairWrap = el(doc, 'article', 'ops-pc-mau4-grid');
            pairWrap.setAttribute('data-voucher-no', v.voucherNo || '');
            pairWrap.setAttribute('data-pc-mau4-pair', 'true');
            pairWrap.setAttribute('data-pc-mau4-status', mau4.statusKey);
            if (isOutsidePc) pairWrap.setAttribute('data-outside-pc-card', 'true');

            // Left / Top Card: Compact Mobile PC Card (05-Thu-Chi-mobile-gon.png) + full backward-compat metadata
            const leftCard = el(doc, 'section', 'ops-pc-mau4-card ops-pc-mobile-compact-card');
            leftCard.setAttribute('data-pc-mau4-voucher-card', 'true');

            const lHead = el(doc, 'div', 'ops-pc-mau4-card-head');
            const pcTitleH3 = el(doc, 'h3', 'ops-pc-mau4-title');
            pcTitleH3.append(
              el(doc, 'span', 'ops-pc-mau4-legacy-detail', 'Phiếu chi '),
              doc.createTextNode(mau4.pcNo)
            );
            lHead.appendChild(pcTitleH3);
            const statusPill = el(doc, 'span', `ops-fin-pill-tag ${mau4.badgeTone}`, mau4.badgeLabel);
            statusPill.setAttribute('data-pc-mau4-badge', mau4.statusKey);
            lHead.appendChild(statusPill);
            leftCard.appendChild(lHead);

            const midRow = el(doc, 'div', 'ops-pc-mobile-mid-row');
            midRow.append(
              el(doc, 'div', 'ops-pc-mau4-supplier', mau4.supplierName),
              el(doc, 'strong', 'ops-pc-mobile-amt', formatVndCommaNumber(mau4.actualPaidAmount) + 'đ')
            );
            leftCard.appendChild(midRow);

            const subMetaLine = el(
              doc,
              'div',
              'ops-pc-mobile-subline',
              `${mau4.fundSourceLabel} \u00b7 ${mau4.statementContent}`
            );
            leftCard.appendChild(subMetaLine);

            const mobActions2 = el(doc, 'div', 'ops-pc-mobile-btn-row');
            const copyPcBtn = el(doc, 'button', 'ops-pc-mobile-act-btn', 'Sao chép mã PC');
            copyPcBtn.type = 'button';
            copyPcBtn.setAttribute('data-action', 'copy-pc-code-mobile');
            copyPcBtn.setAttribute('data-copy-pc', mau4.pcNo);
            copyPcBtn.addEventListener('click', async () => {
              try {
                if (doc?.defaultView?.navigator?.clipboard?.writeText) {
                  await doc.defaultView.navigator.clipboard.writeText(mau4.pcNo);
                }
              } catch (_) {}
              toast(`Đã sao chép mã ${mau4.pcNo}`, 'success');
            });
            const viewPcBtn = el(doc, 'button', 'ops-pc-mobile-act-btn', 'Xem phiếu');
            viewPcBtn.type = 'button';
            viewPcBtn.setAttribute('data-action', 'view-pc-detail-mobile');
            viewPcBtn.setAttribute('data-voucher-no', v.voucherNo || '');
            viewPcBtn.addEventListener('click', () => openPcFullDetailModal(v, matchedTx, mau4));
            mobActions2.append(copyPcBtn, viewPcBtn);
            leftCard.appendChild(mobActions2);

            const legacyDetailWrap = el(doc, 'div', 'ops-pc-mau4-legacy-detail');
            const kvLeft = el(doc, 'div', 'ops-pc-mau4-kv');
            const addKvRow = (target, lbl, val, valCls = '') => {
              const row = el(doc, 'div', 'ops-pc-mau4-kv-row');
              row.append(
                el(doc, 'span', 'ops-pc-mau4-kv-lbl', lbl),
                el(doc, 'span', `ops-pc-mau4-kv-val${valCls ? ` ${valCls}` : ''}`, val)
              );
              target.appendChild(row);
            };
            addKvRow(kvLeft, 'Mã đơn', mau4.orderCode);
            addKvRow(kvLeft, 'Đề nghị', mau4.proposalSummary);
            addKvRow(kvLeft, 'Ngày thực chi', mau4.actualPaidDateDisplay);
            addKvRow(kvLeft, 'Nguồn chi', mau4.fundSourceLabel);
            addKvRow(kvLeft, 'Số tiền thực chi', formatVnd(mau4.actualPaidAmount), 'is-forest');
            legacyDetailWrap.appendChild(kvLeft);

            // Preserve v6.10.7 date & 2-layer approval/disbursement metadata seamlessly
            const datesRow = el(doc, 'div', 'ops-fin-m-meta');
            datesRow.setAttribute('data-voucher-dates', 'true');
            const txDateSpan = el(doc, 'span', '', `Ngày thu/chi: ${ovMeta.voucherDateDisplay}`);
            txDateSpan.setAttribute('data-voucher-date', 'true');
            const sepDot = el(doc, 'span', '', ' \u00b7 ');
            const stmtDateSpan = el(doc, 'span', '', `Ngày chứng từ: ${ovMeta.statementDateDisplay}`);
            stmtDateSpan.setAttribute('data-voucher-statement-date', 'true');
            stmtDateSpan.setAttribute('data-readonly', 'true');
            datesRow.append(txDateSpan, sepDot, stmtDateSpan);
            legacyDetailWrap.appendChild(datesRow);

            const statusStrip = el(doc, 'div', 'ops-fin-pill-row');
            if (isOutsidePc) {
              statusStrip.setAttribute('data-outside-pc-status-layers', 'true');
              const apprPill = el(doc, 'span', `ops-fin-pill-tag ${ovMeta.approvalTone}`, ovMeta.approvalLabel);
              apprPill.setAttribute('data-pc-approval-status', ovMeta.approvalStatus);
              const disbPill = el(doc, 'span', `ops-fin-pill-tag ${ovMeta.disbursementTone}`, ovMeta.disbursementLabel);
              disbPill.setAttribute('data-pc-disbursement-status', ovMeta.disbursementStatus);
              statusStrip.append(apprPill, disbPill);
            }
            if (isOffsetSource) {
              const offPill = el(doc, 'span', 'ops-fin-pill-tag is-lavender', OFFSET_SOURCE_NOTE);
              offPill.setAttribute('data-offset-source-badge', 'true');
              statusStrip.appendChild(offPill);
            }
            if (statusStrip.childNodes.length > 0) legacyDetailWrap.appendChild(statusStrip);

            const leftFoot = el(doc, 'div', 'ops-pc-mau4-foot-actions');
            const extraBtns = el(doc, 'div', 'ops-fin-inline-flex');
            extraBtns.style.gap = '6px';
            extraBtns.style.flexWrap = 'wrap';

            if (isOutsidePc && canApprovePaymentVoucher && ovMeta.approvalStatus === 'pending_approval') {
              const approveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Duyệt chi');
              approveBtn.type = 'button';
              approveBtn.setAttribute('data-action', 'approve-outside-pc');
              approveBtn.setAttribute('data-voucher-no', v.voucherNo || '');
              approveBtn.addEventListener('click', () => openApproveOutsidePcModal(v, 'approve'));

              const rejectBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Từ chối');
              rejectBtn.type = 'button';
              rejectBtn.setAttribute('data-action', 'reject-outside-pc');
              rejectBtn.setAttribute('data-voucher-no', v.voucherNo || '');
              rejectBtn.addEventListener('click', () => openApproveOutsidePcModal(v, 'reject'));

              extraBtns.append(approveBtn, rejectBtn);
            }

            if (
              isOutsidePc
              && canDisburseApprovedPayment
              && ovMeta.approvalStatus === 'approved_waiting_payment'
              && ovMeta.disbursementStatus === 'unpaid'
            ) {
              const disbBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận đã chuyển + UNC');
              disbBtn.type = 'button';
              disbBtn.setAttribute('data-action', 'mark-pc-transferred');
              disbBtn.setAttribute('data-voucher-no', v.voucherNo || '');
              disbBtn.addEventListener('click', () => openDisburseApprovedPcModal(v));
              extraBtns.appendChild(disbBtn);
            }

            if (extraBtns.childNodes.length > 0) leftFoot.appendChild(extraBtns);

            const viewDocBtn = el(doc, 'button', 'ops-pc-mau4-full-btn', 'Xem chứng từ');
            viewDocBtn.type = 'button';
            viewDocBtn.setAttribute('data-action', 'view-pc-document');
            viewDocBtn.setAttribute('data-voucher-no', v.voucherNo || '');
            viewDocBtn.addEventListener('click', () => openPcDocumentModal(v, mau4));
            leftFoot.appendChild(viewDocBtn);
            legacyDetailWrap.appendChild(leftFoot);
            leftCard.appendChild(legacyDetailWrap);

            // Right / Bottom Card: Đối soát tự động (kept in DOM for backward compat; collapsed on compact mobile view)
            const rightCard = el(doc, 'section', 'ops-pc-mau4-card ops-pc-mau4-legacy-detail');
            rightCard.setAttribute('data-pc-mau4-reconcile-card', 'true');
            rightCard.appendChild(el(doc, 'h3', 'ops-pc-mau4-title', 'Đối soát tự động'));

            const openSheetLink = doc.createElement('a');
            openSheetLink.href = mau4.sheetUrl;
            openSheetLink.target = '_blank';
            openSheetLink.rel = 'noopener noreferrer';
            openSheetLink.className = 'ops-pc-mau4-full-btn';
            openSheetLink.setAttribute('data-action', 'open-reconcile-2027-sheet');
            openSheetLink.append(
              el(doc, 'span', '', 'Mở file Đối soát 2027'),
              createIconSvg(doc, 'external_link')
            );
            rightCard.appendChild(openSheetLink);

            const srcTitle = el(doc, 'div', 'ops-pc-mau4-src-title', mau4.statementDirectionLabel);
            srcTitle.setAttribute('data-pc-mau4-source-direction', 'true');
            rightCard.appendChild(srcTitle);

            const kvRight = el(doc, 'div', 'ops-pc-mau4-kv');
            addKvRow(kvRight, 'Nội dung sao kê', mau4.statementContent);
            addKvRow(
              kvRight,
              'Số tiền thực chi',
              mau4.statementAmount > 0 ? formatVnd(mau4.statementAmount) : 'Chờ sao kê',
              mau4.statementAmount > 0 ? 'is-forest' : ''
            );
            addKvRow(kvRight, 'Ngày sao kê', mau4.statementDateDisplay);
            rightCard.appendChild(kvRight);

            const noticeClass = mau4.reconcileNoticeTone === 'mint'
              ? 'ops-pc-mau4-mint-box'
              : (mau4.reconcileNoticeTone === 'danger' ? 'ops-pc-mau4-danger-box' : 'ops-pc-mau4-warn-box');
            const noticeIconKind = mau4.reconcileNoticeTone === 'mint'
              ? 'check_circle'
              : (mau4.reconcileNoticeTone === 'danger' ? 'alert_triangle' : 'clock');
            const noticeBox = el(doc, 'div', noticeClass);
            noticeBox.setAttribute('data-pc-mau4-notice', mau4.reconcileNoticeTone);
            noticeBox.append(createIconSvg(doc, noticeIconKind), el(doc, 'span', '', mau4.reconcileNoticeText));
            rightCard.appendChild(noticeBox);

            const rightFoot = el(doc, 'div', 'ops-pc-mau4-foot-actions');
            const viewTxBtn = el(doc, 'button', 'ops-pc-mau4-full-btn', 'Xem giao dịch sao kê');
            viewTxBtn.type = 'button';
            viewTxBtn.setAttribute('data-action', 'view-pc-bank-tx');
            viewTxBtn.setAttribute('data-voucher-no', v.voucherNo || '');
            viewTxBtn.addEventListener('click', () => openPcBankTxModal(v, matchedTx, mau4));
            rightFoot.appendChild(viewTxBtn);
            rightCard.appendChild(rightFoot);

            pairWrap.append(leftCard, rightCard);
            wrap.appendChild(pairWrap);
            continue;
          }

          const card = el(doc, 'article', 'ops-fin-m-card');
          card.setAttribute('data-voucher-no', v.voucherNo || '');
          if (isOutsidePc) card.setAttribute('data-outside-pc-card', 'true');

          const top = el(doc, 'div', 'ops-fin-m-card-top');
          const catLbl = BUSINESS_CATEGORY_LABELS[v.businessCategory] || (v.voucherScope === 'operating_expense' ? 'Chi phí công ty' : (vt === 'PT' ? 'Thu tiền đơn' : (vt === 'ADJ' ? 'Điều chỉnh' : 'Trả NCC')));
          top.append(
            el(doc, 'span', `ops-fin-pill-tag ${vt === 'PT' ? 'is-mint' : (vt === 'ADJ' ? 'is-lavender' : 'is-peach')}`, catLbl),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(vt === 'ADJ' ? (v.signedAmount ?? v.amount) : v.amount, { showPlus: vt === 'ADJ' }))
          );
          const codeRow = el(doc, 'div', 'ops-fin-m-code-row');
          codeRow.append(
            el(doc, 'strong', 'ops-fin-m-code', v.voucherNo || vt),
            el(doc, 'span', 'ops-fin-m-subcode', v.orderCode ? `Đơn ${v.orderCode}` : (v.fundLabel || v.statusColumnLabel || 'Ngoài đơn hàng')),
            ...(isVoucherQrAutoReceipt(v) ? [el(doc, 'span', 'ops-fin-pill-tag is-lavender', 'QR tự lập phiếu')] : [])
          );

          const accLbl = ACCOUNT_GROUP_SHORT[resolveUiFundAccountGroup(v)] || ACCOUNT_GROUP_SHORT[String(v.accountGroup || 'COMPANY_ACCOUNT').toUpperCase()] || 'TK Công ty';
          const meta = el(
            doc,
            'div',
            'ops-fin-m-meta',
            `${accLbl} \u00b7 ${v.partyName || v.payerName || v.receiverName || '—'}`
          );

          const datesRow = el(doc, 'div', 'ops-fin-m-meta');
          datesRow.setAttribute('data-voucher-dates', 'true');
          const txDateSpan = el(doc, 'span', '', `Ngày thu/chi: ${ovMeta.voucherDateDisplay}`);
          txDateSpan.setAttribute('data-voucher-date', 'true');
          const sepDot = el(doc, 'span', '', ' \u00b7 ');
          const stmtDateSpan = el(doc, 'span', '', `Ngày chứng từ: ${ovMeta.statementDateDisplay}`);
          stmtDateSpan.setAttribute('data-voucher-statement-date', 'true');
          stmtDateSpan.setAttribute('data-readonly', 'true');
          datesRow.append(txDateSpan, sepDot, stmtDateSpan);

          const statusStrip = el(doc, 'div', 'ops-fin-pill-row');
          statusStrip.style.marginTop = '4px';
          if (isOutsidePc) {
            statusStrip.setAttribute('data-outside-pc-status-layers', 'true');
            const apprPill = el(doc, 'span', `ops-fin-pill-tag ${ovMeta.approvalTone}`, ovMeta.approvalLabel);
            apprPill.setAttribute('data-pc-approval-status', ovMeta.approvalStatus);
            const disbPill = el(doc, 'span', `ops-fin-pill-tag ${ovMeta.disbursementTone}`, ovMeta.disbursementLabel);
            disbPill.setAttribute('data-pc-disbursement-status', ovMeta.disbursementStatus);
            statusStrip.append(apprPill, disbPill);
          }
          if (isOffsetSource) {
            const offPill = el(doc, 'span', 'ops-fin-pill-tag is-lavender', OFFSET_SOURCE_NOTE);
            offPill.setAttribute('data-offset-source-badge', 'true');
            statusStrip.appendChild(offPill);
          }

          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          const canExportThis = isVoucherPdfExportable(v);
          if (vt === 'PT' && !canExportThis) {
            const unvTag = el(doc, 'span', 'ops-fin-pill-tag is-danger', UNVERIFIED_RECEIPT_LABEL);
            unvTag.setAttribute('data-unverified-receipt', 'true');
            foot.appendChild(unvTag);
          } else {
            foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', v.reason || 'Chứng từ đã xác nhận'));
          }

          const footBtns = el(doc, 'div', 'ops-fin-inline-flex');
          footBtns.style.gap = '6px';
          footBtns.style.flexWrap = 'wrap';

          // Founder-only approval actions on outside-order PC in pending_approval
          if (isOutsidePc && canApprovePaymentVoucher && ovMeta.approvalStatus === 'pending_approval') {
            const approveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Duyệt chi');
            approveBtn.type = 'button';
            approveBtn.setAttribute('data-action', 'approve-outside-pc');
            approveBtn.setAttribute('data-voucher-no', v.voucherNo || '');
            approveBtn.addEventListener('click', () => openApproveOutsidePcModal(v, 'approve'));

            const rejectBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Từ chối');
            rejectBtn.type = 'button';
            rejectBtn.setAttribute('data-action', 'reject-outside-pc');
            rejectBtn.setAttribute('data-voucher-no', v.voucherNo || '');
            rejectBtn.addEventListener('click', () => openApproveOutsidePcModal(v, 'reject'));

            footBtns.append(approveBtn, rejectBtn);
          }

          // NV007 Phương Linh-only disbursement action on Founder-approved unpaid PC
          if (
            isOutsidePc
            && canDisburseApprovedPayment
            && ovMeta.approvalStatus === 'approved_waiting_payment'
            && ovMeta.disbursementStatus === 'unpaid'
          ) {
            const disbBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận đã chuyển + UNC');
            disbBtn.type = 'button';
            disbBtn.setAttribute('data-action', 'mark-pc-transferred');
            disbBtn.setAttribute('data-voucher-no', v.voucherNo || '');
            disbBtn.addEventListener('click', () => openDisburseApprovedPcModal(v));
            footBtns.appendChild(disbBtn);
          }

          if (canExportThis) {
            const pdfBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Xuất PDF');
            pdfBtn.type = 'button';
            pdfBtn.addEventListener('click', () => handleExportVoucherPdf(v));
            footBtns.appendChild(pdfBtn);
          }
          if (footBtns.childNodes.length > 0) {
            foot.appendChild(footBtns);
          }

          card.append(top, codeRow, meta, datesRow);
          if (statusStrip.childNodes.length > 0) card.appendChild(statusStrip);
          card.appendChild(foot);
          wrap.appendChild(card);
        }
        mobileWrap.appendChild(wrap);
        if (sliced.isProgressiveAll && sliced.hasMore) {
          const moreBtn = renderOpsLoadMoreButton({
            doc,
            remainingCount: sliced.remainingCount,
            batchSize: 100,
            unitLabel: 'phiếu',
            onLoadMore: () => {
              ps.loadMore();
              render();
            }
          });
          if (moreBtn) mobileWrap.appendChild(moreBtn);
        }
      }
      container.appendChild(mobileWrap);
    } else if (thuchiTab === 'UNALLOCATED') {
      container.appendChild(buildAllocationPanel());
      // Active allocations list with Confirm-Gated Reversal
      const activeAllocs = dedupeByKey(
        allocations.filter((a) => {
          if (String(a.status || 'ACTIVE').toUpperCase() !== 'ACTIVE') return false;
          if (monthFilter) {
            const dt = String(a?.txDate || a?.createdAt || '').slice(0, 7);
            if (dt && dt !== monthFilter) return false;
          }
          if (q) {
            const hay = `${a?.orderCode || ''} ${a?.allocationId || ''} ${a?.id || ''} ${a?.txRef || ''} ${a?.txId || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }),
        (a) => a?.allocationId || a?.id
      );
      if (activeAllocs.length > 0) {
        const slicedAlloc = pageStates.UNALLOCATED.slice(activeAllocs);
        const allocCard = el(doc, 'section', 'ops-card');
        allocCard.appendChild(el(doc, 'h2', 'ops-section-title', `Phân bổ đang hiệu lực (${activeAllocs.length})`));
        allocCard.appendChild(
          renderOpsPageSizeBar({
            doc,
            totalCount: slicedAlloc.totalCount,
            shownCount: slicedAlloc.shownCount,
            unitLabel: 'giao dịch',
            pageSize: slicedAlloc.pageSize,
            options: RECONCILE_PAGE_SIZE_OPTIONS,
            extraClass: 'ops-fin-page-size-bar',
            onPageSizeChange: (nextSize) => {
              pageStates.UNALLOCATED.setPageSize(nextSize);
              render();
            }
          })
        );
        const alList = el(doc, 'div', 'ops-form-stack');
        for (const al of slicedAlloc.items) {
          const row = el(doc, 'div', 'ops-fin-ledger-entry');
          const left = el(doc, 'div', '');
          const headLine = el(doc, 'div', 'ops-fin-inline-flex');
          headLine.style.gap = '6px';
          headLine.style.flexWrap = 'wrap';
          if (al.orderCode) {
            const ordBtn = createOrderDeepLinkEl(al.orderCode);
            if (ordBtn) headLine.appendChild(ordBtn);
          }
          headLine.appendChild(el(doc, 'strong', '', formatVnd(al.amount)));
          for (const vNo of extractRowLinkedVoucherNos(al)) {
            const vBadge = createLinkedVoucherBadgeEl(vNo);
            if (vBadge) headLine.appendChild(vBadge);
          }
          left.append(
            headLine,
            el(doc, 'div', 'ops-help', `Mã PB: ${al.allocationId || al.id} · GD: ${al.txRef || al.txId || '—'}`)
          );
          row.appendChild(left);
          if (canMutate) {
            const revBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Đảo phân bổ');
            revBtn.type = 'button';
            revBtn.addEventListener('click', () => openConfirmGatedReversalModal(al));
            row.appendChild(revBtn);
          }
          alList.appendChild(row);
        }
        allocCard.appendChild(alList);
        if (slicedAlloc.isProgressiveAll && slicedAlloc.hasMore) {
          const moreBtn = renderOpsLoadMoreButton({
            doc,
            remainingCount: slicedAlloc.remainingCount,
            batchSize: 100,
            unitLabel: 'giao dịch',
            onLoadMore: () => {
              pageStates.UNALLOCATED.loadMore();
              render();
            }
          });
          if (moreBtn) allocCard.appendChild(moreBtn);
        }
        container.appendChild(allocCard);
      }
    } else if (thuchiTab === 'CQ') {
      const infoCard = el(doc, 'div', 'ops-fin-mint-note');
      infoCard.append(
        el(doc, 'div', 'ops-fin-mint-note-title', 'Chuyển quỹ nội bộ (CQ) không cộng trùng doanh thu / chi phí'),
        el(doc, 'div', 'ops-fin-mint-note-desc', 'Dùng cho nộp tiền thu hộ từ TK cá nhân về công ty, hoàn ứng cá nhân chi hộ marketing hoặc luân chuyển giữa các quỹ.')
      );
      container.appendChild(infoCard);

      if (canMutate) {
        const actRow = el(doc, 'div', 'ops-fin-modal-actions');
        const newCqBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', '+ Tạo phiếu Chuyển quỹ nội bộ (CQ)');
        newCqBtn.type = 'button';
        newCqBtn.addEventListener('click', () => openCreateVoucherModal({ voucherType: 'CQ', title: 'Chuyển quỹ nội bộ / Hoàn ứng (CQ)' }));
        actRow.appendChild(newCqBtn);
        container.appendChild(actRow);
      }

      const slicedCq = pageStates.CQ.slice(cqList);
      container.appendChild(
        renderOpsPageSizeBar({
          doc,
          totalCount: slicedCq.totalCount,
          shownCount: slicedCq.shownCount,
          unitLabel: 'phiếu',
          pageSize: slicedCq.pageSize,
          options: RECONCILE_PAGE_SIZE_OPTIONS,
          extraClass: 'ops-fin-page-size-bar',
          onPageSizeChange: (nextSize) => {
            pageStates.CQ.setPageSize(nextSize);
            render();
          }
        })
      );

      if (!cqList.length) {
        container.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Chưa có chứng từ Chuyển quỹ nội bộ (CQ) nào.'));
      } else {
        const wrap = el(doc, 'div', 'ops-form-stack');
        for (const v of slicedCq.items) {
          const card = el(doc, 'article', 'ops-fin-m-card');
          const top = el(doc, 'div', 'ops-fin-m-card-top');
          top.append(
            el(doc, 'span', 'ops-fin-pill-tag is-lavender', BUSINESS_CATEGORY_LABELS[v.businessCategory] || 'Chuyển quỹ CQ'),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(v.amount))
          );
          card.append(
            top,
            el(doc, 'div', 'ops-fin-m-code', v.voucherNo || 'CQ'),
            el(doc, 'div', 'ops-fin-m-meta', `${ACCOUNT_GROUP_SHORT[v.fromAccountGroup] || v.fromAccountGroup || 'Nguồn'} -> ${ACCOUNT_GROUP_SHORT[v.toAccountGroup] || v.toAccountGroup || 'Đích'} · ${formatDateVi(v.voucherDate || v.createdAt)}`),
            el(doc, 'div', 'ops-fin-m-foot-note', v.reason || '')
          );
          wrap.appendChild(card);
        }
        container.appendChild(wrap);
        if (slicedCq.isProgressiveAll && slicedCq.hasMore) {
          const moreBtn = renderOpsLoadMoreButton({
            doc,
            remainingCount: slicedCq.remainingCount,
            batchSize: 100,
            unitLabel: 'phiếu',
            onLoadMore: () => {
              pageStates.CQ.loadMore();
              render();
            }
          });
          if (moreBtn) container.appendChild(moreBtn);
        }
      }
    } else if (thuchiTab === 'RECONCILE_2027') {
      container.appendChild(buildReconcile2027WorkspacePanel());
    } else if (thuchiTab === 'BOOKING_2026') {
      if (canViewBooking2026) container.appendChild(buildBooking2026Panel());
    } else if (thuchiTab === 'FUND_LEDGER') {
      container.appendChild(buildFundLedgersPanel());
    } else if (thuchiTab === 'REVIEW_QUEUE') {
      container.appendChild(buildReviewQueuePanel());
    } else if (thuchiTab === 'IMPORT_SHEET') {
      container.appendChild(buildImportSheetsPanel());
    } else if (thuchiTab === 'QR_STAFF_POINTS') {
      container.appendChild(buildQrStaffPointsPanel());
    }
  }

  function createEllipsisPartyNameEl(fullName, { roleLabel = 'Đối tác' } = {}) {
    const cleanName = String(fullName || '').trim() || roleLabel;
    const node = el(doc, 'div', 'ops-fin-m-meta ops-fin-party-ellipsis', cleanName);
    node.title = cleanName;
    node.setAttribute('data-party-full-name', cleanName);
    node.setAttribute('data-expanded', 'false');
    node.setAttribute('role', 'button');
    node.setAttribute('tabindex', '0');
    node.setAttribute('aria-label', `${roleLabel}: ${cleanName}`);
    node.style.display = 'block';
    node.style.maxWidth = '100%';
    node.style.overflow = 'hidden';
    node.style.textOverflow = 'ellipsis';
    node.style.whiteSpace = 'nowrap';
    node.style.cursor = 'pointer';
    const toggleExpand = () => {
      const expanded = node.getAttribute('data-expanded') === 'true';
      const next = !expanded;
      node.setAttribute('data-expanded', next ? 'true' : 'false');
      node.style.whiteSpace = next ? 'normal' : 'nowrap';
      node.style.overflow = next ? 'visible' : 'hidden';
      node.style.textOverflow = next ? 'clip' : 'ellipsis';
      node.style.wordBreak = next ? 'break-word' : 'normal';
    };
    node.addEventListener('click', toggleExpand);
    node.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        toggleExpand();
      }
    });
    return node;
  }

  function renderCongNoMode() {
    const q = searchQuery.trim().toLowerCase();
    const nowMs = Number.isFinite(Number(ctx.nowMs)) ? Number(ctx.nowMs) : Date.now();
    const canSee24hReminder = canActorReceivePaymentDueReminder(ctx.actor);

    // Strictly filter Công nợ by period/ym & branch ONLY (NEVER by bank account / fundAccountGroup)
    const activeOrders = orders.filter((o) => {
      if (!o || o.isDeleted === true || o.status === 'deleted') return false;
      if (!matchesBranchFilter(o)) return false;
      const ordDt = o.bookedDate || o.orderDate || o.bookingDate || o.serviceDate || o.checkIn || o.createdAt || o.ym || '';
      if (!matchesPeriodAndDateFilter(ordDt)) return false;
      return true;
    });

    // Compute receivable & customer refund items
    const receivableItems = [];
    const payableItems = [];
    const paymentReminders24h = [];

    for (const o of activeOrders) {
      const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(o.customerRefundPaid) || 0));
      const netReceived = Math.max(0, ar - refundPaid);
      const remRecv = (o.totalReceivable === undefined && o.remainingReceivable !== undefined)
        ? Math.max(0, Math.round(Number(o.remainingReceivable) || 0))
        : Math.max(0, tr - netReceived);
      const refundReq = o.customerRefundRequired !== undefined
        ? Math.max(0, Math.round(Number(o.customerRefundRequired) || 0))
        : Math.max(0, ar - tr - refundPaid);

      const tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
      const ap = canSeeActualPaid ? Math.max(0, Math.round(Number(o.actualPaid) || 0)) : 0;
      const remPay = Math.max(0, tp - ap);

      const dueDate = String(o.paymentDueDate || o.paymentDeadline || o.supplierPaymentDeadline || o.checkIn || '').slice(0, 10);
      const dueInfo = classifyDueStatusVn(dueDate, nowMs);
      const isOverdue = dueInfo.status === 'overdue';
      const isDueSoon = dueInfo.status === 'due_soon';

      const includeReceivable = onlyRemainingPositive
        ? (remRecv > 0 && o.status !== 'cancelled')
        : (remRecv > 0 || refundReq > 0 || refundPaid > 0);
      if (includeReceivable) {
        receivableItems.push({
          order: o,
          totalReceivable: tr,
          actualReceived: ar,
          remainingReceivable: remRecv,
          customerRefundRequired: refundReq,
          customerRefundPaid: refundPaid,
          dueDate,
          dueStatus: dueInfo.status,
          dueLabel: dueInfo.label,
          daysRemaining: dueInfo.daysRemaining,
          isOverdue: isOverdue && remRecv > 0,
          isDueSoon: isDueSoon && remRecv > 0
        });
      }
      // "Đơn hoàn thành vẫn hiện nếu còn phải trả NCC"
      if (canSeeActualPaid && remPay > 0 && o.status !== 'cancelled') {
        payableItems.push({
          order: o,
          totalPayable: tp,
          actualPaid: ap,
          remainingPayable: remPay,
          dueDate,
          dueStatus: dueInfo.status,
          dueLabel: dueInfo.label,
          daysRemaining: dueInfo.daysRemaining,
          isOverdue,
          isDueSoon
        });
        if (canSee24hReminder) {
          const deadlineRaw = String(
            o.depositDeadline
            || o.paymentDeadline
            || o.supplierPaymentDeadline
            || o.paymentDueDate
            || ''
          ).trim();
          if (deadlineRaw) {
            const deadlineMs = /^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw)
              ? Date.parse(`${deadlineRaw}T17:00:00+07:00`)
              : Date.parse(deadlineRaw);
            if (Number.isFinite(deadlineMs)) {
              const remMs = deadlineMs - nowMs;
              if (remMs > 0 && remMs <= 24 * 3_600_000) {
                paymentReminders24h.push({ orderCode: o.orderCode, hoursLeft: Math.max(1, Math.ceil(remMs / 3_600_000)) });
              }
            }
          }
        }
      }
    }

    const totalRemainingRecv = receivableItems.reduce((s, x) => s + x.remainingReceivable, 0);
    const totalRefundRequired = receivableItems.reduce((s, x) => s + x.customerRefundRequired, 0);
    const totalRemainingPay = payableItems.reduce((s, x) => s + x.remainingPayable, 0);
    const totalOverduePay = payableItems.filter((x) => x.isOverdue).reduce((s, x) => s + x.remainingPayable, 0);

    const formatDebtVnd = (amount) => `${formatVndCommaNumber(amount)}đ`;

    // 1. Compact Header (Rev2 — NO duplicate "Công nợ" H1; integrates into Finance Hub 1-row bar on Desktop)
    const congNoTop = el(doc, 'div', 'ops-congno-compact-header');
    congNoTop.setAttribute('data-congno-compact-header', 'true');

    // 2. Segmented 2-Tab Bar (Phải thu khách | Phải trả NCC)
    const segBar = el(doc, 'div', 'ops-fin-seg-tabs is-2col ops-congno-seg-tabs');
    segBar.setAttribute('data-debt-side-tabs', 'true');
    const dTabs = [{ key: 'RECEIVABLE', label: 'Phải thu khách' }];
    if (canSeeActualPaid) dTabs.push({ key: 'PAYABLE', label: 'Phải trả NCC' });
    for (const t of dTabs) {
      const btn = el(doc, 'button', `ops-fin-seg-btn${debtTab === t.key ? ' is-active' : ''}`, t.label);
      btn.type = 'button';
      btn.setAttribute('data-debt-tab', t.key);
      btn.addEventListener('click', () => {
        debtTab = t.key;
        render();
      });
      segBar.appendChild(btn);
    }
    const debtDesktopNote = el(doc, 'span', 'ops-congno-desktop-note', 'Đơn hoàn thành vẫn hiện nếu còn phải trả NCC');

    if (ctx.debtsSideTabsSlot) {
      ctx.debtsSideTabsSlot.innerHTML = '';
      ctx.debtsSideTabsSlot.append(segBar, debtDesktopNote);
    } else {
      const head = el(doc, 'div', 'ops-fin-m1-head ops-congno-head-row');
      head.append(segBar, debtDesktopNote);
      congNoTop.appendChild(head);
    }

    if (canSee24hReminder && paymentReminders24h.length > 0) {
      const remBox = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `Nhắc hạn thanh toán trước 24h (Kế toán thanh toán): ${paymentReminders24h.length} đơn sắp đến hạn (${paymentReminders24h.map((r) => `${r.orderCode} - còn ${r.hoursLeft}h`).join(', ')}).`
      );
      remBox.setAttribute('data-payment-due-reminder-24h', 'true');
      congNoTop.appendChild(remBox);
    }

    // 3. 2-Column KPI Summary Cards (Rev2 — label on top, single-line comma-formatted VND below)
    const kpi2 = el(doc, 'div', 'ops-fin-m-kpi-2 ops-congno-kpi-strip');
    if (debtTab === 'PAYABLE') {
      const c1 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c1.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CÒN PHẢI TRẢ'), el(doc, 'div', 'ops-fin-m-kpi-val', formatDebtVnd(totalRemainingPay)));
      const c2 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c2.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'ĐÃ QUÁ HẠN'), el(doc, 'div', 'ops-fin-m-kpi-val is-terracotta', formatDebtVnd(totalOverduePay)));
      kpi2.append(c1, c2);
    } else {
      const c1 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c1.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CÒN PHẢI THU'), el(doc, 'div', 'ops-fin-m-kpi-val', formatDebtVnd(totalRemainingRecv)));
      const c2 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c2.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CÒN PHẢI HOÀN KHÁCH'), el(doc, 'div', 'ops-fin-m-kpi-val is-terracotta', formatDebtVnd(totalRefundRequired)));
      kpi2.append(c1, c2);
    }
    congNoTop.appendChild(kpi2);
    container.appendChild(congNoTop);

    const debtDateLbl = formatActiveDateFilterLabel();
    if (debtDateLbl || branchFilter || (debtTab === 'RECEIVABLE' && onlyRemainingPositive)) {
      const debtActiveStrip = el(doc, 'div', 'ops-fin-pill-row');
      debtActiveStrip.setAttribute('data-debt-active-filters', 'true');
      if (debtDateLbl) {
        const dChip = el(doc, 'button', 'ops-fin-pill-btn is-active', `${debtDateLbl} \u00d7`);
        dChip.type = 'button';
        dChip.setAttribute('data-active-filter-chip', 'period');
        dChip.addEventListener('click', () => {
          monthFilter = '';
          periodFilter = '';
          dateFromFilter = '';
          dateToFilter = '';
          resetAllVisibleLimits();
          render();
        });
        debtActiveStrip.appendChild(dChip);
      }
      if (branchFilter) {
        const bChip = el(doc, 'button', 'ops-fin-pill-btn is-active', `VP: ${formatReconcileBranchLabel(branchFilter)} \u00d7`);
        bChip.type = 'button';
        bChip.setAttribute('data-active-filter-chip', 'branch');
        bChip.addEventListener('click', () => {
          branchFilter = '';
          resetAllVisibleLimits();
          render();
        });
        debtActiveStrip.appendChild(bChip);
      }
      if (debtTab === 'RECEIVABLE' && onlyRemainingPositive) {
        const remChip = el(doc, 'button', 'ops-fin-pill-btn is-active', 'Chỉ còn phải thu > 0 \u00d7');
        remChip.type = 'button';
        remChip.setAttribute('data-active-filter-chip', 'onlyRemainingPositive');
        remChip.addEventListener('click', () => {
          onlyRemainingPositive = false;
          resetAllVisibleLimits();
          render();
        });
        debtActiveStrip.appendChild(remChip);
      }
      container.appendChild(debtActiveStrip);
    }

    // 4. Search + Filter Bar (Mẫu 3)
    const searchBar = el(doc, 'div', 'ops-fin-search-row');
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap');
    searchBox.appendChild(createIconSvg(doc, 'search'));
    const sInp = doc.createElement('input');
    sInp.type = 'search';
    sInp.className = 'ops-fin-search-input';
    sInp.value = searchQuery;
    sInp.placeholder = 'Tìm mã đơn, nhà cung cấp, khách hàng...';
    sInp.addEventListener('input', () => {
      searchQuery = sInp.value;
      resetAllVisibleLimits();
      render();
    });
    searchBox.appendChild(sInp);

    const filtBtn = el(doc, 'button', `ops-fin-filter-btn${filterPanelOpen ? ' is-active' : ''}`);
    filtBtn.type = 'button';
    filtBtn.append(createIconSvg(doc, 'filter'), el(doc, 'span', '', 'Bộ lọc'));
    filtBtn.addEventListener('click', () => {
      filterPanelOpen = !filterPanelOpen;
      render();
    });
    searchBar.append(searchBox, filtBtn);
    container.appendChild(searchBar);

    if (filterPanelOpen) {
      const fRow = el(doc, 'div', 'ops-fin-pill-row');
      [
        { key: 'ALL', label: 'Tất cả khoản công nợ' },
        { key: 'OVERDUE', label: 'Chỉ khoản quá hạn' },
        { key: 'DUE_SOON', label: 'Sắp đến hạn (0–3 ngày)' },
        { key: 'REFUND', label: 'Chỉ đơn hoàn tiền khách' }
      ].forEach((f) => {
        const b = el(doc, 'button', `ops-fin-pill-btn${debtFilter === f.key ? ' is-active' : ''}`, f.label);
        b.type = 'button';
        b.addEventListener('click', () => { debtFilter = f.key; resetAllVisibleLimits(); render(); });
        fRow.appendChild(b);
      });
      if (debtTab === 'RECEIVABLE') {
        const remToggle = el(
          doc,
          'button',
          `ops-fin-pill-btn${onlyRemainingPositive ? ' is-active' : ''}`,
          'Chỉ còn phải thu > 0'
        );
        remToggle.type = 'button';
        remToggle.setAttribute('data-debt-filter-toggle', 'onlyRemainingPositive');
        remToggle.addEventListener('click', () => {
          onlyRemainingPositive = !onlyRemainingPositive;
          resetAllVisibleLimits();
          render();
        });
        fRow.appendChild(remToggle);
      }
      container.appendChild(fRow);
    }

    container.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', 'CÁC KHOẢN CẦN XỬ LÝ'));

    const cardsWrap = el(doc, 'div', 'ops-form-stack');
    let debtLoadMoreBtn = null;

    if (debtTab === 'RECEIVABLE') {
      const filtered = dedupeByKey(
        receivableItems.filter((item) => {
          if (debtFilter === 'OVERDUE' && !item.isOverdue) return false;
          if (debtFilter === 'DUE_SOON' && !item.isDueSoon) return false;
          if (debtFilter === 'REFUND' && item.customerRefundRequired <= 0 && item.customerRefundPaid <= 0) return false;
          if (q) {
            const hay = `${item.order.orderCode} ${item.order.guestRepName || ''} ${item.order.primaryServiceName || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }),
        (item) => item?.order?.orderCode
      );
      const slicedRecv = pageStates.RECEIVABLE.slice(filtered);
      container.appendChild(
        renderOpsPageSizeBar({
          doc,
          totalCount: slicedRecv.totalCount,
          shownCount: slicedRecv.shownCount,
          unitLabel: 'phiếu',
          pageSize: slicedRecv.pageSize,
          options: RECONCILE_PAGE_SIZE_OPTIONS,
          extraClass: 'ops-fin-page-size-bar',
          onPageSizeChange: (nextSize) => {
            pageStates.RECEIVABLE.setPageSize(nextSize);
            render();
          }
        })
      );

      if (!filtered.length) {
        cardsWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có khoản phải thu / hoàn tiền khách nào khớp bộ lọc.'));
      } else {
        for (const item of slicedRecv.items) {
          const hasRefund = item.customerRefundRequired > 0 || item.customerRefundPaid > 0;
          const card = el(doc, 'article', `ops-fin-m-card${hasRefund ? ' is-refund-highlight' : ''}`);
          card.setAttribute('data-debt-order', item.order.orderCode);

          const top = el(doc, 'div', 'ops-fin-m-card-top');
          const recvPillTone = hasRefund
            ? 'is-peach'
            : (item.dueStatus === 'overdue' ? 'is-peach' : (item.dueStatus === 'due_soon' ? 'is-lavender' : 'is-mint'));
          const recvPillText = hasRefund
            ? 'HOÀN TIỀN KHÁCH'
            : (item.dueStatus === 'none' ? 'PHẢI THU KHÁCH' : item.dueLabel);
          const recvPill = el(doc, 'span', `ops-fin-pill-tag ${recvPillTone}`, recvPillText);
          recvPill.setAttribute('data-due-status', hasRefund ? 'refund' : item.dueStatus);
          top.append(
            recvPill,
            el(doc, 'strong', 'ops-fin-m-amount', formatDebtVnd(hasRefund ? item.customerRefundRequired : item.remainingReceivable))
          );

          const fullRecvName = `${item.order.guestRepName || 'Khách lẻ'}${item.order.primaryServiceName ? ` \u00b7 ${item.order.primaryServiceName}` : ''}`;
          const recvNameEl = createEllipsisPartyNameEl(fullRecvName, { roleLabel: 'Khách hàng / dịch vụ' });
          const recvDueMeta = item.dueDate
            ? el(doc, 'div', 'ops-help', `Hạn thu: ${formatDateVi(item.dueDate)}`)
            : null;
          card.append(
            top,
            el(doc, 'div', 'ops-fin-m-code', item.order.orderCode),
            recvNameEl
          );
          if (recvDueMeta) card.appendChild(recvDueMeta);

          if (hasRefund) {
            const refundBar = el(
              doc,
              'div',
              'ops-fin-refund-strip',
              `Đã thu ${formatVnd(item.actualReceived)} \u00b7 Còn phải hoàn ${formatVnd(item.customerRefundRequired)} \u00b7 Đã hoàn ${formatVnd(item.customerRefundPaid)}`
            );
            refundBar.setAttribute('data-customer-refund-strip', item.order.orderCode);
            card.appendChild(refundBar);
          }

          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          foot.appendChild(el(
            doc,
            'span',
            'ops-fin-m-foot-note',
            hasRefund
              ? 'Phát sinh thu dư do hủy dịch vụ'
              : `Đã thu ${formatVnd(item.actualReceived)} / ${formatVnd(item.totalReceivable)}`
          ));

          const btnGroup = el(doc, 'div', 'ops-fin-inline-flex');
          if (hasRefund && item.customerRefundRequired > 0 && canMutate) {
            const refundBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lập phiếu hoàn tiền khách');
            refundBtn.type = 'button';
            refundBtn.setAttribute('data-action', 'create-customer-refund');
            refundBtn.addEventListener('click', () => openCreateVoucherModal({
              title: `Hoàn tiền khách · ${item.order.orderCode}`,
              voucherType: 'PC',
              businessCategory: 'CUSTOMER_REFUND',
              accountGroup: 'COMPANY_ACCOUNT',
              orderCode: item.order.orderCode,
              amount: item.customerRefundRequired,
              partyName: item.order.guestRepName || 'Khách hàng',
              reason: `Hoàn tiền thu dư do hủy dịch vụ đơn ${item.order.orderCode}`
            }));
            btnGroup.appendChild(refundBtn);
          }
          const viewBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Xem khoản thu');
          viewBtn.type = 'button';
          viewBtn.addEventListener('click', () => {
            if (typeof ctx.onOpenFinanceDrawer === 'function') ctx.onOpenFinanceDrawer(item.order);
            else if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(item.order.orderCode);
          });
          btnGroup.appendChild(viewBtn);

          foot.appendChild(btnGroup);
          card.appendChild(foot);
          cardsWrap.appendChild(card);
        }
        if (slicedRecv.isProgressiveAll && slicedRecv.hasMore) {
          debtLoadMoreBtn = renderOpsLoadMoreButton({
            doc,
            remainingCount: slicedRecv.remainingCount,
            batchSize: 100,
            unitLabel: 'phiếu',
            onLoadMore: () => {
              pageStates.RECEIVABLE.loadMore();
              render();
            }
          });
        }
      }
    } else {
      const filtered = dedupeByKey(
        payableItems.filter((item) => {
          if (debtFilter === 'OVERDUE' && !item.isOverdue) return false;
          if (debtFilter === 'DUE_SOON' && !item.isDueSoon) return false;
          if (q) {
            const hay = `${item.order.orderCode} ${item.order.primaryServiceName || ''} ${item.order.guestRepName || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }),
        (item) => item?.order?.orderCode
      );
      const slicedPay = pageStates.PAYABLE.slice(filtered);
      container.appendChild(
        renderOpsPageSizeBar({
          doc,
          totalCount: slicedPay.totalCount,
          shownCount: slicedPay.shownCount,
          unitLabel: 'phiếu',
          pageSize: slicedPay.pageSize,
          options: RECONCILE_PAGE_SIZE_OPTIONS,
          extraClass: 'ops-fin-page-size-bar',
          onPageSizeChange: (nextSize) => {
            pageStates.PAYABLE.setPageSize(nextSize);
            render();
          }
        })
      );

      if (!filtered.length) {
        cardsWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có khoản phải trả NCC nào khớp bộ lọc.'));
      } else {
        for (const item of slicedPay.items) {
          const card = el(doc, 'article', 'ops-fin-m-card');
          card.setAttribute('data-debt-order', item.order.orderCode);
          const top = el(doc, 'div', 'ops-fin-m-card-top');
          const payPillTone = item.dueStatus === 'overdue'
            ? 'is-peach'
            : (item.dueStatus === 'due_soon' ? 'is-lavender' : 'is-mint');
          const payPill = el(doc, 'span', `ops-fin-pill-tag ${payPillTone}`, item.dueLabel);
          payPill.setAttribute('data-due-status', item.dueStatus);
          top.append(
            payPill,
            el(doc, 'strong', 'ops-fin-m-amount', formatDebtVnd(item.remainingPayable))
          );
          const fullSupplierName = String(item.order.primaryServiceName || item.order.supplierName || 'Nhà cung cấp').trim();
          const supplierNameEl = createEllipsisPartyNameEl(fullSupplierName, { roleLabel: 'Nhà cung cấp' });
          const payDueMeta = item.dueDate
            ? el(doc, 'div', 'ops-help', `Hạn trả: ${formatDateVi(item.dueDate)}`)
            : null;
          card.append(
            top,
            el(doc, 'div', 'ops-fin-m-code', item.order.orderCode),
            supplierNameEl
          );
          if (payDueMeta) card.appendChild(payDueMeta);
          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          const statusNote = item.order.status === 'completed'
            ? 'Đơn đã hoàn thành'
            : (item.actualPaid > 0 ? 'Đã chi một phần' : 'Chưa thanh toán NCC');
          foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', statusNote));

          const viewBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Xem khoản chi');
          viewBtn.type = 'button';
          viewBtn.addEventListener('click', () => {
            if (typeof ctx.onOpenFinanceDrawer === 'function') ctx.onOpenFinanceDrawer(item.order);
            else if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(item.order.orderCode);
          });
          foot.appendChild(viewBtn);
          card.appendChild(foot);
          cardsWrap.appendChild(card);
        }
        if (slicedPay.isProgressiveAll && slicedPay.hasMore) {
          debtLoadMoreBtn = renderOpsLoadMoreButton({
            doc,
            remainingCount: slicedPay.remainingCount,
            batchSize: 100,
            unitLabel: 'phiếu',
            onLoadMore: () => {
              pageStates.PAYABLE.loadMore();
              render();
            }
          });
        }
      }
    }
    container.appendChild(cardsWrap);
    if (debtLoadMoreBtn) container.appendChild(debtLoadMoreBtn);

    // Bottom mint reminder card (Mẫu 3)
    const mintBox = el(doc, 'div', 'ops-fin-mint-note');
    mintBox.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Không bỏ sót công nợ'),
      el(doc, 'div', 'ops-fin-mint-note-desc', '“Đã hoàn thành” không đồng nghĩa “đã trả nhà cung cấp”.')
    );
    container.appendChild(mintBox);
  }

  function render() {
    if (destroyed) return;
    container.innerHTML = '';
    container.setAttribute('data-ops-reconcile-mode', activeMode);
    container.setAttribute('data-active-thuchi-tab', thuchiTab);
    container.setAttribute('data-active-debt-tab', debtTab);
    container.setAttribute('data-filter-ym', monthFilter);
    container.setAttribute('data-filter-period', periodFilter);
    container.setAttribute('data-filter-date-from', dateFromFilter);
    container.setAttribute('data-filter-date-to', dateToFilter);
    container.setAttribute('data-filter-branch', branchFilter);
    container.setAttribute('data-filter-fund-group', activeMode === 'congno' ? '' : accountGroupFilter);
    container.setAttribute('data-filter-only-remaining-positive', onlyRemainingPositive ? 'true' : 'false');

    // Quick mode switcher when NOT mounted via Finance Hub breadcrumb
    if (!ctx.onBackToFinanceHub) {
      const modeBar = el(doc, 'div', 'ops-fin-pill-row');
      [
        { key: 'thuchi', label: 'Thu/Chi & Đối soát (Mẫu 2)' },
        { key: 'congno', label: 'Công nợ Phải thu / Phải trả (Mẫu 3)' }
      ].forEach((m) => {
        const b = el(doc, 'button', `ops-fin-pill-btn${activeMode === m.key ? ' is-active' : ''}`, m.label);
        b.type = 'button';
        b.addEventListener('click', () => {
          activeMode = m.key;
          render();
        });
        modeBar.appendChild(b);
      });
      container.appendChild(modeBar);
    }

    const graceBanner = buildGraceAlertBanner();
    if (graceBanner) container.appendChild(graceBanner);

    const drainPanel = buildDrainProgressPanel();
    if (drainPanel) container.appendChild(drainPanel);

    if (loading) {
      container.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải dữ liệu Thu/Chi và Công nợ...'));
      return;
    }

    if (loadError) {
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', loadError);
      const retry = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Thử lại');
      retry.type = 'button';
      retry.addEventListener('click', () => loadAllData());
      errBox.appendChild(retry);
      container.appendChild(errBox);
      return;
    }

    if (activeMode === 'congno') {
      renderCongNoMode();
    } else {
      renderThuChiMode();
    }
  }

  render();
  await loadAllData();
  if (!destroyed && thuchiTab === 'RECONCILE_2027' && !serverPageState.loadedOnce) {
    await loadServerPaginatedReconcile(1);
  }
  if (!destroyed && thuchiTab === 'BOOKING_2026' && canViewBooking2026 && !booking2026State.loadedOnce) {
    await loadBooking2026Data();
  }
  if (!destroyed && initialPtcVoucherNo && canMutate) {
    const targetPtc = vouchers.find((v) => String(v?.voucherNo || '').toUpperCase() === initialPtcVoucherNo && v.status !== 'approved' && v.status !== 'voided');
    initialPtcVoucherNo = '';
    if (targetPtc) {
      openConvertPtcToOrderModal(targetPtc);
    }
  }
  if (!destroyed && initialVoucherNo) {
    const vNo = initialVoucherNo;
    initialVoucherNo = '';
    navigateToVoucherNo(vNo);
  }
  return cleanup;
}
