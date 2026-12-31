/**
 * Times Travel CTV v6.8.13 (#9) — Man Quan ly "Diem & Hang CTV" (src/views/ops/OpsLoyaltyView.js)
 * Export: renderOpsLoyaltyView(hostEl, ctx, params = {})  (lazy dynamic import ONLY from OpsWorkspaceApp.js route 'loyalty' / /KLV)
 * RBAC 3 tiers (enforced again by /api/loyalty-ledger):
 *   - Sales: xem pham vi CTV/don minh phu trach + gan ID CTV khi don CHUA chot.
 *   - Quan ly chi nhanh: xem pham vi chi nhanh + de xuat dieu chinh (co ly do) + gan ID truoc chot.
 *   - Founder/Admin: xem toan he thong + duyet cuoi + doi ID sau chot + cau hinh nguong Vang/Kim cuong (luu phien ban, khong hoi to).
 * Zero Emoji / Dingbat Unicode, Zero external CDN, strictly safe DOM construction (textContent only).
 */

import {
  SALES_OFFER_HELP_TEXT_MUC_E,
  LOYALTY_RULES_LINK_LABEL,
  resolveEffectiveLoyaltyTiersClient,
  resolveCtvTier
} from '../../FirestoreCatalog.js';

const STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Mọi trạng thái' },
  { value: 'pending_checkout', label: 'Điểm chờ (chưa check-out)' },
  { value: 'pending_credit', label: 'Chờ chốt điểm' },
  { value: 'credited', label: 'Đã cộng điểm' },
  { value: 'pending_refund_review', label: 'Chờ duyệt hoàn/thu hồi' },
  { value: 'needs_adjustment', label: 'Cần điều chỉnh' },
  { value: 'unassigned', label: 'Chưa xác định CTV' },
  { value: 'none', label: 'Chưa đủ điều kiện' }
]);

const SCOPE_TEXT = Object.freeze({
  self: 'Phạm vi: chỉ CTV và đơn do bạn phụ trách.',
  branch: 'Phạm vi: toàn bộ CTV và đơn thuộc chi nhánh bạn quản lý.',
  all: 'Phạm vi: toàn hệ thống.',
  none: 'Tài khoản chưa được cấp quyền xem mục này.'
});

const PROPOSAL_STATUS_LABEL = Object.freeze({
  PROPOSED: 'Chờ Founder/Admin duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối'
});

export const OPS_VOUCHER_PROGRAM_DEFAULTS = Object.freeze({
  WELCOME: Object.freeze({
    id: 'voucher_welcome_200k',
    sourceType: 'WELCOME',
    title: 'Voucher Chào mừng CTV mới 200.000đ',
    valueVnd: 200000,
    expiryDays: 60,
    maxRedemptions: 100,
    budgetVnd: 20000000,
    productScope: 'COMMIT_VOUCHER_ONLY',
    firstWebOrderOnly: true,
    conditions: 'Áp dụng đơn Web hợp lệ đầu tiên của CTV mới thuộc Quỹ Commit / Voucher; không cộng dồn; không hồi tố voucher thật đã phát.',
    bannerDesktopUrl: '',
    bannerMobileUrl: '',
    enabled: false,
    expenseGroup: 'MARKETING_EXPENSE',
    policyVersion: 1
  }),
  POINT_REDEEM: Object.freeze({
    id: 'voucher_point_redeem',
    sourceType: 'POINT_REDEEM',
    title: 'Đổi điểm lấy Voucher Times Travel',
    tiers: Object.freeze([
      Object.freeze({ points: 50, valueVnd: 50000 }),
      Object.freeze({ points: 100, valueVnd: 100000 }),
      Object.freeze({ points: 150, valueVnd: 150000 }),
      Object.freeze({ points: 200, valueVnd: 200000 })
    ]),
    expiryDays: 180,
    productScope: 'ALL_SYSTEM',
    holdHours: 24,
    budgetVnd: 0,
    conditions: 'Đổi theo 4 mức 50/100/150/200 điểm = 50k/100k/150k/200k; dùng toàn hệ thống; giữ mã 24 giờ; khóa đổi khi nợ điểm (Q7).',
    bannerDesktopUrl: '',
    bannerMobileUrl: '',
    enabled: false,
    expenseGroup: 'MARKETING_EXPENSE',
    policyVersion: 1
  })
});

export const OPS_DEAL_HOT_DEFAULT_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'deal_hot_weekly',
    templateKey: 'WEEKLY_DEAL_HOT',
    title: 'Deal Hot tuần này',
    subtitle: 'Ưu đãi chọn lọc mở bán trong tuần',
    enabled: false,
    scheduleType: 'weekly',
    startHourVn: 9,
    endHourVn: 23,
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_weekend',
    templateKey: 'WEEKEND_DEAL',
    title: 'Deal cuối tuần T6 09:00–CN giờ VN',
    subtitle: 'Thứ 6 09:00 đến Chủ nhật (giờ Việt Nam)',
    enabled: false,
    scheduleType: 'weekend_fri9_sun',
    startDayOfWeekVn: 5,
    startHourVn: 9,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_flash',
    templateKey: 'FLASH_DEAL',
    title: 'Flash Deal',
    subtitle: 'Mở bán khung giờ ngắn — số lượng có hạn',
    enabled: false,
    scheduleType: 'fixed_window',
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  })
]);

export const Q1_TO_Q7_RULE_LABELS = Object.freeze({
  Q1_DUPLICATE_PHONE: 'Q1: Trùng số điện thoại đã đăng ký',
  Q2_UNVERIFIED_OR_UNAPPROVED_CTV: 'Q2: CTV chưa xác thực OTP hoặc chưa được duyệt',
  Q3_SELF_REFERRAL_BLOCKED: 'Q3: Chặn tự giới thiệu bằng SĐT/Email nhân sự',
  Q4_DUPLICATE_ROOT_ORDER: 'Q4: Chặn tách đơn / trùng mã đơn gốc',
  Q5_NOT_PAID_100PCT: 'Q5: Đơn chưa thu đủ 100% giá trị sau trừ voucher',
  Q6_CANCELLED_ORDER_REVERSAL_ONLY: 'Q6: Đơn hủy/hoàn chỉ sinh bút toán đảo kỳ sau',
  Q7_NEGATIVE_BALANCE_REDEEM_LOCKED: 'Q7: Đang nợ điểm âm — khóa đổi voucher'
});

export const ANTI_FRAUD_8_LAYERS = Object.freeze([
  'Lớp 1: Khớp chủ sở hữu mã CTV (ctvId)',
  'Lớp 2: Đúng phạm vi sản phẩm (Quỹ Commit/Voucher vs Toàn hệ thống)',
  'Lớp 3: Kiểm tra hạn dùng thực tế (60 ngày / 180 ngày)',
  'Lớp 4: Chặn voucher đang giữ 24h hoặc đã sử dụng',
  'Lớp 5: Kiểm soát hạn mức suất và ngân sách chiến dịch',
  'Lớp 6: Chặn khi chiến dịch đang Tắt (mặc định OFF)',
  'Lớp 7: Khóa đổi thưởng khi tồn tại nợ điểm âm (Q7)',
  'Lớp 8: Chống gửi lặp bằng khóa Idempotency nguyên tử'
]);

export function computeSalesPayoutClosureClient(availablePoints = 0) {
  const pts = Math.max(0, Math.floor(Number(availablePoints) || 0));
  const payoutUnits = Math.floor(pts / 100);
  const pointsRedeemed = payoutUnits * 100;
  const payoutVnd = payoutUnits * 100000;
  const carriedForwardPoints = pts - pointsRedeemed;
  return {
    availablePoints: pts,
    payoutUnits,
    pointsRedeemed,
    payoutVnd,
    carriedForwardPoints,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false
  };
}

export function getOpsVnTodayIso(nowMs = Date.now()) {
  const vnMs = Number(nowMs) + 7 * 3600 * 1000;
  const d = new Date(vnMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function validateDealHotPrePublishClient(program = {}, nowMs = Date.now()) {
  const todayVn = getOpsVnTodayIso(nowMs);
  const warnings = [];
  const products = Array.isArray(program?.products) ? program.products : [];
  for (const p of products) {
    if (!p || typeof p !== 'object') continue;
    const exp = String(p.rateValidTo || p.validTo || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < todayVn) {
      warnings.push({
        code: 'EXPIRED_PRODUCT_PRICE',
        productId: String(p.hotelId || p.id || ''),
        productName: String(p.title || p.hotelName || p.id || 'Sản phẩm'),
        rateValidTo: exp,
        message: `Sản phẩm "${p.title || p.hotelName || p.id || 'Sản phẩm'}" đã hết hạn giá (${exp}) — không tự dùng lại cho lịch lặp.`
      });
    }
  }
  return { ok: warnings.length === 0, todayVn, warnings };
}

function mergeOpsVoucherCampaigns(raw) {
  const base = {
    WELCOME: { ...OPS_VOUCHER_PROGRAM_DEFAULTS.WELCOME },
    POINT_REDEEM: {
      ...OPS_VOUCHER_PROGRAM_DEFAULTS.POINT_REDEEM,
      tiers: OPS_VOUCHER_PROGRAM_DEFAULTS.POINT_REDEEM.tiers.map((t) => ({ ...t }))
    }
  };
  if (!raw) return base;
  const list = Array.isArray(raw) ? raw : Object.values(raw);
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const st = String(item.sourceType || '').toUpperCase();
    if (st === 'WELCOME' || item.id === 'voucher_welcome_200k') {
      base.WELCOME = { ...base.WELCOME, ...item, enabled: item.enabled === true };
    } else if (st === 'POINT_REDEEM' || item.id === 'voucher_point_redeem') {
      base.POINT_REDEEM = {
        ...base.POINT_REDEEM,
        ...item,
        enabled: item.enabled === true,
        tiers: Array.isArray(item.tiers) && item.tiers.length
          ? item.tiers.map((t) => ({ points: Math.max(1, Number(t.points) || 50), valueVnd: Math.max(0, Number(t.valueVnd) || 0) }))
          : base.POINT_REDEEM.tiers
      };
    }
  }
  return base;
}

function mergeOpsDealTemplates(raw) {
  const base = OPS_DEAL_HOT_DEFAULT_TEMPLATES.map((t) => ({
    ...t,
    products: Array.isArray(t.products) ? t.products.map((p) => ({ ...p })) : []
  }));
  if (!Array.isArray(raw) || !raw.length) return base;
  const byId = new Map(base.map((d) => [d.id, d]));
  const byKey = new Map(base.map((d) => [d.templateKey, d]));
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const target = byId.get(item.id) || byKey.get(item.templateKey);
    if (target) {
      Object.assign(target, item, {
        enabled: item.enabled === true,
        products: Array.isArray(item.products) ? item.products.map((p) => ({ ...p })) : []
      });
    }
  }
  return base;
}

