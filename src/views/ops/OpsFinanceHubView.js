/**
 * Times Travel CTV v6.8.5 — Finance Hub Overview (Mẫu 1 — Tổng quan Tài chính)
 * File: src/views/ops/OpsFinanceHubView.js
 * Exports:
 *   - mountOpsFinanceHubView(host, ctx = {}, params = {})
 *   - renderOpsFinanceHubView (alias)
 * Design contract (Issue #6, Mockup Image 1):
 *   - Warm white surface, dark navy "VIỆC CỦA TÔI" hero card showing pending tasks from
 *     opsClient.getFinanceHubSummary():
 *       1) Đơn chờ kiểm lại (Cần sửa)
 *       2) Phiếu thu chờ (PTC)
 *       3) Tiền chưa phân bổ (GD)
 *       4) Hàng chờ đối soát
 *       5) Yêu cầu VAT
 *       6) Duyệt hoa hồng
 *   - Below "VIỆC CỦA TÔI", renders ONLY the 5 approved sections:
 *       Thu/Chi, Công nợ, Hóa đơn, Hoa hồng, Báo cáo
 *     (NEVER adds KPI Targets or Settings/Go-Live here — those live in topbar Quản lý menu.)
 *   - Clicking any item opens the corresponding sub-screen smoothly with a back bar
 *     ("Quay lại Tổng quan Tài chính") or delegates via ctx.onNavigate if requested.
 *   - On Pilot env for SuperAdmin or Strict Accountant, renders compact
 *     "Nạp dữ liệu mẫu Thẻ 14 (14 kịch bản)" calling opsClient.seedPilotThe14().
 *   - Zero Emoji/Dingbats Unicode (pure inline SVG), Zero external CDN.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function createHubIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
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

  if (kind === 'thuchi') {
    addPath('M3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 13.5v-7z');
    addPath('M3 8.5h14M13 12h1.5');
  } else if (kind === 'reports') {
    addPath('M4 16V10M8.5 16V6M13 16V8.5M16.5 16V4.5M3 16h14');
  } else if (kind === 'chevron') {
    addPath('M7.5 5l5 5-5 5');
  } else if (kind === 'back') {
    addPath('M12.5 5l-5 5 5 5');
  } else if (kind === 'refresh') {
    addPath('M16 10a6 6 0 1 1-1.5-4');
    addPath('M16 4v3.5h-3.5');
  } else if (kind === 'seed') {
    addPath('M10 3v14M3 10h14');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  }
  return svg;
}

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaReadOnly === true) return false;
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true) return false;
  return actor.canMutateFinanceVouchers === true && actor.isStrictAccountant === true;
}

function normalizeSectionKey(raw) {
  const k = String(raw || '').trim().toLowerCase();
  if (!k || k === 'hub' || k === 'overview' || k === 'home' || k === 'finance') return 'hub';
  if (k === 'thuchi' || k === 'vouchers' || k === 'reconcile' || k === 'cashflow' || k === 'ptc' || k === 'gd' || k === 'cq') return 'thuchi';
  if (k === 'congno' || k === 'debt' || k === 'debts' || k === 'receivable' || k === 'payable') return 'congno';
  if (k === 'invoices' || k === 'vat' || k === 'hoadon') return 'invoices';
  if (k === 'commissions' || k === 'hoahong' || k === 'commission') return 'commissions';
  if (k === 'reports' || k === 'baocao' || k === 'report') return 'reports';
  return 'hub';
}

function normalizeHubSummary(res = {}) {
  const s = (res && typeof res === 'object') ? (res.summary || res.data || res) : {};
  const counts = (s.counts && typeof s.counts === 'object') ? s.counts : s;

  const recheckOrdersCount = Math.max(0, Number(
    counts.recheckCommentsCount
    ?? counts.recheckOrdersCount
    ?? counts.editRequestsPendingCount
    ?? counts.needFixOrdersCount
    ?? counts.ordersPendingRecheck
    ?? 0
  ) || 0);
  const pendingReceiptsCount = Math.max(0, Number(
    counts.pendingReceiptsCount
    ?? counts.ptcCount
    ?? counts.pendingPtcCount
    ?? 0
  ) || 0);
  const unallocatedTxCount = Math.max(0, Number(
    counts.unallocatedTxCount
    ?? counts.unallocatedGdCount
    ?? counts.unallocatedCount
    ?? 0
  ) || 0);
  const unallocatedAmount = Math.max(0, Number(
    s.unallocatedAmount
    ?? counts.unallocatedAmount
    ?? 0
  ) || 0);
  const reviewQueueCount = Math.max(0, Number(
    counts.reviewQueueCount
    ?? counts.reconcileReviewCount
    ?? counts.ambiguousQueueCount
    ?? 0
  ) || 0);
  const pendingVatCount = Math.max(0, Number(
    counts.pendingVatCount
    ?? counts.vatPendingCount
    ?? counts.invoicePendingCount
    ?? 0
  ) || 0);
  const pendingCommissionCount = Math.max(0, Number(
    counts.pendingCommissionCount
    ?? counts.commissionPendingCount
    ?? counts.commissionsPendingCount
    ?? 0
  ) || 0);
  const overdueDebtCount = Math.max(0, Number(
    counts.overdueDebtCount
    ?? counts.overduePayablesCount
    ?? counts.debtOverdueCount
    ?? 0
  ) || 0);
  const customerRefundOrdersCount = Math.max(0, Number(
    counts.pendingRefundOrdersCount
    ?? counts.customerRefundOrdersCount
    ?? counts.refundRequiredCount
    ?? 0
  ) || 0);

  const computedTotal = recheckOrdersCount
    + pendingReceiptsCount
    + unallocatedTxCount
    + reviewQueueCount
    + pendingVatCount
    + pendingCommissionCount
    + customerRefundOrdersCount;

  const rawTotal = s.totalMyTasks ?? counts.totalMyTasks ?? s.totalPendingTasks ?? counts.totalPendingTasks;
  const totalPendingTasks = Number.isFinite(Number(rawTotal))
    ? Math.max(0, Number(rawTotal))
    : computedTotal;

  return {
    totalPendingTasks,
    recheckOrdersCount,
    pendingReceiptsCount,
    unallocatedTxCount,
    unallocatedAmount,
    reviewQueueCount,
    pendingVatCount,
    pendingCommissionCount,
    overdueDebtCount,
    customerRefundOrdersCount
  };
}

const SECTION_META = Object.freeze({
  thuchi: { label: 'Thu/Chi', route: 'reconcile', mode: 'thuchi' },
  congno: { label: 'Công nợ', route: 'reconcile', mode: 'congno' },
  invoices: { label: 'Hóa đơn (VAT)', route: 'invoices', mode: 'invoices' },
  commissions: { label: 'Hoa hồng', route: 'commissions', mode: 'commissions' },
  reports: { label: 'Báo cáo', route: 'reports', mode: 'reports' }
});

/**
 * Mount Finance Hub Overview (Mẫu 1) and coordinate navigation across the 5 approved sub-screens.
 * @param {HTMLElement} host
 * @param {object} ctx
 * @param {object} params
 * @returns {Promise<Function>} cleanup function
 */
