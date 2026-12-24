/**
 * Times Travel CTV v6.8.5 — 4-Mockup Workspace Dashboard + Mẫu 6 Finance Report + Monthly My Orders Export
 * Exports:
 *   - renderOpsDashboardView(hostEl, ctx, params = {})
 *   - renderOpsFinanceReportView(hostEl, ctx, params = {})
 * - Styling: Warm white (#FAF8F5), Inter system stack (0 CDN), terracotta accent (#C86D51),
 *   dark charcoal hero card (#1E242B) for Manager Order Profit, inline <svg> trend arrows (0 Emoji/Dingbats)
 * - Sales view: Viec can lam (clickable -> orders), KET QUA CUA TOI (Hom nay/Thang nay/Chon ky),
 *   Hang doanh thu cua toi (#X / N trong chi nhanh — zero sibling data), Theo doi thanh toan, Lich & hoa hong,
 *   plus quick-access "Xuất đơn của tôi theo tháng" (Excel / Google Trang tính — zero Thực chi column)
 * - Manager view: Dark hero Lai don hang (fail-closed complete NET + chua tru CP van hanh),
 *   4 Finance Groups, Lai theo chi nhanh (VPDN/VPPT/VPHN/ONLINE), Diem can xu ly,
 *   2 compact 3-row vertically scrollable tables (Nhan vien tieu bieu & Khach hang tieu bieu), Room-Nights & .xlsx export
 * - Mẫu 6 Report view (`mode === 'finance_report'` or `subTab === 'reports'`): Tháng/Quý/Năm selector,
 *   strict separation of Dòng tiền đã xác nhận vs Kết quả kinh doanh, carryForwardAdjustments from closed periods,
 *   unallocated confirmed cash notice, Excel export & quick-access Monthly My Orders export.
 */
import { buildOpsWorkbookXlsx, triggerXlsxDownload } from '../../utils/OpsXlsxBuilder.js';
import { mountDateRangePicker } from '../../utils/DateRangePicker.js';

const BRANCH_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả chi nhánh' },
  { value: 'VPĐN', label: 'VP Đà Nẵng (VPĐN)' },
  { value: 'VPPT', label: 'VP Phú Thọ (VPPT)' },
  { value: 'VPHN', label: 'VP Hà Nội (VPHN)' },
  { value: 'ONLINE', label: 'Kênh Online (ONLINE)' }
]);

const PERIOD_MODES = Object.freeze([
  { key: 'today', label: 'Hôm nay' },
  { key: 'this_month', label: 'Tháng này' },
  { key: 'custom', label: 'Chọn kỳ' }
]);

const STAFF_SORTS = Object.freeze([
  { key: 'kpi', label: '% đạt KPI' },
  { key: 'profit', label: 'Lãi' },
  { key: 'orders', label: 'Số đơn' }
]);

const REPORT_PERIOD_MODES = Object.freeze([
  { key: 'month', label: 'Tháng' },
  { key: 'quarter', label: 'Quý' },
  { key: 'year', label: 'Năm' }
]);

function getVnCurrentYm() {
  const vn = new Date(Date.now() + 7 * 3600_000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  return { ym: `${y}-${m}`, year: y, month: Number(m), quarter: Math.floor((Number(m) - 1) / 3) + 1 };
}

function formatReportPeriodSummary(periodMode, year, month, quarter, branch) {
  const scopeLabel = branch ? `Chi nhánh ${branch}` : 'Toàn công ty';
  if (periodMode === 'quarter') {
    return `Quý ${quarter}/${year} \u00b7 ${scopeLabel}`;
  }
  if (periodMode === 'year') {
    return `Năm ${year} \u00b7 ${scopeLabel}`;
  }
  return `Tháng ${String(month).padStart(2, '0')}/${year} \u00b7 ${scopeLabel}`;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatShortViDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return String(iso || '');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatMonthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return String(ym || '');
  return `T${Number(m[2])}/${m[1].slice(2)}`;
}

function todayLocalIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function monthStartLocalIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function createTrendSvg(doc, direction = 'flat') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ops-dash-trend-svg');

  const path = doc.createElementNS(ns, 'path');
  if (direction === 'up') {
    path.setAttribute('d', 'M2 8.2L6 3.8L10 8.2');
  } else if (direction === 'down') {
    path.setAttribute('d', 'M2 3.8L6 8.2L10 3.8');
  } else {
    path.setAttribute('d', 'M2.5 6H9.5');
  }
  svg.appendChild(path);
  return svg;
}

function createDeltaBadge(doc, deltaObj, { invertTone = false, onDark = false } = {}) {
  const d = deltaObj && typeof deltaObj === 'object' ? deltaObj : { direction: 'flat', tone: 'neutral', label: 'Chưa có dữ liệu' };
  let tone = d.tone || 'neutral';
  if (invertTone && tone === 'positive') tone = 'negative';
  else if (invertTone && tone === 'negative') tone = 'positive';

  const span = el(doc, 'span', `ops-dash-delta is-${tone}${onDark ? ' is-on-dark' : ''}`);
  span.appendChild(createTrendSvg(doc, d.direction || 'flat'));
  span.appendChild(el(doc, 'span', '', d.label || 'Chưa có dữ liệu'));
  return span;
}

function sortStaffRows(rows = [], sortBy = 'kpi') {
  const list = Array.isArray(rows) ? [...rows] : [];
  list.sort((a, b) => {
    if (sortBy === 'profit') {
      if (b.orderProfit !== a.orderProfit) return b.orderProfit - a.orderProfit;
      return b.ordersCount - a.ordersCount;
    }
    if (sortBy === 'orders') {
      if (b.ordersCount !== a.ordersCount) return b.ordersCount - a.ordersCount;
      return b.orderProfit - a.orderProfit;
    }
    // Default: % dat KPI
    const aHas = a.kpiPercent !== null && a.kpiPercent !== undefined;
    const bHas = b.kpiPercent !== null && b.kpiPercent !== undefined;
    if (aHas && bHas && b.kpiPercent !== a.kpiPercent) return b.kpiPercent - a.kpiPercent;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (b.orderProfit !== a.orderProfit) return b.orderProfit - a.orderProfit;
    return b.ordersCount - a.ordersCount;
  });
  return list;
}

function buildCancelledOrdersSummaryCard(doc, summary, { showPaid = true } = {}) {
  if (!summary || typeof summary !== 'object') return null;
  const cancelledCount = Math.max(0, Number(summary.cancelledCount ?? summary.fullCancelledCount ?? summary.count ?? 0) || 0);
  const partialCount = Math.max(0, Number(summary.partiallyCancelledCount ?? summary.partialCancelledCount ?? 0) || 0);
  const feeSup = Math.max(0, Math.round(Number(summary.cancelFeeSupplierVnd ?? summary.totalCancelFeeSupplierVnd ?? summary.supplierCancelFeeVnd ?? 0) || 0));
  const feeCust = Math.max(0, Math.round(Number(summary.cancelFeeCustomerVnd ?? summary.totalCancelFeeCustomerVnd ?? summary.customerCancelFeeVnd ?? 0) || 0));
  const refundReq = Math.max(0, Math.round(Number(summary.customerRefundRequired ?? summary.totalCustomerRefundRequired ?? summary.pendingRefundVnd ?? 0) || 0));
  const actualRec = Math.max(0, Math.round(Number(summary.actualReceived ?? summary.totalActualReceived ?? 0) || 0));
  const actualPaid = Math.max(0, Math.round(Number(summary.actualPaid ?? summary.totalActualPaid ?? 0) || 0));

  const card = el(doc, 'section', 'ops-dash-card tt-ops-card-cancelled');
  card.setAttribute('data-cancelled-orders-summary', 'true');
  card.style.borderLeft = '3px solid #9f1239';

  const head = el(doc, 'div', 'ops-dash-card-head');
  head.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Đơn hủy & Khoản chờ hoàn (Theo dõi riêng)'));
  const countTxt = partialCount > 0
    ? `${cancelledCount} đơn đã hủy \u00b7 ${partialCount} hủy một phần`
    : `${cancelledCount} đơn đã hủy`;
  head.appendChild(el(doc, 'span', 'ops-fin-badge is-red', countTxt));
  card.appendChild(head);

  const note = el(
    doc,
    'p',
    'ops-dash-card-sub',
    'Các đơn ĐÃ HỦY và phần hủy của đơn HỦY MỘT PHẦN đã được loại trừ khỏi Doanh thu, NET, Lợi nhuận và Đêm phòng. Phí hủy và khoản chờ hoàn khách được theo dõi riêng tại đây.'
  );
  note.setAttribute('data-cancelled-exclusion-note', 'true');
  card.appendChild(note);

  const strip = el(doc, 'div', 'ops-dash-mini-strip');
  const metrics = [
    ['Phí hủy NCC', formatVnd(feeSup), 'cancelFeeSupplierVnd'],
    ['Phí hủy thu khách', formatVnd(feeCust), 'cancelFeeCustomerVnd'],
    ['Khoản chờ hoàn khách', formatVnd(refundReq), 'customerRefundRequired']
  ];
  if (actualRec > 0) {
    metrics.push(['Thực thu lịch sử (đơn hủy)', formatVnd(actualRec), 'actualReceived']);
  }
  if (showPaid && actualPaid > 0) {
    metrics.push(['Thực chi lịch sử (đơn hủy)', formatVnd(actualPaid), 'actualPaid']);
  }
  for (const [label, val, key] of metrics) {
    const stat = el(doc, 'div', 'ops-dash-mini-stat');
    stat.setAttribute('data-cancelled-metric', key);
    stat.append(el(doc, 'span', '', label), el(doc, 'strong', '', val));
    strip.appendChild(stat);
  }
  card.appendChild(strip);
  return card;
}

export async function renderOpsFinanceReportView(hostEl, ctx, params = {}) {
  return renderOpsDashboardView(hostEl, ctx, { ...params, mode: 'finance_report' });
}

