/**
 * Times Travel CTV v6.8.2 — Commission Board & 1-Click Order Lock / Audited Unlock View
 * Export: renderOpsCommissionView(hostEl, ctx, params = {})
 * - Per-staff commission breakdown (getCommissionBoard)
 * - Prominent alert when Accountant has not finalized formula (ruleConfigured: false)
 * - Authorized lock approver (canLockOrder): exactly 1 lock button per eligible order
 *   ("Chốt hoa hồng & khóa đơn") with clear blocker reasons (ORDER_NET_INCOMPLETE, LOYALTY_GRACE_UNRESOLVED)
 * - Locked orders show "Đã khóa" badge + "Mở khóa đơn" modal requiring mandatory reason (>= 5 chars)
 *   and render unlockHistory audit log.
 * Zero Emoji Unicode, Zero external CDN, strictly safe DOM construction.
 */

const BLOCKER_MESSAGES = {
  ORDER_NET_INCOMPLETE: 'Thiếu giá NET (chưa thể tính lợi nhuận đơn)',
  LOYALTY_GRACE_UNRESOLVED: 'Điểm thưởng CTV đang ân hạn 24h hoặc chờ xử lý',
  ORDER_LOCKED: 'Đơn đã được khóa trước đó',
  LOCK_PERMISSION_DENIED: 'Tài khoản không có quyền khóa/mở khóa đơn'
};

const STATUS_LABELS = {
  draft_unsent: 'Chưa gửi',
  waiting_supplier: 'Chờ NCC',
  confirmed: 'Đã xác nhận',
  completed: 'Đã hoàn thành',
  send_error: 'Gửi lỗi',
  cancelled: 'Đã hủy'
};

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatDateTimeVi(raw) {
  if (!raw) return '—';
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

const APPROVAL_STATUS_META = Object.freeze({
  pending: { label: 'Chờ duyệt', cls: 'is-amber' },
  approved: { label: 'Đã duyệt', cls: 'is-green' },
  rejected: { label: 'Không duyệt', cls: 'is-red' }
});

function createCommSvgIcon(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.width = '13px';
  svg.style.height = '13px';
  svg.style.flexShrink = '0';
  const p = doc.createElementNS(ns, 'path');
  p.setAttribute('d', kind === 'check' ? 'M4.5 10.5l3.5 3.5 7.5-8' : 'M5.5 5.5l9 9M14.5 5.5l-9 9');
  svg.appendChild(p);
  return svg;
}

function describeBlocker(code) {
  const key = String(code || '').trim().toUpperCase();
  return BLOCKER_MESSAGES[key] || String(code || 'Chưa đủ điều kiện khóa');
}

function resolveCanLockOrder(actor, config, boardRes) {
  if (boardRes && typeof boardRes.canLockOrder === 'boolean') return boardRes.canLockOrder;
  if (actor?.isSuperAdmin === true || actor?.canLockOrder === true) return true;
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) return false;
  const approvers = Array.isArray(config?.financeLiveConfig?.lockApproverEmails)
    ? config.financeLiveConfig.lockApproverEmails.map((x) => String(x || '').trim().toLowerCase())
    : [];
  return approvers.includes(email);
}

function normalizeStaffGroups(boardRes) {
  const rawGroups = boardRes?.byStaff || boardRes?.staffBoards || boardRes?.staffGroups || boardRes?.groups;
  if (Array.isArray(rawGroups) && rawGroups.length > 0) {
    return rawGroups.map((g) => {
      const orders = Array.isArray(g.orders) ? g.orders : (Array.isArray(g.items) ? g.items : []);
      return {
        salesEmail: String(g.salesEmail || g.email || 'chua-gan-sales').toLowerCase(),
        salesName: String(g.salesName || g.name || g.salesEmail || 'Chưa gán nhân sự'),
        branch: String(g.branch || ''),
        orders
      };
    });
  }

  const flat = Array.isArray(boardRes?.orders)
    ? boardRes.orders
    : (Array.isArray(boardRes?.items) ? boardRes.items : (Array.isArray(boardRes?.rows) ? boardRes.rows : []));

  const map = new Map();
  for (const row of flat) {
    if (!row || typeof row !== 'object') continue;
    const email = String(row.salesEmail || 'chua-gan-sales').trim().toLowerCase() || 'chua-gan-sales';
    if (!map.has(email)) {
      map.set(email, {
        salesEmail: email,
        salesName: String(row.salesName || row.salesEmail || 'Chưa gán nhân sự'),
        branch: String(row.branch || ''),
        orders: []
      });
    }
    map.get(email).orders.push(row);
  }
  return Array.from(map.values()).sort((a, b) => a.salesName.localeCompare(b.salesName, 'vi'));
}