export async function mountOpsFinanceHubView(host, ctx = {}, params = {}) {
  const doc = ctx.doc || host?.ownerDocument || globalThis.document;
  const actor = ctx.actor || {};
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};

  const activeEnv = String(ctx.bootstrap?.config?.activeDataEnv || 'pilot').trim().toLowerCase();
  const isPersonaReadOnly = Boolean(actor.pilotPersonaActive || actor.isPersonaReadOnly === true);
  const canSeedPilot = activeEnv === 'pilot' && !isPersonaReadOnly && Boolean(actor.isSuperAdmin || actor.isStrictAccountant);
  const canMutate = canActorMutateFinanceVouchers(actor);

  let destroyed = false;
  let activeSection = normalizeSectionKey(params?.section || params?.subTab || 'hub');
  let activeSubParams = params && typeof params === 'object' ? { ...params } : {};
  let childCleanup = null;
  let renderSeq = 0;

  let loadingSummary = true;
  let summaryError = '';
  let summary = normalizeHubSummary({});
  let tasksExpanded = false;
  let seeding = false;

  host.innerHTML = '';
  const root = el(doc, 'div', 'ops-fin-hub-page');
  root.setAttribute('data-ops-finance-hub', 'v685');
  host.appendChild(root);

  function runChildCleanup() {
    if (typeof childCleanup === 'function') {
      try { childCleanup(); } catch (_) {}
    } else if (childCleanup && typeof childCleanup.destroy === 'function') {
      try { childCleanup.destroy(); } catch (_) {}
    }
    childCleanup = null;
  }

  async function loadSummary() {
    if (destroyed) return;
    loadingSummary = true;
    summaryError = '';
    if (activeSection === 'hub') renderHub();

    try {
      if (ctx.client && typeof ctx.client.getFinanceHubSummary === 'function') {
        const res = await ctx.client.getFinanceHubSummary({});
        if (destroyed) return;
        summary = normalizeHubSummary(res);
      } else {
        summary = normalizeHubSummary({});
      }
    } catch (err) {
      if (destroyed) return;
      summaryError = err?.message || 'Chưa tải được tổng hợp việc chờ xử lý';
    } finally {
      loadingSummary = false;
      if (!destroyed && activeSection === 'hub') renderHub();
    }
  }

  async function handleSeedPilotThe14() {
    if (!canSeedPilot || seeding) return;
    if (!ctx.client || typeof ctx.client.seedPilotThe14 !== 'function') {
      toast('Chưa kết nối API nạp dữ liệu mẫu Thẻ 14.', 'error');
      return;
    }
    seeding = true;
    renderHub();
    try {
      const res = await ctx.client.seedPilotThe14({});
      if (destroyed) return;
      const countMsg = res?.seededScenariosCount || res?.scenariosCount || 14;
      toast(`Đã nạp thành công dữ liệu mẫu Thẻ 14 (${countMsg} kịch bản Pilot).`, 'success');
      await loadSummary();
    } catch (err) {
      if (destroyed) return;
      toast(`Nạp dữ liệu mẫu Thẻ 14 thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      seeding = false;
      if (!destroyed && activeSection === 'hub') renderHub();
    }
  }

  function openSection(sectionKey, extraParams = {}) {
    const target = normalizeSectionKey(sectionKey);
    if (params?.delegateNavigation === true && typeof ctx.onNavigate === 'function') {
      const meta = SECTION_META[target];
      ctx.onNavigate(meta ? meta.route : 'finance', {
        ...extraParams,
        section: target,
        subTab: target,
        mode: meta ? meta.mode : undefined
      });
      return;
    }
    activeSection = target;
    activeSubParams = { ...extraParams, section: target };
    if (target === 'hub') {
      runChildCleanup();
      renderHub();
      loadSummary();
    } else {
      mountSubSection(target, activeSubParams);
    }
  }

  async function mountSubSection(sectionKey, subParams = {}) {
    const seq = ++renderSeq;
    runChildCleanup();
    root.innerHTML = '';

    const meta = SECTION_META[sectionKey] || { label: 'Tài chính', mode: 'thuchi' };

    // Top breadcrumb + back bar matching Mẫu 2..Mẫu 6
    const crumbBar = el(doc, 'div', 'ops-fin-crumb-bar');
    const backBtn = el(doc, 'button', 'ops-fin-crumb-back');
    backBtn.type = 'button';
    backBtn.setAttribute('data-action', 'back-to-finance-hub');
    backBtn.append(createHubIconSvg(doc, 'back'), el(doc, 'span', '', 'Quay lại Tổng quan Tài chính'));
    backBtn.addEventListener('click', () => openSection('hub', {}));

    const trail = el(doc, 'div', 'ops-fin-crumb-trail');
    const trailRoot = el(doc, 'button', 'ops-fin-crumb-root', 'TÀI CHÍNH');
    trailRoot.type = 'button';
    trailRoot.addEventListener('click', () => openSection('hub', {}));
    const sep = createHubIconSvg(doc, 'chevron');
    sep.setAttribute('class', 'ops-fin-crumb-sep');
    const trailCur = el(doc, 'span', 'ops-fin-crumb-cur', meta.label);
    trail.append(trailRoot, sep, trailCur);

    crumbBar.append(trail, backBtn);
    root.appendChild(crumbBar);

    const subHost = el(doc, 'div', 'ops-fin-subscreen-host');
    subHost.innerHTML = '<div class="ops-loading-box">Đang tải màn hình tài chính...</div>';
    root.appendChild(subHost);

    const childCtx = {
      ...ctx,
      onBackToFinanceHub: () => openSection('hub', {}),
      onOpenFinanceSection: (sec, p = {}) => openSection(sec, p)
    };

    try {
      let maybeCleanup = null;
      if (sectionKey === 'thuchi' || sectionKey === 'congno') {
        const mod = await import('./OpsReconcileView.js');
        if (destroyed || seq !== renderSeq) return;
        maybeCleanup = await mod.renderOpsReconcileView(subHost, childCtx, {
          ...subParams,
          mode: sectionKey === 'congno' ? 'congno' : 'thuchi'
        });
      } else if (sectionKey === 'invoices') {
        const mod = await import('./OpsInvoiceView.js');
        if (destroyed || seq !== renderSeq) return;
        maybeCleanup = await mod.renderOpsInvoiceView(subHost, childCtx, subParams);
      } else if (sectionKey === 'commissions') {
        const mod = await import('./OpsCommissionView.js');
        if (destroyed || seq !== renderSeq) return;
        maybeCleanup = await mod.renderOpsCommissionView(subHost, childCtx, subParams);
      } else if (sectionKey === 'reports') {
        const mod = await import('./OpsDashboardView.js');
        if (destroyed || seq !== renderSeq) return;
        const reportFn = typeof mod.renderOpsFinanceReportView === 'function'
          ? mod.renderOpsFinanceReportView
          : (typeof mod.renderOpsFinanceDashboardView === 'function'
              ? mod.renderOpsFinanceDashboardView
              : mod.renderOpsDashboardView);
        if (typeof reportFn === 'function') {
          maybeCleanup = await reportFn(subHost, childCtx, {
            ...subParams,
            mode: 'finance_report',
            view: 'reports'
          });
        }
      }
      if (destroyed || seq !== renderSeq) {
        if (typeof maybeCleanup === 'function') {
          try { maybeCleanup(); } catch (_) {}
        }
        return;
      }
      childCleanup = maybeCleanup;
    } catch (err) {
      if (destroyed || seq !== renderSeq) return;
      subHost.innerHTML = '';
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể mở mục ${meta.label}: ${err?.message || 'Lỗi tải dữ liệu'}`);
      subHost.appendChild(errBox);
    }
  }

  function renderHub() {
    if (destroyed) return;
    root.innerHTML = '';

    // 1. Top Header (Mẫu 1)
    const head = el(doc, 'div', 'ops-fin-m1-head');
    const headLeft = el(doc, 'div', 'ops-fin-m1-head-left');
    headLeft.append(
      el(doc, 'p', 'ops-fin-m1-eyebrow', 'TÀI CHÍNH'),
      el(doc, 'h1', 'ops-fin-m1-title', 'Tài chính'),
      el(doc, 'p', 'ops-fin-m1-sub', 'Các mục hiển thị theo quyền của tài khoản')
    );

    const headRight = el(doc, 'div', 'ops-fin-m1-head-actions');
    if (canSeedPilot) {
      const seedBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm ops-fin-seed-btn');
      seedBtn.type = 'button';
      seedBtn.disabled = seeding;
      seedBtn.setAttribute('data-action', 'seed-pilot-the14');
      seedBtn.append(
        createHubIconSvg(doc, 'seed'),
        el(doc, 'span', '', seeding ? 'Đang nạp 14 kịch bản...' : 'Nạp dữ liệu mẫu Thẻ 14 (14 kịch bản)')
      );
      seedBtn.addEventListener('click', () => handleSeedPilotThe14());
      headRight.appendChild(seedBtn);
    }

    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm');
    refreshBtn.type = 'button';
    refreshBtn.disabled = loadingSummary;
    refreshBtn.setAttribute('aria-label', 'Làm mới tổng quan Tài chính');
    refreshBtn.append(createHubIconSvg(doc, 'refresh'), el(doc, 'span', '', 'Làm mới'));
    refreshBtn.addEventListener('click', () => loadSummary());
    headRight.appendChild(refreshBtn);

    head.append(headLeft, headRight);
    root.appendChild(head);

    if (!canMutate) {
      const roBadge = el(doc, 'div', 'ops-fin-readonly-strip');
      roBadge.setAttribute('data-readonly-finance', 'true');
      roBadge.append(
        createHubIconSvg(doc, 'lock'),
        el(
          doc,
          'span',
          '',
          isPersonaReadOnly
            ? 'Chế độ Chỉ xem — Đang xem thử vai Persona (chỉ Kế toán thực được lập/điều chỉnh phiếu)'
            : 'Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu)'
        )
      );
      root.appendChild(roBadge);
    }

    // 2. Dark Navy Hero Card: VIỆC CỦA TÔI (Mẫu 1)
    const hero = el(doc, 'section', 'ops-fin-m1-hero');
    hero.setAttribute('data-finance-hero', 'my-tasks');

    const heroTop = el(doc, 'div', 'ops-fin-m1-hero-row');
    const heroLeft = el(doc, 'div', 'ops-fin-m1-hero-left');
    heroLeft.append(
      el(doc, 'div', 'ops-fin-m1-hero-kicker', 'VIỆC CỦA TÔI'),
      el(
        doc,
        'div',
        'ops-fin-m1-hero-count',
        loadingSummary ? 'Đang tổng hợp...' : `${summary.totalPendingTasks} việc cần xử lý`
      )
    );

    const openTasksBtn = el(doc, 'button', 'ops-fin-m1-hero-cta', tasksExpanded ? 'Thu gọn danh sách' : 'Mở danh sách');
    openTasksBtn.type = 'button';
    openTasksBtn.setAttribute('data-action', 'toggle-my-tasks');
    openTasksBtn.addEventListener('click', () => {
      tasksExpanded = !tasksExpanded;
      renderHub();
    });

    heroTop.append(heroLeft, openTasksBtn);
    hero.appendChild(heroTop);

    // Compact summary pills inside hero OR expanded breakdown checklist
    const taskBreakdown = [
      {
        key: 'recheck',
        label: 'Đơn chờ kiểm lại (Cần sửa)',
        count: summary.recheckOrdersCount,
        onClick: () => {
          if (typeof ctx.navigate === 'function') {
            ctx.navigate('orders', { needFixOnly: true });
          } else if (typeof ctx.onNavigate === 'function') {
            ctx.onNavigate('orders', { needFixOnly: true });
          }
        }
      },
      {
        key: 'ptc',
        label: 'Phiếu thu chờ (PTC)',
        count: summary.pendingReceiptsCount,
        onClick: () => openSection('thuchi', { tab: 'PTC' })
      },
      {
        key: 'gd',
        label: 'Tiền chưa phân bổ (GD)',
        count: summary.unallocatedTxCount,
        meta: summary.unallocatedAmount > 0 ? formatVnd(summary.unallocatedAmount) : '',
        onClick: () => openSection('thuchi', { tab: 'UNALLOCATED' })
      },
      {
        key: 'review_queue',
        label: 'Hàng chờ đối soát',
        count: summary.reviewQueueCount,
        onClick: () => openSection('thuchi', { tab: 'REVIEW_QUEUE' })
      },
      {
        key: 'vat',
        label: 'Yêu cầu VAT',
        count: summary.pendingVatCount,
        onClick: () => openSection('invoices', {})
      },
      {
        key: 'commission',
        label: 'Duyệt hoa hồng',
        count: summary.pendingCommissionCount,
        onClick: () => openSection('commissions', { tab: 'pending' })
      }
    ];

    if (tasksExpanded) {
      const taskList = el(doc, 'div', 'ops-fin-m1-task-list');
      for (const item of taskBreakdown) {
        const row = el(doc, 'button', 'ops-fin-m1-task-row');
        row.type = 'button';
        row.setAttribute('data-hub-task', item.key);
        const leftTxt = el(doc, 'span', 'ops-fin-m1-task-lbl', item.label);
        const rightWrap = el(doc, 'span', 'ops-fin-m1-task-right');
        if (item.meta) {
          rightWrap.appendChild(el(doc, 'span', 'ops-fin-m1-task-meta', item.meta));
        }
        const pill = el(
          doc,
          'span',
          `ops-fin-m1-task-badge${item.count > 0 ? ' is-active' : ''}`,
          String(item.count)
        );
        rightWrap.append(pill, createHubIconSvg(doc, 'chevron'));
        row.append(leftTxt, rightWrap);
        row.addEventListener('click', item.onClick);
        taskList.appendChild(row);
      }
      hero.appendChild(taskList);
    }
    root.appendChild(hero);

    if (summaryError) {
      const warn = el(doc, 'div', 'ops-alert ops-alert-amber', `Lưu ý: ${summaryError}. Bạn vẫn có thể mở trực tiếp từng mục bên dưới.`);
      warn.style.marginBottom = '0';
      root.appendChild(warn);
    }

    // 3. EXACTLY 5 Approved Finance Items (Mẫu 1 — NO KPI, NO Settings/Go-Live)
    root.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', 'CÁC MỤC TÀI CHÍNH'));

    const navList = el(doc, 'div', 'ops-fin-m1-cards');
    navList.setAttribute('data-finance-modules-count', '5');

    const modules = [
      {
        key: 'thuchi',
        title: 'Thu/Chi',
        desc: 'Phiếu thu chờ, phiếu thu và phiếu chi',
        badgeText: summary.pendingReceiptsCount > 0 ? `${summary.pendingReceiptsCount} phiếu chờ` : 'Mở Thu/Chi',
        badgeTone: 'is-terracotta',
        iconTone: 'is-peach',
        iconKind: 'thuchi'
      },
      {
        key: 'congno',
        title: 'Công nợ',
        desc: 'Theo dõi phải thu khách và phải trả NCC',
        badgeText: summary.overdueDebtCount > 0
          ? `${summary.overdueDebtCount} quá hạn`
          : (summary.customerRefundOrdersCount > 0 ? `${summary.customerRefundOrdersCount} chờ hoàn` : 'Xem công nợ'),
        badgeTone: 'is-emerald',
        iconTone: 'is-mint',
        iconText: 'đ'
      },
      {
        key: 'invoices',
        title: 'Hóa đơn',
        desc: 'Yêu cầu xuất, thiếu thông tin, đã xuất',
        badgeText: summary.pendingVatCount > 0 ? `${summary.pendingVatCount} chờ` : 'Xem VAT',
        badgeTone: 'is-purple',
        iconTone: 'is-lavender',
        iconText: 'VAT'
      },
      {
        key: 'commissions',
        title: 'Hoa hồng',
        desc: 'Theo nhân viên và kỳ chốt',
        badgeText: summary.pendingCommissionCount > 0 ? `${summary.pendingCommissionCount} chờ duyệt` : 'Xem theo kỳ',
        badgeTone: 'is-terracotta',
        iconTone: 'is-peach',
        iconText: '%'
      },
      {
        key: 'reports',
        title: 'Báo cáo',
        desc: 'Dòng tiền, lợi nhuận, chi phí và Excel',
        badgeText: 'Mở báo cáo',
        badgeTone: 'is-emerald',
        iconTone: 'is-mint',
        iconKind: 'reports'
      }
    ];

    for (const m of modules) {
      const cardBtn = el(doc, 'button', 'ops-fin-m1-card');
      cardBtn.type = 'button';
      cardBtn.setAttribute('data-finance-module', m.key);

      const iconBox = el(doc, 'span', `ops-fin-m1-icon ${m.iconTone}`);
      if (m.iconText) {
        iconBox.textContent = m.iconText;
      } else {
        iconBox.appendChild(createHubIconSvg(doc, m.iconKind));
      }

      const textCol = el(doc, 'span', 'ops-fin-m1-card-text');
      textCol.append(
        el(doc, 'span', 'ops-fin-m1-card-title', m.title),
        el(doc, 'span', 'ops-fin-m1-card-desc', m.desc)
      );

      const rightCol = el(doc, 'span', 'ops-fin-m1-card-right');
      rightCol.append(
        el(doc, 'span', `ops-fin-m1-card-stat ${m.badgeTone}`, m.badgeText),
        createHubIconSvg(doc, 'chevron')
      );

      cardBtn.append(iconBox, textCol, rightCol);
      cardBtn.addEventListener('click', () => openSection(m.key, {}));
      navList.appendChild(cardBtn);
    }

    root.appendChild(navList);

    // 4. Bottom Soft Mint Note Box (Mẫu 1)
    const noteBox = el(doc, 'div', 'ops-fin-mint-note');
    noteBox.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Một nút Tài chính trên menu chính'),
      el(doc, 'div', 'ops-fin-mint-note-desc', 'Không thêm nút Thu/Chi, Công nợ hay VAT ở thanh dưới.')
    );
    root.appendChild(noteBox);
  }

  if (activeSection === 'hub') {
    renderHub();
    await loadSummary();
  } else {
    await mountSubSection(activeSection, activeSubParams);
  }

  return () => {
    destroyed = true;
    runChildCleanup();
  };
}

export { mountOpsFinanceHubView as renderOpsFinanceHubView };
