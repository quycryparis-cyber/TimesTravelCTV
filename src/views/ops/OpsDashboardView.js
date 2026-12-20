/**
 * Times Travel CTV v6.8.2 — Finance BI Dashboard, Hotel Room-Nights Monthly Split & Zero-CDN .xlsx Export
 * Export: renderOpsDashboardView(hostEl, ctx, params = {})
 * - Filters: Month / Quarter / Year + Branch & Sales (RBAC enforced)
 * - 3 strictly separated financial KPI blocks:
 *   1. Order Profit Operational (with explicit missing-NET orders warning)
 *   2. Net Cash Flow (Actual Received - Actual Paid)
 *   3. Accounting Gross Profit (VAT & ADJ aware; shows "Chờ Kế toán chốt quy tắc VAT" if unconfigured)
 * - Hotel Room-Nights production matrix split by actual stayed calendar month (getHotelRoomNightsReport)
 * - Export Excel (.xlsx) button using getExcelExportData + OpsXlsxBuilder (0 CDN, RBAC column filtering)
 * Zero Emoji Unicode, Zero external CDN, strictly safe DOM construction.
 */
import { buildOpsWorkbookXlsx, triggerXlsxDownload } from '../../utils/OpsXlsxBuilder.js';

const VAT_METHOD_LABELS = {
  margin_included: 'VAT theo chênh lệch (Lữ hành)',
  gross_included: 'Giá đã gồm VAT',
  excluded: 'Chưa gồm / Không chịu VAT'
};

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatMonthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return String(ym || '');
  return `T${Number(m[2])}/${m[1].slice(2)}`;
}

function buildFilterPayload(filters) {
  const out = {
    periodType: filters.periodType,
    year: Number(filters.year) || new Date().getFullYear()
  };
  if (filters.periodType === 'month') {
    out.month = Number(filters.month) || (new Date().getMonth() + 1);
  } else if (filters.periodType === 'quarter') {
    out.quarter = Number(filters.quarter) || 1;
  }
  if (filters.branch) out.branch = filters.branch;
  if (filters.salesEmail) out.salesEmail = filters.salesEmail;
  return out;
}

function buildRoomNightsFilter(filters) {
  const out = {
    yearFilter: String(filters.year || new Date().getFullYear())
  };
  if (filters.periodType === 'month') {
    const mm = String(Number(filters.month) || (new Date().getMonth() + 1)).padStart(2, '0');
    out.monthFilter = `${out.yearFilter}-${mm}`;
  }
  if (filters.branch) out.branch = filters.branch;
  if (filters.salesEmail) out.salesEmail = filters.salesEmail;
  return out;
}

