/**
 * Times Travel CTV v6.8.4 — 4-Mockup Workspace Dashboard (Sales & Manager/Admin/Accountant)
 * Export: renderOpsDashboardView(hostEl, ctx, params = {})
 * - Styling: Warm white (#FAF8F5), Inter system stack (0 CDN), terracotta accent (#C86D51),
 *   dark charcoal hero card (#1E242B) for Manager Order Profit, inline <svg> trend arrows (0 Emoji/Dingbats)
 * - Sales view: Viec can lam (clickable -> orders), KET QUA CUA TOI (Hom nay/Thang nay/Chon ky),
 *   Hang doanh thu cua toi (#X / N trong chi nhanh — zero sibling data), Theo doi thanh toan, Lich & hoa hong
 * - Manager view: Dark hero Lai don hang (fail-closed complete NET + chua tru CP van hanh),
 *   4 Finance Groups (Tren don, Dong tien & cong no, Chi phi van hanh 4 nhom + chot ky, Doi soat & Excel),
 *   Lai theo chi nhanh (VPDN/VPPT/VPHN/ONLINE), Diem can xu ly,
 *   2 compact 3-row vertically scrollable tables: Nhan vien tieu bieu (% dat KPI default / Lai / So don)
 *   & Khach hang tieu bieu (KHxxxx/CTVxxxx, phone hidden), plus Room-Nights & Zero-CDN .xlsx export
 */
import { buildOpsWorkbookXlsx, triggerXlsxDownload } from '../../utils/OpsXlsxBuilder.js';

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

export async function renderOpsDashboardView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const canViewAllBranches = actor.canViewAllBranches === true || actor.isSuperAdmin === true || actor.isAccountant === true;
  const isManagerRole = Boolean(actor.isSuperAdmin || actor.isManager || actor.isAccountant);

  const state = {
    mode: params.mode || 'this_month',
    fromIso: params.fromIso || monthStartLocalIso(),
    toIso: params.toIso || todayLocalIso(),
    branch: params.branch || (canViewAllBranches ? '' : (actor.branchCode || '')),
    staffSort: 'kpi',
    showRoomNights: false
  };

  let destroyed = false;
  let dashData = null;
  let roomNightsData = null;
  let exporting = false;
  let loadError = '';
  let selectedStaff = null;

  hostEl.innerHTML = '';
  const root = doc.createElement('div');
  root.className = 'ops-dash-page';
  root.setAttribute('data-ops-view', 'dashboard');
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

  async function loadAll() {
    if (destroyed) return;
    loadError = '';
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
    const box = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải Dashboard: ${loadError}`);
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
      const ym = String(dashData?.ym || todayLocalIso().slice(0, 7));
      const parts = ym.split('-');
      const payload = {
        periodType: 'month',
        year: Number(parts[0]) || new Date().getFullYear(),
        month: Number(parts[1]) || (new Date().getMonth() + 1)
      };
      if (state.branch && canViewAllBranches) payload.branch = state.branch;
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
      const bytes = buildOpsWorkbookXlsx({
        sheets: Array.isArray(data?.sheets) ? data.sheets : [],
        canViewFinancialColumns,
        canViewNet,
        canViewCommission
      });
      const fileName = data?.fileName || `TimesTravel_BaoCao_${ym}.xlsx`;
      triggerXlsxDownload(bytes, fileName);
      ctx.onToast?.(`Đã xuất tệp Excel ${fileName} thành công.`, 'success');
    } catch (err) {
      ctx.onToast?.(`Xuất Excel thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      exporting = false;
      if (!destroyed) render();
    }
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
      const inpFrom = doc.createElement('input');
      inpFrom.type = 'date';
      inpFrom.className = 'ops-input ops-dash-date-input';
      inpFrom.value = state.fromIso;
      inpFrom.setAttribute('aria-label', 'Từ ngày');
      inpFrom.addEventListener('change', () => { state.fromIso = inpFrom.value; });

      const sep = el(doc, 'span', 'ops-dash-date-sep', 'đến');

      const inpTo = doc.createElement('input');
      inpTo.type = 'date';
      inpTo.className = 'ops-input ops-dash-date-input';
      inpTo.value = state.toIso;
      inpTo.setAttribute('aria-label', 'Đến ngày');
      inpTo.addEventListener('change', () => { state.toIso = inpTo.value; });

      const applyBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', 'Áp dụng');
      applyBtn.type = 'button';
      applyBtn.addEventListener('click', () => {
        if (!state.fromIso || !state.toIso) {
          ctx.onToast?.('Vui lòng chọn đủ ngày bắt đầu và kết thúc.', 'error');
          return;
        }
        loadAll();
      });

      rangeBox.append(inpFrom, sep, inpTo, applyBtn);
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
    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadAll());
    headRight.append(addBtn, refreshBtn);

    header.append(headLeft, headRight);
    root.appendChild(header);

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
        status: 'confirmed'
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
      card.addEventListener('click', () => ctx.navigate?.('orders', { status: item.status }));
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
    commBtn.addEventListener('click', () => ctx.navigate?.('finance', { subTab: 'commissions' }));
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

    const expBtn = el(doc, 'button', 'ops-btn ops-dash-btn-terracotta ops-btn-sm', exporting ? 'Đang xuất...' : 'Xuất Excel (.xlsx)');
    expBtn.type = 'button';
    expBtn.setAttribute('data-action', 'export-xlsx');
    expBtn.disabled = exporting;
    expBtn.addEventListener('click', () => handleExportExcel());

    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadAll());

    headRight.append(expBtn, refreshBtn);
    header.append(headLeft, headRight);
    root.appendChild(header);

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
      btn.append(
        el(doc, 'span', 'ops-dash-att-lbl', item.label || ''),
        el(doc, 'strong', 'ops-dash-att-count', String(Number(item.count) || 0))
      );
      btn.addEventListener('click', () => {
        ctx.navigate?.(item.targetRoute || 'orders', item.filterParams || {});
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

  function render() {
    if (destroyed) return;
    root.innerHTML = '';
    if (dashData?.viewMode === 'sales') {
      renderSalesDashboard();
    } else {
      renderManagerDashboard();
    }
  }

  await loadAll();

  return () => {
    destroyed = true;
  };
}
