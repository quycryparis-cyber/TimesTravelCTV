/**
 * Times Travel CTV v6.8.2 — VAT Invoice Requests & MST Tax Code Lookup (src/views/ops/OpsInvoiceView.js)
 *  - Request form ("Can hoa don") by orderCode with saved company selector + MST lookup (lookupTaxCode)
 *  - Graceful manual entry fallback whenever MST lookup returns not found / manualRequired
 *  - Status-segmented Invoice Request Management (Cho xac minh / Da xac minh / Da xuat / Tu choi)
 *  - Accountant actions: Xac minh, Cap nhat so hoa don, Tu choi (verifyOrIssueInvoice)
 *  - Zero Emoji Unicode, Zero external CDN, returns cleanup function
 */

const STATUS_TABS = Object.freeze([
  { key: 'ALL', label: 'Tất cả' },
  { key: 'requested', label: 'Chờ xác minh' },
  { key: 'verified', label: 'Đã xác minh' },
  { key: 'issued', label: 'Đã xuất' },
  { key: 'rejected', label: 'Từ chối' }
]);

const STATUS_META = Object.freeze({
  requested: { label: 'Chờ xác minh', badgeCls: 'ops-status-waiting_supplier' },
  verified: { label: 'Đã xác minh', badgeCls: 'ops-status-draft_unsent' },
  issued: { label: 'Đã xuất', badgeCls: 'ops-status-confirmed' },
  rejected: { label: 'Từ chối', badgeCls: 'ops-status-cancelled' }
});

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