function fmtVndDot(v) {
  const n = Math.max(0, Math.round(Number(v) || 0));
  return `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

const nf = new Intl.NumberFormat('vi-VN');
function fmtNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? nf.format(n) : '0';
}

function fmtDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

function ensureScopedStyles(doc) {
  const head = doc.head || doc.getElementsByTagName('head')[0];
  if (!head || head.querySelector('style[data-tt-ops-loyalty-css="1"]')) return;
  const style = doc.createElement('style');
  style.setAttribute('data-tt-ops-loyalty-css', '1');
  style.textContent = `
#tt-ops-root .ops-loy-page { display: flex; flex-direction: column; gap: 7px; width: 100%; max-width: 100%; font-family: var(--ops-font-sans, 'Be Vietnam Pro', system-ui, sans-serif); }
#tt-ops-root .ops-loy-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px; }
#tt-ops-root .ops-loy-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
#tt-ops-root .ops-loy-title { margin: 0; font-size: 20px; font-weight: 800; color: var(--ops-ink); }
#tt-ops-root .ops-loy-sub { margin: 2px 0 0; font-size: 13px; color: var(--ops-muted); }
#tt-ops-root .ops-loy-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
#tt-ops-root .ops-loy-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 12px; border-radius: 10px; border: 1px solid var(--ops-border-strong); background: var(--ops-card); color: var(--ops-ink); font: inherit; font-weight: 600; font-size: 13px; cursor: pointer; }
#tt-ops-root .ops-loy-btn:hover { border-color: var(--ops-brand); color: var(--ops-brand); }
#tt-ops-root .ops-loy-btn[disabled] { opacity: 0.55; cursor: not-allowed; }
#tt-ops-root .ops-loy-btn.is-primary { background: var(--ops-brand); border-color: var(--ops-brand); color: #fff; }
#tt-ops-root .ops-loy-btn.is-primary:hover { background: var(--ops-brand-hover); color: #fff; }
#tt-ops-root .ops-loy-btn.is-danger { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-loy-btn.is-sm { padding: 5px 10px; font-size: 12px; }
#tt-ops-root .ops-loy-banner { padding: 7px 11px; border-radius: 10px; font-size: 13px; border: 1px solid var(--ops-border); background: var(--ops-input); color: var(--ops-ink-soft); }
#tt-ops-root .ops-loy-banner.is-pilot { background: var(--ops-amber-bg); border-color: var(--ops-amber-border); color: var(--ops-amber-ink); }
#tt-ops-root .ops-loy-banner.is-error { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-loy-kpis { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 7px; }
#tt-ops-root .ops-loy-kpi { background: var(--ops-card); border: 1px solid var(--ops-border); border-radius: var(--ops-radius-sm, 10px); padding: 7px 10px; }
#tt-ops-root .ops-loy-kpi-label { font-size: 11.5px; font-weight: 700; color: var(--ops-muted); text-transform: uppercase; letter-spacing: 0.03em; }
#tt-ops-root .ops-loy-kpi-value { margin-top: 3px; font-size: 19px; font-weight: 800; color: var(--ops-ink); font-variant-numeric: tabular-nums; }
#tt-ops-root .ops-loy-card { background: var(--ops-card); border: 1px solid var(--ops-border); border-radius: var(--ops-radius); padding: 9px 11px; }
#tt-ops-root .ops-loy-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; align-items: end; }
#tt-ops-root .ops-loy-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
#tt-ops-root .ops-loy-field label { font-size: 12px; font-weight: 700; color: var(--ops-muted); }
#tt-ops-root .ops-loy-input, #tt-ops-root .ops-loy-select, #tt-ops-root .ops-loy-textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--ops-border-strong); border-radius: 10px; background: var(--ops-card); padding: 7px 10px; font: inherit; font-size: 13.5px; color: var(--ops-ink); }
#tt-ops-root .ops-loy-textarea { min-height: 72px; resize: vertical; }
#tt-ops-root .ops-loy-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 5px; align-items: center; }
#tt-ops-root .ops-loy-chip { padding: 5px 11px; border-radius: 999px; border: 1px solid var(--ops-border-strong); background: var(--ops-card); font: inherit; font-size: 12.5px; font-weight: 700; color: var(--ops-ink-soft); cursor: pointer; }
#tt-ops-root .ops-loy-chip.is-on { background: var(--ops-brand-soft); border-color: var(--ops-brand-border); color: var(--ops-brand); }
#tt-ops-root .ops-loy-tabs { display: flex; flex-wrap: wrap; gap: 6px; border-bottom: 1px solid var(--ops-border); }
#tt-ops-root .ops-loy-tab { padding: 7px 12px; border: 0; border-bottom: 3px solid transparent; background: transparent; font: inherit; font-size: 13.5px; font-weight: 700; color: var(--ops-muted); cursor: pointer; }
#tt-ops-root .ops-loy-tab.is-active { color: var(--ops-brand); border-bottom-color: var(--ops-brand); }
#tt-ops-root .ops-loy-table-wrap { width: 100%; overflow-x: auto; }
#tt-ops-root .ops-loy-table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 860px; }
#tt-ops-root .ops-loy-table th { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--ops-border); color: var(--ops-muted); font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; white-space: nowrap; }
#tt-ops-root .ops-loy-table td { padding: 6px 8px; border-bottom: 1px solid var(--ops-border); vertical-align: middle; }
#tt-ops-root .ops-loy-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
#tt-ops-root .ops-loy-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
#tt-ops-root .ops-loy-muted { color: var(--ops-muted); font-size: 12px; }
#tt-ops-root .ops-loy-pill { display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; border: 1px solid var(--ops-border-strong); background: var(--ops-input); color: var(--ops-ink); }
#tt-ops-root .ops-loy-pill.is-ok { background: var(--ops-green-bg); border-color: var(--ops-green-border); color: var(--ops-green-ink); }
#tt-ops-root .ops-loy-pill.is-warn { background: var(--ops-amber-bg); border-color: var(--ops-amber-border); color: var(--ops-amber-ink); }
#tt-ops-root .ops-loy-pill.is-bad { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-loy-pill.is-info { background: var(--ops-blue-bg); border-color: var(--ops-blue-border); color: var(--ops-blue); }
#tt-ops-root .ops-loy-row-actions { display: flex; flex-wrap: wrap; gap: 6px; }
#tt-ops-root .ops-loy-empty { padding: 22px 8px; text-align: center; color: var(--ops-muted); font-size: 13.5px; }
#tt-ops-root .ops-loy-perm { margin: 8px 0 0; font-size: 12.5px; color: var(--ops-muted); line-height: 1.5; }
#tt-ops-root .ops-loy-cfg-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 12px 0; }
#tt-ops-root .ops-loy-tier-row { border: 1px solid var(--ops-border); border-radius: 12px; padding: 12px; background: var(--ops-input); display: flex; flex-direction: column; gap: 8px; }
#tt-ops-root .ops-loy-check { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
#tt-ops-root .ops-loy-modal-backdrop { position: fixed; inset: 0; background: rgba(17, 24, 39, 0.45); display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 2200; }
#tt-ops-root .ops-loy-modal { width: 100%; max-width: 480px; max-height: 90vh; overflow-y: auto; background: var(--ops-card); border-radius: var(--ops-radius); border: 1px solid var(--ops-border); padding: 18px; display: flex; flex-direction: column; gap: 12px; }
#tt-ops-root .ops-loy-modal h3 { margin: 0; font-size: 17px; font-weight: 800; color: var(--ops-ink); }
#tt-ops-root .ops-loy-modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
@media (max-width: 1024px) {
  #tt-ops-root .ops-loy-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  #tt-ops-root .ops-loy-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  #tt-ops-root .ops-loy-cfg-grid { grid-template-columns: 1fr; }
}
@media (max-width: 720px) {
  #tt-ops-root .ops-loy-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  #tt-ops-root .ops-loy-filters { grid-template-columns: 1fr; }
  #tt-ops-root .ops-loy-table { min-width: 0; }
  #tt-ops-root .ops-loy-table thead { display: none; }
  #tt-ops-root .ops-loy-table tr { display: block; border: 1px solid var(--ops-border); border-radius: 12px; padding: 8px 10px; margin-bottom: 10px; }
  #tt-ops-root .ops-loy-table td { display: flex; justify-content: space-between; gap: 12px; border-bottom: 0; padding: 5px 0; text-align: right; }
  #tt-ops-root .ops-loy-table td::before { content: attr(data-label); font-weight: 700; color: var(--ops-muted); font-size: 12px; text-align: left; flex: 0 0 42%; }
  #tt-ops-root .ops-loy-num { text-align: right; }
}
`;
  head.appendChild(style);
}

export async function renderOpsLoyaltyView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || globalThis.document;
  const client = ctx.client;
  ensureScopedStyles(doc);

  const bootEnv = ctx.bootstrap?.config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  const validTabs = new Set(['ctv', 'sales_points', 'orders', 'proposals', 'offers', 'config']);
  const initialTab = validTabs.has(String(params?.tab || '')) ? String(params.tab) : 'ctv';
  const state = {
    tab: initialTab,
    loading: false,
    error: '',
    board: null,
    salesPointsBoard: null,
    voucherCampaigns: mergeOpsVoucherCampaigns(params?.voucherCampaigns || ctx.voucherCampaigns),
    dealPrograms: mergeOpsDealTemplates(params?.dealPrograms || ctx.dealPrograms),
    saving: false,
    filters: {
      q: String(params?.q || ''),
      period: '',
      tierKey: '',
      salesEmail: '',
      sourceChannel: '',
      status: '',
      unassignedOnly: false,
      needsAdjustmentOnly: false,
      dataEnv: (params?.dataEnv === 'live' || params?.dataEnv === 'pilot')
        ? params.dataEnv
        : ((ctx?.dataEnv === 'live' || ctx?.dataEnv === 'pilot') ? ctx.dataEnv : bootEnv)
    }
  };
  let destroyed = false;
  let modalEl = null;
  let debounceTimer = null;

  function toast(message, type = 'info') {
    if (typeof ctx.onToast === 'function') ctx.onToast(message, type);
  }

  function h(tag, attrs = {}, ...children) {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat()) {
      if (c === undefined || c === null || c === false) continue;
      el.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
    }
    return el;
  }

  hostEl.innerHTML = '';
  const root = h('div', { class: 'ops-loy-page', 'data-ops-loyalty-view': '1' });
  hostEl.appendChild(root);

  function closeModal() {
    if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
    modalEl = null;
  }
  const onKeyDown = (ev) => { if (ev.key === 'Escape' && modalEl) closeModal(); };
  doc.addEventListener('keydown', onKeyDown);

  function openModal(title, bodyNodes, { confirmLabel = 'Xác nhận', danger = false, onConfirm }) {
    closeModal();
    const errBox = h('div', { class: 'ops-loy-banner is-error', hidden: true });
    const confirmBtn = h('button', { type: 'button', class: `ops-loy-btn ${danger ? 'is-danger' : 'is-primary'}`, text: confirmLabel });
    const cancelBtn = h('button', { type: 'button', class: 'ops-loy-btn', text: 'Hủy', onclick: closeModal });
    confirmBtn.addEventListener('click', async () => {
      errBox.hidden = true;
      confirmBtn.disabled = true;
      try {
        await onConfirm();
        closeModal();
      } catch (err) {
        errBox.textContent = describeError(err);
        errBox.hidden = false;
        confirmBtn.disabled = false;
      }
    });
    const dialog = h('div', { class: 'ops-loy-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h3', { text: title }), ...bodyNodes, errBox, h('div', { class: 'ops-loy-modal-actions' }, cancelBtn, confirmBtn));
    modalEl = h('div', { class: 'ops-loy-modal-backdrop' }, dialog);
    modalEl.addEventListener('click', (ev) => { if (ev.target === modalEl) closeModal(); });
    root.appendChild(modalEl);
  }

  function describeError(err) {
    const code = String(err?.code || err?.error || err?.message || '');
    const map = {
      FOUNDER_ADMIN_ONLY: 'Chỉ Founder/Admin được thực hiện thao tác này.',
      POST_LOCK_ADMIN_ONLY: 'Đơn đã chốt: chỉ Founder/Admin được đổi ID CTV.',
      FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
      OUT_OF_SCOPE: 'Đối tượng nằm ngoài phạm vi bạn phụ trách.',
      REASON_REQUIRED: 'Vui lòng nhập lý do (tối thiểu 5 ký tự).',
      CTV_NOT_FOUND: 'Không tìm thấy CTV với ID đã nhập.',
      MISSING_NEW_CTV: 'Vui lòng nhập ID CTV hợp lệ.',
      ORDER_LOYALTY_BUSY: 'Đơn đang trong bước điều chỉnh/giữ điểm, hãy xử lý tại Đối soát trước.',
      INVALID_DELTA: 'Số điểm điều chỉnh không hợp lệ.',
      INVALID_TIER_THRESHOLDS: 'Ngưỡng điểm các hạng phải tăng dần và lớn hơn 0.',
      PERSONA_PREVIEW_READ_ONLY: 'Chế độ xem thử vai trò chỉ cho phép xem.'
    };
    for (const [k, v] of Object.entries(map)) {
      if (code.includes(k)) return v;
    }
    return err?.message ? String(err.message) : 'Không thể thực hiện thao tác. Vui lòng thử lại.';
  }

  function fieldBlock(label, control) {
    return h('div', { class: 'ops-loy-field' }, h('label', { text: label }), control);
  }

  function buildFilterPayload() {
    const f = state.filters;
    return {
      q: f.q.trim(),
      period: f.period,
      tierKey: f.tierKey,
      salesEmail: f.salesEmail.trim().toLowerCase(),
      sourceChannel: f.sourceChannel,
      status: f.status,
      unassignedOnly: f.unassignedOnly,
      needsAdjustmentOnly: f.needsAdjustmentOnly,
      dataEnv: f.dataEnv
    };
  }

  async function loadBoard() {
    if (destroyed) return;
    state.loading = true;
    state.error = '';
    render();
    try {
      const res = await client.getOpsLoyaltyBoard(buildFilterPayload());
      if (destroyed) return;
      state.board = res || null;
      const loadedRoles = resolveOpsRoles(state.board);
      if (res?.salesPointsBoard) {
        state.salesPointsBoard = res.salesPointsBoard;
      } else if (!loadedRoles.isSales && !loadedRoles.isAccountantRestricted) {
        if (typeof client?.getAccountantSalesPointsBoard === 'function') {
          const spRes = await client.getAccountantSalesPointsBoard({ dataEnv: state.filters.dataEnv, period: state.filters.period }).catch(() => null);
          if (!destroyed && spRes) state.salesPointsBoard = spRes;
        } else if (typeof client?._request === 'function') {
          const spRes = await client._request('/api/loyalty-ledger', {
            method: 'POST',
            body: { action: 'accountant_sales_points_board', dataEnv: state.filters.dataEnv, period: state.filters.period }
          }).catch(() => null);
          if (!destroyed && spRes?.ok !== false && spRes) state.salesPointsBoard = spRes;
        }
      }
      if (res?.voucherCampaigns) {
        state.voucherCampaigns = mergeOpsVoucherCampaigns(res.voucherCampaigns);
      } else if (typeof client?.getVoucherCampaigns === 'function') {
        const cRes = await client.getVoucherCampaigns({ dataEnv: state.filters.dataEnv }).catch(() => null);
        if (!destroyed && (cRes?.campaigns || cRes?.voucherCampaigns)) {
          state.voucherCampaigns = mergeOpsVoucherCampaigns(cRes.campaigns || cRes.voucherCampaigns);
        }
      } else if (typeof client?._request === 'function') {
        const cRes = await client._request('/api/loyalty-ledger', {
          method: 'POST',
          body: { action: 'get_voucher_campaigns', dataEnv: state.filters.dataEnv }
        }).catch(() => null);
        if (!destroyed && (cRes?.campaigns || cRes?.voucherCampaigns)) {
          state.voucherCampaigns = mergeOpsVoucherCampaigns(cRes.campaigns || cRes.voucherCampaigns);
        }
      }
      if (Array.isArray(res?.dealPrograms)) {
        state.dealPrograms = mergeOpsDealTemplates(res.dealPrograms);
      } else if (typeof client?.getDealPrograms === 'function') {
        const dRes = await client.getDealPrograms().catch(() => null);
        if (!destroyed && Array.isArray(dRes?.dealPrograms || dRes?.programs)) {
          state.dealPrograms = mergeOpsDealTemplates(dRes.dealPrograms || dRes.programs);
        }
      } else if (typeof client?._request === 'function') {
        const dRes = await client._request('/api/voucher-catalog', { method: 'GET' }).catch(() => null);
        if (!destroyed && Array.isArray(dRes?.dealPrograms || dRes?.programs)) {
          state.dealPrograms = mergeOpsDealTemplates(dRes.dealPrograms || dRes.programs);
        }
      }
    } catch (err) {
      if (destroyed) return;
      state.error = describeError(err);
    }
    state.loading = false;
    render();
  }

  function scheduleReload() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { debounceTimer = null; loadBoard(); }, 350);
  }

  async function runDrain() {
    try {
      const res = await client.drainMaturedLoyalty({ dataEnv: state.filters.dataEnv });
      toast(res?.matured > 0
        ? `Đã chốt ${fmtNum(res.matured)} khoản điểm đến hạn${res.remaining > 0 ? `, còn ${fmtNum(res.remaining)} khoản chờ lượt sau` : ''}.`
        : 'Chưa có khoản điểm chờ nào đến hạn check-out.', 'success');
      await loadBoard();
    } catch (err) {
      toast(describeError(err), 'error');
    }
  }

  function openReassign(order) {
    const idInput = h('input', { class: 'ops-loy-input', type: 'text', placeholder: 'Ví dụ: C0123 hoặc mã định danh CTV', maxlength: '64', value: '' });
    const reasonInput = h('textarea', { class: 'ops-loy-textarea', placeholder: order.isLocked || order.ctvUid ? 'Lý do bắt buộc (tối thiểu 5 ký tự)' : 'Lý do (tùy chọn)' });
    const note = order.isLocked
      ? 'Đơn đã chốt: thao tác này chỉ dành cho Founder/Admin và được ghi nhật ký kiểm toán.'
      : 'Đơn chưa chốt: Sales được gắn ID CTV cho đơn của mình.';
    openModal(`${order.ctvUid ? 'Đổi' : 'Gắn'} ID CTV cho đơn ${order.orderCode}`, [
      h('p', { class: 'ops-loy-muted', text: note }),
      fieldBlock('ID CTV mới', idInput),
      fieldBlock('Lý do', reasonInput)
    ], {
      confirmLabel: 'Lưu ID CTV',
      onConfirm: async () => {
        const raw = idInput.value.trim();
        if (!raw) throw new Error('Vui lòng nhập ID CTV hợp lệ.');
        const looksLikeCode = /^[CDK]\d{3,6}$/i.test(raw);
        const res = await client.reassignOrderCtvId({
          orderCode: order.orderCode,
          ...(looksLikeCode ? { newCtvCode: raw.toUpperCase() } : { newCtvUid: raw }),
          reason: reasonInput.value.trim()
        });
        toast(res?.idempotent ? 'ID CTV không thay đổi.' : `Đã gắn ID CTV cho đơn ${order.orderCode}.`, 'success');
        await loadBoard();
      }
    });
  }

  function openPropose(target) {
    const isOrder = Boolean(target.orderCode);
    const typeSel = h('select', { class: 'ops-loy-select' },
      h('option', { value: 'points', text: 'Điều chỉnh điểm (đêm phòng)' }),
      isOrder ? h('option', { value: 'reassign_ctv', text: 'Gắn lại ID CTV cho đơn' }) : null);
    const deltaInput = h('input', { class: 'ops-loy-input', type: 'number', step: '1', placeholder: 'Ví dụ: 2 hoặc -1 (đêm phòng)' });
    const newCtvInput = h('input', { class: 'ops-loy-input', type: 'text', placeholder: 'ID CTV mới', maxlength: '64' });
    const reasonInput = h('textarea', { class: 'ops-loy-textarea', placeholder: 'Lý do điều chỉnh (bắt buộc, tối thiểu 5 ký tự)' });
    const deltaField = fieldBlock('Số đêm phòng điều chỉnh (âm để trừ)', deltaInput);
    const newCtvField = fieldBlock('ID CTV mới', newCtvInput);
    newCtvField.hidden = true;
    typeSel.addEventListener('change', () => {
      const re = typeSel.value === 'reassign_ctv';
      deltaField.hidden = re;
      newCtvField.hidden = !re;
    });
    const targetText = isOrder ? `Đơn ${target.orderCode}` : `CTV ${target.ctvShortCode || target.ctvUid}`;
    openModal(`Đề xuất điều chỉnh — ${targetText}`, [
      h('p', { class: 'ops-loy-muted', text: 'Đề xuất sẽ chờ Founder/Admin duyệt cuối. Lịch sử điểm được giữ nguyên, không ghi đè.' }),
      fieldBlock('Loại đề xuất', typeSel), deltaField, newCtvField, fieldBlock('Lý do', reasonInput)
    ], {
      confirmLabel: 'Gửi đề xuất',
      onConfirm: async () => {
        const type = typeSel.value;
        const payload = { ctvUid: target.ctvUid, orderCode: target.orderCode || '', type, reason: reasonInput.value.trim(), dataEnv: state.filters.dataEnv };
        if (type === 'reassign_ctv') {
          payload.newCtvUid = newCtvInput.value.trim();
        } else {
          payload.deltaNights = Number(deltaInput.value);
        }
        await client.proposeLoyaltyAdjustment(payload);
        toast('Đã gửi đề xuất, chờ Founder/Admin duyệt.', 'success');
        state.tab = 'proposals';
        await loadBoard();
      }
    });
  }

  function openDecision(proposal, decision) {
    const noteInput = h('textarea', { class: 'ops-loy-textarea', placeholder: 'Ghi chú quyết định (tùy chọn)' });
    openModal(`${decision === 'approve' ? 'Duyệt' : 'Từ chối'} đề xuất ${proposal.proposalId}`, [
      h('p', { class: 'ops-loy-muted', text: proposal.reason }),
      fieldBlock('Ghi chú', noteInput)
    ], {
      confirmLabel: decision === 'approve' ? 'Duyệt điều chỉnh' : 'Từ chối',
      danger: decision !== 'approve',
      onConfirm: async () => {
        await client.approveLoyaltyAdjustment({ proposalId: proposal.proposalId, decision, note: noteInput.value.trim(), dataEnv: state.filters.dataEnv });
        toast(decision === 'approve' ? 'Đã duyệt và ghi phiếu điều chỉnh bất biến vào sổ cái.' : 'Đã từ chối đề xuất.', 'success');
        await loadBoard();
      }
    });
  }

  function renderKpis(board) {
    const t = board?.totals || {};
    const items = [
      ['CTV trong phạm vi', t.ctvCount],
      ['Điểm khả dụng', t.usablePoints],
      ['Điểm chờ', t.pendingPoints],
      ['Đơn chưa xác định CTV', t.unassignedOrders],
      ['Đơn cần điều chỉnh', t.needsAdjustmentOrders],
      ['Đề xuất chờ duyệt', t.pendingProposals]
    ];
    return h('div', { class: 'ops-loy-kpis' }, items.map(([label, value]) => h('div', { class: 'ops-loy-kpi' },
      h('div', { class: 'ops-loy-kpi-label', text: label }),
      h('div', { class: 'ops-loy-kpi-value', text: fmtNum(value || 0) }))));
  }

  function getOpsTierSchedule(board) {
    const nowMs = typeof ctx.nowMs === 'number' ? ctx.nowMs : Date.now();
    return resolveEffectiveLoyaltyTiersClient({
      ...(board?.config || {}),
      activeTiers: board?.activeTiers || board?.tierSchedule?.activeTiers,
      tierSchedule: board?.tierSchedule
    }, nowMs);
  }

  function renderTierScheduleBanner(board) {
    const sched = getOpsTierSchedule(board);
    const banner = h('div', {
      class: `ops-loy-banner${sched.isPostEffectiveDate ? '' : ' is-pilot'}`,
      'data-ops-tier-schedule-banner': '1',
      'data-tier-active-schedule': sched.activeSchedule
    });
    if (!sched.isPostEffectiveDate && sched.transitionBannerVi) {
      banner.textContent = sched.transitionBannerVi;
      return banner;
    }
    const gold = sched.activeTiers.find((t) => t.key === 'GOLD');
    const diamond = sched.activeTiers.find((t) => t.key === 'DIAMOND');
    banner.textContent = `Ngưỡng hạng đang áp dụng (từ ${fmtDateVi(sched.effectiveFrom)}): Hạng Bạc 0 điểm · Hạng Vàng ${gold?.minPointsText || '200 điểm'} · Hạng Kim cương ${diamond?.minPointsText || '1.000 điểm'} · Hạng Platinum: Sắp ra mắt (không hạ hạng đã công nhận).`;
    return banner;
  }

  function renderFilters(board) {
    const f = state.filters;
    const roles = resolveOpsRoles(board);
    const hideSalesFilter = roles.isSales || board?.scope === 'self';
    const sched = getOpsTierSchedule(board);
    const tiers = Array.isArray(sched.activeTiers) && sched.activeTiers.length
      ? sched.activeTiers
      : (Array.isArray(board?.config?.tiers) ? board.config.tiers : []);
    const salesSet = new Set();
    if (!hideSalesFilter) {
      for (const o of (board?.orders || [])) if (o.salesEmail) salesSet.add(o.salesEmail);
      for (const c of (board?.ctvs || [])) if (c.assignedSalesEmail) salesSet.add(c.assignedSalesEmail);
      if (f.salesEmail) salesSet.add(f.salesEmail);
    }

    const qInput = h('input', { class: 'ops-loy-input', type: 'search', placeholder: 'ID CTV, tên hoặc số điện thoại', value: f.q, 'data-loy-filter': 'q' });
    qInput.addEventListener('input', () => { f.q = qInput.value; scheduleReload(); });
    const periodInput = h('input', { class: 'ops-loy-input', type: 'month', value: f.period, 'data-loy-filter': 'period' });
    periodInput.addEventListener('change', () => { f.period = periodInput.value; loadBoard(); });
    const tierSel = h('select', { class: 'ops-loy-select', 'data-loy-filter': 'tierKey' },
      h('option', { value: '', text: 'Mọi hạng' }),
      tiers.map((t) => h('option', { value: t.key, text: (t.locked || t.comingSoon) ? `${t.label} (Sắp ra mắt)` : (t.configured === false ? `${t.label} (Chưa cấu hình)` : t.label) })));
    tierSel.value = f.tierKey;
    tierSel.addEventListener('change', () => { f.tierKey = tierSel.value; loadBoard(); });
    const chanSel = h('select', { class: 'ops-loy-select', 'data-loy-filter': 'sourceChannel' },
      h('option', { value: '', text: 'Web + Zalo' }),
      h('option', { value: 'web', text: 'Web' }),
      h('option', { value: 'zalo', text: 'Zalo' }));
    chanSel.value = f.sourceChannel;
    chanSel.addEventListener('change', () => { f.sourceChannel = chanSel.value; loadBoard(); });
    const statusSel = h('select', { class: 'ops-loy-select', 'data-loy-filter': 'status' },
      STATUS_OPTIONS.map((o) => h('option', { value: o.value, text: o.label })));
    statusSel.value = f.status;
    statusSel.addEventListener('change', () => { f.status = statusSel.value; loadBoard(); });

    const fields = [
      fieldBlock('Tìm ID / tên / SĐT', qInput),
      fieldBlock('Kỳ (tháng check-out)', periodInput),
      fieldBlock('Hạng', tierSel)
    ];
    if (!hideSalesFilter) {
      const salesSel = h('select', { class: 'ops-loy-select', 'data-loy-filter': 'salesEmail' },
        h('option', { value: '', text: 'Mọi Sales' }),
        Array.from(salesSet).sort().map((e) => h('option', { value: e, text: e })));
      salesSel.value = f.salesEmail;
      salesSel.addEventListener('change', () => { f.salesEmail = salesSel.value; loadBoard(); });
      fields.push(fieldBlock('Sales phụ trách', salesSel));
    }
    fields.push(
      fieldBlock('Nguồn', chanSel),
      fieldBlock('Trạng thái', statusSel)
    );
    if (board?.actorRole === 'founder_admin' && !roles.isSales) {
      const envSel = h('select', { class: 'ops-loy-select', 'data-loy-filter': 'dataEnv' },
        h('option', { value: 'live', text: 'Dữ liệu chạy thật' }),
        h('option', { value: 'pilot', text: 'Dữ liệu Pilot (cô lập)' }));
      envSel.value = f.dataEnv;
      envSel.addEventListener('change', () => { f.dataEnv = envSel.value; loadBoard(); });
      fields.push(fieldBlock('Môi trường', envSel));
    }

    const chipUn = h('button', { type: 'button', class: `ops-loy-chip${f.unassignedOnly ? ' is-on' : ''}`, 'data-loy-chip': 'unassigned', 'aria-pressed': String(f.unassignedOnly), text: 'Chưa xác định CTV' });
    chipUn.addEventListener('click', () => { f.unassignedOnly = !f.unassignedOnly; if (f.unassignedOnly) state.tab = 'orders'; loadBoard(); });
    const chipAdj = h('button', { type: 'button', class: `ops-loy-chip${f.needsAdjustmentOnly ? ' is-on' : ''}`, 'data-loy-chip': 'needs-adjustment', 'aria-pressed': String(f.needsAdjustmentOnly), text: 'Cần điều chỉnh' });
    chipAdj.addEventListener('click', () => { f.needsAdjustmentOnly = !f.needsAdjustmentOnly; loadBoard(); });
    const clearBtn = h('button', { type: 'button', class: 'ops-loy-btn is-sm', text: 'Xóa bộ lọc' });
    clearBtn.addEventListener('click', () => {
      Object.assign(f, { q: '', period: '', tierKey: '', salesEmail: '', sourceChannel: '', status: '', unassignedOnly: false, needsAdjustmentOnly: false });
      loadBoard();
    });
    return h('div', { class: 'ops-loy-card' },
      h('div', { class: 'ops-loy-filters' }, fields),
      h('div', { class: 'ops-loy-chips' }, chipUn, chipAdj, clearBtn));
  }

  function tierPill(c, board) {
    const nowMs = typeof ctx.nowMs === 'number' ? ctx.nowMs : Date.now();
    const sched = getOpsTierSchedule(board);
    const resolved = c.tierPoints !== undefined && c.tierPoints !== null
      ? resolveCtvTier(c.tierPoints, sched, { nowMs, recognizedMinTierKey: c.recognizedMinTierKey || c.tierKey || '' })
      : null;
    const key = c.tierKey || resolved?.key || 'SILVER';
    const label = c.tierLabel || resolved?.label || 'Hạng Bạc';
    return h('span', { class: `ops-loy-pill ${key === 'DIAMOND' ? 'is-info' : (key === 'GOLD' ? 'is-warn' : '')}`, text: label });
  }

  function progressText(c, board) {
    const un = Array.isArray(c.unconfiguredTiers) ? c.unconfiguredTiers.filter((t) => t && !t.comingSoon && !t.locked) : [];
    if (un.length) return un.map((t) => `${t.label}: Chưa cấu hình`).join(' · ');
    const nowMs = typeof ctx.nowMs === 'number' ? ctx.nowMs : Date.now();
    const sched = getOpsTierSchedule(board);
    const resolved = resolveCtvTier(c.tierPoints ?? 0, sched, {
      nowMs,
      recognizedMinTierKey: c.recognizedMinTierKey || c.tierKey || ''
    });
    if (resolved.nextTier) {
      return `Còn ${fmtNum(resolved.pointsToNextTier)} điểm lên ${resolved.nextTier.label} (ngưỡng ${resolved.nextTier.minPointsText})`;
    }
    return 'Hạng cao nhất đang mở (Platinum: Sắp ra mắt)';
  }

  function td(label, content, cls = '') {
    const cell = h('td', { 'data-label': label, class: cls });
    if (content && typeof content === 'object' && typeof content.nodeType === 'number') cell.appendChild(content);
    else cell.textContent = content === undefined || content === null || content === '' ? '—' : String(content);
    return cell;
  }

  function renderCtvTable(board) {
    const rows = board?.ctvs || [];
    const wrap = h('div', { class: 'ops-loy-page' });
    wrap.appendChild(renderTierScheduleBanner(board));
    if (!rows.length) {
      wrap.appendChild(h('div', { class: 'ops-loy-empty', text: 'Chưa có CTV nào khớp bộ lọc trong phạm vi của bạn.' }));
      return wrap;
    }
    const perms = board?.permissions || {};
    const head = h('thead', {}, h('tr', {}, ['ID CTV', 'Họ tên', 'Hạng', 'Điểm khả dụng', 'Điểm chờ', 'Điểm xét hạng', 'Tiến độ lên hạng', 'Sales', 'Web / Zalo', 'Trạng thái', 'Thao tác'].map((t) => h('th', { text: t }))));
    const body = h('tbody', {}, rows.map((c) => {
      const actions = h('div', { class: 'ops-loy-row-actions' });
      actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm', text: 'Xem đơn', onclick: () => { state.filters.q = c.ctvUid; state.tab = 'orders'; loadBoard(); } }));
      if (perms.canPropose) actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm', text: 'Đề xuất điều chỉnh', onclick: () => openPropose(c) }));
      return h('tr', { 'data-ctv-uid': c.ctvUid },
        td('ID CTV', h('span', { class: 'ops-loy-mono', text: c.ctvShortCode || c.ctvUid })),
        td('Họ tên', c.fullName || '—'),
        td('Hạng', tierPill(c, board)),
        td('Điểm khả dụng', fmtNum(c.usablePoints), 'ops-loy-num'),
        td('Điểm chờ', fmtNum(c.pendingPoints), 'ops-loy-num'),
        td('Điểm xét hạng', fmtNum(c.tierPoints), 'ops-loy-num'),
        td('Tiến độ lên hạng', progressText(c, board)),
        td('Sales', c.assignedSalesName || c.assignedSalesEmail || '—'),
        td('Web / Zalo', `${fmtNum(c.webOrders)} / ${fmtNum(c.zaloOrders)}`),
        td('Trạng thái', c.needsAdjustment ? h('span', { class: 'ops-loy-pill is-bad', text: 'Cần điều chỉnh' }) : h('span', { class: 'ops-loy-pill is-ok', text: 'Ổn định' })),
        td('Thao tác', actions));
    }));
    wrap.appendChild(h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'ctv' }, head, body)));
    return wrap;
  }

  function collectPendingVoucherRefundItems(board) {
    const byKey = new Map();
    const pushItem = (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const st = String(
        raw.status
        || raw.voucherStatus
        || raw.ctvVoucherStatus
        || raw.voucherRefundReviewStatus
        || raw.appliedVoucherStatus
        || raw.appliedOffer?.status
        || ''
      ).trim().toUpperCase();
      if (st !== 'PENDING_REFUND_REVIEW') return;
      const voucherCode = String(
        raw.voucherCode
        || raw.voucherRefundReviewCode
        || raw.ctvVoucherCode
        || raw.appliedVoucherCode
        || raw.code
        || ''
      ).trim().toUpperCase();
      const orderCode = String(raw.pendingRefundOrderCode || raw.usedOrderCode || raw.orderCode || '').trim().toUpperCase();
      const key = `${voucherCode || raw.id || 'vc'}::${orderCode}`;
      if (byKey.has(key)) return;
      byKey.set(key, {
        voucherId: String(raw.voucherId || raw.id || voucherCode),
        voucherCode: voucherCode || String(raw.id || ''),
        orderCode,
        ctvUid: String(raw.ctvUid || ''),
        ctvShortCode: String(raw.ctvShortCode || raw.ctvCode || ''),
        ctvName: String(raw.ctvName || ''),
        valueVnd: Math.max(0, Math.round(Number(raw.valueVnd ?? raw.ctvVoucherValueVnd ?? raw.appliedVoucherValueVnd ?? 0) || 0)),
        redeemedPoints: Math.max(0, Math.round(Number(raw.redeemedPoints ?? raw.pointsCost ?? raw.directRedeemPoints ?? 0) || 0)),
        reason: String(raw.pendingRefundReason || raw.cancelReason || 'Đơn đã xác nhận phát sinh hủy'),
        cancelScope: String(raw.pendingRefundCancelScope || ''),
        status: 'PENDING_REFUND_REVIEW'
      });
    };
    for (const v of (Array.isArray(board?.pendingRefundVouchers) ? board.pendingRefundVouchers : [])) pushItem(v);
    for (const v of (Array.isArray(board?.voucherRefundQueue) ? board.voucherRefundQueue : [])) pushItem(v);
    for (const v of (Array.isArray(board?.vouchers) ? board.vouchers : [])) pushItem(v);
    for (const o of (Array.isArray(board?.orders) ? board.orders : [])) pushItem(o);
    return Array.from(byKey.values());
  }

  function openReviewVoucherRefundModal(item) {
    const decSel = h('select', { class: 'ops-loy-select', 'data-field': 'refundDecision' },
      h('option', { value: 'APPROVE_RETURN_VOUCHER', text: 'Hoàn lại voucher / điểm cho CTV (không hoàn tiền mặt)' }),
      h('option', { value: 'REVOKE_VOUCHER', text: 'Thu hồi vĩnh viễn voucher / không hoàn lại' }));
    const reasonTa = h('textarea', {
      class: 'ops-loy-textarea',
      'data-field': 'refundReason',
      placeholder: 'Nhập lý do quyết định hoàn hoặc thu hồi (bắt buộc, tối thiểu 5 ký tự)'
    });
    openModal(`Xử lý Chờ duyệt hoàn/thu hồi — ${item.voucherCode || item.orderCode}`, [
      h('p', {
        class: 'ops-loy-muted',
        text: `Đơn ${item.orderCode || '—'} · Voucher ${item.voucherCode || '—'}${item.valueVnd > 0 ? ` (${fmtVndDot(item.valueVnd)})` : ''}. Chỉ Founder / Kế toán tổng hợp (Lan Anh) xử lý; tuyệt đối không hoàn tiền mặt và luôn ghi nhật ký kiểm toán.`
      }),
      fieldBlock('Quyết định xử lý', decSel),
      fieldBlock('Lý do bắt buộc', reasonTa)
    ], {
      confirmLabel: 'Xác nhận xử lý',
      onConfirm: async () => {
        const reason = reasonTa.value.trim();
        if (reason.length < 5) {
          throw new Error('Vui lòng nhập lý do (tối thiểu 5 ký tự).');
        }
        const decision = String(decSel.value || 'APPROVE_RETURN_VOUCHER').toUpperCase();
        await invokeLoyaltyAction('review_voucher_refund', {
          voucherId: item.voucherId,
          voucherCode: item.voucherCode,
          orderCode: item.orderCode,
          ctvUid: item.ctvUid,
          decision,
          reason,
          refundCashVnd: 0,
          dataEnv: state.board?.dataEnv || state.filters.dataEnv
        }, 'reviewVoucherRefund');
        toast(
          decision === 'APPROVE_RETURN_VOUCHER'
            ? `Đã hoàn lại voucher/điểm ${item.voucherCode || item.orderCode} cho CTV (không hoàn tiền mặt).`
            : `Đã thu hồi voucher ${item.voucherCode || item.orderCode} và ghi nhật ký kiểm toán.`,
          'success'
        );
        await loadBoard();
      }
    });
  }

  function renderPendingVoucherRefundsCard(board) {
    const items = collectPendingVoucherRefundItems(board);
    if (!items.length) return null;
    const roles = resolveOpsRoles(board);
    const card = h('div', { class: 'ops-loy-card', 'data-ops-pending-voucher-refunds': '1' });
    card.appendChild(h('h3', { class: 'ops-loy-title', text: `Voucher / điểm Chờ duyệt hoàn/thu hồi (${fmtNum(items.length)})` }));
    card.appendChild(h('p', {
      class: 'ops-loy-sub',
      text: 'Đơn đã xác nhận thành đơn chính thức rồi mới phát sinh hủy. Chỉ Founder hoặc Kế toán tổng hợp (Lan Anh) được duyệt hoàn/thu hồi có lý do bắt buộc (tuyệt đối không hoàn tiền mặt).'
    }));
    const head = h('thead', {}, h('tr', {}, ['Mã voucher', 'Mã đơn', 'CTV', 'Giá trị / Điểm', 'Trạng thái', 'Lý do hủy', 'Thao tác'].map((t) => h('th', { text: t }))));
    const body = h('tbody', {}, items.map((it) => {
      const actions = h('div', { class: 'ops-loy-row-actions' });
      if (roles.canReviewVoucherRefund) {
        actions.appendChild(h('button', {
          type: 'button',
          class: 'ops-loy-btn is-sm is-primary',
          'data-loy-action': 'review_voucher_refund',
          'data-voucher-code': it.voucherCode,
          'data-order-code': it.orderCode,
          text: 'Xử lý hoàn/thu hồi',
          onclick: () => openReviewVoucherRefundModal(it)
        }));
      } else {
        actions.appendChild(h('span', { class: 'ops-loy-muted', text: 'Chỉ Founder / Lan Anh xử lý' }));
      }
      const valText = [
        it.valueVnd > 0 ? fmtVndDot(it.valueVnd) : '',
        it.redeemedPoints > 0 ? `${fmtNum(it.redeemedPoints)} điểm` : ''
      ].filter(Boolean).join(' · ') || '—';
      return h('tr', { 'data-voucher-refund-code': it.voucherCode, 'data-voucher-refund-order': it.orderCode },
        td('Mã voucher', h('span', { class: 'ops-loy-mono', text: it.voucherCode || '—' })),
        td('Mã đơn', h('span', { class: 'ops-loy-mono', text: it.orderCode || '—' })),
        td('CTV', `${it.ctvShortCode || it.ctvUid || '—'}${it.ctvName ? ` — ${it.ctvName}` : ''}`),
        td('Giá trị / Điểm', valText),
        td('Trạng thái', h('span', {
          class: 'ops-loy-pill is-warn',
          'data-voucher-refund-status': 'PENDING_REFUND_REVIEW',
          text: 'Chờ duyệt hoàn/thu hồi'
        })),
        td('Lý do hủy', it.reason),
        td('Thao tác', actions));
    }));
    card.appendChild(h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'voucher-refund-review' }, head, body)));
    return card;
  }

  function statusPill(o) {
    const vcStatus = String(
      o?.ctvVoucherStatus
      || o?.voucherRefundReviewStatus
      || o?.voucherStatus
      || o?.appliedVoucherStatus
      || o?.appliedOffer?.status
      || ''
    ).trim().toUpperCase();
    if (vcStatus === 'PENDING_REFUND_REVIEW' || o.status === 'pending_refund_review') {
      return h('span', {
        class: 'ops-loy-pill is-warn',
        'data-voucher-refund-status': 'PENDING_REFUND_REVIEW',
        text: 'Chờ duyệt hoàn/thu hồi'
      });
    }
    const tone = { unassigned: 'is-bad', needs_adjustment: 'is-bad', pending_checkout: 'is-warn', pending_credit: 'is-info', credited: 'is-ok' }[o.status] || '';
    return h('span', { class: `ops-loy-pill ${tone}`, text: o.statusLabel });
  }

  function renderOrderTable(board) {
    const rows = board?.orders || [];
    const roles = resolveOpsRoles(board);
    const pendingRefundCard = renderPendingVoucherRefundsCard(board);
    const container = h('div', { class: 'ops-loy-page' });
    if (pendingRefundCard) container.appendChild(pendingRefundCard);
    if (!rows.length) {
      container.appendChild(h('div', { class: 'ops-loy-empty', text: 'Chưa có đơn nào khớp bộ lọc trong phạm vi của bạn.' }));
      return container;
    }
    const perms = board?.permissions || {};
    const head = h('thead', {}, h('tr', {}, ['Mã đơn', 'CTV', 'Nguồn', 'Sales', 'Check-out', 'Đêm phòng', 'Điểm chờ', 'Trạng thái', 'Chốt', 'Thao tác'].map((t) => h('th', { text: t }))));
    const body = h('tbody', {}, rows.map((o) => {
      const actions = h('div', { class: 'ops-loy-row-actions' });
      const vcStatus = String(
        o?.ctvVoucherStatus
        || o?.voucherRefundReviewStatus
        || o?.voucherStatus
        || o?.appliedVoucherStatus
        || o?.appliedOffer?.status
        || ''
      ).trim().toUpperCase();
      const vcCodeForRow = String(
        o.voucherRefundReviewCode
        || o.ctvVoucherCode
        || o.appliedVoucherCode
        || o.voucherCode
        || ''
      ).toUpperCase();
      if (vcStatus === 'PENDING_REFUND_REVIEW') {
        if (roles.canReviewVoucherRefund) {
          actions.appendChild(h('button', {
            type: 'button',
            class: 'ops-loy-btn is-sm is-primary',
            'data-loy-action': 'review_voucher_refund',
            'data-voucher-code': vcCodeForRow,
            'data-order-code': o.orderCode,
            text: 'Xử lý hoàn/thu hồi',
            onclick: () => openReviewVoucherRefundModal({
              voucherId: String(o.ctvVoucherId || vcCodeForRow || ''),
              voucherCode: vcCodeForRow,
              orderCode: o.orderCode,
              ctvUid: o.ctvUid || '',
              valueVnd: Number(o.ctvVoucherValueVnd || o.appliedVoucherValueVnd || 0),
              reason: o.pendingRefundReason || o.cancelReason || 'Hủy đơn đã xác nhận'
            })
          }));
        } else {
          actions.appendChild(h('span', { class: 'ops-loy-muted', text: 'Chỉ Founder / Lan Anh xử lý' }));
        }
      }
      if (o.canReassign) {
        actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm', 'data-loy-action': 'reassign', text: o.ctvUid ? 'Đổi ID CTV' : 'Gắn ID CTV', onclick: () => openReassign(o) }));
      } else if (o.isLocked) {
        actions.appendChild(h('span', { class: 'ops-loy-muted', text: 'Đã chốt: chỉ Founder/Admin' }));
      }
      if (perms.canPropose && o.ctvUid) actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm', text: 'Đề xuất điều chỉnh', onclick: () => openPropose(o) }));
      return h('tr', { 'data-order-code': o.orderCode },
        td('Mã đơn', h('span', { class: 'ops-loy-mono', text: o.orderCode })),
        td('CTV', o.ctvUid ? `${o.ctvShortCode || o.ctvUid}${o.ctvName ? ` — ${o.ctvName}` : ''}` : h('span', { class: 'ops-loy-pill is-bad', text: 'Chưa xác định CTV' })),
        td('Nguồn', o.sourceChannel === 'zalo' ? 'Zalo' : 'Web'),
        td('Sales', o.salesEmail || '—'),
        td('Check-out', fmtDateVi(o.checkOut)),
        td('Đêm phòng', fmtNum(o.roomNights), 'ops-loy-num'),
        td('Điểm chờ', fmtNum(o.pendingPoints), 'ops-loy-num'),
        td('Trạng thái', statusPill(o)),
        td('Chốt', o.isLocked ? 'Đã chốt' : 'Chưa chốt'),
        td('Thao tác', actions));
    }));
    container.appendChild(h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'orders' }, head, body)));
    return container;
  }

  function renderProposalTable(board) {
    const rows = board?.proposals || [];
    const pendingRefundCard = renderPendingVoucherRefundsCard(board);
    const wrap = h('div', { class: 'ops-loy-page' });
    if (pendingRefundCard) wrap.appendChild(pendingRefundCard);
    if (!rows.length) {
      wrap.appendChild(h('div', { class: 'ops-loy-empty', text: 'Chưa có đề xuất điều chỉnh nào.' }));
      return wrap;
    }
    const perms = board?.permissions || {};
    const head = h('thead', {}, h('tr', {}, ['Mã đề xuất', 'Loại', 'CTV / Đơn', 'Điều chỉnh', 'Lý do', 'Người đề xuất', 'Trạng thái', 'Thao tác'].map((t) => h('th', { text: t }))));
    const body = h('tbody', {}, rows.map((p) => {
      const actions = h('div', { class: 'ops-loy-row-actions' });
      if (p.status === 'PROPOSED') {
        if (perms.canApprove) {
          actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm is-primary', 'data-loy-action': 'approve', text: 'Duyệt', onclick: () => openDecision(p, 'approve') }));
          actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm is-danger', text: 'Từ chối', onclick: () => openDecision(p, 'reject') }));
        } else {
          actions.appendChild(h('span', { class: 'ops-loy-muted', text: 'Chỉ Founder/Admin duyệt cuối' }));
        }
      }
      const adjText = p.type === 'REASSIGN_CTV'
        ? `Gắn lại sang ${p.newCtvUid}`
        : `${p.deltaNights > 0 ? '+' : ''}${fmtNum(p.deltaNights)} đêm (${p.deltaPoints > 0 ? '+' : ''}${fmtNum(p.deltaPoints)} điểm)`;
      return h('tr', { 'data-proposal-id': p.proposalId },
        td('Mã đề xuất', h('span', { class: 'ops-loy-mono', text: p.proposalId })),
        td('Loại', p.type === 'REASSIGN_CTV' ? 'Gắn lại ID CTV' : 'Điều chỉnh điểm'),
        td('CTV / Đơn', `${p.ctvUid || '—'}${p.orderCode ? ` / ${p.orderCode}` : ''}`),
        td('Điều chỉnh', adjText),
        td('Lý do', p.reason),
        td('Người đề xuất', p.proposedBy),
        td('Trạng thái', h('span', { class: `ops-loy-pill ${p.status === 'APPROVED' ? 'is-ok' : (p.status === 'REJECTED' ? 'is-bad' : 'is-warn')}`, text: PROPOSAL_STATUS_LABEL[p.status] || p.status })),
        td('Thao tác', actions));
    }));
    wrap.appendChild(h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'proposals' }, head, body)));
    return wrap;
  }

  function renderConfigPanel(board) {
    const cfg = board?.config || {};
    const perms = board?.permissions || {};
    const tiers = Array.isArray(cfg.tiers) ? cfg.tiers : [];
    const canEdit = perms.canSaveConfig === true;
    const webRateDefault = Math.max(1, Number(cfg.webPointsPerRoomNight) || 5);
    const legacyWebRateDefault = Math.max(1, Number(cfg.legacyWebPointsPerRoomNight) || 2);
    const outsideRateDefault = Math.max(1, Number(cfg.outsideWebPointsPerRoomNight) || 1);
    const pointValueVnd = Math.max(1, Number(cfg.pointValueVnd) || 1000);
    const effDefault = /^\d{4}-\d{2}-\d{2}/.test(String(cfg.webPointsEffectiveFrom || cfg.effectiveFrom || ''))
      ? String(cfg.webPointsEffectiveFrom || cfg.effectiveFrom).slice(0, 10)
      : '2027-01-01';
    const policyVersion = Math.max(1, Number(cfg.policyVersion) || 2);

    const wrap = h('div', { class: 'ops-loy-card', 'data-loy-config': '1' });
    wrap.appendChild(h('p', {
      class: 'ops-loy-sub',
      text: `Phiên bản chính sách: v${fmtNum(policyVersion)} (cấu hình v${fmtNum(cfg.configVersion || 0)}) · hiệu lực mức Web mới từ ${fmtDateVi(effDefault)}. Mỗi lần lưu tạo phiên bản mới, bất biến 100% và không hồi tố các đơn đã đặt trước ngày hiệu lực (kể cả khi hủy đơn).`
    }));

    const webRateInput = h('input', {
      class: 'ops-loy-input',
      type: 'number',
      min: '1',
      step: '1',
      value: String(webRateDefault),
      disabled: !canEdit,
      'data-loy-cfg': 'webPointsPerRoomNight'
    });
    const legacyWebRateInput = h('input', {
      class: 'ops-loy-input',
      type: 'number',
      min: '1',
      step: '1',
      value: String(legacyWebRateDefault),
      disabled: !canEdit,
      'data-loy-cfg': 'legacyWebPointsPerRoomNight'
    });
    const outsideRateInput = h('input', {
      class: 'ops-loy-input',
      type: 'number',
      min: '1',
      step: '1',
      value: String(outsideRateDefault),
      disabled: !canEdit,
      'data-loy-cfg': 'outsideWebPointsPerRoomNight'
    });
    const effInput = h('input', {
      class: 'ops-loy-input',
      type: 'date',
      value: effDefault,
      disabled: !canEdit,
      'data-loy-cfg': 'webPointsEffectiveFrom'
    });

    const previewBox = h('div', { class: 'ops-loy-banner', 'data-loy-cfg-preview': '1' });
    const updatePreview = () => {
      const wRate = Math.max(1, Math.round(Number(webRateInput.value) || webRateDefault));
      const lRate = Math.max(1, Math.round(Number(legacyWebRateInput.value) || legacyWebRateDefault));
      const oRate = Math.max(1, Math.round(Number(outsideRateInput.value) || outsideRateDefault));
      const effIso = /^\d{4}-\d{2}-\d{2}$/.test(String(effInput.value || '')) ? effInput.value : effDefault;
      const samplePts = 2 * 3 * wRate;
      previewBox.textContent = `Quy chế tích điểm: Đặt qua Web từ ${fmtDateVi(effIso)} = ${wRate} điểm / đêm phòng (ví dụ 2 phòng × 3 đêm = ${samplePts} điểm = ${fmtVndDot(samplePts * pointValueVnd)}); đặt qua Web trước ${fmtDateVi(effIso)} giữ mức cũ ${lRate} điểm / đêm phòng (không hồi tố); đặt ngoài Web = ${oRate} điểm / đêm phòng; 1 điểm = ${fmtVndDot(pointValueVnd)}.`;
    };
    updatePreview();
    for (const inp of [webRateInput, legacyWebRateInput, outsideRateInput, effInput]) {
      inp.addEventListener('input', updatePreview);
      inp.addEventListener('change', updatePreview);
    }

    wrap.appendChild(h('div', { class: 'ops-loy-filters', style: 'margin:10px 0' },
      fieldBlock('Điểm / đêm phòng (Đặt qua Web)', webRateInput),
      fieldBlock('Ngày hiệu lực mức 5 điểm/đêm Web', effInput),
      fieldBlock('Mức Web cũ trước ngày hiệu lực (không hồi tố)', legacyWebRateInput),
      fieldBlock('Điểm / đêm phòng (Ngoài Web / Zalo)', outsideRateInput)
    ));
    wrap.appendChild(previewBox);
    wrap.appendChild(renderTierScheduleBanner(board));

    const rowsHost = h('div', { class: 'ops-loy-cfg-grid' });
    const tierInputs = new Map();
    for (const t of tiers) {
      const isSilver = t.key === 'SILVER';
      const minInput = h('input', { class: 'ops-loy-input', type: 'number', min: '0', step: '1', value: String(t.minPoints || 0), disabled: !canEdit || isSilver });
      const cfgChk = h('input', { type: 'checkbox', disabled: !canEdit || isSilver });
      cfgChk.checked = isSilver ? true : t.configured !== false;
      const stateLabel = h('span', { class: `ops-loy-pill ${cfgChk.checked ? 'is-ok' : 'is-warn'}`, text: cfgChk.checked ? 'Đang áp dụng' : 'Chưa cấu hình' });
      cfgChk.addEventListener('change', () => {
        stateLabel.textContent = cfgChk.checked ? 'Đang áp dụng' : 'Chưa cấu hình';
        stateLabel.className = `ops-loy-pill ${cfgChk.checked ? 'is-ok' : 'is-warn'}`;
      });
      tierInputs.set(t.key, { t, minInput, cfgChk });
      rowsHost.appendChild(h('div', { class: 'ops-loy-tier-row' },
        h('strong', { text: t.label }),
        isSilver ? h('span', { class: 'ops-loy-muted', text: 'Hạng mặc định, luôn áp dụng từ 0 điểm.' }) : h('label', { class: 'ops-loy-check' }, cfgChk, 'Đã cấu hình ngưỡng'),
        fieldBlock('Ngưỡng điểm xét hạng tối thiểu', minInput), stateLabel));
    }
    wrap.appendChild(rowsHost);

    const saveBtn = h('button', { type: 'button', class: 'ops-loy-btn is-primary', 'data-loy-action': 'save_config', text: 'Lưu phiên bản cấu hình mới', disabled: !canEdit || state.saving });
    saveBtn.addEventListener('click', async () => {
      const nextTiers = tiers.map((t) => {
        const ref = tierInputs.get(t.key);
        return {
          key: t.key,
          label: t.label,
          minPoints: Math.max(0, Math.floor(Number(ref.minInput.value) || 0)),
          configured: t.key === 'SILVER' ? true : ref.cfgChk.checked
        };
      });
      const nextEff = /^\d{4}-\d{2}-\d{2}$/.test(String(effInput.value || '')) ? effInput.value : effDefault;
      state.saving = true;
      saveBtn.disabled = true;
      try {
        await client.saveOpsLoyaltyConfig({
          config: {
            pointsPerRoomNight: cfg.pointsPerRoomNight,
            webPointsPerRoomNight: Math.max(1, Math.round(Number(webRateInput.value) || webRateDefault)),
            legacyWebPointsPerRoomNight: Math.max(1, Math.round(Number(legacyWebRateInput.value) || legacyWebRateDefault)),
            outsideWebPointsPerRoomNight: Math.max(1, Math.round(Number(outsideRateInput.value) || outsideRateDefault)),
            webPointsEffectiveFrom: nextEff,
            effectiveFrom: nextEff,
            pointValueVnd,
            salesMilestones: cfg.salesMilestones,
            tiers: nextTiers
          }
        });
        toast('Đã lưu phiên bản cấu hình điểm & hạng mới (không hồi tố đơn đã chốt).', 'success');
        state.saving = false;
        await loadBoard();
      } catch (err) {
        state.saving = false;
        saveBtn.disabled = false;
        toast(describeError(err), 'error');
      }
    });
    if (canEdit) {
      wrap.appendChild(h('div', { class: 'ops-loy-chips' }, saveBtn));
    } else {
      wrap.appendChild(h('p', { class: 'ops-loy-perm', text: 'Chỉ Founder/Admin được lưu cấu hình điểm & ngưỡng hạng. Bạn có thể xem quy chế đang áp dụng ở trên.' }));
    }
    return wrap;
  }

  function resolveOpsRoles(board) {
    const actorRole = String(board?.actorRole || ctx.actor?.staffRole || '').trim().toLowerCase();
    const perms = board?.permissions || {};
    const isAccountantRestricted = actorRole === 'accountant_restricted'
      || actorRole === 'accountant_tax'
      || actorRole === 'accountant_payment'
      || ctx.actor?.isTaxAccountant === true
      || ctx.actor?.isPaymentAccountant === true;
    const isSalesExplicit = actorRole === 'sales' || actorRole === 'operator' || actorRole === 'product' || board?.scope === 'self';
    const isFounderOrAdmin = !isSalesExplicit && !isAccountantRestricted && (
      actorRole === 'founder_admin'
      || actorRole === 'super_admin'
      || perms.canSaveConfig === true
      || (ctx.actor?.isSuperAdmin === true && !actorRole)
    );
    const isManager = !isSalesExplicit && !isAccountantRestricted && (
      actorRole === 'manager' || actorRole === 'team_lead' || ctx.actor?.isManager === true
    );
    const isAccountant = !isSalesExplicit && !isAccountantRestricted && (
      ['accountant', 'ops_accountant', 'accountant_general'].includes(actorRole) || ctx.actor?.isAccountant === true
    );
    const isSales = !isFounderOrAdmin && !isManager && !isAccountant && !isAccountantRestricted && isSalesExplicit;
    const isReadOnlyPersona = perms.readOnlyPersona === true;
    const actorEmail = String(ctx.actor?.email || board?.actorEmail || '').trim().toLowerCase();
    const actorStaffId = String(ctx.actor?.staffId || board?.actorStaffId || '').trim().toUpperCase();
    const isLanAnhGeneralAccountant = !isAccountantRestricted && (
      actorStaffId === 'NV005'
      || actorEmail === 'dieuhanh.timestravel@gmail.com'
      || isAccountant
    );
    const canReviewVoucherRefund = Boolean(
      !isSales
      && !isAccountantRestricted
      && !isReadOnlyPersona
      && perms.canReviewVoucherRefund !== false
      && (perms.canReviewVoucherRefund === true || isFounderOrAdmin || isLanAnhGeneralAccountant)
    );
    return {
      isFounderOrAdmin,
      isManager,
      isAccountant,
      isAccountantRestricted,
      isSales,
      canMaturePending: Boolean(
        !isSales
        && !isAccountantRestricted
        && !isReadOnlyPersona
        && (perms.canMaturePending ?? isFounderOrAdmin)
      ),
      canCloseSalesPayout: Boolean(!isSales && !isAccountantRestricted && (perms.canCloseSalesPayout ?? (isAccountant || isFounderOrAdmin))),
      canApproveMilestone: Boolean(!isSales && !isAccountantRestricted && (perms.canApproveMilestone ?? (isManager || isFounderOrAdmin))),
      canReviewVoucherRefund,
      canReadPublishedPromos: Boolean(perms.canReadPublishedPromos ?? true),
      canEditOffers: Boolean(!isSales && !isAccountantRestricted && !isReadOnlyPersona && (perms.canManagePromos ?? perms.canSaveConfig ?? isFounderOrAdmin))
    };
  }

  function createSvgIcon(kind) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const paths = kind === 'shield'
      ? ['M10 2.5L4 5v5c0 3.8 2.6 6.7 6 7.5 3.4-.8 6-3.7 6-7.5V5l-6-2.5z', 'M7.5 10l1.8 1.8 3.2-3.6']
      : (kind === 'warn'
        ? ['M10 3L2.5 16.5h15L10 3z', 'M10 8v4', 'M10 14.5h.01']
        : ['M10 12.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z', 'M7.5 11.8L6.5 18l3.5-2 3.5 2-1-6.2']);
    for (const d of paths) {
      const p = doc.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  async function invokeLoyaltyAction(actionName, payload = {}, dedicatedMethod = '') {
    if (dedicatedMethod && typeof client?.[dedicatedMethod] === 'function') {
      return client[dedicatedMethod](payload);
    }
    if (typeof client?._request === 'function') {
      return client._request('/api/loyalty-ledger', {
        method: 'POST',
        body: { action: actionName, ...payload }
      });
    }
    throw new Error(`Chưa cấu hình kết nối API cho thao tác ${actionName}.`);
  }

  function openCloseSalesPayoutModal(row, calc, periodKey) {
    const noteInput = h('textarea', { class: 'ops-loy-textarea', placeholder: 'Ghi chú chốt kỳ quy đổi (tùy chọn)' });
    openModal(`Chốt kỳ quy đổi Điểm thưởng Sales — ${row.staffId}`, [
      h('p', { class: 'ops-loy-muted', text: `Nhân sự: ${row.staffName || row.salesEmail || row.staffId} · Kỳ: ${periodKey || 'Hiện tại'}` }),
      h('p', { text: `Điểm khả dụng: ${fmtNum(calc.availablePoints)} điểm · Quy đổi bội số 100.000đ: ${fmtVndDot(calc.payoutVnd)} (${fmtNum(calc.pointsRedeemed)} điểm) · Điểm dư chuyển kỳ sau: ${fmtNum(calc.carriedForwardPoints)} điểm.` }),
      h('div', { class: 'ops-loy-banner', 'data-expense-group': 'MARKETING_EXPENSE', text: 'Hạch toán: Chi phí Marketing (không trừ hoa hồng Sales). Hoàn/hủy phát sinh sau khi khóa kỳ sẽ tạo bút toán đảo kỳ sau.' }),
      fieldBlock('Ghi chú Kế toán', noteInput)
    ], {
      confirmLabel: 'Xác nhận Chốt kỳ quy đổi',
      onConfirm: async () => {
        await invokeLoyaltyAction('close_sales_points_payout', {
          staffId: row.staffId,
          salesEmail: row.salesEmail || '',
          periodKey: periodKey || '',
          availablePoints: calc.availablePoints,
          pointsRedeemed: calc.pointsRedeemed,
          payoutVnd: calc.payoutVnd,
          carriedForwardPoints: calc.carriedForwardPoints,
          expenseGroup: 'MARKETING_EXPENSE',
          deductedFromCommission: false,
          note: noteInput.value.trim(),
          dataEnv: state.filters.dataEnv
        }, 'closeSalesPointsPayout');
        toast(`Đã chốt kỳ quy đổi ${fmtVndDot(calc.payoutVnd)} cho ${row.staffId} (Chi phí Marketing).`, 'success');
        await loadBoard();
      }
    });
  }

  function openApproveMilestoneModal(cand) {
    const noteInput = h('textarea', { class: 'ops-loy-textarea', placeholder: 'Ghi chú duyệt thưởng mốc 100 CTV (tùy chọn)' });
    openModal(`Duyệt thưởng mốc 100 CTV — ${cand.staffId}`, [
      h('p', { class: 'ops-loy-muted', text: `Nhân sự: ${cand.staffName || cand.staffId} · ${fmtNum(cand.verifiedCtvCount)} / 100 CTV hợp lệ · Mức thưởng nóng: 1.000.000đ (Chi phí Marketing, không trừ hoa hồng Sales).` }),
      fieldBlock('Ghi chú Quản lý/Founder', noteInput)
    ], {
      confirmLabel: 'Duyệt thưởng mốc 100 CTV',
      onConfirm: async () => {
        await invokeLoyaltyAction('approve_100ctv_milestone', {
          staffId: cand.staffId,
          salesEmail: cand.salesEmail || '',
          milestoneId: cand.milestoneId || `milestone_100ctv_${cand.staffId}`,
          bonusVnd: 1000000,
          expenseGroup: 'MARKETING_EXPENSE',
          deductedFromCommission: false,
          note: noteInput.value.trim(),
          dataEnv: state.filters.dataEnv
        }, 'approve100CtvMilestone');
        toast(`Đã duyệt thưởng nóng 1.000.000đ mốc 100 CTV cho ${cand.staffId}.`, 'success');
        await loadBoard();
      }
    });
  }

  function renderSalesPointsPayoutPanel(board) {
    const roles = resolveOpsRoles(board);
    const sp = state.salesPointsBoard || board?.salesPointsBoard || {};
    const salesRows = Array.isArray(sp.salesRows || sp.rows) ? (sp.salesRows || sp.rows) : [];
    const candidates = Array.isArray(sp.milestoneCandidates || sp.milestone100CtvCandidates)
      ? (sp.milestoneCandidates || sp.milestone100CtvCandidates)
      : (sp.milestone100Ctv && typeof sp.milestone100Ctv === 'object' ? [sp.milestone100Ctv] : []);
    const af = sp.antiFraudSummary || board?.antiFraudSummary || {};
    const periodKey = String(sp.periodKey || state.filters.period || getOpsVnTodayIso(ctx.nowMs || Date.now()).slice(0, 7));

    const wrap = h('div', { class: 'ops-loy-page', 'data-ops-sales-points-view': '1' });

    wrap.appendChild(h('div', { class: 'ops-loy-banner', 'data-expense-group': 'MARKETING_EXPENSE' },
      h('strong', { text: 'Điểm thưởng Sales — Chốt kỳ quy đổi theo bội số 100.000đ · ' }),
      h('span', { class: 'ops-loy-pill is-info', text: 'Chi phí Marketing (không trừ hoa hồng Sales)' }),
      h('div', { class: 'ops-loy-muted', text: `Kỳ đối chiếu: ${periodKey}. Công thức: floor(Điểm khả dụng / 100) × 100.000đ, phần điểm dư tự chuyển kỳ sau. Sổ điểm Sales tách biệt hoàn toàn với Điểm CTV và Hoa hồng Sales.` })
    ));

    // 1. Accountant Sales Payout Closure Table
    const payoutCard = h('div', { class: 'ops-loy-card' });
    payoutCard.appendChild(h('h3', { class: 'ops-loy-title', text: 'Bảng chốt kỳ quy đổi Điểm thưởng Sales' }));
    if (!salesRows.length) {
      payoutCard.appendChild(h('div', { class: 'ops-loy-empty', text: 'Chưa có dữ liệu điểm thưởng Sales trong kỳ này.' }));
    } else {
      const head = h('thead', {}, h('tr', {}, [
        'Mã NV (staffId)', 'Nhân sự Sales', 'Điểm khả dụng', 'Quy đổi bội số 100.000đ',
        'Điểm dư sang kỳ sau', 'Bút toán đảo kỳ sau', 'Hạch toán', 'Trạng thái kỳ', 'Thao tác'
      ].map((t) => h('th', { text: t }))));
      const body = h('tbody', {}, salesRows.map((row) => {
        const calc = computeSalesPayoutClosureClient(row.availablePoints ?? row.usablePoints ?? 0);
        const revPts = Math.max(0, Math.floor(Number(row.nextPeriodReversalPoints ?? row.pendingReversalDebt ?? 0)));
        const isClosed = row.periodLocked === true || row.periodClosed === true || String(row.payoutStatus || '').toUpperCase() === 'CLOSED';
        const actions = h('div', { class: 'ops-loy-row-actions' });
        if (isClosed) {
          actions.appendChild(h('span', { class: 'ops-loy-pill is-ok', text: 'Đã chốt kỳ' }));
        } else if (roles.canCloseSalesPayout) {
          const closeBtn = h('button', {
            type: 'button',
            class: 'ops-loy-btn is-sm is-primary',
            'data-loy-action': 'close_sales_points_payout',
            'data-staff-id': String(row.staffId || ''),
            disabled: calc.payoutVnd <= 0,
            text: 'Chốt kỳ quy đổi',
            onclick: () => openCloseSalesPayoutModal(row, calc, periodKey)
          });
          actions.appendChild(closeBtn);
        } else {
          actions.appendChild(h('span', { class: 'ops-loy-muted', text: 'Chỉ Kế toán / Founder chốt kỳ' }));
        }
        return h('tr', { 'data-sales-staff-id': String(row.staffId || '') },
          td('Mã NV (staffId)', h('span', { class: 'ops-loy-mono', text: row.staffId || '—' })),
          td('Nhân sự Sales', row.staffName || row.salesName || row.salesEmail || '—'),
          td('Điểm khả dụng', `${fmtNum(calc.availablePoints)} điểm`, 'ops-loy-num'),
          td('Quy đổi bội số 100.000đ', h('strong', { 'data-sales-payout-vnd': String(calc.payoutVnd), text: fmtVndDot(calc.payoutVnd) }), 'ops-loy-num'),
          td('Điểm dư sang kỳ sau', h('span', { 'data-sales-carryover-pts': String(calc.carriedForwardPoints), text: `${fmtNum(calc.carriedForwardPoints)} điểm` }), 'ops-loy-num'),
          td('Bút toán đảo kỳ sau', revPts > 0 ? h('span', { class: 'ops-loy-pill is-warn', text: `-${fmtNum(revPts)} điểm` }) : '0 điểm', 'ops-loy-num'),
          td('Hạch toán', h('span', { class: 'ops-loy-pill is-info', 'data-expense-group': 'MARKETING_EXPENSE', text: 'Chi phí Marketing (không trừ hoa hồng Sales)' })),
          td('Trạng thái kỳ', isClosed ? h('span', { class: 'ops-loy-pill is-ok', text: 'Đã khóa kỳ' }) : h('span', { class: 'ops-loy-pill is-warn', text: 'Chờ chốt kỳ' })),
          td('Thao tác', actions)
        );
      }));
      payoutCard.appendChild(h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'sales-points' }, head, body)));
    }
    wrap.appendChild(payoutCard);

    // 2. Thưởng nóng mốc 100 CTV (1.000.000đ) — Manager/Founder approval gate before Accountant disbursement
    const msCard = h('div', { class: 'ops-loy-card', 'data-sales-milestone-section': '1' });
    const msTitle = h('h3', { class: 'ops-loy-title' }, createSvgIcon('award'), ' Thưởng nóng mốc 100 CTV (1.000.000đ)');
    msCard.appendChild(msTitle);
    msCard.appendChild(h('p', { class: 'ops-loy-sub', text: 'Quy trình bắt buộc: Quản lý / Founder duyệt mốc 100 CTV hợp lệ trước khi Kế toán giải ngân 1.000.000đ (Chi phí Marketing, không trừ hoa hồng Sales).' }));

    if (!candidates.length) {
      msCard.appendChild(h('div', { class: 'ops-loy-empty', text: 'Chưa có nhân sự Sales đạt mốc 100 CTV hợp lệ trong danh sách chờ duyệt.' }));
    } else {
      const mHead = h('thead', {}, h('tr', {}, ['Mã NV', 'Nhân sự Sales', 'CTV hợp lệ', 'Thời điểm đạt mốc', 'Mức thưởng', 'Hạch toán', 'Trạng thái duyệt', 'Thao tác'].map((t) => h('th', { text: t }))));
      const mBody = h('tbody', {}, candidates.map((cand) => {
        const st = String(cand.status || 'ELIGIBLE_PENDING_APPROVAL').toUpperCase();
        const actions = h('div', { class: 'ops-loy-row-actions' });
        if (st === 'DISBURSED') {
          actions.appendChild(h('span', { class: 'ops-loy-pill is-ok', text: 'Đã chi 1.000.000đ' }));
        } else if (st === 'APPROVED_BY_MANAGER' || st === 'APPROVED') {
          if (roles.canCloseSalesPayout) {
            actions.appendChild(h('button', {
              type: 'button',
              class: 'ops-loy-btn is-sm is-primary',
              'data-loy-action': 'disburse_100ctv_milestone',
              text: 'Xác nhận chi 1.000.000đ',
              onclick: async () => {
                try {
                  await invokeLoyaltyAction('disburse_100ctv_milestone', {
                    staffId: cand.staffId,
                    milestoneId: cand.milestoneId || `milestone_100ctv_${cand.staffId}`,
                    bonusVnd: 1000000,
                    expenseGroup: 'MARKETING_EXPENSE',
                    dataEnv: state.filters.dataEnv
                  }, 'disburse100CtvMilestone');
                  toast(`Đã ghi nhận chi thưởng 1.000.000đ cho ${cand.staffId}.`, 'success');
                  await loadBoard();
                } catch (err) {
                  toast(describeError(err), 'error');
                }
              }
            }));
          } else {
            actions.appendChild(h('span', { class: 'ops-loy-pill is-info', text: 'Quản lý đã duyệt — Chờ Kế toán chi' }));
          }
        } else if (roles.canApproveMilestone) {
          actions.appendChild(h('button', {
            type: 'button',
            class: 'ops-loy-btn is-sm is-primary',
            'data-loy-action': 'approve_100ctv_milestone',
            'data-staff-id': String(cand.staffId || ''),
            text: 'Duyệt thưởng mốc 100 CTV',
            onclick: () => openApproveMilestoneModal(cand)
          }));
        } else {
          actions.appendChild(h('span', { class: 'ops-loy-pill is-warn', 'data-milestone-gate': 'manager_required', text: 'Chờ Quản lý/Founder duyệt trước khi chi' }));
        }
        return h('tr', { 'data-milestone-staff-id': String(cand.staffId || '') },
          td('Mã NV', h('span', { class: 'ops-loy-mono', text: cand.staffId || '—' })),
          td('Nhân sự Sales', cand.staffName || cand.salesEmail || '—'),
          td('CTV hợp lệ', `${fmtNum(cand.verifiedCtvCount || 0)} / 100`, 'ops-loy-num'),
          td('Thời điểm đạt mốc', cand.reachedAt ? fmtDateVi(cand.reachedAt) : '—'),
          td('Mức thưởng', fmtVndDot(cand.bonusVnd || 1000000), 'ops-loy-num'),
          td('Hạch toán', h('span', { class: 'ops-loy-pill is-info', text: 'Chi phí Marketing (không trừ hoa hồng Sales)' })),
          td('Trạng thái duyệt', h('span', { class: `ops-loy-pill ${st === 'DISBURSED' ? 'is-ok' : (st === 'APPROVED_BY_MANAGER' ? 'is-info' : 'is-warn')}`, text: st === 'DISBURSED' ? 'Đã chi thưởng' : (st === 'APPROVED_BY_MANAGER' ? 'Quản lý đã duyệt' : 'Chờ Quản lý duyệt') })),
          td('Thao tác', actions)
        );
      }));
      msCard.appendChild(h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'milestone-100ctv' }, mHead, mBody)));
    }
    wrap.appendChild(msCard);

    // 3. 8-Layer Anti-Fraud & Exception Watch Summary (Q1-Q7 / Quarantined Duplicate Phones / Expired Holds)
    const afCard = h('div', { class: 'ops-loy-card', 'data-ops-antifraud-summary': '1' });
    const qViolations = Array.isArray(af.qViolations) ? af.qViolations : [];
    const quarantinedPhones = Array.isArray(af.quarantinedDuplicatePhones) ? af.quarantinedDuplicatePhones : [];
    const expiredHoldsCount = Math.max(0, Math.floor(Number(af.expiredHoldsCount ?? (Array.isArray(af.expiredHolds) ? af.expiredHolds.length : 0)) || 0));

    const afHead = h('div', { class: 'ops-loy-head' },
      h('div', {},
        h('h3', { class: 'ops-loy-title' }, createSvgIcon('shield'), ' Giám sát chống gian lận 8 lớp & Ngoại lệ (Q1–Q7)'),
        h('p', { class: 'ops-loy-sub', text: 'Theo dõi vi phạm Q1–Q7, hồ sơ cách ly trùng số điện thoại (DUPLICATE_PHONE_REVIEW) và mã voucher giữ quá 24 giờ.' })
      ),
      roles.canCloseSalesPayout
        ? h('button', {
          type: 'button',
          class: 'ops-loy-btn is-sm',
          'data-loy-action': 'release_expired_voucher_holds',
          text: `Giải phóng giữ mã quá 24h (${fmtNum(expiredHoldsCount)})`,
          onclick: async () => {
            try {
              const r = await invokeLoyaltyAction('release_expired_voucher_holds', { dataEnv: state.filters.dataEnv }, 'releaseExpiredVoucherHolds');
              toast(`Đã kiểm tra và giải phóng ${fmtNum(r?.releasedCount ?? 0)} giữ mã quá 24 giờ.`, 'success');
              await loadBoard();
            } catch (err) {
              toast(describeError(err), 'error');
            }
          }
        })
        : null
    );
    afCard.appendChild(afHead);

    const afKpis = h('div', { class: 'ops-loy-kpis' }, [
      ['Lớp bảo vệ máy chủ', '8 lớp'],
      ['Vi phạm Q1–Q7', fmtNum(af.qViolationCount ?? qViolations.length)],
      ['Cách ly trùng SĐT', fmtNum(af.quarantinedPhonesCount ?? quarantinedPhones.length)],
      ['Giữ mã quá 24h', fmtNum(expiredHoldsCount)],
      ['Chặn nợ điểm Q7', fmtNum(af.q7LockedCount ?? qViolations.filter((v) => v.code === 'Q7_NEGATIVE_BALANCE_REDEEM_LOCKED').length)],
      ['Trạng thái hệ thống', (qViolations.length + quarantinedPhones.length + expiredHoldsCount) > 0 ? 'Cần rà soát' : 'An toàn']
    ].map(([lbl, val]) => h('div', { class: 'ops-loy-kpi' },
      h('div', { class: 'ops-loy-kpi-label', text: lbl }),
      h('div', { class: 'ops-loy-kpi-value', text: String(val) }))));
    afCard.appendChild(afKpis);

    const layerChips = h('div', { class: 'ops-loy-chips' }, ANTI_FRAUD_8_LAYERS.map((txt) => h('span', { class: 'ops-loy-pill', text: txt })));
    afCard.appendChild(layerChips);

    if (qViolations.length || quarantinedPhones.length) {
      const exList = h('div', { class: 'ops-loy-table-wrap', style: 'margin-top:10px' });
      const exRows = [
        ...qViolations.map((v) => ({
          kind: Q1_TO_Q7_RULE_LABELS[v.code] || v.code || 'Q1–Q7',
          ref: v.entityId || v.orderCode || v.ctvId || '—',
          detail: v.message || v.reason || 'Đã chặn tự động tại máy chủ'
        })),
        ...quarantinedPhones.map((q) => ({
          kind: 'DUPLICATE_PHONE_REVIEW',
          ref: q.phone || q.normalizedPhone || '—',
          detail: `Cách ly ${fmtNum(q.profileCount || (q.profileIds?.length || 2))} hồ sơ trùng SĐT — không tự gộp`
        }))
      ];
      const eHead = h('thead', {}, h('tr', {}, ['Loại cảnh báo', 'Đối tượng / SĐT', 'Chi tiết xử lý'].map((t) => h('th', { text: t }))));
      const eBody = h('tbody', {}, exRows.map((er) => h('tr', {},
        td('Loại cảnh báo', h('span', { class: 'ops-loy-pill is-bad', text: er.kind })),
        td('Đối tượng / SĐT', h('span', { class: 'ops-loy-mono', text: er.ref })),
        td('Chi tiết xử lý', er.detail)
      )));
      exList.appendChild(h('table', { class: 'ops-loy-table', 'data-loy-table': 'antifraud-exceptions' }, eHead, eBody));
      afCard.appendChild(exList);
    } else {
      afCard.appendChild(h('p', { class: 'ops-loy-perm', text: 'Hiện chưa ghi nhận vi phạm Q1–Q7 hay hồ sơ cách ly trùng số điện thoại cần xử lý.' }));
    }
    wrap.appendChild(afCard);
    return wrap;
  }

  function renderOffersAndDealHotPanel(board) {
    const roles = resolveOpsRoles(board);
    const canEdit = roles.canEditOffers;
    const nowMs = typeof ctx.nowMs === 'number' ? ctx.nowMs : Date.now();
    const wrap = h('div', { class: 'ops-loy-page', 'data-ops-offers-editor': '1' });

    const offersHelpBtn = h('button', {
      type: 'button',
      class: 'ops-loy-btn is-sm',
      'data-ops-offer-help-btn': '1',
      'aria-label': 'Hướng dẫn quy định ưu đãi CTV',
      'aria-expanded': 'false',
      text: '?'
    });
    const offersHelpPop = h('div', {
      class: 'ops-loy-banner',
      'data-ops-offer-help-popover': '1',
      role: 'region',
      hidden: true
    });
    const offersHelpCopy = h('div', { 'data-offer-help-copy': '1', text: SALES_OFFER_HELP_TEXT_MUC_E });
    const offersRulesDetail = h('div', {
      class: 'ops-loy-muted',
      'data-loyalty-rules-inline-detail': '1',
      hidden: true,
      text: 'Quy chế điểm & hạng: Đơn Web tích 5–7 điểm/đêm theo hạng, ngoài Web 1 điểm/đêm; 1 điểm = 1.000đ. Đơn đã xác nhận bị hủy chuyển voucher sang Chờ duyệt hoàn/thu hồi (Founder/Lan Anh xử lý, không hoàn tiền mặt).'
    });
    const offersRulesLink = h('button', {
      type: 'button',
      class: 'ops-loy-btn is-sm',
      'data-loyalty-rules-link': '1',
      style: 'margin-top:6px',
      text: LOYALTY_RULES_LINK_LABEL,
      onclick: () => { offersRulesDetail.hidden = !offersRulesDetail.hidden; }
    });
    offersHelpPop.append(offersHelpCopy, offersRulesLink, offersRulesDetail);
    offersHelpBtn.addEventListener('click', () => {
      const nextOpen = offersHelpPop.hidden;
      offersHelpPop.hidden = !nextOpen;
      offersHelpBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });

    wrap.appendChild(h('div', { class: 'ops-loy-banner', ...(canEdit ? {} : { 'data-offers-readonly': '1' }) },
      h('div', { class: 'ops-loy-head' },
        h('div', {},
          h('strong', { text: canEdit ? 'Admin > Kho ưu đãi & 3 Mẫu Deal Hot (Cấu hình động — mặc định TẮT 100%) · ' : 'Chương trình ưu đãi & Kho voucher CTV (Chế độ chỉ đọc — Tư vấn CTV) · ' }),
          h('span', { class: 'ops-loy-pill is-warn', text: canEdit ? 'Không hồi tố voucher thật đã phát' : 'Chỉ xem — Chỉ Founder/Admin được chỉnh sửa' })
        ),
        offersHelpBtn
      ),
      h('div', {
        class: 'ops-loy-muted',
        text: canEdit
          ? 'Chỉnh sửa tiêu đề, banner Desktop/Mobile, giá trị, điều kiện, phạm vi, hạn dùng, quỹ suất, ngân sách không cần sửa code. Chi phí hạch toán vào Chi phí Marketing.'
          : 'Bạn đang xem danh sách chương trình ưu đãi / voucher đã công bố ở chế độ chỉ đọc để tư vấn CTV.'
      })
    ));
    wrap.appendChild(offersHelpPop);

    const makeInput = (type, value, attrs = {}, onChange) => {
      const inp = h('input', { class: 'ops-loy-input', type, value: value ?? '', disabled: !canEdit, ...attrs });
      if (typeof onChange === 'function') {
        inp.addEventListener('input', () => onChange(type === 'number' ? Math.max(0, Math.round(Number(inp.value || 0))) : inp.value));
      }
      return inp;
    };

    // 1. Voucher Chào mừng 200.000đ
    const wCamp = state.voucherCampaigns.WELCOME;
    const wToggle = h('input', { type: 'checkbox', disabled: !canEdit, 'data-campaign-enabled': 'WELCOME' });
    wToggle.checked = wCamp.enabled === true;
    wToggle.addEventListener('change', () => { wCamp.enabled = wToggle.checked; });
    const wScope = h('select', { class: 'ops-loy-select', disabled: !canEdit, 'data-campaign-scope': 'WELCOME' },
      h('option', { value: 'COMMIT_VOUCHER_ONLY', text: 'Chỉ Quỹ Commit / Voucher (COMMIT_VOUCHER_ONLY)' }),
      h('option', { value: 'ALL_SYSTEM', text: 'Toàn hệ thống (ALL_SYSTEM)' }));
    wScope.value = wCamp.productScope || 'COMMIT_VOUCHER_ONLY';
    wScope.addEventListener('change', () => { wCamp.productScope = wScope.value; });
    const wCond = h('textarea', { class: 'ops-loy-textarea', disabled: !canEdit, 'data-campaign-conditions': 'WELCOME' });
    wCond.value = String(wCamp.conditions || '');
    wCond.addEventListener('input', () => { wCamp.conditions = wCond.value; });

    const wSaveBtn = h('button', {
      type: 'button',
      class: 'ops-loy-btn is-primary',
      disabled: !canEdit,
      'data-campaign-save': 'WELCOME',
      text: 'Lưu Voucher Chào mừng',
      onclick: async () => {
        try {
          await invokeLoyaltyAction('save_voucher_campaign', {
            campaign: { ...wCamp, sourceType: 'WELCOME', expenseGroup: 'MARKETING_EXPENSE', noRetroactiveExistingVouchers: true },
            dataEnv: state.filters.dataEnv
          }, 'saveVoucherCampaign');
          toast('Đã lưu cấu hình Voucher Chào mừng 200.000đ (không hồi tố voucher thật đã phát).', 'success');
        } catch (err) {
          toast(describeError(err), 'error');
        }
      }
    });

    wrap.appendChild(h('div', { class: 'ops-loy-card', 'data-campaign-editor': 'WELCOME' },
      h('div', { class: 'ops-loy-head' },
        h('div', {},
          h('h3', { class: 'ops-loy-title', text: '1. Voucher Chào mừng 200.000đ' }),
          h('p', { class: 'ops-loy-sub', text: 'Mặc định: Tắt · 60 ngày · 100 suất · Ngân sách 20.000.000đ · Quỹ Commit / Voucher · Không hồi tố voucher thật đã phát.' })
        ),
        h('label', { class: 'ops-loy-check' }, wToggle, 'Bật chương trình')
      ),
      h('div', { class: 'ops-loy-filters' },
        fieldBlock('Tiêu đề', makeInput('text', wCamp.title, { 'data-campaign-title': 'WELCOME' }, (v) => { wCamp.title = v; })),
        fieldBlock('Giá trị (VNĐ)', makeInput('number', String(wCamp.valueVnd ?? 200000), { 'data-campaign-value': 'WELCOME' }, (v) => { wCamp.valueVnd = v; })),
        fieldBlock('Hạn dùng (ngày)', makeInput('number', String(wCamp.expiryDays ?? 60), { 'data-campaign-expiry': 'WELCOME' }, (v) => { wCamp.expiryDays = v; })),
        fieldBlock('Số suất tối đa', makeInput('number', String(wCamp.maxRedemptions ?? 100), { 'data-campaign-quota': 'WELCOME' }, (v) => { wCamp.maxRedemptions = v; })),
        fieldBlock('Ngân sách (VNĐ)', makeInput('number', String(wCamp.budgetVnd ?? 20000000), { 'data-campaign-budget': 'WELCOME' }, (v) => { wCamp.budgetVnd = v; })),
        fieldBlock('Phạm vi sản phẩm', wScope),
        fieldBlock('Banner Desktop URL', makeInput('text', wCamp.bannerDesktopUrl || '', { 'data-campaign-banner-desktop': 'WELCOME' }, (v) => { wCamp.bannerDesktopUrl = v; })),
        fieldBlock('Banner Mobile URL', makeInput('text', wCamp.bannerMobileUrl || '', { 'data-campaign-banner-mobile': 'WELCOME' }, (v) => { wCamp.bannerMobileUrl = v; }))
      ),
      fieldBlock('Điều kiện áp dụng', wCond),
      h('div', { class: 'ops-loy-chips' }, canEdit ? wSaveBtn : null, h('span', { class: 'ops-loy-muted', text: 'Không hồi tố voucher thật đã phát · Hạch toán Chi phí Marketing' }))
    ));

    // 2. Voucher Đổi điểm
    const rCamp = state.voucherCampaigns.POINT_REDEEM;
    const rToggle = h('input', { type: 'checkbox', disabled: !canEdit, 'data-campaign-enabled': 'POINT_REDEEM' });
    rToggle.checked = rCamp.enabled === true;
    rToggle.addEventListener('change', () => { rCamp.enabled = rToggle.checked; });
    const rScope = h('select', { class: 'ops-loy-select', disabled: !canEdit, 'data-campaign-scope': 'POINT_REDEEM' },
      h('option', { value: 'ALL_SYSTEM', text: 'Toàn hệ thống (ALL_SYSTEM)' }),
      h('option', { value: 'COMMIT_VOUCHER_ONLY', text: 'Chỉ Quỹ Commit / Voucher (COMMIT_VOUCHER_ONLY)' }));
    rScope.value = rCamp.productScope || 'ALL_SYSTEM';
    rScope.addEventListener('change', () => { rCamp.productScope = rScope.value; });

    const rTiersGrid = h('div', { class: 'ops-loy-filters', 'data-redeem-tiers-grid': '1' },
      (rCamp.tiers || []).map((tObj, idx) => h('div', { class: 'ops-loy-tier-row', 'data-redeem-tier-row': String(idx) },
        h('strong', { text: `Mốc ${idx + 1}: ${tObj.points} điểm = ${fmtVndDot(tObj.valueVnd)}` }),
        fieldBlock('Điểm đổi', makeInput('number', String(tObj.points), { 'data-redeem-tier-points': String(idx) }, (v) => { tObj.points = Math.max(1, v); })),
        fieldBlock('Giá trị VNĐ', makeInput('number', String(tObj.valueVnd), { 'data-redeem-tier-vnd': String(idx) }, (v) => { tObj.valueVnd = v; }))
      )));

    const rSaveBtn = h('button', {
      type: 'button',
      class: 'ops-loy-btn is-primary',
      disabled: !canEdit,
      'data-campaign-save': 'POINT_REDEEM',
      text: 'Lưu Voucher Đổi điểm',
      onclick: async () => {
        try {
          await invokeLoyaltyAction('save_voucher_campaign', {
            campaign: { ...rCamp, sourceType: 'POINT_REDEEM', expenseGroup: 'MARKETING_EXPENSE', noRetroactiveExistingVouchers: true },
            dataEnv: state.filters.dataEnv
          }, 'saveVoucherCampaign');
          toast('Đã lưu cấu hình Voucher Đổi điểm (không hồi tố voucher thật đã phát).', 'success');
        } catch (err) {
          toast(describeError(err), 'error');
        }
      }
    });

    wrap.appendChild(h('div', { class: 'ops-loy-card', 'data-campaign-editor': 'POINT_REDEEM' },
      h('div', { class: 'ops-loy-head' },
        h('div', {},
          h('h3', { class: 'ops-loy-title', text: '2. Voucher Đổi điểm (50/100/150/200 điểm = 50k/100k/150k/200k)' }),
          h('p', { class: 'ops-loy-sub', text: 'Mặc định: Tắt · 180 ngày · Toàn hệ thống · Giữ mã 24 giờ · Ngân sách riêng · Không hồi tố voucher thật đã phát.' })
        ),
        h('label', { class: 'ops-loy-check' }, rToggle, 'Bật chương trình')
      ),
      h('div', { class: 'ops-loy-filters' },
        fieldBlock('Tiêu đề', makeInput('text', rCamp.title, { 'data-campaign-title': 'POINT_REDEEM' }, (v) => { rCamp.title = v; })),
        fieldBlock('Hạn dùng (ngày)', makeInput('number', String(rCamp.expiryDays ?? 180), { 'data-campaign-expiry': 'POINT_REDEEM' }, (v) => { rCamp.expiryDays = v; })),
        fieldBlock('Giữ mã (giờ)', makeInput('number', String(rCamp.holdHours ?? 24), { 'data-campaign-hold-hours': 'POINT_REDEEM' }, (v) => { rCamp.holdHours = v; })),
        fieldBlock('Ngân sách riêng (VNĐ)', makeInput('number', String(rCamp.budgetVnd ?? 0), { 'data-campaign-budget': 'POINT_REDEEM' }, (v) => { rCamp.budgetVnd = v; })),
        fieldBlock('Phạm vi sản phẩm', rScope),
        fieldBlock('Banner Desktop URL', makeInput('text', rCamp.bannerDesktopUrl || '', { 'data-campaign-banner-desktop': 'POINT_REDEEM' }, (v) => { rCamp.bannerDesktopUrl = v; })),
        fieldBlock('Banner Mobile URL', makeInput('text', rCamp.bannerMobileUrl || '', { 'data-campaign-banner-mobile': 'POINT_REDEEM' }, (v) => { rCamp.bannerMobileUrl = v; }))
      ),
      rTiersGrid,
      h('div', { class: 'ops-loy-chips' }, canEdit ? rSaveBtn : null, h('span', { class: 'ops-loy-muted', text: 'Khóa đổi khi CTV đang nợ điểm (Q7) · Ngân sách tách biệt' }))
    ));

    // 3. Ba mẫu Deal Hot (mặc định TẮT + Pre-Publish Validator warning)
    const dealsSection = h('div', { class: 'ops-loy-card', 'data-deal-hot-editor': '1' },
      h('h3', { class: 'ops-loy-title', text: '3. Ba mẫu Deal Hot (Tất cả mặc định TẮT)' }),
      h('p', { class: 'ops-loy-sub', text: 'Deal Hot tuần này · Deal cuối tuần T6 09:00–CN giờ VN · Flash Deal. Pre-Publish Validator tự cảnh báo sản phẩm hết hạn giá trước khi bật.' })
    );

    for (const prog of state.dealPrograms) {
      const check = validateDealHotPrePublishClient(prog, nowMs);
      const dToggle = h('input', { type: 'checkbox', disabled: !canEdit, 'data-deal-enabled': prog.id });
      dToggle.checked = prog.enabled === true;
      dToggle.addEventListener('change', () => {
        const recheck = validateDealHotPrePublishClient(prog, nowMs);
        if (dToggle.checked && !recheck.ok) {
          prog.enabled = false;
          dToggle.checked = false;
          toast(`Chặn bật "${prog.title}": có ${recheck.warnings.length} sản phẩm đã hết hạn giá.`, 'error');
          render();
          return;
        }
        prog.enabled = dToggle.checked;
      });
      const schedSel = h('select', { class: 'ops-loy-select', disabled: !canEdit, 'data-deal-schedule': prog.id },
        h('option', { value: 'weekly', text: 'Hàng tuần (Deal Hot tuần này)' }),
        h('option', { value: 'weekend_fri9_sun', text: 'Cuối tuần T6 09:00–CN giờ VN' }),
        h('option', { value: 'fixed_window', text: 'Khung giờ cố định (Flash Deal)' }));
      schedSel.value = prog.scheduleType || 'weekly';
      schedSel.addEventListener('change', () => { prog.scheduleType = schedSel.value; });

      const warnNode = !check.ok
        ? h('div', { class: 'ops-loy-banner is-error', role: 'alert', 'data-deal-prepublish-warning': prog.id },
          h('strong', {}, createSvgIcon('warn'), ` Cảnh báo trước khi bật (${check.warnings.length} sản phẩm hết hạn giá tính đến ${check.todayVn}): `),
          h('div', { text: check.warnings.map((w) => w.message).join(' | ') }))
        : null;

      const dSaveBtn = h('button', {
        type: 'button',
        class: 'ops-loy-btn is-sm is-primary',
        disabled: !canEdit,
        'data-deal-save': prog.id,
        text: `Lưu ${prog.title}`,
        onclick: async () => {
          const pre = validateDealHotPrePublishClient(prog, nowMs);
          if (prog.enabled && !pre.ok) {
            toast(`Chặn bật "${prog.title}": ${pre.warnings[0].message}`, 'error');
            render();
            return;
          }
          try {
            if (typeof client?.saveDealPrograms === 'function') {
              await client.saveDealPrograms({ dealPrograms: state.dealPrograms, program: prog });
            } else if (typeof client?._request === 'function') {
              await client._request('/api/voucher-catalog', { method: 'POST', body: { action: 'save_deal_programs', dealPrograms: state.dealPrograms } });
            }
            toast(`Đã lưu mẫu Deal Hot "${prog.title}".`, 'success');
          } catch (err) {
            toast(describeError(err), 'error');
          }
        }
      });

      const prodItems = Array.isArray(prog.products) ? prog.products : [];
      const prodNode = prodItems.length
        ? h('div', { class: 'ops-loy-chips', 'data-deal-products': prog.id }, prodItems.map((pr) => {
          const exp = String(pr.rateValidTo || pr.validTo || '').slice(0, 10);
          const isExp = /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < check.todayVn;
          return h('span', { class: `ops-loy-pill ${isExp ? 'is-bad' : 'is-ok'}`, text: `${pr.title || pr.hotelName || pr.id} · Hạn giá: ${exp || '—'} · Còn ${fmtNum(pr.remainingQuota ?? 0)} suất` });
        }))
        : h('p', { class: 'ops-loy-muted', text: 'Chưa gắn sản phẩm.' });

      dealsSection.appendChild(h('div', { class: 'ops-loy-tier-row', 'data-deal-hot-card': prog.id, style: 'margin-top:10px' },
        h('div', { class: 'ops-loy-head' },
          h('strong', { text: `${prog.title} (${prog.templateKey})` }),
          h('label', { class: 'ops-loy-check' }, dToggle, 'Bật mẫu Deal Hot (mặc định Tắt)')
        ),
        warnNode,
        h('div', { class: 'ops-loy-filters' },
          fieldBlock('Tiêu đề', makeInput('text', prog.title, { 'data-deal-title': prog.id }, (v) => { prog.title = v; })),
          fieldBlock('Lịch chạy (giờ VN)', schedSel),
          fieldBlock('Banner Desktop URL', makeInput('text', prog.bannerDesktopUrl || '', { 'data-deal-banner-desktop': prog.id }, (v) => { prog.bannerDesktopUrl = v; })),
          fieldBlock('Banner Mobile URL', makeInput('text', prog.bannerMobileUrl || '', { 'data-deal-banner-mobile': prog.id }, (v) => { prog.bannerMobileUrl = v; })),
          fieldBlock('Quỹ suất', makeInput('number', String(prog.maxQuota ?? 0), { 'data-deal-quota': prog.id }, (v) => { prog.maxQuota = v; })),
          fieldBlock('Ngân sách (VNĐ)', makeInput('number', String(prog.budgetVnd ?? 0), { 'data-deal-budget': prog.id }, (v) => { prog.budgetVnd = v; }))
        ),
        prodNode,
        canEdit ? h('div', { class: 'ops-loy-chips' }, dSaveBtn) : null
      ));
    }

    wrap.appendChild(dealsSection);
    return wrap;
  }

  function permissionNote(board) {
    const p = board?.permissions || {};
    const parts = [];
    parts.push(p.canReassignPreLock ? 'Gắn ID CTV: được phép khi đơn chưa chốt.' : 'Gắn ID CTV: không có quyền.');
    parts.push(p.canReassignPostLock ? 'Đổi ID sau chốt: được phép (Founder/Admin).' : 'Đổi ID sau chốt: chỉ Founder/Admin.');
    parts.push(p.canPropose ? 'Đề xuất điều chỉnh: được phép.' : 'Đề xuất điều chỉnh: dành cho Quản lý chi nhánh và Founder/Admin.');
    parts.push(p.canApprove ? 'Duyệt điều chỉnh cuối: được phép.' : 'Duyệt điều chỉnh cuối: chỉ Founder/Admin.');
    return parts.join(' ');
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';
    const board = state.board;
    const roles = resolveOpsRoles(board);
    const role = board?.actorRoleLabel || '';
    const scopeText = SCOPE_TEXT[board?.scope] || '';

    const drainBtn = roles.canMaturePending
      ? h('button', { type: 'button', class: 'ops-loy-btn', 'data-loy-action': 'drain', text: 'Chốt điểm đến hạn', onclick: runDrain })
      : null;
    const refreshBtn = h('button', { type: 'button', class: 'ops-loy-btn is-primary', text: state.loading ? 'Đang tải...' : 'Làm mới', disabled: state.loading });
    refreshBtn.addEventListener('click', () => loadBoard());

    const livePillSlot = h('span', { class: 'ops-loy-live-pill-slot', 'data-ops-live-pill-slot': '1' });
    if (typeof ctx.renderLiveStatusPill === 'function') {
      const initialPill = ctx.renderLiveStatusPill({ alignRight: false });
      if (initialPill) livePillSlot.appendChild(initialPill);
    }

    root.appendChild(h('div', { class: 'ops-loy-head' },
      h('div', {},
        h('div', { class: 'ops-loy-title-row' },
          h('h2', { class: 'ops-loy-title', text: 'Điểm & Hạng CTV' }),
          livePillSlot),
        h('p', { class: 'ops-loy-sub', text: `${role ? `Vai trò: ${role}. ` : ''}${scopeText} Điểm chỉ cộng sau check-out và đối soát thu đủ 100% (điểm chờ chuyển sang khả dụng tự động).` })),
      h('div', { class: 'ops-loy-actions' }, drainBtn, refreshBtn)));

    if (state.filters.dataEnv === 'pilot') {
      root.appendChild(h('div', { class: 'ops-loy-banner is-pilot', text: 'Đang xem dữ liệu Pilot: điểm được cô lập hoàn toàn (tiền tố pilot__), không ảnh hưởng điểm chạy thật.' }));
    }
    const pendingRefundCount = collectPendingVoucherRefundItems(board).length;
    if (pendingRefundCount > 0 && state.tab === 'ctv') {
      root.appendChild(h('div', { class: 'ops-loy-banner is-pilot', 'data-ops-pending-refund-notice': '1' },
        h('span', { class: 'ops-loy-pill is-warn', 'data-voucher-refund-status': 'PENDING_REFUND_REVIEW', text: 'Chờ duyệt hoàn/thu hồi' }),
        ` Có ${fmtNum(pendingRefundCount)} voucher/điểm của đơn hủy cần xem xét hoàn hoặc thu hồi. `,
        h('button', {
          type: 'button',
          class: 'ops-loy-btn is-sm',
          text: 'Mở danh sách xử lý',
          onclick: () => { state.tab = 'orders'; render(); }
        })
      ));
    }
    if (state.error) root.appendChild(h('div', { class: 'ops-loy-banner is-error', role: 'alert', text: state.error }));

    root.appendChild(renderKpis(board));
    root.appendChild(renderFilters(board));

    const tabs = roles.isSales
      ? [
          ['ctv', 'Bảng điểm CTV'],
          ['orders', 'Lịch sử theo đơn'],
          ['offers', 'Kho ưu đãi & Deal Hot']
        ]
      : [
          ['ctv', 'Bảng điểm CTV'],
          ['sales_points', 'Điểm thưởng Sales'],
          ['orders', 'Lịch sử theo đơn'],
          ['proposals', 'Đề xuất điều chỉnh'],
          ['offers', 'Kho ưu đãi & Deal Hot'],
          ['config', 'Cấu hình hạng']
        ];
    const allowedTabKeys = new Set(tabs.map(([k]) => k));
    if (!allowedTabKeys.has(state.tab)) state.tab = 'ctv';

    root.appendChild(h('div', { class: 'ops-loy-tabs', role: 'tablist' }, tabs.map(([key, label]) => {
      const b = h('button', { type: 'button', role: 'tab', 'data-loy-tab': key, class: `ops-loy-tab${state.tab === key ? ' is-active' : ''}`, 'aria-selected': String(state.tab === key), text: label });
      b.addEventListener('click', () => { state.tab = key; render(); });
      return b;
    })));

    let panel;
    if (state.loading && !board) panel = h('div', { class: 'ops-loy-empty', text: 'Đang tải dữ liệu Điểm & Hạng...' });
    else if (!board) panel = h('div', { class: 'ops-loy-empty', text: 'Chưa có dữ liệu.' });
    else if (state.tab === 'sales_points') panel = renderSalesPointsPayoutPanel(board);
    else if (state.tab === 'orders') panel = h('div', { class: 'ops-loy-card' }, renderOrderTable(board));
    else if (state.tab === 'proposals') panel = h('div', { class: 'ops-loy-card' }, renderProposalTable(board));
    else if (state.tab === 'offers') panel = renderOffersAndDealHotPanel(board);
    else if (state.tab === 'config') panel = renderConfigPanel(board);
    else panel = h('div', { class: 'ops-loy-card' }, renderCtvTable(board));
    root.appendChild(panel);
    if (board) root.appendChild(h('p', { class: 'ops-loy-perm', text: permissionNote(board) }));
    if (board?.truncated?.ctvs || board?.truncated?.orders) {
      root.appendChild(h('p', { class: 'ops-loy-perm', text: 'Danh sách đã được rút gọn ở 200 dòng đầu. Hãy dùng bộ lọc để thu hẹp kết quả.' }));
    }
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
  }

  render();
  await loadBoard();

  return {
    destroy() {
      destroyed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      closeModal();
      doc.removeEventListener('keydown', onKeyDown);
    }
  };
}

export const mountOpsLoyaltyView = renderOpsLoyaltyView;
