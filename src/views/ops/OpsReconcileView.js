/**
 * Times Travel CTV v6.8.2 — Bank Statement Reconciliation, N-N Allocation & Confirm-Gated Reversal
 * (src/views/ops/OpsReconcileView.js)
 *  - Red top alert banner for overdue REVERSAL_PENDING_REVIEW (>24h) orders with quick resolveGraceOrder
 *  - Bank statement import (CSV / Excel TSV paste or manual IN/OUT single-row entry)
 *  - Unallocated transactions list with search & filters
 *  - N-N Allocation Panel: 1 tx -> up to 10 orders/call OR N txs -> 1 order
 *  - Automatic drainPendingLoyalty() loop with live progress bar whenever needsDrain === true
 *  - Confirm-Gated Reversal modal (KEEP_GRACE_24H vs REVERSE_NOW + mandatory reason)
 *  - Zero Emoji Unicode, Zero external CDN, returns cleanup function
 */

const MAX_ORDERS_PER_CALL = 10;
const MAX_DRAIN_ITERATIONS = 40;

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function parseMoney(raw) {
  const s = String(raw ?? '').trim().replace(/[đdVNĐvnd\s]/g, '');
  if (!s) return NaN;
  // Support both 1.800.000 and 1,800,000
  const normalized = s.replace(/\./g, '').replace(/,/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n) : NaN;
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

function normalizeDateToIso(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return todayIso();
}

function normalizeDirection(raw, amountHint = 0) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'IN' || u === 'THU' || u === 'CREDIT' || u === '+' || u === 'VAO' || u === 'VÀO') return 'IN';
  if (u === 'OUT' || u === 'CHI' || u === 'DEBIT' || u === '-' || u === 'RA') return 'OUT';
  return Number(amountHint) < 0 ? 'OUT' : 'IN';
}

