/**
 * Times Travel CTV v6.8.5 — Commission Board (Mẫu 5) & Versioned Policy / KPI / Mentorship Config
 * File: src/views/ops/OpsCommissionView.js
 * Export: renderOpsCommissionView(hostEl, ctx, params = {})
 * Features:
 *   - Matches Mockup Image 05 on Mobile & Desktop:
 *       * Segmented tabs: Chờ duyệt | Đã chốt | Đã chi (+ tab Cấu hình Chính sách HH / KPI / Người hướng dẫn)
 *       * 2-col KPI strip: ĐÃ CHỐT, CHƯA CHI | CHỜ TÍNH SỐ TIỀN
 *       * Search + Bộ lọc (Kỳ tháng, Chi nhánh, Trạng thái khóa)
 *       * Carry-forward adjustment variance alert banner for closed operating periods
 *       * 1-click approve/reject + audited unlock modal + unlockHistory log
 *   - Policy Config panel calling opsClient.getCommissionPolicies() & opsClient.saveCommissionPolicy():
 *       * Profit tiers + customer sources
 *       * KPI bonus/penalty 5% toggle (can turn off penalty if handled via payroll)
 *       * Mentorship pairs (mentorStaffId -> menteeStaffId, startDate, 10% year-1 / 6M threshold)
 *         with mandatory label: "Chỉ lưu cấu hình, chưa tự tính tiền do chờ chốt 4 quy tắc ngưỡng"
 *   - Strict RBAC lock when !actor.canMutateFinanceVouchers (Founder default = read-only)
 *   - Zero Emoji/Dingbats Unicode, Zero external CDN.
 */

import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const BLOCKER_MESSAGES = {
  ORDER_NET_INCOMPLETE: 'Thiếu giá NET (chưa thể tính lợi nhuận đơn)',
  LOYALTY_GRACE_UNRESOLVED: 'Điểm thưởng CTV đang ân hạn 24h hoặc chờ xử lý',
  ORDER_LOCKED: 'Đơn đã được khóa trước đó',
  LOCK_PERMISSION_DENIED: 'Tài khoản không có quyền khóa/mở khóa đơn'
};

const CUSTOMER_SOURCE_OPTIONS = Object.freeze([
  { value: 'all', label: 'Tất cả nguồn khách' },
  { value: 'self_found', label: 'Khách Sales tự tìm' },
  { value: 'company_lead', label: 'Khách công ty / Marketing' },
  { value: 'ctv', label: 'Khách qua CTV' }
]);

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

function createCommSvgIcon(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5 7.5-8');
  } else if (kind === 'x') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'search') {
    addPath('M14.5 14.5L17.5 17.5');
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
  } else if (kind === 'filter') {
    addPath('M3 5h14M5 10h10M8 15h4');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'unlock') {
    addPath('M6 9V6.5a4 4 0 0 1 7.6-1.6M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  }
  return svg;
}

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (typeof actor.canMutateFinanceVouchers === 'boolean') return actor.canMutateFinanceVouchers;
  if (actor.isStrictAccountant === true) return true;
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return role === 'accountant' || role === 'ops_accountant';
}

function describeBlocker(code) {
  const key = String(code || '').trim().toUpperCase();
  return BLOCKER_MESSAGES[key] || String(code || 'Chưa đủ điều kiện khóa');
}

function resolveCanLockOrder(actor, config, boardRes) {
  if (!canActorMutateFinanceVouchers(actor)) return false;
  if (boardRes && typeof boardRes.canLockOrder === 'boolean') return boardRes.canLockOrder;
  if (actor?.canLockOrder === true || actor?.isStrictAccountant === true) return true;
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) return false;
  const approvers = Array.isArray(config?.financeLiveConfig?.lockApproverEmails)
    ? config.financeLiveConfig.lockApproverEmails.map((x) => String(x || '').trim().toLowerCase())
    : [];
  return approvers.includes(email);
}