function formatDateVi(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
  if (!m) return String(raw || '—');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function normalizeStatus(raw) {
  const s = String(raw || 'requested').trim().toLowerCase();
  if (STATUS_META[s]) return s;
  return 'requested';
}

function isInvoiceAccountant(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isSuperAdmin === true || actor.isAccountant === true || actor.canManageFinance === true) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return ['super_admin', 'founder', 'director', 'agm', 'accountant', 'ops_accountant'].includes(role);
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

/**
 * Render the Invoice Requests & MST Lookup view.
 * @param {HTMLElement} hostEl
 * @param {object} ctx
 * @param {object} params
 * @returns {Function} cleanup function
 */
export async function renderOpsInvoiceView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl?.ownerDocument || globalThis.document;
  const toast = typeof ctx.onToast === 'function' ? ctx.onToast : () => {};
  const rootEl = doc.getElementById('tt-ops-root') || doc.body;
  const isAccountant = isInvoiceAccountant(ctx.actor);

  let destroyed = false;
  let activeModalBackdrop = null;

  let requests = [];
  let orders = [];
  let savedCompanies = [];
  let loading = true;
  let loadError = '';
  let busy = false;

  // Filter state
  let activeTab = 'ALL';
  let searchQuery = '';

  // Form state
  const formState = {
    orderCode: String(params.orderCode || '').trim().toUpperCase(),
    taxCode: '',
    companyName: '',
    companyAddress: '',
    buyerEmail: '',
    note: '',
    lookupStatus: '', // '' | 'found' | 'manual' | 'loading'
    lookupMessage: ''
  };

  function findExistingVatForOrder(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return null;
    const vatId = `VAT-${clean}`;
    return requests.find((r) => (
      String(r?.requestId || r?.id || '').trim().toUpperCase() === vatId
      || String(r?.orderCode || '').trim().toUpperCase() === clean
    )) || null;
  }

  function hydrateFormFromOrderVat(code) {
    const existing = findExistingVatForOrder(code);
    if (!existing) return;
    formState.taxCode = String(existing.taxCode || '').trim();
    formState.companyName = String(existing.companyName || '').trim();
    formState.companyAddress = String(existing.companyAddress || '').trim();
    formState.buyerEmail = String(existing.buyerEmail || '').trim();
    formState.note = String(existing.note || '').trim();
  }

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
  const container = el(doc, 'div', 'ops-fin-view ops-invoice-view');
  container.style.display = 'flex';
  container.style.flexDirection = 'column';
  container.style.gap = '14px';
  hostEl.appendChild(container);

  function collectSavedCompanies(reqList = [], extraList = []) {
    const map = new Map();
    const pushCompany = (c) => {
      if (!c || typeof c !== 'object') return;
      const taxCode = String(c.taxCode || c.mst || '').trim();
      const companyName = String(c.companyName || c.name || '').trim();
      if (!taxCode && !companyName) return;
      const key = (taxCode || companyName).toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          taxCode,
          companyName,
          companyAddress: String(c.companyAddress || c.address || '').trim(),
          buyerEmail: String(c.buyerEmail || c.email || '').trim()
        });
      }
    };
    for (const c of extraList) pushCompany(c);
    for (const r of reqList) pushCompany(r);
    return Array.from(map.values());
  }

  async function loadCustomerCompaniesForOrder(orderCode) {
    const ord = orders.find((o) => o.orderCode === orderCode);
    if (!ord || !ctx.client || typeof ctx.client.searchCustomers !== 'function') return;
    const query = ord.guestPhone || ord.guestRepName || '';
    if (!query) return;
    try {
      const res = await ctx.client.searchCustomers(query);
      if (destroyed) return;
      const custs = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      const extras = [];
      for (const c of custs) {
        if (Array.isArray(c?.savedInvoiceCompanies)) {
          extras.push(...c.savedInvoiceCompanies);
        }
      }
      if (extras.length) {
        savedCompanies = collectSavedCompanies(requests, [...extras, ...savedCompanies]);
        render();
      }
    } catch {}
  }

  async function loadAllData() {
    if (!ctx.client) return;
    loading = true;
    loadError = '';
    render();
    try {
      const [invRes, ordRes] = await Promise.all([
        ctx.client.listInvoiceRequests({}),
        ctx.client.listOrders({}).catch(() => ({ orders: [] }))
      ]);
      if (destroyed) return;

      requests = Array.isArray(invRes?.requests)
        ? invRes.requests
        : (Array.isArray(invRes?.items) ? invRes.items : (Array.isArray(invRes?.invoices) ? invRes.invoices : []));
      orders = Array.isArray(ordRes?.orders)
        ? ordRes.orders
        : (Array.isArray(ordRes?.items) ? ordRes.items : []);

      const extraSaved = Array.isArray(invRes?.savedCompanies) ? invRes.savedCompanies : [];
      savedCompanies = collectSavedCompanies(requests, extraSaved);
      if (formState.orderCode && !formState.taxCode && !formState.companyName) {
        hydrateFormFromOrderVat(formState.orderCode);
      }
    } catch (err) {
      if (destroyed) return;
      loadError = err?.message || 'Không thể tải danh sách yêu cầu hóa đơn';
    } finally {
      loading = false;
      if (!destroyed) render();
    }
  }

  function openAccountantActionModal(req, mode) {
    closeModal();
    const isIssue = mode === 'issued';
    const reqId = req.requestId || req.reqId || req.id;

    const backdrop = el(doc, 'div', 'ops-modal-backdrop ops-fin-invoice-backdrop');
    activeModalBackdrop = backdrop;

    const modal = el(doc, 'div', 'ops-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', isIssue ? 'Cập nhật số hóa đơn' : 'Từ chối yêu cầu hóa đơn');

    const head = el(doc, 'div', 'ops-modal-head');
    head.appendChild(el(
      doc,
      'h3',
      'ops-modal-title',
      isIssue ? `Cập nhật số hóa đơn · ${req.orderCode}` : `Từ chối yêu cầu hóa đơn · ${req.orderCode}`
    ));
    const xBtn = el(doc, 'button', 'ops-modal-close', '\u00d7');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.addEventListener('click', closeModal);
    head.appendChild(xBtn);

    const metaAlert = el(
      doc,
      'div',
      'ops-alert ops-alert-blue',
      `${req.companyName || 'Công ty'} · MST: ${req.taxCode || '—'}${req.buyerEmail ? ` · ${req.buyerEmail}` : ''}`
    );
    metaAlert.style.marginBottom = '0';

    const form = el(doc, 'form', 'ops-form-stack');
    let invNoInput = null;
    let dateInput = null;
    let vatInput = null;

    if (isIssue) {
      const g = el(doc, 'div', 'ops-grid-2');

      const fNo = el(doc, 'label', 'ops-field');
      fNo.appendChild(el(doc, 'span', 'ops-label', 'Số hóa đơn VAT *'));
      invNoInput = doc.createElement('input');
      invNoInput.type = 'text';
      invNoInput.className = 'ops-input';
      invNoInput.value = String(req.invoiceNumber || '');
      invNoInput.placeholder = 'VD: 00001248 hoặc 1C26TTT-0001248';
      fNo.appendChild(invNoInput);

      const fDate = el(doc, 'label', 'ops-field');
      fDate.appendChild(el(doc, 'span', 'ops-label', 'Ngày phát hành'));
      dateInput = doc.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'ops-input';
      dateInput.value = req.issuedDate ? String(req.issuedDate).slice(0, 10) : todayIso();
      fDate.appendChild(dateInput);

      g.append(fNo, fDate);
      form.appendChild(g);

      const fVat = el(doc, 'label', 'ops-field');
      fVat.appendChild(el(doc, 'span', 'ops-label', 'Thuế suất VAT áp dụng (%)'));
      vatInput = doc.createElement('input');
      vatInput.type = 'number';
      vatInput.step = '0.5';
      vatInput.min = '0';
      vatInput.max = '30';
      vatInput.className = 'ops-input';
      const defaultVat = req.vatRateApplied ?? (Number(ctx?.bootstrap?.config?.financeLiveConfig?.vatRate || 0) * 100);
      vatInput.value = Number.isFinite(Number(defaultVat)) && Number(defaultVat) > 0 ? String(defaultVat) : '8';
      fVat.appendChild(vatInput);
      form.appendChild(fVat);
    }

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', isIssue ? 'Ghi chú phát hành (tùy chọn)' : 'Lý do từ chối (bắt buộc) *'));
    const noteInput = doc.createElement('textarea');
    noteInput.className = 'ops-textarea';
    noteInput.rows = 3;
    noteInput.value = String(req.note || '');
    noteInput.placeholder = isIssue ? 'Link tra cứu hóa đơn hoặc ghi chú kế toán...' : 'VD: Sai mã số thuế / Công ty đã ngừng hoạt động...';
    fNote.appendChild(noteInput);
    form.appendChild(fNote);

    const errBox = el(doc, 'div', 'ops-alert ops-alert-red');
    errBox.hidden = true;
    errBox.style.marginBottom = '0';
    form.appendChild(errBox);

    const btnRow = el(doc, 'div', '');
    btnRow.style.display = 'flex';
    btnRow.style.justifyContent = 'flex-end';
    btnRow.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', isIssue ? 'ops-btn ops-btn-primary ops-btn-sm' : 'ops-btn ops-btn-danger-soft ops-btn-sm', isIssue ? 'Lưu số hóa đơn' : 'Xác nhận từ chối');
    saveBtn.type = 'submit';
    btnRow.append(cancelBtn, saveBtn);
    form.appendChild(btnRow);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errBox.hidden = true;

      if (isIssue) {
        const invoiceNumber = invNoInput.value.trim();
        if (!invoiceNumber) {
          errBox.textContent = 'Vui lòng nhập số hóa đơn VAT.';
          errBox.hidden = false;
          return;
        }
        saveBtn.disabled = true;
        try {
          await ctx.client.verifyOrIssueInvoice(reqId, {
            status: 'issued',
            invoiceNumber,
            issuedDate: dateInput.value || todayIso(),
            vatRateApplied: Number(vatInput.value) || 0,
            note: noteInput.value.trim()
          });
          toast(`Đã cập nhật số hóa đơn ${invoiceNumber} cho đơn ${req.orderCode}.`, 'success');
          closeModal();
          await loadAllData();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể cập nhật hóa đơn.';
          errBox.hidden = false;
          saveBtn.disabled = false;
        }
      } else {
        const note = noteInput.value.trim();
        if (note.length < 3) {
          errBox.textContent = 'Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự).';
          errBox.hidden = false;
          return;
        }
        saveBtn.disabled = true;
        try {
          await ctx.client.verifyOrIssueInvoice(reqId, {
            status: 'rejected',
            note
          });
          toast(`Đã từ chối yêu cầu hóa đơn của đơn ${req.orderCode}.`, 'warn');
          closeModal();
          await loadAllData();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể từ chối yêu cầu.';
          errBox.hidden = false;
          saveBtn.disabled = false;
        }
      }
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    modal.append(head, metaAlert, form);
    backdrop.appendChild(modal);
    rootEl.appendChild(backdrop);
  }

  async function handleQuickVerify(req) {
    if (busy) return;
    const reqId = req.requestId || req.reqId || req.id;
    busy = true;
    render();
    try {
      await ctx.client.verifyOrIssueInvoice(reqId, { status: 'verified' });
      toast(`Đã xác minh thông tin hóa đơn cho đơn ${req.orderCode}.`, 'success');
      await loadAllData();
    } catch (err) {
      toast(`Không thể xác minh: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      busy = false;
      if (!destroyed) render();
    }
  }

  function buildRequestFormCard() {
    const card = el(doc, 'section', 'ops-card');
    card.appendChild(el(doc, 'h2', 'ops-section-title', 'Yêu cầu xuất Hóa đơn VAT (1-1) & Tra cứu MST'));
    const sub = el(doc, 'p', 'ops-help', 'Mỗi đơn hàng gắn đúng 1 hồ sơ VAT-<MãĐơn> dùng chung giữa Danh sách đơn và Chi tiết đơn. Khóa hoa hồng không chặn yêu cầu VAT; chỉ khóa Sales sửa sau khi Kế toán đã phát hành.');
    sub.style.marginBottom = '12px';
    card.appendChild(sub);

    const existingReq = findExistingVatForOrder(formState.orderCode);
    const existingStatus = existingReq ? normalizeStatus(existingReq.status) : '';
    const isReadOnlyIssued = Boolean(existingReq && existingStatus === 'issued' && !isAccountant);

    if (existingReq) {
      const stMeta = STATUS_META[existingStatus] || STATUS_META.requested;
      const vatBannerCls = existingStatus === 'issued' ? 'ops-alert-green' : 'ops-alert-blue';
      const bannerParts = [`Hồ sơ 1-1: VAT-${formState.orderCode}`, `Trạng thái: ${stMeta.label}`];
      if (existingReq.invoiceNumber) bannerParts.push(`Số HĐ: ${existingReq.invoiceNumber}`);
      if (existingReq.issuedDate || existingReq.issuedAt) {
        bannerParts.push(`Phát hành: ${formatDateVi(existingReq.issuedDate || existingReq.issuedAt)}`);
      }
      if (isReadOnlyIssued) {
        bannerParts.push('Hóa đơn đã phát hành — Sales chỉ xem, vui lòng liên hệ Kế toán nếu cần điều chỉnh.');
      }
      const vatBanner = el(doc, 'div', `ops-alert ${vatBannerCls}`, bannerParts.join(' \u00b7 '));
      vatBanner.setAttribute('data-vat-record-id', `VAT-${formState.orderCode}`);
      card.appendChild(vatBanner);
    }

    const form = el(doc, 'form', 'ops-form-stack');

    // Row 1: OrderCode selector + Saved Company quick selector
    const row1 = el(doc, 'div', 'ops-grid-2');

    const fOrder = el(doc, 'label', 'ops-field');
    fOrder.appendChild(el(doc, 'span', 'ops-label', 'Mã đơn hàng nội bộ (orderCode) *'));
    const orderInputWrap = el(doc, 'div', '');
    orderInputWrap.style.display = 'flex';
    orderInputWrap.style.gap = '6px';

    const orderSelect = doc.createElement('select');
    orderSelect.className = 'ops-select';
    const defOpt = doc.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '-- Chọn đơn hàng --';
    orderSelect.appendChild(defOpt);

    // Locked orders remain 100% eligible for VAT requests; exclude only cancelled/deleted orders
    const openOrders = orders.filter((o) => o && o.status !== 'cancelled' && o.status !== 'deleted' && o.isDeleted !== true);
    for (const o of openOrders) {
      const opt = doc.createElement('option');
      opt.value = o.orderCode;
      opt.textContent = `${o.orderCode} · ${o.guestRepName || 'Khách'} · ${formatVnd(o.totalReceivable)}`;
      if (o.orderCode === formState.orderCode) opt.selected = true;
      orderSelect.appendChild(opt);
    }
    if (formState.orderCode && !openOrders.some((o) => o.orderCode === formState.orderCode)) {
      const customOpt = doc.createElement('option');
      customOpt.value = formState.orderCode;
      customOpt.textContent = formState.orderCode;
      customOpt.selected = true;
      orderSelect.appendChild(customOpt);
    }
    orderSelect.addEventListener('change', () => {
      formState.orderCode = orderSelect.value;
      formState.taxCode = '';
      formState.companyName = '';
      formState.companyAddress = '';
      formState.buyerEmail = '';
      formState.note = '';
      formState.lookupStatus = '';
      formState.lookupMessage = '';
      if (formState.orderCode) {
        hydrateFormFromOrderVat(formState.orderCode);
        loadCustomerCompaniesForOrder(formState.orderCode);
      }
      render();
    });
    orderInputWrap.appendChild(orderSelect);
    fOrder.appendChild(orderInputWrap);

    const fSaved = el(doc, 'label', 'ops-field');
    fSaved.appendChild(el(doc, 'span', 'ops-label', 'Chọn công ty đã lưu (tự điền nhanh)'));
    const savedSel = doc.createElement('select');
    savedSel.className = 'ops-select';
    savedSel.disabled = isReadOnlyIssued;
    const sDef = doc.createElement('option');
    sDef.value = '';
    sDef.textContent = savedCompanies.length
      ? `-- Chọn từ ${savedCompanies.length} công ty đã lưu --`
      : 'Chưa có công ty lưu sẵn';
    savedSel.appendChild(sDef);

    savedCompanies.forEach((c, idx) => {
      const opt = doc.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${c.taxCode ? `[${c.taxCode}] ` : ''}${c.companyName}`;
      savedSel.appendChild(opt);
    });
    savedSel.addEventListener('change', () => {
      const idx = Number(savedSel.value);
      if (Number.isInteger(idx) && savedCompanies[idx]) {
        const picked = savedCompanies[idx];
        formState.taxCode = picked.taxCode || '';
        formState.companyName = picked.companyName || '';
        formState.companyAddress = picked.companyAddress || '';
        formState.buyerEmail = picked.buyerEmail || '';
        formState.lookupStatus = 'found';
        formState.lookupMessage = 'Đã điền thông tin từ danh sách công ty đã lưu.';
        render();
      }
    });
    fSaved.appendChild(savedSel);

    row1.append(fOrder, fSaved);
    form.appendChild(row1);

    // Row 2: MST + Tra cứu MST button + Email nhận hóa đơn
    const row2 = el(doc, 'div', 'ops-grid-2');

    const fMst = el(doc, 'div', 'ops-field');
    fMst.appendChild(el(doc, 'span', 'ops-label', 'Mã số thuế doanh nghiệp (MST) *'));
    const mstBar = el(doc, 'div', '');
    mstBar.style.display = 'flex';
    mstBar.style.gap = '8px';

    const mstInput = doc.createElement('input');
    mstInput.type = 'text';
    mstInput.className = 'ops-input';
    mstInput.disabled = isReadOnlyIssued;
    mstInput.value = formState.taxCode;
    mstInput.placeholder = 'VD: 0108123456 hoặc 0108123456-001';
    mstInput.addEventListener('input', () => {
      formState.taxCode = mstInput.value;
    });

    const lookupBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', formState.lookupStatus === 'loading' ? 'Đang tra...' : 'Tra cứu MST');
    lookupBtn.type = 'button';
    lookupBtn.disabled = busy || isReadOnlyIssued || formState.lookupStatus === 'loading';
    lookupBtn.addEventListener('click', async () => {
      const cleanMst = mstInput.value.trim();
      formState.taxCode = cleanMst;
      if (!/^\d{10}(?:-\d{1,3}|\d{1,4})?$/.test(cleanMst)) {
        formState.lookupStatus = 'manual';
        formState.lookupMessage = 'Mã số thuế cần gồm 10–14 chữ số (có thể kèm dấu gạch ngang). Bạn vẫn có thể nhập tay tên và địa chỉ công ty.';
        render();
        return;
      }
      if (!ctx.client || typeof ctx.client.lookupTaxCode !== 'function') {
        formState.lookupStatus = 'manual';
        formState.lookupMessage = 'Chưa bật tra cứu MST tự động — vui lòng nhập tay thông tin công ty.';
        render();
        return;
      }
      formState.lookupStatus = 'loading';
      formState.lookupMessage = 'Đang tra cứu thông tin doanh nghiệp theo MST...';
      render();
      try {
        const res = await ctx.client.lookupTaxCode(cleanMst);
        if (destroyed) return;
        const company = res?.company || res?.data || res || {};
        const foundName = String(company.companyName || company.name || '').trim();
        const foundAddr = String(company.companyAddress || company.address || '').trim();
        if (res?.found !== false && foundName) {
          formState.companyName = foundName;
          if (foundAddr) formState.companyAddress = foundAddr;
          formState.lookupStatus = 'found';
          formState.lookupMessage = 'Đã tự động điền Tên công ty & Địa chỉ từ MST. Vui lòng kiểm tra lại trước khi gửi.';
          toast('Tra cứu MST thành công.', 'success');
        } else {
          formState.lookupStatus = 'manual';
          formState.lookupMessage = res?.message || 'Không tìm thấy tự động MST này — vui lòng nhập tay Tên công ty và Địa chỉ bên dưới.';
        }
      } catch {
        if (destroyed) return;
        formState.lookupStatus = 'manual';
        formState.lookupMessage = 'Cổng tra cứu MST tạm không phản hồi — bạn có thể nhập tay Tên công ty và Địa chỉ để gửi ngay.';
      }
      render();
    });

    mstBar.append(mstInput, lookupBtn);
    fMst.appendChild(mstBar);

    const fEmail = el(doc, 'label', 'ops-field');
    fEmail.appendChild(el(doc, 'span', 'ops-label', 'Email nhận hóa đơn điện tử'));
    const emailInput = doc.createElement('input');
    emailInput.type = 'email';
    emailInput.className = 'ops-input';
    emailInput.disabled = isReadOnlyIssued;
    emailInput.value = formState.buyerEmail;
    emailInput.placeholder = 'ketoan@congtykhach.vn';
    emailInput.addEventListener('input', () => {
      formState.buyerEmail = emailInput.value;
    });
    fEmail.appendChild(emailInput);

    row2.append(fMst, fEmail);
    form.appendChild(row2);

    if (formState.lookupMessage) {
      const alertCls = formState.lookupStatus === 'found'
        ? 'ops-alert-green'
        : (formState.lookupStatus === 'loading' ? 'ops-alert-blue' : 'ops-alert-amber');
      const statusAlert = el(doc, 'div', `ops-alert ${alertCls}`, formState.lookupMessage);
      statusAlert.style.marginBottom = '0';
      form.appendChild(statusAlert);
    }

    // Row 3: Company Name & Address
    const fName = el(doc, 'label', 'ops-field');
    fName.appendChild(el(doc, 'span', 'ops-label', 'Tên công ty xuất hóa đơn *'));
    const nameInput = doc.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'ops-input';
    nameInput.disabled = isReadOnlyIssued;
    nameInput.value = formState.companyName;
    nameInput.placeholder = 'CÔNG TY TNHH ...';
    nameInput.addEventListener('input', () => {
      formState.companyName = nameInput.value;
    });
    fName.appendChild(nameInput);

    const fAddr = el(doc, 'label', 'ops-field');
    fAddr.appendChild(el(doc, 'span', 'ops-label', 'Địa chỉ công ty *'));
    const addrInput = doc.createElement('input');
    addrInput.type = 'text';
    addrInput.className = 'ops-input';
    addrInput.disabled = isReadOnlyIssued;
    addrInput.value = formState.companyAddress;
    addrInput.placeholder = 'Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành phố';
    addrInput.addEventListener('input', () => {
      formState.companyAddress = addrInput.value;
    });
    fAddr.appendChild(addrInput);

    const fNote = el(doc, 'label', 'ops-field');
    fNote.appendChild(el(doc, 'span', 'ops-label', 'Ghi chú xuất hóa đơn (tùy chọn)'));
    const noteInput = doc.createElement('input');
    noteInput.type = 'text';
    noteInput.className = 'ops-input';
    noteInput.disabled = isReadOnlyIssued;
    noteInput.value = formState.note;
    noteInput.placeholder = 'VD: Xuất đúng ngày check-out, ghi nội dung dịch vụ lưu trú...';
    noteInput.addEventListener('input', () => {
      formState.note = noteInput.value;
    });
    fNote.appendChild(noteInput);

    form.append(fName, fAddr, fNote);

    const submitRow = el(doc, 'div', '');
    submitRow.style.display = 'flex';
    submitRow.style.justifyContent = 'flex-end';
    submitRow.style.gap = '8px';

    const clearBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Xóa form');
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => {
      formState.taxCode = '';
      formState.companyName = '';
      formState.companyAddress = '';
      formState.buyerEmail = '';
      formState.note = '';
      formState.lookupStatus = '';
      formState.lookupMessage = '';
      render();
    });

    const submitBtn = el(
      doc,
      'button',
      'ops-btn ops-btn-primary ops-btn-sm',
      isReadOnlyIssued
        ? 'Đã phát hành (Chỉ xem)'
        : (existingReq ? 'Cập nhật yêu cầu VAT' : 'Gửi yêu cầu xuất VAT')
    );
    submitBtn.type = 'submit';
    submitBtn.disabled = busy || isReadOnlyIssued;
    submitRow.append(clearBtn, submitBtn);
    form.appendChild(submitRow);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy || isReadOnlyIssued) return;
      const orderCode = formState.orderCode.trim();
      const taxCode = formState.taxCode.trim();
      const companyName = formState.companyName.trim();
      const companyAddress = formState.companyAddress.trim();
      const buyerEmail = formState.buyerEmail.trim();
      const note = formState.note.trim();

      if (!orderCode) {
        toast('Vui lòng chọn mã đơn hàng cần xuất hóa đơn.', 'error');
        return;
      }
      if (!taxCode || !companyName || !companyAddress) {
        toast('Vui lòng nhập đầy đủ Mã số thuế, Tên công ty và Địa chỉ công ty.', 'error');
        return;
      }

      busy = true;
      submitBtn.disabled = true;
      try {
        const submitFn = typeof ctx.client.upsertVatRequest === 'function'
          ? (p) => ctx.client.upsertVatRequest(p)
          : (p) => ctx.client.requestInvoice(p);
        await submitFn({
          orderCode,
          taxCode,
          companyName,
          companyAddress,
          buyerEmail,
          note
        });
        toast(existingReq ? `Đã cập nhật hồ sơ VAT-${orderCode}.` : `Đã gửi yêu cầu xuất hóa đơn VAT-${orderCode}.`, 'success');
        await loadAllData();
        hydrateFormFromOrderVat(orderCode);
      } catch (err) {
        toast(`Không thể gửi yêu cầu hóa đơn: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      } finally {
        busy = false;
        if (!destroyed) render();
      }
    });

    card.appendChild(form);
    return card;
  }

  function buildRequestsTableCard() {
    const card = el(doc, 'section', 'ops-card');

    const head = el(doc, 'div', '');
    head.style.display = 'flex';
    head.style.alignItems = 'center';
    head.style.justifyContent = 'space-between';
    head.style.flexWrap = 'wrap';
    head.style.gap = '10px';
    head.style.marginBottom = '10px';

    head.appendChild(el(doc, 'h2', 'ops-section-title', `Danh sách yêu cầu hóa đơn (${requests.length})`));

    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'ops-input';
    searchInput.style.width = '240px';
    searchInput.value = searchQuery;
    searchInput.placeholder = 'Tìm mã đơn, MST, tên công ty, số HĐ...';
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      render();
    });
    head.appendChild(searchInput);
    card.appendChild(head);

    // Status tabs with counts
    const counts = { ALL: requests.length, requested: 0, verified: 0, issued: 0, rejected: 0 };
    for (const r of requests) {
      const st = normalizeStatus(r.status);
      counts[st] = (counts[st] || 0) + 1;
    }

    const tabs = el(doc, 'div', 'ops-tabs');
    for (const t of STATUS_TABS) {
      const btn = el(doc, 'button', `ops-tab-btn${activeTab === t.key ? ' is-active' : ''}`, `${t.label} (${counts[t.key] || 0})`);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        activeTab = t.key;
        render();
      });
      tabs.appendChild(btn);
    }
    card.appendChild(tabs);

    const q = searchQuery.trim().toLowerCase();
    const filtered = requests.filter((r) => {
      const st = normalizeStatus(r.status);
      if (activeTab !== 'ALL' && st !== activeTab) return false;
      if (q) {
        const hay = `${r.orderCode || ''} ${r.taxCode || ''} ${r.companyName || ''} ${r.invoiceNumber || ''} ${r.buyerEmail || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      card.appendChild(el(doc, 'p', 'ops-help', 'Chưa có yêu cầu hóa đơn nào khớp bộ lọc hiện tại.'));
      return card;
    }

    const list = el(doc, 'div', 'ops-form-stack');
    for (const req of filtered) {
      const st = normalizeStatus(req.status);
      const stMeta = STATUS_META[st] || STATUS_META.requested;

      const item = el(doc, 'article', '');
      item.style.border = '1px solid var(--ops-border, #E5E7EB)';
      item.style.borderRadius = '12px';
      item.style.padding = '12px';
      item.style.background = '#FFFFFF';
      item.style.display = 'flex';
      item.style.flexDirection = 'column';
      item.style.gap = '6px';

      const top = el(doc, 'div', '');
      top.style.display = 'flex';
      top.style.alignItems = 'center';
      top.style.justifyContent = 'space-between';
      top.style.flexWrap = 'wrap';
      top.style.gap = '8px';

      const topLeft = el(doc, 'div', '');
      topLeft.style.display = 'flex';
      topLeft.style.alignItems = 'center';
      topLeft.style.flexWrap = 'wrap';
      topLeft.style.gap = '8px';

      const codeBtn = el(doc, 'button', 'ops-kpi-edit-btn', req.orderCode || '—');
      codeBtn.type = 'button';
      codeBtn.style.fontSize = '14px';
      codeBtn.addEventListener('click', () => {
        if (req.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
          ctx.onOpenOrderDetail(req.orderCode);
        }
      });

      const badge = el(doc, 'span', `ops-status-badge ${stMeta.badgeCls}`, stMeta.label);
      topLeft.append(codeBtn, badge);

      if (req.invoiceNumber) {
        topLeft.appendChild(el(doc, 'span', 'ops-status-badge ops-status-confirmed', `Số HĐ: ${req.invoiceNumber}`));
      }

      const dateSpan = el(doc, 'span', 'ops-help', req.issuedDate ? `Xuất ngày ${formatDateVi(req.issuedDate)}` : `Yêu cầu: ${formatDateVi(req.createdAt || req.requestedAt)}`);
      top.append(topLeft, dateSpan);
      item.appendChild(top);

      // Company details
      const compTitle = el(doc, 'div', '', `${req.companyName || 'Chưa rõ tên công ty'}${req.taxCode ? ` · MST: ${req.taxCode}` : ''}`);
      compTitle.style.fontWeight = '700';
      compTitle.style.fontSize = '13.5px';
      item.appendChild(compTitle);

      if (req.companyAddress) {
        item.appendChild(el(doc, 'div', 'ops-help', `Địa chỉ: ${req.companyAddress}`));
      }

      const metaParts = [];
      if (req.buyerEmail) metaParts.push(`Email nhận HĐ: ${req.buyerEmail}`);
      if (req.requestedByName || req.requestedBy) metaParts.push(`Người yêu cầu: ${req.requestedByName || req.requestedBy}`);
      if (req.vatRateApplied !== undefined && req.vatRateApplied !== null && st === 'issued') {
        metaParts.push(`VAT: ${req.vatRateApplied}%`);
      }
      if (metaParts.length) {
        item.appendChild(el(doc, 'div', 'ops-help', metaParts.join(' \u00b7 ')));
      }

      if (req.note) {
        const noteCls = st === 'rejected' ? 'ops-alert ops-alert-red' : 'ops-help';
        const noteEl = el(doc, 'div', noteCls, `${st === 'rejected' ? 'Lý do từ chối: ' : 'Ghi chú: '}${req.note}`);
        if (st === 'rejected') noteEl.style.marginBottom = '0';
        item.appendChild(noteEl);
      }

      // Accountant actions
      if (isAccountant) {
        const actRow = el(doc, 'div', '');
        actRow.style.display = 'flex';
        actRow.style.flexWrap = 'wrap';
        actRow.style.gap = '8px';
        actRow.style.paddingTop = '6px';
        actRow.style.borderTop = '1px dashed var(--ops-border, #E5E7EB)';

        if (st === 'requested') {
          const verifyBtn = el(doc, 'button', 'ops-btn ops-btn-outline ops-btn-sm', 'Xác minh');
          verifyBtn.type = 'button';
          verifyBtn.disabled = busy;
          verifyBtn.addEventListener('click', () => handleQuickVerify(req));
          actRow.appendChild(verifyBtn);
        }

        if (st === 'requested' || st === 'verified') {
          const issueBtn = el(doc, 'button', 'ops-btn ops-btn-primary ops-btn-sm', 'Cập nhật số hóa đơn');
          issueBtn.type = 'button';
          issueBtn.disabled = busy;
          issueBtn.addEventListener('click', () => openAccountantActionModal(req, 'issued'));

          const rejectBtn = el(doc, 'button', 'ops-btn ops-btn-danger-soft ops-btn-sm', 'Từ chối');
          rejectBtn.type = 'button';
          rejectBtn.disabled = busy;
          rejectBtn.addEventListener('click', () => openAccountantActionModal(req, 'rejected'));

          actRow.append(issueBtn, rejectBtn);
        } else if (st === 'issued') {
          const editBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Sửa số hóa đơn');
          editBtn.type = 'button';
          editBtn.disabled = busy;
          editBtn.addEventListener('click', () => openAccountantActionModal(req, 'issued'));
          actRow.appendChild(editBtn);
        }

        if (actRow.childNodes.length > 0) {
          item.appendChild(actRow);
        }
      }

      list.appendChild(item);
    }

    card.appendChild(list);
    return card;
  }

  function render() {
    if (destroyed) return;
    container.innerHTML = '';

    const header = el(doc, 'div', 'ops-detail-header');
    const topBar = el(doc, 'div', 'ops-detail-top-bar');
    const titleCol = el(doc, 'div', '');
    titleCol.appendChild(el(doc, 'p', 'ops-eyebrow', 'KẾ TOÁN · HÓA ĐƠN VAT'));
    titleCol.appendChild(el(doc, 'h1', 'ops-page-title', 'Yêu cầu Hóa đơn VAT & Tra cứu MST'));
    titleCol.appendChild(el(doc, 'p', 'ops-page-sub', 'Đánh dấu đơn cần hóa đơn, tra cứu tự động Mã số thuế doanh nghiệp và theo dõi tiến độ xuất hóa đơn.'));

    const refreshBtn = el(doc, 'button', 'ops-btn ops-btn-neutral ops-btn-sm', 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.disabled = loading || busy;
    refreshBtn.addEventListener('click', () => loadAllData());

    topBar.append(titleCol, refreshBtn);
    header.appendChild(topBar);
    container.appendChild(header);

    if (loading) {
      container.appendChild(el(doc, 'div', 'ops-loading-box', 'Đang tải danh sách yêu cầu hóa đơn...'));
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

    container.appendChild(buildRequestFormCard());
    container.appendChild(buildRequestsTableCard());
  }

  render();
  await loadAllData();
  if (formState.orderCode) {
    loadCustomerCompaniesForOrder(formState.orderCode);
  }
  return cleanup;
}