function splitDelimitedLine(line, delimiter) {
  if (delimiter === '\t') return line.split('\t').map((c) => c.trim());
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parse pasted bank statement CSV / Excel TSV text into structured bank transactions.
 * Format: Date, Direction (IN/OUT), Amount, BankAccount, TxRef, Description
 */
export function parseBankStatementLines(rawText, { defaultBankAccount = '', defaultDirection = 'IN' } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const delim = line.includes('\t') ? '\t' : (line.includes(';') ? ';' : ',');
    const cols = splitDelimitedLine(line, delim);
    if (cols.length < 2) continue;

    // Skip header line
    const firstLower = cols[0].toLowerCase();
    if (idx === 0 && (firstLower.includes('ngày') || firstLower === 'date' || firstLower === 'txdate')) {
      continue;
    }

    let txDate = todayIso();
    let direction = defaultDirection;
    let amount = NaN;
    let bankAccount = defaultBankAccount;
    let txRef = '';
    let description = '';

    if (cols.length >= 6) {
      txDate = normalizeDateToIso(cols[0]);
      amount = parseMoney(cols[2]);
      direction = normalizeDirection(cols[1], amount);
      bankAccount = cols[3] || defaultBankAccount;
      txRef = cols[4] || '';
      description = cols.slice(5).join(' ');
    } else if (cols.length === 5) {
      txDate = normalizeDateToIso(cols[0]);
      amount = parseMoney(cols[2]);
      direction = normalizeDirection(cols[1], amount);
      txRef = cols[3] || '';
      description = cols[4] || '';
    } else if (cols.length === 4) {
      txDate = normalizeDateToIso(cols[0]);
      amount = parseMoney(cols[2]);
      direction = normalizeDirection(cols[1], amount);
      description = cols[3] || '';
    } else if (cols.length === 3) {
      txDate = normalizeDateToIso(cols[0]);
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

    parsed.push({
      txDate,
      direction,
      amount: absAmt,
      bankAccount: String(bankAccount || defaultBankAccount || 'Tài khoản chính').trim(),
      txRef: String(txRef || `STMT-${txDate.replace(/-/g, '')}-${idx + 1}`).trim(),
      description: String(description || 'Sao kê ngân hàng').trim()
    });
  }

  return parsed;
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

function isAccountantActor(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isAccountant === true || actor.canManageFinance === true) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ['super_admin', 'founder', 'director', 'agm', 'accountant', 'ops_accountant'].includes(role);
}

/**
 * Render the Bank Statement Reconciliation & N-N Allocation screen.
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @param {object} params
 * @returns {Function} cleanup function
 */
export async function renderOpsReconcileView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const rootEl = doc.getElementById('tt-ops-root') || doc.body;
  const canReconcile = isAccountantActor(ctx.actor);

  let destroyed = false;
  let activeModalBackdrop = null;

  let transactions = [];
  let allocations = [];
  let orders = [];
  let graceOrders = [];
  let pendingLoyaltyCount = 0;

  let loading = true;
  let loadError = '';
  let busy = false;

  // UI filter & tab state
  let importTab = 'paste'; // 'paste' | 'manual'
  let importOpen = false;
  let txDirFilter = 'ALL'; // 'ALL' | 'IN' | 'OUT'
  let txStatusFilter = 'UNALLOCATED'; // 'UNALLOCATED' | 'ALL' | 'DONE'
  let txSearch = '';

  // N-N Allocation state
  let allocMode = params.orderCode ? 'N_TO_1' : '1_TO_N'; // '1_TO_N' | 'N_TO_1'
  let selectedTxId = '';
  let oneToNTargets = []; // [{ orderCode, amount }] (max 10)
  let orderSearch1N = '';

  let selectedOrderCodeN1 = String(params.orderCode || '').trim();
  let nTo1TxAmounts = new Map(); // txId -> amount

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
    if (ev.key === 'Escape' && activeModalBackdrop) {
      closeModal();
    }
  }
  doc.addEventListener('keydown', onGlobalKeyDown);

  function cleanup() {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onGlobalKeyDown);
  }

  hostEl.innerHTML = '';
  const container = el(doc, 'div', 'ops-fin-view ops-reconcile-view');
  container.style.display = 'flex';
  container.style.flexDirection = 'column';
  container.style.gap = '14px';
  hostEl.appendChild(container);

  function normalizeTx(raw) {
    const amount = Math.max(0, Math.round(Number(raw?.amount) || 0));
    const allocatedAmount = Math.max(0, Math.round(Number(raw?.allocatedAmount) || 0));
    const remainingAmount = raw?.remainingAmount !== undefined
      ? Math.max(0, Math.round(Number(raw.remainingAmount) || 0))
      : Math.max(0, amount - allocatedAmount);
    return {
      ...raw,
      txId: String(raw?.txId || raw?.id || ''),
      direction: normalizeDirection(raw?.direction, amount),
      amount,
      allocatedAmount,
      remainingAmount,
      bankAccount: String(raw?.bankAccount || 'Tài khoản mặc định'),
      txRef: String(raw?.txRef || raw?.reference || raw?.txId || ''),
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
      const [txRes, ordRes] = await Promise.all([
        ctx.client.listBankTransactions({}),
        ctx.client.listOrders({}).catch(() => ({ orders: [] }))
      ]);
      if (destroyed) return;

      const rawTxList = Array.isArray(txRes?.transactions)
        ? txRes.transactions
        : (Array.isArray(txRes?.items) ? txRes.items : []);
      transactions = rawTxList.map(normalizeTx);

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

      // Combine grace orders from both txRes and orders list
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

      // Keep selectedTxId valid
      if (selectedTxId && !transactions.some((t) => t.txId === selectedTxId && t.remainingAmount > 0)) {
        selectedTxId = '';
        oneToNTargets = [];
      }
      if (!selectedTxId) {
        const firstOpen = transactions.find((t) => t.remainingAmount > 0);
        if (firstOpen) selectedTxId = firstOpen.txId;
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Không thể tải dữ liệu đối soát sao kê';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

  /**
   * Automatically drain pending CTV loyalty credit batches whenever needsDrain === true
   * until remaining === 0 (never exceeds Cloudflare Free 50 subrequest ceiling per call).
   */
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

        if (remaining === 0 || res?.needsDrain === false) {
          break;
        }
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

  function openConfirmGatedReversalModal(alloc) {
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

    // Reversal mode choice
    const modeField = el(doc, 'div', 'ops-field');
    modeField.appendChild(el(doc, 'span', 'ops-label', 'Chọn chế độ xử lý điểm thưởng CTV *'));

    const radioGroup = el(doc, 'div', 'ops-fin-radio-stack');
    radioGroup.style.display = 'flex';
    radioGroup.style.flexDirection = 'column';
    radioGroup.style.gap = '8px';

    let selectedMode = 'KEEP_GRACE_24H';
    const modeOptions = [
      {
        value: 'KEEP_GRACE_24H',
        title: 'KEEP_GRACE_24H — Giữ điểm tạm 24 giờ chờ kiểm tra',
        desc: 'Không trừ điểm CTV ngay, tránh hạ hạng nhấp nháy oan nếu chỉ đảo nhầm giao dịch. Đơn chuyển sang cảnh báo chờ kiểm tra 24 giờ.'
      },
      {
        value: 'REVERSE_NOW',
        title: 'REVERSE_NOW — Thu hồi điểm ngay lập tức',
        desc: 'Thu hồi ngay lập tức số điểm thưởng đã cộng cho đơn này trên sổ điểm CTV và tăng chu kỳ điểm.'
      }
    ];

    const radioInputs = [];
    for (const opt of modeOptions) {
      const card = el(doc, 'label', 'ops-inline-panel');
      card.style.cursor = 'pointer';
      card.style.gap = '4px';
      card.style.borderStyle = 'solid';
      card.style.background = opt.value === selectedMode ? 'var(--ops-brand-soft, #FFF1F5)' : '#FFFFFF';
      card.style.borderColor = opt.value === selectedMode ? 'var(--ops-brand, #A3164B)' : 'var(--ops-border, #E5E7EB)';

      const topLine = el(doc, 'div', '');
      topLine.style.display = 'flex';
      topLine.style.alignItems = 'center';
      topLine.style.gap = '8px';

      const radio = doc.createElement('input');
      radio.type = 'radio';
      radio.name = 'ops-reversal-mode';
      radio.value = opt.value;
      radio.checked = opt.value === selectedMode;
      radioInputs.push({ radio, card, value: opt.value });

      radio.addEventListener('change', () => {
        selectedMode = opt.value;
        for (const r of radioInputs) {
          r.card.style.background = r.value === selectedMode ? 'var(--ops-brand-soft, #FFF1F5)' : '#FFFFFF';
          r.card.style.borderColor = r.value === selectedMode ? 'var(--ops-brand, #A3164B)' : 'var(--ops-border, #E5E7EB)';
        }
      });

      const strong = el(doc, 'strong', '', opt.title);
      strong.style.fontSize = '13px';
      topLine.append(radio, strong);
      card.append(topLine, el(doc, 'span', 'ops-help', opt.desc));
      radioGroup.appendChild(card);
    }
    modeField.appendChild(radioGroup);

    // Mandatory reason
    const reasonField = el(doc, 'label', 'ops-field');
    reasonField.appendChild(el(doc, 'span', 'ops-label', 'Lý do đảo phân bổ (bắt buộc) *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 3;
    reasonInput.placeholder = 'VD: Khách chuyển nhầm mã đơn, cần tách lại sang đơn TIMESBK1215...';
    reasonField.appendChild(reasonInput);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const btnRow = el(doc, 'div', '');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận đảo phân bổ');
    confirmBtn.type = 'submit';
    btnRow.append(cancelBtn, confirmBtn);

    form.append(modeField, reasonField, errBox, btnRow);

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
        toast(
          selectedMode === 'KEEP_GRACE_24H'
            ? `Đã đảo phân bổ đơn ${alloc.orderCode} và giữ điểm tạm 24 giờ chờ kiểm tra.`
            : `Đã đảo phân bổ đơn ${alloc.orderCode} và thu hồi điểm thưởng ngay lập tức.`,
          'success'
        );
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
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-grace-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `Xử lý đơn chờ kiểm tra điểm ${ord.orderCode}`);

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
    for (const o of [
      { value: 'REVERSE_NOW', label: 'REVERSE_NOW — Thu hồi điểm thưởng ngay lập tức' },
      { value: 'KEEP_CREDITED', label: 'KEEP_CREDITED — Xác nhận giữ nguyên điểm đã cộng' }
    ]) {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (o.value === defaultDecision) opt.selected = true;
      decSel.appendChild(opt);
    }
    fDec.appendChild(decSel);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Lý do quyết định (bắt buộc) *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 3;
    reasonInput.placeholder = 'Ghi rõ kết quả đối chiếu thu tiền với khách / CTV...';
    fReason.appendChild(reasonInput);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const btnRow = el(doc, 'div', '');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '8px';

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
        await ctx.client.resolveGraceOrder({
          orderCode: ord.orderCode,
          decision: decSel.value,
          reason
        });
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
    banner.style.borderWidth = '1.5px';

    const title = el(
      doc,
      'strong',
      '',
      overdueList.length > 0
        ? `CẢNH BÁO ĐỎ: ${overdueList.length} đơn đang REVERSAL_PENDING_REVIEW đã QUÁ HẠN 24 giờ (tổng ${graceOrders.length} đơn chờ xử lý điểm)`
        : `Đang có ${graceOrders.length} đơn ở trạng thái REVERSAL_PENDING_REVIEW (giữ điểm tạm 24h chờ kiểm tra)`
    );
    banner.appendChild(title);

    const list = el(doc, 'div', 'ops-fin-grace-list');
    list.style.display = 'flex';
    list.style.flexDirection = 'column';
    list.style.gap = '8px';
    list.style.marginTop = '4px';

    for (const { ord, info } of enriched) {
      const row = el(doc, 'div', 'ops-fin-grace-item');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.flexWrap = 'wrap';
      row.style.gap = '8px';
      row.style.background = '#FFFFFF';
      row.style.border = info.overdue ? '1px solid #DC2626' : '1px solid #FECACA';
      row.style.borderRadius = '10px';
      row.style.padding = '9px 12px';

      const left = el(doc, 'div', '');
      left.style.display = 'flex';
      left.style.flexDirection = 'column';
      left.style.gap = '2px';

      const topLine = el(doc, 'div', '');
      topLine.style.display = 'flex';
      topLine.style.alignItems = 'center';
      topLine.style.flexWrap = 'wrap';
      topLine.style.gap = '8px';

      const codeBtn = el(doc, 'button', 'ops-kpi-edit-btn', ord.orderCode);
      codeBtn.type = 'button';
      codeBtn.style.fontSize = '13.5px';
      codeBtn.addEventListener('click', () => {
        if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(ord.orderCode);
      });

      const badge = el(
        doc,
        'span',
        `ops-status-badge ${info.overdue ? 'ops-status-cancelled' : 'ops-status-waiting_supplier'}`,
        info.label
      );
      topLine.append(codeBtn, badge);

      const meta = el(
        doc,
        'span',
        'ops-help',
        [
          ord.guestRepName ? `Khách: ${ord.guestRepName}` : '',
          ord.ctvName ? `CTV: ${ord.ctvName}` : '',
          `Thực thu: ${formatVnd(ord.actualReceived)} / ${formatVnd(ord.totalReceivable)}`
        ].filter(Boolean).join(' \u00b7 ')
      );
      left.append(topLine, meta);

      const actions = el(doc, 'div', '');
      actions.style.display = 'flex';
      actions.style.flexWrap = 'wrap';
      actions.style.gap = '6px';

      if (canReconcile) {
        const revBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Thu hồi điểm ngay');
        revBtn.type = 'button';
        revBtn.addEventListener('click', () => openResolveGraceModal(ord, 'REVERSE_NOW'));

        const keepBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Giữ điểm đã cộng');
        keepBtn.type = 'button';
        keepBtn.addEventListener('click', () => openResolveGraceModal(ord, 'KEEP_CREDITED'));

        actions.append(revBtn, keepBtn);
      }

      row.append(left, actions);
      list.appendChild(row);
    }

    banner.appendChild(list);
    return banner;
  }

  function buildDrainProgressPanel() {
    if (!drainState.active && !drainState.lastMessage && pendingLoyaltyCount <= 0) return null;
    const box = el(doc, 'section', 'ops-alert ops-alert-blue ops-fin-drain-panel');
    box.style.marginBottom = '0';

    const head = el(doc, 'div', '');
    head.style.display = 'flex';
    head.style.alignItems = 'center';
    head.style.justifyContent = 'space-between';
    head.style.flexWrap = 'wrap';
    head.style.gap = '8px';

    const msg = drainState.active
      ? drainState.lastMessage
      : (drainState.lastMessage || `Có ${pendingLoyaltyCount} đơn/nhóm CTV đang chờ đồng bộ điểm thưởng.`);
    head.appendChild(el(doc, 'strong', '', msg));

    if (!drainState.active && pendingLoyaltyCount > 0 && canReconcile) {
      const manualDrainBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Chạy đồng bộ điểm CTV ngay');
      manualDrainBtn.type = 'button';
      manualDrainBtn.addEventListener('click', async () => {
        await runAutoDrainLoop(pendingLoyaltyCount);
        await loadAllData();
      });
      head.appendChild(manualDrainBtn);
    }

    box.appendChild(head);

    if (drainState.active || drainState.totalEstimate > 0) {
      const pct = drainState.totalEstimate > 0
        ? Math.min(100, Math.round((drainState.processed / drainState.totalEstimate) * 100))
        : (drainState.active ? 25 : 100);
      const track = el(doc, 'div', 'ops-fin-progress-track');
      track.style.width = '100%';
      track.style.height = '8px';
      track.style.borderRadius = '999px';
      track.style.background = '#DBEAFE';
      track.style.overflow = 'hidden';
      track.style.marginTop = '4px';

      const fill = el(doc, 'div', 'ops-fin-progress-fill');
      fill.style.width = `${drainState.active ? Math.max(12, pct) : 100}%`;
      fill.style.height = '100%';
      fill.style.background = '#1D4ED8';
      fill.style.transition = 'width 0.25s ease';
      track.appendChild(fill);
      box.appendChild(track);
    }

    return box;
  }

  function buildImportCard() {
    const card = el(doc, 'section', 'ops-card');
    const topBar = el(doc, 'div', '');
    topBar.style.display = 'flex';
    topBar.style.alignItems = 'center';
    topBar.style.justifyContent = 'space-between';
    topBar.style.flexWrap = 'wrap';
    topBar.style.gap = '10px';

    const left = el(doc, 'div', '');
    left.appendChild(el(doc, 'h2', 'ops-section-title', 'Nạp sao kê ngân hàng (IN / OUT)'));
    left.appendChild(el(doc, 'p', 'ops-help', 'Dán bảng từ Excel/CSV sao kê ngân hàng hoặc nhập tay từng giao dịch để phân bổ vào đơn.'));

    const toggleBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', importOpen ? 'Thu gọn nạp sao kê' : '+ Nạp sao kê mới');
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', () => {
      importOpen = !importOpen;
      render();
    });

    topBar.append(left, toggleBtn);
    card.appendChild(topBar);

    if (!importOpen) return card;

    const tabs = el(doc, 'div', 'ops-tabs');
    tabs.style.marginTop = '12px';
    tabs.style.marginBottom = '12px';

    for (const t of [
      { key: 'paste', label: 'Dán bảng / CSV' },
      { key: 'manual', label: 'Thêm tay từng dòng' }
    ]) {
      const tb = el(doc, 'button', `ops-tab-btn${importTab === t.key ? ' is-active' : ''}`, t.label);
      tb.type = 'button';
      tb.addEventListener('click', () => {
        importTab = t.key;
        render();
      });
      tabs.appendChild(tb);
    }
    card.appendChild(tabs);

    const banks = getConfiguredBanks(ctx);
    const defaultBank = banks[0] || 'Tài khoản chính Times Travel';

    if (importTab === 'paste') {
      const form = el(doc, 'form', 'ops-form-stack');
      const cfgRow = el(doc, 'div', 'ops-grid-2');

      const fBank = el(doc, 'label', 'ops-field');
      fBank.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản ngân hàng mặc định'));
      const bankInput = doc.createElement('input');
      bankInput.type = 'text';
      bankInput.className = 'ops-input';
      bankInput.value = defaultBank;
      bankInput.placeholder = 'VD: VCB - 0011001234567';
      fBank.appendChild(bankInput);

      const fDir = el(doc, 'label', 'ops-field');
      fDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều mặc định nếu dòng thiếu IN/OUT'));
      const dirSel = doc.createElement('select');
      dirSel.className = 'ops-select';
      for (const d of [
        { value: 'IN', label: 'IN — Tiền vào (Thu khách)' },
        { value: 'OUT', label: 'OUT — Tiền ra (Chi NCC)' }
      ]) {
        const opt = doc.createElement('option');
        opt.value = d.value;
        opt.textContent = d.label;
        dirSel.appendChild(opt);
      }
      fDir.appendChild(dirSel);
      cfgRow.append(fBank, fDir);

      const fArea = el(doc, 'label', 'ops-field');
      fArea.appendChild(el(doc, 'span', 'ops-label', 'Dán dữ liệu sao kê (mỗi dòng: Ngày, IN/OUT, Số tiền, TK NH, Mã Ref, Nội dung)'));
      const pasteArea = doc.createElement('textarea');
      pasteArea.className = 'ops-textarea';
      pasteArea.rows = 5;
      pasteArea.placeholder = '2026-12-20, IN, 15000000, VCB-0011, FT26354001, Nguyen Mai An TT TIMESBK1211\n2026-12-20, OUT, 13000000, VCB-0011, FT26354002, TT An Hai Riverside TIMESBK1211';
      fArea.appendChild(pasteArea);

      const previewBox = el(doc, 'div', 'ops-help', 'Chưa có dòng dữ liệu hợp lệ.');
      const submitBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Nạp sao kê (0 dòng)');
      submitBtn.type = 'submit';
      submitBtn.disabled = true;

      const updatePreview = () => {
        const rows = parseBankStatementLines(pasteArea.value, {
          defaultBankAccount: bankInput.value.trim() || defaultBank,
          defaultDirection: dirSel.value
        });
        submitBtn.textContent = `Nạp sao kê (${rows.length} dòng)`;
        submitBtn.disabled = busy || rows.length === 0;
        if (rows.length === 0) {
          previewBox.textContent = 'Chưa có dòng dữ liệu hợp lệ.';
        } else {
          const sumIn = rows.filter((r) => r.direction === 'IN').reduce((s, r) => s + r.amount, 0);
          const sumOut = rows.filter((r) => r.direction === 'OUT').reduce((s, r) => s + r.amount, 0);
          previewBox.textContent = `Nhận diện ${rows.length} giao dịch hợp lệ · Tổng IN: ${formatVnd(sumIn)} · Tổng OUT: ${formatVnd(sumOut)}.`;
        }
      };

      pasteArea.addEventListener('input', updatePreview);
      bankInput.addEventListener('input', updatePreview);
      dirSel.addEventListener('change', updatePreview);

      form.append(cfgRow, fArea, previewBox);
      const actRow = el(doc, 'div', '');
      actRow.style.display = 'flex';
      actRow.style.justifyContent = 'flex-end';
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
          importOpen = false;
          await loadAllData();
        } catch (err) {
          toast(`Không thể nạp sao kê: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });

      card.appendChild(form);
    } else {
      const form = el(doc, 'form', 'ops-form-stack');
      const g1 = el(doc, 'div', 'ops-grid-3');

      const fDir = el(doc, 'label', 'ops-field');
      fDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều giao dịch *'));
      const dirSel = doc.createElement('select');
      dirSel.className = 'ops-select';
      for (const d of [
        { value: 'IN', label: 'IN — Tiền vào (Thu)' },
        { value: 'OUT', label: 'OUT — Tiền ra (Chi)' }
      ]) {
        const opt = doc.createElement('option');
        opt.value = d.value;
        opt.textContent = d.label;
        dirSel.appendChild(opt);
      }
      fDir.appendChild(dirSel);

      const fAmt = el(doc, 'label', 'ops-field');
      fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền (VND) *'));
      const amtInput = doc.createElement('input');
      amtInput.type = 'text';
      amtInput.className = 'ops-input';
      amtInput.inputMode = 'numeric';
      amtInput.placeholder = 'VD: 10000000';
      fAmt.appendChild(amtInput);

      const fDate = el(doc, 'label', 'ops-field');
      fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày giao dịch'));
      const dateInput = doc.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'ops-input';
      dateInput.value = todayIso();
      fDate.appendChild(dateInput);

      g1.append(fDir, fAmt, fDate);

      const g2 = el(doc, 'div', 'ops-grid-2');
      const fBank = el(doc, 'label', 'ops-field');
      fBank.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản ngân hàng'));
      const bankInput = doc.createElement('input');
      bankInput.type = 'text';
      bankInput.className = 'ops-input';
      bankInput.value = defaultBank;
      fBank.appendChild(bankInput);

      const fRef = el(doc, 'label', 'ops-field');
      fRef.appendChild(el(doc, 'span', 'ops-label', 'Mã tham chiếu (FT / Ref)'));
      const refInput = doc.createElement('input');
      refInput.type = 'text';
      refInput.className = 'ops-input';
      refInput.placeholder = 'VD: FT263549981';
      fRef.appendChild(refInput);
      g2.append(fBank, fRef);

      const fDesc = el(doc, 'label', 'ops-field');
      fDesc.appendChild(el(doc, 'span', 'ops-label', 'Nội dung chuyển khoản *'));
      const descInput = doc.createElement('input');
      descInput.type = 'text';
      descInput.className = 'ops-input';
      descInput.placeholder = 'VD: Nguyen Mai An thanh toan booking TIMESBK1211';
      fDesc.appendChild(descInput);

      const saveBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Thêm giao dịch sao kê');
      saveBtn.type = 'submit';
      saveBtn.disabled = busy;
      const actRow = el(doc, 'div', '');
      actRow.style.display = 'flex';
      actRow.style.justifyContent = 'flex-end';
      actRow.appendChild(saveBtn);

      form.append(g1, g2, fDesc, actRow);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy) return;
        const amount = Math.abs(parseMoney(amtInput.value));
        const description = descInput.value.trim();
        if (!Number.isFinite(amount) || amount <= 0) {
          toast('Vui lòng nhập số tiền hợp lệ lớn hơn 0.', 'error');
          return;
        }
        if (!description) {
          toast('Vui lòng nhập nội dung diễn giải giao dịch.', 'error');
          return;
        }
        busy = true;
        saveBtn.disabled = true;
        try {
          await ctx.client.importBankTransactions([{
            direction: dirSel.value,
            amount,
            txDate: dateInput.value || todayIso(),
            bankAccount: bankInput.value.trim() || defaultBank,
            txRef: refInput.value.trim() || `MAN-${Date.now()}`,
            description
          }]);
          toast('Đã thêm giao dịch vào danh sách đối soát.', 'success');
          importOpen = false;
          await loadAllData();
        } catch (err) {
          toast(`Không thể thêm giao dịch: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });

      card.appendChild(form);
    }

    return card;
  }

  function buildAllocationPanel() {
    const card = el(doc, 'section', 'ops-card ops-fin-alloc-panel');
    const head = el(doc, 'div', '');
    head.style.display = 'flex';
    head.style.alignItems = 'center';
    head.style.justifyContent = 'space-between';
    head.style.flexWrap = 'wrap';
    head.style.gap = '10px';
    head.style.marginBottom = '12px';

    const titleWrap = el(doc, 'div', '');
    titleWrap.appendChild(el(doc, 'h2', 'ops-section-title', 'Phân bổ giao dịch N–N'));
    titleWrap.appendChild(el(doc, 'p', 'ops-help', `Hỗ trợ 1 giao dịch chia nhiều đơn (tối đa ${MAX_ORDERS_PER_CALL} đơn/lượt) hoặc nhiều giao dịch ghép vào 1 đơn.`));

    const modeTabs = el(doc, 'div', 'ops-tabs');
    modeTabs.style.marginBottom = '0';
    for (const m of [
      { key: '1_TO_N', label: '1 giao dịch → Nhiều đơn (tối đa 10)' },
      { key: 'N_TO_1', label: 'Nhiều giao dịch → 1 đơn' }
    ]) {
      const btn = el(doc, 'button', `ops-tab-btn${allocMode === m.key ? ' is-active' : ''}`, m.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        allocMode = m.key;
        render();
      });
      modeTabs.appendChild(btn);
    }

    head.append(titleWrap, modeTabs);
    card.appendChild(head);

    const openTxs = transactions.filter((t) => t.remainingAmount > 0);
    const unlockedOrders = orders.filter((o) => o && o.status !== 'cancelled');

    if (allocMode === '1_TO_N') {
      const selectedTx = openTxs.find((t) => t.txId === selectedTxId) || null;

      // Transaction selector
      const txField = el(doc, 'label', 'ops-field');
      txField.appendChild(el(doc, 'span', 'ops-label', '1. Chọn giao dịch sao kê chưa phân bổ hết'));
      const txSel = doc.createElement('select');
      txSel.className = 'ops-select';
      const emptyOpt = doc.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = openTxs.length ? '-- Chọn giao dịch --' : 'Không còn giao dịch nào dư chưa phân bổ';
      txSel.appendChild(emptyOpt);

      for (const tx of openTxs) {
        const opt = doc.createElement('option');
        opt.value = tx.txId;
        opt.textContent = `[${tx.direction}] ${formatDateVi(tx.txDate)} · ${tx.txRef} · Còn lại ${formatVnd(tx.remainingAmount)} — ${tx.description.slice(0, 48)}`;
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
        const hint = el(doc, 'p', 'ops-help', 'Chọn một giao dịch ở trên hoặc bấm "Chọn để phân bổ" từ bảng sao kê bên dưới.');
        hint.style.marginTop = '10px';
        card.appendChild(hint);
        return card;
      }

      // Remaining budget summary
      const usedAmt = oneToNTargets.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
      const afterAmt = selectedTx.remainingAmount - usedAmt;

      const summaryStrip = el(doc, 'div', `ops-alert ${afterAmt < 0 ? 'ops-alert-red' : 'ops-alert-blue'}`);
      summaryStrip.style.marginTop = '10px';
      summaryStrip.style.marginBottom = '10px';
      summaryStrip.textContent = `Giao dịch ${selectedTx.txRef} (${selectedTx.direction === 'IN' ? 'Thu vào' : 'Chi ra'}) · Số dư khả dụng: ${formatVnd(selectedTx.remainingAmount)} · Đang chia: ${formatVnd(usedAmt)} · Còn dư sau phân bổ: ${formatVnd(afterAmt)} · Đã chọn ${oneToNTargets.length}/${MAX_ORDERS_PER_CALL} đơn.`;
      card.appendChild(summaryStrip);

      // Add order search & picker
      const pickWrap = el(doc, 'div', 'ops-inline-panel');
      pickWrap.style.marginBottom = '10px';
      const pickHead = el(doc, 'div', 'ops-inline-panel-head');
      pickHead.appendChild(el(doc, 'span', '', `2. Thêm đơn hàng vào lô phân bổ (${oneToNTargets.length}/${MAX_ORDERS_PER_CALL})`));
      pickWrap.appendChild(pickHead);

      const searchInput = doc.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'ops-input';
      searchInput.value = orderSearch1N;
      searchInput.placeholder = 'Tìm mã đơn (TIMESBK...), tên đại diện khách, khách sạn...';
      searchInput.addEventListener('input', () => {
        orderSearch1N = searchInput.value;
        renderOrderCandidates();
      });
      pickWrap.appendChild(searchInput);

      const candList = el(doc, 'div', '');
      candList.style.display = 'flex';
      candList.style.flexWrap = 'wrap';
      candList.style.gap = '6px';
      pickWrap.appendChild(candList);

      const renderOrderCandidates = () => {
        candList.innerHTML = '';
        const q = orderSearch1N.trim().toLowerCase();
        const pickedSet = new Set(oneToNTargets.map((t) => t.orderCode));
        const filtered = unlockedOrders
          .filter((o) => {
            if (!o.orderCode || pickedSet.has(o.orderCode)) return false;
            if (!q) return true;
            const hay = `${o.orderCode} ${o.guestRepName || ''} ${o.primaryServiceName || ''} ${o.salesName || ''}`.toLowerCase();
            return hay.includes(q);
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
          const btn = el(
            doc,
            'button',
            'ops-pill-btn',
            `${o.orderCode} · ${o.guestRepName || 'Khách'} (Còn ${formatVnd(due)})${o.isLocked ? ' [Đã khóa]' : ''}`
          );
          btn.type = 'button';
          btn.disabled = o.isLocked === true || oneToNTargets.length >= MAX_ORDERS_PER_CALL;
          btn.addEventListener('click', () => {
            if (o.isLocked || oneToNTargets.length >= MAX_ORDERS_PER_CALL) return;
            const currentUsed = oneToNTargets.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
            const avail = Math.max(0, selectedTx.remainingAmount - currentUsed);
            const suggested = due > 0 ? Math.min(due, avail) : avail;
            oneToNTargets.push({ orderCode: o.orderCode, amount: suggested });
            render();
          });
          candList.appendChild(btn);
        }
      };
      renderOrderCandidates();
      card.appendChild(pickWrap);

      // Selected targets rows
      if (oneToNTargets.length > 0) {
        const list = el(doc, 'div', 'ops-form-stack');
        for (let i = 0; i < oneToNTargets.length; i += 1) {
          const item = oneToNTargets[i];
          const ordObj = orders.find((o) => o.orderCode === item.orderCode) || {};
          const row = el(doc, 'div', '');
          row.style.display = 'grid';
          row.style.gridTemplateColumns = 'minmax(150px, 1.4fr) minmax(130px, 1fr) auto';
          row.style.gap = '8px';
          row.style.alignItems = 'center';
          row.style.padding = '8px 10px';
          row.style.borderRadius = '10px';
          row.style.background = 'var(--ops-input, #F3F4F6)';

          const info = el(doc, 'div', '');
          info.appendChild(el(doc, 'strong', '', `${i + 1}. ${item.orderCode}`));
          info.appendChild(el(doc, 'div', 'ops-help', ordObj.guestRepName || ordObj.primaryServiceName || ''));

          const amtInput = doc.createElement('input');
          amtInput.type = 'text';
          amtInput.className = 'ops-input';
          amtInput.style.background = '#FFFFFF';
          amtInput.inputMode = 'numeric';
          amtInput.value = String(item.amount || '');
          amtInput.placeholder = 'Số tiền phân bổ';
          amtInput.addEventListener('change', () => {
            const v = parseMoney(amtInput.value);
            item.amount = Number.isFinite(v) && v > 0 ? v : 0;
            render();
          });

          const rmBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Bỏ');
          rmBtn.type = 'button';
          rmBtn.addEventListener('click', () => {
            oneToNTargets.splice(i, 1);
            render();
          });

          row.append(info, amtInput, rmBtn);
          list.appendChild(row);
        }
        card.appendChild(list);
      }

      const foot = el(doc, 'div', '');
      foot.style.display = 'flex';
      foot.style.justifyContent = 'flex-end';
      foot.style.gap = '8px';
      foot.style.marginTop = '12px';

      const validRows = oneToNTargets.filter((t) => t.orderCode && Number(t.amount) > 0);
      const submitBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', `Xác nhận phân bổ (${validRows.length} đơn)`);
      submitBtn.type = 'button';
      submitBtn.disabled = busy
        || !canReconcile
        || validRows.length === 0
        || validRows.length > MAX_ORDERS_PER_CALL
        || afterAmt < 0;

      submitBtn.addEventListener('click', async () => {
        if (busy || !validRows.length || validRows.length > MAX_ORDERS_PER_CALL) return;
        busy = true;
        render();
        try {
          const res = await ctx.client.allocatePayments({
            txId: selectedTx.txId,
            allocations: validRows.map((t) => ({ orderCode: t.orderCode, amount: Math.round(Number(t.amount)) }))
          });
          toast(`Đã phân bổ giao dịch ${selectedTx.txRef} vào ${validRows.length} đơn.`, 'success');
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

      foot.appendChild(submitBtn);
      card.appendChild(foot);
    } else {
      // N -> 1 mode: multiple bank transactions into 1 order
      const ordField = el(doc, 'label', 'ops-field');
      ordField.appendChild(el(doc, 'span', 'ops-label', '1. Chọn đơn hàng đích cần ghép nhiều giao dịch'));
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
        opt.textContent = `${o.orderCode} · ${o.guestRepName || 'Khách'} · Còn phải thu ${formatVnd(due)}${o.isLocked ? ' [Đã khóa]' : ''}`;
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
        const hint = el(doc, 'p', 'ops-help', 'Chọn một đơn chưa khóa để ghép nhiều giao dịch sao kê vào cùng đơn.');
        hint.style.marginTop = '10px';
        card.appendChild(hint);
        return card;
      }

      const listWrap = el(doc, 'div', 'ops-form-stack');
      listWrap.style.marginTop = '10px';

      let totalAssigned = 0;
      const chosenTxs = [];
      for (const tx of openTxs) {
        const assigned = nTo1TxAmounts.get(tx.txId) || 0;
        if (assigned > 0) {
          totalAssigned += assigned;
          chosenTxs.push({ tx, amount: assigned });
        }

        const row = el(doc, 'div', '');
        row.style.display = 'grid';
        row.style.gridTemplateColumns = 'auto minmax(140px, 1.5fr) 130px';
        row.style.gap = '8px';
        row.style.alignItems = 'center';
        row.style.padding = '8px 10px';
        row.style.borderRadius = '10px';
        row.style.background = assigned > 0 ? 'var(--ops-brand-soft, #FFF1F5)' : 'var(--ops-input, #F3F4F6)';

        const cb = doc.createElement('input');
        cb.type = 'checkbox';
        cb.checked = assigned > 0;
        cb.addEventListener('change', () => {
          if (cb.checked) {
            nTo1TxAmounts.set(tx.txId, tx.remainingAmount);
          } else {
            nTo1TxAmounts.delete(tx.txId);
          }
          render();
        });

        const info = el(doc, 'div', '');
        info.appendChild(el(doc, 'strong', '', `[${tx.direction}] ${tx.txRef} · Dư ${formatVnd(tx.remainingAmount)}`));
        info.appendChild(el(doc, 'div', 'ops-help', `${formatDateVi(tx.txDate)} · ${tx.description}`));

        const amtInput = doc.createElement('input');
        amtInput.type = 'text';
        amtInput.className = 'ops-input';
        amtInput.style.background = '#FFFFFF';
        amtInput.inputMode = 'numeric';
        amtInput.placeholder = 'Số tiền';
        amtInput.value = assigned > 0 ? String(assigned) : '';
        amtInput.addEventListener('change', () => {
          const val = parseMoney(amtInput.value);
          if (Number.isFinite(val) && val > 0) {
            nTo1TxAmounts.set(tx.txId, Math.min(val, tx.remainingAmount));
          } else {
            nTo1TxAmounts.delete(tx.txId);
          }
          render();
        });

        row.append(cb, info, amtInput);
        listWrap.appendChild(row);
      }

      if (!openTxs.length) {
        listWrap.appendChild(el(doc, 'p', 'ops-help', 'Không còn giao dịch chưa phân bổ hết.'));
      }
      card.appendChild(listWrap);

      const foot = el(doc, 'div', '');
      foot.style.display = 'flex';
      foot.style.alignItems = 'center';
      foot.style.justifyContent = 'space-between';
      foot.style.flexWrap = 'wrap';
      foot.style.gap = '8px';
      foot.style.marginTop = '12px';

      foot.appendChild(el(doc, 'span', 'ops-help', `Đang ghép ${chosenTxs.length} giao dịch · Tổng phân bổ: ${formatVnd(totalAssigned)} vào đơn ${targetOrder.orderCode}.`));

      const submitBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', `Phân bổ ${chosenTxs.length} giao dịch vào ${targetOrder.orderCode}`);
      submitBtn.type = 'button';
      submitBtn.disabled = busy || !canReconcile || chosenTxs.length === 0 || targetOrder.isLocked === true;
      submitBtn.addEventListener('click', async () => {
        if (busy || !chosenTxs.length) return;
        busy = true;
        render();
        let anyNeedsDrain = false;
        let maxRemaining = 0;
        let doneCount = 0;
        try {
          for (const item of chosenTxs) {
            const res = await ctx.client.allocatePayments({
              txId: item.tx.txId,
              allocations: [{ orderCode: targetOrder.orderCode, amount: item.amount }]
            });
            doneCount += 1;
            if (res?.needsDrain === true || Number(res?.remainingLoyaltyGroups || 0) > 0) {
              anyNeedsDrain = true;
              maxRemaining = Math.max(maxRemaining, Number(res?.remainingLoyaltyGroups || 1));
            }
          }
          toast(`Đã phân bổ ${doneCount} giao dịch vào đơn ${targetOrder.orderCode}.`, 'success');
          nTo1TxAmounts = new Map();
          if (anyNeedsDrain) {
            await runAutoDrainLoop(maxRemaining);
          }
          await loadAllData();
        } catch (err) {
          toast(`Dừng sau ${doneCount} giao dịch: ${err?.message || 'Lỗi máy chủ'}`, 'error');
          await loadAllData();
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });
      foot.appendChild(submitBtn);
      card.appendChild(foot);
    }

    return card;
  }

  function buildTransactionsListCard() {
    const card = el(doc, 'section', 'ops-card');

    const head = el(doc, 'div', '');
    head.style.display = 'flex';
    head.style.alignItems = 'center';
    head.style.justifyContent = 'space-between';
    head.style.flexWrap = 'wrap';
    head.style.gap = '10px';
    head.style.marginBottom = '12px';

    head.appendChild(el(doc, 'h2', 'ops-section-title', `Sao kê ngân hàng (${transactions.length})`));

    const controls = el(doc, 'div', '');
    controls.style.display = 'flex';
    controls.style.flexWrap = 'wrap';
    controls.style.gap = '8px';

    const dirSel = doc.createElement('select');
    dirSel.className = 'ops-select';
    dirSel.style.width = 'auto';
    for (const o of [
      { value: 'ALL', label: 'Tất cả chiều' },
      { value: 'IN', label: 'Chỉ tiền vào (IN)' },
      { value: 'OUT', label: 'Chỉ tiền ra (OUT)' }
    ]) {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (txDirFilter === o.value) opt.selected = true;
      dirSel.appendChild(opt);
    }
    dirSel.addEventListener('change', () => {
      txDirFilter = dirSel.value;
      render();
    });

    const stSel = doc.createElement('select');
    stSel.className = 'ops-select';
    stSel.style.width = 'auto';
    for (const o of [
      { value: 'UNALLOCATED', label: 'Chưa phân bổ hết' },
      { value: 'ALL', label: 'Tất cả trạng thái' },
      { value: 'DONE', label: 'Đã phân bổ đủ' }
    ]) {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (txStatusFilter === o.value) opt.selected = true;
      stSel.appendChild(opt);
    }
    stSel.addEventListener('change', () => {
      txStatusFilter = stSel.value;
      render();
    });

    const qInput = doc.createElement('input');
    qInput.type = 'search';
    qInput.className = 'ops-input';
    qInput.style.width = '200px';
    qInput.value = txSearch;
    qInput.placeholder = 'Tìm mã Ref, nội dung...';
    qInput.addEventListener('input', () => {
      txSearch = qInput.value;
      render();
    });

    controls.append(dirSel, stSel, qInput);
    head.appendChild(controls);
    card.appendChild(head);

    const q = txSearch.trim().toLowerCase();
    const filtered = transactions.filter((t) => {
      if (txDirFilter !== 'ALL' && t.direction !== txDirFilter) return false;
      if (txStatusFilter === 'UNALLOCATED' && t.remainingAmount <= 0) return false;
      if (txStatusFilter === 'DONE' && t.remainingAmount > 0) return false;
      if (q) {
        const hay = `${t.txRef} ${t.description} ${t.bankAccount} ${t.txDate}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      card.appendChild(el(doc, 'p', 'ops-help', 'Không có giao dịch sao kê nào khớp bộ lọc hiện tại.'));
      return card;
    }

    const list = el(doc, 'div', 'ops-form-stack');
    for (const tx of filtered) {
      const txBox = el(doc, 'article', '');
      txBox.style.border = tx.txId === selectedTxId ? '1.5px solid var(--ops-brand, #A3164B)' : '1px solid var(--ops-border, #E5E7EB)';
      txBox.style.borderRadius = '12px';
      txBox.style.padding = '12px';
      txBox.style.background = '#FFFFFF';
      txBox.style.display = 'flex';
      txBox.style.flexDirection = 'column';
      txBox.style.gap = '8px';

      const rowTop = el(doc, 'div', '');
      rowTop.style.display = 'flex';
      rowTop.style.alignItems = 'flex-start';
      rowTop.style.justifyContent = 'space-between';
      rowTop.style.flexWrap = 'wrap';
      rowTop.style.gap = '8px';

      const left = el(doc, 'div', '');
      left.style.minWidth = '0';
      left.style.flex = '1';

      const metaLine = el(doc, 'div', '');
      metaLine.style.display = 'flex';
      metaLine.style.alignItems = 'center';
      metaLine.style.flexWrap = 'wrap';
      metaLine.style.gap = '6px';

      const dirBadge = el(
        doc,
        'span',
        `ops-status-badge ${tx.direction === 'IN' ? 'ops-status-confirmed' : 'ops-status-waiting_supplier'}`,
        tx.direction === 'IN' ? 'IN · Thu vào' : 'OUT · Chi ra'
      );
      metaLine.append(
        dirBadge,
        el(doc, 'strong', '', tx.txRef),
        el(doc, 'span', 'ops-help', `${formatDateVi(tx.txDate)} · ${tx.bankAccount}`)
      );

      const descP = el(doc, 'div', '', tx.description);
      descP.style.fontSize = '13px';
      descP.style.marginTop = '3px';
      left.append(metaLine, descP);

      const right = el(doc, 'div', '');
      right.style.textAlign = 'right';
      right.style.display = 'flex';
      right.style.flexDirection = 'column';
      right.style.alignItems = 'flex-end';
      right.style.gap = '4px';

      const amtText = el(doc, 'strong', '', formatVnd(tx.amount));
      amtText.style.fontSize = '15px';
      const remText = el(
        doc,
        'span',
        'ops-help',
        tx.remainingAmount > 0
          ? `Còn lại: ${formatVnd(tx.remainingAmount)} (Đã chia: ${formatVnd(tx.allocatedAmount)})`
          : 'Đã phân bổ đủ 100%'
      );
      if (tx.remainingAmount > 0) remText.style.color = 'var(--ops-amber-ink, #B45309)';

      right.append(amtText, remText);

      if (tx.remainingAmount > 0 && canReconcile) {
        const pickBtn = el(doc, 'button', 'ops-pill-btn', tx.txId === selectedTxId ? 'Đang chọn phân bổ' : 'Chọn để phân bổ');
        pickBtn.type = 'button';
        pickBtn.addEventListener('click', () => {
          allocMode = '1_TO_N';
          selectedTxId = tx.txId;
          oneToNTargets = [];
          render();
        });
        right.appendChild(pickBtn);
      }

      rowTop.append(left, right);
      txBox.appendChild(rowTop);

      // Existing allocations on this transaction
      const txAllocs = allocations.filter((a) => a.txId === tx.txId);
      if (txAllocs.length > 0) {
        const allocList = el(doc, 'div', '');
        allocList.style.borderTop = '1px dashed var(--ops-border, #E5E7EB)';
        allocList.style.paddingTop = '8px';
        allocList.style.display = 'flex';
        allocList.style.flexDirection = 'column';
        allocList.style.gap = '6px';

        for (const al of txAllocs) {
          const isRev = String(al.status || '').toUpperCase() === 'REVERSED';
          const aRow = el(doc, 'div', '');
          aRow.style.display = 'flex';
          aRow.style.alignItems = 'center';
          aRow.style.justifyContent = 'space-between';
          aRow.style.flexWrap = 'wrap';
          aRow.style.gap = '8px';
          aRow.style.fontSize = '12.5px';
          aRow.style.padding = '5px 8px';
          aRow.style.borderRadius = '8px';
          aRow.style.background = isRev ? '#FEF2F2' : '#F9FAFB';

          const aLeft = el(doc, 'span', '');
          aLeft.textContent = `${al.orderCode} · ${formatVnd(al.amount)} · ${isRev ? `Đã đảo (${al.reversalMode || 'REVERSED'})` : 'Đang hiệu lực (ACTIVE)'}`;
          aRow.appendChild(aLeft);

          if (!isRev && canReconcile) {
            const revBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Đảo phân bổ');
            revBtn.type = 'button';
            revBtn.addEventListener('click', () => openConfirmGatedReversalModal({
              ...al,
              txRef: al.txRef || tx.txRef,
              direction: al.direction || tx.direction
            }));
            aRow.appendChild(revBtn);
          }
          allocList.appendChild(aRow);
        }
        txBox.appendChild(allocList);
      }

      list.appendChild(txBox);
    }

    card.appendChild(list);
    return card;
  }

  function buildActiveAllocationsCard() {
    const activeAllocs = allocations.filter((a) => String(a.status || 'ACTIVE').toUpperCase() === 'ACTIVE');
    if (!activeAllocs.length) return null;

    const card = el(doc, 'section', 'ops-card');
    card.appendChild(el(doc, 'h2', 'ops-section-title', `Lịch sử phân bổ đang hiệu lực (${activeAllocs.length})`));
    const hint = el(doc, 'p', 'ops-help', 'Bấm "Đảo phân bổ" để mở hộp thoại Confirm-Gated Reversal chọn KEEP_GRACE_24H hoặc REVERSE_NOW.');
    hint.style.marginBottom = '10px';
    card.appendChild(hint);

    const list = el(doc, 'div', 'ops-form-stack');
    for (const al of activeAllocs.slice(0, 30)) {
      const row = el(doc, 'div', '');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.flexWrap = 'wrap';
      row.style.gap = '8px';
      row.style.padding = '8px 10px';
      row.style.border = '1px solid var(--ops-border, #E5E7EB)';
      row.style.borderRadius = '10px';

      const left = el(doc, 'div', '');
      left.appendChild(el(doc, 'strong', '', `${al.orderCode} · ${formatVnd(al.amount)}`));
      left.appendChild(el(doc, 'div', 'ops-help', `Mã PB: ${al.allocationId || al.id} · Giao dịch: ${al.txRef || al.txId || '—'}`));
      row.appendChild(left);

      if (canReconcile) {
        const revBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Đảo phân bổ');
        revBtn.type = 'button';
        revBtn.addEventListener('click', () => openConfirmGatedReversalModal(al));
        row.appendChild(revBtn);
      }
      list.appendChild(row);
    }
    card.appendChild(list);
    return card;
  }

  function render() {
    if (destroyed) return;
    container.innerHTML = '';

    // Page header
    const header = el(doc, 'div', 'ops-detail-header');
    const topBar = el(doc, 'div', 'ops-detail-top-bar');
    const titleCol = el(doc, 'div', '');
    titleCol.appendChild(el(doc, 'p', 'ops-eyebrow', 'KẾ TOÁN · ĐỐI SOÁT SAO KÊ N–N'));
    titleCol.appendChild(el(doc, 'h1', 'ops-page-title', 'Đối soát sao kê & Phân bổ dòng tiền'));
    titleCol.appendChild(el(doc, 'p', 'ops-page-sub', 'Nhập sao kê ngân hàng, chia N–N tới đơn hàng, tự động đồng bộ điểm thưởng CTV và đảo phân bổ có kiểm soát.'));

    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.disabled = loading || busy;
    refreshBtn.addEventListener('click', () => loadAllData());

    topBar.append(titleCol, refreshBtn);
    header.appendChild(topBar);
    container.appendChild(header);

    if (!canReconcile) {
      const noPerm = el(doc, 'div', 'ops-alert ops-alert-amber', 'Bạn đang xem ở chế độ chỉ đọc. Chỉ Kế toán hoặc Quản trị viên mới được nạp sao kê, phân bổ hoặc đảo phân bổ.');
      noPerm.style.marginBottom = '0';
      container.appendChild(noPerm);
    }

    // 1. Top Red Alert Banner for REVERSAL_PENDING_REVIEW > 24h
    const graceBanner = buildGraceAlertBanner();
    if (graceBanner) container.appendChild(graceBanner);

    // 2. Auto-Drain Loyalty Progress Bar
    const drainPanel = buildDrainProgressPanel();
    if (drainPanel) container.appendChild(drainPanel);

    if (loading) {
      container.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải sao kê ngân hàng và danh sách đơn...'));
      return;
    }

    if (loadError) {
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', loadError);
      const retry = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Thử lại');
      retry.type = 'button';
      retry.style.alignSelf = 'flex-start';
      retry.addEventListener('click', () => loadAllData());
      errBox.appendChild(retry);
      container.appendChild(errBox);
      return;
    }

    // KPI summary row
    const totalUnallocIn = transactions.filter((t) => t.direction === 'IN').reduce((s, t) => s + t.remainingAmount, 0);
    const totalUnallocOut = transactions.filter((t) => t.direction === 'OUT').reduce((s, t) => s + t.remainingAmount, 0);
    const openTxCount = transactions.filter((t) => t.remainingAmount > 0).length;

    const kpiGrid = el(doc, 'div', 'ops-kpi-grid');
    for (const k of [
      { label: 'Giao dịch chờ phân bổ', value: `${openTxCount} dòng`, cls: '' },
      { label: 'Tiền vào (IN) chưa chia', value: formatVnd(totalUnallocIn), cls: totalUnallocIn > 0 ? 'is-warning' : 'is-profit' },
      { label: 'Tiền ra (OUT) chưa chia', value: formatVnd(totalUnallocOut), cls: '' }
    ]) {
      const kc = el(doc, 'div', `ops-kpi-card ${k.cls}`.trim());
      kc.appendChild(el(doc, 'span', 'ops-kpi-label', k.label));
      kc.appendChild(el(doc, 'span', 'ops-kpi-value', k.value));
      kpiGrid.appendChild(kc);
    }
    container.appendChild(kpiGrid);

    // 3. Bank statement import card
    if (canReconcile) {
      container.appendChild(buildImportCard());
    }

    // 4. N-N Allocation Panel
    container.appendChild(buildAllocationPanel());

    // 5. Transactions list
    container.appendChild(buildTransactionsListCard());

    // 6. Active allocations quick-reversal panel
    const activeAllocsCard = buildActiveAllocationsCard();
    if (activeAllocsCard) container.appendChild(activeAllocsCard);
  }

  render();
  await loadAllData();
  return cleanup;
}