function resolveCanApproveCommission(actor, config, boardRes) {
  if (!canActorMutateFinanceVouchers(actor)) return false;
  if (boardRes && typeof boardRes.canApproveCommission === 'boolean') return boardRes.canApproveCommission;
  if (actor?.canApproveCommission === true || actor?.isStrictAccountant === true) return true;
  return resolveCanLockOrder(actor, config, boardRes);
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

function computeOrderViewModel(raw, ruleConfigured) {
  const orderCode = String(raw.orderCode || '');
  const orderStatus = String(raw.status || '').trim().toLowerCase();
  const isCancelled = orderStatus === 'cancelled' || orderStatus === 'deleted' || raw.isDeleted === true;
  const isPartiallyCancelled = orderStatus === 'partially_cancelled';
  // #7.5 Independent Lock vs Commission: NEVER couple isLocked to approvalStatus!
  const isLocked = raw.isLocked === true;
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
  const rawApproval = String(raw.approvalStatus || raw.commissionStatus || 'pending').trim().toLowerCase();
  const approvalStatus = rawApproval === 'rejected'
    ? 'rejected'
    : ((rawApproval === 'approved' || rawApproval === 'paid') ? 'approved' : 'pending');
  const calcStatus = String(raw.calcStatus || (baseProfit !== null && ruleConfigured && salesCommissionAmount !== null ? 'ready' : 'missing_data')).toLowerCase();
  const payoutStatus = String(raw.payoutStatus || raw.commissionPayoutStatus || 'unpaid').toLowerCase();
  const unlockHistory = Array.isArray(raw.unlockHistory) ? raw.unlockHistory : [];
  const comboCode = `${isLocked ? 'LOCKED' : 'UNLOCKED'}__${approvalStatus === 'approved' ? 'COMM_APPROVED' : 'COMM_UNAPPROVED'}`;

  return {
    raw,
    orderCode,
    guestRepName: String(raw.guestRepName || ''),
    primaryServiceName: String(raw.primaryServiceName || ''),
    status: orderStatus,
    isCancelled,
    isPartiallyCancelled,
    branch: String(raw.branch || raw.branchCode || ''),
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
    comboCode,
    calcStatus,
    payoutStatus,
    warnings,
    blockers,
    canLock,
    unlockHistory
  };
}

function createBlankPolicyDraft(existing = null) {
  if (existing && typeof existing === 'object') {
    return {
      policyId: String(existing.policyId || existing.id || ''),
      version: Math.max(1, Number(existing.version) || 1),
      effectiveFrom: String(existing.effectiveFrom || todayIso()).slice(0, 10),
      effectiveTo: existing.effectiveTo ? String(existing.effectiveTo).slice(0, 10) : '',
      staffId: String(existing.staffId || 'ALL').toUpperCase(),
      kpiBonusPct: Number(existing.kpiBonusPct ?? 5),
      kpiPenaltyEnabled: existing.kpiPenaltyEnabled === true,
      kpiPenaltyPct: Number(existing.kpiPenaltyPct ?? 5),
      profitTiers: Array.isArray(existing.profitTiers) && existing.profitTiers.length
        ? existing.profitTiers.map((t) => ({
            label: String(t.label || ''),
            customerSource: String(t.customerSource || 'all'),
            minProfitVnd: String(t.minProfitVnd ?? 0),
            maxProfitVnd: t.maxProfitVnd === null || t.maxProfitVnd === undefined ? '' : String(t.maxProfitVnd),
            ratePct: String(t.ratePct ?? 0)
          }))
        : [{ label: 'Bậc chuẩn', customerSource: 'all', minProfitVnd: '0', maxProfitVnd: '', ratePct: '20' }],
      mentorshipConfigs: Array.isArray(existing.mentorshipConfigs)
        ? existing.mentorshipConfigs.map((m) => ({
            mentorStaffId: String(m.mentorStaffId || '').toUpperCase(),
            menteeStaffId: String(m.menteeStaffId || '').toUpperCase(),
            startDate: String(m.startDate || todayIso()).slice(0, 10),
            firstYearRatePct: String(m.firstYearRatePct ?? 10),
            minMonthlyProfitVnd: String(m.minMonthlyProfitVnd ?? 6000000)
          }))
        : [],
      notes: String(existing.notes || '')
    };
  }
  return {
    policyId: '',
    version: 1,
    effectiveFrom: todayIso(),
    effectiveTo: '',
    staffId: 'ALL',
    kpiBonusPct: 5,
    kpiPenaltyEnabled: false,
    kpiPenaltyPct: 5,
    profitTiers: [
      { label: 'Bậc cơ bản', customerSource: 'all', minProfitVnd: '0', maxProfitVnd: '30000000', ratePct: '20' }
    ],
    mentorshipConfigs: [],
    notes: ''
  };
}

export async function renderOpsCommissionView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const canViewAllBranches = actor.canViewAllBranches === true || actor.isSuperAdmin === true || actor.isAccountant === true;
  const canMutate = canActorMutateFinanceVouchers(actor);

  let destroyed = false;
  let activeModalBackdrop = null;
  let boardResponse = null;
  let busyOrderCode = '';

  // Tabs matching Mockup Image 05 + Policy Config tab
  // Accept status | commissionTab | tab from Dashboard filterParams so "Chờ chốt hoa hồng" opens directly on 'pending'
  const rawInitTab = String(params?.status || params?.commissionTab || params?.tab || '').trim().toLowerCase();
  const normalizedInitTab = rawInitTab === 'waiting' || rawInitTab === 'pending_commission'
    ? 'pending'
    : (rawInitTab === 'locked' ? 'approved' : rawInitTab);
  let activeTab = ['pending', 'approved', 'paid', 'policy'].includes(normalizedInitTab) ? normalizedInitTab : 'approved';
  let filterOpen = false;

  // Policy config state
  let policiesLoaded = false;
  let policiesLoading = false;
  let savingPolicy = false;
  let policiesList = [];
  let policyDraft = createBlankPolicyDraft(null);

  // v6.8.25: 6-Pillar 2027 dry-run simulation state
  let sim2027Loading = false;
  let sim2027Result = null;
  let sim2027Error = '';

  const now = new Date();
  const defaultMonth = params?.ym !== undefined
    ? String(params.ym)
    : (params?.month !== undefined
      ? String(params.month)
      : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);

  const initialBranch = params?.branchCode !== undefined
    ? String(params.branchCode || '').trim()
    : (params?.branch !== undefined
      ? String(params.branch || '').trim()
      : (canViewAllBranches ? '' : String(actor.branchCode || actor.branch || '').trim()));

  const filters = {
    month: defaultMonth,
    branch: initialBranch,
    salesEmail: params?.salesEmail || '',
    lockFilter: 'all',
    query: ''
  };

  const pageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  hostEl.innerHTML = '';
  const root = el(doc, 'div', 'ops-comm-page');
  hostEl.appendChild(root);

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) closeModal();
  }
  doc.addEventListener('keydown', onKeyDown);

  function openUnlockModal(orderVm) {
    if (!canMutate) return;
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-comm-unlock-backdrop');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', `Mở khóa đơn ${orderVm.orderCode}`);

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', `Mở khóa đơn · ${orderVm.orderCode}`));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const warn = el(doc, 'div', 'ops-alert ops-alert-amber', 'Mở khóa đơn sẽ ghi vết vĩnh viễn vào lịch sử mở khóa (unlockHistory) và nhật ký kiểm toán. Nếu kỳ kế toán đã chốt, thay đổi sẽ tạo bút toán chuyển kỳ.');
    const field = el(doc, 'div', 'ops-field');
    const lbl = el(doc, 'label', 'ops-label', 'Lý do mở khóa đơn (tối thiểu 5 ký tự) *');
    lbl.setAttribute('for', 'ops-unlock-reason-input');
    const ta = doc.createElement('textarea');
    ta.id = 'ops-unlock-reason-input';
    ta.className = 'ops-textarea';
    ta.placeholder = 'Ví dụ: Cập nhật bổ sung phụ thu từ khách sạn...';
    ta.rows = 3;
    const errText = el(doc, 'p', 'ops-fin-error-text');
    errText.hidden = true;
    field.append(lbl, ta, errText);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Xác nhận mở khóa đơn');
    submitBtn.type = 'button';
    submitBtn.addEventListener('click', async () => {
      const reason = String(ta.value || '').trim();
      if (reason.length < 5) {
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

  async function handleLockOrder(orderVm) {
    if (!canMutate || busyOrderCode || !orderVm.orderCode) return;
    busyOrderCode = orderVm.orderCode;
    render();
    try {
      if (typeof ctx.client?.lockOrder === 'function') {
        await ctx.client.lockOrder(orderVm.orderCode, '');
      } else if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-orders', {
          method: 'POST',
          body: { action: 'lock_order', orderCode: orderVm.orderCode }
        });
      } else {
        throw new Error('Chưa kết nối API khóa đơn độc lập.');
      }
      ctx.onToast?.(`Đã khóa đơn ${orderVm.orderCode} (độc lập với trạng thái duyệt hoa hồng).`, 'success');
      busyOrderCode = '';
      await loadBoard();
    } catch (err) {
      busyOrderCode = '';
      const code = String(err?.code || '').toUpperCase();
      ctx.onToast?.(BLOCKER_MESSAGES[code] || err?.message || 'Không thể khóa đơn.', 'error');
      render();
    }
  }

  async function handleCommissionDecision(orderVm, decision) {
    if (!canMutate || busyOrderCode || !orderVm.orderCode) return;
    busyOrderCode = orderVm.orderCode;
    render();
    try {
      await ctx.client.setCommissionDecision(orderVm.orderCode, decision);
      ctx.onToast?.(
        decision === 'approved'
          ? `Đã duyệt hoa hồng đơn ${orderVm.orderCode} (không thay đổi trạng thái Khóa đơn).`
          : `Đã chuyển Không duyệt hoa hồng đơn ${orderVm.orderCode} (không thay đổi trạng thái Khóa đơn).`,
        'success'
      );
      busyOrderCode = '';
      await loadBoard();
    } catch (err) {
      busyOrderCode = '';
      const code = String(err?.code || '').toUpperCase();
      ctx.onToast?.(BLOCKER_MESSAGES[code] || err?.message || 'Không thể cập nhật quyết định hoa hồng.', 'error');
      render();
    }
  }

  async function loadPolicies() {
    if (!ctx.client || typeof ctx.client.getCommissionPolicies !== 'function') {
      policiesLoaded = true;
      return;
    }
    policiesLoading = true;
    render();
    try {
      const res = await ctx.client.getCommissionPolicies({});
      if (destroyed) return;
      policiesList = Array.isArray(res?.policies) ? res.policies : (Array.isArray(res?.items) ? res.items : []);
      if (policiesList.length > 0 && !policyDraft.policyId) {
        policyDraft = createBlankPolicyDraft(policiesList[0]);
      }
      policiesLoaded = true;
    } catch (err) {
      if (destroyed) return;
      ctx.onToast?.(`Chưa tải được cấu hình chính sách: ${err?.message || 'Lỗi máy chủ'}`, 'warn');
      policiesLoaded = true;
    } finally {
      policiesLoading = false;
      if (!destroyed) render();
    }
  }

  async function handleSavePolicy() {
    if (!canMutate || savingPolicy) return;
    if (!ctx.client || typeof ctx.client.saveCommissionPolicy !== 'function') {
      ctx.onToast?.('Chưa kết nối API lưu chính sách hoa hồng.', 'error');
      return;
    }
    savingPolicy = true;
    render();
    try {
      const payload = {
        policyId: policyDraft.policyId || undefined,
        version: Math.max(1, Number(policyDraft.version) || 1),
        effectiveFrom: policyDraft.effectiveFrom || todayIso(),
        effectiveTo: policyDraft.effectiveTo || '',
        staffId: String(policyDraft.staffId || 'ALL').trim().toUpperCase() || 'ALL',
        kpiBonusPct: Math.max(0, Math.min(50, Number(policyDraft.kpiBonusPct) || 0)),
        kpiPenaltyEnabled: policyDraft.kpiPenaltyEnabled === true,
        kpiPenaltyPct: Math.max(0, Math.min(50, Number(policyDraft.kpiPenaltyPct) || 0)),
        profitTiers: (policyDraft.profitTiers || []).map((t) => ({
          label: String(t.label || 'Bậc lợi nhuận').trim(),
          customerSource: String(t.customerSource || 'all'),
          minProfitVnd: Math.max(0, Math.round(Number(String(t.minProfitVnd || '0').replace(/\D/g, '')) || 0)),
          maxProfitVnd: String(t.maxProfitVnd || '').trim() === ''
            ? null
            : Math.max(0, Math.round(Number(String(t.maxProfitVnd).replace(/\D/g, '')) || 0)),
          ratePct: Math.max(0, Math.min(100, Number(t.ratePct) || 0))
        })),
        mentorshipConfigs: (policyDraft.mentorshipConfigs || [])
          .filter((m) => String(m.mentorStaffId || '').trim() && String(m.menteeStaffId || '').trim())
          .map((m) => ({
            mentorStaffId: String(m.mentorStaffId).trim().toUpperCase(),
            menteeStaffId: String(m.menteeStaffId).trim().toUpperCase(),
            startDate: String(m.startDate || todayIso()).slice(0, 10),
            firstYearRatePct: Math.max(0, Math.min(100, Number(m.firstYearRatePct ?? 10) || 10)),
            minMonthlyProfitVnd: Math.max(0, Math.round(Number(String(m.minMonthlyProfitVnd ?? '6000000').replace(/\D/g, '')) || 6000000)),
            calculationEnabled: false,
            note: 'Chỉ lưu cấu hình, chưa tự tính tiền do chờ chốt 4 quy tắc ngưỡng'
          })),
        notes: String(policyDraft.notes || '').trim()
      };
      await ctx.client.saveCommissionPolicy(payload);
      ctx.onToast?.('Đã lưu phiên bản cấu hình Chính sách Hoa hồng / KPI / Người hướng dẫn.', 'success');
      await loadPolicies();
    } catch (err) {
      ctx.onToast?.(`Lưu chính sách thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      savingPolicy = false;
      if (!destroyed) render();
    }
  }

  async function handleRunSimulation2027() {
    if (sim2027Loading) return;
    sim2027Loading = true;
    sim2027Error = '';
    render();
    try {
      let res = null;
      if (ctx.client && typeof ctx.client.simulateCommission2027 === 'function') {
        res = await ctx.client.simulateCommission2027({ mode: 'simulation' });
      } else if (ctx.client && typeof ctx.client._request === 'function') {
        res = await ctx.client._request('/api/ops-commissions', {
          method: 'POST',
          body: { action: 'simulate_commission_2027', mode: 'simulation' }
        });
      } else {
        throw new Error('Chưa kết nối API chạy thử hoa hồng 2027.');
      }
      if (destroyed) return;
      sim2027Result = res || null;
      ctx.onToast?.('Đã chạy xong bộ dữ liệu giả nghiệm thu hoa hồng 2027 (6 trụ cột).', 'success');
    } catch (err) {
      if (destroyed) return;
      sim2027Error = err?.message || 'Không thể chạy thử bộ dữ liệu giả 2027.';
      ctx.onToast?.(sim2027Error, 'error');
    } finally {
      sim2027Loading = false;
      if (!destroyed) render();
    }
  }

  function buildCommission2027TableSection(rows, meta = {}) {
    const sec = el(doc, 'section', 'ops-card ops-form-stack');
    sec.setAttribute('data-panel', 'commission-2027-matrix');

    const headRow = el(doc, 'div', 'ops-fin-card-top');
    const titleWrap = el(doc, 'div', '');
    titleWrap.append(
      el(doc, 'h2', 'ops-section-title', 'Bảng đối soát Hoa hồng 6 Trụ cột 2027'),
      el(
        doc,
        'p',
        'ops-help',
        meta.dryRun !== false
          ? `Chế độ chạy thử nghiệm thu (Kỳ chi: ${meta.payoutPeriod || '2027-02'}) — Chỉ bật tính thật 2027 sau khi Kế toán nghiệm thu bộ dữ liệu giả.`
          : `Chế độ tính thật 2027 (Kỳ chi: ${meta.payoutPeriod || '—'}) — Kế toán đã xác nhận nghiệm thu.`
      )
    );
    headRow.appendChild(titleWrap);
    sec.appendChild(headRow);

    if (sim2027Error) {
      sec.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', sim2027Error));
    }

    const tableWrap = el(doc, 'div', 'ops-table-wrap');
    const table = el(doc, 'table', 'ops-table');
    table.setAttribute('data-commission-2027-table', 'true');
    const thead = doc.createElement('thead');
    const htr = doc.createElement('tr');
    [
      'Mã NV',
      'Quy chế',
      'Tháng đặt',
      'Lợi nhuận đơn',
      'Nhóm KPI / Bậc toàn phần',
      'Thưởng vượt / Hướng dẫn / QL VP',
      'Giữ lại 5%',
      'Thực chi kỳ này',
      'Truy lĩnh / Điều chỉnh kỳ sau',
      'Trạng thái'
    ].forEach((colLabel) => {
      htr.appendChild(el(doc, 'th', '', colLabel));
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const r of rows) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-staff-id', String(r.staffId || ''));
      const kpiAndTier = [r.kpiGroup || 'NO_KPI', r.tierLabel || (r.tierRatePct !== null && r.tierRatePct !== undefined ? `${r.tierRatePct}%` : '—')].join(' · ');
      const bonusSummary = [
        `Vượt: ${formatVnd(r.kpiBonusVnd || 0)}`,
        `HD: ${formatVnd(r.mentorBonusVnd || 0)}`,
        `QLVP: ${formatVnd(r.branchManagerBonusVnd || 0)}`
      ].join(' / ');
      const retroAndAdj = (Number(r.retroactiveAdjustmentVnd) || 0) + (Number(r.nextPeriodAdjustmentVnd) || 0);
      const statusText = r.statusLabel || 'Chưa có quy tắc';
      const isAlertStatus = ['RULE_MISSING', 'PENDING_CONFIRMATION', 'PENDING_DIRECTOR_DECISION'].includes(String(r.statusCode || ''));

      tr.appendChild(el(doc, 'td', '', `${r.staffId || '—'}${r.staffName ? ` · ${r.staffName}` : ''}`));
      tr.appendChild(el(doc, 'td', '', r.regimeLabel || (r.regime === 'LEGACY_2026' ? '2026 cũ' : '2027 mới')));
      tr.appendChild(el(doc, 'td', '', r.bookingMonth || '—'));
      tr.appendChild(el(doc, 'td', '', r.orderProfitVnd !== null && r.orderProfitVnd !== undefined ? formatVnd(r.orderProfitVnd) : '—'));
      tr.appendChild(el(doc, 'td', '', kpiAndTier));
      tr.appendChild(el(doc, 'td', '', bonusSummary));
      tr.appendChild(el(doc, 'td', '', r.retained5PctVnd !== null && r.retained5PctVnd !== undefined ? formatVnd(r.retained5PctVnd) : '—'));
      tr.appendChild(el(doc, 'td', '', r.netPayableThisPeriodVnd !== null && r.netPayableThisPeriodVnd !== undefined ? formatVnd(r.netPayableThisPeriodVnd) : '—'));
      tr.appendChild(el(doc, 'td', '', formatVnd(retroAndAdj)));
      const tdStatus = doc.createElement('td');
      tdStatus.appendChild(el(doc, 'span', `ops-fin-pill-tag ${isAlertStatus ? 'is-peach' : 'is-mint'}`, statusText));
      tr.appendChild(tdStatus);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    sec.appendChild(tableWrap);

    if (Array.isArray(meta.adjustments) && meta.adjustments.length > 0) {
      const adjBox = el(doc, 'div', 'ops-alert ops-alert-amber');
      adjBox.appendChild(el(
        doc,
        'div',
        '',
        `Điều chỉnh kỳ sau (đơn hủy sau khi khóa kỳ): ${meta.adjustments.map((a) => `${a.orderCode} (${a.staffId}): ${formatVnd(a.deltaCommissionVnd)}`).join(' · ')}`
      ));
      sec.appendChild(adjBox);
    }

    return sec;
  }

  async function loadBoard() {
    if (destroyed) return;
    root.innerHTML = '<div class="ops-loading-box">Đang tải bảng hoa hồng & đối soát kỳ...</div>';
    try {
      const reqFilter = {};
      if (filters.month) {
        reqFilter.month = filters.month;
        reqFilter.ym = filters.month;
      }
      if (filters.branch) {
        reqFilter.branch = filters.branch;
        reqFilter.branchCode = filters.branch;
      }
      if (filters.salesEmail) reqFilter.salesEmail = filters.salesEmail;
      boardResponse = await ctx.client.getCommissionBoard(reqFilter);
      if (destroyed) return;
      render();
    } catch (err) {
      if (destroyed) return;
      root.innerHTML = '';
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', `Không thể tải bảng hoa hồng: ${err?.message || 'Lỗi kết nối máy chủ'}`);
      const retryBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Thử lại');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => loadBoard());
      root.append(errBox, retryBtn);
    }
  }

  function buildPolicyConfigPanel() {
    const wrap = el(doc, 'div', 'ops-form-stack');
    wrap.setAttribute('data-panel', 'commission-policy-config');

    if (policiesLoading) {
      wrap.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải cấu hình Chính sách Hoa hồng / KPI / Người hướng dẫn...'));
      return wrap;
    }

    // Saved policy versions selector
    if (policiesList.length > 0) {
      const verCard = el(doc, 'section', 'ops-card');
      const vTop = el(doc, 'div', 'ops-fin-card-top');
      vTop.appendChild(el(doc, 'h2', 'ops-section-title', `Phiên bản chính sách đã lưu (${policiesList.length})`));
      if (canMutate) {
        const newVerBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', '+ Tạo phiên bản mới');
        newVerBtn.type = 'button';
        newVerBtn.addEventListener('click', () => {
          policyDraft = createBlankPolicyDraft(null);
          policyDraft.version = policiesList.length + 1;
          render();
        });
        vTop.appendChild(newVerBtn);
      }
      verCard.appendChild(vTop);

      const pillRow = el(doc, 'div', 'ops-fin-pill-row');
      pillRow.style.marginTop = '8px';
      for (const p of policiesList) {
        const pid = String(p.policyId || p.id || '');
        const b = el(
          doc,
          'button',
          `ops-fin-pill-btn${policyDraft.policyId === pid ? ' is-active' : ''}`,
          `v${p.version || 1} · ${p.staffId || 'ALL'} · từ ${p.effectiveFrom || '—'}`
        );
        b.type = 'button';
        b.addEventListener('click', () => {
          policyDraft = createBlankPolicyDraft(p);
          render();
        });
        pillRow.appendChild(b);
      }
      verCard.appendChild(pillRow);
      wrap.appendChild(verCard);
    }

    // Main Policy Editor Card
    const card = el(doc, 'section', 'ops-card ops-form-stack');
    card.append(
      el(doc, 'h2', 'ops-section-title', 'Cấu hình Chính sách Hoa hồng, KPI (+/-5%) & Người hướng dẫn'),
      el(doc, 'p', 'ops-help', 'Lưu theo phiên bản hiệu lực (effectiveFrom / version) cho toàn công ty (ALL) hoặc riêng từng mã nhân viên (NV001...).')
    );

    const metaGrid = el(doc, 'div', 'ops-grid-3');
    const fStaff = el(doc, 'label', 'ops-field');
    fStaff.appendChild(el(doc, 'span', 'ops-label', 'Áp dụng cho Mã NV (hoặc ALL)'));
    const iStaff = doc.createElement('input');
    iStaff.type = 'text';
    iStaff.className = 'ops-input';
    iStaff.value = policyDraft.staffId;
    iStaff.disabled = !canMutate;
    iStaff.placeholder = 'ALL hoặc NV001';
    iStaff.addEventListener('input', () => { policyDraft.staffId = iStaff.value.toUpperCase(); });
    fStaff.appendChild(iStaff);

    const fFrom = el(doc, 'label', 'ops-field');
    fFrom.appendChild(el(doc, 'span', 'ops-label', 'Hiệu lực từ ngày'));
    const iFrom = doc.createElement('input');
    iFrom.type = 'date';
    iFrom.className = 'ops-input';
    iFrom.value = policyDraft.effectiveFrom;
    iFrom.disabled = !canMutate;
    iFrom.addEventListener('change', () => { policyDraft.effectiveFrom = iFrom.value; });
    fFrom.appendChild(iFrom);

    const fVer = el(doc, 'label', 'ops-field');
    fVer.appendChild(el(doc, 'span', 'ops-label', 'Phiên bản'));
    const iVer = doc.createElement('input');
    iVer.type = 'number';
    iVer.min = '1';
    iVer.className = 'ops-input';
    iVer.value = String(policyDraft.version || 1);
    iVer.disabled = !canMutate;
    iVer.addEventListener('input', () => { policyDraft.version = Math.max(1, Number(iVer.value) || 1); });
    fVer.appendChild(iVer);
    metaGrid.append(fStaff, fFrom, fVer);
    card.appendChild(metaGrid);

    // Block A: Profit Tiers & Customer Source
    const tierBox = el(doc, 'div', 'ops-gl-subblock');
    const tierHead = el(doc, 'div', 'ops-fin-card-top');
    tierHead.appendChild(el(doc, 'h3', 'ops-gl-sub-title', '1. Bậc lợi nhuận & Nguồn khách'));
    if (canMutate) {
      const addTierBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', '+ Thêm bậc lợi nhuận');
      addTierBtn.type = 'button';
      addTierBtn.addEventListener('click', () => {
        policyDraft.profitTiers.push({ label: `Bậc ${policyDraft.profitTiers.length + 1}`, customerSource: 'all', minProfitVnd: '0', maxProfitVnd: '', ratePct: '20' });
        render();
      });
      tierHead.appendChild(addTierBtn);
    }
    tierBox.appendChild(tierHead);

    policyDraft.profitTiers.forEach((tier, idx) => {
      const row = el(doc, 'div', 'ops-fin-policy-row');
      const iLbl = doc.createElement('input');
      iLbl.type = 'text';
      iLbl.className = 'ops-input';
      iLbl.placeholder = 'Tên bậc';
      iLbl.value = tier.label;
      iLbl.disabled = !canMutate;
      iLbl.addEventListener('input', () => { tier.label = iLbl.value; });

      const sSrc = doc.createElement('select');
      sSrc.className = 'ops-select';
      sSrc.disabled = !canMutate;
      for (const opt of CUSTOMER_SOURCE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (tier.customerSource === opt.value) o.selected = true;
        sSrc.appendChild(o);
      }
      sSrc.addEventListener('change', () => { tier.customerSource = sSrc.value; });

      const iMin = doc.createElement('input');
      iMin.type = 'number';
      iMin.className = 'ops-input';
      iMin.placeholder = 'LN từ (VND)';
      iMin.value = tier.minProfitVnd;
      iMin.disabled = !canMutate;
      iMin.addEventListener('input', () => { tier.minProfitVnd = iMin.value; });

      const iMax = doc.createElement('input');
      iMax.type = 'number';
      iMax.className = 'ops-input';
      iMax.placeholder = 'LN đến (trống = không giới hạn)';
      iMax.value = tier.maxProfitVnd;
      iMax.disabled = !canMutate;
      iMax.addEventListener('input', () => { tier.maxProfitVnd = iMax.value; });

      const iRate = doc.createElement('input');
      iRate.type = 'number';
      iRate.min = '0';
      iRate.max = '100';
      iRate.step = '0.5';
      iRate.className = 'ops-input';
      iRate.placeholder = 'Tỷ lệ %';
      iRate.value = tier.ratePct;
      iRate.disabled = !canMutate;
      iRate.addEventListener('input', () => { tier.ratePct = iRate.value; });

      row.append(iLbl, sSrc, iMin, iMax, iRate);
      if (canMutate && policyDraft.profitTiers.length > 1) {
        const delBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Xóa');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => {
          policyDraft.profitTiers.splice(idx, 1);
          render();
        });
        row.appendChild(delBtn);
      }
      tierBox.appendChild(row);
    });
    card.appendChild(tierBox);

    // Block B: KPI Bonus / Penalty 5% toggle
    const kpiBox = el(doc, 'div', 'ops-gl-subblock');
    kpiBox.appendChild(el(doc, 'h3', 'ops-gl-sub-title', '2. Điều kiện Thưởng / Phạt KPI (+/-5%)'));
    const kpiGrid = el(doc, 'div', 'ops-grid-2');

    const fBonus = el(doc, 'label', 'ops-field');
    fBonus.appendChild(el(doc, 'span', 'ops-label', 'Thưởng đạt / vượt KPI (%)'));
    const iBonus = doc.createElement('input');
    iBonus.type = 'number';
    iBonus.min = '0';
    iBonus.max = '50';
    iBonus.step = '0.5';
    iBonus.className = 'ops-input';
    iBonus.value = String(policyDraft.kpiBonusPct ?? 5);
    iBonus.disabled = !canMutate;
    iBonus.addEventListener('input', () => { policyDraft.kpiBonusPct = Number(iBonus.value) || 0; });
    fBonus.appendChild(iBonus);

    const fPen = el(doc, 'label', 'ops-field');
    fPen.appendChild(el(doc, 'span', 'ops-label', 'Mức phạt khi không đạt KPI (%)'));
    const iPen = doc.createElement('input');
    iPen.type = 'number';
    iPen.min = '0';
    iPen.max = '50';
    iPen.step = '0.5';
    iPen.className = 'ops-input';
    iPen.value = String(policyDraft.kpiPenaltyPct ?? 5);
    iPen.disabled = !canMutate || !policyDraft.kpiPenaltyEnabled;
    iPen.addEventListener('input', () => { policyDraft.kpiPenaltyPct = Number(iPen.value) || 0; });
    fPen.appendChild(iPen);
    kpiGrid.append(fBonus, fPen);

    const penToggleLbl = el(doc, 'label', 'ops-gl-checkbox-row');
    const penCb = doc.createElement('input');
    penCb.type = 'checkbox';
    penCb.checked = policyDraft.kpiPenaltyEnabled === true;
    penCb.disabled = !canMutate;
    penCb.setAttribute('data-field', 'kpiPenaltyEnabled');
    penCb.addEventListener('change', () => {
      policyDraft.kpiPenaltyEnabled = penCb.checked;
      render();
    });
    penToggleLbl.append(penCb, el(doc, 'span', '', 'Bật trừ phạt KPI 5% trên bảng hoa hồng (tắt nếu công ty xử lý phạt qua bảng lương riêng)'));
    kpiBox.append(kpiGrid, penToggleLbl);
    card.appendChild(kpiBox);

    // Block C: Mentorship Pairs (CONFIG-ONLY — 4 threshold rules pending)
    const mentorBox = el(doc, 'div', 'ops-gl-subblock');
    const mHead = el(doc, 'div', 'ops-fin-card-top');
    mHead.appendChild(el(doc, 'h3', 'ops-gl-sub-title', '3. Cấu hình Người hướng dẫn (10% năm đầu / ngưỡng 6 triệu)'));
    if (canMutate) {
      const addMentorBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', '+ Thêm cặp Người hướng dẫn');
      addMentorBtn.type = 'button';
      addMentorBtn.addEventListener('click', () => {
        policyDraft.mentorshipConfigs.push({
          mentorStaffId: '',
          menteeStaffId: '',
          startDate: todayIso(),
          firstYearRatePct: '10',
          minMonthlyProfitVnd: '6000000'
        });
        render();
      });
      mHead.appendChild(addMentorBtn);
    }
    mentorBox.appendChild(mHead);

    const mentorNotice = el(
      doc,
      'div',
      'ops-alert ops-alert-amber',
      'Chỉ lưu cấu hình, chưa tự tính tiền do chờ chốt 4 quy tắc ngưỡng'
    );
    mentorNotice.setAttribute('data-mentorship-config-only', 'true');
    mentorNotice.style.marginBottom = '0';
    mentorBox.appendChild(mentorNotice);

    if (!policyDraft.mentorshipConfigs.length) {
      mentorBox.appendChild(el(doc, 'p', 'ops-help', 'Chưa khai báo cặp Người hướng dẫn (mentorStaffId -> menteeStaffId) nào.'));
    } else {
      policyDraft.mentorshipConfigs.forEach((m, idx) => {
        const row = el(doc, 'div', 'ops-fin-policy-row');

        const iMentor = doc.createElement('input');
        iMentor.type = 'text';
        iMentor.className = 'ops-input';
        iMentor.placeholder = 'Mã NV Hướng dẫn (NV001)';
        iMentor.value = m.mentorStaffId;
        iMentor.disabled = !canMutate;
        iMentor.addEventListener('input', () => { m.mentorStaffId = iMentor.value.toUpperCase(); });

        const iMentee = doc.createElement('input');
        iMentee.type = 'text';
        iMentee.className = 'ops-input';
        iMentee.placeholder = 'Mã NV Được hướng dẫn (NV006)';
        iMentee.value = m.menteeStaffId;
        iMentee.disabled = !canMutate;
        iMentee.addEventListener('input', () => { m.menteeStaffId = iMentee.value.toUpperCase(); });

        const iStart = doc.createElement('input');
        iStart.type = 'date';
        iStart.className = 'ops-input';
        iStart.value = m.startDate;
        iStart.disabled = !canMutate;
        iStart.addEventListener('change', () => { m.startDate = iStart.value; });

        const iPct = doc.createElement('input');
        iPct.type = 'number';
        iPct.className = 'ops-input';
        iPct.placeholder = '10%';
        iPct.value = m.firstYearRatePct;
        iPct.disabled = !canMutate;
        iPct.addEventListener('input', () => { m.firstYearRatePct = iPct.value; });

        const iMin = doc.createElement('input');
        iMin.type = 'number';
        iMin.className = 'ops-input';
        iMin.placeholder = 'Ngưỡng 6000000';
        iMin.value = m.minMonthlyProfitVnd;
        iMin.disabled = !canMutate;
        iMin.addEventListener('input', () => { m.minMonthlyProfitVnd = iMin.value; });

        row.append(iMentor, iMentee, iStart, iPct, iMin);
        if (canMutate) {
          const delBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Xóa');
          delBtn.type = 'button';
          delBtn.addEventListener('click', () => {
            policyDraft.mentorshipConfigs.splice(idx, 1);
            render();
          });
          row.appendChild(delBtn);
        }
        mentorBox.appendChild(row);
      });
    }
    card.appendChild(mentorBox);

    // Notes + Save button
    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú chính sách'));
    const iNote = doc.createElement('input');
    iNote.type = 'text';
    iNote.className = 'ops-input';
    iNote.value = policyDraft.notes;
    iNote.disabled = !canMutate;
    iNote.placeholder = 'VD: Áp dụng từ quý 1, chờ chốt 4 quy tắc ngưỡng Người hướng dẫn...';
    iNote.addEventListener('input', () => { policyDraft.notes = iNote.value; });
    fNote.appendChild(iNote);
    card.appendChild(fNote);

    if (canMutate) {
      const saveRow = el(doc, 'div', 'ops-fin-modal-actions');
      const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', savingPolicy ? 'Đang lưu...' : 'Lưu cấu hình Chính sách');
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'save-commission-policy');
      saveBtn.disabled = savingPolicy;
      saveBtn.addEventListener('click', () => handleSavePolicy());
      saveRow.appendChild(saveBtn);
      card.appendChild(saveRow);
    }

    wrap.appendChild(card);
    return wrap;
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';
    root.setAttribute('data-active-comm-tab', activeTab);
    root.setAttribute('data-comm-month', filters.month || '');
    root.setAttribute('data-comm-branch', filters.branch || '');

    const cfg = ctx.bootstrap?.config || {};
    const finCfg = cfg.financeLiveConfig || {};
    const ruleConfigured = boardResponse?.ruleConfigured !== undefined
      ? Boolean(boardResponse.ruleConfigured)
      : (boardResponse?.commissionRuleConfigured !== undefined
          ? Boolean(boardResponse.commissionRuleConfigured)
          : Boolean(finCfg.commissionRuleConfigured));
    const canLockOrder = resolveCanLockOrder(actor, cfg, boardResponse);
    const canApproveCommission = resolveCanApproveCommission(actor, cfg, boardResponse);

    // 1. Header (Mẫu 5)
    const head = el(doc, 'div', 'ops-fin-m1-head');
    const hLeft = el(doc, 'div', '');
    hLeft.append(
      el(doc, 'h1', 'ops-fin-m1-title', 'Hoa hồng'),
      el(doc, 'p', 'ops-fin-m1-sub', 'Theo từng nhân viên và kỳ đối soát')
    );

    const hRight = el(doc, 'div', 'ops-fin-m1-head-actions');
    const sim2027Btn = el(
      doc,
      'button',
      'ops-btn ops-btn-outline ops-btn-sm',
      sim2027Loading ? 'Đang chạy thử 2027...' : 'Chạy thử nghiệm thu bộ dữ liệu giả 2027'
    );
    sim2027Btn.type = 'button';
    sim2027Btn.setAttribute('data-action', 'simulate-commission-2027');
    sim2027Btn.disabled = sim2027Loading;
    sim2027Btn.addEventListener('click', () => handleRunSimulation2027());

    const policyBtn = el(
      doc,
      'button',
      `ops-btn ${activeTab === 'policy' ? 'ops-fin-btn-terracotta' : 'ops-btn-outline'} ops-btn-sm`,
      activeTab === 'policy' ? 'Về bảng Hoa hồng' : 'Cấu hình Chính sách HH / KPI / Mentor'
    );
    policyBtn.type = 'button';
    policyBtn.setAttribute('data-action', 'toggle-policy-config');
    policyBtn.addEventListener('click', () => {
      if (activeTab === 'policy') {
        activeTab = 'approved';
        render();
      } else {
        activeTab = 'policy';
        if (!policiesLoaded) loadPolicies();
        else render();
      }
    });

    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Tải lại');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => {
      if (activeTab === 'policy') loadPolicies();
      else loadBoard();
    });
    hRight.append(sim2027Btn, policyBtn, refreshBtn);
    head.append(hLeft, hRight);
    root.appendChild(head);

    if (!canMutate) {
      const ro = el(doc, 'div', 'ops-fin-readonly-strip');
      ro.setAttribute('data-readonly-finance', 'true');
      ro.append(createCommSvgIcon(doc, 'lock'), el(doc, 'span', '', 'Chế độ Chỉ xem (chỉ Kế toán được duyệt hoa hồng, khóa đơn hoặc sửa chính sách)'));
      root.appendChild(ro);
    }

    // Carry-Forward Adjustment Variance Alert Banner (closed period changes)
    const carryForwardList = Array.isArray(boardResponse?.carryForwardAdjustments)
      ? boardResponse.carryForwardAdjustments
      : (Array.isArray(boardResponse?.commissionVarianceAlerts) ? boardResponse.commissionVarianceAlerts : []);
    if (carryForwardList.length > 0) {
      const cfWarn = el(doc, 'div', 'ops-alert ops-alert-amber');
      cfWarn.setAttribute('data-carry-forward-alert', 'true');
      cfWarn.style.marginBottom = '0';
      cfWarn.appendChild(el(
        doc,
        'strong',
        '',
        `Cảnh báo rà chênh lệch hoa hồng: Phát hiện ${carryForwardList.length} bút toán điều chỉnh chuyển kỳ từ kỳ kế toán đã chốt.`
      ));
      const ul = el(doc, 'div', 'ops-help');
      ul.style.marginTop = '4px';
      ul.textContent = carryForwardList
        .slice(0, 5)
        .map((c) => `${c.orderCode || c.periodKey || 'Kỳ chốt'}: ${formatVnd(c.deltaAmount ?? c.amount ?? 0)} (${c.reason || 'Chuyển kỳ'})`)
        .join(' · ');
      cfWarn.appendChild(ul);
      root.appendChild(cfWarn);
    }

    // 2. Segmented 3-Tab Bar (Mẫu 5: Chờ duyệt | Đã chốt | Đã chi)
    const segBar = el(doc, 'div', 'ops-fin-seg-tabs');
    [
      { key: 'pending', label: 'Chờ duyệt' },
      { key: 'approved', label: 'Đã chốt' },
      { key: 'paid', label: 'Đã chi' }
    ].forEach((t) => {
      const b = el(doc, 'button', `ops-fin-seg-btn${activeTab === t.key ? ' is-active' : ''}`, t.label);
      b.type = 'button';
      b.setAttribute('data-comm-tab', t.key);
      b.addEventListener('click', () => {
        activeTab = t.key;
        pageState.resetVisibleLimit();
        render();
      });
      segBar.appendChild(b);
    });
    root.appendChild(segBar);

    if (activeTab === 'policy') {
      root.appendChild(buildPolicyConfigPanel());
      return;
    }

    const commission2027Rows = Array.isArray(sim2027Result?.rows)
      ? sim2027Result.rows
      : (Array.isArray(boardResponse?.commission2027Rows) ? boardResponse.commission2027Rows : null);
    if (commission2027Rows && commission2027Rows.length > 0) {
      root.appendChild(buildCommission2027TableSection(commission2027Rows, {
        dryRun: sim2027Result ? sim2027Result.dryRun : true,
        payoutPeriod: sim2027Result?.payoutPeriod || boardResponse?.payoutPeriod || filters.month,
        adjustments: sim2027Result?.adjustments || boardResponse?.commission2027Adjustments || []
      }));
    } else if (sim2027Error) {
      root.appendChild(el(doc, 'div', 'ops-alert ops-alert-red', sim2027Error));
    }

    // Flatten & compute order view models; EXCLUDE full cancelled orders from active commission payout summary totals
    const rawGroups = normalizeStaffGroups(boardResponse || {});
    const allVms = [];
    for (const grp of rawGroups) {
      for (const o of grp.orders) {
        const vm = computeOrderViewModel(o, ruleConfigured);
        if (!vm.salesName) vm.salesName = grp.salesName;
        if (!vm.branch) vm.branch = grp.branch;
        allVms.push(vm);
      }
    }

    const activeVms = allVms.filter((vm) => !vm.isCancelled);
    const cancelledExcludedCount = allVms.length - activeVms.length;

    const approvedUnpaidSum = activeVms
      .filter((vm) => vm.approvalStatus === 'approved' && vm.payoutStatus !== 'paid' && vm.salesCommissionAmount !== null)
      .reduce((s, vm) => s + vm.salesCommissionAmount, 0);
    const missingDataCount = activeVms.filter((vm) => vm.calcStatus === 'missing_data' || vm.baseProfit === null).length;

    // 3. 2-Column KPI Summary Cards (Mẫu 5: ĐÃ CHỐT, CHƯA CHI | CHỜ TÍNH SỐ TIỀN)
    const kpi2 = el(doc, 'div', 'ops-fin-m-kpi-2');
    const k1 = el(doc, 'div', 'ops-fin-m-kpi-card');
    k1.setAttribute('data-comm-summary-approved-unpaid', String(approvedUnpaidSum));
    k1.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'ĐÃ CHỐT, CHƯA CHI'),
      el(doc, 'div', 'ops-fin-m-kpi-val', ruleConfigured ? formatVnd(approvedUnpaidSum) : 'Chờ công thức')
    );
    const k2 = el(doc, 'div', 'ops-fin-m-kpi-card');
    k2.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CHỜ TÍNH SỐ TIỀN'),
      el(doc, 'div', 'ops-fin-m-kpi-val is-terracotta', `${missingDataCount} đơn`)
    );
    kpi2.append(k1, k2);
    root.appendChild(kpi2);

    if (cancelledExcludedCount > 0) {
      const cancelExclNote = el(
        doc,
        'div',
        'ops-alert ops-alert-amber',
        `Đã loại trừ ${cancelledExcludedCount} đơn ĐÃ HỦY khỏi tổng hoa hồng chi trả (đơn hủy một phần chỉ tính trên phần dịch vụ còn hiệu lực).`
      );
      cancelExclNote.setAttribute('data-cancelled-excluded-note', String(cancelledExcludedCount));
      root.appendChild(cancelExclNote);
    }

    if (!ruleConfigured) {
      const warnCard = el(doc, 'div', 'ops-fin-banner-warn');
      warnCard.setAttribute('data-comm-rule-warning', 'true');
      const wb = el(doc, 'div', '');
      wb.append(
        el(doc, 'div', 'ops-fin-banner-title', 'Chưa chốt công thức hoa hồng (ruleConfigured: false)'),
        el(doc, 'p', 'ops-fin-banner-desc', 'Kế toán chưa xác nhận tỷ lệ chia hoa hồng trong cấu hình tài chính. Thiếu NET hoặc chưa chốt công thức vẫn cho phép Kế toán duyệt trạng thái đơn.')
      );
      warnCard.appendChild(wb);
      root.appendChild(warnCard);
    }

    // 4. Search + Filter Bar (Mẫu 5)
    const searchRow = el(doc, 'div', 'ops-fin-search-row');
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap');
    searchBox.appendChild(createCommSvgIcon(doc, 'search'));
    const iQuery = doc.createElement('input');
    iQuery.type = 'search';
    iQuery.className = 'ops-fin-search-input';
    iQuery.placeholder = 'Tìm Sales, mã đơn, văn phòng...';
    iQuery.value = filters.query;
    iQuery.addEventListener('input', () => {
      filters.query = iQuery.value;
      pageState.resetVisibleLimit();
      render();
    });
    searchBox.appendChild(iQuery);

    const filtBtn = el(doc, 'button', `ops-fin-filter-btn${filterOpen ? ' is-active' : ''}`);
    filtBtn.type = 'button';
    filtBtn.append(createCommSvgIcon(doc, 'filter'), el(doc, 'span', '', 'Bộ lọc'));
    filtBtn.addEventListener('click', () => {
      filterOpen = !filterOpen;
      render();
    });
    searchRow.append(searchBox, filtBtn);
    root.appendChild(searchRow);

    if (filterOpen) {
      const filterCard = el(doc, 'section', 'ops-card ops-fin-filter-grid');
      const fMonth = el(doc, 'label', 'ops-field');
      fMonth.appendChild(el(doc, 'span', 'ops-label', 'Kỳ tháng'));
      const iMonth = doc.createElement('input');
      iMonth.type = 'month';
      iMonth.className = 'ops-input';
      iMonth.value = filters.month;
      iMonth.addEventListener('change', () => { filters.month = iMonth.value; pageState.resetVisibleLimit(); loadBoard(); });
      fMonth.appendChild(iMonth);

      const fLock = el(doc, 'label', 'ops-field');
      fLock.appendChild(el(doc, 'span', 'ops-label', 'Trạng thái khóa'));
      const sLock = doc.createElement('select');
      sLock.className = 'ops-select';
      [
        { v: 'all', t: 'Tất cả đơn' },
        { v: 'locked', t: 'Đã khóa' },
        { v: 'unlocked', t: 'Đang mở' },
        { v: 'blocked', t: 'Thiếu NET / cảnh báo' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.v;
        o.textContent = opt.t;
        if (filters.lockFilter === opt.v) o.selected = true;
        sLock.appendChild(o);
      });
      sLock.addEventListener('change', () => { filters.lockFilter = sLock.value; pageState.resetVisibleLimit(); render(); });
      fLock.appendChild(sLock);
      filterCard.append(fMonth, fLock);

      if (canViewAllBranches) {
        const fBranch = el(doc, 'label', 'ops-field');
        fBranch.appendChild(el(doc, 'span', 'ops-label', 'Chi nhánh / Văn phòng'));
        const iBranch = doc.createElement('input');
        iBranch.type = 'text';
        iBranch.className = 'ops-input';
        iBranch.placeholder = 'VPĐN, VPPT, VPHN...';
        iBranch.value = filters.branch;
        iBranch.addEventListener('change', () => { filters.branch = iBranch.value.trim(); pageState.resetVisibleLimit(); loadBoard(); });
        fBranch.appendChild(iBranch);
        filterCard.appendChild(fBranch);
      }
      root.appendChild(filterCard);
    }

    // 5. Filter active (non-full-cancelled) orders by activeTab + query
    const qLower = filters.query.trim().toLowerCase();
    const seenComm = new Set();
    const visibleVms = activeVms.filter((vm) => {
      const dedupeKey = String(vm.orderCode || vm.commissionId || '').trim().toUpperCase();
      if (dedupeKey) {
        if (seenComm.has(dedupeKey)) return false;
        seenComm.add(dedupeKey);
      }
      if (activeTab === 'pending' && (vm.approvalStatus === 'approved' || vm.payoutStatus === 'paid')) return false;
      if (activeTab === 'approved' && (vm.approvalStatus !== 'approved' || vm.payoutStatus === 'paid')) return false;
      if (activeTab === 'paid' && vm.payoutStatus !== 'paid') return false;
      if (filters.lockFilter === 'locked' && !vm.isLocked) return false;
      if (filters.lockFilter === 'unlocked' && vm.isLocked) return false;
      if (filters.lockFilter === 'blocked' && vm.blockers.length === 0 && vm.baseProfit !== null) return false;
      if (qLower) {
        const hay = `${vm.orderCode} ${vm.salesName} ${vm.salesEmail} ${vm.branch} ${vm.guestRepName}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const sliced = pageState.slice(visibleVms);

    root.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', 'ĐỐI SOÁT HOA HỒNG'));
    root.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: sliced.totalCount,
        shownCount: sliced.shownCount,
        unitLabel: 'đơn hoa hồng',
        pageSize: sliced.pageSize,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageState.setPageSize(nextSize);
          render();
        }
      })
    );

    if (!visibleVms.length) {
      root.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có đơn hàng nào khớp trạng thái hoa hồng hiện tại.'));
    } else {
      const cardsWrap = el(doc, 'div', 'ops-form-stack');
      for (const vm of sliced.items) {
        const isMissing = vm.baseProfit === null || vm.calcStatus === 'missing_data';
        const card = el(doc, 'article', `ops-fin-m-card${vm.isPartiallyCancelled ? ' tt-ops-card-cancelled' : ''}`);
        card.setAttribute('data-order-code', vm.orderCode);
        card.setAttribute('data-order-locked', vm.isLocked ? 'true' : 'false');
        card.setAttribute('data-commission-status', vm.approvalStatus);
        card.setAttribute('data-lock-comm-combo', vm.comboCode);
        if (vm.isPartiallyCancelled) {
          card.style.borderLeft = '3px solid #9f1239';
        }

        const top = el(doc, 'div', 'ops-fin-m-card-top');
        const topTags = el(doc, 'div', 'ops-fin-inline-flex');
        let badgeTxt = 'CHỜ DUYỆT';
        let badgeCls = 'is-peach';
        if (vm.payoutStatus === 'paid') {
          badgeTxt = 'ĐÃ CHI';
          badgeCls = 'is-mint';
        } else if (vm.approvalStatus === 'approved') {
          badgeTxt = isMissing ? 'CHỜ TÍNH SỐ TIỀN' : 'ĐÃ CHỐT';
          badgeCls = isMissing ? 'is-peach' : 'is-mint';
        } else if (vm.approvalStatus === 'rejected') {
          badgeTxt = 'KHÔNG DUYỆT';
          badgeCls = 'is-peach';
        }
        topTags.appendChild(el(doc, 'span', `ops-fin-pill-tag ${badgeCls}`, badgeTxt));
        if (vm.isPartiallyCancelled) {
          const partBadge = el(doc, 'span', 'ops-fin-pill-tag', 'HỦY MỘT PHẦN');
          partBadge.setAttribute('data-cancel-badge', 'partially_cancelled');
          partBadge.style.background = '#FFE4E6';
          partBadge.style.color = '#9F1239';
          topTags.appendChild(partBadge);
        }
        top.appendChild(topTags);

        if (vm.salesCommissionAmount !== null && Number.isFinite(vm.salesCommissionAmount)) {
          top.appendChild(el(doc, 'strong', 'ops-fin-m-amount', formatVnd(vm.salesCommissionAmount)));
        } else if (vm.baseProfit !== null && Number.isFinite(vm.baseProfit)) {
          top.appendChild(el(doc, 'span', 'ops-help', `LN nền: ${formatVnd(vm.baseProfit)}`));
        } else {
          top.appendChild(el(doc, 'span', 'ops-help', 'Chờ NET'));
        }
        card.appendChild(top);

        const codeBtn = el(doc, 'button', 'ops-fin-m-code-btn', vm.orderCode || '—');
        codeBtn.type = 'button';
        codeBtn.addEventListener('click', () => ctx.onOpenOrderDetail?.(vm.orderCode));
        card.appendChild(codeBtn);

        card.appendChild(el(
          doc,
          'div',
          'ops-fin-m-meta',
          [`NVPT: ${vm.salesName || vm.salesEmail || '—'}`, vm.branch].filter(Boolean).join(' \u00b7 ')
        ));

        if (vm.warnings.length > 0 && vm.approvalStatus !== 'approved') {
          const warnWrap = el(doc, 'div', 'ops-comm-blockers');
          for (const wCode of vm.warnings) {
            warnWrap.appendChild(el(doc, 'div', 'ops-comm-blocker-item', `Cảnh báo (${wCode}): ${describeBlocker(wCode)}`));
          }
          card.appendChild(warnWrap);
        }

        // #7.5 Two separate independent columns/controls: Khóa đơn vs Duyệt hoa hồng (4 combinations supported)
        const ctrlCols = el(doc, 'div', 'ops-comm-independent-cols');
        ctrlCols.setAttribute('data-independent-controls', 'true');
        ctrlCols.style.display = 'grid';
        ctrlCols.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
        ctrlCols.style.gap = '10px';
        ctrlCols.style.marginTop = '10px';
        ctrlCols.style.padding = '8px 10px';
        ctrlCols.style.borderRadius = '10px';
        ctrlCols.style.background = '#FAF8F5';
        ctrlCols.style.border = '1px solid #EAE2E5';

        // Column 1: Khóa đơn (independent inline SVG lock icon + lock/unlock control)
        const lockCol = el(doc, 'div', 'ops-comm-col-lock');
        lockCol.setAttribute('data-control-col', 'order-lock');
        lockCol.style.display = 'flex';
        lockCol.style.flexDirection = 'column';
        lockCol.style.gap = '6px';
        lockCol.appendChild(el(doc, 'span', 'ops-label', 'Khóa đơn'));

        const lockStateRow = el(doc, 'div', 'ops-fin-inline-flex');
        lockStateRow.style.alignItems = 'center';
        lockStateRow.style.gap = '6px';
        if (vm.isLocked) {
          const lockTip = 'Đơn đã khóa — chỉ Kế toán có quyền Mở khóa mới sửa được';
          const lockInd = el(doc, 'span', 'ops-comm-lock-indicator');
          lockInd.setAttribute('data-order-locked', 'true');
          lockInd.setAttribute('title', lockTip);
          lockInd.setAttribute('aria-label', lockTip);
          lockInd.style.display = 'inline-flex';
          lockInd.style.alignItems = 'center';
          lockInd.style.gap = '4px';
          lockInd.style.color = '#9F1239';
          lockInd.style.fontWeight = '700';
          lockInd.style.fontSize = '12.5px';
          lockInd.append(createCommSvgIcon(doc, 'lock'), el(doc, 'span', '', 'Đã khóa'));
          lockStateRow.appendChild(lockInd);
        } else {
          const openTxt = el(doc, 'span', 'ops-help', 'Đang mở');
          openTxt.setAttribute('data-order-locked', 'false');
          lockStateRow.appendChild(openTxt);
        }
        if (canLockOrder) {
          if (vm.isLocked) {
            const unlockBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Mở khóa đơn');
            unlockBtn.type = 'button';
            unlockBtn.setAttribute('data-action', 'unlock-order');
            unlockBtn.disabled = busyOrderCode === vm.orderCode;
            unlockBtn.addEventListener('click', () => openUnlockModal(vm));
            lockStateRow.appendChild(unlockBtn);
          } else {
            const lockBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Khóa đơn');
            lockBtn.type = 'button';
            lockBtn.setAttribute('data-action', 'lock-order');
            lockBtn.disabled = busyOrderCode === vm.orderCode;
            lockBtn.addEventListener('click', () => handleLockOrder(vm));
            lockStateRow.appendChild(lockBtn);
          }
        }
        lockCol.appendChild(lockStateRow);

        // Column 2: Duyệt hoa hồng (independent commission approval status + controls)
        const commCol = el(doc, 'div', 'ops-comm-col-approval');
        commCol.setAttribute('data-control-col', 'commission-approval');
        commCol.style.display = 'flex';
        commCol.style.flexDirection = 'column';
        commCol.style.gap = '6px';
        commCol.appendChild(el(doc, 'span', 'ops-label', 'Duyệt hoa hồng'));

        const commStateRow = el(doc, 'div', 'ops-fin-inline-flex');
        commStateRow.style.alignItems = 'center';
        commStateRow.style.gap = '6px';
        const commStateLabel = vm.approvalStatus === 'approved'
          ? 'Đã duyệt'
          : (vm.approvalStatus === 'rejected' ? 'Không duyệt' : 'Chờ duyệt');
        const commStateEl = el(doc, 'span', 'ops-help', commStateLabel);
        commStateEl.setAttribute('data-comm-approval-state', vm.approvalStatus);
        commStateRow.appendChild(commStateEl);

        if (canApproveCommission) {
          const approveBtn = el(doc, 'button', `tt-ol-comm-btn is-approve${vm.approvalStatus === 'approved' ? ' is-active' : ''}`);
          approveBtn.type = 'button';
          approveBtn.setAttribute('data-action', 'approve-commission');
          approveBtn.disabled = busyOrderCode === vm.orderCode;
          approveBtn.append(createCommSvgIcon(doc, 'check'), doc.createTextNode(busyOrderCode === vm.orderCode ? '...' : 'Duyệt'));
          approveBtn.addEventListener('click', () => handleCommissionDecision(vm, 'approved'));

          const rejectBtn = el(doc, 'button', `tt-ol-comm-btn is-reject${vm.approvalStatus === 'rejected' ? ' is-active' : ''}`);
          rejectBtn.type = 'button';
          rejectBtn.setAttribute('data-action', 'reject-commission');
          rejectBtn.disabled = busyOrderCode === vm.orderCode;
          rejectBtn.append(createCommSvgIcon(doc, 'x'), doc.createTextNode('K.duyệt'));
          rejectBtn.addEventListener('click', () => handleCommissionDecision(vm, 'rejected'));

          commStateRow.append(approveBtn, rejectBtn);
        }
        commCol.appendChild(commStateRow);

        ctrlCols.append(lockCol, commCol);
        card.appendChild(ctrlCols);

        const foot = el(doc, 'div', 'ops-fin-m-card-foot');
        const statusPieces = [];
        if (vm.baseProfit === null) statusPieces.push('Thiếu NET');
        else statusPieces.push(vm.payoutStatus === 'paid' ? 'Đã chi trả' : 'Chưa chi');
        foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', statusPieces.join(' \u00b7 ')));

        const actWrap = el(doc, 'div', 'ops-fin-inline-flex');
        const detailBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', isMissing ? 'Xem dữ liệu' : 'Xem chi tiết');
        detailBtn.type = 'button';
        detailBtn.addEventListener('click', () => ctx.onOpenOrderDetail?.(vm.orderCode));
        actWrap.appendChild(detailBtn);

        foot.appendChild(actWrap);
        card.appendChild(foot);

        if (vm.unlockHistory.length > 0) {
          const histDetails = el(doc, 'details', 'ops-comm-history');
          histDetails.appendChild(el(doc, 'summary', '', `Lịch sử mở khóa (${vm.unlockHistory.length})`));
          const ul = el(doc, 'ul', 'ops-comm-history-list');
          for (const h of vm.unlockHistory) {
            ul.appendChild(el(doc, 'li', '', `${formatDateTimeVi(h.unlockedAt || h.at)} · ${h.unlockedBy || h.by || 'Kế toán'}: ${h.reason || '—'}`));
          }
          histDetails.appendChild(ul);
          card.appendChild(histDetails);
        }

        cardsWrap.appendChild(card);
      }
      root.appendChild(cardsWrap);

      if (sliced.isProgressiveAll && sliced.hasMore) {
        const moreBtn = renderOpsLoadMoreButton({
          doc,
          remainingCount: sliced.remainingCount,
          batchSize: 100,
          unitLabel: 'đơn hoa hồng',
          onLoadMore: () => {
            pageState.loadMore();
            render();
          }
        });
        if (moreBtn) root.appendChild(moreBtn);
      }
    }

    // Bottom mint reminder card (Mẫu 5)
    const mintBox = el(doc, 'div', 'ops-fin-mint-note');
    mintBox.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Đã duyệt không có nghĩa đã chi'),
      el(doc, 'div', 'ops-fin-mint-note-desc', 'Thiếu NET không tự ghi 0 và không cản Kế toán duyệt.')
    );
    root.appendChild(mintBox);
  }

  if (activeTab === 'policy') {
    await Promise.all([loadBoard(), loadPolicies()]);
  } else {
    await loadBoard();
  }

  return () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onKeyDown);
  };
}