export async function renderOpsDashboardView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const canViewAllBranches = actor.canViewAllBranches === true || actor.isSuperAdmin === true || actor.isAccountant === true;
  const canFilterSales = canViewAllBranches || actor.isManager === true;
  const canOpenSettings = actor.isSuperAdmin === true || actor.isAccountant === true;

  const now = new Date();
  const currentYear = now.getFullYear();

  const filters = {
    periodType: params.periodType || 'month',
    year: Number(params.year) || currentYear,
    month: Number(params.month) || (now.getMonth() + 1),
    quarter: Number(params.quarter) || (Math.floor(now.getMonth() / 3) + 1),
    branch: params.branch || (canViewAllBranches ? '' : (actor.branch || '')),
    salesEmail: params.salesEmail || (canFilterSales ? '' : (actor.email || ''))
  };

  let destroyed = false;
  let dashboardRes = null;
  let roomNightsRes = null;
  let exporting = false;
  let loadError = '';

  hostEl.innerHTML = '';
  const root = doc.createElement('div');
  root.className = 'ops-bi-page';
  hostEl.appendChild(root);

  async function loadAll() {
    if (destroyed) return;
    loadError = '';
    root.innerHTML = '<div class="ops-loading-box">Đang tổng hợp báo cáo tài chính & sản lượng khách sạn...</div>';
    try {
      const dashPayload = buildFilterPayload(filters);
      const rnPayload = buildRoomNightsFilter(filters);
      const [dash, rn] = await Promise.all([
        ctx.client.getFinanceDashboard(dashPayload),
        ctx.client.getHotelRoomNightsReport(rnPayload)
      ]);
      if (destroyed) return;
      dashboardRes = dash || {};
      roomNightsRes = rn || {};
      render();
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Lỗi tải dữ liệu báo cáo';
      renderError();
    }
  }

  function renderError() {
    root.innerHTML = '';
    const box = doc.createElement('div');
    box.className = 'ops-alert ops-alert-red';
    box.textContent = `Không thể tải Dashboard Tài chính & Sản lượng: ${loadError}`;
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'ops-btn ops-btn-outline ops-btn-sm';
    btn.textContent = 'Thử lại';
    btn.addEventListener('click', () => loadAll());
    root.append(box, btn);
  }

  async function handleExportExcel() {
    if (exporting) return;
    exporting = true;
    render();
    try {
      const payload = buildFilterPayload(filters);
      const data = await ctx.client.getExcelExportData(payload);
      if (destroyed) return;
      const perms = data?.permissions && typeof data.permissions === 'object' ? data.permissions : {};
      const canViewFinancialColumns = Boolean(
        perms.canViewFinancialColumns !== undefined ? perms.canViewFinancialColumns : actor.canViewFinancialColumns
      );
      const canViewNet = Boolean(
        perms.canViewNet !== undefined ? perms.canViewNet : canViewFinancialColumns
      );
      const canViewCommission = Boolean(
        perms.canViewCommission !== undefined
          ? perms.canViewCommission
          : (actor.isSuperAdmin || actor.isAccountant || actor.isManager)
      );

      const sheets = Array.isArray(data?.sheets) ? data.sheets : [];
      const bytes = buildOpsWorkbookXlsx({
        sheets,
        canViewFinancialColumns,
        canViewNet,
        canViewCommission
      });

      const periodTag = filters.periodType === 'month'
        ? `${filters.year}-${String(filters.month).padStart(2, '0')}`
        : (filters.periodType === 'quarter' ? `${filters.year}-Q${filters.quarter}` : String(filters.year));
      const fileName = data?.fileName || `TimesTravel_BaoCao_${periodTag}.xlsx`;
      triggerXlsxDownload(bytes, fileName);
      ctx.onToast?.(`Đã xuất tệp Excel ${fileName} thành công.`, 'success');
    } catch (err) {
      ctx.onToast?.(`Xuất Excel thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      exporting = false;
      if (!destroyed) render();
    }
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    // Page header
    const header = doc.createElement('div');
    header.className = 'ops-fin-page-head';
    const headLeft = doc.createElement('div');
    const eyebrow = doc.createElement('p');
    eyebrow.className = 'ops-eyebrow';
    eyebrow.textContent = 'TÀI CHÍNH & SẢN LƯỢNG';
    const h1 = doc.createElement('h1');
    h1.className = 'ops-page-title';
    h1.textContent = 'Dashboard BI & Sản lượng Khách sạn';
    const sub = doc.createElement('p');
    sub.className = 'ops-page-sub';
    sub.textContent = 'Tách bạch 3 chỉ số tài chính (Lợi nhuận đơn · Dòng tiền thuần · Lãi gộp kế toán VAT/ADJ) và sản lượng Room night theo tháng lưu trú thực tế.';
    headLeft.append(eyebrow, h1, sub);

    const headActions = doc.createElement('div');
    headActions.className = 'ops-fin-head-actions';
    const exportBtn = doc.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
    exportBtn.setAttribute('data-action', 'export-xlsx');
    exportBtn.disabled = exporting;
    exportBtn.textContent = exporting ? 'Đang tạo tệp .xlsx...' : 'Xuất Excel (.xlsx)';
    exportBtn.addEventListener('click', () => handleExportExcel());

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
    refreshBtn.textContent = 'Làm mới';
    refreshBtn.addEventListener('click', () => loadAll());

    headActions.append(exportBtn, refreshBtn);
    header.append(headLeft, headActions);
    root.appendChild(header);

    // Filter card
    const filterCard = doc.createElement('section');
    filterCard.className = 'ops-card ops-fin-filter-card';
    const fGrid = doc.createElement('div');
    fGrid.className = 'ops-fin-filter-grid';

    // Period Type
    const fPeriod = doc.createElement('div');
    fPeriod.className = 'ops-field';
    const lPeriod = doc.createElement('label');
    lPeriod.className = 'ops-label';
    lPeriod.textContent = 'Kỳ báo cáo';
    const sPeriod = doc.createElement('select');
    sPeriod.className = 'ops-select';
    [
      { v: 'month', t: 'Theo Tháng' },
      { v: 'quarter', t: 'Theo Quý' },
      { v: 'year', t: 'Theo Năm' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.v;
      o.textContent = opt.t;
      if (filters.periodType === opt.v) o.selected = true;
      sPeriod.appendChild(o);
    });
    sPeriod.addEventListener('change', () => {
      filters.periodType = sPeriod.value;
      loadAll();
    });
    fPeriod.append(lPeriod, sPeriod);
    fGrid.appendChild(fPeriod);

    // Year
    const fYear = doc.createElement('div');
    fYear.className = 'ops-field';
    const lYear = doc.createElement('label');
    lYear.className = 'ops-label';
    lYear.textContent = 'Năm';
    const sYear = doc.createElement('select');
    sYear.className = 'ops-select';
    for (let y = currentYear + 1; y >= currentYear - 3; y--) {
      const o = doc.createElement('option');
      o.value = String(y);
      o.textContent = `Năm ${y}`;
      if (Number(filters.year) === y) o.selected = true;
      sYear.appendChild(o);
    }
    sYear.addEventListener('change', () => {
      filters.year = Number(sYear.value) || currentYear;
      loadAll();
    });
    fYear.append(lYear, sYear);
    fGrid.appendChild(fYear);

    // Month or Quarter
    if (filters.periodType === 'month') {
      const fMonth = doc.createElement('div');
      fMonth.className = 'ops-field';
      const lMonth = doc.createElement('label');
      lMonth.className = 'ops-label';
      lMonth.textContent = 'Tháng';
      const sMonth = doc.createElement('select');
      sMonth.className = 'ops-select';
      for (let m = 1; m <= 12; m++) {
        const o = doc.createElement('option');
        o.value = String(m);
        o.textContent = `Tháng ${m}`;
        if (Number(filters.month) === m) o.selected = true;
        sMonth.appendChild(o);
      }
      sMonth.addEventListener('change', () => {
        filters.month = Number(sMonth.value) || 1;
        loadAll();
      });
      fMonth.append(lMonth, sMonth);
      fGrid.appendChild(fMonth);
    } else if (filters.periodType === 'quarter') {
      const fQ = doc.createElement('div');
      fQ.className = 'ops-field';
      const lQ = doc.createElement('label');
      lQ.className = 'ops-label';
      lQ.textContent = 'Quý';
      const sQ = doc.createElement('select');
      sQ.className = 'ops-select';
      [1, 2, 3, 4].forEach((q) => {
        const o = doc.createElement('option');
        o.value = String(q);
        o.textContent = `Quý ${q}`;
        if (Number(filters.quarter) === q) o.selected = true;
        sQ.appendChild(o);
      });
      sQ.addEventListener('change', () => {
        filters.quarter = Number(sQ.value) || 1;
        loadAll();
      });
      fQ.append(lQ, sQ);
      fGrid.appendChild(fQ);
    }

    // Branch filter (RBAC)
    if (canViewAllBranches) {
      const fBranch = doc.createElement('div');
      fBranch.className = 'ops-field';
      const lBranch = doc.createElement('label');
      lBranch.className = 'ops-label';
      lBranch.textContent = 'Chi nhánh';
      const iBranch = doc.createElement('input');
      iBranch.type = 'text';
      iBranch.className = 'ops-input';
      iBranch.placeholder = 'Tất cả chi nhánh';
      iBranch.value = filters.branch;
      iBranch.addEventListener('change', () => {
        filters.branch = iBranch.value.trim();
        loadAll();
      });
      fBranch.append(lBranch, iBranch);
      fGrid.appendChild(fBranch);
    }

    // Sales filter (RBAC)
    if (canFilterSales) {
      const fSales = doc.createElement('div');
      fSales.className = 'ops-field';
      const lSales = doc.createElement('label');
      lSales.className = 'ops-label';
      lSales.textContent = 'Email Sales';
      const iSales = doc.createElement('input');
      iSales.type = 'text';
      iSales.className = 'ops-input';
      iSales.placeholder = 'Tất cả Sales';
      iSales.value = filters.salesEmail;
      iSales.addEventListener('change', () => {
        filters.salesEmail = iSales.value.trim().toLowerCase();
        loadAll();
      });
      fSales.append(lSales, iSales);
      fGrid.appendChild(fSales);
    }

    filterCard.appendChild(fGrid);
    root.appendChild(filterCard);

    // 3 Strictly Separated Financial KPI Blocks
    const metrics = dashboardRes?.metrics || dashboardRes?.summary || dashboardRes || {};
    const totalReceivable = Number(metrics.totalReceivable) || 0;
    const actualReceived = Number(metrics.actualReceived) || 0;
    const remainingReceivable = metrics.remainingReceivable !== undefined
      ? Number(metrics.remainingReceivable) || 0
      : Math.max(0, totalReceivable - actualReceived);
    const totalPayable = Number(metrics.totalPayable) || 0;
    const actualPaid = Number(metrics.actualPaid) || 0;
    const incompleteNetCount = Number(metrics.incompleteNetOrdersCount) || 0;
    const hasOrderProfit = metrics.orderProfitOperational !== undefined && metrics.orderProfitOperational !== null;
    const orderProfitVal = hasOrderProfit ? Number(metrics.orderProfitOperational) : null;
    const hasNetCashFlow = metrics.netCashFlow !== null && (metrics.netCashFlow !== undefined || actor.canViewFinancialColumns !== false);
    const netCashFlow = hasNetCashFlow
      ? (metrics.netCashFlow !== undefined ? Number(metrics.netCashFlow) : (actualReceived - actualPaid))
      : null;
    const vatConfigured = metrics.vatConfigured === true || metrics.vatRuleConfigured === true;
    const accountingGrossProfit = metrics.accountingGrossProfit !== undefined && metrics.accountingGrossProfit !== null
      ? Number(metrics.accountingGrossProfit)
      : null;
    const vatRate = Number(metrics.vatRate) || 0;
    const vatMethod = String(metrics.vatMethod || 'margin_included');
    const vatAmountEstimated = metrics.vatAmountEstimated !== undefined && metrics.vatAmountEstimated !== null
      ? Number(metrics.vatAmountEstimated)
      : null;
    const revenueAdjustments = Number(metrics.revenueAdjustments) || 0;
    const costAdjustments = Number(metrics.costAdjustments) || 0;

    const kpiGrid = doc.createElement('section');
    kpiGrid.className = 'ops-bi-kpi-grid';
    kpiGrid.setAttribute('aria-label', '3 chỉ số tài chính tách biệt');

    // KPI Block 1: Operational Order Profit
    const k1 = doc.createElement('article');
    k1.className = 'ops-card ops-bi-kpi-card is-profit';
    k1.setAttribute('data-kpi-block', 'order-profit');
    const k1Tag = doc.createElement('div');
    k1Tag.className = 'ops-bi-kpi-tag';
    k1Tag.textContent = '1. LỢI NHUẬN ĐƠN (VẬN HÀNH)';
    const k1Val = doc.createElement('div');
    k1Val.className = 'ops-bi-kpi-val';
    k1Val.textContent = hasOrderProfit ? formatVnd(orderProfitVal) : 'Ẩn theo phân quyền';
    const k1Sub = doc.createElement('p');
    k1Sub.className = 'ops-bi-kpi-sub';
    k1Sub.textContent = 'Tổng phải thu − Tổng giá NET (chỉ tính các đơn đã đủ chi phí NET).';
    k1.append(k1Tag, k1Val, k1Sub);

    if (incompleteNetCount > 0) {
      const netWarn = doc.createElement('div');
      netWarn.className = 'ops-bi-inline-warn';
      netWarn.setAttribute('data-missing-net-warning', String(incompleteNetCount));
      netWarn.textContent = `Cảnh báo: Còn ${incompleteNetCount} đơn thiếu giá NET chưa cộng vào lợi nhuận đơn.`;
      k1.appendChild(netWarn);
    }

    const k1Rows = doc.createElement('div');
    k1Rows.className = 'ops-bi-mini-rows';
    [
      ['Tổng phải thu', formatVnd(totalReceivable)],
      ['Còn phải thu', formatVnd(remainingReceivable)],
      ['Tổng phải chi (NCC)', formatVnd(totalPayable)]
    ].forEach(([l, v]) => {
      const r = doc.createElement('div');
      r.className = 'ops-bi-mini-row';
      const s1 = doc.createElement('span');
      s1.textContent = l;
      const s2 = doc.createElement('strong');
      s2.textContent = v;
      r.append(s1, s2);
      k1Rows.appendChild(r);
    });
    k1.appendChild(k1Rows);

    // KPI Block 2: Net Cash Flow
    const k2 = doc.createElement('article');
    k2.className = 'ops-card ops-bi-kpi-card is-cash';
    k2.setAttribute('data-kpi-block', 'net-cash-flow');
    const k2Tag = doc.createElement('div');
    k2Tag.className = 'ops-bi-kpi-tag';
    k2Tag.textContent = '2. DÒNG TIỀN THUẦN (NGÂN QUỸ)';
    const k2Val = doc.createElement('div');
    k2Val.className = `ops-bi-kpi-val ${netCashFlow === null ? '' : (netCashFlow < 0 ? 'is-negative' : 'is-positive')}`.trim();
    k2Val.textContent = netCashFlow === null ? 'Ẩn theo phân quyền' : formatVnd(netCashFlow);
    const k2Sub = doc.createElement('p');
    k2Sub.className = 'ops-bi-kpi-sub';
    k2Sub.textContent = 'Thực thu − Thực chi (phản ánh tiền thực tế vào/ra tài khoản & quỹ).';
    const k2Rows = doc.createElement('div');
    k2Rows.className = 'ops-bi-mini-rows';
    [
      ['Thực thu', formatVnd(actualReceived)],
      ['Thực chi', formatVnd(actualPaid)]
    ].forEach(([l, v]) => {
      const r = doc.createElement('div');
      r.className = 'ops-bi-mini-row';
      const s1 = doc.createElement('span');
      s1.textContent = l;
      const s2 = doc.createElement('strong');
      s2.textContent = v;
      r.append(s1, s2);
      k2Rows.appendChild(r);
    });
    k2.append(k2Tag, k2Val, k2Sub, k2Rows);

    // KPI Block 3: Accounting Gross Profit (VAT & ADJ)
    const k3 = doc.createElement('article');
    k3.className = 'ops-card ops-bi-kpi-card is-vat';
    k3.setAttribute('data-kpi-block', 'accounting-gross-profit');
    const k3Tag = doc.createElement('div');
    k3Tag.className = 'ops-bi-kpi-tag';
    k3Tag.textContent = '3. LÃI GỘP KẾ TOÁN (VAT & ADJ)';
    k3.appendChild(k3Tag);

    if (!vatConfigured || accountingGrossProfit === null) {
      const pendingVal = doc.createElement('div');
      pendingVal.className = 'ops-bi-kpi-pending';
      pendingVal.setAttribute('data-vat-pending', 'true');
      pendingVal.textContent = 'Chờ Kế toán chốt quy tắc VAT';
      const k3Sub = doc.createElement('p');
      k3Sub.className = 'ops-bi-kpi-sub';
      k3Sub.textContent = 'Chỉ số Lãi gộp kế toán chỉ được tính sau khi Kế toán xác nhận thuế suất và phương pháp tính VAT.';
      k3.append(pendingVal, k3Sub);
      if (canOpenSettings) {
        const cfgLink = doc.createElement('button');
        cfgLink.type = 'button';
        cfgLink.className = 'ops-btn ops-btn-outline ops-btn-sm';
        cfgLink.textContent = 'Cấu hình quy tắc VAT';
        cfgLink.addEventListener('click', () => ctx.navigate?.('go-live', {}));
        k3.appendChild(cfgLink);
      }
    } else {
      const k3Val = doc.createElement('div');
      k3Val.className = 'ops-bi-kpi-val';
      k3Val.textContent = formatVnd(accountingGrossProfit);
      const k3Sub = doc.createElement('p');
      k3Sub.className = 'ops-bi-kpi-sub';
      k3Sub.textContent = `${VAT_METHOD_LABELS[vatMethod] || vatMethod} · Thuế suất ${(vatRate * 100).toFixed(vatRate * 100 % 1 === 0 ? 0 : 1)}%.`;
      const k3Rows = doc.createElement('div');
      k3Rows.className = 'ops-bi-mini-rows';
      [
        ['Thuế VAT ước tính', vatAmountEstimated !== null ? formatVnd(vatAmountEstimated) : '0đ'],
        ['Điều chỉnh Doanh thu (ADJ)', formatVnd(revenueAdjustments)],
        ['Điều chỉnh Chi phí (ADJ)', formatVnd(costAdjustments)]
      ].forEach(([l, v]) => {
        const r = doc.createElement('div');
        r.className = 'ops-bi-mini-row';
        const s1 = doc.createElement('span');
        s1.textContent = l;
        const s2 = doc.createElement('strong');
        s2.textContent = v;
        r.append(s1, s2);
        k3Rows.appendChild(r);
      });
      k3.append(k3Val, k3Sub, k3Rows);
    }

    kpiGrid.append(k1, k2, k3);
    root.appendChild(kpiGrid);

    // Optional Alerts / Expense Categories block if returned by API
    const rawAlerts = dashboardRes?.alerts;
    const alerts = [];
    if (Array.isArray(rawAlerts)) {
      alerts.push(...rawAlerts);
    } else if (rawAlerts && typeof rawAlerts === 'object') {
      if (Number(rawAlerts.incompleteNetOrdersCount) > 0) {
        alerts.push({
          severity: 'warn',
          message: `Còn ${rawAlerts.incompleteNetOrdersCount} đơn chưa đủ giá NET (${(rawAlerts.missingNetOrders || []).slice(0, 5).map((o) => o.orderCode).filter(Boolean).join(', ') || 'kiểm tra chi tiết đơn'}).`
        });
      }
      if (Number(rawAlerts.debtWarningOrdersCount) > 0) {
        alerts.push({
          severity: 'high',
          message: `Cảnh báo công nợ quá hạn / vượt ngưỡng: ${rawAlerts.debtWarningOrdersCount} đơn (${(rawAlerts.debtWarningOrders || []).slice(0, 5).map((o) => `${o.orderCode}: ${formatVnd(o.remainingReceivable)}`).join('; ')}).`
        });
      }
      if (Number(rawAlerts.unresolvedLoyaltyOrdersCount) > 0) {
        alerts.push({
          severity: 'warn',
          message: `Còn ${rawAlerts.unresolvedLoyaltyOrdersCount} đơn có trạng thái điểm thưởng CTV chờ xử lý / ân hạn 24h.`
        });
      }
    }
    const expList = Array.isArray(dashboardRes?.expenseBreakdown)
      ? dashboardRes.expenseBreakdown
      : (Array.isArray(dashboardRes?.byExpenseCategory) ? dashboardRes.byExpenseCategory : []);

    if (alerts.length > 0 || expList.length > 0) {
      const midGrid = doc.createElement('div');
      midGrid.className = 'ops-bi-secondary-grid';

      if (alerts.length > 0) {
        const alertCard = doc.createElement('section');
        alertCard.className = 'ops-card';
        const aTitle = doc.createElement('h2');
        aTitle.className = 'ops-section-title';
        aTitle.textContent = 'Cảnh báo công nợ & vận hành';
        const ul = doc.createElement('ul');
        ul.className = 'ops-bi-alert-list';
        for (const al of alerts) {
          const li = doc.createElement('li');
          li.className = `ops-bi-alert-item is-${String(al?.severity || 'warn').toLowerCase()}`;
          li.textContent = typeof al === 'string' ? al : (al.message || al.label || JSON.stringify(al));
          ul.appendChild(li);
        }
        alertCard.append(aTitle, ul);
        midGrid.appendChild(alertCard);
      }

      if (expList.length > 0) {
        const expCard = doc.createElement('section');
        expCard.className = 'ops-card';
        const eTitle = doc.createElement('h2');
        eTitle.className = 'ops-section-title';
        eTitle.textContent = 'Cơ cấu danh mục chi phí';
        const eRows = doc.createElement('div');
        eRows.className = 'ops-bi-mini-rows ops-bi-exp-rows';
        for (const item of expList) {
          const r = doc.createElement('div');
          r.className = 'ops-bi-mini-row';
          const s1 = doc.createElement('span');
          s1.textContent = String(item.category || item.name || 'Khác');
          const s2 = doc.createElement('strong');
          s2.textContent = formatVnd(item.totalAmount ?? item.amount ?? item.total ?? 0);
          r.append(s1, s2);
          eRows.appendChild(r);
        }
        expCard.append(eTitle, eRows);
        midGrid.appendChild(expCard);
      }

      root.appendChild(midGrid);
    }

    // Hotel Room-Nights Monthly Production Table
    const rnCard = doc.createElement('section');
    rnCard.className = 'ops-card ops-bi-rn-card';
    const rnHead = doc.createElement('div');
    rnHead.className = 'ops-bi-rn-head';
    const rnTitleWrap = doc.createElement('div');
    const rnTitle = doc.createElement('h2');
    rnTitle.className = 'ops-section-title';
    rnTitle.textContent = 'Sản lượng Khách sạn (Room night theo tháng lưu trú thực tế)';
    const rnSub = doc.createElement('p');
    rnSub.className = 'ops-help';
    rnSub.textContent = 'Các booking lưu trú vắt qua 2 tháng được tách chính xác số đêm phòng về đúng từng tháng lịch.';
    rnTitleWrap.append(rnTitle, rnSub);
    rnHead.appendChild(rnTitleWrap);
    rnCard.appendChild(rnHead);

    const rnRows = Array.isArray(roomNightsRes?.rows) ? roomNightsRes.rows : [];
    const rnMonths = Array.isArray(roomNightsRes?.months) ? roomNightsRes.months : [];
    const rnTotals = roomNightsRes?.monthTotals && typeof roomNightsRes.monthTotals === 'object'
      ? roomNightsRes.monthTotals
      : {};

    if (!rnRows.length || !rnMonths.length) {
      const empty = doc.createElement('div');
      empty.className = 'ops-fin-empty';
      empty.textContent = 'Chưa có dữ liệu Room night khách sạn trong kỳ đã chọn.';
      rnCard.appendChild(empty);
    } else {
      const tblWrap = doc.createElement('div');
      tblWrap.className = 'ops-fin-table-wrap';
      const tbl = doc.createElement('table');
      tbl.className = 'ops-fin-table ops-bi-rn-table';

      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      const thSup = doc.createElement('th');
      thSup.className = 'is-sticky-col';
      thSup.textContent = 'Khách sạn / NCC';
      hr.appendChild(thSup);
      for (const ym of rnMonths) {
        const th = doc.createElement('th');
        th.className = 'is-num';
        th.textContent = formatMonthLabel(ym);
        th.title = ym;
        hr.appendChild(th);
      }
      const thTot = doc.createElement('th');
      thTot.className = 'is-num';
      thTot.textContent = 'Tổng RN';
      hr.appendChild(thTot);
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      let grandTotal = 0;
      for (const row of rnRows) {
        const tr = doc.createElement('tr');
        const tdName = doc.createElement('td');
        tdName.className = 'is-sticky-col';
        const nm = doc.createElement('div');
        nm.className = 'ops-bi-sup-name';
        nm.textContent = row.supplierName || row.supplierCode || 'Khách sạn';
        const cd = doc.createElement('div');
        cd.className = 'ops-comm-cell-sub';
        cd.textContent = row.supplierCode || '';
        tdName.append(nm, cd);
        tr.appendChild(tdName);

        const byMonth = row.byMonth && typeof row.byMonth === 'object' ? row.byMonth : {};
        for (const ym of rnMonths) {
          const td = doc.createElement('td');
          td.className = 'is-num';
          const v = Number(byMonth[ym]) || 0;
          td.textContent = v > 0 ? String(v) : '—';
          tr.appendChild(td);
        }

        const rowTot = Number(row.totalRoomNights) || 0;
        grandTotal += rowTot;
        const tdTot = doc.createElement('td');
        tdTot.className = 'is-num ops-bi-rn-total';
        tdTot.textContent = String(rowTot);
        tr.appendChild(tdTot);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);

      const tfoot = doc.createElement('tfoot');
      const fr = doc.createElement('tr');
      const ftLbl = doc.createElement('th');
      ftLbl.className = 'is-sticky-col';
      ftLbl.textContent = `Tổng cộng (${rnRows.length} khách sạn)`;
      fr.appendChild(ftLbl);
      for (const ym of rnMonths) {
        const td = doc.createElement('th');
        td.className = 'is-num';
        td.textContent = String(Number(rnTotals[ym]) || 0);
        fr.appendChild(td);
      }
      const ftGrand = doc.createElement('th');
      ftGrand.className = 'is-num ops-bi-rn-total';
      ftGrand.textContent = String(grandTotal);
      fr.appendChild(ftGrand);
      tfoot.appendChild(fr);
      tbl.appendChild(tfoot);

      tblWrap.appendChild(tbl);
      rnCard.appendChild(tblWrap);
    }

    root.appendChild(rnCard);
  }

  await loadAll();

  return () => {
    destroyed = true;
  };
}