function resolveCanApproveCommission(actor, config, boardRes) {
  if (boardRes && typeof boardRes.canApproveCommission === 'boolean') return boardRes.canApproveCommission;
  if (actor?.isSuperAdmin === true || actor?.canApproveCommission === true || actor?.isAccountant === true) return true;
  return resolveCanLockOrder(actor, config, boardRes);
}

function computeOrderViewModel(raw, ruleConfigured) {
  const orderCode = String(raw.orderCode || '');
  const isLocked = raw.isLocked === true || raw.status === 'locked' || Boolean(raw.lockedAt && raw.isLocked !== false);
  const blockers = Array.isArray(raw.blockers) ? raw.blockers.map((x) => String(x)) : [];
  const warnings = Array.isArray(raw.warnings) ? raw.warnings.map((x) => String(x)) : blockers;
  const baseProfit = raw.baseProfit !== undefined && raw.baseProfit !== null
    ? Number(raw.baseProfit)
    : (raw.orderProfit !== undefined && raw.orderProfit !== null ? Number(raw.orderProfit) : null);
  const salesCommissionAmount = raw.salesCommissionAmount !== undefined && raw.salesCommissionAmount !== null
    ? Number(raw.salesCommissionAmount)
    : null;
  const companyRetainedAmount = raw.companyRetainedAmount !== undefined && raw.companyRetainedAmount !== null
    ? Number(raw.companyRetainedAmount)
    : null;
  const canLock = raw.canLock !== undefined
    ? Boolean(raw.canLock) && !isLocked
    : (!isLocked && blockers.length === 0 && baseProfit !== null);
  const rawApproval = String(raw.approvalStatus || raw.commissionStatus || (isLocked ? 'approved' : 'pending')).toLowerCase();
  const approvalStatus = rawApproval === 'rejected'
    ? 'rejected'
    : (rawApproval === 'approved' || rawApproval === 'locked' || isLocked ? 'approved' : 'pending');
  const calcStatus = String(raw.calcStatus || (baseProfit !== null && ruleConfigured && salesCommissionAmount !== null ? 'ready' : 'missing_data')).toLowerCase();
  const payoutStatus = String(raw.payoutStatus || raw.commissionPayoutStatus || 'unpaid').toLowerCase();
  const unlockHistory = Array.isArray(raw.unlockHistory) ? raw.unlockHistory : [];

  return {
    raw,
    orderCode,
    guestRepName: String(raw.guestRepName || ''),
    primaryServiceName: String(raw.primaryServiceName || ''),
    status: String(raw.status || ''),
    branch: String(raw.branch || ''),
    salesEmail: String(raw.salesEmail || ''),
    salesName: String(raw.salesName || ''),
    totalReceivable: Number(raw.totalReceivable) || 0,
    actualReceived: Number(raw.actualReceived) || 0,
    baseProfit,
    ruleConfigured: raw.ruleConfigured !== undefined ? Boolean(raw.ruleConfigured) : ruleConfigured,
    salesRatePct: raw.salesRatePct !== undefined && raw.salesRatePct !== null ? Number(raw.salesRatePct) : null,
    salesCommissionAmount,
    companyRetainedAmount,
    isLocked,
    lockedBy: String(raw.lockedBy || ''),
    lockedAt: String(raw.lockedAt || ''),
    commissionId: String(raw.commissionId || ''),
    approvalStatus,
    calcStatus,
    payoutStatus,
    warnings,
    blockers,
    canLock,
    unlockHistory
  };
}

