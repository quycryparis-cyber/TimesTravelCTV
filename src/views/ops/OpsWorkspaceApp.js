/**
 * Times Travel CTV v6.8.5 — Lazy Full-Screen Workspace Shell (src/views/ops/OpsWorkspaceApp.js)
 * Implements OpsUiContract (OPS_UI_CONTRACT_VER = '1.2'):
 * - Auto-injects all stylesheets from OPS_STYLESHEET_URLS (idempotent, zero duplicate)
 * - Mounts #tt-ops-root full-screen overlay in the same tab/session; "Ve Cong CTV" restores 100% portal state
 * - Uniform 5-item primary nav on BOTH Desktop & Mobile (keeping exactly 1 "Tai chinh" button on Mobile <= 768px):
 *     Dashboard -> Nha cung cap -> Don hang -> Them don -> Tai chinh
 * - Topbar Notification Bell (inline SVG, zero emoji) synced 2-way via tt-ops-notifications-sync with CTV Portal Bell
 * - Topbar "Quan ly" menu grouping Chi tieu KPI, Cai dat & Go-Live, and Nhan vien (RBAC-gated; Nhan vien in DOM only when canViewStaff === true)
 * - Route 'finance' opens OpsFinanceHubView.js (Mau 1) with safe 5-item fallback (Thu/Chi, Cong no, Hoa don, Hoa hong, Bao cao)
 * - Pilot Persona Switcher (X-TT-Pilot-Persona) strictly shown ONLY on Pilot for SuperAdmin (Founder / Ke toan / Quan ly / Sales / CTV)
 * - Preserves legacy alias 'settings' -> 'go-live' & { destroy } cleanup hooks
 * - Zero Emoji Unicode, Zero external CDN
 */
import {
  OpsClient,
  OPS_STYLESHEET_URLS,
  OPS_UI_CONTRACT_VER,
  OPS_UI_EVENTS,
  getPilotPersona,
  setPilotPersona,
  getPilotTestMode,
  setPilotTestMode,
  resolveHotelRoomTypeOptions
} from '../../utils/OpsClient.js';
import { isTaxAccountantActorUi } from '../../utils/OpsVatShared.js';
import { resolveScreenGuide } from '../../utils/OpsWorkspaceGuideData.js';
import { renderOpsQuickOrderView } from './OpsQuickOrderView.js';
import { renderOpsDetailedOrderView } from './OpsDetailedOrderView.js';
import { renderOpsEmailPreviewView } from './OpsEmailPreviewView.js';
import { renderOpsOrderDetailView } from './OpsOrderDetailView.js';
import {
  registerPwaDraftProvider,
  setPwaDraftContextGetter,
  peekRestorablePwaSnapshot,
  consumeRestorablePwaSnapshot,
  clearPwaDraftsForScope,
  clearAllPwaDraftsOnLogout,
  saveKlvPendingTargetMirror,
  sanitizeDraftData
} from '../../utils/PwaDraftBridge.js';
import {
  initOpsTetTheme,
  getOpsTetState,
  toggleTetAnimationPaused,
  toggleTetThemeEnabled,
  buildTetWelcomeBannerMarkup,
  buildTetCornerBlossomSvg
} from '../../utils/OpsTetTheme.js';

export { OPS_UI_CONTRACT_VER };

export function resolveTetThemeConfigEnabled(bootstrapData) {
  const cfg = bootstrapData?.config;
  if (cfg && typeof cfg === 'object' && cfg.tet2027ThemeEnabled === false) {
    return false;
  }
  return true;
}

export const OPS_NOTIF_POLL_ACTIVE_MS = 15000;
export const OPS_NOTIF_POLL_IDLE_MS = 60000;
export const OPS_NOTIF_IDLE_THRESHOLD_MS = 120000;
const OPS_KLV_PENDING_TARGET_KEY = 'tt_klv_pending_target_v1';
const OPS_PUSH_BOUND_UID_KEY = 'tt_push_bound_uid_v1';
const OPS_IOS_PUSH_GUIDE_VI = 'Trên iPhone/iPad (bắt buộc iOS 16.4+), KHÔNG bấm bật trong Zalo hay tab Safari. Mở ctv.timestravel.vn bằng Safari -> Chia sẻ -> Thêm vào MH chính -> mở App Times CTV từ màn hình chính rồi vào Quản lý -> Thông báo điện thoại để bật.';

const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
const IT_ADMIN_EMAILS = Object.freeze(['book.timestravel@gmail.com', 'quycryparis@gmail.com']);
const PILOT_ENV_STORAGE_KEY = 'tt_ops_pilot_env';
const OPS_LIVE_PILL_STYLE_ID = 'tt-ops-live-pill-style-v6104';

const OPS_LIVE_PILL_CSS = `
.ops-live-pill-fallback-bar,
[data-ops-live-pill-slot="1"],
.ops-live-pill-wrap {
  display: none !important;
}
.ops-live-pill-fallback-bar[hidden] { display: none !important; }
.ops-live-pill-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 11px; border-radius: 999px;
  border: 1px solid #A7F3D0; background: #ECFDF5; color: #065F46;
  font-family: inherit; font-size: 12px; font-weight: 700; letter-spacing: 0.02em;
  cursor: pointer; white-space: nowrap; line-height: 1;
}
.ops-live-pill-btn:hover { background: #D1FAE5; }
.ops-live-pill-dot {
  width: 7px; height: 7px; border-radius: 999px; background: #10B981; flex-shrink: 0;
}
.ops-live-pill-chevron {
  width: 12px; height: 12px; flex-shrink: 0; transition: transform 0.15s ease;
}
.ops-live-pill-btn[aria-expanded="true"] .ops-live-pill-chevron { transform: rotate(180deg); }
.ops-live-pill-pop {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 95;
  width: min(320px, calc(100vw - 28px)); padding: 12px 14px;
  background: #FFFFFF; border: 1px solid #D1FAE5; border-radius: 12px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
  color: #1E293B; font-size: 12.5px; line-height: 1.48; text-align: left;
}
.ops-live-pill-pop.is-align-right { left: auto; right: 0; }
.ops-live-pill-pop[hidden] { display: none !important; }
.ops-live-pill-pop-title {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 11.5px; font-weight: 700; color: #065F46;
  background: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 999px;
  padding: 3px 9px; margin-bottom: 8px;
}
.ops-live-pill-pop-desc { margin: 0; color: #334155; font-size: 12.5px; }
.ops-noti-tag.is-disbursement {
  background: #E8F5EE;
  color: #14533C;
  border: 1px solid #C2E5D3;
}
.ops-noti-action-cue {
  margin-left: auto;
  color: #9E2A3B;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
`;

function ensureOpsLivePillStyles(doc) {
  if (!doc || !doc.head || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById(OPS_LIVE_PILL_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = OPS_LIVE_PILL_STYLE_ID;
  st.textContent = OPS_LIVE_PILL_CSS;
  doc.head.appendChild(st);
}

/**
 * T24-M06 [6.1 A]: Compact LIVE status pill is strictly visible ONLY to real Founder / SuperAdmin / IT.
 * Hidden from DOM (0 nodes) for Sales, Accountants, Managers, Product, or any non-Founder Pilot persona.
 */
export function canSeeLiveStatusPill(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona && persona !== 'founder') return false;
  const accSub = resolveUiAccountingSubrole(actor);
  if (accSub) return false;
  if (actor.isSuperAdmin === true) return true;
  const email = String(actor.email || '').trim().toLowerCase();
  if (email && IT_ADMIN_EMAILS.includes(email)) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return role === 'super_admin' || role === 'founder' || role === 'it' || role === 'admin_it';
}

export function resolvePre2027LiveSoftLaunchInfo(bootstrapData) {
  const cfg = bootstrapData?.config || {};
  const env = String(cfg.activeDataEnv || 'pilot').toLowerCase();
  const gmailMode = String(cfg.gmailSendMode || 'preview_only').toLowerCase();
  const accountingStart = String(cfg.liveAccountingStartDate || '2027-01-01').slice(0, 10);
  const vnTodayIso = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const isPre2027LiveSoftLaunch = (
    env === 'live'
    && gmailMode === 'live'
    && /^\d{4}-\d{2}-\d{2}$/.test(accountingStart)
    && vnTodayIso < accountingStart
  );
  return { env, gmailMode, accountingStart, isPre2027LiveSoftLaunch };
}

// v6.11.78 Rev 2: Globally suppress LIVE status pill across all KLV Desktop & Mobile views
// (Live mode & Quản lý -> Cài đặt & Go-Live remain 100% intact).
export function renderOpsLiveStatusPill() {
  return null;
}

function persistOpsPilotEnvFlag(env) {
  const cleanEnv = String(env || '').trim().toLowerCase();
  try {
    if (globalThis?.sessionStorage) {
      if (cleanEnv === 'pilot') globalThis.sessionStorage.setItem(PILOT_ENV_STORAGE_KEY, 'pilot');
      else globalThis.sessionStorage.removeItem(PILOT_ENV_STORAGE_KEY);
    }
  } catch (_) {}
  try {
    if (cleanEnv) globalThis.__TT_ACTIVE_OPS_DATA_ENV__ = cleanEnv;
  } catch (_) {}
}

async function createIsolatedPilotSampleRequest(env, client) {
  if (String(env || '').trim().toLowerCase() !== 'pilot') {
    return { ok: false, blocked: true, error: 'PILOT_ONLY_BLOCKED', message: 'Chức năng Tạo yêu cầu mẫu (TEST) bị chặn trên Live.' };
  }
  if (!client || typeof client.createPilotSampleRequest !== 'function') {
    return { ok: false, error: 'PILOT_API_UNAVAILABLE', message: 'Chưa kết nối API Tạo yêu cầu mẫu (TEST).' };
  }
  try {
    const res = await client.createPilotSampleRequest({
      hotelName: '[TEST] Khách sạn mẫu Pilot',
      guestRepName: 'Khách TEST Pilot',
      requestKind: 'CONFIRM_BOOKING',
      summary: '[TEST · CTV Pilot] Yêu cầu mẫu kiểm thử trên Pilot (không chạm quỹ hay dữ liệu Live).',
      isPilotTest: true
    });
    const requestId = String(
      res?.requestId
      || res?.id
      || res?.request?.requestId
      || res?.request?.id
      || res?.record?.requestId
      || res?.record?.requestCode
      || ''
    ).trim();
    if (!res?.ok || !requestId) {
      return {
        ok: false,
        error: res?.error || 'MISSING_SERVER_REQUEST_ID',
        message: res?.message || 'Máy chủ không trả về mã yêu cầu Pilot hợp lệ.'
      };
    }
    const record = {
      ...(res?.request && typeof res.request === 'object' ? res.request : {}),
      ...(res?.record && typeof res.record === 'object' ? res.record : {}),
      requestId,
      requestCode: String(res?.requestCode || res?.request?.requestCode || requestId).trim(),
      label: 'TEST',
      dataEnv: 'pilot',
      isPilotTest: true,
      persona: 'ctv',
      createdAt: String(res?.createdAt || res?.request?.createdAt || new Date().toISOString())
    };
    try {
      if (globalThis?.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
        globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-pilot-sample-request-created', { detail: record }));
      }
    } catch (_) {}
    return { ok: true, requestId, record };
  } catch (err) {
    return {
      ok: false,
      error: err?.code || 'PILOT_SAMPLE_CREATE_FAILED',
      message: err?.message || 'Không thể tạo yêu cầu mẫu (TEST) trên máy chủ.'
    };
  }
}

export const PRIMARY_NAV_SPECS = Object.freeze([
  { route: 'dashboard', label: 'Dashboard', mobileLabel: 'Dashboard', icon: 'dashboard' },
  { route: 'suppliers', label: 'Nhà cung cấp', mobileLabel: 'NCC', icon: 'suppliers' },
  { route: 'orders', label: 'Đơn hàng', mobileLabel: 'Đơn hàng', icon: 'orders' },
  { route: 'quick-order', label: 'Tạo nhanh', mobileLabel: 'Tạo nhanh', icon: 'quick-order', extraClass: 'is-add' },
  { route: 'finance', label: 'Tài chính', mobileLabel: 'Tài chính', icon: 'finance' }
]);

// v6.11.51 (Thẻ 33 — M05): Dedicated 3-item primary navigation for Tax Accountant (Desktop & Mobile)
// Keeps PRIMARY_NAV_SPECS untouched (length === 5) for all other roles and backward-compatible tests.
export const TAX_ACCOUNTANT_PRIMARY_NAV_SPECS = Object.freeze([
  { route: 'dashboard', label: 'Dashboard', mobileLabel: 'Dashboard', icon: 'dashboard' },
  { route: 'orders', label: 'Danh sách đơn', mobileLabel: 'Danh sách đơn', icon: 'orders' },
  { route: 'invoices', label: 'Hóa đơn VAT', mobileLabel: 'Hóa đơn VAT', icon: 'finance' }
]);

// v6.9.6 (T23-M11.12): Role-tailored KLV Operations Guide (plain Vietnamese, 0 tech jargon, 0 secrets)
export const OPS_ROLE_GUIDES_V696 = Object.freeze({
  founder_manager: Object.freeze({
    roleLabel: 'Founder & Quản lý',
    intro: 'Theo dõi toàn cảnh tài chính, lợi nhuận theo chi nhánh, duyệt công việc tồn đọng và quản trị đội ngũ.',
    steps: [
      'Mở Dashboard để xem Tổng quan tài chính, Lợi nhuận dự kiến/thực tế, xu hướng theo tháng và Lịch dịch vụ.',
      'Vào Đơn hàng -> tab Yêu cầu CTV để theo dõi yêu cầu quá 30 phút và phân công Sales kịp thời.',
      'Vào Nhà cung cấp -> Theo dõi số đêm để đối chiếu tiến độ Commit 2027 giữa Web và Sheet.',
      'Vào Tài chính -> Lương & hoa hồng để kiểm tra bảng hoa hồng tháng, duyệt điều chỉnh và chốt kỳ.'
    ]
  }),
  sales: Object.freeze({
    roleLabel: 'Sales / Kinh doanh',
    intro: 'Tiếp nhận yêu cầu CTV, tạo đơn nhanh, theo dõi CODE, công nợ khách, KPI tháng và hoa hồng cá nhân.',
    steps: [
      'Mở Dashboard Sales để xem Kết quả kinh doanh cá nhân, Tiến độ KPI tháng, Lịch khởi hành và 4 thứ hạng riêng.',
      'Nhấn Yêu cầu CTV để tiếp nhận (nhấn Nhận & phản hồi), trả lời nhanh tại dòng và chỉ Tạo booking khi khách chốt.',
      'Dùng Tạo nhanh để lên đơn phòng/vé/tour, tách loại giường bằng nút + Thêm loại giường mà không tăng tổng phòng.',
      'Theo dõi KPI & Hoa hồng tại Tài chính và tạo yêu cầu xuất Hóa đơn VAT trong chi tiết đơn hàng.'
    ]
  }),
  accountant_tax: Object.freeze({
    roleLabel: 'Kế toán Thuế',
    intro: 'Điều phối yêu cầu xuất VAT, xác nhận phát hành hóa đơn đầu ra, quản lý hóa đơn NCC đầu vào và xuất báo cáo thuế 4 tab.',
    steps: [
      'Mở Dashboard để theo dõi 4 chỉ số VAT (VAT còn mở mọi kỳ, Quá hạn, Đến hạn hôm nay, Sales đã bổ sung), danh sách Ưu tiên hôm nay và khối Đối chiếu đơn hàng.',
      'Bấm nút Báo cáo thuế ngay trong Dashboard để chọn kỳ và xuất tệp Excel 4 tab (Tình trạng đơn, Tổng hợp, Đầu vào, Đầu ra).',
      'Vào Danh sách đơn để rà soát đơn chưa yêu cầu VAT, lọc theo nguồn thu đã đối soát và xuất Excel 1 tab Tình trạng đơn.',
      'Vào Hóa đơn VAT để tiếp nhận yêu cầu, điều chỉnh hạn nội bộ, kiểm tra lý do chênh lệch, xác nhận đã xuất VAT 1 chạm và quản lý HĐ đầu ra / HĐ đầu vào.'
    ]
  }),
  accountant_general: Object.freeze({
    roleLabel: 'Kế toán Tổng hợp (NV005)',
    intro: 'Đối soát sao kê 4 nguồn tiền, kiểm tra công nợ tổng hợp, duyệt hoa hồng tháng và chốt kỳ kế toán.',
    steps: [
      'Mở Dashboard Kế toán Tổng hợp để rà Đối chiếu tài chính, Công nợ và danh sách Công việc cuối kỳ.',
      'Vào Tài chính -> Đối soát để khớp Phiếu thu chờ, khoản chưa phân bổ, đơn thiếu NET và kiểm tra trước khi chốt kỳ.',
      'Vào Nhà cung cấp -> Cấn trừ NCC để phê duyệt các đề xuất cấn trừ từ Kế toán Thanh toán.',
      'Vào Tài chính -> Lương & hoa hồng để kiểm tra bảng 1 dòng/NV, duyệt điều chỉnh sau chốt và bấm Kiểm tra & chốt kỳ.'
    ]
  }),
  accountant_payment: Object.freeze({
    roleLabel: 'Kế toán Thanh toán (NV007)',
    intro: 'Quản lý công nợ phải trả NCC, ưu tiên khoản đến hạn/quá hạn, lập phiếu chi/tạm ứng và cấn trừ NCC.',
    steps: [
      'Mở Dashboard Kế toán Thanh toán để nắm ngay các khoản Quá hạn, Đến hạn hôm nay và Sắp đến hạn (7 ngày).',
      'Vào Đơn hàng xem cột Phải trả NCC, Đã chi, Còn phải trả và Hạn thanh toán để ưu tiên lệnh chi đúng hạn.',
      'Đảm bảo nguyên tắc Đủ thu mới chi (hoặc có Tạm ứng / Cấn trừ NCC đã duyệt) trước khi xác nhận chuyển khoản.',
      'Theo dõi Quỹ trả trước, Voucher NCC còn sử dụng và đề xuất Cấn trừ NCC gửi Kế toán Tổng hợp duyệt.'
    ]
  })
});

export function resolveRoleGuideKey(actor) {
  const accSub = resolveUiAccountingSubrole(actor);
  if (accSub === 'accountant_tax') return 'accountant_tax';
  if (accSub === 'accountant_payment') return 'accountant_payment';
  if (accSub === 'accountant_general') return 'accountant_general';
  const persona = String(actor?.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales') return 'sales';
  if (persona === 'founder' || persona === 'manager') return 'founder_manager';
  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  if (
    (actor?.isSales === true || role === 'sales')
    && actor?.isSuperAdmin !== true
    && actor?.isFounderViewer !== true
    && actor?.isManager !== true
  ) {
    return 'sales';
  }
  return 'founder_manager';
}

export function resolveHeaderRolePillLabel(actor) {
  const accSub = resolveUiAccountingSubrole(actor);
  if (accSub) return 'Kế toán';
  const key = resolveRoleGuideKey(actor);
  if (key === 'sales') return 'Sales';
  return 'Quản lý';
}

function isTaxAccountantShellActor(actor) {
  return isTaxAccountantActorUi(actor) || resolveUiAccountingSubrole(actor) === 'accountant_tax';
}

export function resolveBottomNavVisibleRoutes(actor) {
  if (isTaxAccountantShellActor(actor)) {
    return TAX_ACCOUNTANT_PRIMARY_NAV_SPECS.map((item) => item.route);
  }
  return PRIMARY_NAV_SPECS.filter((item) => canAccessOpsRoute(item.route, actor)).map((item) => item.route);
}

// Finance sub-tabs & 4-zone deep-link alignment (v6.8.36 #21):
// 4 zones in Finance Hub: Doi soat (+ Hoa don VAT), Cong no (+ Cong no Giam doc), Luong & hoa hong, Bao cao (+ Quy du phong, read-only)
const FINANCE_SUBTAB_SPECS = Object.freeze([
  { key: 'vouchers', label: 'Thu/Chi', desc: 'Phiếu thu chờ (PTC), Phiếu thu (PT), Phiếu chi (PC) & Chuyển quỹ (CQ)' },
  { key: 'reconcile', label: 'Đối soát', desc: 'Đối soát 2027 (4 nguồn tiền + Bù trừ quỹ) & Hóa đơn VAT' },
  { key: 'invoices', label: 'Hóa đơn', desc: 'Hồ sơ hóa đơn VAT 1-1 thuộc khu Đối soát' },
  { key: 'commissions', label: 'KPI & Hoa hồng', desc: 'KPI tháng, Hoa hồng 2027 & Thiết lập quy chế' },
  { key: 'payroll', label: 'Lương & bảo hiểm', desc: 'Lương, bảo hiểm và phân bổ chi phí nhiều kỳ' },
  { key: 'commission_payouts', label: 'Chi hoa hồng đã duyệt', desc: 'Danh sách chi hoa hồng đã duyệt theo mã PC' },
  { key: 'reports', label: 'Báo cáo', desc: 'Tổng hợp chỉ xem: Dòng tiền, Báo cáo 2027 & Quỹ Dự phòng 5 mã DP' }
]);

const FINANCE_FALLBACK_4ZONE_SPECS = Object.freeze([
  {
    key: 'reconcile',
    label: 'Đối soát',
    desc: 'Đối soát 2027 (4 nguồn tiền thực + Bù trừ quỹ NCC) và Hóa đơn VAT',
    params: { section: 'reconcile' }
  },
  {
    key: 'congno',
    label: 'Công nợ',
    desc: 'Phải thu khách, phải trả NCC, hoàn tiền và Công nợ Giám đốc (Kế toán/Founder)',
    params: { section: 'congno' }
  },
  {
    key: 'commissions',
    label: 'Lương & hoa hồng',
    desc: 'Hoa hồng Sales/CTV, lương & bảo hiểm, phân bổ chi phí nhiều kỳ',
    params: { section: 'commissions' }
  },
  {
    key: 'reports',
    label: 'Báo cáo',
    desc: 'Tổng hợp chỉ xem: Báo cáo 2027 (7 nhóm × 5 cột) và Quỹ Dự phòng 5 mã DP',
    params: { section: 'reports', readOnly: true }
  }
]);

export const OPS_FINANCE_4ZONE_DEEP_LINKS = Object.freeze({
  invoices: Object.freeze({ section: 'reconcile', subTab: 'vat', embeddedInReconcile: true, readOnly: false, fallbackSubTab: 'invoices' }),
  vat: Object.freeze({ section: 'reconcile', subTab: 'vat', embeddedInReconcile: true, readOnly: false, fallbackSubTab: 'invoices' }),
  debts: Object.freeze({ section: 'debts', subTab: 'debts', readOnly: false }),
  director_debt: Object.freeze({ section: 'congno', subTab: 'director_debt', readOnly: false, requiresDirectorDebtRbac: true }),
  reserve_funds: Object.freeze({ section: 'reports', subTab: 'reserve_funds', readOnly: true, requiresReportsRbac: true, requiresReserveFundsRbac: true })
});

export const MANAGEMENT_MENU_SPECS = Object.freeze([
  { route: 'allotment-rooming', label: 'Quỹ ôm' },
  { route: 'kpi', label: 'Thiết lập KPI tháng' },
  { route: 'staff', label: 'Nhân viên' },
  { route: 'customers', label: 'Khách hàng' },
  { route: 'loyalty', label: 'Điểm & Hạng CTV' },
  { route: 'attendance', label: 'Chấm công' },
  { route: 'go-live', label: 'Cài đặt & Go-Live' },
  { route: 'email-signature', label: 'Chữ ký email', group: 'Cài đặt cá nhân' },
  { route: 'gmail-connect', label: 'Kết nối Gmail & Hướng dẫn', group: 'Cài đặt cá nhân' }
]);

export const CRM_LIVE_LOCKED_MESSAGE_VI = 'Phân hệ Khách hàng (CRM) đang tạm tắt trên Live chờ Founder phê duyệt bảo mật Pilot';

export function isCheckboxRbacSourceUi(src) {
  const s = String(src || '').trim().toLowerCase();
  if (!s) return false;
  if (s === 'phan_quyen_66col_a_bn' || s.includes('legacy')) return false;
  return s.startsWith('phan_quyen_');
}

/**
 * v6.11.34 (Thẻ 31 — M07/M12): Strict CRM access evaluation on UI (76-col A:BX).
 * - Completely hidden & locked on Live when crmEnabledLive !== true.
 * - Export report (Xuất báo cáo) & Master CRM actions (Khóa/Ghép/Tách/Chuyển) STRICTLY Founder (BW / canManageMasterCrm === true) ONLY.
 * - Lan Anh (BP / canReadCompanyCrm === true without BW): company-wide READ-ONLY (canExportReport: false, readOnly: true, 0-DOM action buttons).
 * - Personal CRM (BO / canUsePersonalCrm === true): self scope read/write (Sales, CEO NV002, NV007 if BO=TRUE).
 */
export function resolveCrmAccessUi(actor, sysConfig = null) {
  const cfg = sysConfig && typeof sysConfig === 'object' ? sysConfig : null;
  const activeDataEnv = String(cfg?.activeDataEnv || 'pilot').trim().toLowerCase();
  const crmEnabledLive = cfg?.crmEnabledLive === true;
  if (activeDataEnv === 'live' && !crmEnabledLive) {
    return {
      allowed: false,
      liveDisabled: true,
      scope: 'none',
      readOnly: true,
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      reason: 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF',
      message: CRM_LIVE_LOCKED_MESSAGE_VI
    };
  }
  if (!actor || typeof actor !== 'object') {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      readOnly: true,
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      reason: 'AUTH_REQUIRED',
      message: 'Tài khoản chưa đăng nhập.'
    };
  }
  const statusLower = String(actor.status || actor.trangThai || '').trim().toLowerCase();
  if (
    actor.active === false
    || actor.departed === true
    || actor.isDeleted === true
    || actor.loginLocked === true
    || ['inactive', 'departed', 'resigned', 'locked', 'deleted', 'disabled', 'nghi viec', 'nghỉ việc'].includes(statusLower)
  ) {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      readOnly: true,
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      reason: 'CRM_STAFF_INACTIVE_FORBIDDEN',
      message: 'Tài khoản nhân sự đã khóa hoặc nghỉ việc không có quyền truy cập Khách hàng (CRM).'
    };
  }

  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const email = String(actor.email || '').trim().toLowerCase();
  const accSub = resolveUiAccountingSubrole(actor);
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  // Explicit Pilot persona checks take priority
  if (persona) {
    if (['accountant', 'accountant_tax', 'accountant_payment', 'product', 'it', 'ctv'].includes(persona)) {
      return {
        allowed: false,
        liveDisabled: false,
        scope: 'none',
        readOnly: true,
        canManageMasterCrm: false,
        canExportReport: false,
        canLockCtv: false,
        reason: 'CRM_FORBIDDEN',
        message: 'Vai trò hiện tại không có quyền truy cập phân hệ Khách hàng (CRM).'
      };
    }
    if (persona === 'founder') {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'all',
        readOnly: activeDataEnv === 'pilot',
        canManageMasterCrm: false,
        canExportReport: true,
        canLockCtv: false,
        reason: '',
        message: ''
      };
    }
    if (persona === 'sales' || persona === 'manager') {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'self',
        readOnly: actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true,
        canManageMasterCrm: false,
        canExportReport: false,
        canLockCtv: false,
        reason: '',
        message: ''
      };
    }
  }

  // v6.11.34: 1:1 76-column PHÂN QUYỀN CRM gate (BO / BP / BW) — ZERO hardcoded NV007 block,
  // and canExportReport STRICTLY equals canManageMasterCrm (BW / Founder), NEVER actor.canExportReports (blocks Lan Anh BP!).
  const explicitBW = actor.canManageMasterCrm === true || perms.canManageMasterCrm === true || perms.col_BW === true;
  const explicitBP = actor.canReadCompanyCrm === true || perms.canReadCompanyCrm === true || perms.col_BP === true;
  const explicitBO = actor.canUsePersonalCrm === true || perms.canUsePersonalCrm === true || perms.col_BO === true;
  const hasExplicitCrmFlags = (
    isCheckboxRbacSourceUi(actor.rbacSource)
    || actor.canUsePersonalCrm !== undefined
    || actor.canReadCompanyCrm !== undefined
    || actor.canManageMasterCrm !== undefined
    || perms.col_BO !== undefined
    || perms.col_BP !== undefined
    || perms.col_BW !== undefined
  );

  if (!persona && hasExplicitCrmFlags) {
    if (explicitBW) {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'all',
        readOnly: false,
        canManageMasterCrm: true,
        canExportReport: true,
        canLockCtv: true,
        reason: '',
        message: ''
      };
    }
    if (explicitBP) {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'all',
        readOnly: true,
        canManageMasterCrm: false,
        canExportReport: false,
        canLockCtv: false,
        reason: '',
        message: ''
      };
    }
    if (explicitBO) {
      return {
        allowed: true,
        liveDisabled: false,
        scope: 'self',
        readOnly: actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true,
        canManageMasterCrm: false,
        canExportReport: false,
        canLockCtv: false,
        reason: '',
        message: ''
      };
    }
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      readOnly: true,
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      reason: 'CRM_FORBIDDEN',
      message: 'Tài khoản chưa được tích quyền CRM (BO/BP/BW) trên Sheet PHÂN QUYỀN.'
    };
  }

  // Legacy fallback (when 76-col checkbox flags are absent on mock/legacy actor): block accounting/product/IT/CTV roles without staffId hardcodes
  const isBlockedRole = Boolean(
    accSub
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
    || actor.isProduct === true
    || actor.isCtv === true
    || ['accountant', 'ops_accountant', 'accountant_general', 'accountant_tax', 'accountant_payment', 'ops_vat_only', 'ops_payment_only', 'ke_toan', 'product', 'product_staff', 'ops_product', 'it', 'admin_it', 'ctv', 'guest', 'quick_code', 'access_code'].includes(role)
  );
  if (isBlockedRole && actor.isSuperAdmin !== true && email !== SUPER_ADMIN_EMAIL && role !== 'founder' && actor.isFounderViewer !== true) {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      readOnly: true,
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      reason: 'CRM_FORBIDDEN',
      message: 'Vai trò hiện tại không có quyền truy cập phân hệ Khách hàng (CRM).'
    };
  }
  if (role === 'it' || role === 'admin_it') {
    return {
      allowed: false,
      liveDisabled: false,
      scope: 'none',
      readOnly: true,
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      reason: 'CRM_FORBIDDEN',
      message: 'Vai trò IT không có quyền truy cập phân hệ Khách hàng (CRM).'
    };
  }

  // Real Founder / SuperAdmin
  if (
    actor.isSuperAdmin === true
    || email === SUPER_ADMIN_EMAIL
    || role === 'super_admin'
    || role === 'founder'
    || actor.isFounderViewer === true
  ) {
    return {
      allowed: true,
      liveDisabled: false,
      scope: 'all',
      readOnly: false,
      canManageMasterCrm: true,
      canExportReport: true,
      canLockCtv: true,
      reason: '',
      message: ''
    };
  }

  // Sales / Manager -> strictly self scope ONLY
  if (
    actor.isSales === true
    || actor.isManager === true
    || ['sales', 'ops_sales', 'sale', 'manager', 'ops_manager', 'agm', 'team_lead', 'operator', 'ops_operator'].includes(role)
  ) {
    return {
      allowed: true,
      liveDisabled: false,
      scope: 'self',
      readOnly: false,
      canManageMasterCrm: false,
      canExportReport: false,
      canLockCtv: false,
      reason: '',
      message: ''
    };
  }

  return {
    allowed: false,
    liveDisabled: false,
    scope: 'none',
    readOnly: true,
    canManageMasterCrm: false,
    canExportReport: false,
    canLockCtv: false,
    reason: 'CRM_FORBIDDEN',
    message: 'Tài khoản không có quyền truy cập phân hệ Khách hàng (CRM).'
  };
}

export const PILOT_PERSONA_SPECS = Object.freeze([
  { value: '', label: 'Founder', testRoleKey: 'founder', staffId: 'NV001' },
  { value: 'ceo', label: 'CEO (NV002)', testRoleKey: 'ceo', staffId: 'NV002' },
  { value: 'accountant', label: 'KT tổng hợp (NV005)', testRoleKey: 'accountant_general', staffId: 'NV005' },
  { value: 'accountant_payment', label: 'KT thanh toán (NV007)', testRoleKey: 'accountant_payment', staffId: 'NV007' },
  { value: 'accountant_tax', label: 'KT thuế (NV006)', testRoleKey: 'accountant_tax', staffId: 'NV006' },
  { value: 'sales', label: 'Sales', testRoleKey: 'sales', staffId: '' },
  { value: 'ctv', label: 'CTV', testRoleKey: 'ctv', staffId: '' }
]);

export function isAdosSalesActorUi(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const email = String(actor.email || '').trim().toLowerCase();
  return email === 'ados@timestravel.vn';
}

export function resolveUiAccountingSubrole(actor) {
  if (!actor || typeof actor !== 'object') return '';
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return 'accountant_tax';
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant') return 'accountant_general';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';
  // Item 8 (v6.11.68): ADOS (ados@timestravel.vn) is NEVER classified as payment/tax/general accountant
  if (!persona && isAdosSalesActorUi(actor)) return '';

  const email = String(actor.email || '').trim().toLowerCase();
  const roleEarly = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (!persona && (email === 'agm.timestravel@gmail.com' || roleEarly === 'agm')) {
    return 'accountant_payment';
  }

  // 76-col checkbox RBAC drives accounting subrole strictly from Sheet capability flags (0 staffId hardcode)
  if (!persona && isCheckboxRbacSourceUi(actor.rbacSource)) {
    const isGen = Boolean(
      actor.canCreateReceiptVoucher === true
      || actor.canCreatePaymentVoucher === true
      || actor.canCollectReconcile === true
      || actor.canManageSupplierFundDeposit === true
    );
    if (isGen) return 'accountant_general';
    if (actor.canManageVatInvoice === true && actor.canCreateEditOrder !== true) return 'accountant_tax';
    if (actor.canManagePaymentUnc === true && !isAdosSalesActorUi(actor)) return 'accountant_payment';
    return '';
  }

  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_tax' || explicit === 'accountant_payment' || explicit === 'accountant_general') {
    return explicit;
  }

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  if (isTaxAccountantActorUi(actor)) {
    return 'accountant_tax';
  }
  if (
    !isAdosSalesActorUi(actor)
    && (
      actor.isPaymentAccountant === true
      || actor.canManagePaymentUnc === true
      || role === 'accountant_payment'
      || role === 'ops_payment_only'
      || role === 'payment_accountant'
      || role === 'agm'
      || perms.ops_payment_only === true
      || perms.col_BL === true
      || perms.payment_only === true
    )
  ) {
    return 'accountant_payment';
  }
  if (
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || role === 'accountant'
    || role === 'ops_accountant'
    || role === 'accountant_general'
    || perms.ops_finance === true
  ) {
    return 'accountant_general';
  }
  return '';
}

