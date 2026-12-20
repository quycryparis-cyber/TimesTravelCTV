/**
 * Times Travel CTV v6.8.5 — Thu/Chi (Mẫu 2) & Công nợ (Mẫu 3) + Bank Statement Reconciliation
 * File: src/views/ops/OpsReconcileView.js
 * Exports:
 *   - parseBankStatementLines(rawText, opts)
 *   - renderOpsReconcileView(hostEl, ctx = {}, params = {})
 * Features:
 *   - Mode 'thuchi' (Mẫu 2):
 *       * 3 primary tabs: Phiếu thu chờ (PTC) | Phiếu thu (PT) | Phiếu chi (PC)
 *       * CHƯA PHÂN BỔ (GDxxxx) with 1-N / N-1 allocation & Auto-Drain Loyalty progress bar
 *       * Chuyển quỹ nội bộ (CQxxxx) — 0 double counting
 *       * Sổ quỹ & Công nợ theo Tình trạng (+chi / -thu)
 *       * Hàng chờ đối soát thiếu/trùng mã (ops_reconcile_review_queue)
 *       * Nhập File Đối soát / File Vé máy bay & Sao kê ngân hàng + Confirm-Gated Reversal
 *       * Form lập phiếu tách bạch Nhóm nghiệp vụ vs Nguồn-Đích tiền + Chứng từ ngoài booking (Quỹ/NCC + Chi phí công ty)
 *   - Mode 'congno' (Mẫu 3):
 *       * 2 tabs: Phải thu khách | Phải trả NCC
 *       * Prominent Customer Refund strip ("Đã thu ... · Còn phải hoàn ... · Đã hoàn ...")
 *         + Accountant button "Lập phiếu hoàn tiền khách" (CUSTOMER_REFUND)
 *   - Hard RBAC lock: when !actor.canMutateFinanceVouchers (Founder default / Manager / Sales),
 *     hides/locks all mutation actions and shows "Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu)".
 *   - Zero Emoji/Dingbats Unicode, Zero external CDN.
 */
import { exportOpsVoucherPdf } from './OpsVoucherPdf.js';

const MAX_ORDERS_PER_CALL = 10;
const MAX_DRAIN_ITERATIONS = 40;
const SVG_NS = 'http://www.w3.org/2000/svg';

const ACCOUNT_GROUP_OPTIONS = Object.freeze([
  { value: 'COMPANY_ACCOUNT', label: 'Tài khoản công ty' },
  { value: 'PERSONAL_ACCOUNT', label: 'Tài khoản cá nhân' },
  { value: 'CASH', label: 'Tiền mặt' },
  { value: 'SUPPLIER_FUND_OFFSET', label: 'Bù trừ Quỹ / Công nợ NCC' }
]);

const ACCOUNT_GROUP_SHORT = Object.freeze({
  COMPANY_ACCOUNT: 'TK công ty',
  PERSONAL_ACCOUNT: 'TK cá nhân',
  CASH: 'Tiền mặt',
  SUPPLIER_FUND_OFFSET: 'Quỹ NCC'
});

const BUSINESS_CATEGORIES_BY_TYPE = Object.freeze({
  PTC: [
    { value: 'ORDER_RECEIPT', label: 'Thu tiền booking theo đơn' },
    { value: 'SUPPLIER_REFUND', label: 'NCC hoàn tiền' },
    { value: 'OTHER_INCOME', label: 'Thu khác' }
  ],
  PT: [
    { value: 'ORDER_RECEIPT', label: 'Thu tiền booking theo đơn' },
    { value: 'SUPPLIER_REFUND', label: 'NCC hoàn tiền' },
    { value: 'OTHER_INCOME', label: 'Thu khác' }
  ],
  PC: [
    { value: 'ORDER_SUPPLIER_PAYMENT', label: 'Trả tiền NCC theo đơn' },
    { value: 'CUSTOMER_REFUND', label: 'Hoàn tiền khách hủy dịch vụ' },
    { value: 'OPEX_MARKETING', label: 'Chi phí công ty · Marketing & quảng cáo' },
    { value: 'OPEX_OFFICE', label: 'Chi phí công ty · Văn phòng & cố định' },
    { value: 'OPEX_SALARY', label: 'Chi phí công ty · Lương & nhân sự' },
    { value: 'OPEX_OTHER', label: 'Chi phí công ty · Vận hành khác' },
    { value: 'FUND_COMMIT_ADVANCE', label: 'Ứng quỹ / Commit NCC' }
  ],
  CQ: [
    { value: 'PERSONAL_COLLECTION_REMIT', label: 'Nộp tiền thu hộ từ TK cá nhân về công ty' },
    { value: 'PERSONAL_ADVANCE_REIMBURSE', label: 'Hoàn ứng cá nhân đã chi hộ' },
    { value: 'INTERNAL_FUND_MOVE', label: 'Chuyển quỹ nội bộ giữa các tài khoản' }
  ]
});

const BUSINESS_CATEGORY_LABELS = Object.freeze({
  ORDER_RECEIPT: 'Thu tiền đơn',
  SUPPLIER_REFUND: 'NCC hoàn tiền',
  OTHER_INCOME: 'Thu khác',
  ORDER_SUPPLIER_PAYMENT: 'Trả NCC theo đơn',
  CUSTOMER_REFUND: 'Hoàn tiền khách',
  OPEX_MARKETING: 'Chi phí công ty (Marketing)',
  OPEX_OFFICE: 'Chi phí công ty (Văn phòng)',
  OPEX_SALARY: 'Chi phí công ty (Lương)',
  OPEX_OTHER: 'Chi phí công ty (Khác)',
  FUND_COMMIT_ADVANCE: 'Ứng quỹ / Commit NCC',
  PERSONAL_COLLECTION_REMIT: 'Nộp thu hộ cá nhân',
  PERSONAL_ADVANCE_REIMBURSE: 'Hoàn ứng TK cá nhân',
  INTERNAL_FUND_MOVE: 'Chuyển quỹ nội bộ'
});

function formatVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function parseMoney(raw) {
  const s = String(raw ?? '').trim().replace(/[đdVNĐvnd\s]/g, '');
  if (!s) return NaN;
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

function normalizeVoucherType(v) {
  const u = String(v?.voucherType || v?.type || 'PT').trim().toUpperCase();
  if (u === 'PTC' || u === 'PENDING_RECEIPT') return 'PTC';
  if (u === 'CQ' || u === 'FUND_TRANSFER') return 'CQ';
  if (u === 'PC' || u === 'PAYMENT') return 'PC';
  if (u === 'ADJ' || u === 'ADJUSTMENT') return 'ADJ';
  return 'PT';
}

function canActorMutateFinanceVouchers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (typeof actor.canMutateFinanceVouchers === 'boolean') return actor.canMutateFinanceVouchers;
  if (actor.isStrictAccountant === true) return true;
  if (actor.isFounderViewer === true || actor.isSuperAdmin === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return role === 'accountant' || role === 'ops_accountant';
}

function canActorSeeActualPaid(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (typeof actor.canSeeActualPaid === 'boolean') return actor.canSeeActualPaid;
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || actor.isManager === true
  ) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ['super_admin', 'founder', 'director', 'agm', 'accountant', 'ops_accountant', 'manager', 'ops_manager'].includes(role);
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

/**
 * Parse File Đối soát / File Vé máy bay pasted rows:
 * Columns: Ngày, Chiều (IN/OUT), Số tiền, Mã đơn (orderCode), Nhóm TK, Tình trạng (VD: AG 2027), Mã Ref, Nội dung
 */
function parseReconcileSheetLines(rawText, { defaultAccountGroup = 'COMPANY_ACCOUNT' } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    const delim = lines[i].includes('\t') ? '\t' : (lines[i].includes(';') ? ';' : ',');
    const cols = splitDelimitedLine(lines[i], delim);
    if (cols.length < 3) continue;
    const firstLower = cols[0].toLowerCase();
    if (i === 0 && (firstLower.includes('ngày') || firstLower === 'date')) continue;

    const txDate = normalizeDateToIso(cols[0]);
    const amount = Math.abs(parseMoney(cols[2]));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const direction = normalizeDirection(cols[1], parseMoney(cols[2]));
    const orderCode = String(cols[3] || '').trim().toUpperCase();
    const rawAccGrp = String(cols[4] || defaultAccountGroup).trim().toUpperCase();
    const accountGroup = ACCOUNT_GROUP_SHORT[rawAccGrp] ? rawAccGrp : defaultAccountGroup;
    const statusColumnLabel = String(cols[5] || '').trim();
    const bankTxRef = String(cols[6] || '').trim();
    const description = String(cols.slice(7).join(' ') || cols[5] || 'Đối soát bảng').trim();

    rows.push({
      txDate,
      direction,
      amount,
      orderCode,
      accountGroup,
      statusColumnLabel,
      bankTxRef,
      description
    });
  }
  return rows;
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

function createIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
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
  if (kind === 'search') {
    addPath('M14.5 14.5L17.5 17.5');
    const c = doc.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
  } else if (kind === 'filter') {
    addPath('M3 5h14M5 10h10M8 15h4');
  } else if (kind === 'chevron') {
    addPath('M7.5 5l5 5-5 5');
  } else if (kind === 'lock') {
    addPath('M6 9V6.5a4 4 0 0 1 8 0V9M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  }
  return svg;
}

/**
 * Render Thu/Chi (Mẫu 2) & Công nợ (Mẫu 3) + Bank Reconciliation N-N screen.
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @param {object} params
 * @returns {Promise<Function>} cleanup function
 */
export async function renderOpsReconcileView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const rootEl = doc.getElementById('tt-ops-root') || doc.body;

  const canMutate = canActorMutateFinanceVouchers(ctx.actor);
  const canSeeActualPaid = canActorSeeActualPaid(ctx.actor);

  let destroyed = false;
  let activeModalBackdrop = null;

  // Top mode: 'thuchi' (Mẫu 2) | 'congno' (Mẫu 3)
  let activeMode = String(params?.mode || '').toLowerCase() === 'congno' ? 'congno' : 'thuchi';

  // Thu/Chi primary tabs: 'PTC' | 'PT' | 'PC' | 'UNALLOCATED' | 'CQ' | 'FUND_LEDGER' | 'REVIEW_QUEUE' | 'IMPORT_SHEET'
  const initTab = String(params?.tab || '').toUpperCase();
  let thuchiTab = ['PTC', 'PT', 'PC', 'UNALLOCATED', 'CQ', 'FUND_LEDGER', 'REVIEW_QUEUE', 'IMPORT_SHEET'].includes(initTab)
    ? initTab
    : 'PTC';
  if (!canSeeActualPaid && thuchiTab === 'PC') thuchiTab = 'PTC';

  // Công nợ tabs: 'RECEIVABLE' | 'PAYABLE'
  let debtTab = String(params?.debtTab || '').toUpperCase() === 'RECEIVABLE'
    ? 'RECEIVABLE'
    : (canSeeActualPaid ? 'PAYABLE' : 'RECEIVABLE');

  // Data stores
  let vouchers = [];
  let transactions = [];
  let allocations = [];
  let orders = [];
  let graceOrders = [];
  let fundLedgers = [];
  let reviewQueue = [];
  let pendingLoyaltyCount = 0;

  let loading = true;
  let loadError = '';
  let busy = false;

  // Filters
  let searchQuery = '';
  let filterPanelOpen = false;
  let accountGroupFilter = 'ALL';
  let monthFilter = '';
  let debtFilter = 'ALL'; // 'ALL' | 'OVERDUE' | 'REFUND'
  let fundLabelFilter = 'ALL';

  // Import state
  let importSubTab = 'reconcile_sheet'; // 'reconcile_sheet' | 'flight_ticket_sheet' | 'bank_paste' | 'bank_manual'

  // N-N Allocation state
  let allocMode = params.orderCode ? 'N_TO_1' : '1_TO_N';
  let selectedTxId = '';
  let oneToNTargets = [];
  let orderSearch1N = '';
  let selectedOrderCodeN1 = String(params.orderCode || '').trim();
  let nTo1TxAmounts = new Map();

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
    if (ev.key === 'Escape' && activeModalBackdrop) closeModal();
  }
  doc.addEventListener('keydown', onGlobalKeyDown);

  function cleanup() {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onGlobalKeyDown);
  }

  hostEl.innerHTML = '';
  const container = el(doc, 'div', 'ops-fin-view ops-reconcile-view');
  container.setAttribute('data-ops-reconcile-mode', activeMode);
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
      gdCode: String(raw?.gdCode || raw?.canonicalTxCode || raw?.txCode || raw?.txId || raw?.txRef || ''),
      direction: normalizeDirection(raw?.direction, amount),
      amount,
      allocatedAmount,
      remainingAmount,
      accountGroup: String(raw?.accountGroup || 'COMPANY_ACCOUNT').toUpperCase(),
      bankAccount: String(raw?.bankAccount || 'TK công ty'),
      txRef: String(raw?.txRef || raw?.reference || raw?.gdCode || raw?.txId || ''),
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
      const [vRes, txRes, ordRes, flRes, rqRes] = await Promise.all([
        typeof ctx.client.listVouchers === 'function'
          ? ctx.client.listVouchers({ includeClosures: true }).catch(() => ({ vouchers: [] }))
          : Promise.resolve({ vouchers: [] }),
        typeof ctx.client.listBankTransactions === 'function'
          ? ctx.client.listBankTransactions({}).catch(() => ({ transactions: [] }))
          : Promise.resolve({ transactions: [] }),
        typeof ctx.client.listOrders === 'function'
          ? ctx.client.listOrders({}).catch(() => ({ orders: [] }))
          : Promise.resolve({ orders: [] }),
        typeof ctx.client.listFundLedgers === 'function'
          ? ctx.client.listFundLedgers({}).catch(() => ({ ledgers: [] }))
          : Promise.resolve({ ledgers: [] }),
        typeof ctx.client.listReconcileReviewQueue === 'function'
          ? ctx.client.listReconcileReviewQueue({}).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] })
      ]);
      if (destroyed) return;

      const rawVouchers = Array.isArray(vRes?.vouchers) ? vRes.vouchers : (Array.isArray(vRes?.items) ? vRes.items : []);
      vouchers = canSeeActualPaid
        ? rawVouchers
        : rawVouchers.filter((v) => {
            const vt = normalizeVoucherType(v);
            return vt !== 'PC' && vt !== 'CQ';
          });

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

      fundLedgers = Array.isArray(flRes?.ledgers)
        ? flRes.ledgers
        : (Array.isArray(flRes?.entries) ? flRes.entries : (Array.isArray(flRes?.items) ? flRes.items : []));

      reviewQueue = Array.isArray(rqRes?.items)
        ? rqRes.items
        : (Array.isArray(rqRes?.queue) ? rqRes.queue : []);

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
      loadError = err?.message || 'Không thể tải dữ liệu Thu/Chi và Công nợ';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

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
        if (remaining === 0 || res?.needsDrain === false) break;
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

  async function handleExportVoucherPdf(v) {
    if (!v?.voucherNo || busy) return;
    if (!ctx.client || typeof ctx.client.getVoucherPdfData !== 'function') {
      toast('Chưa kết nối API xuất phiếu.', 'error');
      return;
    }
    busy = true;
    try {
      const pdfRes = await ctx.client.getVoucherPdfData(v.voucherNo);
      const brandConfig = pdfRes?.brandConfig || ctx.bootstrap?.config?.financeLiveConfig?.brandConfig || {};
      exportOpsVoucherPdf(
        {
          voucher: pdfRes?.voucher || v,
          order: pdfRes?.order || null,
          companyProfile: pdfRes?.companyProfile || null,
          dataEnv: pdfRes?.dataEnv || ctx.bootstrap?.config?.activeDataEnv || ''
        },
        { brandConfig, doc }
      );
      toast(`Đã mở bản in phiếu ${v.voucherNo} (chỉ đọc).`, 'success');
    } catch (err) {
      toast(`Không thể xuất phiếu ${v.voucherNo}: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
    }
  }

  async function handleApprovePtc(voucher) {
    if (!canMutate || busy || !voucher?.voucherNo) return;
    if (!ctx.client || typeof ctx.client.approvePendingReceipt !== 'function') {
      toast('Chưa kết nối API đối soát phiếu thu chờ (PTC).', 'error');
      return;
    }
    busy = true;
    render();
    try {
      const res = await ctx.client.approvePendingReceipt(voucher.voucherNo, {
        accountGroup: voucher.accountGroup || 'COMPANY_ACCOUNT'
      });
      const ptCode = res?.receiptVoucher?.voucherNo || res?.receiptVoucherNo || res?.voucher?.voucherNo || 'PT';
      toast(`Đã đối soát ${voucher.voucherNo} sang ${ptCode} và ghi nhận Thực thu.`, 'success');
      await loadAllData();
    } catch (err) {
      toast(`Đối soát ${voucher.voucherNo} thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
      if (!destroyed) render();
    }
  }

  /**
   * Modal: "+ Tạo phiếu" (PTC / PT / PC / CQ) — strictly Accountant only.
   * Separates Nhóm nghiệp vụ (businessCategory) from Nguồn-Đích tiền (accountGroup),
   * and supports non-booking vouchers (Quỹ/NCC + Chi phí công ty) & Customer Refund.
   */
  function openCreateVoucherModal(prefill = {}) {
    if (!canMutate) {
      toast('Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu).', 'warn');
      return;
    }
    closeModal();

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-create-voucher-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Tạo phiếu Thu / Chi / Chuyển quỹ');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(doc, 'h3', 'ops-modal-title', prefill.title || 'Tạo phiếu tài chính mới'));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const form = el(doc, 'form', 'ops-form-stack');
    form.setAttribute('data-create-voucher-modal', 'true');

    // Type selector: PTC / PT / PC / CQ
    const typeGrid = el(doc, 'div', 'ops-grid-2');
    const fType = el(doc, 'label', 'ops-field');
    fType.appendChild(el(doc, 'span', 'ops-label', 'Loại chứng từ *'));
    const typeSel = doc.createElement('select');
    typeSel.className = 'ops-select';
    [
      { v: 'PTC', t: 'Phiếu thu chờ (PTC — chưa cộng Thực thu)' },
      { v: 'PT', t: 'Phiếu thu xác nhận (PT)' },
      { v: 'PC', t: 'Phiếu chi xác nhận (PC)' },
      { v: 'CQ', t: 'Chuyển quỹ nội bộ / Hoàn ứng (CQ)' }
    ].forEach((o) => {
      const opt = doc.createElement('option');
      opt.value = o.v;
      opt.textContent = o.t;
      if ((prefill.voucherType || 'PTC') === o.v) opt.selected = true;
      typeSel.appendChild(opt);
    });
    fType.appendChild(typeSel);

    const fDate = el(doc, 'label', 'ops-field');
    fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày chứng từ'));
    const dateInp = doc.createElement('input');
    dateInp.type = 'date';
    dateInp.className = 'ops-input';
    dateInp.value = prefill.voucherDate || todayIso();
    fDate.appendChild(dateInp);
    typeGrid.append(fType, fDate);
    form.appendChild(typeGrid);

    // STRICT SEPARATION: Nhóm nghiệp vụ vs Nguồn-Đích tiền
    const sepGrid = el(doc, 'div', 'ops-grid-2');
    const fCat = el(doc, 'label', 'ops-field');
    fCat.appendChild(el(doc, 'span', 'ops-label', 'Nhóm nghiệp vụ (tách riêng nguồn tiền) *'));
    const catSel = doc.createElement('select');
    catSel.className = 'ops-select';
    catSel.setAttribute('data-field', 'businessCategory');
    fCat.appendChild(catSel);

    const fAccGrp = el(doc, 'label', 'ops-field');
    const accGrpLbl = el(doc, 'span', 'ops-label', 'Nguồn / Đích tiền *');
    fAccGrp.appendChild(accGrpLbl);
    const accGrpSel = doc.createElement('select');
    accGrpSel.className = 'ops-select';
    accGrpSel.setAttribute('data-field', 'accountGroup');
    for (const ag of ACCOUNT_GROUP_OPTIONS) {
      const o = doc.createElement('option');
      o.value = ag.value;
      o.textContent = ag.label;
      if ((prefill.accountGroup || 'COMPANY_ACCOUNT') === ag.value) o.selected = true;
      accGrpSel.appendChild(o);
    }
    fAccGrp.appendChild(accGrpSel);
    sepGrid.append(fCat, fAccGrp);
    form.appendChild(sepGrid);

    // Second account selector for CQ (toAccountGroup)
    const cqToWrap = el(doc, 'label', 'ops-field');
    cqToWrap.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản đích nhận tiền (Chuyển quỹ CQ) *'));
    const toAccGrpSel = doc.createElement('select');
    toAccGrpSel.className = 'ops-select';
    for (const ag of ACCOUNT_GROUP_OPTIONS.filter((x) => x.value !== 'SUPPLIER_FUND_OFFSET')) {
      const o = doc.createElement('option');
      o.value = ag.value;
      o.textContent = ag.label;
      if (ag.value === 'COMPANY_ACCOUNT') o.selected = true;
      toAccGrpSel.appendChild(o);
    }
    cqToWrap.appendChild(toAccGrpSel);
    form.appendChild(cqToWrap);

    // Non-booking toggle + OrderCode / Fund-Supplier selector
    const scopeRow = el(doc, 'div', 'ops-grid-2');
    const fOrd = el(doc, 'label', 'ops-field');
    fOrd.appendChild(el(doc, 'span', 'ops-label', 'Mã đơn nội bộ (để trống nếu ngoài booking)'));
    const ordInp = doc.createElement('input');
    ordInp.type = 'text';
    ordInp.className = 'ops-input';
    ordInp.value = String(prefill.orderCode || '');
    ordInp.placeholder = 'VD: TIMESBK0126 hoặc để trống';
    fOrd.appendChild(ordInp);

    const fFund = el(doc, 'label', 'ops-field');
    fFund.appendChild(el(doc, 'span', 'ops-label', 'Quỹ / NCC / Cột Tình trạng (ngoài booking)'));
    const fundInp = doc.createElement('input');
    fundInp.type = 'text';
    fundInp.className = 'ops-input';
    fundInp.value = String(prefill.fundLabel || '');
    fundInp.placeholder = 'VD: AG 2027, Công nợ Linh Huy, Marketing...';
    fFund.appendChild(fundInp);
    scopeRow.append(fOrd, fFund);
    form.appendChild(scopeRow);

    // Amount + Counterparty
    const amtGrid = el(doc, 'div', 'ops-grid-2');
    const fAmt = el(doc, 'label', 'ops-field');
    fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'text';
    amtInp.inputMode = 'numeric';
    amtInp.className = 'ops-input';
    amtInp.value = prefill.amount ? String(prefill.amount) : '';
    amtInp.placeholder = 'VD: 3600000';
    fAmt.appendChild(amtInp);

    const fParty = el(doc, 'label', 'ops-field');
    fParty.appendChild(el(doc, 'span', 'ops-label', 'Đối tượng (Khách / NCC / Nhân sự) *'));
    const partyInp = doc.createElement('input');
    partyInp.type = 'text';
    partyInp.className = 'ops-input';
    partyInp.value = String(prefill.partyName || '');
    partyInp.placeholder = 'Tên khách hàng, nhà cung cấp hoặc nhân sự';
    fParty.appendChild(partyInp);
    amtGrid.append(fAmt, fParty);
    form.appendChild(amtGrid);

    // Optional link to bank statement GDxxxx (anti double-count)
    const fLinkGd = el(doc, 'label', 'ops-field');
    fLinkGd.appendChild(el(doc, 'span', 'ops-label', 'Liên kết giao dịch sao kê GD (chống đếm trùng, tùy chọn)'));
    const gdSel = doc.createElement('select');
    gdSel.className = 'ops-select';
    const noGdOpt = doc.createElement('option');
    noGdOpt.value = '';
    noGdOpt.textContent = '-- Không liên kết sao kê sẵn có --';
    gdSel.appendChild(noGdOpt);
    for (const tx of transactions.filter((t) => t.remainingAmount > 0)) {
      const o = doc.createElement('option');
      o.value = tx.txId;
      o.textContent = `${tx.gdCode || tx.txRef} · ${formatVnd(tx.remainingAmount)} · ${tx.description.slice(0, 40)}`;
      gdSel.appendChild(o);
    }
    fLinkGd.appendChild(gdSel);
    form.appendChild(fLinkGd);

    // Reason
    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Nội dung / Diễn giải *'));
    const reasonInp = doc.createElement('textarea');
    reasonInp.className = 'ops-textarea';
    reasonInp.rows = 2;
    reasonInp.value = String(prefill.reason || '');
    reasonInp.placeholder = 'Ghi rõ nội dung thu / chi / chuyển quỹ...';
    fReason.appendChild(reasonInp);
    form.appendChild(fReason);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    form.appendChild(errBox);

    function syncCategoriesByType() {
      const t = typeSel.value;
      const list = BUSINESS_CATEGORIES_BY_TYPE[t] || BUSINESS_CATEGORIES_BY_TYPE.PT;
      catSel.innerHTML = '';
      for (const item of list) {
        const o = doc.createElement('option');
        o.value = item.value;
        o.textContent = item.label;
        if (prefill.businessCategory && prefill.businessCategory === item.value) o.selected = true;
        catSel.appendChild(o);
      }
      const isCq = t === 'CQ';
      cqToWrap.hidden = !isCq;
      accGrpLbl.textContent = isCq ? 'Tài khoản nguồn xuất tiền *' : 'Nguồn / Đích tiền *';
    }
    syncCategoriesByType();
    typeSel.addEventListener('change', syncCategoriesByType);

    const actions = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lưu chứng từ');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);
    form.appendChild(actions);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;
      const vt = typeSel.value;
      const amount = Math.abs(parseMoney(amtInp.value));
      const partyName = partyInp.value.trim();
      const reason = reasonInp.value.trim();
      const orderCode = ordInp.value.trim().toUpperCase();
      const fundLabel = fundInp.value.trim();
      const businessCategory = catSel.value;
      const accountGroup = accGrpSel.value;

      if (!Number.isFinite(amount) || amount <= 0) {
        errBox.textContent = 'Vui lòng nhập số tiền dương hợp lệ.';
        errBox.hidden = false;
        return;
      }
      if (!partyName || !reason) {
        errBox.textContent = 'Vui lòng nhập đầy đủ Đối tượng và Nội dung diễn giải.';
        errBox.hidden = false;
        return;
      }

      saveBtn.disabled = true;
      try {
        if (vt === 'CQ') {
          if (typeof ctx.client.createFundTransfer !== 'function') {
            throw new Error('Chưa hỗ trợ API chuyển quỹ nội bộ (CQ).');
          }
          await ctx.client.createFundTransfer({
            businessCategory,
            fromAccountGroup: accountGroup,
            toAccountGroup: toAccGrpSel.value,
            amount,
            voucherDate: dateInp.value || todayIso(),
            partyName,
            reason,
            bankTxId: gdSel.value || '',
            linkedTxId: gdSel.value || ''
          });
          toast('Đã lập chứng từ Chuyển quỹ nội bộ (CQ — không đếm trùng doanh thu/chi phí).', 'success');
        } else {
          const isOpex = businessCategory.startsWith('OPEX_') && !orderCode;
          await ctx.client.createVoucher({
            voucherType: vt,
            voucherScope: isOpex ? 'operating_expense' : 'order_payment',
            opexGroup: isOpex ? businessCategory : '',
            businessCategory,
            accountGroup,
            orderCode,
            fundLabel,
            statusColumnLabel: fundLabel,
            bankTxId: gdSel.value || '',
            linkedTxId: gdSel.value || '',
            amount,
            voucherDate: dateInp.value || todayIso(),
            partyName,
            payerName: (vt === 'PT' || vt === 'PTC') ? partyName : '',
            receiverName: vt === 'PC' ? partyName : '',
            paymentMethod: accountGroup === 'CASH' ? 'cash' : 'bank_transfer',
            reason
          });
          toast(`Đã tạo chứng từ ${vt} thành công.`, 'success');
        }
        closeModal();
        await loadAllData();
      } catch (err) {
        errBox.textContent = err?.message || 'Không thể lưu chứng từ.';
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

  function openConfirmGatedReversalModal(alloc) {
    if (!canMutate) return;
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
    let selectedMode = 'KEEP_GRACE_24H';
    const modeOptions = [
      {
        value: 'KEEP_GRACE_24H',
        title: 'KEEP_GRACE_24H — Giữ điểm tạm 24 giờ chờ kiểm tra',
        desc: 'Không trừ điểm CTV ngay, tránh hạ hạng oan nếu đảo nhầm giao dịch.'
      },
      {
        value: 'REVERSE_NOW',
        title: 'REVERSE_NOW — Thu hồi điểm ngay lập tức',
        desc: 'Thu hồi ngay lập tức số điểm thưởng đã cộng cho đơn này trên sổ điểm CTV.'
      }
    ];

    const radioGroup = el(doc, 'div', 'ops-form-stack');
    for (const opt of modeOptions) {
      const card = el(doc, 'label', 'ops-inline-panel');
      card.style.cursor = 'pointer';
      const topLine = el(doc, 'div', 'ops-fin-inline-flex');
      const radio = doc.createElement('input');
      radio.type = 'radio';
      radio.name = 'ops-reversal-mode';
      radio.value = opt.value;
      radio.checked = opt.value === selectedMode;
      radio.addEventListener('change', () => { selectedMode = opt.value; });
      topLine.append(radio, el(doc, 'strong', '', opt.title));
      card.append(topLine, el(doc, 'span', 'ops-help', opt.desc));
      radioGroup.appendChild(card);
    }

    const reasonField = el(doc, 'label', 'ops-field');
    reasonField.appendChild(el(doc, 'span', 'ops-label', 'Lý do đảo phân bổ (bắt buộc) *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 3;
    reasonInput.placeholder = 'VD: Khách chuyển nhầm mã đơn, cần tách lại...';
    reasonField.appendChild(reasonInput);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const btnRow = el(doc, 'div', 'ops-fin-modal-actions');
    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);
    const confirmBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Xác nhận đảo phân bổ');
    confirmBtn.type = 'submit';
    btnRow.append(cancelBtn, confirmBtn);

    form.append(radioGroup, reasonField, errBox, btnRow);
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
        toast(`Đã đảo phân bổ đơn ${alloc.orderCode} (${selectedMode}).`, 'success');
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
    if (!canMutate) return;
    closeModal();
    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-grace-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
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
    [
      { value: 'REVERSE_NOW', label: 'REVERSE_NOW — Thu hồi điểm thưởng ngay lập tức' },
      { value: 'KEEP_CREDITED', label: 'KEEP_CREDITED — Xác nhận giữ nguyên điểm đã cộng' }
    ].forEach((o) => {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (o.value === defaultDecision) opt.selected = true;
      decSel.appendChild(opt);
    });
    fDec.appendChild(decSel);

    const fReason = el(doc, 'label', 'ops-field');
    fReason.appendChild(el(doc, 'span', 'ops-label', 'Lý do quyết định (bắt buộc) *'));
    const reasonInput = doc.createElement('textarea');
    reasonInput.className = 'ops-textarea';
    reasonInput.rows = 3;
    fReason.appendChild(reasonInput);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';

    const btnRow = el(doc, 'div', 'ops-fin-modal-actions');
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
        await ctx.client.resolveGraceOrder({ orderCode: ord.orderCode, decision: decSel.value, reason });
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
    banner.appendChild(el(
      doc,
      'strong',
      '',
      overdueList.length > 0
        ? `CẢNH BÁO ĐỎ: ${overdueList.length} đơn đang REVERSAL_PENDING_REVIEW đã QUÁ HẠN 24 giờ`
        : `Đang có ${graceOrders.length} đơn giữ điểm tạm 24h chờ kiểm tra`
    ));

    const list = el(doc, 'div', 'ops-form-stack');
    list.style.marginTop = '6px';
    for (const { ord, info } of enriched) {
      const row = el(doc, 'div', 'ops-fin-compact-card');
      const top = el(doc, 'div', 'ops-fin-card-top');
      top.append(
        el(doc, 'strong', '', ord.orderCode),
        el(doc, 'span', `ops-fin-badge ${info.overdue ? 'is-red' : 'is-amber'}`, info.label)
      );
      row.appendChild(top);
      if (canMutate) {
        const acts = el(doc, 'div', 'ops-fin-card-actions');
        const revBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Thu hồi điểm ngay');
        revBtn.type = 'button';
        revBtn.addEventListener('click', () => openResolveGraceModal(ord, 'REVERSE_NOW'));
        const keepBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Giữ điểm đã cộng');
        keepBtn.type = 'button';
        keepBtn.addEventListener('click', () => openResolveGraceModal(ord, 'KEEP_CREDITED'));
        acts.append(revBtn, keepBtn);
        row.appendChild(acts);
      }
      list.appendChild(row);
    }
    banner.appendChild(list);
    return banner;
  }

  function buildDrainProgressPanel() {
    if (!drainState.active && !drainState.lastMessage && pendingLoyaltyCount <= 0) return null;
    const box = el(doc, 'section', 'ops-alert ops-alert-blue ops-fin-drain-panel');
    box.style.marginBottom = '0';
    const head = el(doc, 'div', 'ops-fin-card-top');
    const msg = drainState.active
      ? drainState.lastMessage
      : (drainState.lastMessage || `Có ${pendingLoyaltyCount} đơn/nhóm CTV đang chờ đồng bộ điểm thưởng.`);
    head.appendChild(el(doc, 'strong', '', msg));
    if (!drainState.active && pendingLoyaltyCount > 0 && canMutate) {
      const manualDrainBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Đồng bộ điểm CTV ngay');
      manualDrainBtn.type = 'button';
      manualDrainBtn.addEventListener('click', async () => {
        await runAutoDrainLoop(pendingLoyaltyCount);
        await loadAllData();
      });
      head.appendChild(manualDrainBtn);
    }
    box.appendChild(head);
    return box;
  }

  function buildAllocationPanel() {
    const card = el(doc, 'section', 'ops-card ops-fin-alloc-panel');
    const head = el(doc, 'div', 'ops-fin-card-top');
    const titleWrap = el(doc, 'div', '');
    titleWrap.append(
      el(doc, 'h2', 'ops-section-title', 'Phân bổ tiền thực (GD) vào 1–N đơn'),
      el(doc, 'p', 'ops-help', `1 giao dịch GD chia nhiều đơn (tối đa ${MAX_ORDERS_PER_CALL} đơn/lượt) hoặc nhiều giao dịch ghép 1 đơn.`)
    );

    const modeTabs = el(doc, 'div', 'ops-fin-seg-tabs is-compact');
    [
      { key: '1_TO_N', label: '1 GD -> Nhiều đơn' },
      { key: 'N_TO_1', label: 'Nhiều GD -> 1 đơn' }
    ].forEach((m) => {
      const btn = el(doc, 'button', `ops-fin-seg-btn${allocMode === m.key ? ' is-active' : ''}`, m.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        allocMode = m.key;
        render();
      });
      modeTabs.appendChild(btn);
    });
    head.append(titleWrap, modeTabs);
    card.appendChild(head);

    const openTxs = transactions.filter((t) => t.remainingAmount > 0);
    const unlockedOrders = orders.filter((o) => o && o.status !== 'cancelled' && o.isDeleted !== true);

    if (allocMode === '1_TO_N') {
      const selectedTx = openTxs.find((t) => t.txId === selectedTxId) || null;
      const txField = el(doc, 'label', 'ops-field');
      txField.appendChild(el(doc, 'span', 'ops-label', '1. Chọn giao dịch chưa phân bổ (GD)'));
      const txSel = doc.createElement('select');
      txSel.className = 'ops-select';
      const emptyOpt = doc.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = openTxs.length ? '-- Chọn giao dịch GD --' : 'Không còn tiền chưa phân bổ';
      txSel.appendChild(emptyOpt);

      for (const tx of openTxs) {
        const opt = doc.createElement('option');
        opt.value = tx.txId;
        opt.textContent = `${tx.gdCode || tx.txRef} [${tx.direction}] · Còn ${formatVnd(tx.remainingAmount)} — ${tx.description.slice(0, 42)}`;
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
        card.appendChild(el(doc, 'p', 'ops-help', 'Chọn một giao dịch GD hoặc bấm nút "Phân bổ" trên thẻ CHƯA PHÂN BỔ.'));
        return card;
      }

      const usedAmt = oneToNTargets.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
      const afterAmt = selectedTx.remainingAmount - usedAmt;

      const summaryStrip = el(doc, 'div', `ops-alert ${afterAmt < 0 ? 'ops-alert-red' : 'ops-alert-blue'}`);
      summaryStrip.style.margin = '10px 0';
      summaryStrip.textContent = `${selectedTx.gdCode || selectedTx.txRef} · Khả dụng: ${formatVnd(selectedTx.remainingAmount)} · Đang chia: ${formatVnd(usedAmt)} · Còn dư: ${formatVnd(afterAmt)} (${oneToNTargets.length}/${MAX_ORDERS_PER_CALL} đơn).`;
      card.appendChild(summaryStrip);

      if (canMutate) {
        const pickWrap = el(doc, 'div', 'ops-inline-panel');
        pickWrap.style.marginBottom = '10px';
        pickWrap.appendChild(el(doc, 'div', 'ops-label', `2. Thêm đơn hàng vào lô phân bổ (${oneToNTargets.length}/${MAX_ORDERS_PER_CALL})`));

        const searchInp = doc.createElement('input');
        searchInp.type = 'text';
        searchInp.className = 'ops-input';
        searchInp.value = orderSearch1N;
        searchInp.placeholder = 'Tìm mã đơn (TIMESBK...), tên khách...';
        pickWrap.appendChild(searchInp);

        const candList = el(doc, 'div', 'ops-fin-chip-wrap');
        pickWrap.appendChild(candList);

        const renderCandidates = () => {
          candList.innerHTML = '';
          const q = orderSearch1N.trim().toLowerCase();
          const pickedSet = new Set(oneToNTargets.map((t) => t.orderCode));
          const filtered = unlockedOrders
            .filter((o) => {
              if (!o.orderCode || pickedSet.has(o.orderCode)) return false;
              if (!q) return true;
              return `${o.orderCode} ${o.guestRepName || ''} ${o.primaryServiceName || ''}`.toLowerCase().includes(q);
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
            const btn = el(doc, 'button', 'ops-pill-btn', `${o.orderCode} · ${o.guestRepName || 'Khách'} (${formatVnd(due)})`);
            btn.type = 'button';
            btn.disabled = o.isLocked === true || oneToNTargets.length >= MAX_ORDERS_PER_CALL;
            btn.addEventListener('click', () => {
              if (o.isLocked || oneToNTargets.length >= MAX_ORDERS_PER_CALL) return;
              const curUsed = oneToNTargets.reduce((s, t) => s + Math.max(0, Number(t.amount) || 0), 0);
              const avail = Math.max(0, selectedTx.remainingAmount - curUsed);
              oneToNTargets.push({ orderCode: o.orderCode, amount: due > 0 ? Math.min(due, avail) : avail });
              render();
            });
            candList.appendChild(btn);
          }
        };
        searchInp.addEventListener('input', () => {
          orderSearch1N = searchInp.value;
          renderCandidates();
        });
        renderCandidates();
        card.appendChild(pickWrap);
      }

      if (oneToNTargets.length > 0) {
        const list = el(doc, 'div', 'ops-form-stack');
        oneToNTargets.forEach((item, idx) => {
          const row = el(doc, 'div', 'ops-fin-alloc-row');
          row.appendChild(el(doc, 'strong', '', `${idx + 1}. ${item.orderCode}`));
          const amtInp = doc.createElement('input');
          amtInp.type = 'text';
          amtInp.className = 'ops-input';
          amtInp.inputMode = 'numeric';
          amtInp.disabled = !canMutate;
          amtInp.value = String(item.amount || '');
          amtInp.addEventListener('change', () => {
            const v = parseMoney(amtInp.value);
            item.amount = Number.isFinite(v) && v > 0 ? v : 0;
            render();
          });
          row.appendChild(amtInp);
          if (canMutate) {
            const rmBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Bỏ');
            rmBtn.type = 'button';
            rmBtn.addEventListener('click', () => {
              oneToNTargets.splice(idx, 1);
              render();
            });
            row.appendChild(rmBtn);
          }
          list.appendChild(row);
        });
        card.appendChild(list);
      }

      if (canMutate) {
        const validRows = oneToNTargets.filter((t) => t.orderCode && Number(t.amount) > 0);
        const foot = el(doc, 'div', 'ops-fin-modal-actions');
        foot.style.marginTop = '10px';
        const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', `Xác nhận phân bổ (${validRows.length} đơn)`);
        submitBtn.type = 'button';
        submitBtn.disabled = busy || validRows.length === 0 || validRows.length > MAX_ORDERS_PER_CALL || afterAmt < 0;
        submitBtn.addEventListener('click', async () => {
          if (busy || !validRows.length) return;
          busy = true;
          render();
          try {
            const res = await ctx.client.allocatePayments({
              txId: selectedTx.txId,
              allocations: validRows.map((t) => ({ orderCode: t.orderCode, amount: Math.round(Number(t.amount)) }))
            });
            toast(`Đã phân bổ ${selectedTx.gdCode || selectedTx.txRef} vào ${validRows.length} đơn.`, 'success');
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
      }
    } else {
      // N -> 1 mode
      const ordField = el(doc, 'label', 'ops-field');
      ordField.appendChild(el(doc, 'span', 'ops-label', '1. Chọn đơn hàng cần ghép nhiều giao dịch GD'));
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
        opt.textContent = `${o.orderCode} · ${o.guestRepName || 'Khách'} · Còn thu ${formatVnd(due)}${o.isLocked ? ' [Đã khóa]' : ''}`;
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
        card.appendChild(el(doc, 'p', 'ops-help', 'Chọn một đơn chưa khóa để ghép nhiều giao dịch GD.'));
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
        const row = el(doc, 'div', 'ops-fin-alloc-row');
        const cb = doc.createElement('input');
        cb.type = 'checkbox';
        cb.checked = assigned > 0;
        cb.disabled = !canMutate;
        cb.addEventListener('change', () => {
          if (cb.checked) nTo1TxAmounts.set(tx.txId, tx.remainingAmount);
          else nTo1TxAmounts.delete(tx.txId);
          render();
        });
        const info = el(doc, 'div', '');
        info.append(
          el(doc, 'strong', '', `${tx.gdCode || tx.txRef} · Dư ${formatVnd(tx.remainingAmount)}`),
          el(doc, 'div', 'ops-help', `${formatDateVi(tx.txDate)} · ${tx.description}`)
        );
        const amtInp = doc.createElement('input');
        amtInp.type = 'text';
        amtInp.className = 'ops-input';
        amtInp.inputMode = 'numeric';
        amtInp.disabled = !canMutate;
        amtInp.value = assigned > 0 ? String(assigned) : '';
        amtInp.addEventListener('change', () => {
          const val = parseMoney(amtInp.value);
          if (Number.isFinite(val) && val > 0) nTo1TxAmounts.set(tx.txId, Math.min(val, tx.remainingAmount));
          else nTo1TxAmounts.delete(tx.txId);
          render();
        });
        row.append(cb, info, amtInp);
        listWrap.appendChild(row);
      }
      card.appendChild(listWrap);

      if (canMutate) {
        const foot = el(doc, 'div', 'ops-fin-card-top');
        foot.style.marginTop = '10px';
        foot.appendChild(el(doc, 'span', 'ops-help', `Đang ghép ${chosenTxs.length} giao dịch · Tổng: ${formatVnd(totalAssigned)}`));
        const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', `Phân bổ vào ${targetOrder.orderCode}`);
        submitBtn.type = 'button';
        submitBtn.disabled = busy || chosenTxs.length === 0 || targetOrder.isLocked === true;
        submitBtn.addEventListener('click', async () => {
          if (busy || !chosenTxs.length) return;
          busy = true;
          render();
          let anyNeedsDrain = false;
          let maxRem = 0;
          try {
            for (const item of chosenTxs) {
              const res = await ctx.client.allocatePayments({
                txId: item.tx.txId,
                allocations: [{ orderCode: targetOrder.orderCode, amount: item.amount }]
              });
              if (res?.needsDrain === true || Number(res?.remainingLoyaltyGroups || 0) > 0) {
                anyNeedsDrain = true;
                maxRem = Math.max(maxRem, Number(res?.remainingLoyaltyGroups || 1));
              }
            }
            toast(`Đã phân bổ ${chosenTxs.length} giao dịch vào ${targetOrder.orderCode}.`, 'success');
            nTo1TxAmounts = new Map();
            if (anyNeedsDrain) await runAutoDrainLoop(maxRem);
            await loadAllData();
          } catch (err) {
            toast(`Phân bổ lỗi: ${err?.message || 'Lỗi máy chủ'}`, 'error');
            await loadAllData();
          } finally {
            busy = false;
            if (!destroyed) render();
          }
        });
        foot.appendChild(submitBtn);
        card.appendChild(foot);
      }
    }
    return card;
  }

  function buildImportSheetsPanel() {
    const card = el(doc, 'section', 'ops-card');
    card.appendChild(el(doc, 'h2', 'ops-section-title', 'Nhập File Đối soát / File Vé máy bay & Sao kê NH'));
    card.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Tự động đồng bộ Thực thu/Thực chi theo Mã đơn nội bộ (orderCode), cập nhật Sổ quỹ theo cột Tình trạng (+chi / -thu), khóa chống trùng 3 tầng GDxxxx; dòng thiếu/trùng mã tự đẩy vào Hàng chờ đối soát.'
    ));

    const tabs = el(doc, 'div', 'ops-fin-pill-row');
    tabs.style.margin = '10px 0';
    [
      { key: 'reconcile_sheet', label: 'File Đối soát' },
      { key: 'flight_ticket_sheet', label: 'File Vé máy bay' },
      { key: 'bank_paste', label: 'Sao kê NH (CSV/TSV)' },
      { key: 'bank_manual', label: 'Thêm tay 1 dòng sao kê' }
    ].forEach((t) => {
      const b = el(doc, 'button', `ops-fin-pill-btn${importSubTab === t.key ? ' is-active' : ''}`, t.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        importSubTab = t.key;
        render();
      });
      tabs.appendChild(b);
    });
    card.appendChild(tabs);

    if (!canMutate) {
      card.appendChild(el(doc, 'div', 'ops-alert ops-alert-blue', 'Chế độ Chỉ xem (chỉ Kế toán được nhập dữ liệu đối soát / sao kê).'));
      return card;
    }

    if (importSubTab === 'reconcile_sheet' || importSubTab === 'flight_ticket_sheet') {
      const form = el(doc, 'form', 'ops-form-stack');
      const isFlight = importSubTab === 'flight_ticket_sheet';

      const fAccGrp = el(doc, 'label', 'ops-field');
      fAccGrp.appendChild(el(doc, 'span', 'ops-label', 'Nhóm tài khoản mặc định'));
      const agSel = doc.createElement('select');
      agSel.className = 'ops-select';
      for (const ag of ACCOUNT_GROUP_OPTIONS) {
        const o = doc.createElement('option');
        o.value = ag.value;
        o.textContent = ag.label;
        agSel.appendChild(o);
      }
      fAccGrp.appendChild(agSel);

      const fArea = el(doc, 'label', 'ops-field');
      fArea.appendChild(el(
        doc,
        'span',
        'ops-label',
        isFlight
          ? 'Dán dòng File Vé máy bay (Ngày, IN/OUT, Số tiền, Mã đơn, Nhóm TK, Tình trạng, Mã Ref, Nội dung)'
          : 'Dán dòng File Đối soát (Ngày, IN/OUT, Số tiền, Mã đơn, Nhóm TK, Tình trạng, Mã Ref, Nội dung)'
      ));
      const area = doc.createElement('textarea');
      area.className = 'ops-textarea';
      area.rows = 5;
      area.placeholder = isFlight
        ? '2026-12-20, OUT, 3450000, TIMESBK9001, COMPANY_ACCOUNT, AG 2027, VNA-8821, Xuat ve khu hoi HAN-DAD'
        : '2026-12-20, OUT, 10000000, TIMESBK9001, COMPANY_ACCOUNT, AG 2027, FT9901, Ung quy AG 2027\n2026-12-20, IN, 10000000, TIMESBK9002, PERSONAL_ACCOUNT, Công nợ Linh Huy, FT9902, Thu ho khach';
      fArea.appendChild(area);

      const preview = el(doc, 'div', 'ops-help', 'Chưa có dòng dữ liệu hợp lệ.');
      const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', isFlight ? 'Nhập File Vé máy bay (0 dòng)' : 'Nhập File Đối soát (0 dòng)');
      submitBtn.type = 'submit';
      submitBtn.disabled = true;

      const updatePrev = () => {
        const rows = parseReconcileSheetLines(area.value, { defaultAccountGroup: agSel.value });
        submitBtn.textContent = `${isFlight ? 'Nhập File Vé máy bay' : 'Nhập File Đối soát'} (${rows.length} dòng)`;
        submitBtn.disabled = busy || rows.length === 0;
        const missingCode = rows.filter((r) => !r.orderCode).length;
        const fundRows = rows.filter((r) => r.statusColumnLabel).length;
        preview.textContent = rows.length
          ? `Nhận diện ${rows.length} dòng · ${fundRows} dòng ghi Sổ quỹ Tình trạng · ${missingCode} dòng thiếu Mã đơn (sẽ đẩy vào Hàng chờ đối soát).`
          : 'Chưa có dòng dữ liệu hợp lệ.';
      };
      area.addEventListener('input', updatePrev);
      agSel.addEventListener('change', updatePrev);

      form.append(fAccGrp, fArea, preview);
      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
      actRow.appendChild(submitBtn);
      form.appendChild(actRow);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy) return;
        const rows = parseReconcileSheetLines(area.value, { defaultAccountGroup: agSel.value });
        if (!rows.length) return;
        busy = true;
        submitBtn.disabled = true;
        try {
          if (typeof ctx.client.importReconcileSheetRows === 'function') {
            const res = await ctx.client.importReconcileSheetRows({
              sourceType: importSubTab,
              rows
            });
            const queued = Number(res?.reviewQueueCount ?? res?.queuedForReviewCount ?? res?.reviewQueueAdded ?? 0);
            toast(`Đã nhập ${rows.length} dòng (${queued} dòng chuyển Hàng chờ đối soát).`, 'success');
          } else {
            await ctx.client.importBankTransactions(rows);
            toast(`Đã nạp ${rows.length} giao dịch.`, 'success');
          }
          area.value = '';
          await loadAllData();
        } catch (err) {
          toast(`Nhập dữ liệu thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });
      card.appendChild(form);
    } else if (importSubTab === 'bank_paste') {
      const banks = getConfiguredBanks(ctx);
      const defaultBank = banks[0] || 'Tài khoản chính Times Travel';
      const form = el(doc, 'form', 'ops-form-stack');
      const cfgRow = el(doc, 'div', 'ops-grid-2');

      const fBank = el(doc, 'label', 'ops-field');
      fBank.appendChild(el(doc, 'span', 'ops-label', 'Tài khoản ngân hàng mặc định'));
      const bankInput = doc.createElement('input');
      bankInput.type = 'text';
      bankInput.className = 'ops-input';
      bankInput.value = defaultBank;
      fBank.appendChild(bankInput);

      const fDir = el(doc, 'label', 'ops-field');
      fDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều mặc định'));
      const dirSel = doc.createElement('select');
      dirSel.className = 'ops-select';
      [
        { value: 'IN', label: 'IN — Tiền vào (Thu khách)' },
        { value: 'OUT', label: 'OUT — Tiền ra (Chi NCC)' }
      ].forEach((d) => {
        const o = doc.createElement('option');
        o.value = d.value;
        o.textContent = d.label;
        dirSel.appendChild(o);
      });
      fDir.appendChild(dirSel);
      cfgRow.append(fBank, fDir);

      const fArea = el(doc, 'label', 'ops-field');
      fArea.appendChild(el(doc, 'span', 'ops-label', 'Dán sao kê NH (Ngày, IN/OUT, Số tiền, TK NH, Mã Ref, Nội dung)'));
      const pasteArea = doc.createElement('textarea');
      pasteArea.className = 'ops-textarea';
      pasteArea.rows = 4;
      pasteArea.placeholder = '2026-12-20, IN, 7120000, VCB-0011, FT26354001, Nguyen Mai An TT 2 don';
      fArea.appendChild(pasteArea);

      const previewBox = el(doc, 'div', 'ops-help', 'Chưa có dòng dữ liệu hợp lệ.');
      const submitBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Nạp sao kê (0 dòng)');
      submitBtn.type = 'submit';
      submitBtn.disabled = true;

      const updatePreview = () => {
        const rows = parseBankStatementLines(pasteArea.value, {
          defaultBankAccount: bankInput.value.trim() || defaultBank,
          defaultDirection: dirSel.value
        });
        submitBtn.textContent = `Nạp sao kê (${rows.length} dòng)`;
        submitBtn.disabled = busy || rows.length === 0;
        previewBox.textContent = rows.length ? `Nhận diện ${rows.length} giao dịch sao kê hợp lệ.` : 'Chưa có dòng dữ liệu hợp lệ.';
      };
      pasteArea.addEventListener('input', updatePreview);
      bankInput.addEventListener('input', updatePreview);
      dirSel.addEventListener('change', updatePreview);

      form.append(cfgRow, fArea, previewBox);
      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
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
          await loadAllData();
        } catch (err) {
          toast(`Nạp sao kê lỗi: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });
      card.appendChild(form);
    } else {
      const banks = getConfiguredBanks(ctx);
      const defaultBank = banks[0] || 'Tài khoản chính Times Travel';
      const form = el(doc, 'form', 'ops-form-stack');
      const g1 = el(doc, 'div', 'ops-grid-3');

      const fDir = el(doc, 'label', 'ops-field');
      fDir.appendChild(el(doc, 'span', 'ops-label', 'Chiều giao dịch *'));
      const dirSel = doc.createElement('select');
      dirSel.className = 'ops-select';
      [{ value: 'IN', label: 'IN — Tiền vào' }, { value: 'OUT', label: 'OUT — Tiền ra' }].forEach((d) => {
        const o = doc.createElement('option');
        o.value = d.value;
        o.textContent = d.label;
        dirSel.appendChild(o);
      });
      fDir.appendChild(dirSel);

      const fAmt = el(doc, 'label', 'ops-field');
      fAmt.appendChild(el(doc, 'span', 'ops-label', 'Số tiền (VND) *'));
      const amtInput = doc.createElement('input');
      amtInput.type = 'text';
      amtInput.inputMode = 'numeric';
      amtInput.className = 'ops-input';
      fAmt.appendChild(amtInput);

      const fDate = el(doc, 'label', 'ops-field');
      fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày'));
      const dateInput = doc.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'ops-input';
      dateInput.value = todayIso();
      fDate.appendChild(dateInput);
      g1.append(fDir, fAmt, fDate);

      const fDesc = el(doc, 'label', 'ops-field');
      fDesc.appendChild(el(doc, 'span', 'ops-label', 'Nội dung chuyển khoản *'));
      const descInput = doc.createElement('input');
      descInput.type = 'text';
      descInput.className = 'ops-input';
      descInput.placeholder = 'VD: Khach chuyen khoan 7.120.000 cho 2 don';
      fDesc.appendChild(descInput);

      const saveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Thêm giao dịch sao kê');
      saveBtn.type = 'submit';
      const actRow = el(doc, 'div', 'ops-fin-modal-actions');
      actRow.appendChild(saveBtn);
      form.append(g1, fDesc, actRow);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const amount = Math.abs(parseMoney(amtInput.value));
        const description = descInput.value.trim();
        if (!Number.isFinite(amount) || amount <= 0 || !description) {
          toast('Vui lòng nhập Số tiền và Nội dung chuyển khoản.', 'error');
          return;
        }
        busy = true;
        saveBtn.disabled = true;
        try {
          await ctx.client.importBankTransactions([{
            direction: dirSel.value,
            amount,
            txDate: dateInput.value || todayIso(),
            bankAccount: defaultBank,
            txRef: `MAN-${Date.now()}`,
            description
          }]);
          toast('Đã thêm giao dịch sao kê (GD).', 'success');
          await loadAllData();
        } catch (err) {
          toast(`Lỗi thêm giao dịch: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          busy = false;
          if (!destroyed) render();
        }
      });
      card.appendChild(form);
    }
    return card;
  }

  function buildFundLedgersPanel() {
    const card = el(doc, 'section', 'ops-card');
    card.setAttribute('data-panel', 'fund-ledgers');
    card.appendChild(el(doc, 'h2', 'ops-section-title', 'Sổ Quỹ & Công nợ NCC theo cột Tình trạng (+chi / -thu)'));
    card.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Quy ước dấu sổ quỹ: Phát sinh nợ (Chi) ghi cộng (+), Phát sinh có (Thu) ghi trừ (-). Không làm đảo chiều Thực thu / Thực chi gốc của đơn hàng.'
    ));

    // Aggregate by fundLabel
    const byFund = new Map();
    for (const item of fundLedgers) {
      const label = String(item?.fundLabel || item?.statusColumnLabel || item?.fundKey || 'Quỹ khác').trim();
      if (!byFund.has(label)) {
        byFund.set(label, { label, balance: 0, entries: [] });
      }
      const grp = byFund.get(label);
      const delta = Number(item?.signedDelta ?? (item?.direction === 'IN' ? -Math.abs(Number(item?.amount) || 0) : Math.abs(Number(item?.amount) || 0))) || 0;
      grp.balance += delta;
      grp.entries.push({ ...item, signedDelta: delta });
    }

    const groups = Array.from(byFund.values());
    if (!groups.length) {
      card.appendChild(el(doc, 'div', 'ops-fin-empty', 'Chưa có phát sinh Sổ quỹ theo cột Tình trạng (như AG 2027, Công nợ Linh Huy).'));
      return card;
    }

    const filterRow = el(doc, 'div', 'ops-fin-pill-row');
    filterRow.style.margin = '10px 0';
    const allPill = el(doc, 'button', `ops-fin-pill-btn${fundLabelFilter === 'ALL' ? ' is-active' : ''}`, `Tất cả quỹ (${groups.length})`);
    allPill.type = 'button';
    allPill.addEventListener('click', () => { fundLabelFilter = 'ALL'; render(); });
    filterRow.appendChild(allPill);
    for (const g of groups) {
      const b = el(doc, 'button', `ops-fin-pill-btn${fundLabelFilter === g.label ? ' is-active' : ''}`, `${g.label} (${formatVnd(g.balance, { showPlus: true })})`);
      b.type = 'button';
      b.addEventListener('click', () => { fundLabelFilter = g.label; render(); });
      filterRow.appendChild(b);
    }
    card.appendChild(filterRow);

    const visibleGroups = fundLabelFilter === 'ALL' ? groups : groups.filter((g) => g.label === fundLabelFilter);
    const listWrap = el(doc, 'div', 'ops-form-stack');
    for (const g of visibleGroups) {
      const box = el(doc, 'div', 'ops-fin-m-card');
      const top = el(doc, 'div', 'ops-fin-m-card-top');
      top.append(
        el(doc, 'span', 'ops-fin-pill-tag is-lavender', g.label),
        el(doc, 'strong', `ops-fin-m-amount ${g.balance >= 0 ? 'is-terracotta' : 'is-emerald'}`, formatVnd(g.balance, { showPlus: true }))
      );
      box.appendChild(top);

      for (const e of g.entries.slice(0, 12)) {
        const line = el(doc, 'div', 'ops-fin-ledger-entry');
        const left = el(doc, 'div', '');
        left.append(
          el(doc, 'strong', '', `${e.voucherNo || e.gdCode || e.orderCode || 'Phát sinh'} · ${e.direction === 'IN' ? 'Thu (-)' : 'Chi (+)'}`),
          el(doc, 'div', 'ops-help', `${formatDateVi(e.txDate || e.createdAt)} · ${e.description || e.reason || ''}`)
        );
        const right = el(doc, 'strong', e.signedDelta >= 0 ? 'is-terracotta' : 'is-emerald', formatVnd(e.signedDelta, { showPlus: true }));
        line.append(left, right);
        box.appendChild(line);
      }
      listWrap.appendChild(box);
    }
    card.appendChild(listWrap);
    return card;
  }

  function buildReviewQueuePanel() {
    const card = el(doc, 'section', 'ops-card');
    card.setAttribute('data-panel', 'review-queue');
    card.appendChild(el(doc, 'h2', 'ops-section-title', `Hàng chờ đối soát thiếu/trùng mã (${reviewQueue.length})`));
    card.appendChild(el(
      doc,
      'p',
      'ops-help',
      'Các dòng từ File Đối soát / File Vé máy bay thiếu mã đơn, trùng mã mơ hồ hoặc nghi trùng giao dịch xuyên nguồn (Cross-Source Collision) chờ Kế toán kiểm tra.'
    ));

    const openItems = reviewQueue.filter((it) => String(it?.status || 'open').toLowerCase() !== 'resolved' && String(it?.status || '').toLowerCase() !== 'dismissed');
    if (!openItems.length) {
      card.appendChild(el(doc, 'div', 'ops-fin-empty', 'Không có dòng nào đang chờ kiểm tra đối soát.'));
      return card;
    }

    const list = el(doc, 'div', 'ops-form-stack');
    for (const item of openItems) {
      const box = el(doc, 'article', 'ops-fin-m-card');
      const top = el(doc, 'div', 'ops-fin-m-card-top');
      top.append(
        el(doc, 'span', 'ops-fin-pill-tag is-peach', item.reason || item.reasonCode || 'THIẾU / TRÙNG MÃ'),
        el(doc, 'strong', 'ops-fin-m-amount', formatVnd(item.amount || 0))
      );
      box.appendChild(top);
      box.append(
        el(doc, 'div', 'ops-fin-m-code', `${item.sourceType || 'File đối soát'} · ${item.bankTxRef || item.itemId || item.id || '—'}`),
        el(doc, 'div', 'ops-fin-m-meta', `${formatDateVi(item.txDate || item.createdAt)} · ${item.description || item.reason || ''}`)
      );

      if (canMutate && typeof ctx.client.resolveReconcileReviewItem === 'function') {
        const actRow = el(doc, 'div', 'ops-fin-m-card-foot');
        const codeInp = doc.createElement('input');
        codeInp.type = 'text';
        codeInp.className = 'ops-input';
        codeInp.style.maxWidth = '170px';
        codeInp.placeholder = 'Nhập mã TIMESBK...';
        codeInp.value = String(item.suggestedOrderCode || item.orderCode || '');

        const btnGroup = el(doc, 'div', 'ops-fin-inline-flex');
        const resolveBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Gán đơn & Xác nhận');
        resolveBtn.type = 'button';
        resolveBtn.disabled = busy;
        resolveBtn.addEventListener('click', async () => {
          const targetCode = codeInp.value.trim().toUpperCase();
          if (!targetCode) {
            toast('Vui lòng nhập mã đơn nội bộ để gắn dòng này.', 'warn');
            return;
          }
          busy = true;
          render();
          try {
            await ctx.client.resolveReconcileReviewItem({
              itemId: item.itemId || item.reviewId || item.id,
              resolution: 'allocate_order',
              orderCode: targetCode
            });
            toast(`Đã gán dòng đối soát vào đơn ${targetCode}.`, 'success');
            await loadAllData();
          } catch (err) {
            toast(`Xử lý thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
          } finally {
            busy = false;
            if (!destroyed) render();
          }
        });

        const dismissBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Bỏ qua trùng');
        dismissBtn.type = 'button';
        dismissBtn.disabled = busy;
        dismissBtn.addEventListener('click', async () => {
          busy = true;
          render();
          try {
            await ctx.client.resolveReconcileReviewItem({
              itemId: item.itemId || item.reviewId || item.id,
              resolution: 'mark_duplicate'
            });
            toast('Đã đánh dấu bỏ qua dòng trùng.', 'success');
            await loadAllData();
          } catch (err) {
            toast(`Thao tác thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
          } finally {
            busy = false;
            if (!destroyed) render();
          }
        });

        btnGroup.append(resolveBtn, dismissBtn);
        actRow.append(codeInp, btnGroup);
        box.appendChild(actRow);
      }
      list.appendChild(box);
    }
    card.appendChild(list);
    return card;
  }

  function renderThuChiMode() {
    const q = searchQuery.trim().toLowerCase();
    const matchesCommonFilters = (item) => {
      if (accountGroupFilter !== 'ALL') {
        const ag = String(item?.accountGroup || 'COMPANY_ACCOUNT').toUpperCase();
        if (ag !== accountGroupFilter) return false;
      }
      if (monthFilter) {
        const dt = String(item?.voucherDate || item?.txDate || item?.createdAt || '').slice(0, 7);
        if (dt && dt !== monthFilter) return false;
      }
      if (q) {
        const hay = `${item?.voucherNo || ''} ${item?.gdCode || ''} ${item?.txRef || ''} ${item?.orderCode || ''} ${item?.partyName || ''} ${item?.payerName || ''} ${item?.receiverName || ''} ${item?.description || ''} ${item?.reason || ''} ${item?.salesName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const ptcList = vouchers.filter((v) => normalizeVoucherType(v) === 'PTC' && v.status !== 'approved' && v.status !== 'voided').filter(matchesCommonFilters);
    const ptList = vouchers.filter((v) => normalizeVoucherType(v) === 'PT' && v.status !== 'voided').filter(matchesCommonFilters);
    const pcList = canSeeActualPaid ? vouchers.filter((v) => (normalizeVoucherType(v) === 'PC' || normalizeVoucherType(v) === 'ADJ') && v.status !== 'voided').filter(matchesCommonFilters) : [];
    const cqList = canSeeActualPaid ? vouchers.filter((v) => normalizeVoucherType(v) === 'CQ' && v.status !== 'voided').filter(matchesCommonFilters) : [];
    const unallocTxs = transactions.filter((t) => t.remainingAmount > 0 && (canSeeActualPaid || t.direction === 'IN')).filter(matchesCommonFilters);
    const totalUnallocAmt = unallocTxs.reduce((s, t) => s + t.remainingAmount, 0);
    const openReviewCount = reviewQueue.filter((it) => String(it?.status || 'open').toLowerCase() !== 'resolved' && String(it?.status || '').toLowerCase() !== 'dismissed').length;

    // 1. Header (Mẫu 2)
    const head = el(doc, 'div', 'ops-fin-m1-head');
    const hLeft = el(doc, 'div', '');
    hLeft.append(
      el(doc, 'h1', 'ops-fin-m1-title', 'Thu/Chi'),
      el(doc, 'p', 'ops-fin-m1-sub', 'Theo dõi phiếu thu, phiếu chi và đối soát')
    );

    const hRight = el(doc, 'div', 'ops-fin-m1-head-actions');
    if (canMutate) {
      const addBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', '+ Tạo phiếu');
      addBtn.type = 'button';
      addBtn.setAttribute('data-action', 'open-create-voucher');
      addBtn.addEventListener('click', () => openCreateVoucherModal({
        voucherType: thuchiTab === 'PC' ? 'PC' : (thuchiTab === 'CQ' ? 'CQ' : (thuchiTab === 'PT' ? 'PT' : 'PTC'))
      }));
      hRight.appendChild(addBtn);
    }
    head.append(hLeft, hRight);
    container.appendChild(head);

    if (!canMutate) {
      const ro = el(doc, 'div', 'ops-fin-readonly-strip');
      ro.setAttribute('data-readonly-finance', 'true');
      ro.append(createIconSvg(doc, 'lock'), el(doc, 'span', '', 'Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu)'));
      container.appendChild(ro);
    }

    // 2. Segmented 3-Tab Bar (Mẫu 2: Phiếu thu chờ | Phiếu thu | Phiếu chi)
    const segBar = el(doc, 'div', 'ops-fin-seg-tabs');
    segBar.setAttribute('role', 'tablist');
    const primaryTabs = [
      { key: 'PTC', label: 'Phiếu thu chờ' },
      { key: 'PT', label: 'Phiếu thu' }
    ];
    if (canSeeActualPaid) primaryTabs.push({ key: 'PC', label: 'Phiếu chi' });
    for (const t of primaryTabs) {
      const btn = el(doc, 'button', `ops-fin-seg-btn${thuchiTab === t.key ? ' is-active' : ''}`, t.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-thuchi-tab', t.key);
      btn.addEventListener('click', () => {
        thuchiTab = t.key;
        render();
      });
      segBar.appendChild(btn);
    }
    container.appendChild(segBar);

    // 3. 2-Column KPI Cards (Mẫu 2: CHỜ ĐỐI SOÁT | TIỀN CHƯA PHÂN BỔ)
    const kpi2 = el(doc, 'div', 'ops-fin-m-kpi-2');

    const k1 = el(doc, 'button', 'ops-fin-m-kpi-card');
    k1.type = 'button';
    k1.setAttribute('data-kpi-card', 'pending-ptc');
    const k1Body = el(doc, 'div', '');
    k1Body.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CHỜ ĐỐI SOÁT'),
      el(doc, 'div', 'ops-fin-m-kpi-val', `${ptcList.length} phiếu`)
    );
    k1.append(k1Body, createIconSvg(doc, 'chevron'));
    k1.addEventListener('click', () => {
      thuchiTab = 'PTC';
      render();
    });

    const k2 = el(doc, 'button', 'ops-fin-m-kpi-card');
    k2.type = 'button';
    k2.setAttribute('data-kpi-card', 'unallocated-gd');
    const k2Body = el(doc, 'div', '');
    k2Body.append(
      el(doc, 'div', 'ops-fin-m-kpi-lbl', 'TIỀN CHƯA PHÂN BỔ'),
      el(doc, 'div', 'ops-fin-m-kpi-val is-purple', formatVnd(totalUnallocAmt))
    );
    k2.append(k2Body, createIconSvg(doc, 'chevron'));
    k2.addEventListener('click', () => {
      thuchiTab = 'UNALLOCATED';
      render();
    });

    kpi2.append(k1, k2);
    container.appendChild(kpi2);

    // 4. Secondary Extended Tools Pill Strip (GD / CQ / Sổ quỹ / Hàng chờ / Nhập File)
    const utilPills = el(doc, 'div', 'ops-fin-pill-row');
    const extraTabs = [
      { key: 'UNALLOCATED', label: `Chưa phân bổ GD (${unallocTxs.length})` }
    ];
    if (canSeeActualPaid) {
      extraTabs.push({ key: 'CQ', label: `Chuyển quỹ nội bộ CQ (${cqList.length})` });
      extraTabs.push({ key: 'FUND_LEDGER', label: `Sổ quỹ Tình trạng (${fundLedgers.length})` });
      extraTabs.push({ key: 'REVIEW_QUEUE', label: `Hàng chờ đối soát (${openReviewCount})` });
      extraTabs.push({ key: 'IMPORT_SHEET', label: 'Nhập File Đối soát / Vé MB' });
    }
    for (const et of extraTabs) {
      const p = el(doc, 'button', `ops-fin-pill-btn${thuchiTab === et.key ? ' is-active' : ''}`, et.label);
      p.type = 'button';
      p.setAttribute('data-thuchi-tool', et.key);
      p.addEventListener('click', () => {
        thuchiTab = et.key;
        render();
      });
      utilPills.appendChild(p);
    }
    container.appendChild(utilPills);

    // 5. Search + Filter Bar (Mẫu 2)
    const searchBar = el(doc, 'div', 'ops-fin-search-row');
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap');
    searchBox.appendChild(createIconSvg(doc, 'search'));
    const sInp = doc.createElement('input');
    sInp.type = 'search';
    sInp.className = 'ops-fin-search-input';
    sInp.value = searchQuery;
    sInp.placeholder = 'Tìm mã phiếu, mã đơn, tên...';
    sInp.addEventListener('input', () => {
      searchQuery = sInp.value;
      render();
    });
    searchBox.appendChild(sInp);

    const filtBtn = el(doc, 'button', `ops-fin-filter-btn${filterPanelOpen ? ' is-active' : ''}`);
    filtBtn.type = 'button';
    filtBtn.append(createIconSvg(doc, 'filter'), el(doc, 'span', '', 'Bộ lọc'));
    filtBtn.addEventListener('click', () => {
      filterPanelOpen = !filterPanelOpen;
      render();
    });
    searchBar.append(searchBox, filtBtn);
    container.appendChild(searchBar);

    if (filterPanelOpen) {
      const fPanel = el(doc, 'div', 'ops-card ops-grid-2');
      const fAg = el(doc, 'label', 'ops-field');
      fAg.appendChild(el(doc, 'span', 'ops-label', 'Nguồn / Đích tiền'));
      const agSel = doc.createElement('select');
      agSel.className = 'ops-select';
      [{ value: 'ALL', label: 'Tất cả tài khoản' }, ...ACCOUNT_GROUP_OPTIONS].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (accountGroupFilter === opt.value) o.selected = true;
        agSel.appendChild(o);
      });
      agSel.addEventListener('change', () => { accountGroupFilter = agSel.value; render(); });
      fAg.appendChild(agSel);

      const fMo = el(doc, 'label', 'ops-field');
      fMo.appendChild(el(doc, 'span', 'ops-label', 'Tháng chứng từ'));
      const moInp = doc.createElement('input');
      moInp.type = 'month';
      moInp.className = 'ops-input';
      moInp.value = monthFilter;
      moInp.addEventListener('change', () => { monthFilter = moInp.value; render(); });
      fMo.appendChild(moInp);

      fPanel.append(fAg, fMo);
      container.appendChild(fPanel);
    }

    // 6. Tab Content
    if (thuchiTab === 'PTC') {
      const secHead = el(doc, 'div', 'ops-fin-m-sec-head');
      secHead.append(
        el(doc, 'span', 'ops-fin-m1-sec-label', 'PHIẾU CẦN XỬ LÝ'),
        el(doc, 'span', 'ops-help', 'Ưu tiên việc đã có UNC')
      );
      container.appendChild(secHead);

      const cardsWrap = el(doc, 'div', 'ops-form-stack');
      for (const v of ptcList) {
        const card = el(doc, 'article', 'ops-fin-m-card');
        card.setAttribute('data-voucher-no', v.voucherNo || '');
        const top = el(doc, 'div', 'ops-fin-m-card-top');
        top.append(
          el(doc, 'span', 'ops-fin-pill-tag is-peach', 'CHỜ ĐỐI SOÁT'),
          el(doc, 'strong', 'ops-fin-m-amount', formatVnd(v.amount))
        );
        const codeRow = el(doc, 'div', 'ops-fin-m-code-row');
        codeRow.append(
          el(doc, 'strong', 'ops-fin-m-code', v.voucherNo || 'PTC'),
          el(doc, 'span', 'ops-fin-m-subcode', v.orderCode ? `Đơn ${v.orderCode}` : 'Ngoài booking')
        );
        const accLbl = ACCOUNT_GROUP_SHORT[String(v.accountGroup || 'COMPANY_ACCOUNT').toUpperCase()] || 'TK công ty';
        const meta = el(doc, 'div', 'ops-fin-m-meta', `${accLbl} \u00b7 ${v.salesName ? `NVPT: ${v.salesName}` : (v.partyName || 'Khách hàng')}`);

        const foot = el(doc, 'div', 'ops-fin-m-card-foot');
        const hasUnc = Boolean(v.hasUnc || v.uncFileId || v.uncAttached);
        const uncWrap = el(doc, 'span', `ops-fin-dot-label ${hasUnc ? 'is-emerald' : 'is-muted'}`);
        uncWrap.append(el(doc, 'span', 'ops-fin-dot'), el(doc, 'span', '', hasUnc ? 'Đã có UNC' : 'Chưa có UNC'));
        foot.appendChild(uncWrap);

        if (canMutate) {
          const btn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Đối soát');
          btn.type = 'button';
          btn.disabled = busy;
          btn.setAttribute('data-action', 'approve-ptc');
          btn.addEventListener('click', () => handleApprovePtc(v));
          foot.appendChild(btn);
        }

        card.append(top, codeRow, meta, foot);
        cardsWrap.appendChild(card);
      }

      // CHƯA PHÂN BỔ cards directly below PTC (1:1 Mockup Image 02)
      for (const tx of unallocTxs.slice(0, 6)) {
        const card = el(doc, 'article', 'ops-fin-m-card');
        card.setAttribute('data-gd-id', tx.txId);
        const top = el(doc, 'div', 'ops-fin-m-card-top');
        top.append(
          el(doc, 'span', 'ops-fin-pill-tag is-lavender', 'CHƯA PHÂN BỔ'),
          el(doc, 'strong', 'ops-fin-m-amount', formatVnd(tx.remainingAmount))
        );
        const codeRow = el(doc, 'div', 'ops-fin-m-code-row');
        codeRow.append(
          el(doc, 'strong', 'ops-fin-m-code', tx.gdCode || tx.txRef || 'GD'),
          el(doc, 'span', 'ops-fin-m-subcode', 'Chưa gắn đơn')
        );
        const accLbl = ACCOUNT_GROUP_SHORT[tx.accountGroup] || 'TK công ty';
        const meta = el(doc, 'div', 'ops-fin-m-meta', `${accLbl} \u00b7 Tiền đã xác nhận${tx.description ? ` \u00b7 ${tx.description}` : ''}`);

        const foot = el(doc, 'div', 'ops-fin-m-card-foot');
        foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', 'Chưa trừ công nợ đơn'));
        if (canMutate) {
          const btn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Phân bổ');
          btn.type = 'button';
          btn.setAttribute('data-action', 'allocate-gd');
          btn.addEventListener('click', () => {
            selectedTxId = tx.txId;
            allocMode = '1_TO_N';
            thuchiTab = 'UNALLOCATED';
            render();
          });
          foot.appendChild(btn);
        }
        card.append(top, codeRow, meta, foot);
        cardsWrap.appendChild(card);
      }

      if (!ptcList.length && !unallocTxs.length) {
        cardsWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Hiện chưa có Phiếu thu chờ (PTC) hay Tiền chưa phân bổ (GD) nào.'));
      }
      container.appendChild(cardsWrap);

      const mintNote = el(doc, 'div', 'ops-fin-mint-note is-single');
      mintNote.append(el(doc, 'span', 'ops-fin-dot is-emerald'), el(doc, 'strong', 'ops-fin-mint-note-title', 'Có UNC không đồng nghĩa đã thực thu.'));
      container.appendChild(mintNote);
    } else if (thuchiTab === 'PT' || thuchiTab === 'PC') {
      const list = thuchiTab === 'PT' ? ptList : pcList;
      if (!list.length) {
        container.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', `Chưa có ${thuchiTab === 'PT' ? 'Phiếu thu (PT)' : 'Phiếu chi (PC)'} nào khớp bộ lọc.`));
      } else {
        const wrap = el(doc, 'div', 'ops-form-stack');
        for (const v of list) {
          const vt = normalizeVoucherType(v);
          const card = el(doc, 'article', 'ops-fin-m-card');
          const top = el(doc, 'div', 'ops-fin-m-card-top');
          const catLbl = BUSINESS_CATEGORY_LABELS[v.businessCategory] || (v.voucherScope === 'operating_expense' ? 'Chi phí công ty' : (vt === 'PT' ? 'Thu tiền đơn' : (vt === 'ADJ' ? 'Điều chỉnh' : 'Trả NCC')));
          top.append(
            el(doc, 'span', `ops-fin-pill-tag ${vt === 'PT' ? 'is-mint' : (vt === 'ADJ' ? 'is-lavender' : 'is-peach')}`, catLbl),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(vt === 'ADJ' ? (v.signedAmount ?? v.amount) : v.amount, { showPlus: vt === 'ADJ' }))
          );
          const codeRow = el(doc, 'div', 'ops-fin-m-code-row');
          codeRow.append(
            el(doc, 'strong', 'ops-fin-m-code', v.voucherNo || vt),
            el(doc, 'span', 'ops-fin-m-subcode', v.orderCode ? `Đơn ${v.orderCode}` : (v.fundLabel || v.statusColumnLabel || 'Ngoài booking'))
          );
          const accLbl = ACCOUNT_GROUP_SHORT[String(v.accountGroup || 'COMPANY_ACCOUNT').toUpperCase()] || 'TK công ty';
          const meta = el(doc, 'div', 'ops-fin-m-meta', `${accLbl} \u00b7 ${formatDateVi(v.voucherDate || v.createdAt)} \u00b7 ${v.partyName || v.payerName || v.receiverName || '—'}`);
          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', v.reason || 'Chứng từ đã xác nhận'));
          const pdfBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Xuất PDF');
          pdfBtn.type = 'button';
          pdfBtn.addEventListener('click', () => handleExportVoucherPdf(v));
          foot.appendChild(pdfBtn);
          card.append(top, codeRow, meta, foot);
          wrap.appendChild(card);
        }
        container.appendChild(wrap);
      }
    } else if (thuchiTab === 'UNALLOCATED') {
      container.appendChild(buildAllocationPanel());
      // Active allocations list with Confirm-Gated Reversal
      const activeAllocs = allocations.filter((a) => String(a.status || 'ACTIVE').toUpperCase() === 'ACTIVE');
      if (activeAllocs.length > 0) {
        const allocCard = el(doc, 'section', 'ops-card');
        allocCard.appendChild(el(doc, 'h2', 'ops-section-title', `Phân bổ đang hiệu lực (${activeAllocs.length})`));
        const alList = el(doc, 'div', 'ops-form-stack');
        for (const al of activeAllocs.slice(0, 20)) {
          const row = el(doc, 'div', 'ops-fin-ledger-entry');
          const left = el(doc, 'div', '');
          left.append(
            el(doc, 'strong', '', `${al.orderCode} · ${formatVnd(al.amount)}`),
            el(doc, 'div', 'ops-help', `Mã PB: ${al.allocationId || al.id} · GD: ${al.txRef || al.txId || '—'}`)
          );
          row.appendChild(left);
          if (canMutate) {
            const revBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Đảo phân bổ');
            revBtn.type = 'button';
            revBtn.addEventListener('click', () => openConfirmGatedReversalModal(al));
            row.appendChild(revBtn);
          }
          alList.appendChild(row);
        }
        allocCard.appendChild(alList);
        container.appendChild(allocCard);
      }
    } else if (thuchiTab === 'CQ') {
      const infoCard = el(doc, 'div', 'ops-fin-mint-note');
      infoCard.append(
        el(doc, 'div', 'ops-fin-mint-note-title', 'Chuyển quỹ nội bộ (CQ) không cộng trùng doanh thu / chi phí'),
        el(doc, 'div', 'ops-fin-mint-note-desc', 'Dùng cho nộp tiền thu hộ từ TK cá nhân về công ty, hoàn ứng cá nhân chi hộ marketing hoặc luân chuyển giữa các quỹ.')
      );
      container.appendChild(infoCard);

      if (canMutate) {
        const actRow = el(doc, 'div', 'ops-fin-modal-actions');
        const newCqBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', '+ Tạo phiếu Chuyển quỹ nội bộ (CQ)');
        newCqBtn.type = 'button';
        newCqBtn.addEventListener('click', () => openCreateVoucherModal({ voucherType: 'CQ', title: 'Chuyển quỹ nội bộ / Hoàn ứng (CQ)' }));
        actRow.appendChild(newCqBtn);
        container.appendChild(actRow);
      }

      if (!cqList.length) {
        container.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Chưa có chứng từ Chuyển quỹ nội bộ (CQ) nào.'));
      } else {
        const wrap = el(doc, 'div', 'ops-form-stack');
        for (const v of cqList) {
          const card = el(doc, 'article', 'ops-fin-m-card');
          const top = el(doc, 'div', 'ops-fin-m-card-top');
          top.append(
            el(doc, 'span', 'ops-fin-pill-tag is-lavender', BUSINESS_CATEGORY_LABELS[v.businessCategory] || 'Chuyển quỹ CQ'),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(v.amount))
          );
          card.append(
            top,
            el(doc, 'div', 'ops-fin-m-code', v.voucherNo || 'CQ'),
            el(doc, 'div', 'ops-fin-m-meta', `${ACCOUNT_GROUP_SHORT[v.fromAccountGroup] || v.fromAccountGroup || 'Nguồn'} -> ${ACCOUNT_GROUP_SHORT[v.toAccountGroup] || v.toAccountGroup || 'Đích'} · ${formatDateVi(v.voucherDate || v.createdAt)}`),
            el(doc, 'div', 'ops-fin-m-foot-note', v.reason || '')
          );
          wrap.appendChild(card);
        }
        container.appendChild(wrap);
      }
    } else if (thuchiTab === 'FUND_LEDGER') {
      container.appendChild(buildFundLedgersPanel());
    } else if (thuchiTab === 'REVIEW_QUEUE') {
      container.appendChild(buildReviewQueuePanel());
    } else if (thuchiTab === 'IMPORT_SHEET') {
      container.appendChild(buildImportSheetsPanel());
    }
  }

  function renderCongNoMode() {
    const q = searchQuery.trim().toLowerCase();
    const todayStr = todayIso();

    const activeOrders = orders.filter((o) => o && o.isDeleted !== true && o.status !== 'deleted');

    // Compute receivable & customer refund items
    const receivableItems = [];
    const payableItems = [];

    for (const o of activeOrders) {
      const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(o.customerRefundPaid) || 0));
      const netReceived = Math.max(0, ar - refundPaid);
      const remRecv = Math.max(0, tr - netReceived);
      const refundReq = o.customerRefundRequired !== undefined
        ? Math.max(0, Math.round(Number(o.customerRefundRequired) || 0))
        : Math.max(0, ar - tr - refundPaid);

      const tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
      const ap = canSeeActualPaid ? Math.max(0, Math.round(Number(o.actualPaid) || 0)) : 0;
      const remPay = Math.max(0, tp - ap);

      const dueDate = String(o.paymentDueDate || o.checkIn || '').slice(0, 10);
      const isOverdue = Boolean(dueDate && dueDate < todayStr);

      if (remRecv > 0 || refundReq > 0 || refundPaid > 0) {
        receivableItems.push({
          order: o,
          totalReceivable: tr,
          actualReceived: ar,
          remainingReceivable: remRecv,
          customerRefundRequired: refundReq,
          customerRefundPaid: refundPaid,
          dueDate,
          isOverdue: isOverdue && remRecv > 0
        });
      }
      // "Đơn hoàn thành vẫn hiện nếu còn phải trả NCC"
      if (canSeeActualPaid && remPay > 0 && o.status !== 'cancelled') {
        payableItems.push({
          order: o,
          totalPayable: tp,
          actualPaid: ap,
          remainingPayable: remPay,
          dueDate,
          isOverdue
        });
      }
    }

    const totalRemainingRecv = receivableItems.reduce((s, x) => s + x.remainingReceivable, 0);
    const totalRefundRequired = receivableItems.reduce((s, x) => s + x.customerRefundRequired, 0);
    const totalRemainingPay = payableItems.reduce((s, x) => s + x.remainingPayable, 0);
    const totalOverduePay = payableItems.filter((x) => x.isOverdue).reduce((s, x) => s + x.remainingPayable, 0);

    // 1. Header (Mẫu 3)
    const head = el(doc, 'div', 'ops-fin-m1-head');
    const hLeft = el(doc, 'div', '');
    hLeft.append(
      el(doc, 'h1', 'ops-fin-m1-title', 'Công nợ'),
      el(doc, 'p', 'ops-fin-m1-sub', 'Đơn hoàn thành vẫn hiện nếu còn phải trả NCC')
    );
    head.appendChild(hLeft);
    container.appendChild(head);

    if (!canMutate) {
      const ro = el(doc, 'div', 'ops-fin-readonly-strip');
      ro.setAttribute('data-readonly-finance', 'true');
      ro.append(createIconSvg(doc, 'lock'), el(doc, 'span', '', 'Chế độ Chỉ xem (chỉ Kế toán được lập/điều chỉnh phiếu)'));
      container.appendChild(ro);
    }

    // 2. Segmented 2-Tab Bar (Mẫu 3: Phải thu khách | Phải trả NCC)
    const segBar = el(doc, 'div', 'ops-fin-seg-tabs is-2col');
    const dTabs = [{ key: 'RECEIVABLE', label: 'Phải thu khách' }];
    if (canSeeActualPaid) dTabs.push({ key: 'PAYABLE', label: 'Phải trả NCC' });
    for (const t of dTabs) {
      const btn = el(doc, 'button', `ops-fin-seg-btn${debtTab === t.key ? ' is-active' : ''}`, t.label);
      btn.type = 'button';
      btn.setAttribute('data-debt-tab', t.key);
      btn.addEventListener('click', () => {
        debtTab = t.key;
        render();
      });
      segBar.appendChild(btn);
    }
    container.appendChild(segBar);

    // 3. 2-Column KPI Summary Cards (Mẫu 3)
    const kpi2 = el(doc, 'div', 'ops-fin-m-kpi-2');
    if (debtTab === 'PAYABLE') {
      const c1 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c1.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CÒN PHẢI TRẢ'), el(doc, 'div', 'ops-fin-m-kpi-val', formatVnd(totalRemainingPay)));
      const c2 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c2.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'ĐÃ QUÁ HẠN'), el(doc, 'div', 'ops-fin-m-kpi-val is-terracotta', formatVnd(totalOverduePay)));
      kpi2.append(c1, c2);
    } else {
      const c1 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c1.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CÒN PHẢI THU'), el(doc, 'div', 'ops-fin-m-kpi-val', formatVnd(totalRemainingRecv)));
      const c2 = el(doc, 'div', 'ops-fin-m-kpi-card');
      c2.append(el(doc, 'div', 'ops-fin-m-kpi-lbl', 'CÒN PHẢI HOÀN KHÁCH'), el(doc, 'div', 'ops-fin-m-kpi-val is-terracotta', formatVnd(totalRefundRequired)));
      kpi2.append(c1, c2);
    }
    container.appendChild(kpi2);

    // 4. Search + Filter Bar (Mẫu 3)
    const searchBar = el(doc, 'div', 'ops-fin-search-row');
    const searchBox = el(doc, 'div', 'ops-fin-search-wrap');
    searchBox.appendChild(createIconSvg(doc, 'search'));
    const sInp = doc.createElement('input');
    sInp.type = 'search';
    sInp.className = 'ops-fin-search-input';
    sInp.value = searchQuery;
    sInp.placeholder = 'Tìm mã đơn, nhà cung cấp, khách hàng...';
    sInp.addEventListener('input', () => {
      searchQuery = sInp.value;
      render();
    });
    searchBox.appendChild(sInp);

    const filtBtn = el(doc, 'button', `ops-fin-filter-btn${filterPanelOpen ? ' is-active' : ''}`);
    filtBtn.type = 'button';
    filtBtn.append(createIconSvg(doc, 'filter'), el(doc, 'span', '', 'Bộ lọc'));
    filtBtn.addEventListener('click', () => {
      filterPanelOpen = !filterPanelOpen;
      render();
    });
    searchBar.append(searchBox, filtBtn);
    container.appendChild(searchBar);

    if (filterPanelOpen) {
      const fRow = el(doc, 'div', 'ops-fin-pill-row');
      [
        { key: 'ALL', label: 'Tất cả khoản công nợ' },
        { key: 'OVERDUE', label: 'Chỉ khoản quá hạn' },
        { key: 'REFUND', label: 'Chỉ đơn hoàn tiền khách' }
      ].forEach((f) => {
        const b = el(doc, 'button', `ops-fin-pill-btn${debtFilter === f.key ? ' is-active' : ''}`, f.label);
        b.type = 'button';
        b.addEventListener('click', () => { debtFilter = f.key; render(); });
        fRow.appendChild(b);
      });
      container.appendChild(fRow);
    }

    container.appendChild(el(doc, 'div', 'ops-fin-m1-sec-label', 'CÁC KHOẢN CẦN XỬ LÝ'));

    const cardsWrap = el(doc, 'div', 'ops-form-stack');

    if (debtTab === 'RECEIVABLE') {
      const filtered = receivableItems.filter((item) => {
        if (debtFilter === 'OVERDUE' && !item.isOverdue) return false;
        if (debtFilter === 'REFUND' && item.customerRefundRequired <= 0 && item.customerRefundPaid <= 0) return false;
        if (q) {
          const hay = `${item.order.orderCode} ${item.order.guestRepName || ''} ${item.order.primaryServiceName || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (!filtered.length) {
        cardsWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có khoản phải thu / hoàn tiền khách nào khớp bộ lọc.'));
      } else {
        for (const item of filtered) {
          const hasRefund = item.customerRefundRequired > 0 || item.customerRefundPaid > 0;
          const card = el(doc, 'article', `ops-fin-m-card${hasRefund ? ' is-refund-highlight' : ''}`);
          card.setAttribute('data-debt-order', item.order.orderCode);

          const top = el(doc, 'div', 'ops-fin-m-card-top');
          top.append(
            el(
              doc,
              'span',
              `ops-fin-pill-tag ${hasRefund ? 'is-peach' : (item.isOverdue ? 'is-peach' : 'is-mint')}`,
              hasRefund ? 'HOÀN TIỀN KHÁCH' : (item.isOverdue ? 'QUÁ HẠN THU' : 'PHẢI THU KHÁCH')
            ),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(hasRefund ? item.customerRefundRequired : item.remainingReceivable))
          );

          card.append(
            top,
            el(doc, 'div', 'ops-fin-m-code', item.order.orderCode),
            el(doc, 'div', 'ops-fin-m-meta', `${item.order.guestRepName || 'Khách lẻ'}${item.order.primaryServiceName ? ` \u00b7 ${item.order.primaryServiceName}` : ''}`)
          );

          if (hasRefund) {
            const refundBar = el(
              doc,
              'div',
              'ops-fin-refund-strip',
              `Đã thu ${formatVnd(item.actualReceived)} \u00b7 Còn phải hoàn ${formatVnd(item.customerRefundRequired)} \u00b7 Đã hoàn ${formatVnd(item.customerRefundPaid)}`
            );
            refundBar.setAttribute('data-customer-refund-strip', item.order.orderCode);
            card.appendChild(refundBar);
          }

          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          foot.appendChild(el(
            doc,
            'span',
            'ops-fin-m-foot-note',
            hasRefund
              ? 'Phát sinh thu dư do hủy dịch vụ'
              : `Đã thu ${formatVnd(item.actualReceived)} / ${formatVnd(item.totalReceivable)}`
          ));

          const btnGroup = el(doc, 'div', 'ops-fin-inline-flex');
          if (hasRefund && item.customerRefundRequired > 0 && canMutate) {
            const refundBtn = el(doc, 'button', 'ops-btn ops-fin-btn-terracotta ops-btn-sm', 'Lập phiếu hoàn tiền khách');
            refundBtn.type = 'button';
            refundBtn.setAttribute('data-action', 'create-customer-refund');
            refundBtn.addEventListener('click', () => openCreateVoucherModal({
              title: `Hoàn tiền khách · ${item.order.orderCode}`,
              voucherType: 'PC',
              businessCategory: 'CUSTOMER_REFUND',
              accountGroup: 'COMPANY_ACCOUNT',
              orderCode: item.order.orderCode,
              amount: item.customerRefundRequired,
              partyName: item.order.guestRepName || 'Khách hàng',
              reason: `Hoàn tiền thu dư do hủy dịch vụ đơn ${item.order.orderCode}`
            }));
            btnGroup.appendChild(refundBtn);
          }
          const viewBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Xem khoản thu');
          viewBtn.type = 'button';
          viewBtn.addEventListener('click', () => {
            if (typeof ctx.onOpenFinanceDrawer === 'function') ctx.onOpenFinanceDrawer(item.order);
            else if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(item.order.orderCode);
          });
          btnGroup.appendChild(viewBtn);

          foot.appendChild(btnGroup);
          card.appendChild(foot);
          cardsWrap.appendChild(card);
        }
      }
    } else {
      const filtered = payableItems.filter((item) => {
        if (debtFilter === 'OVERDUE' && !item.isOverdue) return false;
        if (q) {
          const hay = `${item.order.orderCode} ${item.order.primaryServiceName || ''} ${item.order.guestRepName || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (!filtered.length) {
        cardsWrap.appendChild(el(doc, 'div', 'ops-card ops-fin-empty', 'Không có khoản phải trả NCC nào khớp bộ lọc.'));
      } else {
        for (const item of filtered) {
          const card = el(doc, 'article', 'ops-fin-m-card');
          card.setAttribute('data-debt-order', item.order.orderCode);
          const top = el(doc, 'div', 'ops-fin-m-card-top');
          top.append(
            el(doc, 'span', `ops-fin-pill-tag ${item.isOverdue ? 'is-peach' : 'is-mint'}`, item.isOverdue ? 'QUÁ HẠN' : 'SẮP ĐẾN HẠN'),
            el(doc, 'strong', 'ops-fin-m-amount', formatVnd(item.remainingPayable))
          );
          card.append(
            top,
            el(doc, 'div', 'ops-fin-m-code', item.order.orderCode),
            el(doc, 'div', 'ops-fin-m-meta', `${item.order.primaryServiceName || 'Nhà cung cấp'}${item.dueDate ? ` \u00b7 Hạn trả ${formatDateVi(item.dueDate)}` : ''}`)
          );
          const foot = el(doc, 'div', 'ops-fin-m-card-foot');
          const statusNote = item.order.status === 'completed'
            ? 'Đơn đã hoàn thành'
            : (item.actualPaid > 0 ? 'Đã chi một phần' : 'Chưa thanh toán NCC');
          foot.appendChild(el(doc, 'span', 'ops-fin-m-foot-note', statusNote));

          const viewBtn = el(doc, 'button', 'ops-btn ops-fin-btn-outline-terracotta ops-btn-sm', 'Xem khoản chi');
          viewBtn.type = 'button';
          viewBtn.addEventListener('click', () => {
            if (typeof ctx.onOpenFinanceDrawer === 'function') ctx.onOpenFinanceDrawer(item.order);
            else if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(item.order.orderCode);
          });
          foot.appendChild(viewBtn);
          card.appendChild(foot);
          cardsWrap.appendChild(card);
        }
      }
    }
    container.appendChild(cardsWrap);

    // Bottom mint reminder card (Mẫu 3)
    const mintBox = el(doc, 'div', 'ops-fin-mint-note');
    mintBox.append(
      el(doc, 'div', 'ops-fin-mint-note-title', 'Không bỏ sót công nợ'),
      el(doc, 'div', 'ops-fin-mint-note-desc', '“Đã hoàn thành” không đồng nghĩa “đã trả nhà cung cấp”.')
    );
    container.appendChild(mintBox);
  }

  function render() {
    if (destroyed) return;
    container.innerHTML = '';
    container.setAttribute('data-ops-reconcile-mode', activeMode);

    // Quick mode switcher when NOT mounted via Finance Hub breadcrumb
    if (!ctx.onBackToFinanceHub) {
      const modeBar = el(doc, 'div', 'ops-fin-pill-row');
      [
        { key: 'thuchi', label: 'Thu/Chi & Đối soát (Mẫu 2)' },
        { key: 'congno', label: 'Công nợ Phải thu / Phải trả (Mẫu 3)' }
      ].forEach((m) => {
        const b = el(doc, 'button', `ops-fin-pill-btn${activeMode === m.key ? ' is-active' : ''}`, m.label);
        b.type = 'button';
        b.addEventListener('click', () => {
          activeMode = m.key;
          render();
        });
        modeBar.appendChild(b);
      });
      container.appendChild(modeBar);
    }

    const graceBanner = buildGraceAlertBanner();
    if (graceBanner) container.appendChild(graceBanner);

    const drainPanel = buildDrainProgressPanel();
    if (drainPanel) container.appendChild(drainPanel);

    if (loading) {
      container.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải dữ liệu Thu/Chi và Công nợ...'));
      return;
    }

    if (loadError) {
      const errBox = el(doc, 'div', 'ops-alert ops-alert-red', loadError);
      const retry = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Thử lại');
      retry.type = 'button';
      retry.addEventListener('click', () => loadAllData());
      errBox.appendChild(retry);
      container.appendChild(errBox);
      return;
    }

    if (activeMode === 'congno') {
      renderCongNoMode();
    } else {
      renderThuChiMode();
    }
  }

  render();
  await loadAllData();
  return cleanup;
}