export async function renderOpsCommissionView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const canViewAllBranches = actor.canViewAllBranches === true || actor.isSuperAdmin === true || actor.isAccountant === true;
  const canOpenSettings = actor.isSuperAdmin === true || actor.isAccountant === true;

  let destroyed = false;
  let activeModalBackdrop = null;
  let boardResponse = null;
  let busyOrderCode = '';

  const now = new Date();
  const defaultMonth = params.month !== undefined
    ? String(params.month)
    : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const filters = {
    month: defaultMonth,
    branch: params.branch || (canViewAllBranches ? '' : (actor.branch || '')),
    salesEmail: params.salesEmail || '',
    lockFilter: 'all',
    query: ''
  };

  hostEl.innerHTML = '';
  const root = doc.createElement('div');
  root.className = 'ops-comm-page';
  hostEl.appendChild(root);

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) {
      closeModal();
    }
  }
  doc.addEventListener('keydown', onKeyDown);

  function openUnlockModal(orderVm) {
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop ops-comm-unlock-backdrop';
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', `Mở khóa đơn ${orderVm.orderCode}`);

    const head = doc.createElement('div');
    head.className = 'ops-modal-head';
    const title = doc.createElement('h3');
    title.className = 'ops-modal-title';
    title.textContent = `Mở khóa đơn · ${orderVm.orderCode}`;
    const xBtn = doc.createElement('button');
    xBtn.type = 'button';
    xBtn.className = 'ops-modal-close';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.textContent = '×';
    xBtn.addEventListener('click', closeModal);
    head.append(title, xBtn);

    const warn = doc.createElement('div');
    warn.className = 'ops-alert ops-alert-amber';
    warn.textContent = 'Mở khóa đơn sẽ mở lại quyền chỉnh sửa chứng từ & hoa hồng, đồng thời ghi vết vĩnh viễn vào lịch sử mở khóa (unlockHistory) và nhật ký kiểm toán.';

    const field = doc.createElement('div');
    field.className = 'ops-field';
    const lbl = doc.createElement('label');
    lbl.className = 'ops-label';
    lbl.setAttribute('for', 'ops-unlock-reason-input');
    const canApprove = resolveCanApproveCommission(actor, ctx.bootstrap?.config || {}, boardResponse);
    lbl.textContent = canApprove ? 'Ghi chú mở khóa đơn (tùy chọn)' : 'Lý do mở khóa đơn (bắt buộc, tối thiểu 5 ký tự)';
    const ta = doc.createElement('textarea');
    ta.id = 'ops-unlock-reason-input';
    ta.className = 'ops-textarea';
    ta.placeholder = 'Ví dụ: Cập nhật bổ sung phụ thu từ khách sạn theo xác nhận mới...';
    ta.rows = 3;
    const errText = doc.createElement('p');
    errText.className = 'ops-fin-error-text';
    errText.hidden = true;
    field.append(lbl, ta, errText);

    const actions = doc.createElement('div');
    actions.className = 'ops-fin-modal-actions';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ops-btn ops-btn-neutral';
    cancelBtn.textContent = 'Hủy';
    cancelBtn.addEventListener('click', closeModal);

    const submitBtn = doc.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'ops-btn ops-btn-primary';
    submitBtn.textContent = 'Xác nhận mở khóa đơn';
    submitBtn.addEventListener('click', async () => {
      const reason = String(ta.value || '').trim();
      if (!canApprove && reason.length < 5) {
        errText.textContent = 'Vui lòng nhập lý do mở khóa tối thiểu 5 ký tự.';
        errText.hidden = false;
        ta.focus();
        return;
      }
      errText.hidden = true;
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      submitBtn.textContent = 'Đang mở khóa...';
      try {
        await ctx.client.unlockOrder(orderVm.orderCode, reason);
        closeModal();
        ctx.onToast?.(`Đã mở khóa đơn ${orderVm.orderCode} và lưu lịch sử kiểm toán.`, 'success');
        await loadBoard();
      } catch (err) {
        errText.textContent = err?.message || 'Không thể mở khóa đơn.';
        errText.hidden = false;
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        submitBtn.textContent = 'Xác nhận mở khóa đơn';
      }
    });

    actions.append(cancelBtn, submitBtn);
    modal.append(head, warn, field, actions);
    backdrop.appendChild(modal);
    mountTarget.appendChild(backdrop);
    activeModalBackdrop = backdrop;
    ta.focus();
  }

  async function handleCommissionDecision(orderVm, decision) {
    if (busyOrderCode || !orderVm.orderCode) return;
    busyOrderCode = orderVm.orderCode;
    render();
    try {
      await ctx.client.setCommissionDecision(orderVm.orderCode, decision);
      ctx.onToast?.(
        decision === 'approved'
          ? `Đã duyệt hoa hồng & khóa đơn ${orderVm.orderCode}.`
          : `Đã chuyển Không duyệt hoa hồng & mở khóa đơn ${orderVm.orderCode}.`,
        'success'
      );
      busyOrderCode = '';
      await loadBoard();
    } catch (err) {
      busyOrderCode = '';
      const code = String(err?.code || '').toUpperCase();
      const msg = BLOCKER_MESSAGES[code] || err?.message || 'Không thể cập nhật quyết định hoa hồng.';
      ctx.onToast?.(msg, 'error');
      render();
    }
  }

  async function loadBoard() {
    if (destroyed) return;
    root.innerHTML = '<div class="ops-loading-box">Đang tải bảng hoa hồng & trạng thái khóa đơn...</div>';
    try {
      const reqFilter = {};
      if (filters.month) reqFilter.month = filters.month;
      if (filters.branch) reqFilter.branch = filters.branch;
      if (filters.salesEmail) reqFilter.salesEmail = filters.salesEmail;
      boardResponse = await ctx.client.getCommissionBoard(reqFilter);
      if (destroyed) return;
      render();
    } catch (err) {
      if (destroyed) return;
      root.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.textContent = `Không thể tải bảng hoa hồng: ${err?.message || 'Lỗi kết nối máy chủ'}`;
      const retryBtn = doc.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      retryBtn.textContent = 'Thử lại';
      retryBtn.addEventListener('click', () => loadBoard());
      root.append(errBox, retryBtn);
    }
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    const cfg = ctx.bootstrap?.config || {};
    const finCfg = cfg.financeLiveConfig || {};
    const ruleConfigured = boardResponse?.ruleConfigured !== undefined
      ? Boolean(boardResponse.ruleConfigured)
      : (boardResponse?.commissionRuleConfigured !== undefined
          ? Boolean(boardResponse.commissionRuleConfigured)
          : Boolean(finCfg.commissionRuleConfigured));
    const salesRatePct = boardResponse?.salesCommissionRatePct ?? finCfg.salesCommissionRatePct ?? null;
    const companyRetainPct = boardResponse?.companyRetainPct ?? finCfg.companyRetainPct ?? null;
    const canLockOrder = resolveCanLockOrder(actor, cfg, boardResponse);
    const canApproveCommission = resolveCanApproveCommission(actor, cfg, boardResponse);

    // Header
    const header = doc.createElement('div');
    header.className = 'ops-fin-page-head';
    const headLeft = doc.createElement('div');
    const eyebrow = doc.createElement('p');
    eyebrow.className = 'ops-eyebrow';
    eyebrow.textContent = 'HOA HỒNG & KHÓA ĐƠN';
    const h1 = doc.createElement('h1');
    h1.className = 'ops-page-title';
    h1.textContent = 'Bảng hoa hồng theo từng nhân viên';
    const sub = doc.createElement('p');
    sub.className = 'ops-page-sub';
    sub.textContent = ruleConfigured && Number.isFinite(Number(salesRatePct))
      ? `Công thức hiện áp dụng: Sales ${Number(salesRatePct)}% · Công ty giữ lại ${Number.isFinite(Number(companyRetainPct)) ? Number(companyRetainPct) : (100 - Number(salesRatePct))}% lợi nhuận đơn.`
      : 'Theo dõi lợi nhuận nền, hoa hồng từng nhân viên và thực hiện khóa đơn 1 chạm sau đối soát.';
    headLeft.append(eyebrow, h1, sub);

    const headRight = doc.createElement('div');
    headRight.className = 'ops-fin-head-actions';
    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
    refreshBtn.textContent = 'Tải lại';
    refreshBtn.addEventListener('click', () => loadBoard());
    headRight.appendChild(refreshBtn);
    header.append(headLeft, headRight);
    root.appendChild(header);

    // Rule not configured warning banner
    if (!ruleConfigured) {
      const warnCard = doc.createElement('div');
      warnCard.className = 'ops-fin-banner-warn';
      warnCard.setAttribute('data-comm-rule-warning', 'true');
      const warnBody = doc.createElement('div');
      const warnTitle = doc.createElement('div');
      warnTitle.className = 'ops-fin-banner-title';
      warnTitle.textContent = 'Chưa chốt công thức hoa hồng (ruleConfigured: false)';
      const warnDesc = doc.createElement('p');
      warnDesc.className = 'ops-fin-banner-desc';
      warnDesc.textContent = 'Kế toán chưa xác nhận tỷ lệ chia hoa hồng trong cấu hình tài chính. Hệ thống không tự suy diễn hay gán tỷ lệ mặc định.';
      warnBody.append(warnTitle, warnDesc);
      warnCard.appendChild(warnBody);
      if (canOpenSettings) {
        const goCfgBtn = doc.createElement('button');
        goCfgBtn.type = 'button';
        goCfgBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        goCfgBtn.textContent = 'Cấu hình tại Go-Live';
        goCfgBtn.addEventListener('click', () => ctx.navigate?.('go-live', {}));
        warnCard.appendChild(goCfgBtn);
      }
      root.appendChild(warnCard);
    }

    const rawGroups = normalizeStaffGroups(boardResponse || {});

    // Filter bar
    const filterCard = doc.createElement('section');
    filterCard.className = 'ops-card ops-fin-filter-card';
    const filterGrid = doc.createElement('div');
    filterGrid.className = 'ops-fin-filter-grid';

    // Month input
    const fMonth = doc.createElement('div');
    fMonth.className = 'ops-field';
    const lMonth = doc.createElement('label');
    lMonth.className = 'ops-label';
    lMonth.textContent = 'Kỳ tháng';
    const iMonth = doc.createElement('input');
    iMonth.type = 'month';
    iMonth.className = 'ops-input';
    iMonth.value = filters.month;
    iMonth.addEventListener('change', () => {
      filters.month = iMonth.value;
      loadBoard();
    });
    fMonth.append(lMonth, iMonth);

    // Lock status filter
    const fLock = doc.createElement('div');
    fLock.className = 'ops-field';
    const lLock = doc.createElement('label');
    lLock.className = 'ops-label';
    lLock.textContent = 'Trạng thái khóa';
    const sLock = doc.createElement('select');
    sLock.className = 'ops-select';
    [
      { v: 'all', t: 'Tất cả đơn' },
      { v: 'eligible', t: 'Đủ điều kiện khóa' },
      { v: 'blocked', t: 'Đang bị chặn khóa' },
      { v: 'locked', t: 'Đã khóa' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.v;
      o.textContent = opt.t;
      if (filters.lockFilter === opt.v) o.selected = true;
      sLock.appendChild(o);
    });
    sLock.addEventListener('change', () => {
      filters.lockFilter = sLock.value;
      render();
    });
    fLock.append(lLock, sLock);

    // Search query
    const fQuery = doc.createElement('div');
    fQuery.className = 'ops-field';
    const lQuery = doc.createElement('label');
    lQuery.className = 'ops-label';
    lQuery.textContent = 'Tìm mã đơn / nhân viên / khách';
    const iQuery = doc.createElement('input');
    iQuery.type = 'search';
    iQuery.className = 'ops-input';
    iQuery.placeholder = 'TIMESBK..., tên Sales...';
    iQuery.value = filters.query;
    iQuery.addEventListener('input', () => {
      filters.query = iQuery.value;
      render();
    });
    fQuery.append(lQuery, iQuery);

    filterGrid.append(fMonth, fLock, fQuery);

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
        loadBoard();
      });
      fBranch.append(lBranch, iBranch);
      filterGrid.appendChild(fBranch);
    }

    filterCard.appendChild(filterGrid);
    root.appendChild(filterCard);

    // Compute filtered staff groups & totals
    const qLower = filters.query.trim().toLowerCase();
    let totalOrders = 0;
    let lockedOrders = 0;
    let blockedOrders = 0;
    let sumProfit = 0;
    let sumSalesComm = 0;
    const filteredGroups = [];

    for (const grp of rawGroups) {
      const vms = grp.orders
        .map((o) => computeOrderViewModel(o, ruleConfigured))
        .filter((vm) => {
          if (filters.lockFilter === 'locked' && !vm.isLocked) return false;
          if (filters.lockFilter === 'eligible' && (!vm.canLock || vm.isLocked)) return false;
          if (filters.lockFilter === 'blocked' && (vm.isLocked || vm.blockers.length === 0)) return false;
          if (qLower) {
            const hay = `${vm.orderCode} ${vm.guestRepName} ${vm.primaryServiceName} ${grp.salesName} ${grp.salesEmail}`.toLowerCase();
            if (!hay.includes(qLower)) return false;
          }
          return true;
        });

      if (!vms.length && qLower) continue;
      let grpProfit = 0;
      let grpSalesComm = 0;
      let grpCompanyRetained = 0;
      let grpLocked = 0;
      for (const vm of vms) {
        totalOrders += 1;
        if (vm.isLocked) {
          lockedOrders += 1;
          grpLocked += 1;
        } else if (vm.blockers.length > 0) {
          blockedOrders += 1;
        }
        if (vm.baseProfit !== null && Number.isFinite(vm.baseProfit)) {
          grpProfit += vm.baseProfit;
          sumProfit += vm.baseProfit;
        }
        if (vm.salesCommissionAmount !== null && Number.isFinite(vm.salesCommissionAmount)) {
          grpSalesComm += vm.salesCommissionAmount;
          sumSalesComm += vm.salesCommissionAmount;
        }
        if (vm.companyRetainedAmount !== null && Number.isFinite(vm.companyRetainedAmount)) {
          grpCompanyRetained += vm.companyRetainedAmount;
        }
      }

      if (vms.length > 0 || filters.lockFilter === 'all') {
        filteredGroups.push({
          ...grp,
          vms,
          grpProfit,
          grpSalesComm,
          grpCompanyRetained,
          grpLocked
        });
      }
    }

    // Summary KPI strip
    const kpiStrip = doc.createElement('div');
    kpiStrip.className = 'ops-fin-kpi-4';
    const kpis = [
      { label: 'Tổng đơn trong bảng', value: `${totalOrders} đơn`, meta: `${lockedOrders} đã khóa · ${blockedOrders} bị chặn` },
      { label: 'Lợi nhuận nền (đủ NET)', value: formatVnd(sumProfit), meta: 'Chỉ cộng đơn đã đủ chi phí NET' },
      {
        label: 'Hoa hồng nhân viên',
        value: ruleConfigured ? formatVnd(sumSalesComm) : 'Chờ chốt công thức',
        meta: ruleConfigured && Number.isFinite(Number(salesRatePct)) ? `Tỷ lệ Sales ${Number(salesRatePct)}%` : 'Kế toán chưa xác nhận',
        isWarn: !ruleConfigured
      },
      {
        label: 'Quyền khóa / mở đơn',
        value: canLockOrder ? 'Được chỉ định' : 'Chỉ xem',
        meta: canLockOrder ? 'Có thể Chốt & khóa hoặc Mở khóa đơn' : 'Liên hệ Kế toán được phân quyền'
      }
    ];
    for (const k of kpis) {
      const card = doc.createElement('div');
      card.className = `ops-fin-stat-card${k.isWarn ? ' is-warn' : ''}`;
      const lbl = doc.createElement('div');
      lbl.className = 'ops-fin-stat-lbl';
      lbl.textContent = k.label;
      const val = doc.createElement('div');
      val.className = 'ops-fin-stat-val';
      val.textContent = k.value;
      const meta = doc.createElement('div');
      meta.className = 'ops-fin-stat-meta';
      meta.textContent = k.meta;
      card.append(lbl, val, meta);
      kpiStrip.appendChild(card);
    }
    root.appendChild(kpiStrip);

    // Staff Groups
    if (filteredGroups.length === 0 || totalOrders === 0) {
      const empty = doc.createElement('div');
      empty.className = 'ops-card ops-fin-empty';
      empty.textContent = 'Không có đơn hàng nào khớp bộ lọc hoa hồng hiện tại.';
      root.appendChild(empty);
      return;
    }

    const listWrap = doc.createElement('div');
    listWrap.className = 'ops-comm-staff-list';

    for (const grp of filteredGroups) {
      if (!grp.vms.length) continue;
      const sec = doc.createElement('section');
      sec.className = 'ops-card ops-comm-staff-card';

      const staffHead = doc.createElement('div');
      staffHead.className = 'ops-comm-staff-head';
      const staffInfo = doc.createElement('div');
      const staffName = doc.createElement('h2');
      staffName.className = 'ops-comm-staff-name';
      staffName.textContent = grp.salesName;
      const staffMeta = doc.createElement('div');
      staffMeta.className = 'ops-comm-staff-meta';
      staffMeta.textContent = [grp.salesEmail, grp.branch, `${grp.vms.length} đơn`, `${grp.grpLocked} đã khóa`].filter(Boolean).join(' · ');
      staffInfo.append(staffName, staffMeta);

      const staffTotals = doc.createElement('div');
      staffTotals.className = 'ops-comm-staff-totals';
      const tProfit = doc.createElement('span');
      tProfit.className = 'ops-fin-badge is-neutral';
      tProfit.textContent = `LN nền: ${formatVnd(grp.grpProfit)}`;
      const tComm = doc.createElement('span');
      tComm.className = `ops-fin-badge ${ruleConfigured ? 'is-brand' : 'is-amber'}`;
      tComm.textContent = ruleConfigured
        ? `Hoa hồng: ${formatVnd(grp.grpSalesComm)}`
        : 'Hoa hồng: Chờ chốt công thức';
      staffTotals.append(tProfit, tComm);
      if (ruleConfigured) {
        const tRetain = doc.createElement('span');
        tRetain.className = 'ops-fin-badge is-green';
        tRetain.textContent = `Công ty giữ: ${formatVnd(grp.grpCompanyRetained)}`;
        staffTotals.appendChild(tRetain);
      }

      staffHead.append(staffInfo, staffTotals);
      sec.appendChild(staffHead);

      const tblWrap = doc.createElement('div');
      tblWrap.className = 'ops-fin-table-wrap';
      const tbl = doc.createElement('table');
      tbl.className = 'ops-fin-table';

      const thead = doc.createElement('thead');
      const headRow = doc.createElement('tr');
      ['Mã đơn / Khách', 'Lợi nhuận nền', 'Hoa hồng Sales', 'Trạng thái & Khóa đơn'].forEach((h, idx) => {
        const th = doc.createElement('th');
        th.textContent = h;
        if (idx === 1 || idx === 2) th.className = 'is-num';
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const vm of grp.vms) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-order-code', vm.orderCode);

        // Col 1: Order code + guest + status
        const tdOrder = doc.createElement('td');
        const codeBtn = doc.createElement('button');
        codeBtn.type = 'button';
        codeBtn.className = 'ops-comm-order-link';
        codeBtn.textContent = vm.orderCode || '—';
        codeBtn.addEventListener('click', () => ctx.onOpenOrderDetail?.(vm.orderCode));
        const subLine = doc.createElement('div');
        subLine.className = 'ops-comm-cell-sub';
        subLine.textContent = [vm.guestRepName, vm.primaryServiceName, STATUS_LABELS[vm.status] || vm.status].filter(Boolean).join(' · ');
        tdOrder.append(codeBtn, subLine);

        // Col 2: Base Profit
        const tdProfit = doc.createElement('td');
        tdProfit.className = 'is-num';
        if (vm.baseProfit === null || !Number.isFinite(vm.baseProfit)) {
          const miss = doc.createElement('span');
          miss.className = 'ops-fin-badge is-amber';
          miss.textContent = 'Thiếu NET';
          tdProfit.appendChild(miss);
        } else {
          const val = doc.createElement('strong');
          val.textContent = formatVnd(vm.baseProfit);
          tdProfit.appendChild(val);
        }

        // Col 3: Commission amount
        const tdComm = doc.createElement('td');
        tdComm.className = 'is-num';
        if (!vm.ruleConfigured) {
          const wait = doc.createElement('span');
          wait.className = 'ops-comm-muted';
          wait.textContent = 'Chờ công thức';
          tdComm.appendChild(wait);
        } else if (vm.salesCommissionAmount === null || !Number.isFinite(vm.salesCommissionAmount)) {
          const na = doc.createElement('span');
          na.className = 'ops-comm-muted';
          na.textContent = '—';
          tdComm.appendChild(na);
        } else {
          const val = doc.createElement('strong');
          val.className = 'ops-comm-amount';
          val.textContent = formatVnd(vm.salesCommissionAmount);
          tdComm.appendChild(val);
        }

        // Col 4: Commission Decision (Lan Anh 1-Click) + Warnings + Unlock History
        const tdAct = doc.createElement('td');
        const actBox = doc.createElement('div');
        actBox.className = 'ops-comm-action-box';

        const statusRow = doc.createElement('div');
        statusRow.className = 'ops-comm-action-row';
        const appMeta = APPROVAL_STATUS_META[vm.approvalStatus] || APPROVAL_STATUS_META.pending;
        const appTag = doc.createElement('span');
        appTag.className = `ops-fin-badge ${appMeta.cls}`;
        appTag.setAttribute('data-comm-status', vm.approvalStatus);
        appTag.textContent = appMeta.label;
        statusRow.appendChild(appTag);

        if (vm.payoutStatus === 'paid') {
          const paidTag = doc.createElement('span');
          paidTag.className = 'ops-fin-badge is-brand';
          paidTag.textContent = 'Đã chi trả';
          statusRow.appendChild(paidTag);
        }
        if (vm.calcStatus === 'missing_data') {
          const missTag = doc.createElement('span');
          missTag.className = 'ops-fin-badge is-amber';
          missTag.textContent = 'Thiếu dữ liệu';
          statusRow.appendChild(missTag);
        }
        actBox.appendChild(statusRow);

        if (vm.warnings.length > 0 && vm.approvalStatus !== 'approved') {
          const warnList = doc.createElement('div');
          warnList.className = 'ops-comm-blockers';
          for (const wCode of vm.warnings) {
            const wTag = doc.createElement('div');
            wTag.className = 'ops-comm-blocker-item';
            wTag.setAttribute('data-warning-code', wCode);
            wTag.textContent = `Cảnh báo (${wCode}): ${describeBlocker(wCode)}`;
            warnList.appendChild(wTag);
          }
          actBox.appendChild(warnList);
        }

        if (canApproveCommission) {
          const btnRow = doc.createElement('div');
          btnRow.className = 'ops-comm-action-row';

          const approveBtn = doc.createElement('button');
          approveBtn.type = 'button';
          approveBtn.className = `tt-ol-comm-btn is-approve${vm.approvalStatus === 'approved' ? ' is-active' : ''}`;
          approveBtn.setAttribute('data-action', 'approve-commission');
          approveBtn.setAttribute('aria-label', 'Duyệt hoa hồng');
          approveBtn.disabled = busyOrderCode === vm.orderCode;
          approveBtn.append(createCommSvgIcon(doc, 'check'), doc.createTextNode(busyOrderCode === vm.orderCode ? '...' : 'Duyệt'));
          approveBtn.addEventListener('click', () => handleCommissionDecision(vm, 'approved'));

          const rejectBtn = doc.createElement('button');
          rejectBtn.type = 'button';
          rejectBtn.className = `tt-ol-comm-btn is-reject${vm.approvalStatus === 'rejected' ? ' is-active' : ''}`;
          rejectBtn.setAttribute('data-action', 'reject-commission');
          rejectBtn.setAttribute('aria-label', 'Không duyệt');
          rejectBtn.disabled = busyOrderCode === vm.orderCode;
          rejectBtn.append(createCommSvgIcon(doc, 'x'), doc.createTextNode('K.duyệt'));
          rejectBtn.addEventListener('click', () => handleCommissionDecision(vm, 'rejected'));

          btnRow.append(approveBtn, rejectBtn);
          if (vm.isLocked && canLockOrder) {
            const unlockBtn = doc.createElement('button');
            unlockBtn.type = 'button';
            unlockBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
            unlockBtn.setAttribute('data-action', 'unlock-order');
            unlockBtn.textContent = 'Mở khóa';
            unlockBtn.addEventListener('click', () => openUnlockModal(vm));
            btnRow.appendChild(unlockBtn);
          }
          actBox.appendChild(btnRow);
        }

        if (vm.isLocked && (vm.lockedBy || vm.lockedAt)) {
          const lockInfo = doc.createElement('div');
          lockInfo.className = 'ops-comm-cell-sub';
          lockInfo.textContent = `Khóa bởi ${vm.lockedBy || 'Kế toán'} · ${formatDateTimeVi(vm.lockedAt)}`;
          actBox.appendChild(lockInfo);
        }

        // Render unlockHistory audit log when present
        if (vm.unlockHistory.length > 0) {
          const histDetails = doc.createElement('details');
          histDetails.className = 'ops-comm-history';
          const histSum = doc.createElement('summary');
          histSum.textContent = `Lịch sử mở khóa (${vm.unlockHistory.length})`;
          histDetails.appendChild(histSum);
          const ul = doc.createElement('ul');
          ul.className = 'ops-comm-history-list';
          for (const h of vm.unlockHistory) {
            const li = doc.createElement('li');
            const who = h.unlockedBy || h.by || 'Kế toán';
            const when = formatDateTimeVi(h.unlockedAt || h.at);
            const why = h.reason || '—';
            li.textContent = `${when} · ${who}: ${why}`;
            ul.appendChild(li);
          }
          histDetails.appendChild(ul);
          actBox.appendChild(histDetails);
        }

        tdAct.appendChild(actBox);
        tr.append(tdOrder, tdProfit, tdComm, tdAct);
        tbody.appendChild(tr);
      }

      tbl.appendChild(tbody);
      tblWrap.appendChild(tbl);
      sec.appendChild(tblWrap);
      listWrap.appendChild(sec);
    }

    root.appendChild(listWrap);
  }

  await loadBoard();

  return () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onKeyDown);
  };
}