const FINANCE_SUBTAB_SET = new Set(FINANCE_SUBTAB_SPECS.map((t) => t.key));
const FINANCE_ROUTE_HIGHLIGHT_SET = new Set([
  ...FINANCE_SUBTAB_SET,
  'vat',
  'debts',
  'director_debt',
  'reserve_funds'
]);
const MANAGEMENT_ROUTE_SET = new Set(MANAGEMENT_MENU_SPECS.map((m) => m.route));

const ALL_OPS_ROUTES = new Set([
  'dashboard',
  'suppliers',
  'orders',
  'create-order',
  'quick-order',
  'finance',
  'staff',
  'customers',
  'email-preview',
  'order-detail',
  'vouchers',
  'reconcile',
  'invoices',
  'vat',
  'debts',
  'director_debt',
  'reserve_funds',
  'commissions',
  'payroll',
  'commission_payouts',
  'reports',
  'kpi',
  'go-live',
  'loyalty',
  'attendance',
  'my-payslip',
  'allotment-rooming',
  'email-signature',
  'gmail-connect'
]);

export function formatUnifiedCtvReqBadgeCount(counts) {
  const raw = counts && typeof counts === 'object'
    ? (counts.actionableCount ?? counts.counts?.actionableCount ?? counts.pendingCount ?? 0)
    : Number(counts || 0);
  const n = Math.max(0, Math.floor(Number(raw) || 0));
  if (n <= 0) return '';
  return n > 99 ? '99+' : String(n);
}

export function canCheckOverdueCtvRequests30m(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    if (
      persona === 'sales'
      || persona === 'ctv'
      || persona === 'accountant'
      || persona === 'accountant_tax'
      || persona === 'accountant_payment'
      || persona === 'product'
      || persona === 'operator'
    ) {
      return false;
    }
    if (persona === 'manager' || persona === 'founder') {
      return true;
    }
  }
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isManager === true) {
    return true;
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return role === 'super_admin'
    || role === 'founder'
    || role === 'director'
    || role === 'agm'
    || role === 'manager'
    || role === 'ops_manager';
}

/**
 * Strict RBAC guard for Công nợ Giám đốc (#19/#21):
 * Strictly blocks Sales & CTV (and Managers/Operators) — only Accountant / Founder / SuperAdmin allowed.
 */
export function canAccessDirectorDebtRoute(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const accSubrole = resolveUiAccountingSubrole(actor);
  if (accSubrole === 'accountant_tax' || accSubrole === 'accountant_payment') {
    return false;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    if (
      persona === 'sales'
      || persona === 'ctv'
      || persona === 'manager'
      || persona === 'product'
      || persona === 'operator'
      || persona === 'accountant_tax'
      || persona === 'accountant_payment'
    ) {
      return false;
    }
    if (persona === 'accountant' || persona === 'founder') {
      return true;
    }
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (
    (role === 'sales' || role === 'ctv' || actor.isSales === true || actor.isCtv === true)
    && actor.isSuperAdmin !== true
    && actor.isFounderViewer !== true
    && actor.isAccountant !== true
    && actor.isStrictAccountant !== true
  ) {
    return false;
  }
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
  ) {
    return true;
  }
  return role === 'super_admin'
    || role === 'founder'
    || role === 'director'
    || role === 'accountant'
    || role === 'ops_accountant'
    || role === 'payment_accountant'
    || role === 'internal_accountant';
}

const RESERVE_FUND_CEO_STAFF_ID = 'NV002';
const RESERVE_FUND_CEO_EMAIL = 'ceo@timestravel.vn';

/**
 * Strict RBAC guard for Quỹ dự phòng (#reserve_funds), matching functions/api/ops-reports.js:14364-14380
 * (`RESERVE_FUND_FORBIDDEN` 403): ONLY Founder / SuperAdmin, CEO (NV002), and Kế toán tổng hợp (general accountant).
 * Strictly blocks Sales (NV019), Managers/QL VP (NV011), Tax Accountant (NV006), Payment Accountant (NV007),
 * Product, and CTV even when `actor.canViewPersonalReports === true`.
 */
export function canAccessReserveFundsRoute(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    if (
      persona === 'sales'
      || persona === 'ctv'
      || persona === 'manager'
      || persona === 'product'
      || persona === 'operator'
      || persona === 'accountant_tax'
      || persona === 'accountant_payment'
    ) {
      return false;
    }
    if (persona === 'accountant' || persona === 'accountant_general' || persona === 'founder' || persona === 'ceo') {
      return true;
    }
  }
  const accSubrole = resolveUiAccountingSubrole(actor);
  if (accSubrole === 'accountant_tax' || accSubrole === 'accountant_payment') {
    return false;
  }
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isCeo === true
    || staffId === RESERVE_FUND_CEO_STAFF_ID
    || (email && email === RESERVE_FUND_CEO_EMAIL)
    || accSubrole === 'accountant_general'
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || ['founder', 'super_admin', 'ceo', 'chief_accountant', 'accountant', 'ops_accountant', 'accountant_general'].includes(role)
  );
}

/**
 * Resolve 4-zone Finance deep links (#21):
 * - invoices / vat -> Finance Hub (section: 'reconcile', subTab: 'vat', embeddedInReconcile: true), standalone fallback via params.standalone === true
 * - director_debt -> Finance Hub (section: 'congno', subTab: 'director_debt') with strict Accountant/Founder/SuperAdmin RBAC
 * - reserve_funds -> Finance Hub (section: 'reports', subTab: 'reserve_funds', readOnly: true)
 */
export function resolveFinanceDeepLink(route, routeParams = {}) {
  const r = String(route || '').trim().toLowerCase();
  const p = routeParams && typeof routeParams === 'object' ? routeParams : {};
  const sub = String(p.subTab || '').trim().toLowerCase();
  const sec = String(p.section || '').trim().toLowerCase();

  if (r === 'invoices' || r === 'vat') {
    if (p.standalone === true || p.mode === 'sales_form' || p.forceSalesForm === true) {
      return { kind: 'standalone_subview', subTab: 'invoices', params: { ...p } };
    }
    return {
      kind: 'finance_hub',
      section: 'reconcile',
      subTab: 'vat',
      params: { ...p, section: 'reconcile', subTab: 'vat', embeddedInReconcile: true },
      fallbackSubTab: 'invoices'
    };
  }

  if (r === 'director_debt' || r === 'director-debt') {
    return {
      kind: 'finance_hub',
      section: 'congno',
      subTab: 'director_debt',
      params: { ...p, section: 'congno', subTab: 'director_debt' },
      requiresDirectorDebtRbac: true
    };
  }

  if (r === 'debts' || r === 'congno') {
    return {
      kind: 'finance_hub',
      section: 'debts',
      subTab: sub || 'debts',
      params: { ...p, section: 'debts', zone: 'debts', subTab: sub || 'debts' }
    };
  }

  if (r === 'reserve_funds' || r === 'reserve-funds') {
    return {
      kind: 'finance_hub',
      section: 'reports',
      subTab: 'reserve_funds',
      params: { ...p, section: 'reports', subTab: 'reserve_funds', readOnly: true },
      requiresReportsRbac: true,
      requiresReserveFundsRbac: true
    };
  }

  if (r === 'finance') {
    if (
      sub === 'invoices'
      || sub === 'vat'
      || sub === 'vat_invoices'
      || sec === 'invoices'
      || sec === 'vat'
    ) {
      if (p.standalone === true) {
        return { kind: 'standalone_subview', subTab: 'invoices', params: { ...p } };
      }
      return {
        kind: 'finance_hub',
        section: 'reconcile',
        subTab: 'vat',
        params: { ...p, section: 'reconcile', subTab: 'vat', embeddedInReconcile: true },
        fallbackSubTab: 'invoices'
      };
    }
    if (sub === 'director_debt' || sub === 'director-debt' || sec === 'director_debt' || sec === 'director-debt') {
      return {
        kind: 'finance_hub',
        section: 'congno',
        subTab: 'director_debt',
        params: { ...p, section: 'congno', subTab: 'director_debt' },
        requiresDirectorDebtRbac: true
      };
    }
    if (sub === 'debts' || sub === 'congno' || sub === 'customer_supplier_debt' || sec === 'debts' || sec === 'congno') {
      return {
        kind: 'finance_hub',
        section: 'debts',
        subTab: sub || 'debts',
        params: { ...p, section: 'debts', zone: 'debts', subTab: sub || 'debts' }
      };
    }
    if (
      sec === 'reconcile'
      || sec === 'thuchi'
      || sub === 'reconcile_2027'
      || (sub === 'reconcile' && (p.tab || p.voucherType || p.direction))
    ) {
      const resolvedSub = (!sub || sub === 'reconcile') ? 'reconcile_2027' : sub;
      const validTabs = new Set([
        'PTC', 'PT', 'PC', 'RECONCILE_2027', 'UNALLOCATED', 'CQ', 'FUND_LEDGER', 'REVIEW_QUEUE', 'IMPORT_SHEET', 'QR_STAFF_POINTS'
      ]);
      const tabAliases = { PENDING_RECEIPT: 'PTC', RECEIPT: 'PT', PAYMENT: 'PC' };
      const normTab = (rawVal) => {
        const u = String(rawVal || '').trim().toUpperCase();
        const mapped = tabAliases[u] || u;
        return validTabs.has(mapped) ? mapped : '';
      };
      const dirLow = String(p.direction || '').trim().toLowerCase();
      const resolvedTab = normTab(p.tab)
        || normTab(p.voucherType)
        || (dirLow === 'in' ? 'PT' : (dirLow === 'out' ? 'PC' : ''));
      return {
        kind: 'finance_hub',
        section: 'reconcile',
        subTab: resolvedSub,
        params: {
          ...p,
          section: 'reconcile',
          zone: 'reconcile',
          subTab: resolvedSub,
          mode: 'thuchi',
          ...(resolvedTab ? { tab: resolvedTab, voucherType: normTab(p.voucherType) || resolvedTab } : {})
        },
        fallbackSubTab: 'reconcile'
      };
    }
    if (sub === 'reserve_funds' || sub === 'reserve-funds' || sec === 'reserve_funds' || sec === 'reserve-funds') {
      return {
        kind: 'finance_hub',
        section: 'reports',
        subTab: 'reserve_funds',
        params: { ...p, section: 'reports', subTab: 'reserve_funds', readOnly: true },
        requiresReportsRbac: true,
        requiresReserveFundsRbac: true
      };
    }
  }

  return null;
}

function isProductOrCtvActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'product' || persona === 'ctv') return true;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true) {
    return false;
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isProduct === true
    || actor.isCtv === true
    || ['product', 'product_staff', 'ops_product', 'san_pham', 'ctv', 'guest'].includes(role)
  );
}

function hasVatRequestPermissionUi(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.canRequestVatInvoice === true
    || perms.canRequestVatInvoice === true
    || perms.col_BX === true
  );
}

function hasVatManagePermissionUi(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.canManageVatInvoice === true
    || perms.canManageVatInvoice === true
    || perms.col_BK === true
  );
}

export function canAccessFinanceSubTab(subTab, actor) {
  const k = String(subTab || '').toLowerCase();
  if (actor && isCheckboxRbacSourceUi(actor.rbacSource) && !actor.pilotPersonaActive) {
    if (k === 'invoices' || k === 'vat') return Boolean(hasVatManagePermissionUi(actor) || hasVatRequestPermissionUi(actor));
    if (k === 'reconcile') return Boolean(actor.canCollectReconcile === true || actor.canClassifyCashflow === true);
    if (k === 'commission_payouts') return actor.canManagePaymentUnc === true;
    if (k === 'commissions') return Boolean(actor.canApproveCommission === true || actor.canCreateEditOrder === true || actor.canViewPersonalReports === true);
    if (k === 'vouchers') {
      return Boolean(
        actor.canCreateReceiptVoucher === true
        || actor.canCreatePaymentVoucher === true
        || actor.canCreateDisbursementProposal === true
        || actor.canClassifyCashflow === true
        || actor.canManagePaymentUnc === true
        || actor.canApproveDisbursement === true
        || actor.canManageSupplierFundDeposit === true
        || actor.canManageSupplierVouchers === true
        || actor.canManageSupplierCreditOffset === true
      );
    }
    if (k === 'congno' || k === 'debts') {
      return Boolean(
        actor.canCollectReconcile === true
        || actor.canManagePaymentUnc === true
        || actor.canCreateReceiptVoucher === true
        || actor.canCreatePaymentVoucher === true
        || actor.canManageSupplierFundDeposit === true
        || actor.canManageSupplierCreditOffset === true
      );
    }
    if (k === 'reserve_funds' || k === 'reserve-funds') {
      return canAccessReserveFundsRoute(actor);
    }
    if (k === 'reports') {
      return Boolean(actor.canExportReports === true || actor.canViewCtvVoucherReport === true || actor.canCollectReconcile === true);
    }
    if (k === 'payroll') {
      const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
      return Boolean(actor.canViewCompanyPayroll === true || perms.canViewCompanyPayroll === true || perms.col_CH === true);
    }
    if (k === 'director_debt' || k === 'director-debt') {
      return Boolean(actor.isSuperAdmin === true || actor.canCreatePaymentVoucher === true || actor.canApproveDisbursement === true);
    }
    return true;
  }
  const accSubrole = resolveUiAccountingSubrole(actor);
  if (accSubrole === 'accountant_tax') {
    return k === 'invoices' || k === 'vat';
  }
  if (accSubrole === 'accountant_payment') {
    if (k === 'invoices' || k === 'vat') return Boolean(hasVatRequestPermissionUi(actor) || hasVatManagePermissionUi(actor));
    if (k === 'commissions') return Boolean(actor?.canCreateEditOrder === true || actor?.canViewPersonalReports === true);
    return k === 'vouchers' || k === 'congno' || k === 'debts' || k === 'commission_payouts';
  }
  if (k === 'commission_payouts') {
    return false;
  }
  if (k === 'commissions') {
    if (isProductOrCtvActor(actor)) return false;
    return true;
  }
  if (k === 'payroll') {
    if (isProductOrCtvActor(actor)) return false;
    return Boolean(actor?.isSuperAdmin || actor?.isAccountant || actor?.isFounderViewer || actor?.isFounder);
  }
  if (k === 'director_debt' || k === 'director-debt') {
    return canAccessDirectorDebtRoute(actor);
  }
  if (k === 'reserve_funds' || k === 'reserve-funds') {
    return canAccessReserveFundsRoute(actor);
  }
  if (k === 'reconcile' || k === 'congno' || k === 'reports') {
    return Boolean(actor?.isSuperAdmin || actor?.isAccountant || actor?.isManager || actor?.isFounderViewer);
  }
  return true;
}

export function canAccessKpiMenuRoute(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isProductOrCtvActor(actor)) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (!persona && isCheckboxRbacSourceUi(actor.rbacSource)) {
    return Boolean(actor.canExportReports === true || actor.canViewPersonalReports === true || actor.canApproveCommission === true);
  }
  const accSubrole = resolveUiAccountingSubrole(actor);
  if (accSubrole === 'accountant_tax' || accSubrole === 'accountant_payment' || accSubrole === 'accountant_general') {
    return false;
  }
  if (persona) {
    if (
      persona === 'accountant'
      || persona === 'accountant_tax'
      || persona === 'accountant_payment'
      || persona === 'sales'
      || persona === 'ctv'
      || persona === 'product'
      || persona === 'operator'
    ) {
      return false;
    }
    if (persona === 'founder' || persona === 'manager') {
      return true;
    }
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (
    (actor.isStrictAccountant === true || role === 'accountant' || role === 'ops_accountant' || role === 'accountant_tax' || role === 'accountant_payment' || role === 'payment_accountant' || role === 'internal_accountant' || role === 'sales' || role === 'ctv')
    && actor.isSuperAdmin !== true
    && actor.isFounderViewer !== true
    && actor.isFounder !== true
    && actor.isManager !== true
    && actor.isAdmin !== true
  ) {
    return false;
  }
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isManager === true
    || actor.isAdmin === true
    || ['super_admin', 'superadmin', 'founder', 'director', 'ceo', 'agm', 'manager', 'ops_manager', 'admin'].includes(role)
  );
}

const OPS_ORDER_CODE_DEEPLINK_RE = /^[A-Za-z0-9_-]{3,48}$/;
const OPS_COMMENT_ID_DEEPLINK_RE = /^[A-Za-z0-9_-]{3,64}$/;
const CANONICAL_OPS_ORIGIN = 'https://ctv.timestravel.vn';

export function buildCanonicalOpsOrderUrl(orderCode, { origin = CANONICAL_OPS_ORIGIN, comment = '' } = {}) {
  const cleanOrder = String(orderCode || '').trim().toUpperCase();
  if (!OPS_ORDER_CODE_DEEPLINK_RE.test(cleanOrder)) return '';
  const baseOrigin = String(origin || CANONICAL_OPS_ORIGIN).trim().replace(/\/+$/, '') || CANONICAL_OPS_ORIGIN;
  const qs = new URLSearchParams();
  qs.set('order', cleanOrder);
  const cleanComment = String(comment || '').trim();
  if (OPS_COMMENT_ID_DEEPLINK_RE.test(cleanComment)) {
    qs.set('comment', cleanComment);
  }
  return `${baseOrigin}/KLV?${qs.toString()}`;
}

