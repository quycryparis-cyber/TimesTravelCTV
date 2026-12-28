/**
 * Times Travel CTV v6.8.7 — Shared Supplier Search & Autocomplete Combobox (src/utils/OpsSupplierPicker.js)
 * Used across Quick Order, Detailed Order (Mẫu A/B), and Order Detail (+ Thêm dịch vụ).
 * - Accent-insensitive, code-aware & typo-tolerant fuzzy search (e.g. "marriot" -> "Marriott")
 * - Shows: Tên NCC · Địa phương · Mã NCC
 * - NEVER auto-selects row 1; allows explicit temporary save ("Lưu tạm chờ ghép mã") only when truly absent
 * - On switching supplier while editing: asks confirmation and clears stale room/email selections of that service
 * - Lazy-only Ops module: NEVER statically imported by CTV portal bundles (0 KB CTV isolation), 0 Emoji, 0 CDN
 */
import { searchSuppliersFuzzy } from './OpsClient.js';

function foldSimpleVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

const STRICT_PICKER_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeSupplierCcText(rawCc, primaryTo = '') {
  const toNorm = String(primaryTo || '').trim().toLowerCase();
  const parts = Array.isArray(rawCc)
    ? rawCc.flatMap((v) => String(v ?? '').split(/[;,\r\n]+/))
    : String(rawCc ?? '').split(/[;,\r\n]+/);
  const seen = new Set();
  const valid = [];
  for (const part of parts) {
    const clean = String(part || '').trim().toLowerCase();
    if (!clean || !STRICT_PICKER_EMAIL_RE.test(clean)) continue;
    if (toNorm && clean === toNorm) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    valid.push(clean);
  }
  return valid.join('; ');
}

export function extractVerifiedSupplierEmails(supplier) {
  if (!supplier || typeof supplier !== 'object') {
    return { verified: false, to: '', ccList: [], ccText: '', statusLabel: 'Chưa có email', emailGroup: 'missing_to' };
  }
  // Strictly read ONLY bookingEmail (To) — NEVER fall back to Column J reference/quote email!
  const email = String(supplier.bookingEmail || '').trim().toLowerCase();
  const validTo = STRICT_PICKER_EMAIL_RE.test(email) ? email : '';
  const rawStatus = String(supplier.emailVerifiedStatus || supplier.emailStatus || '').trim();
  const statusFold = foldSimpleVi(rawStatus);
  const isExplicitlyUnverified = Boolean(
    statusFold
    && (statusFold.includes('can ra') || statusFold.includes('cho xac minh') || statusFold.includes('chua xac minh') || statusFold.includes('chua co'))
  );
  const isVerified = Boolean(
    validTo
    && !isExplicitlyUnverified
    && (statusFold === 'da xac minh' || statusFold === 'verified' || (!statusFold && supplier.emailVerified === true))
  );

  if (!validTo) {
    return {
      verified: false,
      to: '',
      ccList: [],
      ccText: '',
      statusLabel: rawStatus || 'Chưa có email',
      emailGroup: 'missing_to'
    };
  }
  if (!isVerified) {
    return {
      verified: false,
      to: '',
      ccList: [],
      ccText: '',
      statusLabel: rawStatus || 'Chờ xác minh',
      emailGroup: 'needs_review'
    };
  }
  const ccText = normalizeSupplierCcText(supplier.bookingCcEmails ?? supplier.bookingCcText ?? '', validTo);
  const ccList = ccText ? ccText.split('; ').filter(Boolean) : [];
  return {
    verified: true,
    to: validTo,
    ccList,
    ccText,
    statusLabel: rawStatus || 'Đã xác minh',
    emailGroup: 'verified'
  };
}

export function buildCleanSupplierSwitchPatch(nextSupplier = null) {
  const emailInfo = extractVerifiedSupplierEmails(nextSupplier);
  return {
    supplierCode: nextSupplier ? String(nextSupplier.supplierCode || nextSupplier.code || '').trim().toUpperCase() : '',
    facilityId: nextSupplier ? String(nextSupplier.facilityId || nextSupplier.hotelId || '').trim() : '',
    supplierName: nextSupplier ? String(nextSupplier.name || nextSupplier.supplierName || '').trim() : '',
    bookingEmail: emailInfo.verified ? emailInfo.to : '',
    bookingCcEmails: emailInfo.verified ? [...emailInfo.ccList] : [],
    bookingCcText: emailInfo.verified ? emailInfo.ccText : '',
    verifiedSupplierEmail: emailInfo.verified ? emailInfo.to : '',
    verifiedSupplierCc: emailInfo.verified ? [...emailInfo.ccList] : [],
    emailVerified: emailInfo.verified,
    roomName: '',
    roomOptions: [],
    selectedVouchers: [],
    availableVouchers: [],
    clearedPreviousSupplierData: true
  };
}