export async function renderOpsDashboardView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const canViewAllBranches = actor.canViewAllBranches === true || actor.isSuperAdmin === true || actor.isAccountant === true;
  const isManagerRole = Boolean(actor.isSuperAdmin || actor.isManager || actor.isAccountant);
  const canSeeActualPaid = Boolean(
    actor.canSeeActualPaid !== false
    && (actor.canSeeActualPaid === true || actor.isSuperAdmin || actor.isAccountant || actor.isManager)
  );
  const isInitialReportMode = params.mode === 'finance_report'
    || params.subTab === 'reports'
    || params.view === 'finance_report';
  const vnNow = getVnCurrentYm();

  const state = {
    surface: isInitialReportMode ? 'finance_report' : 'dashboard',
    mode: (!isInitialReportMode && params.mode) ? params.mode : 'this_month',
    fromIso: params.fromIso || monthStartLocalIso(),
    toIso: params.toIso || todayLocalIso(),
    branch: params.branch || (canViewAllBranches ? '' : (actor.branchCode || '')),
    staffSort: 'kpi',
    showRoomNights: false,
    // Mẫu 6 Báo cáo state
    reportPeriodMode: ['month', 'quarter', 'year'].includes(String(params.periodMode || '').toLowerCase())
      ? String(params.periodMode).toLowerCase()
      : 'month',
    reportYear: Number(params.year) || vnNow.year,
    reportMonth: Number(params.month) || vnNow.month,
    reportQuarter: Number(params.quarter) || vnNow.quarter,
    // Issue #7 Xuất đơn của tôi theo tháng state
    myExportOpen: Boolean(params.openMyOrdersExport),
    myExportYm: /^\d{4}-\d{2}$/.test(String(params.ym || '')) ? String(params.ym) : vnNow.ym,
    myExportBusy: '',
    myExportResult: null,
    myExportError: '',
    myExportDraftOrderCode: '',
    myExportDraftNote: ''
  };

  let destroyed = false;
  let activePeriodPicker = null;
  let dashData = null;
  let reportData = null;
  let roomNightsData = null;
  let exporting = false;
  let loadError = '';
  let selectedStaff = null;

  hostEl.innerHTML = '';
  const root = doc.createElement('div');
  root.className = 'ops-dash-page';
  root.setAttribute('data-ops-view', state.surface === 'finance_report' ? 'finance-report' : 'dashboard');
  hostEl.appendChild(root);

  function buildDashboardPayload() {
    const out = { mode: state.mode };
    if (state.mode === 'custom') {
      out.fromIso = state.fromIso;
      out.toIso = state.toIso;
    }
    if (state.branch && canViewAllBranches) {
      out.branch = state.branch;
    }
    return out;
  }

  function buildReportPayload() {
    const out = {
      periodMode: state.reportPeriodMode,
      periodType: state.reportPeriodMode,
      year: state.reportYear
    };
    if (state.reportPeriodMode === 'month') {
      out.month = state.reportMonth;
      out.ym = `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`;
    } else if (state.reportPeriodMode === 'quarter') {
      out.quarter = state.reportQuarter;
    }
    if (state.branch && canViewAllBranches) {
      out.branch = state.branch;
    }
    return out;
  }

  async function loadAll() {
    if (destroyed) return;
    loadError = '';
    root.setAttribute('data-ops-view', state.surface === 'finance_report' ? 'finance-report' : 'dashboard');

    if (state.surface === 'finance_report') {
      root.innerHTML = '<div class="ops-loading-box">Đang tổng hợp Báo cáo tài chính (Mẫu 6)...</div>';
      try {
        const repPayload = buildReportPayload();
        const tasks = [ctx.client.getFinanceDashboard(repPayload)];
        if (isManagerRole) {
          const rnFilter = { yearFilter: String(state.reportYear) };
          if (state.reportPeriodMode === 'month') {
            rnFilter.monthFilter = `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`;
          }
          if (state.branch && canViewAllBranches) rnFilter.branch = state.branch;
          tasks.push(ctx.client.getHotelRoomNightsReport(rnFilter).catch(() => null));
        }
        const [rep, rn = null] = await Promise.all(tasks);
        if (destroyed) return;
        reportData = rep || {};
        roomNightsData = rn;
        render();
      } catch (err) {
        if (destroyed) return;
        loadError = err?.message || 'Lỗi tải dữ liệu Báo cáo tài chính';
        renderError();
      }
      return;
    }

    root.innerHTML = '<div class="ops-loading-box">Đang tổng hợp Dashboard điều hành & chỉ số kinh doanh...</div>';
    try {
      const payload = buildDashboardPayload();
      const tasks = [ctx.client.getWorkspaceDashboard(payload)];
      if (isManagerRole) {
        const refYear = String((state.mode === 'custom' ? state.toIso : todayLocalIso()).slice(0, 4));
        const rnFilter = { yearFilter: refYear };
        if (state.branch && canViewAllBranches) rnFilter.branch = state.branch;
        tasks.push(ctx.client.getHotelRoomNightsReport(rnFilter).catch(() => null));
      }
      const [dash, rn = null] = await Promise.all(tasks);
      if (destroyed) return;
      dashData = dash || {};
      roomNightsData = rn;
      render();
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Lỗi tải dữ liệu Dashboard';
      renderError();
    }
  }

  function renderError() {
    root.innerHTML = '';
    const box = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải dữ liệu: ${loadError}`);
    const retry = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Thử lại');
    retry.type = 'button';
    retry.addEventListener('click', () => loadAll());
    root.append(box, retry);
  }

  async function handleExportExcel() {
    if (exporting) return;
    exporting = true;
    render();
    try {
      let payload;
      let fallbackNameTag;
      if (state.surface === 'finance_report') {
        payload = buildReportPayload();
        fallbackNameTag = state.reportPeriodMode === 'quarter'
          ? `${state.reportYear}-Q${state.reportQuarter}`
          : (state.reportPeriodMode === 'year'
            ? `${state.reportYear}`
            : `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`);
      } else {
        const ym = String(dashData?.ym || todayLocalIso().slice(0, 7));
        const parts = ym.split('-');
        payload = {
          periodMode: 'month',
          periodType: 'month',
          year: Number(parts[0]) || new Date().getFullYear(),
          month: Number(parts[1]) || (new Date().getMonth() + 1)
        };
        if (state.branch && canViewAllBranches) payload.branch = state.branch;
        fallbackNameTag = ym;
      }
      const data = await ctx.client.getExcelExportData(payload);
      if (destroyed) return;
      const perms = data?.permissions && typeof data.permissions === 'object' ? data.permissions : {};
      const canViewFinancialColumns = Boolean(
        perms.canViewFinancialColumns !== undefined ? perms.canViewFinancialColumns : actor.canViewFinancialColumns
      );
      const canViewNet = Boolean(perms.canViewNet !== undefined ? perms.canViewNet : canViewFinancialColumns);
      const canViewCommission = Boolean(
        perms.canViewCommission !== undefined ? perms.canViewCommission : isManagerRole
      );
      const allowActualPaid = Boolean(
        perms.canSeeActualPaid !== undefined ? perms.canSeeActualPaid : canSeeActualPaid
      );
      const bytes = buildOpsWorkbookXlsx({
        sheets: Array.isArray(data?.sheets) ? data.sheets : [],
        canViewFinancialColumns,
        canViewNet,
        canViewCommission,
        canViewActualPaid: allowActualPaid
      });
      const fileName = data?.fileName || `TimesTravel_BaoCao_${fallbackNameTag}.xlsx`;
      triggerXlsxDownload(bytes, fileName);
      ctx.onToast?.(`Đã xuất tệp Excel ${fileName} thành công.`, 'success');
    } catch (err) {
      ctx.onToast?.(`Xuất Excel thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      exporting = false;
      if (!destroyed) render();
    }
  }

  async function handleExportMyOrdersMonthly(exportMode = 'xlsx_data', manualNotesPatch = null) {
    if (state.myExportBusy) return;
    const ym = /^\d{4}-\d{2}$/.test(String(state.myExportYm || '')) ? state.myExportYm : vnNow.ym;
    state.myExportBusy = exportMode;
    state.myExportError = '';
    render();
    try {
      const payload = { ym, mode: exportMode };
      if (manualNotesPatch && typeof manualNotesPatch === 'object' && Object.keys(manualNotesPatch).length > 0) {
        payload.manualNotesPatch = manualNotesPatch;
      }
      const res = await ctx.client.exportMyOrdersMonthly(payload);
      if (destroyed) return;
      state.myExportResult = res;
      const spec = res?.spec || {};
      if (exportMode === 'xlsx_data') {
        const allowActualPaid = Boolean(spec.canSeeActualPaid === true && canSeeActualPaid);
        const bytes = buildOpsWorkbookXlsx({
          sheets: [{
            name: res?.tabName || `T${ym.slice(5, 7)} EXPORT ${ym.slice(0, 4)}`,
            columns: Array.isArray(spec.columns) ? spec.columns : [],
            rows: Array.isArray(spec.rows) ? spec.rows : [],
            summaryTopRow: spec.summaryTopRow || null
          }],
          canViewFinancialColumns: true,
          canViewNet: true,
          canViewCommission: true,
          canViewActualPaid: allowActualPaid
        });
        const fileName = res?.fileName || `BOOKING_${res?.staffId || actor.staffId || 'NV001'}_${ym.slice(0, 4)}_T${ym.slice(5, 7)}.xlsx`;
        triggerXlsxDownload(bytes, fileName);
        ctx.onToast?.(`Đã tải ${fileName} (${spec?.totals?.orderCount || 0} đơn trong tháng ${ym}).`, 'success');
      } else {
        const driverText = res?.driver === 'pilot_sheet_mirror'
          ? 'Bản gương Google Trang tính (Pilot)'
          : 'Google Trang tính nội bộ';
        ctx.onToast?.(
          `Đã lưu ${res?.fileName || ''} · tab ${res?.tabName || ''} (${driverText}, bảo toàn ${Number(res?.preservedManualNotesCount) || 0} ghi chú tay).`,
          'success'
        );
      }
    } catch (err) {
      if (destroyed) return;
      const msg = err?.code === 'EXPORT_IN_PROGRESS'
        ? 'Đang có phiên xuất khác cho nhân sự này (khóa 45 giây). Vui lòng thử lại sau ít giây.'
        : (err?.code === 'MISSING_EXPORT_DRIVE_FOLDER'
          ? 'Môi trường Live chưa cấu hình thư mục Drive xuất báo cáo (OPS_EXPORT_DRIVE_FOLDER_ID).'
          : (err?.message || 'Xuất đơn theo tháng thất bại'));
      state.myExportError = msg;
      ctx.onToast?.(msg, 'error');
    } finally {
      state.myExportBusy = '';
      if (!destroyed) render();
    }
  }

  function buildMyOrdersMonthlyCard() {
    const card = el(doc, 'section', 'ops-dash-card');
    card.setAttribute('data-monthly-my-orders-export', 'true');

    const head = el(doc, 'div', 'ops-dash-card-head');
    const info = el(doc, 'div', '');
    info.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Xuất "Đơn của tôi" theo tháng (Excel & Google Trang tính)'));
    info.appendChild(el(
      doc,
      'p',
      'ops-dash-card-sub',
      canSeeActualPaid
        ? 'Lấy 100% đơn trong tháng tạo đơn (giờ VN GMT+7), Dòng 1 Tổng · Dòng 2 Tiêu đề · Dòng 3+ 1 đơn 1 dòng kiểu số VND, bảo toàn 100% cột Ghi chú riêng.'
        : 'Lấy 100% đơn bạn phụ trách trong tháng (giờ VN GMT+7), 1 đơn 1 dòng kiểu số VND, tự động bỏ hẳn cột Thực chi và bảo toàn 100% Ghi chú riêng.'
    ));
    head.appendChild(info);

    if (state.surface === 'dashboard') {
      const closeBtn = el(doc, 'button', 'ops-code-edit-btn', 'Thu gọn');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => {
        state.myExportOpen = false;
        render();
      });
      head.appendChild(closeBtn);
    }
    card.appendChild(head);

    const controls = el(doc, 'div', 'ops-dash-inline-btns');
    controls.style.alignItems = 'center';

    const monthInput = doc.createElement('input');
    monthInput.type = 'month';
    monthInput.className = 'ops-input ops-dash-date-input';
    monthInput.value = state.myExportYm;
    monthInput.setAttribute('aria-label', 'Chọn tháng tạo đơn (GMT+7)');
    monthInput.setAttribute('data-my-export-ym', 'true');
    monthInput.addEventListener('change', () => {
      if (/^\d{4}-\d{2}$/.test(monthInput.value)) {
        state.myExportYm = monthInput.value;
      }
    });

    const btnXlsx = el(
      doc,
      'button',
      'ops-btn ops-dash-btn-terracotta ops-btn-sm',
      state.myExportBusy === 'xlsx_data' ? 'Đang tạo Excel...' : 'Tải Excel (.xlsx)'
    );
    btnXlsx.type = 'button';
    btnXlsx.disabled = Boolean(state.myExportBusy);
    btnXlsx.setAttribute('data-action', 'export-my-orders-xlsx');
    btnXlsx.addEventListener('click', () => handleExportMyOrdersMonthly('xlsx_data'));

    const btnGsheet = el(
      doc,
      'button',
      'ops-btn ops-btn-outline ops-btn-sm',
      state.myExportBusy === 'gsheet' ? 'Đang lưu Google Trang tính...' : 'Lưu Google Trang tính'
    );
    btnGsheet.type = 'button';
    btnGsheet.disabled = Boolean(state.myExportBusy);
    btnGsheet.setAttribute('data-action', 'export-my-orders-gsheet');
    btnGsheet.addEventListener('click', () => handleExportMyOrdersMonthly('gsheet'));

    controls.append(monthInput, btnXlsx, btnGsheet);
    card.appendChild(controls);

    if (state.myExportError) {
      card.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', state.myExportError));
    }

    if (state.myExportResult && state.myExportResult.spec) {
      const res = state.myExportResult;
      const spec = res.spec;
      const tot = spec.totals || {};
      const box = el(doc, 'div', 'ops-dash-staff-summary');
      box.setAttribute('data-my-export-result', res.mode || 'xlsx_data');

      const topLine = el(doc, 'div', 'ops-dash-card-head');
      topLine.appendChild(el(
        doc,
        'strong',
        '',
        `${res.fileName || ''} \u00b7 Tab: ${res.tabName || ''}`
      ));
      const badgeLabel = res.mode === 'gsheet'
        ? (res.driver === 'pilot_sheet_mirror' ? 'Pilot Sheet Mirror (Nội bộ)' : 'Google Trang tính (Riêng tư)')
        : 'Excel (.xlsx)';
      topLine.appendChild(el(doc, 'span', 'ops-fin-badge is-green', badgeLabel));
      box.appendChild(topLine);

      const summaryLine = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        `${Number(tot.orderCount) || 0} đơn \u00b7 Tổng thu ${formatVnd(tot.totalReceivable || 0)} \u00b7 Thực thu ${formatVnd(tot.actualReceived || 0)} \u00b7 Lãi đủ NET ${formatVnd(tot.orderProfit || 0)}${res.mode === 'gsheet' ? ` \u00b7 Bảo toàn ${Number(res.preservedManualNotesCount) || 0} ghi chú riêng` : ''}`
      );
      box.appendChild(summaryLine);

      if (Number(spec.missingNetOrdersCount) > 0) {
        box.appendChild(el(
          doc,
          'div',
          'ops-dash-warn-chip',
          `Lưu ý: Có ${spec.missingNetOrdersCount} đơn đang ở trạng thái "Chờ NET" (không gán lãi = 0 và không cộng vào tổng lãi).`
        ));
      }

      if (res.spreadsheetUrl) {
        const link = doc.createElement('a');
        link.href = res.spreadsheetUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'ops-fin-link-btn';
        link.textContent = 'Mở Google Trang tính nội bộ';
        box.appendChild(link);
      }

      // On Pilot Sheet Mirror, allow quick test of preserving 'Ghi chú riêng (Nhập tay)'
      if (res.driver === 'pilot_sheet_mirror' && Array.isArray(spec.rows) && spec.rows.length > 0) {
        const noteForm = el(doc, 'div', 'ops-dash-inline-btns');
        noteForm.style.alignItems = 'center';
        const selOrder = doc.createElement('select');
        selOrder.className = 'ops-select';
        selOrder.setAttribute('aria-label', 'Chọn đơn để nhập Ghi chú riêng');
        for (const r of spec.rows.slice(0, 50)) {
          const opt = doc.createElement('option');
          opt.value = r.orderCode;
          opt.textContent = `${r.orderCode}${r.manualPrivateNote ? ' (đã có ghi chú)' : ''}`;
          if (state.myExportDraftOrderCode === r.orderCode) opt.selected = true;
          selOrder.appendChild(opt);
        }
        if (!state.myExportDraftOrderCode) state.myExportDraftOrderCode = spec.rows[0].orderCode;
        selOrder.addEventListener('change', () => {
          state.myExportDraftOrderCode = selOrder.value;
          const found = spec.rows.find((x) => x.orderCode === selOrder.value);
          state.myExportDraftNote = found?.manualPrivateNote || '';
          render();
        });

        const inpNote = doc.createElement('input');
        inpNote.type = 'text';
        inpNote.className = 'ops-input';
        inpNote.placeholder = 'Nhập Ghi chú riêng (Nhập tay) để kiểm thử bảo toàn...';
        inpNote.value = state.myExportDraftNote;
        inpNote.style.flex = '1 1 200px';
        inpNote.addEventListener('input', () => { state.myExportDraftNote = inpNote.value; });

        const saveNoteBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Lưu ghi chú & Xuất lại');
        saveNoteBtn.type = 'button';
        saveNoteBtn.disabled = Boolean(state.myExportBusy);
        saveNoteBtn.addEventListener('click', () => {
          if (!state.myExportDraftOrderCode) return;
          handleExportMyOrdersMonthly('gsheet', { [state.myExportDraftOrderCode]: state.myExportDraftNote });
        });

        noteForm.append(selOrder, inpNote, saveNoteBtn);
        box.appendChild(noteForm);
      }

      card.appendChild(box);
    }

    return card;
  }

  function buildPeriodToolbar() {
    const bar = el(doc, 'div', 'ops-dash-period-bar');
    const pills = el(doc, 'div', 'ops-dash-period-pills');
    pills.setAttribute('role', 'tablist');
    pills.setAttribute('aria-label', 'Chọn kỳ thống kê');

    for (const pm of PERIOD_MODES) {
      const btn = el(doc, 'button', `ops-dash-period-btn${state.mode === pm.key ? ' is-active' : ''}`, pm.label);
      btn.type = 'button';
      btn.setAttribute('data-period-mode', pm.key);
      btn.addEventListener('click', () => {
        if (state.mode === pm.key && pm.key !== 'custom') return;
        state.mode = pm.key;
        if (pm.key === 'custom') {
          render();
        } else {
          loadAll();
        }
      });
      pills.appendChild(btn);
    }
    bar.appendChild(pills);

    if (state.mode === 'custom') {
      const rangeBox = el(doc, 'div', 'ops-dash-custom-range');
      const drpHost = el(doc, 'div', 'ops-dash-drp-host');
      drpHost.setAttribute('data-dash-drp', 'custom-period');
      if (activePeriodPicker) {
        try { activePeriodPicker.destroy(); } catch (_) {}
        activePeriodPicker = null;
      }
      activePeriodPicker = mountDateRangePicker(drpHost, {
        doc,
        allowSameDay: true,
        placeholder: 'Chọn khoảng ngày',
        fromDate: state.fromIso || '',
        toDate: state.toIso || '',
        fromInputAttrs: {
          'data-dash-filter': 'fromIso',
          'aria-label': 'Từ ngày'
        },
        toInputAttrs: {
          'data-dash-filter': 'toIso',
          'aria-label': 'Đến ngày'
        },
        onChange: (range) => {
          state.fromIso = range?.fromDate || '';
          state.toIso = range?.toDate || '';
        }
      });

      const applyBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', 'Áp dụng');
      applyBtn.type = 'button';
      applyBtn.addEventListener('click', () => {
        if (activePeriodPicker) {
          const cur = activePeriodPicker.getRange();
          state.fromIso = cur?.fromDate || '';
          state.toIso = cur?.toDate || '';
        }
        if (!state.fromIso || !state.toIso) {
          ctx.onToast?.('Vui lòng chọn khoảng ngày cần xem.', 'error');
          return;
        }
        loadAll();
      });

      rangeBox.append(drpHost, applyBtn);
      bar.appendChild(rangeBox);
    }

    const p = dashData?.periods;
    if (p && p.currStart && p.currEnd) {
      const rangeText = p.currStart === p.currEnd
        ? formatShortViDate(p.currStart)
        : `${formatShortViDate(p.currStart)} - ${formatShortViDate(p.currEnd)}`;
      const prevText = p.prevStart === p.prevEnd
        ? formatShortViDate(p.prevStart)
        : `${formatShortViDate(p.prevStart)} - ${formatShortViDate(p.prevEnd)}`;
      const caption = el(
        doc,
        'div',
        'ops-dash-period-caption',
        `Kỳ hiện tại: ${rangeText} (${p.dayCount || 1} ngày) \u00b7 So với kỳ trước: ${prevText} (${p.prevDayCount || p.dayCount || 1} ngày)`
      );
      bar.appendChild(caption);
    }
    return bar;
  }

  /* ==================== SALES DASHBOARD VIEW ==================== */
  function renderSalesDashboard() {
    const actorInfo = dashData?.actorSummary || {};
    const todo = dashData?.todoCounts || {};
    const myM = dashData?.myMetrics || {};
    const rank = dashData?.myBranchRank || {};
    const pay = dashData?.paymentTracking || {};
    const sched = dashData?.scheduleAndCommission || {};

    // Header
    const header = el(doc, 'header', 'ops-dash-header');
    const headLeft = el(doc, 'div', 'ops-dash-head-left');
    headLeft.appendChild(el(doc, 'p', 'ops-dash-eyebrow', 'DASHBOARD CÁ NHÂN'));
    const titleRow = el(doc, 'div', 'ops-dash-title-row');
    titleRow.appendChild(el(doc, 'h1', 'ops-dash-title', actorInfo.name || actor.name || 'Kết quả của tôi'));
    if (actorInfo.branchCode) {
      titleRow.appendChild(el(doc, 'span', 'ops-dash-branch-pill', actorInfo.branchCode));
    }
    headLeft.appendChild(titleRow);

    const headRight = el(doc, 'div', 'ops-dash-head-actions');
    const addBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', '+ Thêm đơn nhanh');
    addBtn.type = 'button';
    addBtn.addEventListener('click', () => ctx.navigate?.('quick-order', {}));
    const myExpBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Xuất đơn của tôi');
    myExpBtn.type = 'button';
    myExpBtn.setAttribute('data-action', 'toggle-my-orders-export');
    myExpBtn.addEventListener('click', () => {
      state.myExportOpen = !state.myExportOpen;
      render();
    });
    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadAll());
    headRight.append(addBtn, myExpBtn, refreshBtn);

    header.append(headLeft, headRight);
    root.appendChild(header);

    if (state.myExportOpen) {
      root.appendChild(buildMyOrdersMonthlyCard());
    }

    // Section 1: Việc cần làm (clickable cards -> orders with pre-applied status filter)
    const todoSec = el(doc, 'section', 'ops-dash-section');
    todoSec.setAttribute('data-sales-section', 'todo');
    todoSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'Việc cần làm'));

    const todoGrid = el(doc, 'div', 'ops-dash-todo-grid');
    const todoSpecs = [
      {
        key: 'unsent',
        label: 'Chưa gửi NCC',
        sub: 'Đơn nháp hoặc lỗi gửi cần xử lý',
        count: Number(todo.unsentCount) || 0,
        tone: 'warn',
        status: 'draft_unsent'
      },
      {
        key: 'waiting',
        label: 'Chờ NCC trả code',
        sub: 'Đã gửi mail, chờ xác nhận',
        count: Number(todo.waitingCodeCount) || 0,
        tone: 'accent',
        status: 'waiting_supplier'
      },
      {
        key: 'unreturned',
        label: 'Có code chưa trả khách',
        sub: 'Đã có code xác nhận, cần bàn giao',
        count: Number(todo.hasCodeUnreturnedCount) || 0,
        tone: 'dark',
        todoFilter: 'has_code_unreturned'
      }
    ];
    for (const item of todoSpecs) {
      const card = doc.createElement('button');
      card.type = 'button';
      card.className = `ops-dash-todo-card is-${item.tone}`;
      card.setAttribute('data-todo-card', item.key);
      const num = el(doc, 'div', 'ops-dash-todo-num', String(item.count));
      const lbl = el(doc, 'div', 'ops-dash-todo-lbl', item.label);
      const sub = el(doc, 'div', 'ops-dash-todo-sub', item.sub);
      card.append(num, lbl, sub);
      card.addEventListener('click', () => {
        if (item.todoFilter) {
          ctx.navigate?.('orders', { todoFilter: item.todoFilter, status: '' });
        } else {
          ctx.navigate?.('orders', { status: item.status, todoFilter: '' });
        }
      });
      todoGrid.appendChild(card);
    }
    todoSec.appendChild(todoGrid);
    root.appendChild(todoSec);

    // Section 2: KẾT QUẢ CỦA TÔI + Period Switcher
    const myResSec = el(doc, 'section', 'ops-dash-section');
    myResSec.setAttribute('data-sales-section', 'my-results');
    myResSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'KẾT QUẢ CỦA TÔI'));
    myResSec.appendChild(buildPeriodToolbar());

    const kpiGrid = el(doc, 'div', 'ops-dash-sales-kpi-grid');

    // Card 1: Order Profit (highlighted terracotta accent card)
    const cProfit = el(doc, 'article', 'ops-dash-card ops-dash-kpi-accent');
    cProfit.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'Lãi đơn hàng của tôi'));
    cProfit.appendChild(el(doc, 'div', 'ops-dash-kpi-big', formatVnd(myM.orderProfit || 0)));
    cProfit.appendChild(createDeltaBadge(doc, myM.orderProfitDelta));
    if (Number(myM.incompleteNetCount) > 0) {
      cProfit.appendChild(el(
        doc,
        'div',
        'ops-dash-warn-chip',
        `Còn ${myM.incompleteNetCount} đơn thiếu giá NET chưa cộng vào lãi.`
      ));
    }
    const kpiMeta = el(
      doc,
      'div',
      'ops-dash-kpi-foot',
      myM.myKpiPercent !== null && myM.myKpiPercent !== undefined
        ? `Đạt ${myM.myKpiLabel} chỉ tiêu tháng (${formatVnd(myM.myKpiTargetVnd)})`
        : 'Chỉ tiêu KPI tháng: Chưa giao KPI'
    );
    cProfit.appendChild(kpiMeta);

    // Card 2: Orders count
    const cOrders = el(doc, 'article', 'ops-dash-card');
    cOrders.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'Số đơn phát sinh'));
    cOrders.appendChild(el(doc, 'div', 'ops-dash-kpi-val', `${Number(myM.newOrdersCount) || 0} đơn`));
    cOrders.appendChild(createDeltaBadge(doc, myM.newOrdersDelta));

    // Card 3: Total Receivable
    const cRec = el(doc, 'article', 'ops-dash-card');
    cRec.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'Tổng phải thu'));
    cRec.appendChild(el(doc, 'div', 'ops-dash-kpi-val', formatVnd(myM.totalReceivable || 0)));
    cRec.appendChild(createDeltaBadge(doc, myM.totalReceivableDelta));

    // Card 4: Actual received / remaining
    const cCash = el(doc, 'article', 'ops-dash-card');
    cCash.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'Thực thu'));
    cCash.appendChild(el(doc, 'div', 'ops-dash-kpi-val', formatVnd(myM.actualReceived || 0)));
    cCash.appendChild(el(doc, 'div', 'ops-dash-kpi-foot', `Còn phải thu kỳ này: ${formatVnd(myM.remainingReceivable || 0)}`));

    kpiGrid.append(cProfit, cOrders, cRec, cCash);
    myResSec.appendChild(kpiGrid);

    // Hạng doanh thu của tôi (STRICT privacy: ONLY #X / N trong chi nhánh)
    const rankCard = el(doc, 'div', 'ops-dash-rank-card');
    rankCard.setAttribute('data-sales-rank', 'true');
    const rankLeft = el(doc, 'div', '');
    rankLeft.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'Hạng doanh thu của tôi'));
    rankLeft.appendChild(el(
      doc,
      'div',
      'ops-dash-rank-sub',
      `Xếp hạng riêng tư trong nội bộ chi nhánh ${rank.branchCode || actorInfo.branchCode || 'VPĐN'} (không hiển thị số liệu đồng nghiệp).`
    ));
    const rankVal = el(
      doc,
      'div',
      'ops-dash-rank-val',
      `#${Number(rank.myRank) || 1} / ${Number(rank.branchPeerCount) || 1} trong chi nhánh`
    );
    rankCard.append(rankLeft, rankVal);
    myResSec.appendChild(rankCard);
    const salesCancelledCard = buildCancelledOrdersSummaryCard(doc, dashData?.cancelledOrdersSummary, { showPaid: false });
    if (salesCancelledCard) {
      myResSec.appendChild(salesCancelledCard);
    }
    root.appendChild(myResSec);

    // Section 3: Theo dõi thanh toán & Lịch & hoa hồng (2-col grid)
    const bottomGrid = el(doc, 'div', 'ops-dash-two-col');

    // Theo dõi thanh toán
    const payCard = el(doc, 'section', 'ops-dash-card');
    payCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Theo dõi thanh toán'));
    const payStrip = el(doc, 'div', 'ops-dash-mini-strip');
    [
      ['Đơn còn công nợ', `${Number(pay.unpaidOrdersCount) || 0} đơn`],
      ['Tổng còn thu', formatVnd(pay.totalRemainingReceivable || 0)],
      ['Quá hạn check-in', `${Number(pay.overdueOrdersCount) || 0} đơn`]
    ].forEach(([l, v]) => {
      const b = el(doc, 'div', 'ops-dash-mini-stat');
      b.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
      payStrip.appendChild(b);
    });
    payCard.appendChild(payStrip);

    const pendingPay = Array.isArray(pay.pendingPaymentOrders) ? pay.pendingPaymentOrders : [];
    if (!pendingPay.length) {
      payCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Không có đơn còn công nợ.'));
    } else {
      const list = el(doc, 'div', 'ops-dash-compact-list');
      for (const o of pendingPay) {
        const row = doc.createElement('button');
        row.type = 'button';
        row.className = 'ops-dash-list-row';
        const left = el(doc, 'div', 'ops-dash-list-left');
        left.append(
          el(doc, 'strong', '', `${o.orderCode} \u00b7 ${o.guestRepName || 'Khách'}`),
          el(doc, 'span', 'ops-dash-list-sub', `${o.primaryServiceName || 'Dịch vụ'}${o.checkIn ? ` \u00b7 CI ${formatShortViDate(o.checkIn)}` : ''}`)
        );
        const right = el(doc, 'div', 'ops-dash-list-right');
        right.appendChild(el(doc, 'strong', o.isOverdue ? 'is-danger' : 'is-accent', formatVnd(o.remainingReceivable)));
        row.append(left, right);
        row.addEventListener('click', () => ctx.onOpenOrderDetail?.(o.orderCode));
        list.appendChild(row);
      }
      payCard.appendChild(list);
    }

    // Lịch & hoa hồng
    const schedCard = el(doc, 'section', 'ops-dash-card');
    const schedHead = el(doc, 'div', 'ops-dash-card-head');
    schedHead.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Lịch & hoa hồng'));
    const commBtn = el(doc, 'button', 'ops-fin-link-btn', 'Xem bảng hoa hồng');
    commBtn.type = 'button';
    commBtn.addEventListener('click', () => {
      const resolvedYm = dashData?.ym
        || (state.mode === 'custom' && state.fromIso ? String(state.fromIso).slice(0, 7) : todayLocalIso().slice(0, 7));
      const resolvedBranch = state.branch || actorInfo.branchCode || actor.branchCode || '';
      ctx.navigate?.('finance', {
        subTab: 'commissions',
        ym: resolvedYm,
        month: resolvedYm,
        branchCode: resolvedBranch,
        branch: resolvedBranch
      });
    });
    schedHead.appendChild(commBtn);
    schedCard.appendChild(schedHead);

    const commStrip = el(doc, 'div', 'ops-dash-mini-strip');
    [
      ['Check-in 7 ngày tới', `${Number(sched.upcomingCheckInsCount) || 0} đơn`],
      ['Đã duyệt hoa hồng', `${Number(sched.commissionApprovedCount) || 0} đơn`],
      [
        'Hoa hồng dự kiến',
        sched.commissionRuleConfigured && sched.estimatedCommissionVnd !== null
          ? formatVnd(sched.estimatedCommissionVnd)
          : 'Chờ cấu hình'
      ]
    ].forEach(([l, v]) => {
      const b = el(doc, 'div', 'ops-dash-mini-stat');
      b.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
      commStrip.appendChild(b);
    });
    schedCard.appendChild(commStrip);

    const upcoming = Array.isArray(sched.upcomingOrders) ? sched.upcomingOrders : [];
    if (!upcoming.length) {
      schedCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Không có lịch khách check-in trong 7 ngày tới.'));
    } else {
      const list = el(doc, 'div', 'ops-dash-compact-list');
      for (const o of upcoming) {
        const row = doc.createElement('button');
        row.type = 'button';
        row.className = 'ops-dash-list-row';
        const left = el(doc, 'div', 'ops-dash-list-left');
        left.append(
          el(doc, 'strong', '', `${o.orderCode} \u00b7 ${o.guestRepName || 'Khách'}`),
          el(doc, 'span', 'ops-dash-list-sub', o.primaryServiceName || 'Dịch vụ')
        );
        const right = el(doc, 'div', 'ops-dash-list-right');
        right.append(
          el(doc, 'strong', '', formatShortViDate(o.checkIn)),
          el(doc, 'span', 'ops-dash-list-sub', o.primarySupplierCodeRef ? `CODE: ${o.primarySupplierCodeRef}` : 'Chưa có code')
        );
        row.append(left, right);
        row.addEventListener('click', () => ctx.onOpenOrderDetail?.(o.orderCode));
        list.appendChild(row);
      }
      schedCard.appendChild(list);
    }

    bottomGrid.append(payCard, schedCard);
    root.appendChild(bottomGrid);
  }

  /* ==================== MANAGER / ADMIN / ACCOUNTANT DASHBOARD VIEW ==================== */
  function renderManagerDashboard() {
    const hero = dashData?.heroOrderProfit || {};
    const f4 = dashData?.finance4Groups || {};
    const g1 = f4.group1OnOrders || {};
    const g2 = f4.group2CashAndDebt || {};
    const g3 = f4.group3OperatingExpenses || {};
    const g4 = f4.group4ReconcileAndExport || {};
    const branches = Array.isArray(dashData?.branchProfitBreakdown) ? dashData.branchProfitBreakdown : [];
    const attention = dashData?.attentionPoints || {};
    const topStaffRaw = Array.isArray(dashData?.topStaff) ? dashData.topStaff : [];
    const topCustomers = Array.isArray(dashData?.topCustomers) ? dashData.topCustomers : [];

    // Header
    const header = el(doc, 'header', 'ops-dash-header');
    const headLeft = el(doc, 'div', 'ops-dash-head-left');
    headLeft.appendChild(el(doc, 'p', 'ops-dash-eyebrow', 'DASHBOARD ĐIỀU HÀNH'));
    headLeft.appendChild(el(doc, 'h1', 'ops-dash-title', 'Tổng quan Kinh doanh & Tài chính'));

    const headRight = el(doc, 'div', 'ops-dash-head-actions');
    if (canViewAllBranches) {
      const brSelect = doc.createElement('select');
      brSelect.className = 'ops-select ops-dash-branch-select';
      brSelect.setAttribute('aria-label', 'Lọc theo chi nhánh');
      for (const opt of BRANCH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.branch === opt.value) o.selected = true;
        brSelect.appendChild(o);
      }
      brSelect.addEventListener('change', () => {
        state.branch = brSelect.value;
        loadAll();
      });
      headRight.appendChild(brSelect);
    }

    const repBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Báo cáo (Mẫu 6)');
    repBtn.type = 'button';
    repBtn.setAttribute('data-action', 'open-finance-report');
    repBtn.addEventListener('click', () => {
      state.surface = 'finance_report';
      loadAll();
    });

    const myExpBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Xuất đơn của tôi');
    myExpBtn.type = 'button';
    myExpBtn.setAttribute('data-action', 'toggle-my-orders-export');
    myExpBtn.addEventListener('click', () => {
      state.myExportOpen = !state.myExportOpen;
      render();
    });

    const expBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', exporting ? 'Đang xuất...' : 'Xuất Excel (.xlsx)');
    expBtn.type = 'button';
    expBtn.setAttribute('data-action', 'export-xlsx');
    expBtn.disabled = exporting;
    expBtn.addEventListener('click', () => handleExportExcel());

    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadAll());

    headRight.append(repBtn, myExpBtn, expBtn, refreshBtn);
    header.append(headLeft, headRight);
    root.appendChild(header);

    if (state.myExportOpen) {
      root.appendChild(buildMyOrdersMonthlyCard());
    }

    // Period Toolbar
    root.appendChild(buildPeriodToolbar());

    // Dark Charcoal Hero Card (#1E242B) — Lãi đơn hàng
    const heroCard = el(doc, 'section', 'ops-dash-hero-dark');
    heroCard.setAttribute('data-hero-card', 'order-profit');

    const heroTop = el(doc, 'div', 'ops-dash-hero-top');
    const heroMain = el(doc, 'div', '');
    heroMain.appendChild(el(doc, 'div', 'ops-dash-hero-tag', 'LÃI ĐƠN HÀNG (CHƯA TRỪ CHI PHÍ VẬN HÀNH)'));
    const heroValRow = el(doc, 'div', 'ops-dash-hero-val-row');
    heroValRow.appendChild(el(doc, 'div', 'ops-dash-hero-val', formatVnd(hero.value || 0)));
    heroValRow.appendChild(createDeltaBadge(doc, hero.delta, { onDark: true }));
    heroMain.appendChild(heroValRow);
    heroMain.appendChild(el(
      doc,
      'p',
      'ops-dash-hero-sub',
      `Chưa trừ chi phí vận hành \u00b7 Chỉ tính trên ${Number(hero.completeNetOrdersCount) || 0}/${Number(hero.totalOrdersCount) || 0} đơn đã đủ giá NET.`
    ));
    heroTop.appendChild(heroMain);

    const heroMetricsRight = el(doc, 'div', 'ops-dash-hero-side');
    [
      ['Tổng phải thu', formatVnd(g1.totalReceivable || 0)],
      ['Chi phí vận hành', formatVnd(g3.totalOpex || 0)],
      ['Lãi sau CP vận hành', formatVnd(g3.profitAfterOperatingExpenses || 0)]
    ].forEach(([lbl, val]) => {
      const r = el(doc, 'div', 'ops-dash-hero-side-row');
      r.append(el(doc, 'span', '', lbl), el(doc, 'strong', '', val));
      heroMetricsRight.appendChild(r);
    });
    heroTop.appendChild(heroMetricsRight);
    heroCard.appendChild(heroTop);

    if (Number(hero.incompleteNetOrdersCount) > 0) {
      const warn = el(
        doc,
        'div',
        'ops-dash-hero-warn',
        `Cảnh báo thiếu NET: ${hero.incompleteNetOrdersCount} đơn chưa đủ giá NET đã được tách riêng, không cộng vào Lãi đơn hàng.`
      );
      warn.setAttribute('data-missing-net-warning', String(hero.incompleteNetOrdersCount));
      heroCard.appendChild(warn);
    }
    root.appendChild(heroCard);

    // 4-Group Finance Section
    const finSec = el(doc, 'section', 'ops-dash-section');
    finSec.setAttribute('data-finance-4-groups', 'true');
    finSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'Tài chính 4 nhóm'));
    const finGrid = el(doc, 'div', 'ops-dash-fin4-grid');

    // Group 1: Trên đơn
    const card1 = el(doc, 'article', 'ops-dash-card ops-dash-fin4-card');
    card1.appendChild(el(doc, 'div', 'ops-dash-fin4-tag', '1. TRÊN ĐƠN'));
    card1.appendChild(el(doc, 'div', 'ops-dash-fin4-main', formatVnd(g1.totalReceivable || 0)));
    card1.appendChild(createDeltaBadge(doc, g1.totalReceivableDelta));
    const g1Rows = el(doc, 'div', 'ops-dash-kv-list');
    [
      ['Số đơn phát sinh', `${Number(g1.ordersCount) || 0} đơn`],
      ['Tổng phải chi NCC', formatVnd(g1.totalPayable || 0)],
      ['Lãi trên đơn (đủ NET)', formatVnd(g1.orderProfitOperational || 0)]
    ].forEach(([l, v]) => {
      const r = el(doc, 'div', 'ops-dash-kv-row');
      r.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
      g1Rows.appendChild(r);
    });
    card1.appendChild(g1Rows);

    // Group 2: Dòng tiền & công nợ
    const card2 = el(doc, 'article', 'ops-dash-card ops-dash-fin4-card');
    card2.appendChild(el(doc, 'div', 'ops-dash-fin4-tag', '2. DÒNG TIỀN & CÔNG NỢ'));
    card2.appendChild(el(doc, 'div', 'ops-dash-fin4-main', formatVnd(g2.netCashFlow || 0)));
    card2.appendChild(createDeltaBadge(doc, g2.actualReceivedDelta));
    const g2Rows = el(doc, 'div', 'ops-dash-kv-list');
    [
      ['Thực thu từ khách', formatVnd(g2.actualReceived || 0)],
      ['Thực chi trả NCC', formatVnd(g2.actualPaid || 0)],
      ['Khách còn phải thu', formatVnd(g2.remainingReceivable || 0)],
      ['Còn phải trả NCC', formatVnd(g2.remainingPayable || 0)]
    ].forEach(([l, v]) => {
      const r = el(doc, 'div', 'ops-dash-kv-row');
      r.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
      g2Rows.appendChild(r);
    });
    card2.appendChild(g2Rows);

    // Group 3: Chi phí vận hành (4 groups + closure status)
    const card3 = el(doc, 'article', 'ops-dash-card ops-dash-fin4-card');
    const c3Head = el(doc, 'div', 'ops-dash-fin4-head');
    c3Head.appendChild(el(doc, 'div', 'ops-dash-fin4-tag', '3. CHI PHÍ VẬN HÀNH'));
    const clSt = g3.closureStatus || {};
    c3Head.appendChild(el(
      doc,
      'span',
      `ops-fin-badge ${clSt.isClosed ? 'is-green' : 'is-amber'}`,
      clSt.isClosed ? `Đã chốt (${clSt.periodKey})` : 'Chưa chốt kỳ'
    ));
    card3.appendChild(c3Head);
    card3.appendChild(el(doc, 'div', 'ops-dash-fin4-main', formatVnd(g3.totalOpex || 0)));
    card3.appendChild(createDeltaBadge(doc, g3.totalOpexDelta, { invertTone: true }));
    const g3Rows = el(doc, 'div', 'ops-dash-kv-list');
    for (const grp of (Array.isArray(g3.byGroup) ? g3.byGroup : [])) {
      const r = el(doc, 'div', 'ops-dash-kv-row');
      r.append(el(doc, 'span', '', grp.label || grp.group), el(doc, 'strong', '', formatVnd(grp.amount || 0)));
      g3Rows.appendChild(r);
    }
    const netOpexRow = el(doc, 'div', 'ops-dash-kv-row is-emphasis');
    netOpexRow.append(
      el(doc, 'span', '', 'Lãi sau CP vận hành'),
      el(doc, 'strong', '', formatVnd(g3.profitAfterOperatingExpenses || 0))
    );
    g3Rows.appendChild(netOpexRow);
    card3.appendChild(g3Rows);
    const opexLink = el(doc, 'button', 'ops-fin-link-btn ops-dash-card-link', 'Nhập CP vận hành & Chốt kỳ');
    opexLink.type = 'button';
    opexLink.addEventListener('click', () => ctx.navigate?.('finance', { subTab: 'vouchers', focusOpex: true }));
    card3.appendChild(opexLink);

    // Group 4: Đối soát & Xuất Excel
    const card4 = el(doc, 'article', 'ops-dash-card ops-dash-fin4-card');
    card4.appendChild(el(doc, 'div', 'ops-dash-fin4-tag', '4. ĐỐI SOÁT & XUẤT EXCEL'));
    const vatVal = g4.vatConfigured && g4.accountingGrossProfit !== null
      ? formatVnd(g4.accountingGrossProfit)
      : 'Chờ chốt quy tắc VAT';
    card4.appendChild(el(doc, 'div', `ops-dash-fin4-main${g4.vatConfigured ? '' : ' is-pending-sm'}`, vatVal));
    const g4Rows = el(doc, 'div', 'ops-dash-kv-list');
    [
      ['Đơn đã khóa sổ', `${Number(g4.lockedOrdersCount) || 0} đơn`],
      ['Đơn đang mở', `${Number(g4.unlockedOrdersCount) || 0} đơn`],
      ['Điểm thưởng chờ xử lý', `${Number(g4.unresolvedLoyaltyCount) || 0} đơn`]
    ].forEach(([l, v]) => {
      const r = el(doc, 'div', 'ops-dash-kv-row');
      r.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
      g4Rows.appendChild(r);
    });
    card4.appendChild(g4Rows);
    const g4Actions = el(doc, 'div', 'ops-dash-inline-btns');
    if (actor.isSuperAdmin || actor.isAccountant) {
      const recBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Đối soát sao kê');
      recBtn.type = 'button';
      recBtn.addEventListener('click', () => ctx.navigate?.('finance', { subTab: 'reconcile' }));
      g4Actions.appendChild(recBtn);
    }
    const expBtn2 = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Xuất Excel');
    expBtn2.type = 'button';
    expBtn2.disabled = exporting;
    expBtn2.addEventListener('click', () => handleExportExcel());
    g4Actions.appendChild(expBtn2);
    card4.appendChild(g4Actions);

    finGrid.append(card1, card2, card3, card4);
    finSec.appendChild(finGrid);
    root.appendChild(finSec);

    const mgrCancelledCard = buildCancelledOrdersSummaryCard(doc, dashData?.cancelledOrdersSummary, { showPaid: canSeeActualPaid });
    if (mgrCancelledCard) {
      root.appendChild(mgrCancelledCard);
    }

    // Mid Row: Lãi theo chi nhánh + Điểm cần xử lý
    const midGrid = el(doc, 'div', 'ops-dash-two-col');

    // Branch Profit Breakdown
    const branchCard = el(doc, 'section', 'ops-dash-card');
    branchCard.setAttribute('data-branch-breakdown', 'true');
    branchCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Lãi theo chi nhánh'));
    const brList = el(doc, 'div', 'ops-dash-branch-list');
    for (const b of branches) {
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = `ops-dash-branch-row${state.branch === b.branchCode ? ' is-selected' : ''}`;
      const top = el(doc, 'div', 'ops-dash-branch-top');
      top.append(
        el(doc, 'strong', '', b.branchLabel || b.branchCode),
        el(doc, 'span', 'ops-dash-branch-val', formatVnd(b.orderProfit || 0))
      );
      const track = el(doc, 'div', 'ops-dash-bar-track');
      const fill = el(doc, 'div', 'ops-dash-bar-fill');
      fill.style.width = `${Math.min(100, Math.max(0, Number(b.sharePct) || 0))}%`;
      track.appendChild(fill);
      const meta = el(
        doc,
        'div',
        'ops-dash-branch-meta',
        `${Number(b.ordersCount) || 0} đơn \u00b7 Tỷ trọng ${Number(b.sharePct) || 0}%${Number(b.incompleteNetCount) > 0 ? ` \u00b7 ${b.incompleteNetCount} đơn thiếu NET` : ''}`
      );
      row.append(top, track, meta);
      if (canViewAllBranches) {
        row.addEventListener('click', () => {
          state.branch = state.branch === b.branchCode ? '' : b.branchCode;
          loadAll();
        });
      }
      brList.appendChild(row);
    }
    branchCard.appendChild(brList);

    // Điểm cần xử lý
    const attCard = el(doc, 'section', 'ops-dash-card');
    attCard.setAttribute('data-attention-points', 'true');
    attCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Điểm cần xử lý'));
    const attList = el(doc, 'div', 'ops-dash-att-list');
    const attItems = Array.isArray(attention.items) ? attention.items : [];
    for (const item of attItems) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `ops-dash-att-row is-${item.tone || 'neutral'}`;
      if (item.key) btn.setAttribute('data-attention-key', String(item.key));
      btn.append(
        el(doc, 'span', 'ops-dash-att-lbl', item.label || ''),
        el(doc, 'strong', 'ops-dash-att-count', String(Number(item.count) || 0))
      );
      btn.addEventListener('click', () => {
        const navParams = item.filterParams && typeof item.filterParams === 'object'
          ? { ...item.filterParams }
          : {};
        const isCommissionCard = item.key === 'pending_commission'
          || navParams.subTab === 'commissions'
          || /hoa hồng/i.test(String(item.label || ''));
        if (isCommissionCard) {
          const resolvedYm = String(
            navParams.ym
            || navParams.month
            || dashData?.ym
            || (state.mode === 'custom' && state.fromIso ? String(state.fromIso).slice(0, 7) : todayLocalIso().slice(0, 7))
          ).trim();
          const resolvedStatus = String(
            navParams.status || navParams.commissionTab || navParams.tab || 'pending'
          ).trim().toLowerCase();
          const resolvedBranch = navParams.branchCode !== undefined
            ? String(navParams.branchCode || '').trim()
            : (navParams.branch !== undefined
              ? String(navParams.branch || '').trim()
              : (canViewAllBranches
                ? String(state.branch || '').trim()
                : String(state.branch || actor.branchCode || '').trim()));
          navParams.subTab = 'commissions';
          navParams.ym = resolvedYm;
          navParams.month = resolvedYm;
          navParams.status = resolvedStatus;
          navParams.tab = resolvedStatus;
          navParams.branchCode = resolvedBranch;
          navParams.branch = resolvedBranch;
        }
        ctx.navigate?.(item.targetRoute || 'orders', navParams);
      });
      attList.appendChild(btn);
    }
    attCard.appendChild(attList);

    midGrid.append(branchCard, attCard);
    root.appendChild(midGrid);

    // Compact 3-Row Vertically Scrollable Tables Row: Nhân viên tiêu biểu & Khách hàng tiêu biểu
    const tablesGrid = el(doc, 'div', 'ops-dash-two-col');

    // Table 1: Nhân viên tiêu biểu
    const staffCard = el(doc, 'section', 'ops-dash-card');
    staffCard.setAttribute('data-top-staff-card', 'true');
    const stHead = el(doc, 'div', 'ops-dash-card-head');
    const stTitleWrap = el(doc, 'div', '');
    stTitleWrap.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Nhân viên tiêu biểu'));
    stTitleWrap.appendChild(el(doc, 'p', 'ops-dash-card-sub', 'Bấm tên nhân viên để xem nhanh kết quả hoặc mở đơn hàng.'));

    const stControls = el(doc, 'div', 'ops-dash-sort-pills');
    for (const sOpt of STAFF_SORTS) {
      const sb = el(doc, 'button', `ops-dash-sort-btn${state.staffSort === sOpt.key ? ' is-active' : ''}`, sOpt.label);
      sb.type = 'button';
      sb.setAttribute('data-staff-sort', sOpt.key);
      sb.addEventListener('click', () => {
        state.staffSort = sOpt.key;
        render();
      });
      stControls.appendChild(sb);
    }
    stHead.append(stTitleWrap, stControls);
    staffCard.appendChild(stHead);

    const sortedStaff = sortStaffRows(topStaffRaw, state.staffSort);
    if (!sortedStaff.length) {
      staffCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Chưa có dữ liệu nhân viên trong kỳ này.'));
    } else {
      const wrap = el(doc, 'div', 'ops-dash-scroll-3rows');
      const tbl = el(doc, 'table', 'ops-dash-compact-table');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      ['Nhân viên', '% đạt KPI', 'Lãi đơn', 'Số đơn'].forEach((h, idx) => {
        const th = el(doc, 'th', idx > 0 ? 'is-num' : '', h);
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const s of sortedStaff) {
        const tr = doc.createElement('tr');
        const tdName = doc.createElement('td');
        const nameBtn = el(doc, 'button', 'ops-dash-staff-link', s.staffName || 'Nhân viên');
        nameBtn.type = 'button';
        nameBtn.addEventListener('click', () => {
          selectedStaff = s;
          render();
        });
        const meta = el(
          doc,
          'div',
          'ops-dash-cell-sub',
          [s.staffId || '', s.branchCode || ''].filter(Boolean).join(' \u00b7 ')
        );
        tdName.append(nameBtn, meta);

        const tdKpi = el(doc, 'td', 'is-num');
        if (s.kpiPercent === null || s.kpiPercent === undefined) {
          tdKpi.appendChild(el(doc, 'span', 'ops-fin-badge is-neutral', 'Chưa giao KPI'));
        } else {
          const pctTone = s.kpiPercent >= 100 ? 'is-green' : (s.kpiPercent >= 70 ? 'is-amber' : 'is-red');
          tdKpi.appendChild(el(doc, 'span', `ops-fin-badge ${pctTone}`, `${s.kpiPercent}%`));
        }

        const tdProfit = el(doc, 'td', 'is-num ops-dash-num-strong', formatVnd(s.orderProfit || 0));
        const tdOrders = el(doc, 'td', 'is-num', String(Number(s.ordersCount) || 0));
        tr.append(tdName, tdKpi, tdProfit, tdOrders);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      staffCard.appendChild(wrap);
    }

    if (selectedStaff) {
      const pop = el(doc, 'div', 'ops-dash-staff-summary');
      const popHead = el(doc, 'div', 'ops-dash-card-head');
      popHead.appendChild(el(
        doc,
        'strong',
        '',
        `${selectedStaff.staffName}${selectedStaff.staffId ? ` (${selectedStaff.staffId})` : ''} \u00b7 ${selectedStaff.branchCode || ''}`
      ));
      const closePop = el(doc, 'button', 'ops-code-edit-btn', 'Đóng');
      closePop.type = 'button';
      closePop.addEventListener('click', () => {
        selectedStaff = null;
        render();
      });
      popHead.appendChild(closePop);

      const popMeta = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        `Lãi: ${formatVnd(selectedStaff.orderProfit)} \u00b7 Doanh thu: ${formatVnd(selectedStaff.totalReceivable)} \u00b7 ${selectedStaff.ordersCount} đơn \u00b7 KPI: ${selectedStaff.kpiLabel}`
      );
      const openOrdersBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Xem đơn hàng của nhân viên này');
      openOrdersBtn.type = 'button';
      openOrdersBtn.addEventListener('click', () => {
        ctx.navigate?.('orders', { salesEmail: selectedStaff.staffEmail || '' });
      });
      pop.append(popHead, popMeta, openOrdersBtn);
      staffCard.appendChild(pop);
    }

    const kpiLinkRow = el(doc, 'div', 'ops-dash-card-foot-row');
    const kpiLink = el(doc, 'button', 'ops-fin-link-btn', 'Thiết lập chỉ tiêu KPI theo Mã NV');
    kpiLink.type = 'button';
    kpiLink.addEventListener('click', () => ctx.navigate?.('finance', { subTab: 'kpi', ym: dashData?.ym }));
    kpiLinkRow.appendChild(kpiLink);
    staffCard.appendChild(kpiLinkRow);

    // Table 2: Khách hàng tiêu biểu (KHxxxx / CTVxxxx, phone hidden, completed non-cancelled orders only)
    const custCard = el(doc, 'section', 'ops-dash-card');
    custCard.setAttribute('data-top-customers-card', 'true');
    custCard.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Khách hàng tiêu biểu'));
    custCard.appendChild(el(
      doc,
      'p',
      'ops-dash-card-sub',
      'Đơn hoàn thành (không hủy) \u00b7 Đơn đa dịch vụ đếm 1 lần \u00b7 Ẩn SĐT bảo mật.'
    ));

    if (!topCustomers.length) {
      custCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Chưa có đơn hoàn thành trong kỳ này.'));
    } else {
      const wrap = el(doc, 'div', 'ops-dash-scroll-3rows');
      const tbl = el(doc, 'table', 'ops-dash-compact-table');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      ['Mã', 'Khách hàng / CTV', 'Số đơn', 'Tổng chi tiêu'].forEach((h, idx) => {
        const th = el(doc, 'th', idx >= 2 ? 'is-num' : '', h);
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const c of topCustomers) {
        const tr = doc.createElement('tr');
        const tdCode = doc.createElement('td');
        const isCtv = c.customerType === 'CTV';
        tdCode.appendChild(el(
          doc,
          'span',
          `ops-fin-badge ${isCtv ? 'is-brand' : 'is-blue'}`,
          c.displayCode || (isCtv ? 'CTV' : 'KH')
        ));

        const tdName = doc.createElement('td');
        tdName.appendChild(el(doc, 'div', 'ops-dash-cust-name', c.customerName || 'Khách hàng'));
        tdName.appendChild(el(doc, 'div', 'ops-dash-cell-sub', isCtv ? 'Cộng tác viên' : 'Khách lẻ'));

        const tdCnt = el(doc, 'td', 'is-num', String(Number(c.completedOrdersCount) || 0));
        const tdSpend = el(doc, 'td', 'is-num ops-dash-num-strong', formatVnd(c.totalSpend || 0));
        tr.append(tdCode, tdName, tdCnt, tdSpend);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      custCard.appendChild(wrap);
    }

    tablesGrid.append(staffCard, custCard);
    root.appendChild(tablesGrid);

    // Collapsible Hotel Room-Nights Monthly Production Table (preserves v6.8.2 report)
    if (roomNightsData && Array.isArray(roomNightsData.rows)) {
      const rnCard = el(doc, 'section', 'ops-dash-card');
      const rnHead = el(doc, 'div', 'ops-dash-card-head');
      const rnInfo = el(doc, 'div', '');
      rnInfo.appendChild(el(doc, 'h2', 'ops-dash-card-title', 'Sản lượng Khách sạn (Room night theo tháng lưu trú)'));
      rnInfo.appendChild(el(
        doc,
        'p',
        'ops-dash-card-sub',
        `Tổng ${Number(roomNightsData.totalRoomNights) || 0} đêm phòng trên ${roomNightsData.rows.length} khách sạn.`
      ));
      const toggleRn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', state.showRoomNights ? 'Thu gọn' : 'Xem bảng chi tiết');
      toggleRn.type = 'button';
      toggleRn.addEventListener('click', () => {
        state.showRoomNights = !state.showRoomNights;
        render();
      });
      rnHead.append(rnInfo, toggleRn);
      rnCard.appendChild(rnHead);

      if (state.showRoomNights) {
        const rnMonths = Array.isArray(roomNightsData.months) ? roomNightsData.months : [];
        if (!roomNightsData.rows.length || !rnMonths.length) {
          rnCard.appendChild(el(doc, 'div', 'ops-dash-empty-sm', 'Chưa có dữ liệu Room night trong năm hiện tại.'));
        } else {
          const tWrap = el(doc, 'div', 'ops-fin-table-wrap');
          const tbl = el(doc, 'table', 'ops-fin-table ops-bi-rn-table');
          const thead = doc.createElement('thead');
          const hr = doc.createElement('tr');
          const thSup = el(doc, 'th', 'is-sticky-col', 'Khách sạn / NCC');
          hr.appendChild(thSup);
          for (const ym of rnMonths) hr.appendChild(el(doc, 'th', 'is-num', formatMonthLabel(ym)));
          hr.appendChild(el(doc, 'th', 'is-num', 'Tổng RN'));
          thead.appendChild(hr);
          tbl.appendChild(thead);

          const tbody = doc.createElement('tbody');
          for (const r of roomNightsData.rows) {
            const tr = doc.createElement('tr');
            const tdSup = el(doc, 'td', 'is-sticky-col');
            tdSup.append(
              el(doc, 'div', 'ops-bi-sup-name', r.supplierName || r.supplierCode || 'Khách sạn'),
              el(doc, 'div', 'ops-comm-cell-sub', r.supplierCode || '')
            );
            tr.appendChild(tdSup);
            for (const ym of rnMonths) {
              const v = Number(r.byMonth?.[ym]) || 0;
              tr.appendChild(el(doc, 'td', 'is-num', v > 0 ? String(v) : '-'));
            }
            tr.appendChild(el(doc, 'td', 'is-num ops-bi-rn-total', String(Number(r.totalRoomNights) || 0)));
            tbody.appendChild(tr);
          }
          tbl.appendChild(tbody);
          tWrap.appendChild(tbl);
          rnCard.appendChild(tWrap);
        }
      }
      root.appendChild(rnCard);
    }
  }

  /* ==================== MẪU 6: FINANCE REPORT VIEW (Tháng / Quý / Năm) ==================== */
  function renderFinanceReportView() {
    const rep = reportData || {};
    const perms = rep.permissions || {};
    const allowFin = Boolean(perms.canViewFinancialColumns !== undefined ? perms.canViewFinancialColumns : isManagerRole);
    const allowPaid = Boolean(perms.canSeeActualPaid !== undefined ? perms.canSeeActualPaid : canSeeActualPaid);
    const cash = rep.confirmedCashFlow || {};
    const pnl = rep.businessPnl || {};
    const closure = rep.closureStatus || {};
    const carryForwards = Array.isArray(rep.carryForwardAdjustments) ? rep.carryForwardAdjustments : [];

    // Breadcrumb & Header
    const header = el(doc, 'header', 'ops-dash-header');
    const headLeft = el(doc, 'div', 'ops-dash-head-left');

    const crumbRow = el(doc, 'div', 'ops-dash-inline-btns');
    crumbRow.style.marginTop = '0';
    crumbRow.style.alignItems = 'center';
    const backFinBtn = el(doc, 'button', 'ops-fin-link-btn', 'TÀI CHÍNH');
    backFinBtn.type = 'button';
    backFinBtn.addEventListener('click', () => {
      if (isInitialReportMode) ctx.navigate?.('finance', {});
      else {
        state.surface = 'dashboard';
        loadAll();
      }
    });
    crumbRow.append(
      backFinBtn,
      el(doc, 'span', 'ops-dash-cell-sub', '>'),
      el(doc, 'strong', 'ops-dash-cell-sub', 'Báo cáo')
    );
    headLeft.appendChild(crumbRow);
    headLeft.appendChild(el(doc, 'h1', 'ops-dash-title', 'Báo cáo'));
    headLeft.appendChild(el(doc, 'p', 'ops-dash-card-sub', 'Dòng tiền và lợi nhuận là hai nhóm số riêng'));

    const headRight = el(doc, 'div', 'ops-dash-head-actions');
    if (!isInitialReportMode) {
      const backDashBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Quay lại Dashboard');
      backDashBtn.type = 'button';
      backDashBtn.addEventListener('click', () => {
        state.surface = 'dashboard';
        loadAll();
      });
      headRight.appendChild(backDashBtn);
    }
    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadAll());
    headRight.appendChild(refreshBtn);

    header.append(headLeft, headRight);
    root.appendChild(header);

    // Period Segmented Tabs (Tháng / Quý / Năm) + Period Selector + Xuất Excel
    const filterCard = el(doc, 'section', 'ops-dash-card');
    filterCard.setAttribute('data-report-period-controls', 'true');

    const pills = el(doc, 'div', 'ops-dash-period-pills');
    pills.setAttribute('role', 'tablist');
    pills.setAttribute('aria-label', 'Chọn kỳ báo cáo');
    for (const pm of REPORT_PERIOD_MODES) {
      const btn = el(doc, 'button', `ops-dash-period-btn${state.reportPeriodMode === pm.key ? ' is-active' : ''}`, pm.label);
      btn.type = 'button';
      btn.setAttribute('data-report-period-mode', pm.key);
      btn.addEventListener('click', () => {
        if (state.reportPeriodMode === pm.key) return;
        state.reportPeriodMode = pm.key;
        loadAll();
      });
      pills.appendChild(btn);
    }
    filterCard.appendChild(pills);

    const pickerRow = el(doc, 'div', 'ops-dash-inline-btns');
    pickerRow.style.alignItems = 'center';
    pickerRow.style.justifyContent = 'space-between';

    const leftPickers = el(doc, 'div', 'ops-dash-inline-btns');
    leftPickers.style.alignItems = 'center';
    leftPickers.style.marginTop = '0';

    if (state.reportPeriodMode === 'month') {
      const inpYm = doc.createElement('input');
      inpYm.type = 'month';
      inpYm.className = 'ops-input ops-dash-date-input';
      inpYm.value = `${state.reportYear}-${String(state.reportMonth).padStart(2, '0')}`;
      inpYm.setAttribute('aria-label', 'Chọn tháng báo cáo');
      inpYm.addEventListener('change', () => {
        const m = /^(\d{4})-(\d{2})$/.exec(inpYm.value || '');
        if (!m) return;
        state.reportYear = Number(m[1]);
        state.reportMonth = Number(m[2]);
        loadAll();
      });
      leftPickers.appendChild(inpYm);
    } else if (state.reportPeriodMode === 'quarter') {
      const selQ = doc.createElement('select');
      selQ.className = 'ops-select';
      selQ.setAttribute('aria-label', 'Chọn quý');
      for (let q = 1; q <= 4; q++) {
        const opt = doc.createElement('option');
        opt.value = String(q);
        opt.textContent = `Quý ${q}`;
        if (state.reportQuarter === q) opt.selected = true;
        selQ.appendChild(opt);
      }
      selQ.addEventListener('change', () => {
        state.reportQuarter = Number(selQ.value) || 1;
        loadAll();
      });

      const selY = doc.createElement('select');
      selY.className = 'ops-select';
      selY.setAttribute('aria-label', 'Chọn năm');
      for (let y = vnNow.year + 1; y >= vnNow.year - 3; y--) {
        const opt = doc.createElement('option');
        opt.value = String(y);
        opt.textContent = `Năm ${y}`;
        if (state.reportYear === y) opt.selected = true;
        selY.appendChild(opt);
      }
      selY.addEventListener('change', () => {
        state.reportYear = Number(selY.value) || vnNow.year;
        loadAll();
      });
      leftPickers.append(selQ, selY);
    } else {
      const selY = doc.createElement('select');
      selY.className = 'ops-select';
      selY.setAttribute('aria-label', 'Chọn năm báo cáo');
      for (let y = vnNow.year + 1; y >= vnNow.year - 3; y--) {
        const opt = doc.createElement('option');
        opt.value = String(y);
        opt.textContent = `Năm ${y}`;
        if (state.reportYear === y) opt.selected = true;
        selY.appendChild(opt);
      }
      selY.addEventListener('change', () => {
        state.reportYear = Number(selY.value) || vnNow.year;
        loadAll();
      });
      leftPickers.appendChild(selY);
    }

    if (canViewAllBranches) {
      const brSelect = doc.createElement('select');
      brSelect.className = 'ops-select ops-dash-branch-select';
      brSelect.setAttribute('aria-label', 'Lọc theo chi nhánh');
      for (const opt of BRANCH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.branch === opt.value) o.selected = true;
        brSelect.appendChild(o);
      }
      brSelect.addEventListener('change', () => {
        state.branch = brSelect.value;
        loadAll();
      });
      leftPickers.appendChild(brSelect);
    }

    leftPickers.appendChild(el(
      doc,
      'span',
      'ops-fin-badge is-neutral',
      formatReportPeriodSummary(state.reportPeriodMode, state.reportYear, state.reportMonth, state.reportQuarter, state.branch)
    ));

    const expExcelBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', exporting ? 'Đang xuất...' : 'Xuất Excel');
    expExcelBtn.type = 'button';
    expExcelBtn.disabled = exporting;
    expExcelBtn.setAttribute('data-action', 'export-report-xlsx');
    expExcelBtn.addEventListener('click', () => handleExportExcel());

    pickerRow.append(leftPickers, expExcelBtn);
    filterCard.appendChild(pickerRow);
    root.appendChild(filterCard);

    // Section 1: DÒNG TIỀN ĐÃ XÁC NHẬN (strictly separated from PnL)
    const cashSec = el(doc, 'section', 'ops-dash-section');
    cashSec.setAttribute('data-report-section', 'confirmed-cash-flow');
    cashSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'DÒNG TIỀN ĐÃ XÁC NHẬN'));

    if (allowFin && allowPaid) {
      const cashGrid = el(doc, 'div', 'ops-dash-two-col');

      const cIn = el(doc, 'article', 'ops-dash-card');
      cIn.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'THỰC THU'));
      const cInVal = el(doc, 'div', 'ops-dash-kpi-val', formatVnd(cash.actualReceived || 0));
      cInVal.style.color = '#0F766E';
      cIn.appendChild(cInVal);

      const cOut = el(doc, 'article', 'ops-dash-card');
      cOut.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'THỰC CHI'));
      cOut.appendChild(el(doc, 'div', 'ops-dash-kpi-val', formatVnd(cash.actualPaid || 0)));

      cashGrid.append(cIn, cOut);
      cashSec.appendChild(cashGrid);

      const netBar = el(doc, 'div', 'ops-dash-card');
      netBar.style.background = '#ECFDF5';
      netBar.style.borderColor = '#A7F3D0';
      const netRow = el(doc, 'div', 'ops-dash-kv-row');
      const netLbl = el(doc, 'strong', '', 'Dòng tiền ròng');
      netLbl.style.color = '#065F46';
      const netVal = el(doc, 'strong', '', formatVnd(cash.netCashFlow || 0));
      netVal.style.fontSize = '16px';
      netVal.style.color = Number(cash.netCashFlow || 0) >= 0 ? '#065F46' : '#B91C1C';
      netRow.append(netLbl, netVal);
      netBar.appendChild(netRow);
      cashSec.appendChild(netBar);

      if (Number(cash.excludedFundTransferCount) > 0) {
        cashSec.appendChild(el(
          doc,
          'div',
          'ops-dash-cell-sub',
          `Đã tự động loại trừ ${cash.excludedFundTransferCount} phiếu Chuyển quỹ / Hoàn ứng (CQ) (${formatVnd(cash.excludedFundTransferTotal || 0)}) khỏi doanh thu & chi phí.`
        ));
      }
    } else {
      // Sales strict RBAC: ONLY Thực thu — ZERO Thực chi or Net Cash Flow
      const cInOnly = el(doc, 'article', 'ops-dash-card');
      cInOnly.appendChild(el(doc, 'div', 'ops-dash-card-lbl', 'THỰC THU (ĐƠN CỦA TÔI)'));
      cInOnly.appendChild(el(doc, 'div', 'ops-dash-kpi-val', formatVnd(cash.actualReceived || 0)));
      cashSec.appendChild(cInOnly);
    }
    root.appendChild(cashSec);

    // Section 2: KẾT QUẢ KINH DOANH
    const pnlSec = el(doc, 'section', 'ops-dash-section');
    pnlSec.setAttribute('data-report-section', 'business-pnl');
    pnlSec.appendChild(el(doc, 'h2', 'ops-dash-sec-title', 'KẾT QUẢ KINH DOANH'));

    const pnlCard = el(doc, 'div', 'ops-dash-card');
    if (allowFin) {
      const kv = el(doc, 'div', 'ops-dash-kv-list');
      kv.style.borderTop = '0';
      kv.style.paddingTop = '0';

      const r1 = el(doc, 'div', 'ops-dash-kv-row');
      r1.append(
        el(doc, 'span', '', 'Lãi đơn đã xác minh'),
        el(doc, 'strong', '', formatVnd(pnl.verifiedOrderProfit || 0))
      );
      kv.appendChild(r1);

      const r2 = el(doc, 'div', 'ops-dash-kv-row');
      r2.append(
        el(doc, 'span', '', 'Chi phí vận hành'),
        el(doc, 'strong', '', formatVnd(pnl.operatingExpenseTotal || 0))
      );
      kv.appendChild(r2);

      const r3 = el(doc, 'div', 'ops-dash-kv-row is-emphasis');
      const r3Val = el(doc, 'strong', '', formatVnd(pnl.profitAfterOperatingExpenses || 0));
      r3Val.style.color = Number(pnl.profitAfterOperatingExpenses || 0) >= 0 ? '#0F766E' : '#B91C1C';
      r3.append(el(doc, 'span', '', 'Lãi sau chi phí'), r3Val);
      kv.appendChild(r3);

      if (pnl.vatConfigured && pnl.accountingGrossProfit !== null && pnl.accountingGrossProfit !== undefined) {
        const rVat = el(doc, 'div', 'ops-dash-kv-row');
        rVat.append(
          el(doc, 'span', '', 'Lãi gộp kế toán (sau VAT & ADJ)'),
          el(doc, 'strong', '', formatVnd(pnl.accountingGrossProfit))
        );
        kv.appendChild(rVat);
      }

      pnlCard.appendChild(kv);

      if (Number(pnl.incompleteNetOrdersCount) > 0) {
        pnlCard.appendChild(el(
          doc,
          'div',
          'ops-dash-warn-chip',
          `Có ${pnl.incompleteNetOrdersCount} đơn đang Chờ NET được tách riêng, không cộng vào Lãi đơn đã xác minh.`
        ));
      }
    } else {
      pnlCard.appendChild(el(
        doc,
        'div',
        'ops-dash-empty-sm',
        'Báo cáo Kết quả kinh doanh toàn công ty chỉ hiển thị cho Quản lý, Kế toán và Ban giám đốc.'
      ));
    }
    pnlSec.appendChild(pnlCard);
    root.appendChild(pnlSec);

    // Section 3: Closure status banner + Carry-forward adjustments + Unallocated confirmed cash banner
    const noticesSec = el(doc, 'section', 'ops-dash-section');

    const closureCard = el(doc, 'div', 'ops-dash-card');
    closureCard.setAttribute('data-closure-banner', closure.isClosed ? 'closed' : 'open');
    if (closure.isClosed) {
      closureCard.style.background = '#ECFDF5';
      closureCard.style.borderColor = '#A7F3D0';
      const title = el(doc, 'strong', '', `Kỳ kế toán đã chốt (${closure.periodKey || ''})`);
      title.style.color = '#065F46';
      const desc = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        `Số liệu kỳ đã đóng băng bất biến${closure.closedAt ? ` lúc ${formatShortViDate(closure.closedAt)}` : ''}${closure.closedByName || closure.closedBy ? ` bởi ${closure.closedByName || closure.closedBy}` : ''}. Mọi phát sinh sửa đơn sau chốt kỳ được ghi nhận qua điều chỉnh chuyển kỳ.`
      );
      closureCard.append(title, desc);
    } else {
      closureCard.style.background = '#FEF3E7';
      closureCard.style.borderColor = '#F2D3C8';
      const title = el(doc, 'strong', '', 'Kỳ kế toán chưa chốt');
      title.style.color = '#9A3412';
      const desc = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        'Lãi/lỗ đang tạm tính; không lấy dòng tiền ròng làm lãi.'
      );
      closureCard.append(title, desc);
    }
    noticesSec.appendChild(closureCard);

    if (allowFin && carryForwards.length > 0) {
      const cfCard = el(doc, 'div', 'ops-dash-card');
      cfCard.setAttribute('data-carry-forward-adjustments', String(carryForwards.length));
      cfCard.appendChild(el(
        doc,
        'h2',
        'ops-dash-card-title',
        `Bút toán điều chỉnh chuyển kỳ từ tháng đã chốt (${carryForwards.length})`
      ));
      const cfList = el(doc, 'div', 'ops-dash-compact-list');
      for (const adj of carryForwards) {
        const item = el(doc, 'div', 'ops-dash-list-row');
        const left = el(doc, 'div', 'ops-dash-list-left');
        const headTxt = [
          adj.sourceClosedPeriod ? `Từ kỳ ${adj.sourceClosedPeriod}` : '',
          adj.targetPeriod ? `-> ${adj.targetPeriod}` : '',
          adj.orderCode || adj.voucherNo || ''
        ].filter(Boolean).join(' \u00b7 ');
        left.append(
          el(doc, 'strong', '', headTxt || adj.adjustmentId),
          el(doc, 'span', 'ops-dash-list-sub', adj.reason || 'Điều chỉnh chuyển kỳ')
        );
        const right = el(doc, 'div', 'ops-dash-list-right');
        right.appendChild(el(doc, 'strong', Number(adj.signedAmount) < 0 ? 'is-danger' : 'is-accent', formatVnd(adj.signedAmount || 0)));
        if (adj.commissionReviewRequired) {
          right.appendChild(el(doc, 'span', 'ops-fin-badge is-amber', 'Rà lại hoa hồng'));
        }
        item.append(left, right);
        cfList.appendChild(item);
      }
      cfCard.appendChild(cfList);
      noticesSec.appendChild(cfCard);
    }

    if (allowFin) {
      const unallocCard = el(doc, 'div', 'ops-dash-card');
      unallocCard.style.background = '#ECFDF5';
      unallocCard.style.borderColor = '#A7F3D0';
      const uTitle = el(
        doc,
        'strong',
        '',
        Number(cash.unallocatedConfirmedCount) > 0
          ? `Tiền đã xác nhận nhưng chưa phân bổ (${cash.unallocatedConfirmedCount} GD \u00b7 ${formatVnd(cash.unallocatedConfirmedAmount || 0)})`
          : 'Tiền đã xác nhận nhưng chưa phân bổ'
      );
      uTitle.style.color = '#065F46';
      const uDesc = el(
        doc,
        'div',
        'ops-dash-cell-sub',
        'Tính một lần ở tổng công ty, chưa gán vào kết quả từng đơn.'
      );
      unallocCard.append(uTitle, uDesc);
      noticesSec.appendChild(unallocCard);
    }
    const repCancelledCard = buildCancelledOrdersSummaryCard(doc, rep.cancelledOrdersSummary, { showPaid: allowPaid });
    if (repCancelledCard) {
      noticesSec.appendChild(repCancelledCard);
    }
    root.appendChild(noticesSec);

    // Section 4: Quick-access "Xuất đơn của tôi theo tháng" (Excel & Google Trang tính)
    root.appendChild(buildMyOrdersMonthlyCard());
  }

  function destroyActivePeriodPicker() {
    if (activePeriodPicker) {
      try { activePeriodPicker.destroy(); } catch (_) {}
      activePeriodPicker = null;
    }
  }

  function render() {
    if (destroyed) return;
    destroyActivePeriodPicker();
    root.innerHTML = '';
    if (state.surface === 'finance_report') {
      renderFinanceReportView();
    } else if (dashData?.viewMode === 'sales') {
      renderSalesDashboard();
    } else {
      renderManagerDashboard();
    }
  }

  await loadAll();

  return () => {
    destroyed = true;
    destroyActivePeriodPicker();
  };
}