export function parseOpsOrderDeepLink(input = null) {
  try {
    let loc = null;
    if (typeof input === 'string' && input.trim()) {
      loc = new URL(input.trim(), CANONICAL_OPS_ORIGIN);
    } else if (input && typeof input === 'object') {
      loc = input;
    } else {
      loc = globalThis?.window?.location || globalThis?.location || {};
    }
    const pathname = String(loc.pathname || '');
    const search = String(loc.search || '');
    const hash = String(loc.hash || '');
    const sp = new URLSearchParams(search);
    let rawOrder = String(sp.get('order') || sp.get('orderCode') || sp.get('order_code') || '').trim();
    let rawComment = String(sp.get('comment') || sp.get('commentId') || '').trim();
    let source = rawOrder ? (sp.has('order') ? 'query_order' : 'query_orderCode') : '';

    if (hash) {
      const cleanHash = hash.replace(/^#\/?/, '');
      const qIdx = cleanHash.indexOf('?');
      const hashPath = qIdx >= 0 ? cleanHash.slice(0, qIdx) : cleanHash;
      const hashQuery = qIdx >= 0 ? cleanHash.slice(qIdx + 1) : '';
      const hashMatch = /^ops\/order\/([^/?#]+)/i.exec(hashPath);
      if (hashMatch && hashMatch[1]) {
        let decoded = '';
        try {
          decoded = decodeURIComponent(hashMatch[1]).trim();
        } catch (_) {
          decoded = String(hashMatch[1]).trim();
        }
        if (!rawOrder && decoded) {
          rawOrder = decoded;
          source = 'hash_ops_order';
        }
      }
      if (hashQuery) {
        const hsp = new URLSearchParams(hashQuery);
        if (!rawOrder) {
          rawOrder = String(hsp.get('order') || hsp.get('orderCode') || hsp.get('order_code') || '').trim();
          if (rawOrder) source = 'hash_query';
        }
        if (!rawComment) {
          rawComment = String(hsp.get('comment') || hsp.get('commentId') || '').trim();
        }
      }
    }

    const order = OPS_ORDER_CODE_DEEPLINK_RE.test(rawOrder) ? rawOrder.toUpperCase() : '';
    const comment = OPS_COMMENT_ID_DEEPLINK_RE.test(rawComment) ? rawComment : '';
    const isKlvPath = /^\/klv\/?$/i.test(pathname);
    return {
      isOrderDeepLink: Boolean(order),
      isKlvEntry: Boolean(isKlvPath || order),
      path: '/KLV',
      order,
      orderCode: order,
      comment,
      source: order ? source : '',
      canonicalUrl: order ? buildCanonicalOpsOrderUrl(order, { comment }) : ''
    };
  } catch (_) {
    return {
      isOrderDeepLink: false,
      isKlvEntry: false,
      path: '/KLV',
      order: '',
      orderCode: '',
      comment: '',
      source: '',
      canonicalUrl: ''
    };
  }
}

export function isOrderAccessForbiddenError(err) {
  if (!err || typeof err !== 'object') {
    return /403|forbidden|khong co quyen|không có quyền/i.test(String(err || ''));
  }
  const status = Number(err.status ?? err.httpStatus ?? err.payload?.status ?? 0);
  if (status === 403) return true;
  const code = String(err.code || err.error || err.payload?.error || err.payload?.code || '').trim().toUpperCase();
  if (
    code === 'FORBIDDEN'
    || code === 'ORDER_FORBIDDEN'
    || code === 'ORDER_ACCESS_FORBIDDEN'
    || code === 'ORDER_SCOPE_FORBIDDEN'
    || code === 'OPS_ORDER_FORBIDDEN'
    || code === 'SALES_SCOPE_FORBIDDEN'
    || code.endsWith('_FORBIDDEN')
  ) {
    return true;
  }
  const msg = String(err.message || err.payload?.message || '').trim();
  return /khong co quyen|không có quyền|forbidden/i.test(msg);
}

export function renderOrderAccessDeniedView(host, doc, {
  orderCode = '',
  err = null,
  onBackToOrders = null,
  onBackToDashboard = null
} = {}) {
  if (!host || !doc) return;
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  host.innerHTML = '';

  const card = doc.createElement('section');
  card.className = 'ops-alert ops-alert-red';
  card.setAttribute('role', 'alert');
  card.setAttribute('data-ops-order-forbidden', '1');
  if (cleanCode) card.setAttribute('data-ops-order-code', cleanCode);

  const title = doc.createElement('h2');
  title.className = 'ops-page-title';
  title.style.margin = '0 0 8px 0';
  title.style.fontSize = '16px';
  title.textContent = 'Không có quyền xem đơn hàng';

  const desc = doc.createElement('p');
  desc.style.margin = '0 0 12px 0';
  const rawErrMsg = String(err?.payload?.message || err?.message || '').trim();
  const hasFriendlyViMsg = /không có quyền|khong co quyen/i.test(rawErrMsg) && !/stack|error:|http\s*403/i.test(rawErrMsg);
  desc.textContent = hasFriendlyViMsg
    ? (cleanCode && !rawErrMsg.toUpperCase().includes(cleanCode)
      ? `${rawErrMsg} (Mã đơn: ${cleanCode}).`
      : rawErrMsg)
    : (cleanCode
      ? `Bạn không có quyền xem đơn hàng ${cleanCode}. Đơn hàng này không thuộc phạm vi phụ trách hoặc quyền truy cập của tài khoản hiện tại.`
      : 'Bạn không có quyền xem đơn hàng này. Đơn hàng không thuộc phạm vi phụ trách của tài khoản hiện tại.');

  const actions = doc.createElement('div');
  actions.style.display = 'flex';
  actions.style.flexWrap = 'wrap';
  actions.style.gap = '8px';

  if (typeof onBackToOrders === 'function') {
    const ordersBtn = doc.createElement('button');
    ordersBtn.type = 'button';
    ordersBtn.className = 'ops-btn ops-btn-primary';
    ordersBtn.setAttribute('data-ops-order-forbidden-back', 'orders');
    ordersBtn.textContent = 'Về danh sách đơn';
    ordersBtn.addEventListener('click', () => onBackToOrders());
    actions.appendChild(ordersBtn);
  }
  if (typeof onBackToDashboard === 'function') {
    const dashBtn = doc.createElement('button');
    dashBtn.type = 'button';
    dashBtn.className = 'ops-btn ops-btn-outline';
    dashBtn.setAttribute('data-ops-order-forbidden-back', 'dashboard');
    dashBtn.textContent = 'Về Dashboard';
    dashBtn.addEventListener('click', () => onBackToDashboard());
    actions.appendChild(dashBtn);
  }

  card.append(title, desc);
  if (actions.childNodes.length > 0) card.appendChild(actions);
  host.appendChild(card);
}

export function canAccessAttendanceRouteUi(actor, sysConfig = null) {
  const cfg = sysConfig && typeof sysConfig === 'object' ? sysConfig : null;
  if (cfg) {
    if (cfg.attendanceEnabledEffective === false) return false;
    const envTag = String(cfg.activeDataEnv || '').trim().toLowerCase();
    if (envTag === 'live' && cfg.attendanceEnabledLive === false) return false;
  }
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) {
    return false;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'ctv' || persona === 'accountant_tax') return false;
  // Strictly hide Chấm công (0-DOM) for NV006 / Kế toán thuế
  const roleLower = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  const subroleLower = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (
    isTaxAccountantShellActor(actor)
    || actor.isTaxAccountant === true
    || subroleLower === 'accountant_tax'
    || roleLower === 'accountant_tax'
    || String(actor.staffId || '').trim().toUpperCase() === 'NV006'
  ) {
    return false;
  }
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const rawScope = String(actor.attendanceViewScope ?? perms.attendanceViewScope ?? perms.col_CA ?? '').trim().toLowerCase();
  const hasScope = Boolean(
    rawScope
    && rawScope !== 'none'
    && rawScope !== 'không'
    && rawScope !== 'khong'
    && rawScope !== 'không xem'
    && rawScope !== 'khong xem'
  );
  const hasDuty = Boolean(
    actor.canViewDutySchedule === true
    || actor.canManageDutySchedule === true
    || perms.canViewDutySchedule === true
    || perms.canManageDutySchedule === true
    || perms.col_BB === true
    || perms.col_BS === true
  );
  const hasAttendAction = Boolean(
    actor.canMarkAttendance === true
    || actor.canReconcileAttendance === true
    || actor.canCloseCompanyAttendance === true
    || actor.canAdjustAnnualLeave === true
    || perms.col_CB === true
    || perms.col_CD === true
    || perms.col_CE === true
    || perms.col_CF === true
  );
  const payrollGateDisabledLive = Boolean(
    cfg
    && String(cfg.activeDataEnv || '').trim().toLowerCase() === 'live'
    && (cfg.payrollEnabledLive === false || cfg.payrollEnabledEffective === false)
  );
  const hasCompanyPayroll = Boolean(
    !payrollGateDisabledLive
    && (
      actor.canViewCompanyPayroll === true
      || perms.canViewCompanyPayroll === true
      || perms.col_CH === true
    )
  );
  if (hasDuty || hasScope || hasAttendAction || hasCompanyPayroll) return true;
  const hasExplicitFlags = (
    actor.canViewDutySchedule !== undefined
    || actor.attendanceViewScope !== undefined
    || actor.canViewCompanyPayroll !== undefined
    || perms.col_BB !== undefined
    || perms.col_CA !== undefined
    || perms.col_CH !== undefined
  );
  if (hasExplicitFlags) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return true;
  return false;
}

export function canAccessManagementRoute(route, actor, sysConfig = null) {
  const r = String(route || '').toLowerCase();
  if (r === 'attendance') {
    return canAccessAttendanceRouteUi(actor, sysConfig);
  }
  // v6.11.92 (KT37.03B / Q6): Personal closed payslip shortcut (CL) available to ALL active internal staff incl. CEO NV002 & Tax Accountant NV006.
  if (r === 'my-payslip') {
    const p = String(actor?.pilotPersonaActive || '').trim().toLowerCase();
    if (p === 'ctv') return false;
    if (!actor?.email) return false;
    const cfg = sysConfig && typeof sysConfig === 'object' ? sysConfig : null;
    if (cfg && String(cfg.activeDataEnv || '').trim().toLowerCase() === 'live') {
      if (cfg.payrollEnabledLive === false || cfg.payrollEnabledEffective === false) {
        return false;
      }
    }
    const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
    if (String(actor?.payrollRbacSource || '').toLowerCase() === 'sheet_ch_cl') {
      return actor.canViewPersonalPayslip === true || actor.canViewOwnPayslip === true || perms.col_CL === true;
    }
    return actor.canViewPersonalPayslip !== false && actor.canViewOwnPayslip !== false;
  }
  if (r === 'customers') {
    return resolveCrmAccessUi(actor, sysConfig).allowed;
  }
  const persona = String(actor?.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'ctv') return false;
  if (!persona && isCheckboxRbacSourceUi(actor?.rbacSource)) {
    if (r === 'gmail-connect') {
      return Boolean(
        actor.isSuperAdmin === true
        || actor.canUseAiGmail === true
        || actor.canSendSupplierEmail === true
        || actor.canCreateEditOrder === true
        || actor.permissions?.ai_email_connect === true
        || actor.permissions?.ops_email_send === true
      );
    }
    if (r === 'email-signature') return true;
    if (r === 'allotment-rooming') {
      return Boolean(actor.canManageRoomFundLandtour === true || actor.canManageCommitCatalog === true || actor.canCreateEditOrder === true);
    }
    if (r === 'loyalty') {
      return Boolean(
        actor.canManageCtvPromotions === true
        || actor.canLockUnlockCtvPoints === true
        || actor.canReceiveCtvRequestsCskh === true
        || actor.canApproveCtvAssignSales === true
      );
    }
    if (r === 'staff') return actor.canViewStaff === true;
    if (r === 'kpi') return Boolean(actor.canExportReports === true || actor.canViewPersonalReports === true || actor.canApproveCommission === true);
    if (r === 'go-live') return Boolean(actor.isSuperAdmin === true || actor.canViewTechnicalAdmin === true);
    return false;
  }
  const accSubrole = resolveUiAccountingSubrole(actor);
  const hasExplicitEmailConnectGrant = Boolean(
    actor?.isSuperAdmin === true
    || actor?.canUseAiGmail === true
    || actor?.canSendSupplierEmail === true
    || actor?.permissions?.ai_email_connect === true
    || actor?.permissions?.ops_email_send === true
  );
  // 3-Role Accounting Isolation: ALL 3 accounting roles have AI/Gmail hidden unless explicitly granted
  if (r === 'gmail-connect' && accSubrole && !hasExplicitEmailConnectGrant) {
    return false;
  }
  if (r === 'gmail-connect' && actor?.canUseAiGmail === false && !hasExplicitEmailConnectGrant) {
    return false;
  }
  if (accSubrole === 'accountant_tax') {
    if (r === 'gmail-connect' && hasExplicitEmailConnectGrant) return true;
    return r === 'email-signature';
  }
  if (accSubrole === 'accountant_payment') {
    if (r === 'email-signature') return true;
    if (r === 'gmail-connect' && hasExplicitEmailConnectGrant) return true;
    if (r === 'allotment-rooming') return Boolean(actor?.canCreateEditOrder === true || actor?.canManageRoomFundLandtour === true);
    return false;
  }
  if (r === 'allotment-rooming') {
    // v6.8.31: Quỹ Ôm & Rooming List accessible to internal staff on /KLV (Sales, Operator, Product, Manager, Accountant, Founder).
    return Boolean(
      actor?.email
      || actor?.isSuperAdmin
      || actor?.isFounderViewer
      || actor?.isManager
      || actor?.isAccountant
      || actor?.isProduct
      || actor?.isOperator
    );
  }
  if (r === 'loyalty') {
    // v6.8.13 (#9): menu visible to every internal staff actor; the API applies RBAC 3 tiers (Sales self / Manager branch / Founder-Admin all).
    return Boolean(actor?.email || actor?.isSuperAdmin || actor?.isFounderViewer || actor?.isManager || actor?.isAccountant);
  }
  if (r === 'email-signature' || r === 'gmail-connect') {
    // v6.8.41 / v6.8.42: Cài đặt cá nhân -> Chữ ký email & Kết nối Gmail accessible to every authenticated internal staff member
    return Boolean(
      actor?.email
      || actor?.isSuperAdmin
      || actor?.isFounderViewer
      || actor?.isManager
      || actor?.isAccountant
      || actor?.isSales
      || actor?.isProduct
      || actor?.isOperator
    );
  }
  if (r === 'staff') {
    if (persona && persona !== 'founder') return false;
    const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
    if (
      !actor?.isSuperAdmin
      && !actor?.isFounderViewer
      && (role === 'sales' || role === 'ctv' || actor?.isSales === true || actor?.isCtv === true)
    ) {
      return actor?.canViewStaff === true && actor?.permissions?.ops_staff_view === true;
    }
    return actor?.canViewStaff === true;
  }
  if (r === 'go-live') {
    const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
    const isItOrTech = actor?.isIt === true || actor?.isTech === true || ['it', 'tech', 'it_admin', 'developer'].includes(role);
    return Boolean(actor?.isSuperAdmin || actor?.isAccountant || actor?.isFounderViewer || isItOrTech);
  }
  if (r === 'kpi') {
    return canAccessKpiMenuRoute(actor);
  }
  return false;
}

export function canAccessOpsRoute(route, actor, sysConfig = null) {
  const r = String(route || '').toLowerCase();
  if (r === 'attendance') {
    return canAccessManagementRoute('attendance', actor, sysConfig);
  }
  if (r === 'my-payslip') {
    return canAccessManagementRoute('my-payslip', actor, sysConfig);
  }
  if (r === 'customers') {
    return resolveCrmAccessUi(actor, sysConfig).allowed;
  }
  // v6.11.51 (Thẻ 33 — M05): Strictly isolate Tax Accountant (col_BK && !col_AS / accountant_tax) to 3 primary areas
  // (Dashboard, Danh sách đơn / Chi tiết đơn, Hóa đơn VAT) and block NCC (suppliers), CRM, Báo cáo chung, Tạo đơn.
  if (isTaxAccountantShellActor(actor)) {
    return (
      r === 'dashboard'
      || r === 'orders'
      || r === 'order-detail'
      || r === 'invoices'
      || r === 'vat'
      || r === 'finance'
      || r === 'email-signature'
    );
  }
  if (actor && isCheckboxRbacSourceUi(actor.rbacSource) && !actor.pilotPersonaActive) {
    if (r === 'dashboard') return true;
    if (r === 'quick-order' || r === 'create-order') return actor.canCreateEditOrder === true;
    if (r === 'orders' || r === 'order-detail') {
      return Boolean(
        actor.canCreateEditOrder === true
        || actor.canSendSupplierEmail === true
        || actor.canManagePaymentUnc === true
        || actor.canManageVatInvoice === true
        || hasVatRequestPermissionUi(actor)
        || hasVatManagePermissionUi(actor)
        || actor.canCreateReceiptVoucher === true
        || actor.canCreatePaymentVoucher === true
        || actor.canCollectReconcile === true
        || actor.canViewPersonalReports === true
        || actor.canExportReports === true
        || actor.canLockOrder === true
        || actor.canApproveCommission === true
      );
    }
    if (r === 'email-preview') return Boolean(actor.canSendSupplierEmail === true || actor.canCreateEditOrder === true);
    if (r === 'suppliers') {
      return Boolean(
        actor.canCreateEditSupplier === true
        || actor.canCreateEditOrder === true
        || actor.canManagePaymentUnc === true
        || actor.canManageVatInvoice === true
        || actor.canManageSupplierFundDeposit === true
        || actor.canManageRoomFundLandtour === true
        || actor.canEditPriceMapping === true
      );
    }
    if (r === 'finance') {
      return Boolean(
        actor.canCreateReceiptVoucher === true
        || actor.canCreatePaymentVoucher === true
        || actor.canCreateDisbursementProposal === true
        || actor.canClassifyCashflow === true
        || actor.canCollectReconcile === true
        || actor.canManagePaymentUnc === true
        || hasVatManagePermissionUi(actor)
        || hasVatRequestPermissionUi(actor)
        || actor.canApproveDisbursement === true
        || actor.canManageSupplierFundDeposit === true
        || actor.canManageSupplierVouchers === true
        || actor.canManageSupplierCreditOffset === true
        || actor.canApproveCommission === true
        || actor.canExportReports === true
      );
    }
    if (r === 'director_debt' || r === 'director-debt') return canAccessFinanceSubTab('director_debt', actor);
    if (r === 'debts' || r === 'congno') return canAccessFinanceSubTab('congno', actor);
    if (r === 'reserve_funds' || r === 'reserve-funds') return canAccessFinanceSubTab('reserve_funds', actor);
    if (r === 'vat') return canAccessFinanceSubTab('invoices', actor);
    if (MANAGEMENT_ROUTE_SET.has(r)) return canAccessManagementRoute(r, actor, sysConfig);
    if (FINANCE_SUBTAB_SET.has(r)) return canAccessFinanceSubTab(r, actor);
    return true;
  }
  const accSubrole = resolveUiAccountingSubrole(actor);
  if (accSubrole === 'accountant_tax') {
    return (
      r === 'dashboard'
      || r === 'suppliers'
      || r === 'orders'
      || r === 'order-detail'
      || r === 'finance'
      || r === 'invoices'
      || r === 'vat'
      || r === 'email-signature'
    );
  }
  if (accSubrole === 'accountant_payment') {
    if ((r === 'quick-order' || r === 'create-order') && actor?.canCreateEditOrder === true) return true;
    if (r === 'email-preview' && (actor?.canSendSupplierEmail === true || actor?.canCreateEditOrder === true)) return true;
    if (r === 'gmail-connect' && (actor?.canSendSupplierEmail === true || actor?.canUseAiGmail === true)) return true;
    if ((r === 'invoices' || r === 'vat') && (hasVatRequestPermissionUi(actor) || hasVatManagePermissionUi(actor))) return true;
    return (
      r === 'dashboard'
      || r === 'orders'
      || r === 'order-detail'
      || r === 'finance'
      || r === 'vouchers'
      || r === 'commission_payouts'
      || r === 'debts'
      || r === 'congno'
      || r === 'suppliers'
      || r === 'email-signature'
    );
  }
  if (accSubrole === 'accountant_general' && (r === 'quick-order' || r === 'create-order')) {
    return false;
  }
  if (r === 'director_debt' || r === 'director-debt') {
    return canAccessDirectorDebtRoute(actor);
  }
  if (r === 'debts' || r === 'congno') {
    return canAccessFinanceSubTab('congno', actor);
  }
  if (r === 'reserve_funds' || r === 'reserve-funds') {
    return canAccessFinanceSubTab('reserve_funds', actor);
  }
  if (r === 'vat') {
    return canAccessFinanceSubTab('invoices', actor);
  }
  if (MANAGEMENT_ROUTE_SET.has(r)) {
    return canAccessManagementRoute(r, actor, sysConfig);
  }
  if (FINANCE_SUBTAB_SET.has(r)) {
    return canAccessFinanceSubTab(r, actor);
  }
  return true;
}

const ROLE_LABELS = {
  super_admin: 'Quản trị',
  founder: 'Founder',
  director: 'Giám đốc',
  agm: 'AGM',
  manager: 'Quản lý',
  ops_manager: 'Quản lý',
  team_lead: 'Trưởng nhóm',
  accountant: 'Kế toán',
  ops_accountant: 'Kế toán',
  accountant_general: 'Kế toán Tổng hợp',
  accountant_tax: 'Kế toán Thuế (VAT)',
  accountant_payment: 'Kế toán Thanh toán (UNC)',
  product: 'Sản phẩm',
  ops_product: 'Sản phẩm',
  operator: 'Điều hành',
  ops_operator: 'Điều hành',
  sales: 'Sales'
};

let activeWorkspaceHandle = null;
let customFinanceDrawerHandler = null;

/**
 * Extension hook for Phase 2+ Finance Drawer (PT/PC voucher creation & PDF export)
 * so OpsOrderListView.js never needs to change.
 */
export function setOpsFinanceDrawerHandler(handler) {
  customFinanceDrawerHandler = typeof handler === 'function' ? handler : null;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatShortTime(iso) {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(raw);
  if (m) return `${m[3]}/${m[2]} ${m[4]}:${m[5]}`;
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return d ? `${d[3]}/${d[2]}/${d[1]}` : raw;
}

function makeCssKey(href) {
  return String(href || '')
    .replace(/^.*\//, '')
    .replace(/\.css$/i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

const OPS_WORKSPACE_LAZY_CSS_URLS = Object.freeze([
  ...OPS_STYLESHEET_URLS,
  './assets/ops-quick-v9.css'
]);

function ensureOpsStylesheets(doc) {
  const head = doc.head || doc.getElementsByTagName('head')[0];
  if (!head) return;
  for (const href of OPS_WORKSPACE_LAZY_CSS_URLS) {
    const key = makeCssKey(href);
    const existing = head.querySelector(`link[data-tt-ops-css="${key}"]`)
      || head.querySelector(`link[rel="stylesheet"][href="${href}"]`);
    if (existing) continue;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-tt-ops-css', key);
    head.appendChild(link);
  }
}

function createNavIconSvg(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ops-bnav-icon');

  const addPath = (d) => {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'dashboard') {
    addPath('M3 3h6v6H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 11h6v6H3z');
  } else if (kind === 'suppliers') {
    addPath('M3 17V5l7-2 7 2v12M3 17h14M7 9h2M11 9h2M7 13h2M11 13h2');
  } else if (kind === 'orders') {
    addPath('M5 3h10a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z');
    addPath('M7 7h6M7 10.5h6M7 14h4');
  } else if (kind === 'quick-order') {
    addPath('M10 4.5v11M4.5 10h11');
  } else if (kind === 'finance') {
    addPath('M3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 13.5v-7z');
    addPath('M3 8.5h14M13 12h1.5');
  } else if (kind === 'staff') {
    addPath('M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4.5 16.5a5.5 5.5 0 0 1 11 0');
  } else if (kind === 'bell') {
    addPath('M15 7a5 5 0 0 0-10 0c0 5-2 6.5-2 6.5h14s-2-1.5-2-6.5');
    addPath('M11.6 16.3a1.8 1.8 0 0 1-3.2 0');
  } else if (kind === 'manage') {
    addPath('M4 6h12M4 10h12M4 14h12');
    addPath('M7 4.5v3M13 8.5v3M9 12.5v3');
  } else if (kind === 'chevron') {
    addPath('M6 8l4 4 4-4');
  } else if (kind === 'back') {
    addPath('M15 10H5M9.5 5.5L5 10l4.5 4.5');
  } else if (kind === 'allotment-rooming') {
    addPath('M3 6.5h14M3 10.5h14M3 14.5h9M5 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z');
  }
  return svg;
}

function createManageIconSvg(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', kind === 'chevron-right' ? '14' : '16');
  svg.setAttribute('height', kind === 'chevron-right' ? '14' : '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', kind === 'close' ? '1.9' : '1.65');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const addPath = (d) => {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'attendance') {
    addPath('M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5z');
    addPath('M7 2.8v2.4M13 2.8v2.4M4 8h12');
    addPath('M7.5 12l1.8 1.8 3.4-3.4');
  } else if (kind === 'allotment-rooming') {
    addPath('M3 5.5A1.5 1.5 0 0 1 4.5 4h11A1.5 1.5 0 0 1 17 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z');
    addPath('M5.5 8h3v2.5h-3zM11.5 8h3v2.5h-3zM5.5 13h9');
  } else if (kind === 'kpi') {
    addPath('M3.5 4.5v11a1 1 0 0 0 1 1h12');
    addPath('M6.5 12.5l3-3 2.5 2.5 4.5-5');
  } else if (kind === 'staff') {
    addPath('M8 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z');
    addPath('M3.5 15.5a4.5 4.5 0 0 1 9 0');
    addPath('M13 5.5a2 2 0 0 1 0 3.9');
    addPath('M14.2 11a4 4 0 0 1 2.8 3.8');
  } else if (kind === 'customers') {
    addPath('M10 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z');
    addPath('M4.5 16a5.5 5.5 0 0 1 11 0');
  } else if (kind === 'loyalty') {
    addPath('M10 3.2l2.1 4.2 4.6.7-3.35 3.25.8 4.6-4.15-2.2-4.15 2.2.8-4.6L3.3 8.1l4.6-.7z');
  } else if (kind === 'go-live') {
    addPath('M10 12.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z');
    addPath('M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4');
  } else if (kind === 'email-signature') {
    addPath('M4 15.8h12');
    addPath('M12.8 4.2a1.45 1.45 0 0 1 2.05 2.05l-6.9 6.9-3 .7.7-3z');
  } else if (kind === 'my-payslip') {
    addPath('M5 3.5h10a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 15V5A1.5 1.5 0 0 1 5 3.5z');
    addPath('M7 7.5h6M7 10.5h6M7 13.5h4');
  } else if (kind === 'gmail-connect') {
    addPath('M3 5.5A1.5 1.5 0 0 1 4.5 4h11A1.5 1.5 0 0 1 17 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z');
    addPath('M3.5 6l6.5 4.8L16.5 6');
  } else if (kind === 'push') {
    addPath('M15 7a5 5 0 0 0-10 0c0 5-2 6.5-2 6.5h14s-2-1.5-2-6.5');
    addPath('M11.6 16.3a1.8 1.8 0 0 1-3.2 0');
  } else if (kind === 'tet') {
    addPath('M10 2.8l1.65 5.55L17.2 10l-5.55 1.65L10 17.2l-1.65-5.55L2.8 10l5.55-1.65z');
  } else if (kind === 'help') {
    addPath('M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z');
    addPath('M8.1 7.8a2 2 0 1 1 2.9 1.8c-.6.3-1 .8-1 1.4v.4');
    addPath('M10 13.8h.01');
  } else if (kind === 'chevron-right') {
    addPath('M7.5 5l5 5-5 5');
  } else if (kind === 'close') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  }
  return svg;
}

function normalizeNotificationList(raw) {
  const arr = Array.isArray(raw?.notifications)
    ? raw.notifications
    : (Array.isArray(raw?.items) ? raw.items : []);
  const items = arr.filter(Boolean).map((n) => ({
    id: String(n.id || n.notificationId || ''),
    orderCode: String(n.orderCode || ''),
    requestId: String(n.requestId || ''),
    commentId: String(n.commentId || ''),
    proposalId: String(n.proposalId || n.proposalNo || ''),
    proposalNo: String(n.proposalNo || n.proposalId || ''),
    voucherId: String(n.voucherId || n.voucherNo || ''),
    voucherNo: String(n.voucherNo || n.voucherId || ''),
    amountVnd: Math.max(0, Math.round(Number(n.amountVnd ?? n.amount ?? 0) || 0)),
    transferCopyText: String(n.transferCopyText || ''),
    channel: String(n.channel || ''),
    audience: String(n.audience || 'internal'),
    branchCode: String(n.branchCode || ''),
    linkUrl: String(n.linkUrl || ''),
    type: String(n.type || n.kind || 'comment'),
    kind: String(n.kind || n.type || 'comment'),
    title: String(n.title || ''),
    message: String(n.message || n.body || n.preview || n.summary || ''),
    authorName: String(n.authorName || n.actorName || n.createdByName || ''),
    createdAt: String(n.createdAt || ''),
    read: Boolean(n.read ?? n.isRead)
  }));
  const unreadCount = Number.isFinite(Number(raw?.unreadCount))
    ? Math.max(0, Number(raw.unreadCount))
    : items.filter((x) => !x.read).length;
  return { items, unreadCount };
}

export function getOpsNotificationTagMeta(kind) {
  const k = String(kind || 'comment').trim().toLowerCase();
  if (k === 'disbursement_proposal_submitted') {
    return { label: 'Đề nghị chi', cls: ' is-disbursement' };
  }
  if (k === 'disbursement_pc_issued') {
    return { label: 'Phiếu chi chờ chuyển', cls: ' is-disbursement' };
  }
  if (
    k === 'disbursement_proposal_approved'
    || k === 'disbursement_proposal_returned'
    || k.startsWith('disbursement_')
  ) {
    return { label: 'Duyệt chi', cls: ' is-disbursement' };
  }
  if (k === 'edit_request_open' || k === 'needs_edit') return { label: 'Cần sửa', cls: ' is-edit' };
  if (k === 'edit_request_recheck' || k.includes('recheck')) return { label: 'Chờ kiểm lại', cls: ' is-recheck' };
  if (k === 'edit_request_resolved' || k.includes('resolved')) return { label: 'Đã xử lý', cls: '' };
  if (k === 'deposit_reminder' || k === 'payment_reminder') return { label: 'Hạn cọc / TT', cls: ' is-edit' };
  if (k === 'unassigned_request_escalation') return { label: 'Quá hạn nhận', cls: ' is-edit' };
  if (k === 'ctv_request_confirmed') return { label: 'Khách chốt đơn', cls: ' is-recheck' };
  if (k === 'ctv_request_replied') return { label: 'Phản hồi mới', cls: ' is-recheck' };
  if (k === 'ctv_booking_request' || k === 'ctv_request_created') return { label: 'Yêu cầu CTV', cls: ' is-recheck' };
  if (k === 'qr_auto_match' || k === 'qr_confirmed') return { label: 'Khớp QR', cls: '' };
  if (k === 'tingee_payment_received' || k === 'receipt_created') return { label: 'Phiếu thu', cls: '' };
  if (k === 'code_verification') return { label: 'Xác nhận CODE', cls: '' };
  if (k === 'points_credited') return { label: 'Điểm thưởng', cls: '' };
  return { label: 'Bình luận', cls: '' };
}

function renderPhase1FinanceDrawer(orderSummary, ctx, rootEl) {
  const doc = ctx.doc || document;
  const order = orderSummary && typeof orderSummary === 'object' ? orderSummary : {};
  const actor = ctx.actor || {};
  // Thẻ 31 M01 [1.3]: canSeeActualPaid ONLY for Founder / KTTH / KTTT (AO/BL/BT); NEVER Sales Manager or CEO!
  const canSeeActualPaid = actor.canSeeActualPaid !== false
    && Boolean(
      actor.canSeeActualPaid === true
      || actor.isSuperAdmin === true
      || actor.isFounderViewer === true
      || actor.isAccountant === true
      || actor.isGeneralAccountant === true
      || actor.isPaymentAccountant === true
      || actor.canCreatePaymentVoucher === true
      || actor.canManagePaymentUnc === true
      || actor.canApproveDisbursement === true
    );
  const orderCode = String(order.orderCode || 'CHƯA CÓ MÃ');
  const totalReceivable = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const remainingReceivable = order.remainingReceivable !== undefined
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, totalReceivable - actualReceived);
  const totalPayable = Math.max(0, Math.round(Number(order.totalPayable ?? order.totalNet) || 0));
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));

  const existing = rootEl.querySelector('.ops-finance-modal-backdrop');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const backdrop = doc.createElement('div');
  backdrop.className = 'ops-modal-backdrop ops-finance-modal-backdrop';

  const closeDrawer = () => {
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeDrawer();
  });

  const modal = doc.createElement('div');
  modal.className = 'ops-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', `Tài chính ${orderCode}`);

  const head = doc.createElement('div');
  head.className = 'ops-modal-head';
  const title = doc.createElement('h3');
  title.className = 'ops-modal-title';
  title.textContent = `Tài chính \u00b7 ${orderCode}`;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-modal-close';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.textContent = '\u00d7';
  closeBtn.addEventListener('click', closeDrawer);
  head.append(title, closeBtn);

  const rowsWrap = doc.createElement('div');
  rowsWrap.className = 'ops-fin-rows';
  const rows = [
    { label: 'Tổng phải thu', value: formatVnd(totalReceivable), isDue: false },
    { label: 'Thực thu', value: formatVnd(actualReceived), isDue: false },
    { label: 'Còn phải thu', value: formatVnd(remainingReceivable), isDue: remainingReceivable > 0 },
    { label: 'Tổng phải chi', value: formatVnd(totalPayable), isDue: false }
  ];
  if (canSeeActualPaid) {
    rows.push({ label: 'Thực chi', value: formatVnd(actualPaid), isDue: false });
  }
  for (const r of rows) {
    const row = doc.createElement('div');
    row.className = 'ops-fin-row';
    const lbl = doc.createElement('span');
    lbl.className = 'ops-fin-row-lbl';
    lbl.textContent = r.label;
    const val = doc.createElement('span');
    val.className = `ops-fin-row-val${r.isDue ? ' is-due' : ''}`;
    val.textContent = r.value;
    row.append(lbl, val);
    rowsWrap.appendChild(row);
  }

  const ptSection = doc.createElement('div');
  ptSection.className = 'ops-fin-section';
  const ptTitle = doc.createElement('div');
  ptTitle.className = 'ops-fin-section-title';
  ptTitle.textContent = canSeeActualPaid ? 'PHIẾU THU (PT) \u00b7 PHIẾU CHI (PC)' : 'PHIẾU THU (PT)';
  const ptNote = doc.createElement('div');
  ptNote.className = 'ops-alert ops-alert-blue';
  ptNote.style.marginBottom = '0';
  ptNote.textContent = canSeeActualPaid
    ? 'Chức năng lập, xem và xuất PDF Phiếu thu (PT) / Phiếu chi (PC) cùng đối soát dòng tiền.'
    : 'Xem thông tin thu tiền của đơn hàng theo phạm vi phân quyền.';

  const footHint = doc.createElement('p');
  footHint.className = 'ops-help';
  footHint.textContent = 'Xuất phiếu không thực hiện thu/chi tiền.';
  ptSection.append(ptTitle, ptNote, footHint);

  const footerBtn = doc.createElement('button');
  footerBtn.type = 'button';
  footerBtn.className = 'ops-btn ops-btn-outline';
  footerBtn.textContent = 'Đóng';
  footerBtn.addEventListener('click', closeDrawer);

  modal.append(head, rowsWrap, ptSection, footerBtn);
  backdrop.appendChild(modal);
  rootEl.appendChild(backdrop);

  return { close: closeDrawer };
}

function normalizeRoute(route) {
  const cleaned = String(route || 'dashboard')
    .trim()
    .replace(/^\/?(?:klv)?\/?#?\/?/i, '')
    .replace(/^route=/i, '')
    .split(/[?&]/)[0]
    .trim()
    .toLowerCase();
  const r = cleaned || 'dashboard';
  if (r === 'nhan-vien' || r === 'nhan_vien' || r === 'ops-staff' || r === 'staff-directory') return 'staff';
  if (r === 'khach-hang' || r === 'khach_hang' || r === 'crm' || r === 'ops-customers') return 'customers';
  if (r === 'settings') return 'go-live';
  if (r === 'golive') return 'go-live';
  if (r === 'attendance' || r === 'cham-cong' || r === 'cham_cong' || r === 'lich-truc' || r === 'lich_truc' || r === 'duty-schedule') {
    return 'attendance';
  }
  if (r === 'quy-om' || r === 'quyom' || r === 'rooming' || r === 'allotment' || r === 'allotments' || r === 'allotment-rooming') {
    return 'allotment-rooming';
  }
  if (r === 'director-debt') return 'director_debt';
  if (r === 'reserve-funds') return 'reserve_funds';
  if (r === 'email-signature' || r === 'email_signature' || r === 'chu-ky-email') return 'email-signature';
  if (r === 'gmail-connect' || r === 'gmail_connect' || r === 'ket-noi-gmail' || r === 'gmail-guide') return 'gmail-connect';
  if (ALL_OPS_ROUTES.has(r)) return r;
  return 'dashboard';
}

function resolveDefaultFinanceSubTab(actor) {
  for (const spec of FINANCE_SUBTAB_SPECS) {
    if (canAccessFinanceSubTab(spec.key, actor)) return spec.key;
  }
  return 'vouchers';
}

function renderFallbackFinanceHubView(host, ctx) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  host.innerHTML = '';

  const wrap = doc.createElement('div');
  wrap.className = 'ops-fin-hub-fallback';
  wrap.setAttribute('data-ops-finance-hub-overview', 'true');

  const head = doc.createElement('div');
  head.className = 'ops-fin-hub-head';
  const eyebrow = doc.createElement('p');
  eyebrow.className = 'ops-eyebrow';
  eyebrow.textContent = 'TÀI CHÍNH KHU LÀM VIỆC';
  const title = doc.createElement('h1');
  title.className = 'ops-page-title';
  title.textContent = 'Tổng quan Tài chính';
  head.append(eyebrow, title);

  // Dark "VIEC CUA TOI" card matching Mau 1
  const todoCard = doc.createElement('section');
  todoCard.className = 'ops-fin-todo-card';
  todoCard.setAttribute('aria-label', 'Việc của tôi');
  const todoEyebrow = doc.createElement('div');
  todoEyebrow.className = 'ops-fin-todo-eyebrow';
  todoEyebrow.textContent = 'VIỆC CỦA TÔI';
  const todoSub = doc.createElement('p');
  todoSub.className = 'ops-fin-todo-sub';
  todoSub.textContent = actor.isStrictAccountant
    ? 'Theo dõi Phiếu thu chờ (PTC), giao dịch chưa phân bổ (GD), yêu cầu hóa đơn VAT và đơn chờ kiểm lại.'
    : (actor.isFounderViewer
      ? 'Chế độ Founder xem toàn bộ số liệu tài chính (không lập/điều chỉnh phiếu thay Kế toán).'
      : 'Theo dõi thu tiền, hóa đơn VAT và hoa hồng theo phạm vi phụ trách.');
  todoCard.append(todoEyebrow, todoSub);

  // 4 approved Finance zones (#21 — NO KPI, NO Go-Live!)
  const grid = doc.createElement('div');
  grid.className = 'ops-fin-hub-grid';
  for (const spec of FINANCE_FALLBACK_4ZONE_SPECS) {
    if (!canAccessFinanceSubTab(spec.key, actor)) continue;
    const cardBtn = doc.createElement('button');
    cardBtn.type = 'button';
    cardBtn.className = 'ops-fin-hub-item';
    cardBtn.setAttribute('data-finance-hub-item', spec.key);
    const lbl = doc.createElement('strong');
    lbl.textContent = spec.label;
    const desc = doc.createElement('span');
    desc.textContent = spec.desc;
    cardBtn.append(lbl, desc);
    cardBtn.addEventListener('click', () => ctx.navigate('finance', { ...spec.params }));
    grid.appendChild(cardBtn);
  }

  wrap.append(head, todoCard, grid);
  host.appendChild(wrap);
  return null;
}

