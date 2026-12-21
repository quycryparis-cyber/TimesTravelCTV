/**
 * Times Travel CTV v6.8.13 (#9) — Man Quan ly "Diem & Hang CTV" (src/views/ops/OpsLoyaltyView.js)
 * Export: renderOpsLoyaltyView(hostEl, ctx, params = {})  (lazy dynamic import ONLY from OpsWorkspaceApp.js route 'loyalty' / /KLV)
 * RBAC 3 tiers (enforced again by /api/loyalty-ledger):
 *   - Sales: xem pham vi CTV/don minh phu trach + gan ID CTV khi don CHUA chot.
 *   - Quan ly chi nhanh: xem pham vi chi nhanh + de xuat dieu chinh (co ly do) + gan ID truoc chot.
 *   - Founder/Admin: xem toan he thong + duyet cuoi + doi ID sau chot + cau hinh nguong Vang/Kim cuong (luu phien ban, khong hoi to).
 * Zero Emoji / Dingbat Unicode, Zero external CDN, strictly safe DOM construction (textContent only).
 */

const STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Mọi trạng thái' },
  { value: 'pending_checkout', label: 'Điểm chờ (chưa check-out)' },
  { value: 'pending_credit', label: 'Chờ chốt điểm' },
  { value: 'credited', label: 'Đã cộng điểm' },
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
#tt-ops-root .ops-loy-page { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 100%; font-family: var(--ops-font-sans, 'Be Vietnam Pro', system-ui, sans-serif); }
#tt-ops-root .ops-loy-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
#tt-ops-root .ops-loy-title { margin: 0; font-size: 20px; font-weight: 800; color: var(--ops-ink); }
#tt-ops-root .ops-loy-sub { margin: 4px 0 0; font-size: 13px; color: var(--ops-muted); }
#tt-ops-root .ops-loy-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
#tt-ops-root .ops-loy-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 13px; border-radius: 10px; border: 1px solid var(--ops-border-strong); background: var(--ops-card); color: var(--ops-ink); font: inherit; font-weight: 600; font-size: 13px; cursor: pointer; }
#tt-ops-root .ops-loy-btn:hover { border-color: var(--ops-brand); color: var(--ops-brand); }
#tt-ops-root .ops-loy-btn[disabled] { opacity: 0.55; cursor: not-allowed; }
#tt-ops-root .ops-loy-btn.is-primary { background: var(--ops-brand); border-color: var(--ops-brand); color: #fff; }
#tt-ops-root .ops-loy-btn.is-primary:hover { background: var(--ops-brand-hover); color: #fff; }
#tt-ops-root .ops-loy-btn.is-danger { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-loy-btn.is-sm { padding: 5px 10px; font-size: 12px; }
#tt-ops-root .ops-loy-banner { padding: 10px 14px; border-radius: 12px; font-size: 13px; border: 1px solid var(--ops-border); background: var(--ops-input); color: var(--ops-ink-soft); }
#tt-ops-root .ops-loy-banner.is-pilot { background: var(--ops-amber-bg); border-color: var(--ops-amber-border); color: var(--ops-amber-ink); }
#tt-ops-root .ops-loy-banner.is-error { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-loy-kpis { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; }
#tt-ops-root .ops-loy-kpi { background: var(--ops-card); border: 1px solid var(--ops-border); border-radius: var(--ops-radius-sm, 10px); padding: 10px 12px; }
#tt-ops-root .ops-loy-kpi-label { font-size: 11.5px; font-weight: 700; color: var(--ops-muted); text-transform: uppercase; letter-spacing: 0.03em; }
#tt-ops-root .ops-loy-kpi-value { margin-top: 4px; font-size: 20px; font-weight: 800; color: var(--ops-ink); font-variant-numeric: tabular-nums; }
#tt-ops-root .ops-loy-card { background: var(--ops-card); border: 1px solid var(--ops-border); border-radius: var(--ops-radius); padding: 14px; }
#tt-ops-root .ops-loy-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; align-items: end; }
#tt-ops-root .ops-loy-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
#tt-ops-root .ops-loy-field label { font-size: 12px; font-weight: 700; color: var(--ops-muted); }
#tt-ops-root .ops-loy-input, #tt-ops-root .ops-loy-select, #tt-ops-root .ops-loy-textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--ops-border-strong); border-radius: 10px; background: var(--ops-card); padding: 8px 11px; font: inherit; font-size: 13.5px; color: var(--ops-ink); }
#tt-ops-root .ops-loy-textarea { min-height: 72px; resize: vertical; }
#tt-ops-root .ops-loy-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; align-items: center; }
#tt-ops-root .ops-loy-chip { padding: 6px 12px; border-radius: 999px; border: 1px solid var(--ops-border-strong); background: var(--ops-card); font: inherit; font-size: 12.5px; font-weight: 700; color: var(--ops-ink-soft); cursor: pointer; }
#tt-ops-root .ops-loy-chip.is-on { background: var(--ops-brand-soft); border-color: var(--ops-brand-border); color: var(--ops-brand); }
#tt-ops-root .ops-loy-tabs { display: flex; flex-wrap: wrap; gap: 6px; border-bottom: 1px solid var(--ops-border); }
#tt-ops-root .ops-loy-tab { padding: 9px 14px; border: 0; border-bottom: 3px solid transparent; background: transparent; font: inherit; font-size: 13.5px; font-weight: 700; color: var(--ops-muted); cursor: pointer; }
#tt-ops-root .ops-loy-tab.is-active { color: var(--ops-brand); border-bottom-color: var(--ops-brand); }
#tt-ops-root .ops-loy-table-wrap { width: 100%; overflow-x: auto; }
#tt-ops-root .ops-loy-table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 860px; }
#tt-ops-root .ops-loy-table th { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--ops-border); color: var(--ops-muted); font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; white-space: nowrap; }
#tt-ops-root .ops-loy-table td { padding: 10px 8px; border-bottom: 1px solid var(--ops-border); vertical-align: middle; }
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
  const state = {
    tab: 'ctv',
    loading: false,
    error: '',
    board: null,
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
      dataEnv: params?.dataEnv === 'live' || params?.dataEnv === 'pilot' ? params.dataEnv : bootEnv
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

  function renderFilters(board) {
    const f = state.filters;
    const tiers = Array.isArray(board?.config?.tiers) ? board.config.tiers : [];
    const salesSet = new Set();
    for (const o of (board?.orders || [])) if (o.salesEmail) salesSet.add(o.salesEmail);
    for (const c of (board?.ctvs || [])) if (c.assignedSalesEmail) salesSet.add(c.assignedSalesEmail);
    if (f.salesEmail) salesSet.add(f.salesEmail);

    const qInput = h('input', { class: 'ops-loy-input', type: 'search', placeholder: 'ID CTV, tên hoặc số điện thoại', value: f.q, 'data-loy-filter': 'q' });
    qInput.addEventListener('input', () => { f.q = qInput.value; scheduleReload(); });
    const periodInput = h('input', { class: 'ops-loy-input', type: 'month', value: f.period, 'data-loy-filter': 'period' });
    periodInput.addEventListener('change', () => { f.period = periodInput.value; loadBoard(); });
    const tierSel = h('select', { class: 'ops-loy-select', 'data-loy-filter': 'tierKey' },
      h('option', { value: '', text: 'Mọi hạng' }),
      tiers.map((t) => h('option', { value: t.key, text: t.configured === false ? `${t.label} (Chưa cấu hình)` : t.label })));
    tierSel.value = f.tierKey;
    tierSel.addEventListener('change', () => { f.tierKey = tierSel.value; loadBoard(); });
    const salesSel = h('select', { class: 'ops-loy-select', 'data-loy-filter': 'salesEmail' },
      h('option', { value: '', text: 'Mọi Sales' }),
      Array.from(salesSet).sort().map((e) => h('option', { value: e, text: e })));
    salesSel.value = f.salesEmail;
    salesSel.addEventListener('change', () => { f.salesEmail = salesSel.value; loadBoard(); });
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
      fieldBlock('Hạng', tierSel),
      fieldBlock('Sales phụ trách', salesSel),
      fieldBlock('Nguồn', chanSel),
      fieldBlock('Trạng thái', statusSel)
    ];
    if (board?.actorRole === 'founder_admin') {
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

  function tierPill(c) {
    return h('span', { class: `ops-loy-pill ${c.tierKey === 'DIAMOND' ? 'is-info' : (c.tierKey === 'GOLD' ? 'is-warn' : '')}`, text: c.tierLabel || 'Hạng Bạc' });
  }

  function progressText(c) {
    if (c.nextTierLabel) return `Còn ${fmtNum(c.pointsToNextTier)} điểm lên ${c.nextTierLabel}`;
    const un = Array.isArray(c.unconfiguredTiers) ? c.unconfiguredTiers : [];
    if (un.length) return un.map((t) => `${t.label}: Chưa cấu hình`).join(' · ');
    return 'Hạng cao nhất';
  }

  function td(label, content, cls = '') {
    const cell = h('td', { 'data-label': label, class: cls });
    if (content instanceof Node) cell.appendChild(content);
    else cell.textContent = content === undefined || content === null || content === '' ? '—' : String(content);
    return cell;
  }

  function renderCtvTable(board) {
    const rows = board?.ctvs || [];
    if (!rows.length) return h('div', { class: 'ops-loy-empty', text: 'Chưa có CTV nào khớp bộ lọc trong phạm vi của bạn.' });
    const perms = board?.permissions || {};
    const head = h('thead', {}, h('tr', {}, ['ID CTV', 'Họ tên', 'Hạng', 'Điểm khả dụng', 'Điểm chờ', 'Điểm xét hạng', 'Tiến độ lên hạng', 'Sales', 'Web / Zalo', 'Trạng thái', 'Thao tác'].map((t) => h('th', { text: t }))));
    const body = h('tbody', {}, rows.map((c) => {
      const actions = h('div', { class: 'ops-loy-row-actions' });
      actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm', text: 'Xem đơn', onclick: () => { state.filters.q = c.ctvUid; state.tab = 'orders'; loadBoard(); } }));
      if (perms.canPropose) actions.appendChild(h('button', { type: 'button', class: 'ops-loy-btn is-sm', text: 'Đề xuất điều chỉnh', onclick: () => openPropose(c) }));
      return h('tr', { 'data-ctv-uid': c.ctvUid },
        td('ID CTV', h('span', { class: 'ops-loy-mono', text: c.ctvShortCode || c.ctvUid })),
        td('Họ tên', c.fullName || '—'),
        td('Hạng', tierPill(c)),
        td('Điểm khả dụng', fmtNum(c.usablePoints), 'ops-loy-num'),
        td('Điểm chờ', fmtNum(c.pendingPoints), 'ops-loy-num'),
        td('Điểm xét hạng', fmtNum(c.tierPoints), 'ops-loy-num'),
        td('Tiến độ lên hạng', progressText(c)),
        td('Sales', c.assignedSalesName || c.assignedSalesEmail || '—'),
        td('Web / Zalo', `${fmtNum(c.webOrders)} / ${fmtNum(c.zaloOrders)}`),
        td('Trạng thái', c.needsAdjustment ? h('span', { class: 'ops-loy-pill is-bad', text: 'Cần điều chỉnh' }) : h('span', { class: 'ops-loy-pill is-ok', text: 'Ổn định' })),
        td('Thao tác', actions));
    }));
    return h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'ctv' }, head, body));
  }

  function statusPill(o) {
    const tone = { unassigned: 'is-bad', needs_adjustment: 'is-bad', pending_checkout: 'is-warn', pending_credit: 'is-info', credited: 'is-ok' }[o.status] || '';
    return h('span', { class: `ops-loy-pill ${tone}`, text: o.statusLabel });
  }

  function renderOrderTable(board) {
    const rows = board?.orders || [];
    if (!rows.length) return h('div', { class: 'ops-loy-empty', text: 'Chưa có đơn nào khớp bộ lọc trong phạm vi của bạn.' });
    const perms = board?.permissions || {};
    const head = h('thead', {}, h('tr', {}, ['Mã đơn', 'CTV', 'Nguồn', 'Sales', 'Check-out', 'Đêm phòng', 'Điểm chờ', 'Trạng thái', 'Chốt', 'Thao tác'].map((t) => h('th', { text: t }))));
    const body = h('tbody', {}, rows.map((o) => {
      const actions = h('div', { class: 'ops-loy-row-actions' });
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
    return h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'orders' }, head, body));
  }

  function renderProposalTable(board) {
    const rows = board?.proposals || [];
    if (!rows.length) return h('div', { class: 'ops-loy-empty', text: 'Chưa có đề xuất điều chỉnh nào.' });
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
    return h('div', { class: 'ops-loy-table-wrap' }, h('table', { class: 'ops-loy-table', 'data-loy-table': 'proposals' }, head, body));
  }

  function renderConfigPanel(board) {
    const cfg = board?.config || {};
    const perms = board?.permissions || {};
    const tiers = Array.isArray(cfg.tiers) ? cfg.tiers : [];
    const canEdit = perms.canSaveConfig === true;
    const wrap = h('div', { class: 'ops-loy-card', 'data-loy-config': '1' });
    wrap.appendChild(h('p', { class: 'ops-loy-sub', text: `Phiên bản cấu hình hiện tại: v${fmtNum(cfg.configVersion || 0)}${cfg.effectiveFrom ? ` · hiệu lực từ ${fmtDateVi(cfg.effectiveFrom)}` : ''}. Mỗi lần lưu tạo phiên bản mới, không hồi tố các đơn đã chốt.` }));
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
    const effInput = h('input', { class: 'ops-loy-input', type: 'date', value: '', disabled: !canEdit });
    const saveBtn = h('button', { type: 'button', class: 'ops-loy-btn is-primary', text: 'Lưu phiên bản cấu hình mới', disabled: !canEdit || state.saving });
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
      state.saving = true;
      saveBtn.disabled = true;
      try {
        await client.saveOpsLoyaltyConfig({
          config: {
            pointsPerRoomNight: cfg.pointsPerRoomNight,
            pointValueVnd: cfg.pointValueVnd,
            salesMilestones: cfg.salesMilestones,
            tiers: nextTiers,
            ...(effInput.value ? { effectiveFrom: effInput.value } : {})
          }
        });
        toast('Đã lưu phiên bản cấu hình hạng mới (không hồi tố đơn đã chốt).', 'success');
        state.saving = false;
        await loadBoard();
      } catch (err) {
        state.saving = false;
        saveBtn.disabled = false;
        toast(describeError(err), 'error');
      }
    });
    if (canEdit) {
      wrap.appendChild(h('div', { class: 'ops-loy-filters' }, fieldBlock('Hiệu lực từ ngày (tùy chọn)', effInput), h('div', { class: 'ops-loy-field' }, h('label', { text: ' ' }), saveBtn)));
    } else {
      wrap.appendChild(h('p', { class: 'ops-loy-perm', text: 'Chỉ Founder/Admin được lưu cấu hình ngưỡng hạng. Bạn có thể xem ngưỡng đang áp dụng ở trên.' }));
    }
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
    const role = board?.actorRoleLabel || '';
    const scopeText = SCOPE_TEXT[board?.scope] || '';

    const drainBtn = h('button', { type: 'button', class: 'ops-loy-btn', 'data-loy-action': 'drain', text: 'Chốt điểm đến hạn' });
    drainBtn.addEventListener('click', runDrain);
    const refreshBtn = h('button', { type: 'button', class: 'ops-loy-btn is-primary', text: state.loading ? 'Đang tải...' : 'Làm mới', disabled: state.loading });
    refreshBtn.addEventListener('click', () => loadBoard());

    root.appendChild(h('div', { class: 'ops-loy-head' },
      h('div', {},
        h('h2', { class: 'ops-loy-title', text: 'Điểm & Hạng CTV' }),
        h('p', { class: 'ops-loy-sub', text: `${role ? `Vai trò: ${role}. ` : ''}${scopeText} Điểm chỉ cộng sau check-out và đối soát thu đủ 100% (điểm chờ chuyển sang khả dụng tự động).` })),
      h('div', { class: 'ops-loy-actions' }, drainBtn, refreshBtn)));

    if (state.filters.dataEnv === 'pilot') {
      root.appendChild(h('div', { class: 'ops-loy-banner is-pilot', text: 'Đang xem dữ liệu Pilot: điểm được cô lập hoàn toàn (tiền tố pilot__), không ảnh hưởng điểm chạy thật.' }));
    }
    if (state.error) root.appendChild(h('div', { class: 'ops-loy-banner is-error', role: 'alert', text: state.error }));

    root.appendChild(renderKpis(board));
    root.appendChild(renderFilters(board));

    const tabs = [['ctv', 'Bảng điểm CTV'], ['orders', 'Lịch sử theo đơn'], ['proposals', 'Đề xuất điều chỉnh'], ['config', 'Cấu hình hạng']];
    root.appendChild(h('div', { class: 'ops-loy-tabs', role: 'tablist' }, tabs.map(([key, label]) => {
      const b = h('button', { type: 'button', role: 'tab', 'data-loy-tab': key, class: `ops-loy-tab${state.tab === key ? ' is-active' : ''}`, 'aria-selected': String(state.tab === key), text: label });
      b.addEventListener('click', () => { state.tab = key; render(); });
      return b;
    })));

    let panel;
    if (state.loading && !board) panel = h('div', { class: 'ops-loy-empty', text: 'Đang tải dữ liệu Điểm & Hạng...' });
    else if (!board) panel = h('div', { class: 'ops-loy-empty', text: 'Chưa có dữ liệu.' });
    else if (state.tab === 'orders') panel = h('div', { class: 'ops-loy-card' }, renderOrderTable(board));
    else if (state.tab === 'proposals') panel = h('div', { class: 'ops-loy-card' }, renderProposalTable(board));
    else if (state.tab === 'config') panel = renderConfigPanel(board);
    else panel = h('div', { class: 'ops-loy-card' }, renderCtvTable(board));
    root.appendChild(panel);
    if (board) root.appendChild(h('p', { class: 'ops-loy-perm', text: permissionNote(board) }));
    if (board?.truncated?.ctvs || board?.truncated?.orders) {
      root.appendChild(h('p', { class: 'ops-loy-perm', text: 'Danh sách đã được rút gọn ở 200 dòng đầu. Hãy dùng bộ lọc để thu hẹp kết quả.' }));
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