/**
 * Mount a reusable supplier autocomplete combobox.
 * @param {HTMLElement} hostEl
 * @param {object} opts
 *   - doc: Document
 *   - getSuppliers: () => Array
 *   - serviceType: string (optional filter, e.g. 'hotel')
 *   - initialValue: string
 *   - initialSupplier: object|null
 *   - placeholder: string
 *   - confirmSwitchWhenDirty: () => boolean
 *   - onSelectSupplier: (supplier, verifiedEmailInfo) => void
 *   - onSelectTemporary: (tempName) => void
 *   - onClear: () => void
 */
export function mountOpsSupplierPicker(hostEl, opts = {}) {
  const doc = opts.doc || hostEl.ownerDocument || document;
  const wrap = doc.createElement('div');
  wrap.className = 'ops-sup-picker';
  wrap.style.position = 'relative';

  const input = doc.createElement('input');
  input.type = 'text';
  input.className = opts.inputClassName || 'ops-input';
  input.placeholder = opts.placeholder || 'Tìm tên NCC, địa phương hoặc mã (VD: Sheraton, KS0012)...';
  input.autocomplete = 'off';
  input.setAttribute('aria-autocomplete', 'list');
  input.value = String(opts.initialValue || opts.initialSupplier?.name || '');

  const metaLine = doc.createElement('div');
  metaLine.className = 'ops-sup-picker-meta';
  metaLine.style.fontSize = '12px';
  metaLine.style.marginTop = '4px';
  metaLine.style.color = '#6B7280';

  const dropdown = doc.createElement('div');
  dropdown.className = 'ops-sup-picker-menu';
  dropdown.hidden = true;
  dropdown.style.position = 'absolute';
  dropdown.style.left = '0';
  dropdown.style.right = '0';
  dropdown.style.top = '100%';
  dropdown.style.zIndex = '500';
  dropdown.style.background = '#FFFFFF';
  dropdown.style.border = '1px solid #D1D5DB';
  dropdown.style.borderRadius = '10px';
  dropdown.style.boxShadow = '0 10px 28px rgba(17,24,39,0.14)';
  dropdown.style.maxHeight = '260px';
  dropdown.style.overflowY = 'auto';
  dropdown.style.marginTop = '4px';

  let selectedSupplier = opts.initialSupplier || null;
  let isTemporary = false;
  let serviceTypeFilter = String(opts.serviceType || '');

  function updateMeta() {
    if (selectedSupplier) {
      const code = selectedSupplier.supplierCode || selectedSupplier.code || '';
      const loc = selectedSupplier.region || selectedSupplier.location || selectedSupplier.province || '';
      const emailInfo = extractVerifiedSupplierEmails(selectedSupplier);
      const emailTxt = emailInfo.verified
        ? `Email đã xác minh (${emailInfo.to}${emailInfo.ccList.length ? ` + ${emailInfo.ccList.length} CC` : ''})`
        : emailInfo.statusLabel;
      metaLine.textContent = [code, loc, emailTxt].filter(Boolean).join(' · ');
      metaLine.style.color = emailInfo.verified ? '#047857' : '#92400E';
    } else if (isTemporary && input.value.trim()) {
      metaLine.textContent = 'Lưu tạm chờ ghép mã NCC (chưa có trong Danh mục NCC)';
      metaLine.style.color = '#B45309';
    } else {
      metaLine.textContent = '';
    }
  }

  function confirmSupplierSwitchIfNeeded(nextCode) {
    if (!selectedSupplier) return true;
    const prevCode = String(selectedSupplier.supplierCode || '').toUpperCase();
    if (prevCode && prevCode === String(nextCode || '').toUpperCase()) return true;
    const isDirty = typeof opts.confirmSwitchWhenDirty === 'function' ? opts.confirmSwitchWhenDirty() : false;
    if (!isDirty) return true;
    const win = doc.defaultView || globalThis.window;
    if (win && typeof win.confirm === 'function') {
      return win.confirm('Đổi nhà cung cấp sẽ xóa sạch hạng phòng và email cũ của dịch vụ này. Bạn có chắc muốn đổi không?');
    }
    return true;
  }

  function closeMenu() {
    dropdown.hidden = true;
  }

  function renderMenu() {
    const q = input.value.trim();
    const all = typeof opts.getSuppliers === 'function' ? (opts.getSuppliers() || []) : [];
    const matches = searchSuppliersFuzzy(all, q, { serviceType: serviceTypeFilter, limit: 20 });

    dropdown.innerHTML = '';
    if (matches.length === 0) {
      const empty = doc.createElement('div');
      empty.style.padding = '10px 12px';
      empty.style.fontSize = '13px';
      empty.style.color = '#6B7280';
      empty.textContent = q
        ? `Không tìm thấy "${q}" trong Danh mục NCC.`
        : 'Nhập tên cơ sở, địa phương hoặc mã NCC để tìm...';
      dropdown.appendChild(empty);
    } else {
      for (const s of matches) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'ops-sup-picker-item';
        btn.style.display = 'flex';
        btn.style.flexDirection = 'column';
        btn.style.alignItems = 'flex-start';
        btn.style.width = '100%';
        btn.style.textAlign = 'left';
        btn.style.padding = '9px 12px';
        btn.style.border = '0';
        btn.style.borderBottom = '1px solid #F3F4F6';
        btn.style.background = '#FFFFFF';
        btn.style.cursor = 'pointer';

        const top = doc.createElement('div');
        top.style.fontWeight = '700';
        top.style.fontSize = '13.5px';
        top.style.color = '#111827';
        top.textContent = s.name || s.supplierName || s.supplierCode || '';

        const sub = doc.createElement('div');
        sub.style.fontSize = '12px';
        sub.style.color = '#6B7280';
        const loc = s.region || s.location || s.province || '';
        const code = s.supplierCode || s.code || '';
        const emailInfo = extractVerifiedSupplierEmails(s);
        sub.textContent = [loc, code, emailInfo.verified ? 'Email đã xác minh' : emailInfo.statusLabel].filter(Boolean).join(' · ');

        btn.append(top, sub);
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          if (!confirmSupplierSwitchIfNeeded(code)) {
            closeMenu();
            return;
          }
          const prevCode = String(selectedSupplier?.supplierCode || selectedSupplier?.code || '').trim().toUpperCase();
          const nextCode = String(code || '').trim().toUpperCase();
          const isSwitchingSupplier = Boolean(selectedSupplier && prevCode !== nextCode);
          if (isSwitchingSupplier && typeof opts.onClear === 'function') {
            opts.onClear();
          }
          selectedSupplier = s;
          isTemporary = false;
          input.value = s.name || s.supplierName || '';
          updateMeta();
          closeMenu();
          if (typeof opts.onSelectSupplier === 'function') {
            opts.onSelectSupplier(s, emailInfo);
          }
        });
        dropdown.appendChild(btn);
      }
    }

    if (q) {
      const tempBtn = doc.createElement('button');
      tempBtn.type = 'button';
      tempBtn.className = 'ops-sup-picker-temp';
      tempBtn.style.display = 'block';
      tempBtn.style.width = '100%';
      tempBtn.style.textAlign = 'left';
      tempBtn.style.padding = '10px 12px';
      tempBtn.style.border = '0';
      tempBtn.style.borderTop = '1px solid #E5E7EB';
      tempBtn.style.background = '#FFFBEB';
      tempBtn.style.color = '#92400E';
      tempBtn.style.fontWeight = '600';
      tempBtn.style.fontSize = '12.5px';
      tempBtn.style.cursor = 'pointer';
      tempBtn.textContent = `+ Lưu tạm "${q}" (chờ ghép mã NCC)`;
      tempBtn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        if (!confirmSupplierSwitchIfNeeded('')) {
          closeMenu();
          return;
        }
        if (selectedSupplier && typeof opts.onClear === 'function') {
          opts.onClear();
        }
        selectedSupplier = null;
        isTemporary = true;
        updateMeta();
        closeMenu();
        if (typeof opts.onSelectTemporary === 'function') {
          opts.onSelectTemporary(q);
        }
      });
      dropdown.appendChild(tempBtn);
    }

    dropdown.hidden = false;
  }

  input.addEventListener('focus', renderMenu);
  input.addEventListener('input', () => {
    const val = input.value.trim();
    if (selectedSupplier && foldSimpleVi(val) !== foldSimpleVi(selectedSupplier.name || selectedSupplier.supplierName || '')) {
      selectedSupplier = null;
      isTemporary = false;
      updateMeta();
      if (typeof opts.onClear === 'function') opts.onClear();
    } else if (!val) {
      selectedSupplier = null;
      isTemporary = false;
      updateMeta();
      if (typeof opts.onClear === 'function') opts.onClear();
    }
    renderMenu();
  });
  input.addEventListener('blur', () => {
    setTimeout(closeMenu, 140);
  });

  wrap.append(input, metaLine, dropdown);
  hostEl.appendChild(wrap);
  updateMeta();

  return {
    input,
    element: wrap,
    setServiceType(nextType) {
      serviceTypeFilter = String(nextType || '');
    },
    setSupplier(sup) {
      selectedSupplier = sup || null;
      isTemporary = false;
      input.value = sup ? String(sup.name || sup.supplierName || '') : '';
      updateMeta();
    },
    getState() {
      return {
        supplier: selectedSupplier,
        isTemporary,
        rawText: input.value.trim()
      };
    },
    destroy() {
      closeMenu();
    }
  };
}