export async function openOpsWorkspace({
  initialRoute = 'dashboard',
  params = {},
  getToken,
  actor = null,
  onClose = null,
  client: providedClient = null,
  doc: providedDoc = null,
  preloadedBootstrap = null,
  klvEntryMode = false,
  pollActiveMs = OPS_NOTIF_POLL_ACTIVE_MS,
  pollIdleMs = OPS_NOTIF_POLL_IDLE_MS,
  idleThresholdMs = OPS_NOTIF_IDLE_THRESHOLD_MS,
  pushApi = null,
  firebaseApp = null
} = {}) {
  const doc = providedDoc || globalThis.document;
  if (!doc || !doc.body) throw new Error('OPS_WORKSPACE_DOM_REQUIRED');

  ensureOpsStylesheets(doc);
  ensureOpsLivePillStyles(doc);

  // If already open, reuse existing session and navigate directly
  if (activeWorkspaceHandle && doc.getElementById('tt-ops-root')) {
    await activeWorkspaceHandle.navigate(initialRoute, params);
    return activeWorkspaceHandle;
  }

  const client = providedClient || new OpsClient({ getToken });
  const prevBodyOverflow = doc.body.style.overflow;
  doc.body.style.overflow = 'hidden';

  const sharedUiState = {
    ordersFilter: null,
    ordersScrollTop: 0,
    crmListState: null,
    suppliersCache: null,
    staffCache: null,
    lastFinanceSubTab: 'vouchers',
    lastFinanceParams: null,
    lastSupplierParams: null,
    catalogHotels: [],
    hotelDetailCache: new Map()
  };
  let catalogIndexPromise = null;
  const hotelDetailInFlight = new Map();

  let currentRoute = normalizeRoute(initialRoute);
  let currentRouteParams = params && typeof params === 'object' ? { ...params } : {};
  let activeFinanceSubTab = 'vouchers';
  let currentCleanup = null;
  const navHistoryStack = [];
  let hasMountedInitialRoute = false;
  let bootstrapData = preloadedBootstrap && typeof preloadedBootstrap === 'object' ? preloadedBootstrap : null;
  let effectiveActor = actor && typeof actor === 'object' ? { ...actor } : {};
  if (bootstrapData?.actor && typeof bootstrapData.actor === 'object') {
    effectiveActor = { ...effectiveActor, ...bootstrapData.actor };
  }
  const computeActorScopeSignature = (a) => [
    String(a?.email || '').trim().toLowerCase(),
    String(a?.staffRole || a?.role || '').trim().toLowerCase(),
    String(a?.accountingSubrole || '').trim().toLowerCase(),
    String(a?.pilotPersonaActive || '').trim().toLowerCase(),
    a?.canViewStaff === true ? '1' : '0',
    a?.isSuperAdmin === true ? '1' : '0'
  ].join('|');
  let lastActorScopeSig = computeActorScopeSignature(effectiveActor);
  let isOriginalSuperAdmin = Boolean(
    effectiveActor?.isSuperAdmin === true
    || String(effectiveActor?.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL
  );
  let isClosed = false;
  let routeSeq = 0;
  let notiState = { items: [], unreadCount: 0 };
  let notiShowAll = false;
  let unifiedCtvCounts = {
    actionableCount: 0,
    unassignedCount: 0,
    overdue30mCount: 0,
    ycCount: 0,
    ttCount: 0,
    totalCount: 0
  };
  let overdue30mEscalationCount = 0;
  let pwaDraftRestoredOnce = false;
  let unregisterOpsDraftProvider = null;

  const OPS_SENSITIVE_FIELD_RE = /(?:pass(?:word)?|otp|pin|cvv|cvc|card|token|secret|auth|cookie|credential)/i;

  function getOpsDraftScope() {
    const a = effectiveActor || {};
    const cfg = bootstrapData?.config || {};
    const uid = String(a.uid || a.email || 'anon').trim() || 'anon';
    const role = String(a.staffRole || a.role || (a.isSuperAdmin ? 'super_admin' : 'staff')).trim().toLowerCase() || 'staff';
    const persona = getPilotPersona() || String(a.pilotPersonaActive || '').trim().toLowerCase();
    const personaScope = persona ? `persona_${persona}` : 'self';
    const dataEnv = String(cfg.activeDataEnv || 'pilot').trim().toLowerCase() || 'pilot';
    return { uid, role, personaScope, dataEnv };
  }

  function syncOpsDraftContextGlobals() {
    const scope = getOpsDraftScope();
    try {
      globalThis.__TT_ACTIVE_OPS_DATA_ENV__ = scope.dataEnv;
      globalThis.__TT_OPS_DRAFT_CONTEXT_OVERRIDE__ = getOpsDraftScope;
    } catch (_) {}
    setPwaDraftContextGetter(getOpsDraftScope);
  }

  function hasOpsAttachedFiles(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return false;
    try {
      const fileInputs = container.querySelectorAll('input[type="file"]');
      for (const inp of fileInputs) {
        if (inp && inp.files && inp.files.length > 0) return true;
      }
    } catch (_) {}
    return false;
  }

  function collectOpsDomFormFields(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    const fields = [];
    const controls = container.querySelectorAll('input, select, textarea');
    let idx = 0;
    for (const el of controls) {
      if (fields.length >= 120) break;
      const tag = String(el.tagName || '').toLowerCase();
      const type = tag === 'input' ? String(el.type || 'text').toLowerCase() : tag;
      if (['password', 'file', 'button', 'submit', 'reset', 'image', 'hidden'].includes(type)) continue;
      const id = String(el.id || '').trim();
      const name = String(el.name || '').trim();
      const draftKey = String(el.getAttribute?.('data-pwa-draft-key') || '').trim();
      const ident = `${draftKey} ${id} ${name}`;
      if (OPS_SENSITIVE_FIELD_RE.test(ident)) continue;
      if (type === 'checkbox' || type === 'radio') {
        fields.push({
          tag,
          type,
          id,
          name,
          draftKey,
          index: idx++,
          checked: Boolean(el.checked)
        });
      } else {
        const val = String(el.value ?? '');
        if (val.length > 4000) continue;
        fields.push({
          tag,
          type,
          id,
          name,
          draftKey,
          index: idx++,
          value: val
        });
      }
    }
    return fields;
  }

  function restoreOpsDomFormFields(container, fields) {
    if (!container || !Array.isArray(fields) || !fields.length) return 0;
    const controls = Array.from(container.querySelectorAll('input, select, textarea')).filter((el) => {
      const tag = String(el.tagName || '').toLowerCase();
      const type = tag === 'input' ? String(el.type || 'text').toLowerCase() : tag;
      if (['password', 'file', 'button', 'submit', 'reset', 'image', 'hidden'].includes(type)) return false;
      const ident = `${el.getAttribute?.('data-pwa-draft-key') || ''} ${el.id || ''} ${el.name || ''}`;
      return !OPS_SENSITIVE_FIELD_RE.test(ident);
    });
    const used = new Set();
    let restoredCount = 0;
    for (const item of fields) {
      if (!item || typeof item !== 'object') continue;
      let target = null;
      if (item.draftKey) {
        target = controls.find((el) => !used.has(el) && String(el.getAttribute?.('data-pwa-draft-key') || '') === item.draftKey);
      }
      if (!target && item.id) {
        target = controls.find((el) => !used.has(el) && String(el.id || '') === item.id);
      }
      if (!target && item.name) {
        target = controls.find((el) => !used.has(el) && String(el.name || '') === item.name && String(el.tagName || '').toLowerCase() === item.tag);
      }
      if (!target && Number.isInteger(item.index) && item.index >= 0 && item.index < controls.length && !used.has(controls[item.index])) {
        const cand = controls[item.index];
        if (String(cand.tagName || '').toLowerCase() === item.tag) target = cand;
      }
      if (!target) continue;
      used.add(target);
      try {
        if (item.type === 'checkbox' || item.type === 'radio') {
          target.checked = Boolean(item.checked);
        } else if (typeof item.value === 'string') {
          target.value = item.value;
        }
        // Strictly dispatch local input/change events only; NEVER auto-submit forms, orders, or emails!
        if (typeof globalThis.Event === 'function') {
          target.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
          target.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
        }
        restoredCount++;
      } catch (_) {}
    }
    return restoredCount;
  }

  function hasDirtyOpsWork() {
    if (isClosed) return false;
    const isFormRoute = ['quick-order', 'create-order', 'email-preview', 'order-detail', 'email-signature'].includes(currentRoute);
    const hasOpenModal = Boolean(rootEl.querySelector('.ops-modal'));
    if (!isFormRoute && !hasOpenModal) return false;
    const fields = collectOpsDomFormFields(viewHost);
    return fields.some((f) => typeof f.value === 'string' && f.value.trim().length > 0);
  }

  function captureOpsWorkspaceDraft() {
    if (isClosed) return null;
    const scope = getOpsDraftScope();
    if (klvEntryMode) {
      saveKlvPendingTargetMirror({
        path: '/KLV',
        order: String(currentRouteParams?.orderCode || currentRouteParams?.order || ''),
        comment: String(currentRouteParams?.commentId || currentRouteParams?.comment || ''),
        ts: Date.now()
      }, { uid: scope.uid });
    }
    const cleanParams = sanitizeDraftData(currentRouteParams || {}).data;
    const cleanOrdersFilter = ctx.__opsOrderListState
      ? sanitizeDraftData(ctx.__opsOrderListState).data
      : (sharedUiState.ordersFilter ? sanitizeDraftData(sharedUiState.ordersFilter).data : null);
    return {
      route: currentRoute,
      routeParams: cleanParams,
      activeFinanceSubTab,
      ordersFilter: cleanOrdersFilter,
      scrollTop: mainEl.scrollTop || 0,
      formFields: collectOpsDomFormFields(viewHost),
      klvEntryMode: Boolean(klvEntryMode)
    };
  }

  // Build #tt-ops-root full-screen overlay
  const rootEl = doc.createElement('div');
  rootEl.id = 'tt-ops-root';
  rootEl.setAttribute('data-ops-contract', OPS_UI_CONTRACT_VER);
  if (klvEntryMode) {
    rootEl.setAttribute('data-ops-klv-entry', 'true');
    doc.body.classList?.remove?.('auth-locked');
  }

  // 1. Topbar (v6.8.41 T21-M13: Back button sát trái thanh /KLV)
  const topbar = doc.createElement('header');
  topbar.className = 'ops-topbar';

  const topbarLeft = doc.createElement('div');
  topbarLeft.className = 'ops-topbar-left';

  const topbarBackBtn = doc.createElement('button');
  topbarBackBtn.type = 'button';
  topbarBackBtn.className = 'ops-topbar-back-btn';
  topbarBackBtn.setAttribute('data-ops-back-btn', 'true');
  topbarBackBtn.setAttribute('aria-label', 'Quay lại');
  topbarBackBtn.disabled = true;
  topbarBackBtn.hidden = true;
  topbarBackBtn.appendChild(createNavIconSvg(doc, 'back'));
  const topbarBackLbl = doc.createElement('span');
  topbarBackLbl.className = 'ops-topbar-back-lbl';
  topbarBackLbl.textContent = 'Quay lại';
  topbarBackBtn.appendChild(topbarBackLbl);
  topbarBackBtn.addEventListener('click', () => {
    handleGoBack();
  });

  const brandWrap = doc.createElement('div');
  brandWrap.className = 'ops-brand-wrap';
  const brandMark = doc.createElement('span');
  brandMark.className = 'ops-brand-mark';
  brandMark.textContent = 'TIMES TRAVEL';
  const brandSub = doc.createElement('span');
  brandSub.className = 'ops-brand-sub';
  brandSub.textContent = 'KHU LÀM VIỆC';
  brandWrap.append(brandMark, brandSub);
  topbarLeft.append(topbarBackBtn, brandWrap);

  // Uniform 5-item Desktop Primary Nav (exact order: Dashboard -> Nha cung cap -> Don hang -> Them don -> Tai chinh)
  const desktopNav = doc.createElement('nav');
  desktopNav.className = 'ops-desktop-nav';
  desktopNav.setAttribute('aria-label', 'Điều hướng Khu làm việc');

  const desktopNavBtns = new Map();
  let activePrimaryNavMode = '';

  const topbarRight = doc.createElement('div');
  topbarRight.className = 'ops-topbar-right';

  // Batch 3 (#9): Unified /KLV Yêu cầu CTV badge synced 1:1 with Cổng CTV Sales menu (2 lối vào 1 số đếm)
  const ctvReqQuickBtn = doc.createElement('button');
  ctvReqQuickBtn.type = 'button';
  ctvReqQuickBtn.className = 'ops-nav-btn ops-ctv-req-nav-btn';
  ctvReqQuickBtn.setAttribute('data-klv-ctv-req-entry', '1');
  ctvReqQuickBtn.setAttribute('aria-label', 'Yêu cầu CTV');
  const ctvReqQuickLbl = doc.createElement('span');
  ctvReqQuickLbl.textContent = 'Yêu cầu CTV';
  const ctvReqBadge = doc.createElement('span');
  ctvReqBadge.className = 'ops-noti-badge ops-ctv-req-badge';
  ctvReqBadge.setAttribute('data-klv-ctv-req-badge', '1');
  ctvReqBadge.setAttribute('data-actionable-count', '0');
  ctvReqBadge.hidden = true;
  ctvReqBadge.textContent = '';
  ctvReqQuickBtn.append(ctvReqQuickLbl, ctvReqBadge);
  ctvReqQuickBtn.addEventListener('click', () => {
    navigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS' });
  });

  // Batch 3 (#9): 30-minute overdue Manager escalation Bell indicator
  const overdue30mBtn = doc.createElement('button');
  overdue30mBtn.type = 'button';
  overdue30mBtn.className = 'ops-noti-badge ops-overdue-30m-pill';
  overdue30mBtn.setAttribute('data-ops-overdue-30m-indicator', '1');
  overdue30mBtn.setAttribute('data-overdue-30m-count', '0');
  overdue30mBtn.setAttribute('aria-label', 'Cảnh báo yêu cầu CTV quá 30 phút chưa tiếp nhận');
  overdue30mBtn.style.background = '#FEF3C7';
  overdue30mBtn.style.color = '#92400E';
  overdue30mBtn.style.border = '1px solid #F59E0B';
  overdue30mBtn.style.borderRadius = '999px';
  overdue30mBtn.style.padding = '2px 8px';
  overdue30mBtn.style.fontSize = '11px';
  overdue30mBtn.style.fontWeight = '700';
  overdue30mBtn.style.cursor = 'pointer';
  overdue30mBtn.hidden = true;
  overdue30mBtn.textContent = '';
  overdue30mBtn.addEventListener('click', () => {
    closeTopPopovers();
    navigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS', statusFilter: 'overdue_30m' });
  });

  // Issue #5: Workspace Notification Bell (inline SVG, 0 emoji, 2-way synced via tt-ops-notifications-sync)
  const notiWrap = doc.createElement('div');
  notiWrap.className = 'ops-noti-wrap';

  const notiBtn = doc.createElement('button');
  notiBtn.type = 'button';
  notiBtn.className = 'ops-noti-btn';
  notiBtn.setAttribute('data-ops-noti-bell', 'true');
  notiBtn.setAttribute('aria-label', 'Thông báo Khu làm việc');
  notiBtn.setAttribute('aria-expanded', 'false');
  notiBtn.appendChild(createNavIconSvg(doc, 'bell'));

  const notiBadge = doc.createElement('span');
  notiBadge.className = 'ops-noti-badge';
  notiBadge.setAttribute('data-ops-noti-badge', 'true');
  notiBadge.hidden = true;
  notiBadge.textContent = '0';
  notiBtn.appendChild(notiBadge);

  const notiPop = doc.createElement('div');
  notiPop.className = 'ops-noti-pop ops-noti-popover';
  notiPop.setAttribute('role', 'region');
  notiPop.setAttribute('aria-label', 'Danh sách thông báo nội bộ');
  notiPop.hidden = true;

  const notiHead = doc.createElement('div');
  notiHead.className = 'ops-noti-head';
  const notiHeadTitle = doc.createElement('strong');
  notiHeadTitle.textContent = 'Thông báo nội bộ';
  const notiMarkAllBtn = doc.createElement('button');
  notiMarkAllBtn.type = 'button';
  notiMarkAllBtn.className = 'ops-noti-mark-all';
  notiMarkAllBtn.setAttribute('data-ops-noti-mark-all', 'true');
  notiMarkAllBtn.textContent = 'Đánh dấu đã đọc tất cả';
  notiHead.append(notiHeadTitle, notiMarkAllBtn);

  const notiOverdueBanner = doc.createElement('div');
  notiOverdueBanner.className = 'ops-alert ops-alert-amber';
  notiOverdueBanner.setAttribute('data-ops-overdue-30m-banner', '1');
  notiOverdueBanner.style.margin = '8px 0';
  notiOverdueBanner.style.display = 'flex';
  notiOverdueBanner.style.alignItems = 'center';
  notiOverdueBanner.style.justifyContent = 'space-between';
  notiOverdueBanner.style.gap = '8px';
  notiOverdueBanner.hidden = true;

  // M35.10: Web Push opt-in lives inside "Quản lý -> Cài đặt cá nhân -> Thông báo điện thoại"
  // Collapsed by default to show only [icon] Thông báo điện thoại [status pill] [>]; click expands details.
  const managePushBox = doc.createElement('div');
  managePushBox.className = 'ops-manage-push-box ops-manage-expand-box';
  managePushBox.setAttribute('data-ops-manage-push', '1');
  managePushBox.setAttribute('data-push-state', 'default');

  const managePushHead = doc.createElement('button');
  managePushHead.type = 'button';
  managePushHead.className = 'ops-manage-row ops-manage-row-toggle ops-manage-push-head';
  managePushHead.setAttribute('data-ops-push-toggle', '1');
  managePushHead.setAttribute('aria-expanded', 'false');
  managePushHead.setAttribute('aria-controls', 'ops-manage-push-drawer');
  const managePushIconBox = doc.createElement('span');
  managePushIconBox.className = 'ops-manage-icon-box';
  managePushIconBox.setAttribute('aria-hidden', 'true');
  managePushIconBox.appendChild(createManageIconSvg(doc, 'push'));
  const managePushTitle = doc.createElement('span');
  managePushTitle.className = 'ops-manage-row-label ops-manage-push-title';
  managePushTitle.textContent = 'Thông báo điện thoại';
  const managePushStatusBadge = doc.createElement('span');
  managePushStatusBadge.className = 'ops-manage-push-status is-off';
  managePushStatusBadge.setAttribute('data-ops-push-status-badge', '1');
  managePushStatusBadge.textContent = 'Chưa bật';
  const managePushChevron = doc.createElement('span');
  managePushChevron.className = 'ops-manage-row-chevron';
  managePushChevron.setAttribute('aria-hidden', 'true');
  managePushChevron.appendChild(createManageIconSvg(doc, 'chevron-right'));
  managePushHead.append(managePushIconBox, managePushTitle, managePushStatusBadge, managePushChevron);

  const managePushDrawer = doc.createElement('div');
  managePushDrawer.id = 'ops-manage-push-drawer';
  managePushDrawer.className = 'ops-manage-expand-body ops-manage-push-drawer';
  managePushDrawer.setAttribute('data-ops-push-drawer', '1');
  managePushDrawer.hidden = true;

  const managePushActionBtn = doc.createElement('button');
  managePushActionBtn.type = 'button';
  managePushActionBtn.setAttribute('role', 'menuitem');
  managePushActionBtn.className = 'ops-manage-push-action';
  managePushActionBtn.setAttribute('data-ops-push-btn', '1');
  managePushActionBtn.setAttribute('data-push-state', 'default');
  managePushActionBtn.setAttribute('aria-label', 'Thông báo điện thoại');
  managePushActionBtn.textContent = 'Bật thông báo điện thoại';

  const managePushTestBtn = doc.createElement('button');
  managePushTestBtn.type = 'button';
  managePushTestBtn.className = 'ops-manage-push-test';
  managePushTestBtn.setAttribute('data-ops-push-test-btn', '1');
  managePushTestBtn.textContent = 'Gửi thử thông báo lên máy này';
  managePushTestBtn.hidden = true;

  const managePushNote = doc.createElement('p');
  managePushNote.className = 'ops-manage-push-note';
  managePushNote.setAttribute('data-ops-push-note', '1');
  managePushNote.textContent = 'Bật 1 lần trên từng thiết bị để nhận cảnh báo khi đóng ứng dụng. Chuông Web và email vẫn hoạt động độc lập.';

  const managePushGuide = doc.createElement('details');
  managePushGuide.className = 'ops-manage-push-guide';
  managePushGuide.setAttribute('data-ops-push-guide', '1');
  const managePushGuideSummary = doc.createElement('summary');
  managePushGuideSummary.textContent = 'Hướng dẫn cài App & bật thông báo (iPhone / Android)';
  const managePushGuideBody = doc.createElement('div');
  managePushGuideBody.className = 'ops-manage-push-guide-body';
  const guideWarn = doc.createElement('p');
  guideWarn.className = 'ops-manage-push-guide-warn';
  guideWarn.textContent = 'Quan trọng: Hạn chế mở link trực tiếp từ Zalo, Messenger hoặc tab Safari rồi bấm bật luôn — nên cài App Times CTV ra màn hình chính trước.';
  const guideIos = doc.createElement('p');
  guideIos.className = 'ops-manage-push-guide-sec';
  const guideIosStrong = doc.createElement('strong');
  guideIosStrong.textContent = 'iPhone / iPad (iOS 16.4 trở lên): ';
  guideIos.append(
    guideIosStrong,
    'Mở ctv.timestravel.vn bằng Safari -> bấm Chia sẻ -> Thêm vào MH chính -> mở icon Times CTV ngoài màn hình chính -> Quản lý -> Thông báo điện thoại -> Bật thông báo (Cho phép).'
  );
  const guideAndroid = doc.createElement('p');
  guideAndroid.className = 'ops-manage-push-guide-sec';
  const guideAndroidStrong = doc.createElement('strong');
  guideAndroidStrong.textContent = 'Android (Chrome / Edge): ';
  guideAndroid.append(
    guideAndroidStrong,
    'Mở ctv.timestravel.vn bằng Chrome -> bấm dấu ba chấm -> Cài đặt ứng dụng / Thêm vào màn hình chính -> mở App từ màn hình chính -> bật thông báo. Máy Xiaomi/OPPO/Vivo nên tắt hạn chế pin cho Chrome/Times CTV.'
  );
  managePushGuideBody.append(guideWarn, guideIos, guideAndroid);
  managePushGuide.append(managePushGuideSummary, managePushGuideBody);

  managePushDrawer.append(managePushActionBtn, managePushTestBtn, managePushNote, managePushGuide);
  managePushBox.append(managePushHead, managePushDrawer);

  const notiList = doc.createElement('div');
  notiList.className = 'ops-noti-list';

  const notiFoot = doc.createElement('div');
  notiFoot.className = 'ops-noti-foot ops-noti-footer';
  notiFoot.setAttribute('data-ops-noti-footer', 'true');
  const notiViewAllBtn = doc.createElement('button');
  notiViewAllBtn.type = 'button';
  notiViewAllBtn.className = 'ops-noti-mark-all';
  notiViewAllBtn.setAttribute('data-ops-noti-view-all', 'true');
  notiViewAllBtn.textContent = 'Xem tất cả';
  const notiClearAllBtn = doc.createElement('button');
  notiClearAllBtn.type = 'button';
  notiClearAllBtn.className = 'ops-noti-clear-all';
  notiClearAllBtn.setAttribute('data-action', 'clear-all-notifications');
  notiClearAllBtn.textContent = 'Xóa tất cả';
  notiFoot.append(notiViewAllBtn, notiClearAllBtn);

  notiPop.append(notiHead, notiOverdueBanner, notiList, notiFoot);
  notiWrap.append(notiBtn, notiPop);

  // Issue #6: Topbar "Quan ly" dropdown menu (Chi tieu KPI, Cai dat & Go-Live, Nhan vien)
  const manageWrap = doc.createElement('div');
  manageWrap.className = 'ops-manage-wrap';
  manageWrap.hidden = true;

  const manageBtn = doc.createElement('button');
  manageBtn.type = 'button';
  manageBtn.className = 'ops-manage-btn';
  manageBtn.setAttribute('data-ops-manage-menu', 'true');
  manageBtn.setAttribute('aria-haspopup', 'menu');
  manageBtn.setAttribute('aria-expanded', 'false');
  manageBtn.appendChild(createNavIconSvg(doc, 'manage'));
  const manageLbl = doc.createElement('span');
  manageLbl.textContent = 'Quản lý';
  manageBtn.appendChild(manageLbl);
  const manageCaret = createNavIconSvg(doc, 'chevron');
  manageCaret.setAttribute('class', 'ops-manage-caret');
  manageBtn.appendChild(manageCaret);

  const managePop = doc.createElement('div');
  managePop.className = 'ops-manage-pop';
  managePop.setAttribute('role', 'menu');
  managePop.hidden = true;
  manageWrap.append(manageBtn, managePop);

  const actorChip = doc.createElement('div');
  actorChip.className = 'ops-actor-chip';
  const actorNameSpan = doc.createElement('span');
  const actorRoleSpan = doc.createElement('span');
  actorRoleSpan.className = 'ops-actor-role';
  actorChip.append(actorNameSpan, actorRoleSpan);

  const exitBtn = doc.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'ops-exit-btn';
  exitBtn.setAttribute('data-ops-exit', 'true');
  exitBtn.appendChild(createNavIconSvg(doc, 'back'));
  const exitLbl = doc.createElement('span');
  exitLbl.className = 'ops-exit-lbl-desktop';
  exitLbl.textContent = 'Về Cổng CTV';
  const exitMobileLbl = doc.createElement('span');
  exitMobileLbl.className = 'ops-exit-lbl-mobile';
  exitMobileLbl.textContent = 'Quay lại';
  exitBtn.append(exitLbl, exitMobileLbl);
  exitBtn.addEventListener('click', () => closeWorkspace());

  topbarRight.append(ctvReqQuickBtn, overdue30mBtn, notiWrap, manageWrap, actorChip, exitBtn);

  // M24 (v6.11.77): Subtle gold apricot blossom SVG corners inside /KLV ruby header (pointer-events: none, z-index: 0)
  const tetTopbarDecor = doc.createElement('div');
  tetTopbarDecor.className = 'tt-tet-topbar-decor';
  tetTopbarDecor.setAttribute('data-tet-layer', 'header-blossoms');
  tetTopbarDecor.setAttribute('aria-hidden', 'true');
  tetTopbarDecor.style.pointerEvents = 'none';
  tetTopbarDecor.innerHTML = `${buildTetCornerBlossomSvg('left')}${buildTetCornerBlossomSvg('right')}`;

  topbar.append(tetTopbarDecor, topbarLeft, desktopNav, topbarRight);

  // M24 (v6.11.77): Tết Đinh Mùi 2027 theme & animation controls inside "Quản lý -> Cài đặt cá nhân"
  // Collapsed by default to show only [icon] Giao diện Tết 2027 [status pill] [>]; click expands actions.
  const manageTetBox = doc.createElement('div');
  manageTetBox.className = 'ops-manage-tet-box ops-manage-expand-box';
  manageTetBox.setAttribute('data-ops-manage-tet', '1');

  const manageTetHead = doc.createElement('button');
  manageTetHead.type = 'button';
  manageTetHead.className = 'ops-manage-row ops-manage-row-toggle ops-manage-tet-head';
  manageTetHead.setAttribute('data-ops-tet-toggle', '1');
  manageTetHead.setAttribute('aria-expanded', 'false');
  manageTetHead.setAttribute('aria-controls', 'ops-manage-tet-drawer');
  const manageTetIconBox = doc.createElement('span');
  manageTetIconBox.className = 'ops-manage-icon-box';
  manageTetIconBox.setAttribute('aria-hidden', 'true');
  manageTetIconBox.appendChild(createManageIconSvg(doc, 'tet'));
  const manageTetTitle = doc.createElement('span');
  manageTetTitle.className = 'ops-manage-row-label ops-manage-tet-title';
  manageTetTitle.textContent = 'Giao diện Tết 2027';
  const manageTetStatusBadge = doc.createElement('span');
  manageTetStatusBadge.className = 'ops-manage-tet-status is-on';
  manageTetStatusBadge.setAttribute('data-tet-status-badge', '1');
  manageTetStatusBadge.textContent = 'Đang bật';
  const manageTetChevron = doc.createElement('span');
  manageTetChevron.className = 'ops-manage-row-chevron';
  manageTetChevron.setAttribute('aria-hidden', 'true');
  manageTetChevron.appendChild(createManageIconSvg(doc, 'chevron-right'));
  manageTetHead.append(manageTetIconBox, manageTetTitle, manageTetStatusBadge, manageTetChevron);

  const manageTetDrawer = doc.createElement('div');
  manageTetDrawer.id = 'ops-manage-tet-drawer';
  manageTetDrawer.className = 'ops-manage-expand-body ops-manage-tet-drawer';
  manageTetDrawer.setAttribute('data-ops-tet-drawer', '1');
  manageTetDrawer.hidden = true;

  const manageTetActions = doc.createElement('div');
  manageTetActions.className = 'ops-manage-tet-actions';

  const manageTetPauseBtn = doc.createElement('button');
  manageTetPauseBtn.type = 'button';
  manageTetPauseBtn.className = 'ops-manage-tet-btn';
  manageTetPauseBtn.setAttribute('data-tet-action', 'toggle-pause');
  manageTetPauseBtn.setAttribute('aria-pressed', 'false');
  manageTetPauseBtn.textContent = 'Tạm dừng hiệu ứng';

  const manageTetToggleBtn = doc.createElement('button');
  manageTetToggleBtn.type = 'button';
  manageTetToggleBtn.className = 'ops-manage-tet-btn is-secondary';
  manageTetToggleBtn.setAttribute('data-tet-action', 'toggle-theme');
  manageTetToggleBtn.setAttribute('aria-pressed', 'true');
  manageTetToggleBtn.textContent = 'Tắt giao diện Tết';

  manageTetActions.append(manageTetPauseBtn, manageTetToggleBtn);
  manageTetDrawer.appendChild(manageTetActions);
  manageTetBox.append(manageTetHead, manageTetDrawer);

  function setPushDrawerExpanded(expanded) {
    const open = Boolean(expanded);
    managePushDrawer.hidden = !open;
    managePushHead.setAttribute('aria-expanded', String(open));
    managePushBox.classList.toggle('is-expanded', open);
  }

  function setTetDrawerExpanded(expanded) {
    const open = Boolean(expanded);
    manageTetDrawer.hidden = !open;
    manageTetHead.setAttribute('aria-expanded', String(open));
    manageTetBox.classList.toggle('is-expanded', open);
  }

  function collapseManageDrawers() {
    setPushDrawerExpanded(false);
    setTetDrawerExpanded(false);
  }

  managePushHead.addEventListener('click', (ev) => {
    ev.stopPropagation();
    setPushDrawerExpanded(managePushDrawer.hidden);
  });

  manageTetHead.addEventListener('click', (ev) => {
    ev.stopPropagation();
    setTetDrawerExpanded(manageTetDrawer.hidden);
  });

  // 2. Pilot / Preview Banner (hidden in pre-2027 LIVE mode where compact pill replaces it)
  const pilotBanner = doc.createElement('div');
  pilotBanner.className = 'ops-pilot-banner';
  pilotBanner.hidden = true;

  // 2a. Compact LIVE pill fallback strip (kept permanently hidden with 0px reserved height in v6.11.78 Rev 2)
  const livePillFallbackBar = doc.createElement('div');
  livePillFallbackBar.className = 'ops-live-pill-fallback-bar';
  livePillFallbackBar.setAttribute('data-ops-live-pill-fallback-bar', '1');
  livePillFallbackBar.hidden = true;
  livePillFallbackBar.style.display = 'none';

  // 2b. Pilot Persona Switcher Bar (strictly activeDataEnv === 'pilot' && SuperAdmin)
  const personaBar = doc.createElement('div');
  personaBar.className = 'ops-persona-bar';
  personaBar.setAttribute('data-ops-pilot-persona-bar', 'true');
  personaBar.hidden = true;

  // 3. Main scrollable host
  const mainEl = doc.createElement('main');
  mainEl.className = 'ops-main';

  // M24 (v6.11.78 Rev 1): Dedicated centered serif ruby-red welcome banner right below header & above page title
  // Shown ONLY on dashboard and orders (incl. Yêu cầu CTV tab); hidden with 0px height on all other routes
  const tetWelcomeBanner = doc.createElement('div');
  tetWelcomeBanner.className = 'tt-tet-welcome-banner';
  tetWelcomeBanner.setAttribute('data-tet-banner', '1');
  tetWelcomeBanner.innerHTML = buildTetWelcomeBannerMarkup();
  tetWelcomeBanner.hidden = true;

  const viewHost = doc.createElement('div');
  viewHost.className = 'ops-view-host';

  // M24 (v6.11.77): Compact utility bar with "Tạm dừng hiệu ứng" / "Bật hiệu ứng" inside /KLV main scroll area
  const tetUtilityBar = doc.createElement('div');
  tetUtilityBar.className = 'tt-tet-utility-bar';
  tetUtilityBar.setAttribute('data-tet-utility-bar', '1');
  const tetUtilityPauseBtn = doc.createElement('button');
  tetUtilityPauseBtn.type = 'button';
  tetUtilityPauseBtn.className = 'tt-tet-pause-btn';
  tetUtilityPauseBtn.setAttribute('data-tet-action', 'toggle-pause');
  tetUtilityPauseBtn.setAttribute('aria-pressed', 'false');
  tetUtilityPauseBtn.textContent = 'Tạm dừng hiệu ứng';
  tetUtilityBar.appendChild(tetUtilityPauseBtn);

  mainEl.append(tetWelcomeBanner, viewHost, tetUtilityBar);

  // 4. Primary Mobile Bottom Navigation (5 items standard / 4 for KTTH & KTTT / 3 dedicated for Tax Accountant)
  const bottomNav = doc.createElement('nav');
  bottomNav.className = 'ops-bottom-nav ops-bottom-nav-5';
  bottomNav.setAttribute('aria-label', 'Điều hướng nhanh trên điện thoại');

  const bottomNavBtns = new Map();

  function syncPrimaryNavSpecs() {
    const isTaxNav = isTaxAccountantShellActor(effectiveActor);
    const desiredMode = isTaxNav ? 'tax_3' : 'standard_5';
    if (activePrimaryNavMode === desiredMode && desktopNavBtns.size > 0 && bottomNavBtns.size > 0) {
      return;
    }
    activePrimaryNavMode = desiredMode;
    const specs = isTaxNav ? TAX_ACCOUNTANT_PRIMARY_NAV_SPECS : PRIMARY_NAV_SPECS;

    desktopNav.innerHTML = '';
    desktopNavBtns.clear();
    desktopNav.setAttribute('data-nav-mode', desiredMode);
    for (const item of specs) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `ops-nav-btn${item.extraClass ? ` ${item.extraClass}` : ''}`;
      b.setAttribute('data-nav-route', item.route);
      b.textContent = item.label;
      b.addEventListener('click', () => navigate(item.route, {}));
      desktopNavBtns.set(item.route, b);
      desktopNav.appendChild(b);
    }

    bottomNav.innerHTML = '';
    bottomNavBtns.clear();
    bottomNav.setAttribute('data-nav-mode', desiredMode);
    for (const item of specs) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `ops-bnav-btn${item.extraClass ? ` ${item.extraClass}` : ''}`;
      b.setAttribute('data-bnav-route', item.route);
      b.appendChild(createNavIconSvg(doc, item.icon));
      const lbl = doc.createElement('span');
      lbl.className = 'ops-bnav-lbl';
      lbl.textContent = item.mobileLabel || item.label;
      b.appendChild(lbl);
      b.addEventListener('click', () => navigate(item.route, {}));
      bottomNavBtns.set(item.route, b);
      bottomNav.appendChild(b);
    }
  }
  syncPrimaryNavSpecs();

  // 5. Toast stack
  const toastStack = doc.createElement('div');
  toastStack.className = 'ops-toast-stack';
  toastStack.setAttribute('aria-live', 'polite');

  rootEl.append(topbar, pilotBanner, personaBar, livePillFallbackBar, mainEl, bottomNav, toastStack);
  doc.body.appendChild(rootEl);

  // M24 (v6.11.78 Rev 1): Initialize strictly scoped #tt-ops-root.tt-tet-2027 theme & canvas fireworks controller
  let lastTetConfigEnabled = resolveTetThemeConfigEnabled(bootstrapData);
  let tetThemeHandle = initOpsTetTheme(rootEl, { enabled: lastTetConfigEnabled });
  let tetMotionMediaCleanup = null;

  function syncTetWelcomeBannerVisibility() {
    if (isClosed) return;
    const st = getOpsTetState();
    const isBannerRoute = currentRoute === 'dashboard' || currentRoute === 'orders';
    tetWelcomeBanner.hidden = !(st.enabled && isBannerRoute);
  }

  function syncTetUiControls() {
    if (isClosed) return;
    const st = getOpsTetState();
    tetTopbarDecor.hidden = !st.enabled;
    tetUtilityBar.hidden = !st.enabled;

    const pauseLabel = st.paused ? 'Bật hiệu ứng' : 'Tạm dừng hiệu ứng';
    tetUtilityPauseBtn.textContent = pauseLabel;
    tetUtilityPauseBtn.setAttribute('aria-pressed', st.paused ? 'true' : 'false');
    tetUtilityPauseBtn.setAttribute('data-tet-paused', st.paused ? '1' : '0');

    manageTetPauseBtn.textContent = pauseLabel;
    manageTetPauseBtn.setAttribute('aria-pressed', st.paused ? 'true' : 'false');
    manageTetPauseBtn.hidden = !st.enabled;

    manageTetToggleBtn.textContent = st.enabled ? 'Tắt giao diện Tết' : 'Bật giao diện Tết';
    manageTetToggleBtn.setAttribute('aria-pressed', st.enabled ? 'true' : 'false');
    manageTetToggleBtn.disabled = !st.configEnabled;

    if (!st.configEnabled) {
      manageTetStatusBadge.textContent = 'Đang tắt hệ thống';
      manageTetStatusBadge.className = 'ops-manage-tet-status is-off';
    } else if (!st.enabled) {
      manageTetStatusBadge.textContent = 'Đang tắt';
      manageTetStatusBadge.className = 'ops-manage-tet-status is-off';
    } else if (st.paused) {
      manageTetStatusBadge.textContent = 'Tạm dừng';
      manageTetStatusBadge.className = 'ops-manage-tet-status is-paused';
    } else {
      manageTetStatusBadge.textContent = 'Đang bật';
      manageTetStatusBadge.className = 'ops-manage-tet-status is-on';
    }

    syncTetWelcomeBannerVisibility();
  }

  function syncTetThemeConfig() {
    const nextConfigEnabled = resolveTetThemeConfigEnabled(bootstrapData);
    if (nextConfigEnabled !== lastTetConfigEnabled) {
      lastTetConfigEnabled = nextConfigEnabled;
      tetThemeHandle = initOpsTetTheme(rootEl, { enabled: lastTetConfigEnabled });
    }
    syncTetUiControls();
  }

  function handleToggleTetPaused(forceState) {
    const st = toggleTetAnimationPaused(forceState);
    syncTetUiControls();
    if (st.enabled && st.reducedMotion && !st.userPaused) {
      showToast('Thiết bị đang bật giảm chuyển động nên hiệu ứng nền tự động tạm dừng.', 'info');
    }
    return st;
  }

  function handleToggleTetEnabled(forceState) {
    const st = toggleTetThemeEnabled(forceState);
    syncTetUiControls();
    return st;
  }

  tetUtilityPauseBtn.addEventListener('click', () => {
    handleToggleTetPaused();
  });
  manageTetPauseBtn.addEventListener('click', () => {
    handleToggleTetPaused();
  });
  manageTetToggleBtn.addEventListener('click', () => {
    handleToggleTetEnabled();
  });

  try {
    if (typeof globalThis.matchMedia === 'function') {
      const tetMotionMq = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
      const onTetMotionChange = () => {
        syncTetUiControls();
      };
      if (typeof tetMotionMq.addEventListener === 'function') {
        tetMotionMq.addEventListener('change', onTetMotionChange);
        tetMotionMediaCleanup = () => tetMotionMq.removeEventListener('change', onTetMotionChange);
      } else if (typeof tetMotionMq.addListener === 'function') {
        tetMotionMq.addListener(onTetMotionChange);
        tetMotionMediaCleanup = () => tetMotionMq.removeListener(onTetMotionChange);
      }
    }
  } catch (_) {}

  syncTetUiControls();

  function closeLivePillPopovers() {
    const pops = rootEl.querySelectorAll('.ops-live-pill-pop');
    for (const pEl of pops) pEl.hidden = true;
    const btns = rootEl.querySelectorAll('[data-action="toggle-ops-live-pill"]');
    for (const bEl of btns) bEl.setAttribute('aria-expanded', 'false');
  }

  function closeTopPopovers() {
    if (!notiPop.hidden) {
      notiPop.hidden = true;
      notiBtn.setAttribute('aria-expanded', 'false');
    }
    if (!managePop.hidden) {
      managePop.hidden = true;
      manageBtn.setAttribute('aria-expanded', 'false');
    }
    collapseManageDrawers();
    closeLivePillPopovers();
  }

  function showToast(message, type = 'info', opts = null) {
    if (isClosed || !message) return null;
    const t = doc.createElement('div');
    t.className = `ops-toast${type && type !== 'info' ? ` is-${type}` : ''}`;
    if (opts && opts.dataAttr) {
      t.setAttribute(opts.dataAttr, 'true');
    }
    const msgSpan = doc.createElement('span');
    msgSpan.textContent = String(message);
    t.appendChild(msgSpan);
    if (opts && typeof opts.actionLabel === 'string' && typeof opts.onAction === 'function') {
      const actBtn = doc.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'ops-btn ops-btn-outline';
      actBtn.style.marginLeft = '10px';
      actBtn.style.padding = '3px 9px';
      actBtn.style.fontSize = '12px';
      actBtn.setAttribute('data-ops-toast-action', 'true');
      actBtn.textContent = opts.actionLabel;
      actBtn.addEventListener('click', () => {
        if (t.parentNode) t.parentNode.removeChild(t);
        try { opts.onAction(); } catch (_) {}
      });
      t.appendChild(actBtn);
    }
    toastStack.appendChild(t);
    const ttl = Number(opts?.durationMs) > 0 ? Number(opts.durationMs) : 3600;
    setTimeout(() => {
      if (t.parentNode) t.parentNode.removeChild(t);
    }, ttl);
    return t;
  }

  function broadcastNotificationsSync(source = 'ops_workspace') {
    try {
      const win = globalThis.window;
      if (win && typeof win.dispatchEvent === 'function' && typeof win.CustomEvent === 'function') {
        win.dispatchEvent(new win.CustomEvent(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, {
          detail: {
            items: notiState.items,
            notifications: notiState.items,
            unreadCount: notiState.unreadCount,
            source
          }
        }));
      }
    } catch (_) {}
  }

  async function markNotificationsRead(idsOrOpts = []) {
    const isAllFlag = idsOrOpts === 'all'
      || (idsOrOpts && typeof idsOrOpts === 'object' && !Array.isArray(idsOrOpts) && idsOrOpts.all === true);
    const idList = Array.isArray(idsOrOpts)
      ? idsOrOpts.filter(Boolean)
      : (Array.isArray(idsOrOpts?.ids) ? idsOrOpts.ids.filter(Boolean) : []);
    const idSet = new Set(idList);
    const markAll = isAllFlag || (!Array.isArray(idsOrOpts) ? false : idList.length === 0);
    notiState = {
      items: notiState.items.map((n) => (markAll || idSet.has(n.id) ? { ...n, read: true } : n)),
      unreadCount: markAll ? 0 : notiState.items.filter((n) => !n.read && !idSet.has(n.id)).length
    };
    renderNotificationsUi();
    broadcastNotificationsSync('ops_workspace');
    try {
      if (typeof client.markOpsNotificationsRead === 'function') {
        await client.markOpsNotificationsRead(markAll ? { all: true } : idList);
      }
    } catch (_) {}
  }

  function routeNotificationDeepLink(item) {
    if (!item || typeof item !== 'object') return;
    const kindLower = String(item.kind || item.type || '').trim().toLowerCase();
    const proposalNo = String(item.proposalNo || item.proposalId || '').trim().toUpperCase();
    const voucherNo = String(item.voucherNo || item.voucherId || '').trim().toUpperCase();

    // v6.11.65 (Hạng mục 11 & 12): Catch disbursement_* BEFORE orderCode — open modal directly on current screen (0 navigation!)
    if (
      kindLower === 'disbursement_proposal_submitted'
      || kindLower === 'disbursement_proposal_approved'
      || kindLower === 'disbursement_proposal_returned'
      || kindLower === 'disbursement_pc_issued'
      || kindLower.startsWith('disbursement_')
    ) {
      const modalCtx = {
        doc,
        actor: effectiveActor,
        client,
        onToast: showToast,
        onNavigate: navigate,
        onRefreshNotifications: () => refreshOpsNotifications()
      };
      if (kindLower === 'disbursement_proposal_submitted') {
        import('./OpsOutsideVoucherModal.js').then((mod) => {
          if (typeof mod?.openDisbursementApprovalModal === 'function') {
            mod.openDisbursementApprovalModal(modalCtx, {
              proposalNo,
              dncNo: proposalNo,
              orderCode: item.orderCode || '',
              amountVnd: item.amountVnd || 0,
              createdByName: item.authorName || '',
              createdAt: item.createdAt || ''
            }, {
              fromNotification: true,
              onResolved: () => {
                refreshOpsNotifications();
                const winRef = doc.defaultView || globalThis.window;
                if (typeof winRef?.dispatchEvent === 'function' && typeof winRef?.CustomEvent === 'function') {
                  winRef.dispatchEvent(new winRef.CustomEvent('tt-ops-disbursement-updated', { detail: { proposalNo } }));
                }
              }
            });
          }
        }).catch(() => {});
        return;
      }
      if (kindLower === 'disbursement_pc_issued' || kindLower === 'disbursement_proposal_approved') {
        const navPromise = navigate('finance', {
          section: 'payment',
          subTab: 'pending_transfer',
          voucherNo,
          pcNo: voucherNo,
          proposalNo,
          autoOpenPcModal: false
        });
        Promise.resolve(navPromise).catch(() => {}).finally(() => {
          if (isClosed) return;
          import('./OpsOutsideVoucherModal.js').then((mod) => {
            if (isClosed) return;
            if (typeof mod?.openPaymentVoucherDetailModal === 'function') {
              mod.openPaymentVoucherDetailModal(modalCtx, {
                voucherNo,
                linkedPcVoucherNo: voucherNo,
                proposalNo,
                dncNo: proposalNo,
                orderCode: item.orderCode || '',
                amountVnd: item.amountVnd || 0,
                transferCopyText: item.transferCopyText || '',
                approvedByName: item.authorName || 'Founder',
                status: 'approved_pending_transfer'
              }, {
                fromNotification: true,
                onUpdated: () => {
                  const winRef = doc.defaultView || globalThis.window;
                  if (typeof winRef?.dispatchEvent === 'function' && typeof winRef?.CustomEvent === 'function') {
                    winRef.dispatchEvent(new winRef.CustomEvent('tt-ops-disbursement-updated', { detail: { proposalNo, voucherNo } }));
                  }
                }
              });
            }
          }).catch(() => {});
        });
        return;
      }
      navigate('finance', {
        section: 'payment',
        subTab: 'my_proposals',
        dncNo: proposalNo
      });
      return;
    }

    let orderCode = String(item.orderCode || '').trim();
    let commentId = String(item.commentId || '').trim();
    let requestId = String(item.requestId || '').trim();
    if ((!orderCode && !requestId) && item.linkUrl) {
      try {
        const parsed = new URL(item.linkUrl, 'https://ctv.timestravel.vn');
        orderCode = orderCode || String(parsed.searchParams.get('order') || '').trim();
        commentId = commentId || String(parsed.searchParams.get('comment') || '').trim();
        requestId = requestId || String(parsed.searchParams.get('requestId') || '').trim();
      } catch (_) {}
    }
    if (orderCode) {
      navigate('order-detail', {
        orderCode,
        commentId,
        openComments: Boolean(commentId || String(item.kind || '').includes('comment') || String(item.kind || '').includes('edit_request'))
      });
    } else if (requestId) {
      const isSupportReq = /^TT-/i.test(requestId)
        || String(item.kind || '').toLowerCase().includes('support')
        || String(item.category || '').toLowerCase() === 'support_feedback';
      navigate('orders', {
        requestId,
        openCtvRequestId: requestId,
        tab: 'ctv_requests',
        orderType: 'CTV_REQUESTS',
        ...(isSupportReq ? { category: 'support_feedback' } : {})
      });
    }
  }

  function renderNotificationsUi() {
    const unread = Math.max(0, Number(notiState.unreadCount) || 0);
    const isReadOnlyActor = Boolean(
      effectiveActor?.isPilotPersonaReadOnly === true
      || effectiveActor?.isPersonaReadOnly === true
    );
    notiBadge.hidden = unread <= 0;
    notiBadge.textContent = unread > 99 ? '99+' : String(unread);
    notiMarkAllBtn.disabled = unread <= 0;
    notiViewAllBtn.textContent = notiShowAll ? 'Thu gọn' : 'Xem tất cả';
    notiViewAllBtn.hidden = notiState.items.length === 0;
    notiClearAllBtn.disabled = notiState.items.length === 0 || isReadOnlyActor;

    notiList.innerHTML = '';
    if (!notiState.items.length) {
      const empty = doc.createElement('p');
      empty.className = 'ops-noti-empty';
      empty.textContent = 'Chưa có thông báo bình luận hay yêu cầu mới.';
      notiList.appendChild(empty);
      return;
    }

    const visibleItems = notiShowAll ? notiState.items : notiState.items.slice(0, 10);
    for (const item of visibleItems) {
      const card = doc.createElement('div');
      card.className = `ops-noti-item${item.read ? '' : ' is-unread'}`;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('data-ops-noti-id', item.id);
      if (item.linkUrl) card.setAttribute('data-ops-noti-link', item.linkUrl);

      const topRow = doc.createElement('div');
      topRow.className = 'ops-noti-item-top';
      const tagMeta = getOpsNotificationTagMeta(item.kind);
      const tag = doc.createElement('span');
      tag.className = `ops-noti-tag${tagMeta.cls}`;
      tag.textContent = tagMeta.label;

      const isDisbItem = String(item.kind || item.type || '').trim().toLowerCase().startsWith('disbursement_');
      const codeEl = doc.createElement('strong');
      codeEl.className = 'ops-noti-code';
      if (isDisbItem) {
        const dnc = item.proposalNo || item.proposalId || '';
        const pc = item.voucherNo || item.voucherId || '';
        codeEl.textContent = (pc && dnc)
          ? `${dnc} đã duyệt \u00b7 ${pc}`
          : (item.title || dnc || pc || 'Duyệt chi');
      } else {
        codeEl.textContent = item.orderCode || item.requestId || item.title || 'Thông báo';
      }
      topRow.append(tag, codeEl);

      if (item.channel) {
        const chTag = doc.createElement('span');
        chTag.className = 'ops-noti-tag';
        chTag.textContent = String(item.channel).toUpperCase();
        topRow.appendChild(chTag);
      }

      if (!item.read && item.id) {
        const markOneBtn = doc.createElement('button');
        markOneBtn.type = 'button';
        markOneBtn.className = 'ops-noti-mark-all';
        markOneBtn.style.marginLeft = 'auto';
        markOneBtn.setAttribute('data-ops-noti-mark-one', item.id);
        markOneBtn.textContent = 'Đã đọc';
        markOneBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          markNotificationsRead([item.id]);
        });
        topRow.appendChild(markOneBtn);
      }

      const msgEl = doc.createElement('div');
      msgEl.className = 'ops-noti-msg';
      if (isDisbItem && item.amountVnd > 0 && (item.voucherNo || item.voucherId)) {
        const amtStr = `${String(Math.round(item.amountVnd)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}đ`;
        msgEl.textContent = `${amtStr} \u00b7 Chờ chuyển`;
      } else {
        msgEl.textContent = item.message || item.title || 'Có cập nhật mới.';
      }

      const metaEl = doc.createElement('div');
      metaEl.className = 'ops-noti-meta';
      metaEl.style.display = 'flex';
      metaEl.style.alignItems = 'center';
      metaEl.style.gap = '6px';
      const metaLeft = doc.createElement('span');
      metaLeft.textContent = [item.authorName, formatShortTime(item.createdAt)].filter(Boolean).join(' \u00b7 ');
      metaEl.appendChild(metaLeft);
      if (isDisbItem) {
        const cue = doc.createElement('span');
        cue.className = 'ops-noti-action-cue';
        const kl = String(item.kind || item.type || '').trim().toLowerCase();
        cue.textContent = kl === 'disbursement_proposal_submitted' ? 'Duyệt \u203a' : 'Mở phiếu \u203a';
        metaEl.appendChild(cue);
      }

      const openItem = () => {
        closeTopPopovers();
        if (item.id && !item.read) {
          markNotificationsRead([item.id]);
        }
        routeNotificationDeepLink(item);
      };
      card.append(topRow, msgEl, metaEl);
      card.addEventListener('click', openItem);
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openItem();
        }
      });
      notiList.appendChild(card);
    }
  }

  function renderUnifiedCtvReqBadgeUi() {
    const actionable = Math.max(0, Math.floor(Number(unifiedCtvCounts?.actionableCount) || 0));
    const badgeTxt = formatUnifiedCtvReqBadgeCount(unifiedCtvCounts);
    ctvReqBadge.setAttribute('data-actionable-count', String(actionable));
    ctvReqBadge.textContent = badgeTxt;
    ctvReqBadge.hidden = !badgeTxt;

    const showManagerOverdue = canCheckOverdueCtvRequests30m(effectiveActor);
    const overdueCount = showManagerOverdue
      ? Math.max(
        Math.max(0, Math.floor(Number(unifiedCtvCounts?.overdue30mCount) || 0)),
        Math.max(0, Math.floor(Number(overdue30mEscalationCount) || 0))
      )
      : 0;

    overdue30mBtn.setAttribute('data-overdue-30m-count', String(overdueCount));
    overdue30mBtn.textContent = overdueCount > 0 ? `Quá 30p: ${overdueCount}` : '';
    overdue30mBtn.hidden = overdueCount <= 0;

    notiOverdueBanner.innerHTML = '';
    if (overdueCount > 0) {
      notiOverdueBanner.hidden = false;
      const msg = doc.createElement('span');
      msg.textContent = `Cảnh báo Quản lý: ${overdueCount} yêu cầu CTV quá 30 phút chưa tiếp nhận.`;
      const openBtn = doc.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'ops-noti-mark-all';
      openBtn.setAttribute('data-action', 'open-overdue-30m');
      openBtn.textContent = 'Xem ngay';
      openBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeTopPopovers();
        navigate('orders', { tab: 'ctv_requests', orderType: 'CTV_REQUESTS', statusFilter: 'overdue_30m' });
      });
      notiOverdueBanner.append(msg, openBtn);
    } else {
      notiOverdueBanner.hidden = true;
    }
  }

  async function refreshUnifiedCtvReqBadge() {
    if (isClosed) return;
    if (getPilotPersona() === 'ctv') {
      unifiedCtvCounts = { actionableCount: 0, unassignedCount: 0, overdue30mCount: 0, ycCount: 0, ttCount: 0, totalCount: 0 };
      overdue30mEscalationCount = 0;
      renderUnifiedCtvReqBadgeUi();
      return;
    }
    try {
      let res = null;
      if (typeof client.listUnifiedCtvRequests === 'function') {
        res = await client.listUnifiedCtvRequests({ statusFilter: 'actionable', limit: 1 });
      } else if (typeof client.listCtvRequests === 'function') {
        res = await client.listCtvRequests({ status: 'pending', limit: 1 });
      }
      if (isClosed) return;
      if (res && typeof res === 'object') {
        const c = res.counts && typeof res.counts === 'object' ? res.counts : null;
        const arr = Array.isArray(res.items) ? res.items : (Array.isArray(res.requests) ? res.requests : []);
        const fallbackActionable = Number.isFinite(Number(res.pendingCount))
          ? Math.max(0, Number(res.pendingCount))
          : arr.length;
        unifiedCtvCounts = {
          actionableCount: Number.isFinite(Number(c?.actionableCount)) ? Math.max(0, Number(c.actionableCount)) : fallbackActionable,
          unassignedCount: Number.isFinite(Number(c?.unassignedCount)) ? Math.max(0, Number(c.unassignedCount)) : 0,
          overdue30mCount: Number.isFinite(Number(c?.overdue30mCount)) ? Math.max(0, Number(c.overdue30mCount)) : 0,
          ycCount: Number.isFinite(Number(c?.ycCount)) ? Math.max(0, Number(c.ycCount)) : 0,
          ttCount: Number.isFinite(Number(c?.ttCount)) ? Math.max(0, Number(c.ttCount)) : 0,
          totalCount: Number.isFinite(Number(c?.totalCount)) ? Math.max(0, Number(c.totalCount)) : arr.length
        };
      }
    } catch (_) {}

    if (!isClosed && canCheckOverdueCtvRequests30m(effectiveActor) && typeof client.checkOverdueCtvRequests30m === 'function') {
      try {
        const overRes = await client.checkOverdueCtvRequests30m({});
        if (!isClosed && overRes && typeof overRes === 'object') {
          const ovCount = Number(
            overRes.overdueCount
            ?? overRes.overdue30mCount
            ?? overRes.escalatedCount
            ?? (Array.isArray(overRes.items) ? overRes.items.length : 0)
          );
          if (Number.isFinite(ovCount) && ovCount >= 0) {
            overdue30mEscalationCount = ovCount;
          }
          if (Number(overRes.newlyNotifiedCount) > 0 || Number(overRes.escalatedCount) > 0 || Number(overRes.notificationsCreated) > 0) {
            refreshOpsNotifications();
          }
        }
      } catch (_) {}
    } else if (!canCheckOverdueCtvRequests30m(effectiveActor)) {
      overdue30mEscalationCount = 0;
    }

    if (!isClosed) {
      renderUnifiedCtvReqBadgeUi();
    }
  }

  // M34.01: Web Push state & opt-in helper connected to src/PushManager.js (Fail-Closed)
  let cachedPushMod = pushApi || null;
  let pushUiState = {
    state: 'default', // 'enabled' | 'default' | 'ios_guide' | 'in_app_blocked' | 'ios_old' | 'denied' | 'not_configured' | 'unsupported'
    busy: false,
    testing: false,
    message: ''
  };

  async function loadPushManagerMod() {
    if (cachedPushMod) return cachedPushMod;
    try {
      cachedPushMod = await import('../../PushManager.js');
      return cachedPushMod;
    } catch (_) {
      return null;
    }
  }

  function renderPushUiState() {
    const st = pushUiState.state;
    managePushBox.setAttribute('data-push-state', st);
    managePushActionBtn.setAttribute('data-push-state', st);
    managePushActionBtn.classList.toggle('is-enabled', st === 'enabled');
    managePushActionBtn.classList.toggle('is-warn', st === 'ios_guide' || st === 'in_app_blocked' || st === 'ios_old' || st === 'denied' || st === 'not_configured');
    managePushStatusBadge.classList.toggle('is-on', st === 'enabled');
    managePushStatusBadge.classList.toggle('is-warn', st === 'ios_guide' || st === 'in_app_blocked' || st === 'ios_old' || st === 'denied' || st === 'not_configured');
    managePushStatusBadge.classList.toggle('is-off', st === 'default' || st === 'unsupported');
    managePushActionBtn.disabled = pushUiState.busy || st === 'enabled' || st === 'unsupported' || st === 'ios_old';
    managePushTestBtn.hidden = st !== 'enabled';
    managePushTestBtn.disabled = Boolean(pushUiState.testing || pushUiState.busy);
    managePushTestBtn.textContent = pushUiState.testing ? 'Đang gửi thông báo thử...' : 'Gửi thử thông báo lên máy này';
    if (st === 'ios_guide' || st === 'in_app_blocked' || st === 'ios_old') {
      managePushGuide.open = true;
    }

    if (pushUiState.busy) {
      managePushStatusBadge.textContent = 'Đang bật...';
      managePushActionBtn.textContent = 'Đang bật thông báo...';
      return;
    }
    if (st === 'enabled') {
      managePushStatusBadge.textContent = 'Đã bật';
      managePushActionBtn.textContent = 'Đã bật thông báo';
      managePushNote.textContent = pushUiState.message || 'Thiết bị này đã bật thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.';
    } else if (st === 'in_app_blocked') {
      managePushStatusBadge.textContent = 'Mở ngoài Zalo';
      managePushActionBtn.textContent = 'Mở bằng Safari / Chrome';
      managePushNote.textContent = pushUiState.message || 'Hạn chế mở link trực tiếp từ Zalo/Messenger. Hãy mở bằng Safari (iPhone) hoặc Chrome (Android), cài App ra màn hình chính rồi bật thông báo.';
    } else if (st === 'ios_old') {
      managePushStatusBadge.textContent = 'Cần iOS 16.4+';
      managePushActionBtn.textContent = 'Cần cập nhật iOS 16.4 trở lên';
      managePushNote.textContent = pushUiState.message || 'iPhone/iPad cần iOS 16.4 trở lên để nhận thông báo đẩy Web App.';
    } else if (st === 'ios_guide') {
      managePushStatusBadge.textContent = 'Chưa bật';
      managePushActionBtn.textContent = 'Xem hướng dẫn iPhone';
      managePushNote.textContent = pushUiState.message || OPS_IOS_PUSH_GUIDE_VI;
    } else if (st === 'denied') {
      managePushStatusBadge.textContent = 'Đang tắt';
      managePushActionBtn.textContent = 'Hướng dẫn bật lại';
      managePushNote.textContent = pushUiState.message || 'Thông báo đang bị tắt trên trình duyệt/thiết bị. Mở cài đặt để cấp lại quyền. Chuông Web và email vẫn hoạt động độc lập.';
    } else if (st === 'not_configured') {
      managePushStatusBadge.textContent = 'Chưa cấu hình';
      managePushActionBtn.textContent = 'Kiểm tra lại cấu hình';
      managePushNote.textContent = pushUiState.message || 'Máy chủ chưa cấu hình khóa thông báo đẩy (FCM_WEB_PUSH_VAPID_KEY). Chuông Web và email vẫn hoạt động độc lập.';
    } else if (st === 'unsupported') {
      managePushStatusBadge.textContent = 'Chưa hỗ trợ';
      managePushActionBtn.textContent = 'Trình duyệt chưa hỗ trợ';
      managePushNote.textContent = pushUiState.message || 'Trình duyệt hiện tại chưa hỗ trợ thông báo đẩy. Chuông Web và email vẫn hoạt động độc lập.';
    } else {
      managePushStatusBadge.textContent = 'Chưa bật';
      managePushActionBtn.textContent = 'Bật thông báo điện thoại';
      managePushNote.textContent = pushUiState.message || 'Bật 1 lần trên từng thiết bị để nhận cảnh báo khi đóng ứng dụng. Chuông Web và email vẫn hoạt động độc lập.';
    }
  }

  async function syncPushUiCapability() {
    if (isClosed) return;
    const mod = await loadPushManagerMod();
    if (isClosed) return;
    const winRef = doc.defaultView || globalThis.window;
    const navRef = winRef?.navigator || globalThis.navigator;
    const notifRef = winRef?.Notification || globalThis.Notification;
    const sup = typeof mod?.supportPush === 'function'
      ? mod.supportPush({ nav: navRef, win: winRef, notifications: notifRef })
      : { ok: false, reason: 'UNSUPPORTED' };
    if (!sup?.ok) {
      if (sup?.reason === 'IN_APP_BROWSER_BLOCKED') {
        pushUiState = { state: 'in_app_blocked', busy: false, testing: false, message: sup.message || '' };
      } else if (sup?.reason === 'IOS_VERSION_TOO_OLD') {
        pushUiState = { state: 'ios_old', busy: false, testing: false, message: sup.message || '' };
      } else if (sup?.reason === 'IOS_HOME_SCREEN_REQUIRED') {
        pushUiState = { state: 'ios_guide', busy: false, testing: false, message: sup.message || OPS_IOS_PUSH_GUIDE_VI };
      } else if (sup?.reason === 'PERMISSION_DENIED') {
        pushUiState = { state: 'denied', busy: false, testing: false, message: 'Thông báo đang bị tắt trên trình duyệt/thiết bị. Chuông Web và email vẫn hoạt động độc lập.' };
      } else {
        pushUiState = { state: 'unsupported', busy: false, testing: false, message: sup?.message || 'Trình duyệt hiện tại chưa hỗ trợ thông báo đẩy. Chuông Web và email vẫn hoạt động độc lập.' };
      }
      renderPushUiState();
      return;
    }

    const explicitWebPush = bootstrapData?.webPush || bootstrapData?.config?.webPush || null;
    if (explicitWebPush && typeof explicitWebPush === 'object') {
      const explicitKey = String(explicitWebPush.vapidPublicKey || '').trim();
      const explicitEnabled = explicitWebPush.enabled === true && Boolean(explicitKey);
      if (!explicitEnabled || explicitWebPush.mode === 'not_configured') {
        pushUiState = {
          state: 'not_configured',
          busy: false,
          message: 'Máy chủ chưa cấu hình khóa thông báo đẩy (FCM_WEB_PUSH_VAPID_KEY). Chuông Web và email vẫn hoạt động độc lập.'
        };
        renderPushUiState();
        return;
      }
    }

    const storedTok = (() => {
      try { return String(globalThis.localStorage?.getItem?.(mod?.PUSH_TOKEN_STORAGE_KEY || 'tt_ops_push_token_v1') || '').trim(); } catch (_) { return ''; }
    })();
    const storedBoundUid = (() => {
      try { return String(globalThis.localStorage?.getItem?.(mod?.PUSH_BOUND_UID_STORAGE_KEY || OPS_PUSH_BOUND_UID_KEY) || '').trim(); } catch (_) { return ''; }
    })();
    const currentUid = String(effectiveActor?.uid || '').trim();
    const uidMatches = !currentUid || !storedBoundUid || storedBoundUid === currentUid;

    if (sup.permission === 'granted' && storedTok && uidMatches) {
      let liveSubOk = true;
      if (typeof mod?.verifyLivePushSubscription === 'function') {
        const subCheck = await mod.verifyLivePushSubscription({ nav: navRef }).catch(() => ({ checked: false, hasLiveSubscription: true }));
        if (subCheck?.checked && subCheck.hasLiveSubscription === false) {
          liveSubOk = false;
          try { globalThis.localStorage?.removeItem?.(mod?.PUSH_TOKEN_STORAGE_KEY || 'tt_ops_push_token_v1'); } catch (_) {}
        }
      }
      if (liveSubOk && !isClosed) {
        pushUiState = { state: 'enabled', busy: false, testing: false, message: 'Thiết bị này đã bật thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.' };
        renderPushUiState();
        return;
      }
    }

    if (!explicitWebPush && typeof mod?.fetchWebPushConfig === 'function') {
      const idToken = typeof getToken === 'function'
        ? String(await getToken().catch(() => '') || '')
        : (typeof client?.getToken === 'function' ? String(await client.getToken().catch(() => '') || '') : '');
      if (idToken && !isClosed) {
        const cfg = await mod.fetchWebPushConfig({ idToken }).catch(() => null);
        if (!isClosed && cfg && cfg.reachable === true && (!cfg.enabled || !String(cfg.vapidPublicKey || '').trim())) {
          pushUiState = {
            state: 'not_configured',
            busy: false,
            message: 'Máy chủ chưa cấu hình khóa thông báo đẩy (FCM_WEB_PUSH_VAPID_KEY). Chuông Web và email vẫn hoạt động độc lập.'
          };
          renderPushUiState();
          return;
        }
      }
    }

    if (!isClosed) {
      pushUiState = { state: 'default', busy: false, message: '' };
      renderPushUiState();
    }
  }

  async function handleEnablePushClick() {
    if (isClosed || pushUiState.busy) return;
    if (pushUiState.state === 'in_app_blocked' || pushUiState.state === 'ios_old') {
      managePop.hidden = false;
      manageBtn.setAttribute('aria-expanded', 'true');
      setPushDrawerExpanded(true);
      managePushGuide.open = true;
      showToast(pushUiState.message || OPS_IOS_PUSH_GUIDE_VI, 'warn', { durationMs: 7000 });
      return;
    }
    if (pushUiState.state === 'ios_guide') {
      managePop.hidden = false;
      manageBtn.setAttribute('aria-expanded', 'true');
      setPushDrawerExpanded(true);
      managePushGuide.open = true;
      showToast(OPS_IOS_PUSH_GUIDE_VI, 'info', { durationMs: 6500 });
      return;
    }
    if (pushUiState.state === 'denied') {
      showToast('Thông báo điện thoại đang bị tắt trong cài đặt trình duyệt. Chuông Web và email vẫn hoạt động độc lập.', 'warn', { durationMs: 5500 });
      return;
    }
    if (pushUiState.state === 'unsupported') {
      showToast('Trình duyệt hiện tại chưa hỗ trợ thông báo đẩy. Chuông Web và email vẫn hoạt động độc lập.', 'info', { durationMs: 5000 });
      return;
    }
    const mod = await loadPushManagerMod();
    if (!mod || typeof mod.enablePush !== 'function') {
      pushUiState = { state: 'unsupported', busy: false, message: 'Không thể tải trình quản lý thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.' };
      renderPushUiState();
      return;
    }
    pushUiState.busy = true;
    renderPushUiState();
    try {
      const winRef = doc.defaultView || globalThis.window;
      const navRef = winRef?.navigator || globalThis.navigator;
      const notifRef = winRef?.Notification || globalThis.Notification;
      const idToken = typeof getToken === 'function'
        ? String(await getToken().catch(() => '') || '')
        : (typeof client?.getToken === 'function' ? String(await client.getToken().catch(() => '') || '') : '');
      let vapidKey = pushUiState.state === 'not_configured'
        ? ''
        : String(bootstrapData?.webPush?.vapidPublicKey || bootstrapData?.config?.webPush?.vapidPublicKey || '').trim();
      if (!vapidKey && typeof mod.fetchWebPushConfig === 'function' && idToken) {
        const cfg = await mod.fetchWebPushConfig({ idToken }).catch(() => null);
        vapidKey = String(cfg?.vapidPublicKey || '').trim();
        if (cfg && bootstrapData && typeof bootstrapData === 'object') {
          bootstrapData.webPush = { enabled: Boolean(cfg.enabled && vapidKey), vapidPublicKey: vapidKey, mode: cfg.mode || (vapidKey ? 'configured' : 'not_configured') };
        }
      }
      const boundUid = String(effectiveActor?.uid || '').trim();
      const res = await mod.enablePush({
        firebaseApp: firebaseApp || globalThis.__TT_FIREBASE_APP__ || null,
        vapidKey,
        idToken,
        boundUid,
        register: typeof client?.registerPushDevice === 'function'
          ? (dev) => client.registerPushDevice(dev)
          : undefined,
        nav: navRef,
        win: winRef,
        notifications: notifRef
      });
      if (isClosed) return;
      if (res?.ok === true) {
        if (boundUid) {
          try { globalThis.localStorage?.setItem?.(OPS_PUSH_BOUND_UID_KEY, boundUid); } catch (_) {}
        }
        pushUiState = { state: 'enabled', busy: false, message: res.message || 'Thiết bị này đã bật thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.' };
        showToast('Đã bật thông báo điện thoại thành công.', 'success');
      } else if (res?.reason === 'IOS_HOME_SCREEN_REQUIRED') {
        pushUiState = { state: 'ios_guide', busy: false, message: res.message || OPS_IOS_PUSH_GUIDE_VI };
        showToast(pushUiState.message, 'info', { durationMs: 6500 });
      } else if (res?.reason === 'PERMISSION_DENIED' || res?.reason === 'PERMISSION_NOT_GRANTED') {
        pushUiState = { state: 'denied', busy: false, message: 'Bạn chưa cấp quyền thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.' };
        showToast(pushUiState.message, 'warn', { durationMs: 5000 });
      } else if (res?.reason === 'PUSH_NOT_CONFIGURED') {
        pushUiState = { state: 'not_configured', busy: false, message: 'Máy chủ chưa cấu hình khóa thông báo đẩy (FCM_WEB_PUSH_VAPID_KEY). Chuông Web và email vẫn hoạt động độc lập.' };
        showToast(pushUiState.message, 'info', { durationMs: 5000 });
      } else {
        pushUiState = { state: 'default', busy: false, message: res?.message || 'Chưa bật được thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.' };
        showToast(pushUiState.message, 'warn');
      }
    } catch (_) {
      if (!isClosed) {
        pushUiState = { state: 'default', busy: false, message: 'Chưa bật được thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.' };
        showToast(pushUiState.message, 'warn');
      }
    } finally {
      if (!isClosed) {
        pushUiState.busy = false;
        renderPushUiState();
      }
    }
  }

  async function handleSelfTestPushClick() {
    if (isClosed || pushUiState.testing || pushUiState.busy || pushUiState.state !== 'enabled') return;
    pushUiState.testing = true;
    renderPushUiState();
    try {
      const mod = await loadPushManagerMod();
      const storedTok = (() => {
        try { return String(globalThis.localStorage?.getItem?.(mod?.PUSH_TOKEN_STORAGE_KEY || 'tt_ops_push_token_v1') || '').trim(); } catch (_) { return ''; }
      })();
      let res = null;
      if (typeof client?.selfTestPush === 'function') {
        res = await client.selfTestPush(storedTok ? { token: storedTok } : {});
      } else if (typeof mod?.sendSelfTestPush === 'function') {
        const idToken = typeof getToken === 'function'
          ? String(await getToken().catch(() => '') || '')
          : (typeof client?.getToken === 'function' ? String(await client.getToken().catch(() => '') || '') : '');
        res = await mod.sendSelfTestPush({ idToken, token: storedTok });
      }
      if (isClosed) return;
      if (res?.ok === true && Number(res?.sentCount || 0) > 0) {
        showToast(res.message || 'Đã gửi thông báo thử. Kiểm tra pop-up trên điện thoại của bạn.', 'success', { durationMs: 5500 });
      } else {
        if (res?.error === 'NO_REGISTERED_DEVICES' || Number(res?.cleanedInvalidCount || 0) > 0) {
          try { globalThis.localStorage?.removeItem?.(mod?.PUSH_TOKEN_STORAGE_KEY || 'tt_ops_push_token_v1'); } catch (_) {}
          pushUiState = { state: 'default', busy: false, testing: false, message: 'Thiết bị cần đăng ký lại thông báo. Hãy bấm Bật thông báo điện thoại.' };
        }
        showToast(res?.message || 'Chưa gửi được thông báo thử. Hãy bấm bật lại thông báo trên máy này.', 'warn', { durationMs: 5500 });
      }
    } catch (_) {
      if (!isClosed) showToast('Chưa gửi được thông báo thử. Vui lòng thử lại sau.', 'warn');
    } finally {
      if (!isClosed) {
        pushUiState.testing = false;
        renderPushUiState();
      }
    }
  }

  managePushActionBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    handleEnablePushClick();
  });

  managePushTestBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    handleSelfTestPushClick();
  });

  // M34.01: Adaptive Stamp Polling (15s active / 60s idle / STOPPED when document.hidden === true)
  const effectivePollActiveMs = Math.max(10, Number(pollActiveMs) || OPS_NOTIF_POLL_ACTIVE_MS);
  const effectivePollIdleMs = Math.max(effectivePollActiveMs, Number(pollIdleMs) || OPS_NOTIF_POLL_IDLE_MS);
  const effectiveIdleThresholdMs = Math.max(10, Number(idleThresholdMs) || OPS_NOTIF_IDLE_THRESHOLD_MS);
  let lastSeenStampRev = 0;
  let lastActivityAt = Date.now();
  let stampPollIntervalId = null;
  let currentPollCadenceMs = 0;
  let stampCheckInFlight = false;

  function stopNotifStampPolling() {
    if (stampPollIntervalId !== null) {
      clearInterval(stampPollIntervalId);
      stampPollIntervalId = null;
    }
    currentPollCadenceMs = 0;
  }

  function dispatchNotifStampChanged(detail = {}) {
    try {
      const winRef = doc.defaultView || globalThis.window;
      const EvCtor = winRef?.CustomEvent || globalThis.CustomEvent;
      if (winRef && typeof winRef.dispatchEvent === 'function' && typeof EvCtor === 'function') {
        winRef.dispatchEvent(new EvCtor(OPS_UI_EVENTS.NOTIF_STAMP_CHANGED, { detail }));
      }
    } catch (_) {}
  }

  function resolveDesiredPollCadenceMs() {
    if (isClosed || doc.hidden === true || getPilotPersona() === 'ctv') return 0;
    const idleFor = Date.now() - lastActivityAt;
    return idleFor >= effectiveIdleThresholdMs ? effectivePollIdleMs : effectivePollActiveMs;
  }

  function syncNotifStampPollingSchedule() {
    const desiredMs = resolveDesiredPollCadenceMs();
    if (desiredMs <= 0) {
      stopNotifStampPolling();
      return;
    }
    if (stampPollIntervalId !== null && currentPollCadenceMs === desiredMs) {
      return;
    }
    stopNotifStampPolling();
    currentPollCadenceMs = desiredMs;
    stampPollIntervalId = setInterval(() => {
      runNotifStampCheck({ source: 'adaptive_poll' });
    }, desiredMs);
  }

  async function runNotifStampCheck({ forceReload = false, source = 'adaptive_poll' } = {}) {
    if (isClosed || getPilotPersona() === 'ctv') return { checked: false, reloaded: false };
    if (!forceReload && doc.hidden === true) {
      stopNotifStampPolling();
      return { checked: false, reloaded: false, hidden: true };
    }
    if (!forceReload) {
      syncNotifStampPollingSchedule();
    }
    if (stampCheckInFlight) return { checked: false, reloaded: false, busy: true };

    if (typeof client.checkNotifStamp !== 'function') {
      if (forceReload) {
        await refreshOpsNotifications();
        refreshUnifiedCtvReqBadge();
        dispatchNotifStampChanged({ rev: lastSeenStampRev, source });
        return { checked: true, reloaded: true, fallback: true };
      }
      return { checked: false, reloaded: false, fallback: true };
    }

    stampCheckInFlight = true;
    try {
      const res = await client.checkNotifStamp({});
      if (isClosed) return { checked: false, reloaded: false };
      if (!res || res.ok === false) {
        if (forceReload) {
          await refreshOpsNotifications();
          refreshUnifiedCtvReqBadge();
          dispatchNotifStampChanged({ rev: lastSeenStampRev, source });
          return { checked: true, reloaded: true, fallback: true };
        }
        return { checked: true, reloaded: false, fallback: true };
      }
      const nextRev = Number(res.actorRev ?? res.rev ?? 0) || 0;
      const changed = nextRev > lastSeenStampRev;
      if (changed || forceReload) {
        lastSeenStampRev = Math.max(lastSeenStampRev, nextRev);
        await refreshOpsNotifications();
        refreshUnifiedCtvReqBadge();
        dispatchNotifStampChanged({
          rev: lastSeenStampRev,
          stampedAt: String(res.stampedAt || res.updatedAt || ''),
          source
        });
        return { checked: true, reloaded: true, rev: lastSeenStampRev };
      }
      return { checked: true, reloaded: false, rev: lastSeenStampRev };
    } catch (_) {
      return { checked: true, reloaded: false, fallback: true };
    } finally {
      stampCheckInFlight = false;
    }
  }

  function openCtvRequestDeepLinkIfAllowed(rawRequestId = '') {
    if (isClosed) return false;
    const cleanId = String(rawRequestId || '').trim();
    const safeId = /^[A-Za-z0-9_-]{1,128}$/.test(cleanId) ? cleanId : '';
    if (getPilotPersona() === 'ctv' || !canAccessOpsRoute('orders', effectiveActor, bootstrapData?.config)) {
      showToast('Tài khoản hiện tại không có quyền mở danh sách Yêu cầu CTV nội bộ.', 'warn');
      return false;
    }
    navigate('orders', {
      tab: 'ctv_requests',
      orderType: 'CTV_REQUESTS',
      ...(safeId ? { requestId: safeId, openCtvRequestId: safeId } : {})
    });
    return true;
  }

  function consumePendingKlvCtvRequestTarget() {
    try {
      const raw = globalThis.sessionStorage?.getItem?.(OPS_KLV_PENDING_TARGET_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if (String(parsed.tab || '').trim().toLowerCase() !== 'ctv_requests') return null;
      const reqId = String(parsed.requestId || '').trim();
      globalThis.sessionStorage.removeItem(OPS_KLV_PENDING_TARGET_KEY);
      return {
        tab: 'ctv_requests',
        requestId: /^[A-Za-z0-9_-]{1,128}$/.test(reqId) ? reqId : ''
      };
    } catch (_) {
      return null;
    }
  }

  const onVisibilityChange = () => {
    if (isClosed) return;
    if (doc.hidden === true) {
      stopNotifStampPolling();
    } else {
      lastActivityAt = Date.now();
      syncNotifStampPollingSchedule();
      runNotifStampCheck({ source: 'visibility_resume' });
    }
    syncTetUiControls();
  };
  const onUserActivity = () => {
    lastActivityAt = Date.now();
    if (!isClosed && doc.hidden !== true && currentPollCadenceMs > effectivePollActiveMs) {
      syncNotifStampPollingSchedule();
    }
  };
  const onPushArrivedEvent = (ev) => {
    if (isClosed || getPilotPersona() === 'ctv') return;
    const det = ev?.detail || {};
    refreshOpsNotifications();
    refreshUnifiedCtvReqBadge();
    dispatchNotifStampChanged({
      rev: lastSeenStampRev,
      source: 'push_arrived',
      ttView: String(det.ttView || ''),
      requestId: String(det.requestId || ''),
      orderCode: String(det.orderCode || '')
    });
  };
  const onOpenCtvRequestEvent = (ev) => {
    const det = ev?.detail || {};
    openCtvRequestDeepLinkIfAllowed(det.requestId || det.requestCode || '');
  };
  const onSwMessage = (ev) => {
    const data = ev?.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'TT_PUSH_OPEN_CTV_REQUEST') {
      openCtvRequestDeepLinkIfAllowed(data.requestId || data.requestCode || '');
    } else if (data.type === 'TT_PUSH_ARRIVED') {
      onPushArrivedEvent({ detail: data });
    }
  };

  async function refreshOpsNotifications({ limit } = {}) {
    if (isClosed) return;
    if (getPilotPersona() === 'ctv') {
      notiState = { items: [], unreadCount: 0 };
      renderNotificationsUi();
      return;
    }
    if (typeof client.listOpsNotifications !== 'function') return;
    try {
      const effectiveLimit = Number(limit) || (notiShowAll ? 100 : 25);
      const res = await client.listOpsNotifications({ limit: effectiveLimit });
      if (isClosed || !res?.ok) return;
      notiState = normalizeNotificationList(res);
      renderNotificationsUi();
      broadcastNotificationsSync('ops_workspace');
    } catch (_) {}
  }

  notiBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const nextOpen = notiPop.hidden;
    closeTopPopovers();
    notiPop.hidden = !nextOpen;
    notiBtn.setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) refreshOpsNotifications();
  });

  notiMarkAllBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    markNotificationsRead({ all: true });
  });

  notiViewAllBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    notiShowAll = !notiShowAll;
    renderNotificationsUi();
    if (notiShowAll) {
      refreshOpsNotifications({ limit: 100 });
    }
  });

  notiClearAllBtn.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    if (isClosed) return;
    if (effectiveActor?.isPilotPersonaReadOnly === true || effectiveActor?.isPersonaReadOnly === true) {
      showToast('Chế độ xem thử vai trò (chỉ đọc) không thể xóa thông báo.', 'warn');
      return;
    }
    const confirmFn = typeof ctx.confirmClearNotifications === 'function'
      ? ctx.confirmClearNotifications
      : (typeof globalThis?.window?.confirm === 'function'
        ? (msg) => globalThis.window.confirm(msg)
        : null);
    if (confirmFn) {
      const confirmed = Boolean(confirmFn('Xóa tất cả thông báo của bạn?'));
      if (!confirmed) return;
    }
    notiClearAllBtn.disabled = true;
    try {
      if (typeof client.clearAllOpsNotifications !== 'function') {
        throw new Error('Chức năng xóa tất cả thông báo chưa sẵn sàng.');
      }
      const res = await client.clearAllOpsNotifications({});
      if (isClosed) return;
      if (!res || res.ok !== true) {
        throw new Error(res?.message || 'Không thể xóa danh sách thông báo.');
      }
      notiState = { items: [], unreadCount: 0 };
      notiShowAll = false;
      renderNotificationsUi();
      broadcastNotificationsSync('ops_workspace');
      showToast('Đã xóa tất cả thông báo của bạn.', 'success');
    } catch (err) {
      if (!isClosed) {
        showToast(err?.message || 'Không thể xóa thông báo. Vui lòng thử lại.', 'error');
      }
    } finally {
      if (!isClosed) {
        renderNotificationsUi();
      }
    }
  });

  manageBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const nextOpen = managePop.hidden;
    closeTopPopovers();
    if (nextOpen) {
      collapseManageDrawers();
    }
    managePop.hidden = !nextOpen;
    manageBtn.setAttribute('aria-expanded', String(nextOpen));
  });

  function syncBackButtonState() {
    const empty = navHistoryStack.length === 0;
    topbarBackBtn.disabled = empty;
    topbarBackBtn.hidden = empty;
    topbarBackBtn.setAttribute('data-history-depth', String(navHistoryStack.length));
  }

  function ensureBottomNavIntegrity() {
    if (isClosed) return;
    if (bottomNav.parentNode !== rootEl || bottomNav.previousSibling !== mainEl) {
      if (toastStack.parentNode === rootEl) {
        rootEl.insertBefore(bottomNav, toastStack);
      } else {
        rootEl.appendChild(bottomNav);
      }
    }
    bottomNav.hidden = false;
    if (bottomNav.style.display === 'none') bottomNav.style.removeProperty('display');
    if (bottomNav.style.visibility === 'hidden') bottomNav.style.removeProperty('visibility');
  }

  function cloneHistoryParams(obj) {
    if (!obj || typeof obj !== 'object') return {};
    try {
      return JSON.parse(JSON.stringify(obj));
    } catch (_) {
      return { ...obj };
    }
  }

  function serializeNavKey(route, routeParams) {
    try {
      return `${normalizeRoute(route)}::${JSON.stringify(routeParams || {})}`;
    } catch (_) {
      return normalizeRoute(route);
    }
  }

  function closeTopmostModalIfOpen() {
    const backdrops = rootEl.querySelectorAll('.ops-modal-backdrop, .tt-ol-modal-backdrop');
    if (!backdrops.length) return false;
    const topBackdrop = backdrops[backdrops.length - 1];
    const closeCtrl = topBackdrop.querySelector('.ops-modal-close, [data-action="close-modal"], [data-action="close-ctv-reply-modal"]');
    if (closeCtrl && typeof closeCtrl.click === 'function') {
      closeCtrl.click();
    } else if (topBackdrop.parentNode) {
      topBackdrop.parentNode.removeChild(topBackdrop);
    }
    return true;
  }

  async function handleGoBack() {
    if (isClosed) return false;
    // 1. Close open top popovers first
    if (!notiPop.hidden || !managePop.hidden) {
      closeTopPopovers();
      return true;
    }
    // 2. Close open modal before popping navigation history
    if (closeTopmostModalIfOpen()) {
      return true;
    }
    if (navHistoryStack.length === 0) {
      syncBackButtonState();
      return false;
    }
    // 3. Dirty-guard warning when leaving form with unsaved input
    if (hasDirtyOpsWork()) {
      const confirmFn = typeof ctx.confirmDiscardChanges === 'function'
        ? ctx.confirmDiscardChanges
        : (typeof globalThis?.window?.confirm === 'function'
          ? (msg) => globalThis.window.confirm(msg)
          : null);
      if (confirmFn) {
        const confirmed = Boolean(confirmFn('Bạn đang có dữ liệu chưa lưu. Bạn có chắc muốn quay lại và bỏ các thay đổi chưa lưu?'));
        if (!confirmed) return false;
      }
    }
    const prev = navHistoryStack.pop();
    syncBackButtonState();
    if (!prev) return false;
    if (prev.ordersFilter && typeof prev.ordersFilter === 'object') {
      ctx.__opsOrderListState = { ...prev.ordersFilter };
      sharedUiState.ordersFilter = { ...prev.ordersFilter };
    }
    await navigate(prev.route, prev.params || {}, {
      isBack: true,
      restoreScrollTop: Number(prev.scrollTop) || 0
    });
    return true;
  }

  let activeRoleGuideCleanup = null;

  function openOpsRoleGuideModal(overrideParams = null) {
    if (typeof activeRoleGuideCleanup === 'function') {
      try { activeRoleGuideCleanup({ restoreFocus: false }); } catch {}
      activeRoleGuideCleanup = null;
    }
    const existing = rootEl.querySelector('[data-ops-role-guide-modal="1"]');
    if (existing) existing.remove();

    const prevFocus = doc && doc.activeElement && typeof doc.activeElement.focus === 'function'
      ? doc.activeElement
      : null;

    const ov = overrideParams && typeof overrideParams === 'object' ? overrideParams : null;
    const isFinanceArea = currentRoute === 'finance' || currentRoute === 'commissions' || currentRoute === 'kpi' || currentRoute === 'payroll';
    let guideParams = { ...currentRouteParams, ...(ov || {}) };

    if (isFinanceArea) {
      // 4-tier live context resolution (KT37.06.1):
      // 1) overrideParams -> 2) live DOM [data-finance-active-zone/subtab] & [data-active-main-tab]
      // -> 3) currentRouteParams -> 4) safe overview fallback (Mục 17, NEVER falling back to 'vouchers' / Mục 14 QR!)
      const ovSection = String(ov?.section || '').trim().toLowerCase();
      const ovSubTab = String(ov?.subTab || ov?.financeSubTab || '').trim().toLowerCase();
      const domZone = String(viewHost.querySelector?.('[data-finance-active-zone]')?.getAttribute('data-finance-active-zone') || '').trim().toLowerCase();
      const domSubTab = String(viewHost.querySelector?.('[data-finance-active-subtab]')?.getAttribute('data-finance-active-subtab') || '').trim().toLowerCase();
      const liveCommTab = String(viewHost.querySelector?.('[data-active-main-tab]')?.getAttribute('data-active-main-tab') || '').trim().toLowerCase();
      const mappedCommSubTab = liveCommTab === 'payroll'
        ? 'payroll'
        : (liveCommTab === 'kpi' ? 'kpi' : (liveCommTab === 'commission' ? 'commissions' : ''));
      const routeSection = String(currentRouteParams?.section || '').trim().toLowerCase();
      const routeSubTab = String(currentRouteParams?.subTab || currentRouteParams?.financeSubTab || '').trim().toLowerCase();

      const resolvedSection = ovSection || domZone || routeSection || (currentRoute === 'finance' ? 'overview' : '');
      const resolvedSubTab = ovSubTab || mappedCommSubTab || domSubTab || routeSubTab || '';

      guideParams = {
        ...currentRouteParams,
        ...(ov || {}),
        section: resolvedSection,
        subTab: resolvedSubTab,
        financeSubTab: resolvedSubTab
      };
    }

    const key = resolveRoleGuideKey(effectiveActor);
    const guide = resolveScreenGuide(currentRoute, guideParams, effectiveActor);

    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop';
    backdrop.setAttribute('data-ops-role-guide-modal', '1');

    let closed = false;
    const onKeyDown = (ev) => {
      if (ev && ev.key === 'Escape') {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        closeGuide();
      }
    };

    const closeGuide = (opts = {}) => {
      if (closed) return;
      closed = true;
      try { doc.removeEventListener('keydown', onKeyDown); } catch {}
      if (activeRoleGuideCleanup === closeGuide) activeRoleGuideCleanup = null;
      backdrop.remove();
      if (opts.restoreFocus !== false && prevFocus && typeof prevFocus.focus === 'function') {
        try { prevFocus.focus(); } catch {}
      }
    };
    activeRoleGuideCleanup = closeGuide;

    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeGuide(); });
    doc.addEventListener('keydown', onKeyDown);

    const modal = doc.createElement('div');
    modal.className = 'ops-modal ops-guide-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `Hướng dẫn · Mục ${guide.itemNumber} · ${guide.title}`);
    modal.setAttribute('data-ops-guide-item', String(guide.itemNumber || ''));
    modal.setAttribute('data-ops-guide-role', String(guide.roleKey || ''));

    const head = doc.createElement('div');
    head.className = 'ops-modal-head ops-guide-head';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ops-guide-title-wrap';
    const title = doc.createElement('h3');
    title.className = 'ops-modal-title';
    title.textContent = `Hướng dẫn · Mục ${guide.itemNumber} · ${guide.title}`;
    const roleBadge = doc.createElement('span');
    roleBadge.className = 'ops-guide-role-badge';
    roleBadge.textContent = guide.roleLabel;
    titleWrap.append(title, roleBadge);

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-modal-close';
    closeBtn.setAttribute('aria-label', 'Đóng');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', () => closeGuide());
    head.append(titleWrap, closeBtn);

    const makeSection = (headingText, items, ordered = false, extraCls = '') => {
      const sec = doc.createElement('div');
      sec.className = `ops-guide-sec${extraCls ? ` ${extraCls}` : ''}`;
      const h = doc.createElement('div');
      h.className = 'ops-guide-sec-title';
      h.textContent = headingText;
      sec.appendChild(h);
      if (typeof items === 'string') {
        const p = doc.createElement('p');
        p.className = 'ops-guide-intro';
        p.textContent = items;
        sec.appendChild(p);
      } else {
        const listEl = doc.createElement(ordered ? 'ol' : 'ul');
        listEl.className = ordered ? 'ops-guide-steps' : 'ops-guide-list';
        for (const text of (items || [])) {
          const li = doc.createElement('li');
          li.textContent = text;
          listEl.appendChild(li);
        }
        sec.appendChild(listEl);
      }
      return sec;
    };

    const makeDetailsBlock = (summaryText, item) => {
      const details = doc.createElement('details');
      details.className = 'ops-guide-details';
      details.setAttribute('data-ops-guide-extra', String(item.num || ''));
      const summary = doc.createElement('summary');
      summary.textContent = summaryText;
      details.appendChild(summary);
      details.appendChild(makeSection('Mục đích', item.purpose));
      if (Array.isArray(item.controls) && item.controls.length) {
        details.appendChild(makeSection('Ô / nút cần biết', item.controls));
      }
      if (Array.isArray(item.actions) && item.actions.length) {
        details.appendChild(makeSection('Thao tác', item.actions, true));
      }
      if (Array.isArray(item.notes) && item.notes.length) {
        details.appendChild(makeSection('Lưu ý', item.notes));
      }
      return details;
    };

    modal.append(head);
    modal.appendChild(makeSection('Mục đích', guide.purpose));
    if (Array.isArray(guide.controls) && guide.controls.length) {
      modal.appendChild(makeSection('Ô / nút cần biết', guide.controls));
    }
    if (Array.isArray(guide.actions) && guide.actions.length) {
      modal.appendChild(makeSection('Thao tác', guide.actions, true));
    }
    if (Array.isArray(guide.notes) && guide.notes.length) {
      modal.appendChild(makeSection('Lưu ý nghiệp vụ & quyền hạn', guide.notes, false, 'is-notes'));
    }
    if (guide.quickOverview) {
      modal.appendChild(makeDetailsBlock('Mục 01 · Tổng quan Khu làm việc', guide.quickOverview));
    }
    if (guide.troubleshooting) {
      modal.appendChild(makeDetailsBlock('Mục 22 · Khi gặp lỗi, mất kết nối hoặc thiếu chức năng', guide.troubleshooting));
    }

    const actionsBar = doc.createElement('div');
    actionsBar.className = 'ops-guide-actions';
    const doneBtn = doc.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'ops-btn ops-btn-primary';
    doneBtn.textContent = 'Đã hiểu';
    doneBtn.addEventListener('click', () => closeGuide());
    actionsBar.appendChild(doneBtn);

    modal.appendChild(actionsBar);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
    return {
      close: closeGuide,
      roleKey: key,
      detailedRoleKey: guide.roleKey,
      roleLabel: guide.roleLabel,
      itemNumber: guide.itemNumber
    };
  }

  function buildManageRowContent(iconKind, labelText, { showChevron = true } = {}) {
    const iconBox = doc.createElement('span');
    iconBox.className = 'ops-manage-icon-box';
    iconBox.setAttribute('aria-hidden', 'true');
    iconBox.appendChild(createManageIconSvg(doc, iconKind));
    const lbl = doc.createElement('span');
    lbl.className = 'ops-manage-row-label';
    lbl.textContent = labelText;
    const nodes = [iconBox, lbl];
    if (showChevron) {
      const chev = doc.createElement('span');
      chev.className = 'ops-manage-row-chevron';
      chev.setAttribute('aria-hidden', 'true');
      chev.appendChild(createManageIconSvg(doc, 'chevron-right'));
      nodes.push(chev);
    }
    return nodes;
  }

  function syncManagementMenu() {
    managePop.innerHTML = '';
    manageLbl.textContent = resolveHeaderRolePillLabel(effectiveActor);
    const allowedItems = MANAGEMENT_MENU_SPECS.filter((spec) => canAccessManagementRoute(spec.route, effectiveActor, bootstrapData?.config));
    const isCtvPersona = String(effectiveActor?.pilotPersonaActive || '').trim().toLowerCase() === 'ctv';
    // M35.10: Always keep the Quản lý menu visible for all internal roles (Sales, Quản trị, Kế toán, ...)
    // so "Quản lý -> Thông báo điện thoại" is always reachable without granting extra admin permissions to Sales.
    manageWrap.hidden = isCtvPersona;
    if (manageWrap.hidden) {
      managePop.hidden = true;
      manageBtn.setAttribute('aria-expanded', 'false');
      collapseManageDrawers();
      return;
    }
    if (managePop.hidden) {
      collapseManageDrawers();
    }

    const panelHead = doc.createElement('div');
    panelHead.className = 'ops-manage-panel-head';
    const panelTitle = doc.createElement('span');
    panelTitle.className = 'ops-manage-panel-title';
    panelTitle.textContent = 'QUẢN LÝ';
    const closeMenuBtn = doc.createElement('button');
    closeMenuBtn.type = 'button';
    closeMenuBtn.className = 'ops-manage-close-btn';
    closeMenuBtn.setAttribute('data-action', 'close-manage-menu');
    closeMenuBtn.setAttribute('aria-label', 'Đóng menu Quản lý');
    closeMenuBtn.appendChild(createManageIconSvg(doc, 'close'));
    closeMenuBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeTopPopovers();
    });
    panelHead.append(panelTitle, closeMenuBtn);
    managePop.appendChild(panelHead);

    const bizItems = allowedItems.filter((spec) => !spec.group);
    const personalItems = allowedItems.filter((spec) => spec.group === 'Cài đặt cá nhân');

    const createRouteMenuItem = (spec, variantClass) => {
      const itemBtn = doc.createElement('button');
      itemBtn.type = 'button';
      itemBtn.setAttribute('role', 'menuitem');
      itemBtn.className = `ops-manage-item ${variantClass}${currentRoute === spec.route ? ' is-active' : ''}`;
      itemBtn.setAttribute('data-nav-route', spec.route);
      itemBtn.setAttribute('data-manage-item', spec.route);
      itemBtn.setAttribute('data-manage-route', spec.route);
      if (spec.route === 'staff') {
        itemBtn.setAttribute('data-ops-admin-staff', 'true');
      }
      itemBtn.append(...buildManageRowContent(spec.route, spec.label, { showChevron: true }));
      itemBtn.addEventListener('click', () => {
        closeTopPopovers();
        navigate(spec.route, {});
      });
      return itemBtn;
    };

    if (bizItems.length > 0) {
      const bizSec = doc.createElement('div');
      bizSec.className = 'ops-manage-section ops-manage-section--biz';
      const bizGrp = doc.createElement('div');
      bizGrp.className = 'ops-manage-group-lbl';
      bizGrp.setAttribute('data-manage-group', 'Nghiệp vụ');
      bizGrp.textContent = 'Nghiệp vụ';
      const bizGrid = doc.createElement('div');
      bizGrid.className = 'ops-manage-biz-grid';
      for (const spec of bizItems) {
        bizGrid.appendChild(createRouteMenuItem(spec, 'ops-manage-biz-card'));
      }
      bizSec.append(bizGrp, bizGrid);
      managePop.appendChild(bizSec);
    }

    if (!isCtvPersona) {
      const personalSec = doc.createElement('div');
      personalSec.className = 'ops-manage-section ops-manage-section--personal';
      const personalGrp = doc.createElement('div');
      personalGrp.className = 'ops-manage-group-lbl';
      personalGrp.setAttribute('data-manage-group', 'Cài đặt cá nhân');
      personalGrp.textContent = 'Cài đặt cá nhân';
      const personalList = doc.createElement('div');
      personalList.className = 'ops-manage-row-list';
      for (const spec of personalItems) {
        personalList.appendChild(createRouteMenuItem(spec, 'ops-manage-row'));
      }
      personalList.appendChild(managePushBox);
      renderPushUiState();
      personalList.appendChild(manageTetBox);
      syncTetUiControls();
      personalSec.append(personalGrp, personalList);
      managePop.appendChild(personalSec);

      const helpSec = doc.createElement('div');
      helpSec.className = 'ops-manage-section ops-manage-section--help';
      const guideGrp = doc.createElement('div');
      guideGrp.className = 'ops-manage-group-lbl';
      guideGrp.setAttribute('data-manage-group', 'Trợ giúp');
      guideGrp.textContent = 'Trợ giúp';
      const guideBtn = doc.createElement('button');
      guideBtn.type = 'button';
      guideBtn.setAttribute('role', 'menuitem');
      guideBtn.className = 'ops-manage-item ops-manage-row';
      guideBtn.setAttribute('data-action', 'open-ops-role-guide');
      guideBtn.append(...buildManageRowContent('help', 'Hướng dẫn Khu làm việc', { showChevron: true }));
      guideBtn.addEventListener('click', () => {
        closeTopPopovers();
        openOpsRoleGuideModal();
      });
      helpSec.append(guideGrp, guideBtn);
      managePop.appendChild(helpSec);
    }

    // Item #17: Subtle version footer inside /KLV Quản lý menu (visible after floating pill removal)
    const existingVerEl = doc.querySelector('#tt-drawer-version, [data-app-version-slot][data-app-version]');
    const existingVerTextMatch = String(existingVerEl?.textContent || '').match(/v(\d+\.\d+\.\d+[a-z0-9.-]*)/i);
    const resolvedAppVer = String(
      existingVerEl?.getAttribute?.('data-app-version')
      || existingVerTextMatch?.[1]
      || bootstrapData?.config?.appVersion
      || bootstrapData?.appVersion
      || doc?.defaultView?.APP_VERSION
      || ''
    ).trim().replace(/^v/i, '');
    const klvVerSlot = doc.createElement('div');
    klvVerSlot.className = 'tt-klv-version-slot';
    klvVerSlot.setAttribute('data-app-version-slot', '1');
    if (resolvedAppVer) klvVerSlot.setAttribute('data-app-version', resolvedAppVer);
    klvVerSlot.style.cssText = 'font-size:11px;color:#5b6762;padding:6px 12px 4px;margin-top:4px;border-top:1px solid #eef2f0;font-weight:400;line-height:1.3;';
    klvVerSlot.textContent = resolvedAppVer ? `Phiên bản v${resolvedAppVer}` : 'Phiên bản v...';
    managePop.appendChild(klvVerSlot);

    manageBtn.classList.toggle('is-active', MANAGEMENT_ROUTE_SET.has(currentRoute));
  }

  function resetWorkspaceRoleScopedCaches() {
    runCleanup();
    viewHost.innerHTML = '';
    sharedUiState.ordersFilter = null;
    sharedUiState.ordersScrollTop = 0;
    sharedUiState.crmListState = null;
    sharedUiState.suppliersCache = null;
    sharedUiState.staffCache = null;
    sharedUiState.lastFinanceParams = null;
    sharedUiState.lastSupplierParams = null;
    sharedUiState.lastFinanceSubTab = resolveDefaultFinanceSubTab(effectiveActor);
    sharedUiState.hotelDetailCache.clear();
    hotelDetailInFlight.clear();
    if (ctx && typeof ctx === 'object') {
      delete ctx.__opsOrderListState;
      delete ctx.__opsStaffCache;
      delete ctx.__opsViewCache;
    }
    activeFinanceSubTab = sharedUiState.lastFinanceSubTab;
    navHistoryStack.length = 0;
    syncBackButtonState();
    notiState = { items: [], unreadCount: 0 };
    notiShowAll = false;
    unifiedCtvCounts = { actionableCount: 0, unassignedCount: 0, overdue30mCount: 0, ycCount: 0, ttCount: 0, totalCount: 0 };
    overdue30mEscalationCount = 0;
    renderNotificationsUi();
    renderUnifiedCtvReqBadgeUi();
  }

  async function handlePilotPersonaSwitch(nextPersona, label, { nextTestMode = undefined } = {}) {
    setPilotPersona(nextPersona, nextTestMode !== undefined ? { testMode: nextTestMode } : {});
    if (nextTestMode !== undefined && !nextPersona) {
      setPilotTestMode(nextTestMode);
    }
    resetWorkspaceRoleScopedCaches();
    syncPilotPersonaBar();
    try {
      await refreshBootstrap();
      if (isClosed) return;
      const modeSuffix = getPilotTestMode() === 'interactive' ? ' · Tương tác Pilot' : ' · Chỉ xem';
      showToast(`Môi trường TEST Pilot: ${label}${modeSuffix}`, 'info');
      refreshOpsNotifications();
      refreshUnifiedCtvReqBadge();
      const accSub = resolveUiAccountingSubrole(effectiveActor);
      const isPaymentOnlyLanding = !isAdosSalesActorUi(effectiveActor)
        && (accSub === 'accountant_payment' || effectiveActor?.canManagePaymentUnc === true)
        && effectiveActor?.canCreateEditOrder !== true
        && effectiveActor?.canCreateReceiptVoucher !== true;
      const fallbackRoute = accSub === 'accountant_tax' ? 'invoices' : 'dashboard';
      const targetRoute = canAccessOpsRoute(currentRoute, effectiveActor, bootstrapData?.config) ? currentRoute : fallbackRoute;
      await navigate(
        targetRoute,
        isPaymentOnlyLanding && targetRoute === 'finance' ? { section: 'payment', subTab: 'pending_transfer' } : {},
        { replaceHistory: true }
      );
    } catch (err) {
      if (isClosed) return;
      if (nextPersona === 'ctv' && err?.status === 403) {
        const curEnv = String(bootstrapData?.config?.activeDataEnv || 'pilot').toLowerCase();
        persistOpsPilotEnvFlag(curEnv);
        if (curEnv === 'pilot') {
          setPilotPersona('ctv');
        }
        updateHeaderAndBanner();
        viewHost.innerHTML = '';
        const box = doc.createElement('div');
        box.className = 'ops-card ops-persona-ctv-block';
        box.setAttribute('data-pilot-ctv-persona-block', 'true');
        const alertEl = doc.createElement('div');
        alertEl.className = 'ops-alert ops-alert-red';
        alertEl.textContent = 'Đang chạy thử vai CTV Pilot (TEST): Tài khoản CTV không có quyền truy cập Khu làm việc nội bộ (403 OPS_FORBIDDEN). Bấm "Về Cổng CTV" để tiếp tục trải nghiệm vai CTV Pilot (TEST).';
        const sampleFeedback = doc.createElement('div');
        sampleFeedback.className = 'ops-alert ops-alert-blue';
        sampleFeedback.setAttribute('data-pilot-sample-feedback', 'true');
        sampleFeedback.hidden = true;
        const actions = doc.createElement('div');
        actions.className = 'ops-persona-ctv-acts';
        const resetBtn = doc.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'ops-btn ops-btn-primary';
        resetBtn.textContent = 'Quay lại mặc định (Founder)';
        resetBtn.addEventListener('click', () => handlePilotPersonaSwitch('', 'Mặc định (Founder)'));
        const backBtn = doc.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'ops-btn ops-btn-outline';
        backBtn.setAttribute('data-action', 'return-portal-keep-ctv-persona');
        backBtn.textContent = 'Về Cổng CTV';
        backBtn.addEventListener('click', () => {
          if (curEnv === 'pilot') {
            persistOpsPilotEnvFlag('pilot');
            setPilotPersona('ctv');
          }
          closeWorkspace();
        });
        actions.append(resetBtn, backBtn);
        if (curEnv === 'pilot') {
          const sampleBtn = doc.createElement('button');
          sampleBtn.type = 'button';
          sampleBtn.className = 'ops-btn ops-btn-outline';
          sampleBtn.setAttribute('data-action', 'create-pilot-sample-request');
          sampleBtn.setAttribute('data-pilot-only', 'true');
          sampleBtn.textContent = 'Tạo yêu cầu mẫu (TEST)';
          let sampleInFlight = false;
          sampleBtn.addEventListener('click', async () => {
            if (sampleInFlight) return;
            const liveCheckEnv = String(bootstrapData?.config?.activeDataEnv || 'pilot').toLowerCase();
            sampleInFlight = true;
            sampleBtn.disabled = true;
            sampleBtn.textContent = 'Đang tạo yêu cầu mẫu...';
            try {
              const res = await createIsolatedPilotSampleRequest(liveCheckEnv, client);
              if (isClosed) return;
              if (!res.ok) {
                const errMsg = res.message || 'Không thể tạo yêu cầu mẫu (TEST) trên Pilot.';
                sampleFeedback.className = 'ops-alert ops-alert-red';
                sampleFeedback.hidden = false;
                sampleFeedback.textContent = errMsg;
                showToast(errMsg, 'error');
                return;
              }
              const displayCode = res.record.requestCode || res.requestId;
              sampleFeedback.className = 'ops-alert ops-alert-blue';
              sampleFeedback.hidden = false;
              sampleFeedback.textContent = `Đã tạo yêu cầu mẫu (TEST) ${displayCode} trên máy chủ Pilot — không chạm quỹ hay dữ liệu Live.`;
              showToast(`Đã tạo yêu cầu mẫu (TEST): ${displayCode}`, 'success');
            } finally {
              sampleInFlight = false;
              if (!isClosed) {
                sampleBtn.disabled = false;
                sampleBtn.textContent = 'Tạo yêu cầu mẫu (TEST)';
              }
            }
          });
          actions.appendChild(sampleBtn);
        }
        box.append(alertEl, sampleFeedback, actions);
        viewHost.appendChild(box);
        return;
      }
      showToast(`Không chuyển được vai trò Pilot: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    }
  }

  function syncPilotPersonaBar() {
    const cfg = bootstrapData?.config || {};
    const env = String(cfg.activeDataEnv || 'pilot').toLowerCase();
    persistOpsPilotEnvFlag(env);
    const activePersona = getPilotPersona() || String(effectiveActor?.pilotPersonaActive || '').toLowerCase();
    if (env === 'live') {
      if (activePersona) setPilotPersona('');
      if (getPilotTestMode()) setPilotTestMode('');
      personaBar.hidden = true;
      personaBar.innerHTML = '';
      return;
    }
    const canShow = env === 'pilot' && Boolean(
      isOriginalSuperAdmin
      || effectiveActor?.isSuperAdmin === true
      || String(effectiveActor?.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL
      || Boolean(effectiveActor?.pilotPersonaActive)
      || Boolean(activePersona)
    );
    personaBar.hidden = !canShow;
    if (!canShow) {
      personaBar.innerHTML = '';
      return;
    }
    personaBar.innerHTML = '';
    personaBar.setAttribute('data-pilot-test-7roles', 'true');
    const lbl = doc.createElement('span');
    lbl.className = 'ops-persona-lbl';
    lbl.textContent = 'Môi trường TEST 7 vai (Pilot):';
    const pills = doc.createElement('div');
    pills.className = 'ops-persona-pills';
    pills.setAttribute('role', 'group');
    pills.setAttribute('aria-label', 'Chuyển vai trò TEST 7 vai trên Pilot');
    const currentTestMode = getPilotTestMode();
    for (const spec of PILOT_PERSONA_SPECS) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const isSelected = activePersona === spec.value;
      btn.className = `ops-persona-pill${isSelected ? ' is-active' : ''}`;
      btn.setAttribute('data-pilot-persona', spec.value || 'default');
      btn.setAttribute('data-pilot-role-key', spec.testRoleKey || spec.value || 'founder');
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.textContent = spec.label;
      btn.addEventListener('click', () => {
        if ((getPilotPersona() || '') === spec.value && !(spec.value === '' && effectiveActor?.pilotPersonaActive)) return;
        handlePilotPersonaSwitch(spec.value, spec.label);
      });
      pills.appendChild(btn);
    }

    // Interactive mode switch (X-TT-Pilot-Test-Mode: interactive) — STRICTLY Pilot-only, 0-DOM on Live!
    const modeBtn = doc.createElement('button');
    modeBtn.type = 'button';
    const isInteractive = currentTestMode === 'interactive';
    modeBtn.className = `ops-persona-pill ops-persona-mode-toggle${isInteractive ? ' is-active' : ''}`;
    modeBtn.setAttribute('data-pilot-interactive-toggle', 'true');
    modeBtn.setAttribute('data-pilot-test-mode', isInteractive ? 'interactive' : 'readonly');
    modeBtn.setAttribute('aria-pressed', String(isInteractive));
    modeBtn.textContent = isInteractive ? 'Tương tác Pilot: BẬT' : 'Tương tác Pilot: TẮT (Chỉ xem)';
    modeBtn.addEventListener('click', () => {
      const nextMode = getPilotTestMode() === 'interactive' ? '' : 'interactive';
      const curSpec = PILOT_PERSONA_SPECS.find((s) => s.value === (getPilotPersona() || '')) || PILOT_PERSONA_SPECS[0];
      handlePilotPersonaSwitch(curSpec.value, curSpec.label, { nextTestMode: nextMode });
    });

    personaBar.append(lbl, pills, modeBtn);
  }

  function updateHeaderAndBanner() {
    const a = effectiveActor || {};
    const displayName = a.name || a.displayName || a.email || 'Nhân sự Times Travel';
    const roleText = ROLE_LABELS[String(a.staffRole || a.role || '').toLowerCase()] || (a.isSuperAdmin ? 'Quản trị' : 'Nội bộ');
    actorNameSpan.textContent = displayName;
    actorRoleSpan.textContent = `\u00b7 ${roleText}`;

    syncManagementMenu();
    syncPilotPersonaBar();
    syncPrimaryNavSpecs();
    ensureBottomNavIntegrity();

    let visibleBottomCount = 0;
    for (const [r, btn] of desktopNavBtns.entries()) {
      btn.hidden = !canAccessOpsRoute(r, effectiveActor, bootstrapData?.config);
    }
    for (const [r, btn] of bottomNavBtns.entries()) {
      const allowed = canAccessOpsRoute(r, effectiveActor, bootstrapData?.config);
      btn.hidden = !allowed;
      if (allowed) visibleBottomCount += 1;
    }
    bottomNav.classList.toggle('ops-bottom-nav-3', visibleBottomCount === 3);
    bottomNav.classList.toggle('ops-bottom-nav-4', visibleBottomCount === 4);
    bottomNav.classList.toggle('ops-bottom-nav-5', visibleBottomCount >= 5);
    if (visibleBottomCount === 3) {
      bottomNav.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';
    } else {
      bottomNav.style.removeProperty('grid-template-columns');
    }
    bottomNav.setAttribute('data-bnav-count', String(visibleBottomCount));
    updateActiveNav(currentRoute);
    const accSubNav = resolveUiAccountingSubrole(effectiveActor);
    ctvReqQuickBtn.hidden = isCheckboxRbacSourceUi(effectiveActor?.rbacSource) && !effectiveActor?.pilotPersonaActive
      ? (effectiveActor?.isSuperAdmin !== true && effectiveActor?.canReceiveCtvRequestsCskh !== true)
      : Boolean(accSubNav && effectiveActor?.canReceiveCtvRequestsCskh !== true);

    const { env, gmailMode, isPre2027LiveSoftLaunch } = resolvePre2027LiveSoftLaunchInfo(bootstrapData);

    if (isPre2027LiveSoftLaunch) {
      // T24-M06 [6.1 A]: Collapse wide pre-2027 yellow/green LIVE banner into compact "LIVE" pill for Founder/IT only
      pilotBanner.hidden = true;
      pilotBanner.innerHTML = '';
      pilotBanner.removeAttribute('data-ops-pilot-e2e-banner');
    } else if (env === 'pilot' || gmailMode !== 'live') {
      pilotBanner.hidden = false;
      pilotBanner.setAttribute('data-ops-pilot-e2e-banner', env === 'pilot' ? 'true' : 'false');
      pilotBanner.innerHTML = '';
      const badge = doc.createElement('span');
      badge.className = 'ops-pilot-badge';
      badge.textContent = env === 'pilot'
        ? (gmailMode === 'pilot_allowlist' ? 'PILOT \u00b7 GỬI THỬ ALLOWLIST' : 'PILOT \u00b7 CHẠY THỬ A\u2013Z')
        : 'LIVE \u00b7 XEM TRƯỚC EMAIL';
      const msg = doc.createElement('span');
      msg.textContent = env === 'pilot'
        ? 'Môi trường Pilot đang bật chạy thử A\u2013Z \u2014 Sales tạo đơn/gửi thư mô phỏng & Kế toán tự nhập dữ liệu mẫu độc lập với Live'
        : 'Chưa bật gửi Gmail thật \u2014 nút Gửi email chỉ lưu bản nháp kiểm thử.';
      pilotBanner.append(badge, msg);
    } else {
      pilotBanner.hidden = true;
      pilotBanner.removeAttribute('data-ops-pilot-e2e-banner');
    }

    syncLiveStatusPill();
    syncTetThemeConfig();
  }

  function syncLiveStatusPill() {
    const slots = viewHost.querySelectorAll('[data-ops-live-pill-slot="1"]');
    for (const s of slots) {
      s.innerHTML = '';
      s.hidden = true;
      s.style.display = 'none';
    }
    livePillFallbackBar.innerHTML = '';
    livePillFallbackBar.hidden = true;
    livePillFallbackBar.style.display = 'none';
  }

  function updateActiveNav(route) {
    const isTaxNav = isTaxAccountantShellActor(effectiveActor);
    let highlightRoute = route;
    if (route === 'order-detail' || route === 'email-preview' || route === 'create-order') highlightRoute = 'orders';
    else if (isTaxNav && (route === 'finance' || route === 'invoices' || route === 'vat' || FINANCE_ROUTE_HIGHLIGHT_SET.has(route))) highlightRoute = 'invoices';
    else if (FINANCE_ROUTE_HIGHLIGHT_SET.has(route)) highlightRoute = 'finance';

    for (const [r, btn] of desktopNavBtns.entries()) {
      btn.classList.toggle('is-active', r === highlightRoute);
    }
    for (const [r, btn] of bottomNavBtns.entries()) {
      btn.classList.toggle('is-active', r === highlightRoute);
    }
    manageBtn.classList.toggle('is-active', MANAGEMENT_ROUTE_SET.has(route));
    for (const itemBtn of managePop.querySelectorAll('.ops-manage-item')) {
      itemBtn.classList.toggle('is-active', itemBtn.getAttribute('data-nav-route') === route);
    }
  }

  async function refreshBootstrap() {
    const res = await client.getBootstrap();
    bootstrapData = res || {};
    if (res?.actor && typeof res.actor === 'object') {
      effectiveActor = { ...res.actor };
      if (res.actor.isSuperAdmin === true || String(res.actor.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
        isOriginalSuperAdmin = true;
      }
    }
    const nextScopeSig = computeActorScopeSignature(effectiveActor);
    if (nextScopeSig !== lastActorScopeSig) {
      lastActorScopeSig = nextScopeSig;
      resetWorkspaceRoleScopedCaches();
    }
    ctx.bootstrap = bootstrapData;
    ctx.actor = effectiveActor;
    syncOpsDraftContextGlobals();
    updateHeaderAndBanner();
    syncPushUiCapability();
    return bootstrapData;
  }

  function getCachedCatalogHotels() {
    if (Array.isArray(sharedUiState.catalogHotels) && sharedUiState.catalogHotels.length > 0) {
      return sharedUiState.catalogHotels;
    }
    if (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length > 0) {
      sharedUiState.catalogHotels = globalThis.window.CATALOG.hotels;
      return sharedUiState.catalogHotels;
    }
    if (Array.isArray(globalThis?.__ttPortalCatalogHotels) && globalThis.__ttPortalCatalogHotels.length > 0) {
      sharedUiState.catalogHotels = globalThis.__ttPortalCatalogHotels;
      return sharedUiState.catalogHotels;
    }
    return [];
  }

  async function ensureCatalogHotelsLoaded({ force = false } = {}) {
    const existing = getCachedCatalogHotels();
    if (!force && existing.length > 0) {
      globalThis.__ttPortalCatalogHotels = existing;
      ctx.catalogHotels = existing;
      return existing;
    }
    if (!force && catalogIndexPromise) {
      return catalogIndexPromise;
    }
    if (typeof client.fetchCatalogIndex !== 'function') {
      return existing;
    }
    const loadPromise = Promise.resolve()
      .then(() => client.fetchCatalogIndex())
      .then((hotels) => {
        const arr = Array.isArray(hotels) ? hotels.filter(Boolean) : [];
        if (arr.length > 0) {
          sharedUiState.catalogHotels = arr;
          globalThis.__ttPortalCatalogHotels = arr;
          ctx.catalogHotels = arr;
        }
        return sharedUiState.catalogHotels;
      })
      .catch(() => getCachedCatalogHotels())
      .finally(() => {
        if (catalogIndexPromise === loadPromise) {
          catalogIndexPromise = null;
        }
      });
    catalogIndexPromise = loadPromise;
    return loadPromise;
  }

  async function getHotelRoomTypes(supplier = {}, opts = {}) {
    const sup = supplier && typeof supplier === 'object' ? supplier : {};
    const forceRefresh = opts?.forceRefresh === true;
    let loadError = false;
    let errorMessage = '';
    let catalogHotels = getCachedCatalogHotels();
    if (!catalogHotels.length || forceRefresh) {
      if (typeof client.fetchCatalogIndex === 'function') {
        try {
          const loaded = await ensureCatalogHotelsLoaded({ force: forceRefresh && !catalogHotels.length });
          catalogHotels = Array.isArray(loaded) ? loaded : [];
        } catch (err) {
          loadError = true;
          errorMessage = err?.message || 'Không tải được danh mục khách sạn.';
        }
      }
    }
    const hintId = String(sup.catalogHotelId || sup.facilityId || sup.hotelId || '').trim();
    const hintKey = hintId.toLowerCase();
    if (forceRefresh && hintKey) {
      sharedUiState.hotelDetailCache.delete(hintKey);
    }
    const initialDetail = hintKey ? (sharedUiState.hotelDetailCache.get(hintKey) || null) : null;
    let resolved = resolveHotelRoomTypeOptions(sup, catalogHotels, initialDetail);

    const targetId = String(resolved.matchedHotelId || hintId || '').trim();
    const cacheKey = targetId.toLowerCase();
    if (forceRefresh && cacheKey) {
      sharedUiState.hotelDetailCache.delete(cacheKey);
    }
    if (targetId && (resolved.needsFullDetailFetch || !resolved.hasCatalogRooms)) {
      if (!forceRefresh && sharedUiState.hotelDetailCache.has(cacheKey)) {
        const cached = sharedUiState.hotelDetailCache.get(cacheKey);
        resolved = resolveHotelRoomTypeOptions(sup, catalogHotels, cached);
      } else if (typeof client.fetchHotelCatalogFull === 'function') {
        let pending = !forceRefresh ? hotelDetailInFlight.get(cacheKey) : null;
        if (!pending) {
          pending = Promise.resolve()
            .then(() => client.fetchHotelCatalogFull(targetId))
            .then((detail) => {
              if (detail && typeof detail === 'object') {
                sharedUiState.hotelDetailCache.set(cacheKey, detail);
                return { ok: true, detail };
              }
              return { ok: false, detail: null, error: 'EMPTY_HOTEL_DETAIL' };
            })
            .catch((err) => ({ ok: false, detail: null, error: err?.message || 'FETCH_ERROR' }))
            .finally(() => {
              hotelDetailInFlight.delete(cacheKey);
            });
          hotelDetailInFlight.set(cacheKey, pending);
        }
        const fetchRes = await pending;
        if (fetchRes && fetchRes.ok && fetchRes.detail && typeof fetchRes.detail === 'object') {
          resolved = resolveHotelRoomTypeOptions(sup, catalogHotels, fetchRes.detail);
        } else if (fetchRes && !fetchRes.ok && !resolved.hasCatalogRooms && fetchRes.error !== 'EMPTY_HOTEL_DETAIL') {
          loadError = true;
          errorMessage = String(fetchRes.error || 'Chưa tải được hạng phòng.');
        }
      }
    }

    return {
      options: Array.isArray(resolved.options) ? resolved.options : [],
      hasCatalogRooms: Boolean(resolved.hasCatalogRooms),
      matchedHotelId: String(resolved.matchedHotelId || targetId || ''),
      loadError: Boolean(loadError && (!resolved.options || resolved.options.length === 0)),
      errorMessage
    };
  }

  function openFinanceDrawer(orderSummary) {
    if (customFinanceDrawerHandler) {
      return customFinanceDrawerHandler(orderSummary, ctx, rootEl);
    }
    return import('./OpsFinanceDrawer.js')
      .then((m) => {
        if (m && typeof m.openOpsFinanceDrawer === 'function') {
          return m.openOpsFinanceDrawer(orderSummary, ctx);
        }
        return renderPhase1FinanceDrawer(orderSummary, ctx, rootEl);
      })
      .catch(() => renderPhase1FinanceDrawer(orderSummary, ctx, rootEl));
  }

  function runCleanup() {
    if (typeof currentCleanup === 'function') {
      try { currentCleanup(); } catch {}
    }
    currentCleanup = null;
  }

  async function mountFinanceOverview(routeParams, seq, { fallbackSubTab = '' } = {}) {
    const hubParams = routeParams && typeof routeParams === 'object' ? { ...routeParams } : {};
    if (hubParams.section) {
      viewHost.setAttribute('data-ops-finance-section', String(hubParams.section));
    } else {
      viewHost.removeAttribute('data-ops-finance-section');
    }
    if (hubParams.subTab) {
      viewHost.setAttribute('data-ops-finance-subtab', String(hubParams.subTab));
    } else {
      viewHost.removeAttribute('data-ops-finance-subtab');
    }
    if (hubParams.tab || hubParams.voucherType) {
      viewHost.setAttribute('data-ops-finance-tab', String(hubParams.tab || hubParams.voucherType));
    } else {
      viewHost.removeAttribute('data-ops-finance-tab');
    }
    const hubBranch = hubParams.branch || hubParams.branchCode || '';
    if (hubBranch) viewHost.setAttribute('data-ops-filter-branch', String(hubBranch));
    else viewHost.removeAttribute('data-ops-filter-branch');
    if (hubParams.fundAccountGroup) viewHost.setAttribute('data-ops-filter-fund-group', String(hubParams.fundAccountGroup));
    else viewHost.removeAttribute('data-ops-filter-fund-group');
    if (hubParams.period) viewHost.setAttribute('data-ops-filter-period', String(hubParams.period));
    else viewHost.removeAttribute('data-ops-filter-period');
    if (hubParams.ym) viewHost.setAttribute('data-ops-filter-ym', String(hubParams.ym));
    else viewHost.removeAttribute('data-ops-filter-ym');
    if (hubParams.dateFrom) viewHost.setAttribute('data-ops-filter-date-from', String(hubParams.dateFrom));
    else viewHost.removeAttribute('data-ops-filter-date-from');
    if (hubParams.dateTo) viewHost.setAttribute('data-ops-filter-date-to', String(hubParams.dateTo));
    else viewHost.removeAttribute('data-ops-filter-date-to');
    if (hubParams.debtSide) viewHost.setAttribute('data-ops-finance-debt-side', String(hubParams.debtSide));
    else viewHost.removeAttribute('data-ops-finance-debt-side');
    if (hubParams.onlyRemainingPositive === true) viewHost.setAttribute('data-ops-finance-only-remaining-positive', 'true');
    else viewHost.removeAttribute('data-ops-finance-only-remaining-positive');
    sharedUiState.lastFinanceParams = { ...hubParams };
    try {
      const mod = await import('./OpsFinanceHubView.js');
      if (seq !== routeSeq || isClosed) return null;
      const fn = mod?.renderOpsFinanceHubView || mod?.mountOpsFinanceHubView || mod?.default;
      if (typeof fn === 'function') {
        return await fn(viewHost, ctx, hubParams);
      }
    } catch (_) {
      if (seq !== routeSeq || isClosed) return null;
    }
    if (fallbackSubTab && FINANCE_SUBTAB_SET.has(fallbackSubTab)) {
      return mountFinanceSubView(fallbackSubTab, hubParams, seq);
    }
    return renderFallbackFinanceHubView(viewHost, ctx);
  }

  async function mountFinanceSubView(subTab, routeParams, seq) {
    let targetSub = String(subTab || sharedUiState.lastFinanceSubTab || 'vouchers').trim().toLowerCase();
    if (!FINANCE_SUBTAB_SET.has(targetSub) || !canAccessFinanceSubTab(targetSub, effectiveActor)) {
      targetSub = resolveDefaultFinanceSubTab(effectiveActor);
    }
    activeFinanceSubTab = targetSub;
    sharedUiState.lastFinanceSubTab = targetSub;
    sharedUiState.lastFinanceParams = routeParams && typeof routeParams === 'object' ? { ...routeParams } : {};

    viewHost.innerHTML = '';
    const hub = doc.createElement('div');
    hub.className = 'ops-fin-hub';
    hub.setAttribute('data-ops-finance-hub', 'true');

    const subBarHead = doc.createElement('div');
    subBarHead.className = 'ops-fin-subbar-head';
    const backHubBtn = doc.createElement('button');
    backHubBtn.type = 'button';
    backHubBtn.className = 'ops-back-link';
    backHubBtn.setAttribute('data-finance-back-hub', 'true');
    backHubBtn.appendChild(createNavIconSvg(doc, 'back'));
    const backLbl = doc.createElement('span');
    backLbl.textContent = 'Tổng quan Tài chính';
    backHubBtn.appendChild(backLbl);
    backHubBtn.addEventListener('click', () => navigate('finance', {}));
    subBarHead.appendChild(backHubBtn);

    const tabBar = doc.createElement('div');
    tabBar.className = 'ops-fin-subtabs';
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Phân hệ Tài chính');

    for (const spec of FINANCE_SUBTAB_SPECS) {
      if (!canAccessFinanceSubTab(spec.key, effectiveActor)) continue;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = `ops-fin-subtab-btn${spec.key === activeFinanceSubTab ? ' is-active' : ''}`;
      btn.setAttribute('aria-selected', spec.key === activeFinanceSubTab ? 'true' : 'false');
      btn.setAttribute('data-finance-subtab', spec.key);
      btn.textContent = spec.label;
      btn.addEventListener('click', () => {
        if (activeFinanceSubTab === spec.key) return;
        navigate('finance', { subTab: spec.key });
      });
      tabBar.appendChild(btn);
    }

    const subHost = doc.createElement('div');
    subHost.className = 'ops-fin-subhost';
    subHost.innerHTML = '<div class="ops-loading-box">Đang tải phân hệ Tài chính...</div>';
    hub.append(subBarHead, tabBar, subHost);
    viewHost.appendChild(hub);

    let maybeCleanup = null;
    if (activeFinanceSubTab === 'vouchers') {
      const mod = await import('./OpsFinanceDrawer.js');
      if (seq !== routeSeq || isClosed) return null;
      if (typeof mod.renderOpsFinanceVouchersView === 'function') {
        maybeCleanup = await mod.renderOpsFinanceVouchersView(subHost, ctx, routeParams);
      }
    } else if (activeFinanceSubTab === 'reconcile') {
      const mod = await import('./OpsReconcileView.js');
      if (seq !== routeSeq || isClosed) return null;
      maybeCleanup = await mod.renderOpsReconcileView(subHost, ctx, routeParams);
    } else if (activeFinanceSubTab === 'invoices') {
      const mod = await import('./OpsInvoiceView.js');
      if (seq !== routeSeq || isClosed) return null;
      maybeCleanup = await mod.renderOpsInvoiceView(subHost, ctx, routeParams);
    } else if (activeFinanceSubTab === 'commissions' || activeFinanceSubTab === 'commission_payouts') {
      const mod = await import('./OpsCommissionView.js');
      if (seq !== routeSeq || isClosed) return null;
      maybeCleanup = await mod.renderOpsCommissionView(subHost, ctx, routeParams);
    } else if (activeFinanceSubTab === 'payroll') {
      const mod = await import('./OpsFinanceHubView.js');
      if (seq !== routeSeq || isClosed) return null;
      const fn = mod?.renderOpsFinanceHubView || mod?.mountOpsFinanceHubView;
      if (typeof fn === 'function') {
        maybeCleanup = await fn(subHost, ctx, { ...routeParams, section: 'payroll_commissions', subTab: 'payroll_multi_period' });
      }
    } else if (activeFinanceSubTab === 'reports') {
      const mod = await import('./OpsDashboardView.js');
      if (seq !== routeSeq || isClosed) return null;
      const fn = mod.renderOpsFinanceReportsView || mod.renderOpsDashboardView;
      if (typeof fn === 'function') {
        maybeCleanup = await fn(subHost, ctx, { ...routeParams, mode: 'finance_report' });
      }
    }
    return maybeCleanup;
  }

  async function navigate(route, routeParams = {}, navOpts = {}) {
    if (isClosed) return;
    const seq = ++routeSeq;
    closeTopPopovers();

    const nextRoute = normalizeRoute(route);
    const nextParams = routeParams && typeof routeParams === 'object' ? { ...routeParams } : {};

    // Push previous screen onto navHistoryStack unless going back or replacing initial screen
    if (hasMountedInitialRoute && !navOpts?.isBack && !navOpts?.replaceHistory) {
      const prevKey = serializeNavKey(currentRoute, currentRouteParams);
      const nextKey = serializeNavKey(nextRoute, nextParams);
      if (prevKey !== nextKey) {
        navHistoryStack.push({
          route: currentRoute,
          params: cloneHistoryParams(currentRouteParams),
          activeFinanceSubTab,
          ordersFilter: ctx.__opsOrderListState
            ? { ...ctx.__opsOrderListState }
            : (sharedUiState.ordersFilter ? { ...sharedUiState.ordersFilter } : null),
          scrollTop: mainEl.scrollTop || 0
        });
        if (navHistoryStack.length > 30) navHistoryStack.shift();
      }
    }

    // Save scroll position when leaving orders list so returning restores exact view
    if (currentRoute === 'orders') {
      sharedUiState.ordersScrollTop = mainEl.scrollTop || 0;
    }

    runCleanup();
    currentRoute = nextRoute;
    currentRouteParams = nextParams;
    hasMountedInitialRoute = true;
    syncBackButtonState();
    ensureBottomNavIntegrity();
    updateActiveNav(currentRoute);
    syncTetWelcomeBannerVisibility();

    if (currentRoute === 'finance') {
      const isTaxNav = isTaxAccountantShellActor(effectiveActor);
      const accSub = resolveUiAccountingSubrole(effectiveActor);
      const reqSub = String(currentRouteParams.subTab || '').trim().toLowerCase();
      const reqSec = String(currentRouteParams.section || '').trim().toLowerCase();
      const isAgmActor = String(effectiveActor?.email || '').trim().toLowerCase() === 'agm.timestravel@gmail.com'
        || String(effectiveActor?.staffRole || effectiveActor?.role || '').trim().toLowerCase() === 'agm';
      const isPaymentUncDefault = !isAdosSalesActorUi(effectiveActor)
        && (accSub === 'accountant_payment' || effectiveActor?.canManagePaymentUnc === true || isAgmActor)
        && effectiveActor?.canCreateReceiptVoucher !== true
        && effectiveActor?.canCollectReconcile !== true;
      if (isTaxNav) {
        const isAllowedTaxFin = (
          (!reqSub && !reqSec)
          || reqSub === 'vat'
          || reqSub === 'invoices'
          || reqSub === 'vat_invoices'
          || reqSec === 'vat'
          || reqSec === 'invoices'
          || (reqSec === 'reconcile' && (reqSub === 'vat' || reqSub === 'invoices'))
        );
        if (!isAllowedTaxFin) {
          viewHost.removeAttribute('data-ops-finance-section');
          viewHost.removeAttribute('data-ops-finance-subtab');
          viewHost.innerHTML = '';
          const deny = doc.createElement('div');
          deny.className = 'ops-alert ops-alert-red';
          deny.setAttribute('data-ops-access-denied', reqSub || reqSec || 'finance');
          deny.textContent = 'Tài khoản Kế toán Thuế chỉ được truy cập Dashboard, Danh sách đơn và Hóa đơn VAT.';
          const backDashBtn = doc.createElement('button');
          backDashBtn.type = 'button';
          backDashBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
          backDashBtn.setAttribute('data-action', 'tax-denied-back-dashboard');
          backDashBtn.style.marginTop = '10px';
          backDashBtn.textContent = 'Quay về Dashboard';
          backDashBtn.addEventListener('click', () => navigate('dashboard', {}, { replaceHistory: true }));
          viewHost.append(deny, backDashBtn);
          return;
        }
        currentRoute = 'invoices';
        updateActiveNav('invoices');
        syncTetWelcomeBannerVisibility();
      } else if (isPaymentUncDefault && !currentRouteParams.subTab && !currentRouteParams.section) {
        currentRouteParams = { ...currentRouteParams, section: 'payment', subTab: 'pending_transfer' };
      }
    }

    const financeDeepLink = resolveFinanceDeepLink(currentRoute, currentRouteParams);
    if (financeDeepLink?.requiresDirectorDebtRbac && !canAccessDirectorDebtRoute(effectiveActor)) {
      viewHost.removeAttribute('data-ops-finance-section');
      viewHost.removeAttribute('data-ops-finance-subtab');
      viewHost.innerHTML = '';
      const deny = doc.createElement('div');
      deny.className = 'ops-alert ops-alert-red';
      deny.setAttribute('data-ops-access-denied', 'director_debt');
      deny.textContent = 'Tài khoản của bạn không có quyền truy cập Công nợ Giám đốc (chỉ Kế toán và Founder/Quản trị).';
      viewHost.appendChild(deny);
      return;
    }

    if (currentRoute === 'customers') {
      const crmAccess = resolveCrmAccessUi(effectiveActor, bootstrapData?.config);
      if (!crmAccess.allowed) {
        viewHost.removeAttribute('data-ops-finance-section');
        viewHost.removeAttribute('data-ops-finance-subtab');
        viewHost.innerHTML = '';
        const box = doc.createElement('div');
        box.className = crmAccess.liveDisabled ? 'ops-alert ops-alert-amber' : 'ops-alert ops-alert-red';
        box.setAttribute(crmAccess.liveDisabled ? 'data-ops-crm-live-locked' : 'data-ops-access-denied', 'customers');
        box.textContent = crmAccess.liveDisabled
          ? CRM_LIVE_LOCKED_MESSAGE_VI
          : (crmAccess.message || 'Tài khoản của bạn không có quyền truy cập phân hệ Khách hàng (CRM).');
        const backDashBtn = doc.createElement('button');
        backDashBtn.type = 'button';
        backDashBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
        backDashBtn.setAttribute('data-action', 'crm-denied-back-dashboard');
        backDashBtn.style.marginTop = '10px';
        backDashBtn.textContent = 'Quay về Tổng quan';
        backDashBtn.addEventListener('click', () => navigate('dashboard', {}, { replaceHistory: true }));
        viewHost.append(box, backDashBtn);
        return;
      }
    }

    if (
      !canAccessOpsRoute(currentRoute, effectiveActor, bootstrapData?.config)
      || (financeDeepLink?.requiresReserveFundsRbac && !canAccessReserveFundsRoute(effectiveActor))
      || (financeDeepLink?.requiresReportsRbac && !canAccessFinanceSubTab(financeDeepLink.subTab === 'reserve_funds' ? 'reserve_funds' : 'reports', effectiveActor))
    ) {
      viewHost.removeAttribute('data-ops-finance-section');
      viewHost.removeAttribute('data-ops-finance-subtab');
      viewHost.innerHTML = '';
      const deny = doc.createElement('div');
      deny.className = 'ops-alert ops-alert-red';
      deny.setAttribute('data-ops-access-denied', currentRoute);
      deny.textContent = currentRoute === 'staff'
        ? 'Tài khoản của bạn không có quyền truy cập mục Nhân viên nội bộ.'
        : (currentRoute === 'attendance'
          ? 'Tài khoản của bạn không có quyền truy cập phân hệ Chấm công & Lịch trực.'
          : (currentRoute === 'commissions' || currentRoute === 'kpi'
            ? 'Tài khoản của bạn không có quyền truy cập KPI & Hoa hồng.'
            : (currentRoute === 'my-payslip'
              && String(bootstrapData?.config?.activeDataEnv || '').trim().toLowerCase() === 'live'
              && (bootstrapData?.config?.payrollEnabledLive === false || bootstrapData?.config?.payrollEnabledEffective === false)
              ? 'Phân hệ Lương & Bảo hiểm đang tạm khóa trên Live chờ bổ sung cột CH:CL trên Sheet PHÂN QUYỀN và xác nhận của Founder.'
              : 'Tài khoản của bạn không có quyền truy cập phân hệ này.')));
      viewHost.appendChild(deny);
      if (currentRoute === 'staff' || isTaxAccountantShellActor(effectiveActor)) {
        const backDashBtn = doc.createElement('button');
        backDashBtn.type = 'button';
        backDashBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
        backDashBtn.setAttribute('data-action', currentRoute === 'staff' ? 'staff-denied-back-dashboard' : 'tax-denied-back-dashboard');
        backDashBtn.textContent = currentRoute === 'staff' ? 'Quay về Tổng quan' : 'Quay về Dashboard';
        backDashBtn.addEventListener('click', () => navigate('dashboard', {}, { replaceHistory: true }));
        viewHost.appendChild(backDashBtn);
      }
      return;
    }

    if (!financeDeepLink && currentRoute !== 'finance') {
      viewHost.removeAttribute('data-ops-finance-section');
      viewHost.removeAttribute('data-ops-finance-subtab');
      viewHost.removeAttribute('data-ops-finance-tab');
      viewHost.removeAttribute('data-ops-finance-debt-side');
      viewHost.removeAttribute('data-ops-finance-only-remaining-positive');
    }
    if (currentRoute !== 'suppliers') {
      viewHost.removeAttribute('data-ops-suppliers-subview');
    }
    const routeBranch = currentRouteParams?.branch || currentRouteParams?.branchCode || '';
    if (routeBranch) viewHost.setAttribute('data-ops-filter-branch', String(routeBranch));
    else viewHost.removeAttribute('data-ops-filter-branch');
    if (currentRouteParams?.fundAccountGroup) viewHost.setAttribute('data-ops-filter-fund-group', String(currentRouteParams.fundAccountGroup));
    else viewHost.removeAttribute('data-ops-filter-fund-group');
    if (currentRouteParams?.period) viewHost.setAttribute('data-ops-filter-period', String(currentRouteParams.period));
    else viewHost.removeAttribute('data-ops-filter-period');
    if (currentRouteParams?.ym) viewHost.setAttribute('data-ops-filter-ym', String(currentRouteParams.ym));
    else viewHost.removeAttribute('data-ops-filter-ym');
    if (currentRouteParams?.dateFrom) viewHost.setAttribute('data-ops-filter-date-from', String(currentRouteParams.dateFrom));
    else viewHost.removeAttribute('data-ops-filter-date-from');
    if (currentRouteParams?.dateTo) viewHost.setAttribute('data-ops-filter-date-to', String(currentRouteParams.dateTo));
    else viewHost.removeAttribute('data-ops-filter-date-to');

    // Pre-apply optional staff/branch/todoFilter/category/period/fundAccountGroup filters onto shared OpsOrderListView state
    if (currentRoute === 'orders' && routeParams && typeof routeParams === 'object') {
      if (!ctx.__opsOrderListState || typeof ctx.__opsOrderListState !== 'object') {
        ctx.__opsOrderListState = {
          orderType: 'ALL',
          q: '',
          status: '',
          todoFilter: '',
          ctvCategory: 'all',
          dateFrom: '',
          dateTo: '',
          period: '',
          fundAccountGroup: '',
          salesEmail: '',
          branch: '',
          filterOpen: false,
          scrollTop: 0
        };
      }
      if (typeof routeParams.salesEmail === 'string') ctx.__opsOrderListState.salesEmail = routeParams.salesEmail;
      if (typeof routeParams.branch === 'string') ctx.__opsOrderListState.branch = routeParams.branch;
      if (typeof routeParams.status === 'string') ctx.__opsOrderListState.status = routeParams.status;
      if (typeof routeParams.dateFrom === 'string') ctx.__opsOrderListState.dateFrom = routeParams.dateFrom;
      if (typeof routeParams.dateTo === 'string') ctx.__opsOrderListState.dateTo = routeParams.dateTo;
      if (typeof routeParams.period === 'string') ctx.__opsOrderListState.period = routeParams.period;
      if (typeof routeParams.fundAccountGroup === 'string') ctx.__opsOrderListState.fundAccountGroup = routeParams.fundAccountGroup;
      if (typeof routeParams.excludeCancelled === 'boolean') ctx.__opsOrderListState.excludeCancelled = routeParams.excludeCancelled;
      if (typeof routeParams.todoFilter === 'string') {
        ctx.__opsOrderListState.todoFilter = routeParams.todoFilter;
        if (routeParams.todoFilter && routeParams.status === undefined) {
          ctx.__opsOrderListState.status = '';
        }
      } else if (typeof routeParams.status === 'string' && routeParams.todoFilter === undefined) {
        ctx.__opsOrderListState.todoFilter = '';
      }
      if (typeof routeParams.category === 'string') {
        ctx.__opsOrderListState.ctvCategory = routeParams.category || 'all';
      }
      if (routeParams.tab === 'ctv_requests' || routeParams.orderType === 'CTV_REQUESTS') {
        ctx.__opsOrderListState.orderType = 'CTV_REQUESTS';
      }
      if (typeof routeParams.q === 'string') ctx.__opsOrderListState.q = routeParams.q;
      if (typeof routeParams.vatFilter === 'string') ctx.__opsOrderListState.vatFilter = routeParams.vatFilter;
      if (typeof routeParams.hasVatRequest === 'string') {
        const hvr = routeParams.hasVatRequest.trim().toLowerCase();
        if (hvr === 'no' || hvr === 'false' || hvr === 'not_requested') ctx.__opsOrderListState.vatFilter = 'not_requested';
        else if (hvr === 'yes' || hvr === 'true' || hvr === 'requested') ctx.__opsOrderListState.vatFilter = 'requested';
      }
      if (typeof routeParams.vatStatus === 'string') ctx.__opsOrderListState.vatStatus = routeParams.vatStatus;
      if (Array.isArray(routeParams.paymentSources)) ctx.__opsOrderListState.paymentSources = [...routeParams.paymentSources];
      if (typeof routeParams.needFixOnly === 'boolean') ctx.__opsOrderListState.needFixOnly = routeParams.needFixOnly;
      sharedUiState.ordersFilter = { ...ctx.__opsOrderListState };
    }

    viewHost.innerHTML = '<div class="ops-loading-box">Đang tải màn hình...</div>';

    try {
      let maybeCleanup = null;
      if (currentRoute === 'dashboard') {
        const mod = await import('./OpsDashboardView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsDashboardView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'create-order') {
        maybeCleanup = await renderOpsDetailedOrderView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'quick-order') {
        maybeCleanup = await renderOpsQuickOrderView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'email-preview') {
        maybeCleanup = await renderOpsEmailPreviewView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'order-detail') {
        const cleanOrderCode = String(routeParams?.orderCode || routeParams?.order || '').trim().toUpperCase();
        const orderDetailParams = cleanOrderCode && !routeParams?.orderCode
          ? { ...routeParams, orderCode: cleanOrderCode }
          : routeParams;
        if (cleanOrderCode && typeof client?.getOrderDetail === 'function') {
          let prefetchedRes = null;
          let prefetchedErr = null;
          try {
            prefetchedRes = await client.getOrderDetail(cleanOrderCode);
          } catch (ordErr) {
            prefetchedErr = ordErr;
          }
          if (seq !== routeSeq || isClosed) return;
          const forbiddenErr = prefetchedErr
            ? (isOrderAccessForbiddenError(prefetchedErr) ? prefetchedErr : null)
            : (prefetchedRes && prefetchedRes.ok === false && isOrderAccessForbiddenError(prefetchedRes) ? prefetchedRes : null);
          if (forbiddenErr) {
            renderOrderAccessDeniedView(viewHost, doc, {
              orderCode: cleanOrderCode,
              err: forbiddenErr,
              onBackToOrders: () => navigate('orders'),
              onBackToDashboard: () => navigate('dashboard')
            });
            ensureBottomNavIntegrity();
            syncLiveStatusPill();
            syncTetWelcomeBannerVisibility();
            mainEl.scrollTop = 0;
            return;
          }
          let consumedPrefetch = false;
          const wrappedGetOrderDetail = async (code, ...rest) => {
            const reqCode = String(code || '').trim().toUpperCase();
            if (!consumedPrefetch && reqCode === cleanOrderCode) {
              consumedPrefetch = true;
              if (prefetchedErr) throw prefetchedErr;
              return prefetchedRes;
            }
            return client.getOrderDetail(code, ...rest);
          };
          const wrappedClient = new Proxy(client, {
            get(target, prop) {
              if (prop === 'getOrderDetail') return wrappedGetOrderDetail;
              const val = Reflect.get(target, prop, target);
              return typeof val === 'function' ? val.bind(target) : val;
            }
          });
          maybeCleanup = await renderOpsOrderDetailView(viewHost, { ...ctx, client: wrappedClient }, orderDetailParams);
        } else {
          maybeCleanup = await renderOpsOrderDetailView(viewHost, ctx, orderDetailParams);
        }
      } else if (currentRoute === 'orders') {
        const mod = await import('./OpsOrderListView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsOrderListView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'suppliers') {
        if (routeParams?.subview) {
          viewHost.setAttribute('data-ops-suppliers-subview', String(routeParams.subview));
        } else {
          viewHost.removeAttribute('data-ops-suppliers-subview');
        }
        sharedUiState.lastSupplierParams = { ...currentRouteParams };
        const mod = await import('./OpsSuppliersView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsSuppliersView(viewHost, ctx, { ...currentRouteParams });
      } else if (
        (currentRoute === 'invoices' || currentRoute === 'vat')
        && (
          isTaxAccountantShellActor(effectiveActor)
          || isAdosSalesActorUi(effectiveActor)
          || currentRouteParams?.mode === 'sales_form'
          || currentRouteParams?.forceSalesForm === true
          || currentRouteParams?.standalone === true
        )
      ) {
        const mod = await import('./OpsInvoiceView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsInvoiceView(viewHost, ctx, { ...currentRouteParams });
      } else if (financeDeepLink) {
        if (financeDeepLink.kind === 'standalone_subview') {
          maybeCleanup = await mountFinanceSubView(financeDeepLink.subTab, financeDeepLink.params, seq);
        } else {
          maybeCleanup = await mountFinanceOverview(financeDeepLink.params, seq, {
            fallbackSubTab: financeDeepLink.fallbackSubTab || ''
          });
        }
      } else if (currentRoute === 'finance') {
        if (currentRouteParams?.subTab && FINANCE_SUBTAB_SET.has(String(currentRouteParams.subTab).toLowerCase())) {
          maybeCleanup = await mountFinanceSubView(currentRouteParams.subTab, currentRouteParams, seq);
        } else {
          maybeCleanup = await mountFinanceOverview(currentRouteParams, seq);
        }
      } else if (FINANCE_SUBTAB_SET.has(currentRoute)) {
        maybeCleanup = await mountFinanceSubView(currentRoute, routeParams, seq);
      } else if (currentRoute === 'kpi') {
        const mod = await import('./OpsCommissionView.js');
        if (seq !== routeSeq || isClosed) return;
        const isFounderActor = Boolean(effectiveActor?.isSuperAdmin || effectiveActor?.isFounder || effectiveActor?.isFounderViewer);
        maybeCleanup = await mod.renderOpsCommissionView(viewHost, ctx, {
          ...routeParams,
          screen: isFounderActor ? 'setup' : 'kpi',
          setupPill: 'targets'
        });
      } else if (currentRoute === 'go-live') {
        const mod = await import('./OpsGoLiveSettingsView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsGoLiveSettingsView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'loyalty') {
        // v6.8.13 (#9): lazy dynamic import only (0 KB in the CTV bundle); defensively release the CTV auth gate on /KLV.
        doc.body.classList?.remove?.('auth-locked');
        const mod = await import('./OpsLoyaltyView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsLoyaltyView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'attendance') {
        // v6.11.92 (Thẻ 37 — KT37.02/KT37.01): lazy dynamic import only (0 KB in CTV portal)
        doc.body.classList?.remove?.('auth-locked');
        try {
          const mod = await import('./OpsAttendanceView.js');
          if (seq !== routeSeq || isClosed) return;
          const fn = mod?.mountOpsAttendanceView || mod?.renderOpsAttendanceView || mod?.default;
          if (typeof fn === 'function') {
            maybeCleanup = await fn(viewHost, ctx, routeParams);
          } else {
            throw new Error('ATTENDANCE_VIEW_UNAVAILABLE');
          }
        } catch (attErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.setAttribute('data-ops-attendance-fallback', 'true');
          fallback.textContent = `Phân hệ Chấm công & Lịch trực đang được đồng bộ (${attErr?.message || 'module tạm thời chưa sẵn sàng'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      } else if (currentRoute === 'allotment-rooming') {
        // v6.8.31: lazy dynamic import only (0 KB static bloat on CTV portal) with graceful fallback if unavailable.
        doc.body.classList?.remove?.('auth-locked');
        try {
          const mod = await import('./OpsAllotmentRoomingView.js');
          if (seq !== routeSeq || isClosed) return;
          const fn = mod?.renderOpsAllotmentRoomingView || mod?.mountOpsAllotmentRoomingView || mod?.default;
          if (typeof fn === 'function') {
            maybeCleanup = await fn(viewHost, ctx, routeParams);
          } else {
            throw new Error('ALLOTMENT_ROOMING_VIEW_UNAVAILABLE');
          }
        } catch (roomingErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.setAttribute('data-allotment-rooming-fallback', 'true');
          fallback.textContent = `Phân hệ Quỹ Ôm & Rooming đang được đồng bộ (${roomingErr?.message || 'module tạm thời chưa sẵn sàng'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      } else if (currentRoute === 'my-payslip') {
        // v6.11.92 (Thẻ 37 — Đợt 3/4 KT37.03B / Q6): Personal closed payslip (CL) lazy dynamic import
        doc.body.classList?.remove?.('auth-locked');
        try {
          const mod = await import('./OpsPayrollInsuranceView.js');
          if (seq !== routeSeq || isClosed) return;
          const fn = mod?.mountOpsPayrollInsuranceView || mod?.renderOpsPayrollInsuranceView || mod?.default;
          if (typeof fn === 'function') {
            maybeCleanup = await fn(viewHost, ctx, { ...routeParams, mode: 'personal_only', initialTab: 'my_payslip' });
          } else {
            throw new Error('PAYROLL_VIEW_UNAVAILABLE');
          }
        } catch (payErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.setAttribute('data-my-payslip-fallback', 'true');
          fallback.textContent = `Phân hệ Phiếu lương của tôi đang được đồng bộ (${payErr?.message || 'module tạm thời chưa sẵn sàng'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      } else if (currentRoute === 'email-signature') {
        // v6.8.41 (T22-M04): lazy dynamic import only (0 KB in CTV portal) with safe try/catch fallback
        doc.body.classList?.remove?.('auth-locked');
        try {
          const mod = await import('./OpsEmailSignatureView.js');
          if (seq !== routeSeq || isClosed) return;
          const fn = mod?.renderOpsEmailSignatureView || mod?.mountOpsEmailSignatureView || mod?.default;
          if (typeof fn === 'function') {
            maybeCleanup = await fn(viewHost, ctx, routeParams);
          } else {
            throw new Error('EMAIL_SIGNATURE_VIEW_UNAVAILABLE');
          }
        } catch (sigErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.setAttribute('data-email-signature-fallback', 'true');
          fallback.textContent = `Trình cài đặt Chữ ký email đang được đồng bộ (${sigErr?.message || 'module tạm thời chưa sẵn sàng'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      } else if (currentRoute === 'gmail-connect') {
        // v6.8.42: lazy dynamic import only (0 KB in CTV portal) for Gmail OAuth Connect & Guide
        doc.body.classList?.remove?.('auth-locked');
        try {
          const mod = await import('./OpsGmailConnectGuideView.js');
          if (seq !== routeSeq || isClosed) return;
          const fn = mod?.mountOpsGmailConnectGuideView || mod?.renderOpsGmailConnectGuideView || mod?.default;
          if (typeof fn === 'function') {
            maybeCleanup = await fn(viewHost, ctx, routeParams);
          } else {
            throw new Error('GMAIL_CONNECT_GUIDE_VIEW_UNAVAILABLE');
          }
        } catch (gmailErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.setAttribute('data-gmail-connect-fallback', 'true');
          fallback.textContent = `Trình hướng dẫn Kết nối Gmail đang được đồng bộ (${gmailErr?.message || 'module tạm thời chưa sẵn sàng'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      } else if (currentRoute === 'customers') {
        doc.body.classList?.remove?.('auth-locked');
        try {
          const mod = await import('./OpsCustomersView.js');
          if (seq !== routeSeq || isClosed) return;
          const fn = mod?.renderOpsCustomersView || mod?.mountOpsCustomersView || mod?.default;
          if (typeof fn === 'function') {
            maybeCleanup = await fn(viewHost, ctx, routeParams);
          } else {
            throw new Error('CUSTOMERS_VIEW_UNAVAILABLE');
          }
        } catch (crmErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.setAttribute('data-ops-customers-fallback', 'true');
          fallback.textContent = `Phân hệ Khách hàng (CRM) đang được đồng bộ (${crmErr?.message || 'module tạm thời chưa sẵn sàng'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      } else if (currentRoute === 'staff') {
        try {
          const { mountOpsStaffView } = await import('./OpsStaffView.js');
          if (seq !== routeSeq || isClosed) return;
          if (typeof mountOpsStaffView === 'function') {
            maybeCleanup = await mountOpsStaffView(viewHost, ctx, routeParams);
          } else {
            throw new Error('STAFF_VIEW_UNAVAILABLE');
          }
        } catch (staffErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.textContent = `Phân hệ Quản lý Nhân viên đang được hoàn tất kích hoạt (${staffErr?.message || 'module đang đồng bộ'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      }

      const cleanupFn = typeof maybeCleanup === 'function'
        ? maybeCleanup
        : (maybeCleanup && typeof maybeCleanup.destroy === 'function' ? () => maybeCleanup.destroy() : null);

      if (seq !== routeSeq || isClosed) {
        if (cleanupFn) {
          try { cleanupFn(); } catch {}
        }
        return;
      }

      currentCleanup = cleanupFn;
      ensureBottomNavIntegrity();
      syncLiveStatusPill();
      syncTetWelcomeBannerVisibility();

      const targetScroll = navOpts?.isBack && Number.isFinite(Number(navOpts.restoreScrollTop))
        ? Math.max(0, Number(navOpts.restoreScrollTop))
        : (currentRoute === 'orders' && sharedUiState.ordersScrollTop > 0 ? sharedUiState.ordersScrollTop : 0);

      if (targetScroll > 0) {
        mainEl.scrollTop = targetScroll;
        if (typeof globalThis.requestAnimationFrame === 'function') {
          globalThis.requestAnimationFrame(() => {
            if (!isClosed) mainEl.scrollTop = targetScroll;
          });
        }
      } else {
        mainEl.scrollTop = 0;
      }
    } catch (err) {
      if (seq !== routeSeq || isClosed) return;
      viewHost.innerHTML = '';
      const box = doc.createElement('div');
      box.className = 'ops-alert ops-alert-red';
      box.textContent = `Không thể mở màn hình "${currentRoute}": ${err?.message || 'Lỗi tải module'}`;
      viewHost.appendChild(box);
    }
  }

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      closeTopPopovers();
      const finModal = rootEl.querySelector('.ops-finance-modal-backdrop');
      if (finModal && finModal.parentNode) {
        finModal.parentNode.removeChild(finModal);
      }
    }
  };
  const onDocClick = (ev) => {
    const target = ev?.target;
    if (!notiPop.hidden && !target?.closest?.('.ops-noti-wrap')) {
      notiPop.hidden = true;
      notiBtn.setAttribute('aria-expanded', 'false');
    }
    if (!managePop.hidden && !target?.closest?.('.ops-manage-wrap')) {
      managePop.hidden = true;
      manageBtn.setAttribute('aria-expanded', 'false');
      collapseManageDrawers();
    }
    if (!target?.closest?.('.ops-live-pill-wrap')) {
      closeLivePillPopovers();
    }
  };
  const onCommentsUpdated = () => {
    refreshOpsNotifications();
  };
  const onExternalNotiSync = (ev) => {
    const det = ev?.detail || {};
    if (det.source === 'ops_workspace' || det.audience === 'ctv') return;
    if (Array.isArray(det.items) || Array.isArray(det.notifications) || Number.isFinite(Number(det.unreadCount))) {
      notiState = normalizeNotificationList(det);
      renderNotificationsUi();
    }
  };
  const onUnifiedCtvCountsSync = (ev) => {
    const det = ev?.detail || {};
    if (det.counts && typeof det.counts === 'object') {
      unifiedCtvCounts = { ...unifiedCtvCounts, ...det.counts };
      renderUnifiedCtvReqBadgeUi();
    }
  };
  const onOpsForceLogoutCleanup = () => {
    clearAllPwaDraftsOnLogout();
  };
  const onViewportChange = () => {
    ensureBottomNavIntegrity();
  };
  const onHashChange = () => {
    if (isClosed) return;
    const rawHash = String(globalThis?.window?.location?.hash || '').trim();
    if (!rawHash) return;
    const deepOrder = parseOpsOrderDeepLink({ pathname: '', search: '', hash: rawHash });
    if (deepOrder.order) {
      navigate('order-detail', {
        orderCode: deepOrder.order,
        ...(deepOrder.comment ? { commentId: deepOrder.comment, openComments: true } : {})
      }, { replaceHistory: true });
      return;
    }
    const hashRoute = normalizeRoute(rawHash);
    if (hashRoute === 'staff' || hashRoute === 'customers' || !canAccessOpsRoute(hashRoute, effectiveActor, bootstrapData?.config)) {
      navigate(hashRoute, {}, { replaceHistory: true });
    }
  };

  doc.addEventListener('keydown', onKeyDown);
  doc.addEventListener('click', onDocClick);
  doc.addEventListener('times-request-logout-code', onOpsForceLogoutCleanup);
  doc.addEventListener('visibilitychange', onVisibilityChange);
  doc.addEventListener('pointerdown', onUserActivity, { passive: true });
  doc.addEventListener('keydown', onUserActivity, { passive: true });
  if (globalThis.window && typeof globalThis.window.addEventListener === 'function') {
    globalThis.window.addEventListener(OPS_UI_EVENTS.COMMENTS_UPDATED, onCommentsUpdated);
    globalThis.window.addEventListener(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, onExternalNotiSync);
    globalThis.window.addEventListener('tt-ops-ctv-req-counts-sync', onUnifiedCtvCountsSync);
    globalThis.window.addEventListener('tt-ctv-requests-count-sync', onUnifiedCtvCountsSync);
    globalThis.window.addEventListener(OPS_UI_EVENTS.PUSH_ARRIVED, onPushArrivedEvent);
    globalThis.window.addEventListener(OPS_UI_EVENTS.OPEN_CTV_REQUEST, onOpenCtvRequestEvent);
    globalThis.window.addEventListener('times-account-locked', onOpsForceLogoutCleanup);
    globalThis.window.addEventListener('resize', onViewportChange);
    globalThis.window.addEventListener('orientationchange', onViewportChange);
    globalThis.window.addEventListener('hashchange', onHashChange);
  }
  const swContainer = (doc.defaultView?.navigator || globalThis.navigator)?.serviceWorker;
  if (swContainer && typeof swContainer.addEventListener === 'function') {
    swContainer.addEventListener('message', onSwMessage);
  }

  function closeWorkspace() {
    if (isClosed) return;
    isClosed = true;
    stopNotifStampPolling();
    if (typeof unregisterOpsDraftProvider === 'function') {
      try { unregisterOpsDraftProvider(); } catch (_) {}
      unregisterOpsDraftProvider = null;
    }
    try {
      if (globalThis.__TT_OPS_DRAFT_CONTEXT_OVERRIDE__ === getOpsDraftScope) {
        delete globalThis.__TT_OPS_DRAFT_CONTEXT_OVERRIDE__;
      }
    } catch (_) {}
    runCleanup();
    if (typeof tetMotionMediaCleanup === 'function') {
      try { tetMotionMediaCleanup(); } catch (_) {}
      tetMotionMediaCleanup = null;
    }
    if (tetThemeHandle && typeof tetThemeHandle.destroy === 'function') {
      try { tetThemeHandle.destroy(); } catch (_) {}
      tetThemeHandle = null;
    }
    doc.removeEventListener('keydown', onKeyDown);
    doc.removeEventListener('click', onDocClick);
    doc.removeEventListener('times-request-logout-code', onOpsForceLogoutCleanup);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    doc.removeEventListener('pointerdown', onUserActivity);
    doc.removeEventListener('keydown', onUserActivity);
    if (globalThis.window && typeof globalThis.window.removeEventListener === 'function') {
      globalThis.window.removeEventListener(OPS_UI_EVENTS.COMMENTS_UPDATED, onCommentsUpdated);
      globalThis.window.removeEventListener(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, onExternalNotiSync);
      globalThis.window.removeEventListener('tt-ops-ctv-req-counts-sync', onUnifiedCtvCountsSync);
      globalThis.window.removeEventListener('tt-ctv-requests-count-sync', onUnifiedCtvCountsSync);
      globalThis.window.removeEventListener(OPS_UI_EVENTS.PUSH_ARRIVED, onPushArrivedEvent);
      globalThis.window.removeEventListener(OPS_UI_EVENTS.OPEN_CTV_REQUEST, onOpenCtvRequestEvent);
      globalThis.window.removeEventListener('times-account-locked', onOpsForceLogoutCleanup);
      globalThis.window.removeEventListener('resize', onViewportChange);
      globalThis.window.removeEventListener('orientationchange', onViewportChange);
      globalThis.window.removeEventListener('hashchange', onHashChange);
    }
    if (swContainer && typeof swContainer.removeEventListener === 'function') {
      swContainer.removeEventListener('message', onSwMessage);
    }
    if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    doc.body.style.overflow = prevBodyOverflow;
    if (activeWorkspaceHandle && activeWorkspaceHandle.rootEl === rootEl) {
      activeWorkspaceHandle = null;
    }
    const closingEnv = String(bootstrapData?.config?.activeDataEnv || 'pilot').toLowerCase();
    persistOpsPilotEnvFlag(closingEnv);
    const preservedPersona = closingEnv === 'pilot' ? getPilotPersona() : '';
    if (closingEnv === 'live' && getPilotPersona()) {
      setPilotPersona('');
    }
    try {
      if (globalThis.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
        globalThis.window.dispatchEvent(new globalThis.window.CustomEvent(OPS_UI_EVENTS.PILOT_PERSONA_CHANGED, {
          detail: { persona: preservedPersona, env: closingEnv, source: 'ops_workspace_close' }
        }));
      }
    } catch (_) {}
    if (typeof onClose === 'function') {
      try { onClose(); } catch {}
    }
  }

  const ctx = {
    contractVer: OPS_UI_CONTRACT_VER,
    client,
    actor: effectiveActor,
    bootstrap: bootstrapData,
    doc,
    rootEl,
    state: sharedUiState,
    catalogHotels: sharedUiState.catalogHotels,
    ensureCatalogHotelsLoaded,
    getHotelRoomTypes,
    navigate,
    onNavigate: navigate,
    goBack: handleGoBack,
    getNavHistoryLength: () => navHistoryStack.length,
    onOpenOrderDetail: (orderCode, extra = {}) => navigate('order-detail', { orderCode, ...extra }),
    onOpenDetailedOrder: (prefill = {}) => navigate('create-order', prefill),
    onHandoffToDetailed: (prefill = {}) => navigate('create-order', prefill),
    onOpenQuickOrder: (prefill = {}) => navigate('quick-order', prefill),
    openRoleGuide: (overrideParams) => openOpsRoleGuideModal(overrideParams),
    onOpenEmailPreview: (emailParams = {}) => navigate('email-preview', emailParams),
    onOpenFinanceDrawer: (orderSummary) => openFinanceDrawer(orderSummary),
    onExitToPortal: () => closeWorkspace(),
    onToast: (message, type = 'info') => showToast(message, type),
    onRefreshBootstrap: () => refreshBootstrap(),
    onRefreshNotifications: () => refreshOpsNotifications(),
    onRefreshUnifiedCtvReqBadge: () => refreshUnifiedCtvReqBadge(),
    canSeeLiveStatusPill: () => canSeeLiveStatusPill(effectiveActor),
    renderLiveStatusPill: (opts) => renderOpsLiveStatusPill({ doc, bootstrapData, actor: effectiveActor, ...(opts || {}) }),
    syncLiveStatusPill: () => syncLiveStatusPill(),
    getTetThemeState: () => getOpsTetState(),
    toggleTetAnimationPaused: (forceState) => handleToggleTetPaused(forceState),
    toggleTetThemeEnabled: (forceState) => handleToggleTetEnabled(forceState)
  };

  updateHeaderAndBanner();
  renderNotificationsUi();
  renderUnifiedCtvReqBadgeUi();

  syncOpsDraftContextGlobals();
  unregisterOpsDraftProvider = registerPwaDraftProvider('ops_workspace', {
    hasUnsavedWork: hasDirtyOpsWork,
    hasUnrecoverableItems: () => (hasOpsAttachedFiles(rootEl)
      ? 'Tệp chứng từ/ảnh đính kèm chưa tải lên không thể lưu tạm qua lần cập nhật — vui lòng lưu trước hoặc chọn lại sau khi cập nhật.'
      : null),
    capture: captureOpsWorkspaceDraft,
    clear: () => {
      const oldToasts = toastStack.querySelectorAll('[data-ops-pwa-restore-toast="true"]');
      for (const node of oldToasts) {
        if (node.parentNode) node.parentNode.removeChild(node);
      }
    }
  });

  async function tryRestoreOpsPwaSnapshot() {
    if (pwaDraftRestoredOnce || isClosed) return false;
    const scope = getOpsDraftScope();
    const found = peekRestorablePwaSnapshot({ scopeOverride: scope });
    if (!found || !found.record || !found.record.drafts?.ops_workspace) return false;
    pwaDraftRestoredOnce = true;
    consumeRestorablePwaSnapshot({ scopeOverride: scope });

    const opsDraft = found.record.drafts.ops_workspace;
    const desiredRoute = normalizeRoute(opsDraft.route || initialRoute);
    const desiredParams = opsDraft.routeParams && typeof opsDraft.routeParams === 'object' ? { ...opsDraft.routeParams } : {};
    const desiredSubTab = String(desiredParams.subTab || opsDraft.activeFinanceSubTab || '').trim().toLowerCase();

    let accessChanged = false;
    let effectiveRoute = desiredRoute;
    let effectiveParams = desiredParams;

    if (!canAccessOpsRoute(desiredRoute, effectiveActor, bootstrapData?.config)) {
      accessChanged = true;
      effectiveRoute = 'dashboard';
      effectiveParams = {};
    } else if (desiredRoute === 'finance' && desiredSubTab && !canAccessFinanceSubTab(desiredSubTab, effectiveActor)) {
      accessChanged = true;
      effectiveRoute = 'finance';
      effectiveParams = { subTab: resolveDefaultFinanceSubTab(effectiveActor) };
    }

    if (!accessChanged && opsDraft.ordersFilter && typeof opsDraft.ordersFilter === 'object') {
      ctx.__opsOrderListState = { ...opsDraft.ordersFilter };
      sharedUiState.ordersFilter = { ...opsDraft.ordersFilter };
    }

    await navigate(effectiveRoute, effectiveParams);
    if (isClosed) return true;

    if (accessChanged) {
      showToast(
        'Đã cập nhật phiên bản mới. Quyền truy cập mục trước đó đã thay đổi, hệ thống đưa bạn về mục gần nhất còn quyền.',
        'warn',
        { dataAttr: 'data-ops-pwa-restore-toast', durationMs: 7000 }
      );
      return true;
    }

    if (Array.isArray(opsDraft.formFields) && opsDraft.formFields.length > 0) {
      restoreOpsDomFormFields(viewHost, opsDraft.formFields);
    }
    if (Number(opsDraft.scrollTop) > 0) {
      mainEl.scrollTop = Number(opsDraft.scrollTop);
    }

    showToast('Đã cập nhật, tiếp tục phần đang làm', 'success', {
      dataAttr: 'data-ops-pwa-restore-toast',
      durationMs: 8000,
      actionLabel: 'Bỏ nháp',
      onAction: () => {
        clearPwaDraftsForScope(scope);
        navigate(effectiveRoute, effectiveParams);
      }
    });
    return true;
  }

  const handle = {
    contractVer: OPS_UI_CONTRACT_VER,
    rootEl,
    ctx,
    navigate,
    goBack: handleGoBack,
    getNavHistoryLength: () => navHistoryStack.length,
    close: closeWorkspace,
    refreshNotifications: refreshOpsNotifications,
    refreshUnifiedCtvReqBadge,
    runNotifStampCheck,
    getPushUiState: () => ({ ...pushUiState }),
    getCurrentPollCadenceMs: () => currentPollCadenceMs,
    getTetThemeState: () => getOpsTetState(),
    toggleTetAnimationPaused: (forceState) => handleToggleTetPaused(forceState),
    toggleTetThemeEnabled: (forceState) => handleToggleTetEnabled(forceState)
  };
  activeWorkspaceHandle = handle;

  // Load bootstrap first (or use preloadedBootstrap from /KLV checkpoint)
  viewHost.innerHTML = '<div class="ops-loading-box">Đang khởi tạo Khu làm việc Times Travel...</div>';
  try {
    if (bootstrapData && bootstrapData.ok) {
      syncOpsDraftContextGlobals();
      updateHeaderAndBanner();
    } else {
      await refreshBootstrap();
    }
    if (!isClosed) {
      refreshOpsNotifications();
      refreshUnifiedCtvReqBadge();
      ensureCatalogHotelsLoaded();
      syncPushUiCapability();
      syncNotifStampPollingSchedule();
      const restored = await tryRestoreOpsPwaSnapshot();
      if (!restored && !isClosed) {
        const pendingCtvReq = consumePendingKlvCtvRequestTarget();
        const urlSp = (() => {
          try { return new URLSearchParams(String((doc.defaultView?.location || globalThis.location)?.search || '')); } catch (_) { return null; }
        })();
        const urlTab = String(urlSp?.get('tab') || '').trim().toLowerCase();
        const urlReqId = String(urlSp?.get('requestId') || '').trim();
        const wantsPendingCtvReq = Boolean(
          pendingCtvReq
          || (urlTab === 'ctv_requests' && normalizeRoute(initialRoute) === 'dashboard')
          || (String(params?.tab || '').trim().toLowerCase() === 'ctv_requests')
        );
        if (wantsPendingCtvReq && getPilotPersona() !== 'ctv' && canAccessOpsRoute('orders', effectiveActor, bootstrapData?.config)) {
          const targetReqId = String(params?.requestId || pendingCtvReq?.requestId || urlReqId || '').trim();
          await navigate('orders', {
            ...params,
            tab: 'ctv_requests',
            orderType: 'CTV_REQUESTS',
            ...(targetReqId ? { requestId: targetReqId, openCtvRequestId: targetReqId } : {})
          });
        } else {
          const winLoc = doc.defaultView?.location || globalThis?.window?.location || globalThis?.location || null;
          const deepOrderFromUrl = winLoc ? parseOpsOrderDeepLink(winLoc) : { order: '', comment: '' };
          const rawInitialHash = String(winLoc?.hash || '').trim();
          const hashTarget = rawInitialHash ? normalizeRoute(rawInitialHash) : '';
          if (normalizeRoute(initialRoute) === 'dashboard' && deepOrderFromUrl.order) {
            await navigate('order-detail', {
              ...params,
              orderCode: deepOrderFromUrl.order,
              ...(deepOrderFromUrl.comment ? { commentId: deepOrderFromUrl.comment, openComments: true } : {})
            });
          } else {
            const resolvedInitialRoute = (normalizeRoute(initialRoute) === 'dashboard' && (hashTarget === 'staff' || hashTarget === 'customers'))
              ? hashTarget
              : initialRoute;
            await navigate(resolvedInitialRoute, params);
          }
          if (!isClosed && params?.openDisbursementModal === 'approval' && params?.proposalNo) {
            routeNotificationDeepLink({
              kind: 'disbursement_proposal_submitted',
              proposalNo: params.proposalNo,
              orderCode: params.orderCode || '',
              amountVnd: params.amountVnd || 0,
              authorName: params.authorName || '',
              createdAt: params.createdAt || ''
            });
          }
        }
      }
    }
  } catch (err) {
    if (!isClosed) {
      viewHost.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      const status = err?.status;
      errBox.textContent = status === 401 || status === 403
        ? 'Tài khoản của bạn chưa có quyền truy cập Khu làm việc nội bộ. Vui lòng đăng nhập bằng tài khoản nhân sự được phân quyền.'
        : `Không thể khởi tạo Khu làm việc: ${err?.message || 'Lỗi kết nối máy chủ'}`;
      const backPortalBtn = doc.createElement('button');
      backPortalBtn.type = 'button';
      backPortalBtn.className = 'ops-btn ops-btn-primary';
      backPortalBtn.textContent = 'Về Cổng CTV';
      backPortalBtn.addEventListener('click', () => closeWorkspace());
      viewHost.append(errBox, backPortalBtn);
    }
  }

  return handle;
}
