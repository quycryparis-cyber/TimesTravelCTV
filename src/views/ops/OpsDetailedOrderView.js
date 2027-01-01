/**
 * Times Travel CTV v6.8.7 — Detailed Order Creation View (src/views/ops/OpsDetailedOrderView.js)
 * Implements Desktop (Mẫu A: 2-column 1fr 340px) & Mobile (Mẫu B: <= 768px + sticky bottom bar):
 * - Header: Eyebrow "KHU LÀM VIỆC", H1 "Tạo đơn", right button "Tạo đơn nhanh" -> quick-order
 * - Collapsible "Thông tin khách" card with separate Guest Rep / CTV / Payer & clearable locked Order Name
 * - Multi-service cards ("Dịch vụ trong đơn") with:
 *   - Shared OpsSupplierPicker (#26: accent-insensitive, code-aware, typo-tolerant, confirm switch clears stale room/email)
 *   - Auto room-type dropdown via ctx.getHotelRoomTypes(sup) (#1: Catalog Edge + hotel_full, manual fallback with reason)
 *   - Multi room lines with qty, bedType (Chưa chọn / Twin / Double), extra bed (Không thêm / Có + qty)
 *   - Single compact "Tuổi bé" input ONLY when children > 0 (#2: empty stays "", never becomes "0")
 *   - 4-column card summary (Hạng phòng | Giá bán | NET | CODE) + "+ Thêm" menu (Thêm hạng phòng / Thêm phụ thu)
 *   - Per-service "Gửi email" (saves order & opens email-preview for that exact service)
 * - Sticky "Tóm tắt tiền" sidebar with discount/adjustment, Tổng phải thu, Thực thu, Còn phải thu,
 *   Tổng phải chi, and "Lợi nhuận đơn" immediately below ("Chưa đủ NET" when any line misses NET)
 * - Read-only Pilot Persona guard (actor.isPilotPersonaReadOnly === true)
 * - Zero Emoji/Dingbats, Zero external CDN, Lazy-only Ops module
 */
import {
  resolveHotelRoomTypeOptions,
  normalizeChildAgesText
} from '../../utils/OpsClient.js';
import {
  mountOpsSupplierPicker,
  extractVerifiedSupplierEmails,
  getSupplierEmailStatusBadgeLabel,
  normalizeSupplierCcText
} from '../../utils/OpsSupplierPicker.js';
import {
  bindVndMoneyInput,
  parseStrictVndInput,
  formatVndNumberDots
} from '../../utils/CurrencyMarkupInput.js';
import {
  mountDateRangePicker,
  diffCalendarNights
} from '../../utils/DateRangePicker.js';
import {
  parseChildAgesAndBirthdates,
  clearChildAgesIfZero,
  CHILD_AGE_INPUT_PLACEHOLDER
} from '../../utils/ChildAgeBirthdateParser.js';
import {
  lookupOpsRoomNightlySellPrice,
  selectEligibleProgram,
  createLookupSequencer
} from '../../utils/OpsRoomPriceLookup.js';
import {
  normalizeBedConfigsForRoomLine,
  collapseLegacyFlatRoomLinesToCategoryBlocks,
  canAddBedConfigRow,
  addBedConfigRowToLine,
  removeBedConfigRowFromLine,
  reconcileBedConfigsToTotalRooms,
  validateBedConfigsSum,
  formatBedConfigsSummaryVi
} from './OpsBedSplitHelper.js';
import {
  validatePaymentScheduleAgainstRemaining,
  formatDateDdMmYyyy,
  parseDateDdMmYyyyToIso
} from '../../utils/OpsVatShared.js';

export const ORDER_CUSTOMER_SOURCES_6 = Object.freeze([
  Object.freeze({ key: 'company', label: 'Nguồn công ty' }),
  Object.freeze({ key: 'personal', label: 'Nguồn cá nhân' }),
  Object.freeze({ key: 'online_web', label: 'Nguồn online (từ Web)' }),
  Object.freeze({ key: 'tiktok', label: 'Nguồn TikTok' }),
  Object.freeze({ key: 'fanpage', label: 'Nguồn Fanpage' }),
  Object.freeze({ key: 'zalo_oa', label: 'Nguồn Zalo OA' })
]);

const ORDER_CUSTOMER_SOURCE_LABELS_MAP = Object.freeze({
  company: 'Nguồn công ty',
  personal: 'Nguồn cá nhân',
  online_web: 'Nguồn online (từ Web)',
  tiktok: 'Nguồn TikTok',
  fanpage: 'Nguồn Fanpage',
  zalo_oa: 'Nguồn Zalo OA'
});

export function normalizeStrictOrderCustomerSourceKey(raw) {
  const f = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!f || f === 'all' || f === 'tat ca' || f === 'outside web' || f === 'ngoai web') return '';
  if (f === 'company' || f === 'nguon cong ty' || f === 'cong ty' || f === 'cty') return 'company';
  if (f === 'personal' || f === 'nguon ca nhan' || f === 'ca nhan') return 'personal';
  if (f === 'online web' || f === 'online' || f === 'web' || f === 'nguon online' || f === 'nguon online tu web' || f === 'tu web') return 'online_web';
  if (f === 'tiktok' || f === 'nguon tiktok') return 'tiktok';
  if (f === 'fanpage' || f === 'nguon fanpage' || f === 'facebook' || f === 'fb') return 'fanpage';
  if (f === 'zalo oa' || f === 'nguon zalo oa' || f === 'zalo') return 'zalo_oa';
  return '';
}

export function getOrderCustomerSourceLabel(rawKey) {
  const k = normalizeStrictOrderCustomerSourceKey(rawKey);
  return k ? (ORDER_CUSTOMER_SOURCE_LABELS_MAP[k] || '') : '';
}

export function resolveInitialOrderCustomerSource(params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  if (Object.prototype.hasOwnProperty.call(p, 'customerSource')) {
    return normalizeStrictOrderCustomerSourceKey(p.customerSource);
  }
  const ch = String(p.sourceChannel || '').trim().toLowerCase();
  if (p.sourceCtvRequestId || p.fromWebRequest === true || ch === 'web' || ch === 'online_web') {
    return 'online_web';
  }
  return 'company';
}

export const MISSING_CUSTOMER_SOURCE_REMINDER = 'Hồ sơ khách chưa có Nguồn khách — vui lòng chọn bổ sung (*)';

export function populateCustomerSourceSelect(doc, selectEl, selectedKey = '') {
  if (!doc || !selectEl) return;
  selectEl.innerHTML = '';
  const blankOpt = doc.createElement('option');
  blankOpt.value = '';
  blankOpt.textContent = 'Chọn nguồn khách';
  selectEl.appendChild(blankOpt);
  for (const src of ORDER_CUSTOMER_SOURCES_6) {
    const opt = doc.createElement('option');
    opt.value = src.key;
    opt.textContent = src.label;
    selectEl.appendChild(opt);
  }
  const norm = normalizeStrictOrderCustomerSourceKey(selectedKey);
  selectEl.value = norm || '';
  if (selectEl.classList) selectEl.classList.toggle('is-empty', !norm);
}

export function renderEmailCcWrapChips(doc, containerEl, ccText = '', primaryTo = '') {
  if (!doc || !containerEl) return;
  const normalized = normalizeSupplierCcText(ccText, primaryTo);
  const items = normalized ? normalized.split('; ').filter(Boolean) : [];
  containerEl.innerHTML = '';
  if (items.length < 2) {
    containerEl.hidden = true;
    return;
  }
  containerEl.hidden = false;
  for (const email of items) {
    const chip = doc.createElement('span');
    chip.className = 'ops-email-cc-chip';
    chip.textContent = email;
    containerEl.appendChild(chip);
  }
}

function ensureCreateCustomerModalStyles(doc) {
  if (!doc || !doc.head) return;
  if (doc.head.querySelector('style[data-tt-ops-inline-style="ops-create-customer-modal-t35"]')) return;
  const st = doc.createElement('style');
  st.setAttribute('data-tt-ops-inline-style', 'ops-create-customer-modal-t35');
  st.textContent = [
    '.ops-cm-backdrop{position:fixed;inset:0;z-index:99960 !important;pointer-events:auto !important;background:rgba(15,23,42,.52);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}',
    '.ops-cm-dialog{position:relative;z-index:1;pointer-events:auto;width:100%;max-width:700px;max-height:92vh;overflow-y:auto;background:#FFFFFF;border:1px solid #E2E6E1;border-radius:16px;padding:18px 22px;box-shadow:0 24px 52px rgba(15,23,42,.26);display:flex;flex-direction:column;gap:12px;box-sizing:border-box}',
    '.ops-cm-grab{display:none;width:44px;height:4px;border-radius:999px;background:#CBD5E1;margin:0 auto 2px;flex-shrink:0}',
    '.ops-cm-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding-bottom:10px;border-bottom:1px solid #E5E7EB}',
    '.ops-cm-head-left{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.ops-cm-title{margin:0;font-size:20px;font-weight:800;color:#164637;line-height:1.25}',
    '.ops-cm-subtitle{margin:0;font-size:13px;font-weight:500;color:#64748B;line-height:1.35}',
    '.ops-cm-subtitle-mob-req{display:none}',
    '.ops-cm-close{border:1px solid #CBD5E1;background:#FFFFFF;color:#475569;font-size:20px;line-height:1;width:34px;height:34px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;flex-shrink:0}',
    '.ops-cm-close:hover{background:#F1F5F9;color:#0F172A;border-color:#94A3B8}',
    '.ops-cm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px}',
    '.ops-cm-field{display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.ops-cm-field-full{grid-column:1 / -1}',
    '.ops-cm-label{font-size:12.5px;font-weight:700;color:#334155}',
    '.ops-cm-req-star{color:#C81E4E;font-weight:800}',
    '.ops-cm-dialog .ops-input,.ops-cm-dialog .ops-select{height:40px;min-height:40px;border-radius:10px;border:1px solid #D1D5DB;background:#F9FAFB;color:#0F172A;font-size:13.5px;padding:6px 12px;box-sizing:border-box;width:100%}',
    '.ops-cm-dialog .ops-input:focus,.ops-cm-dialog .ops-select:focus{background:#FFFFFF;border-color:#1B4D3E;outline:none;box-shadow:0 0 0 3px rgba(27,77,62,.12)}',
    '.ops-cm-mint-select,.ops-cm-mint-input{background:#E8F3EC !important;border-color:#8EBCA7 !important;color:#164637 !important;font-weight:600 !important}',
    '.ops-cm-mint-input:placeholder-shown{background:#F9FAFB !important;border-color:#D1D5DB !important;color:#0F172A !important;font-weight:400 !important}',
    '.ops-cm-mint-input:focus{background:#E8F3EC !important;border-color:#1B4D3E !important;color:#164637 !important}',
    '.ops-cm-vat-box{display:flex;flex-direction:column;gap:10px;margin-top:2px}',
    '.ops-cm-vat-toggle{width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:10px;border:1px solid #D5E7DD;background:#EEF6F1;cursor:pointer;text-align:left;box-sizing:border-box}',
    '.ops-cm-vat-toggle:hover{background:#E4F1E9;border-color:#B5D7C5}',
    '.ops-cm-vat-toggle-left{display:inline-flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}',
    '.ops-cm-vat-title{font-size:14px;font-weight:800;color:#164637}',
    '.ops-cm-vat-opt{font-size:12.5px;font-weight:500;color:#64748B}',
    '.ops-cm-vat-chevron{width:8px;height:8px;border-right:2px solid #164637;border-bottom:2px solid #164637;transform:rotate(45deg);transition:transform .16s ease;flex-shrink:0;margin-right:2px}',
    '.ops-cm-vat-toggle[aria-expanded="true"] .ops-cm-vat-chevron{transform:rotate(-135deg);margin-top:4px}',
    '.ops-cm-vat-body{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px}',
    '.ops-cm-vat-body[hidden]{display:none !important}',
    '.ops-cm-footer-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:10px;border-top:1px solid #E5E7EB;flex-wrap:wrap}',
    '.ops-cm-footer-notes{display:flex;flex-direction:column;gap:3px;min-width:0}',
    '.ops-cm-helper-req{font-size:12px;font-weight:600;color:#64748B;margin:0}',
    '.ops-cm-helper-auto{font-size:12.5px;font-weight:500;color:#334155;margin:0}',
    '.ops-cm-foot{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-shrink:0}',
    '.ops-cm-btn-cancel{border:1px solid #CBD5E1;background:#FFFFFF;color:#164637;font-size:13.5px;font-weight:700;border-radius:10px;padding:10px 20px;min-height:42px;cursor:pointer;white-space:nowrap}',
    '.ops-cm-btn-cancel:hover{background:#F8FAFC;border-color:#94A3B8}',
    '.ops-cm-btn-submit{border:0;background:#A3164B;color:#FFFFFF;font-size:13.5px;font-weight:800;border-radius:10px;padding:10px 22px;min-height:42px;cursor:pointer;white-space:nowrap}',
    '.ops-cm-btn-submit:hover:not(:disabled){background:#88123E}',
    '.ops-cm-btn-submit:disabled{opacity:.55;cursor:not-allowed}',
    '@media (max-width:639px){.ops-cm-backdrop{align-items:flex-end;padding:0}.ops-cm-dialog{max-width:100%;max-height:92dvh;border-radius:20px 20px 0 0;padding:10px 16px 18px;gap:10px}.ops-cm-grab{display:block}.ops-cm-subtitle-mob-req{display:inline}.ops-cm-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.ops-cm-field-mob-full{grid-column:1 / -1}.ops-cm-vat-toggle-left{flex-direction:column;gap:2px}.ops-cm-vat-body{grid-template-columns:minmax(0,1fr);gap:10px}.ops-cm-footer-row{flex-direction:column;align-items:stretch;gap:10px;padding-top:8px}.ops-cm-helper-req{display:none}.ops-cm-foot{display:grid;grid-template-columns:minmax(88px,.32fr) minmax(0,1fr);gap:10px;width:100%;padding-top:8px;border-top:1px solid #E5E7EB}.ops-cm-btn-cancel,.ops-cm-btn-submit{width:100%}}',
    '.ops-customer-source-select{background:#E8F3EC!important;border:1px solid #8EBCA7!important;color:#164637!important;font-weight:700!important}',
    '.ops-customer-source-select.is-empty{background:#FFFFFF!important;border-color:#D1D5DB!important;color:#6B7280!important;font-weight:500!important}',
    '.ops-customer-source-select:focus{background:#E2F2E8!important;border-color:#1B4D3E!important}',
    '.ops-customer-source-hint{font-size:12px;font-weight:600;color:#B45309;margin:2px 0 0}',
    '.ops-email-cc-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px}',
    '.ops-email-cc-chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:#F1F5F9;border:1px solid #E2E8F0;color:#334155;font-size:11.5px;font-weight:600;max-width:100%;overflow-wrap:anywhere}'
  ].join('\n');
  doc.head.appendChild(st);
}

/**
 * v6.11.68 (01-Tao-khach-moi-desktop.png & 02-Tao-khach-moi-mobile.png): Unified in-place "+ Tạo khách mới" Modal.
 * Mounts inside #tt-ops-root (z-index: 99960 !important) so inputs are immediately focusable & typeable above workspace shell.
 * Required (*): Loại khách *, Nguồn khách *, Tên khách / đại lý *, Điện thoại *.
 * Optional: Email, Ngày sinh (dd/mm/yyyy), Địa chỉ, and collapsible Thông tin xuất VAT (Tên đơn vị, Mã số thuế, Địa chỉ hóa đơn, Email nhận hóa đơn).
 */
export function openOrderCreateCustomerModal({
  doc: docArg,
  hostEl = null,
  initialCustomerType = 'RETAIL',
  initialName = '',
  initialPhone = '',
  initialCustomerSource = '',
  client = null,
  onSelectCustomer = () => {},
  onToast = () => {},
  onClose = () => {}
} = {}) {
  const doc = docArg || globalThis.document;
  ensureCreateCustomerModalStyles(doc);
  let closed = false;
  let submitting = false;
  const isMobileViewport = Boolean(
    doc?.defaultView
    && Number(doc.defaultView.innerWidth) > 0
    && Number(doc.defaultView.innerWidth) < 640
  );

  const backdrop = doc.createElement('div');
  backdrop.className = 'ops-cm-backdrop';
  backdrop.style.zIndex = '99960';
  backdrop.setAttribute('data-create-customer-modal', 'true');
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Tạo khách mới');

  const dialog = doc.createElement('div');
  dialog.className = 'ops-cm-dialog';
  dialog.setAttribute('data-create-customer-dialog', 'true');

  function close() {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onEsc);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    onClose();
  }
  function onEsc(ev) {
    if (ev.key === 'Escape') close();
  }
  doc.addEventListener('keydown', onEsc);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });

  const grabBar = doc.createElement('div');
  grabBar.className = 'ops-cm-grab';
  grabBar.setAttribute('aria-hidden', 'true');

  const head = doc.createElement('div');
  head.className = 'ops-cm-head';
  const headLeft = doc.createElement('div');
  headLeft.className = 'ops-cm-head-left';
  const titleEl = doc.createElement('h3');
  titleEl.className = 'ops-cm-title';
  titleEl.textContent = 'Tạo khách mới';
  const subEl = doc.createElement('p');
  subEl.className = 'ops-cm-subtitle';
  subEl.setAttribute('data-modal-subtitle', 'true');
  subEl.appendChild(doc.createTextNode('Hồ sơ chi tiết'));
  const subMobReq = doc.createElement('span');
  subMobReq.className = 'ops-cm-subtitle-mob-req';
  subMobReq.textContent = ' \u00b7 * Bắt buộc';
  subEl.appendChild(subMobReq);
  headLeft.append(titleEl, subEl);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-cm-close';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.setAttribute('data-action', 'close-create-customer-modal');
  closeBtn.textContent = '\u00d7';
  closeBtn.addEventListener('click', close);
  head.append(headLeft, closeBtn);

  const mkModalLabel = (text, required = false) => {
    const lbl = doc.createElement('label');
    lbl.className = 'ops-cm-label';
    lbl.appendChild(doc.createTextNode(text));
    if (required) {
      const star = doc.createElement('span');
      star.className = 'ops-cm-req-star ops-req-star';
      star.setAttribute('aria-hidden', 'true');
      star.textContent = ' *';
      lbl.appendChild(star);
    }
    return lbl;
  };

  const gridEl = doc.createElement('div');
  gridEl.className = 'ops-cm-grid';

  // 1. Loại khách * (Row 1 Left — 2-col on both Desktop & Mobile)
  const typeWrap = doc.createElement('div');
  typeWrap.className = 'ops-cm-field ops-cm-field-type';
  const typeSel = doc.createElement('select');
  typeSel.className = 'ops-select ops-cm-mint-select';
  typeSel.setAttribute('data-modal-field', 'customerType');
  for (const optDef of [
    { value: 'RETAIL', label: 'Khách lẻ' },
    { value: 'CTV', label: 'CTV/Đại lý' }
  ]) {
    const o = doc.createElement('option');
    o.value = optDef.value;
    o.textContent = optDef.label;
    typeSel.appendChild(o);
  }
  const initTypeNorm = normalizeDetailedCustomerType(initialCustomerType);
  typeSel.value = (initTypeNorm === 'AGENCY' || initTypeNorm === 'CTV') ? 'CTV' : 'RETAIL';
  typeWrap.append(mkModalLabel('Loại khách', true), typeSel);

  // 2. Nguồn khách * (Row 1 Right — 2-col on both Desktop & Mobile)
  const srcWrap = doc.createElement('div');
  srcWrap.className = 'ops-cm-field';
  const srcSel = doc.createElement('select');
  srcSel.className = 'ops-select ops-customer-source-select';
  srcSel.setAttribute('data-modal-field', 'customerSource');
  populateCustomerSourceSelect(doc, srcSel, normalizeStrictOrderCustomerSourceKey(initialCustomerSource));
  srcSel.addEventListener('change', () => {
    srcSel.classList.toggle('is-empty', !normalizeStrictOrderCustomerSourceKey(srcSel.value));
  });
  srcWrap.append(mkModalLabel('Nguồn khách', true), srcSel);

  // 3. Tên khách / đại lý * (Row 2 Left on Desktop; full-width on Mobile)
  const nameWrap = doc.createElement('div');
  nameWrap.className = 'ops-cm-field ops-cm-field-name ops-cm-field-mob-full';
  const nameInp = doc.createElement('input');
  nameInp.type = 'text';
  nameInp.className = 'ops-input ops-cm-mint-input';
  nameInp.setAttribute('data-modal-field', 'name');
  nameInp.placeholder = 'Nhập tên khách / đại lý';
  nameInp.value = String(initialName || '').trim();
  nameWrap.append(mkModalLabel('Tên khách / đại lý', true), nameInp);

  // 4. Điện thoại * (Row 2 Right on Desktop; full-width on Mobile)
  const phoneWrap = doc.createElement('div');
  phoneWrap.className = 'ops-cm-field ops-cm-field-mob-full';
  const phoneInp = doc.createElement('input');
  phoneInp.type = 'tel';
  phoneInp.className = 'ops-input';
  phoneInp.setAttribute('data-modal-field', 'phone');
  phoneInp.placeholder = 'Nhập SĐT';
  phoneInp.value = String(initialPhone || '').trim();
  phoneWrap.append(mkModalLabel('Điện thoại', true), phoneInp);

  // 5. Email (optional)
  const emailWrap = doc.createElement('div');
  emailWrap.className = 'ops-cm-field ops-cm-field-mob-full';
  const emailInp = doc.createElement('input');
  emailInp.type = 'email';
  emailInp.className = 'ops-input';
  emailInp.setAttribute('data-modal-field', 'email');
  emailInp.placeholder = 'Nhập email';
  emailWrap.append(mkModalLabel('Email', false), emailInp);

  // 6. Ngày sinh (optional, dd/mm/yyyy)
  const dobWrap = doc.createElement('div');
  dobWrap.className = 'ops-cm-field ops-cm-field-mob-full';
  const dobInp = doc.createElement('input');
  dobInp.type = 'text';
  dobInp.className = 'ops-input';
  dobInp.setAttribute('data-modal-field', 'birthDate');
  dobInp.placeholder = 'dd/mm/yyyy';
  dobWrap.append(mkModalLabel('Ngày sinh', false), dobInp);

  // 7. Địa chỉ (optional, full-width on both Desktop & Mobile)
  const addrWrap = doc.createElement('div');
  addrWrap.className = 'ops-cm-field ops-cm-field-full';
  const addrInp = doc.createElement('input');
  addrInp.type = 'text';
  addrInp.className = 'ops-input';
  addrInp.setAttribute('data-modal-field', 'address');
  addrInp.placeholder = 'Nhập địa chỉ';
  addrWrap.append(mkModalLabel('Địa chỉ', false), addrInp);

  gridEl.append(typeWrap, srcWrap, nameWrap, phoneWrap, emailWrap, dobWrap, addrWrap);

  // 8. Collapsible VAT Section: Thông tin xuất VAT (Không bắt buộc)
  // Expanded by default on Desktop (>= 640px), collapsed by default on Mobile (< 640px)
  const vatBox = doc.createElement('div');
  vatBox.className = 'ops-cm-vat-box';
  vatBox.setAttribute('data-modal-vat-section', 'true');

  const vatToggleBtn = doc.createElement('button');
  vatToggleBtn.type = 'button';
  vatToggleBtn.className = 'ops-cm-vat-toggle';
  vatToggleBtn.setAttribute('data-action', 'toggle-create-customer-vat');
  vatToggleBtn.setAttribute('aria-expanded', isMobileViewport ? 'false' : 'true');
  const vatToggleLeft = doc.createElement('span');
  vatToggleLeft.className = 'ops-cm-vat-toggle-left';
  const vatTitleSpan = doc.createElement('span');
  vatTitleSpan.className = 'ops-cm-vat-title';
  vatTitleSpan.textContent = 'Thông tin xuất VAT';
  const vatOptSpan = doc.createElement('span');
  vatOptSpan.className = 'ops-cm-vat-opt';
  vatOptSpan.textContent = isMobileViewport ? 'Không bắt buộc' : '(Không bắt buộc)';
  vatToggleLeft.append(vatTitleSpan, vatOptSpan);
  const vatChevron = doc.createElement('span');
  vatChevron.className = 'ops-cm-vat-chevron';
  vatChevron.setAttribute('aria-hidden', 'true');
  vatToggleBtn.append(vatToggleLeft, vatChevron);

  const vatBody = doc.createElement('div');
  vatBody.className = 'ops-cm-vat-body';
  vatBody.setAttribute('data-modal-vat-body', 'true');
  vatBody.hidden = isMobileViewport;

  const compNameWrap = doc.createElement('div');
  compNameWrap.className = 'ops-cm-field';
  const compNameInp = doc.createElement('input');
  compNameInp.type = 'text';
  compNameInp.className = 'ops-input';
  compNameInp.setAttribute('data-modal-field', 'companyName');
  compNameInp.placeholder = 'Tên đơn vị xuất hóa đơn';
  compNameWrap.append(mkModalLabel('Tên đơn vị', false), compNameInp);

  const taxCodeWrap = doc.createElement('div');
  taxCodeWrap.className = 'ops-cm-field';
  const taxCodeInp = doc.createElement('input');
  taxCodeInp.type = 'text';
  taxCodeInp.className = 'ops-input';
  taxCodeInp.setAttribute('data-modal-field', 'taxCode');
  taxCodeInp.placeholder = 'Nhập mã số thuế';
  taxCodeWrap.append(mkModalLabel('Mã số thuế', false), taxCodeInp);

  const invAddrWrap = doc.createElement('div');
  invAddrWrap.className = 'ops-cm-field';
  const invAddrInp = doc.createElement('input');
  invAddrInp.type = 'text';
  invAddrInp.className = 'ops-input';
  invAddrInp.setAttribute('data-modal-field', 'invoiceAddress');
  invAddrInp.placeholder = 'Địa chỉ hóa đơn';
  invAddrWrap.append(mkModalLabel('Địa chỉ hóa đơn', false), invAddrInp);

  const invEmailWrap = doc.createElement('div');
  invEmailWrap.className = 'ops-cm-field';
  const invEmailInp = doc.createElement('input');
  invEmailInp.type = 'email';
  invEmailInp.className = 'ops-input';
  invEmailInp.setAttribute('data-modal-field', 'invoiceEmail');
  invEmailInp.placeholder = 'Email nhận HĐ';
  invEmailWrap.append(mkModalLabel('Email nhận hóa đơn', false), invEmailInp);

  vatBody.append(compNameWrap, taxCodeWrap, invAddrWrap, invEmailWrap);
  vatToggleBtn.addEventListener('click', () => {
    const nextOpen = vatBody.hidden;
    vatBody.hidden = !nextOpen;
    vatToggleBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  });
  vatBox.append(vatToggleBtn, vatBody);

  const errEl = doc.createElement('div');
  errEl.className = 'ops-alert ops-alert-red';
  errEl.setAttribute('data-modal-error', 'true');
  errEl.setAttribute('role', 'alert');
  errEl.style.margin = '0';
  errEl.hidden = true;

  const dupEl = doc.createElement('div');
  dupEl.setAttribute('data-modal-duplicate-review', 'true');
  dupEl.hidden = true;

  const footerRow = doc.createElement('div');
  footerRow.className = 'ops-cm-footer-row';

  const footerNotes = doc.createElement('div');
  footerNotes.className = 'ops-cm-footer-notes';
  const helperReq = doc.createElement('p');
  helperReq.className = 'ops-cm-helper-req';
  helperReq.textContent = '* Thông tin bắt buộc';
  const helperAuto = doc.createElement('p');
  helperAuto.className = 'ops-cm-helper-auto';
  helperAuto.textContent = 'Lưu xong tự chọn khách vừa tạo vào đơn.';
  footerNotes.append(helperReq, helperAuto);

  const foot = doc.createElement('div');
  foot.className = 'ops-cm-foot';
  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'ops-cm-btn-cancel';
  cancelBtn.setAttribute('data-action', 'cancel-create-customer-modal');
  cancelBtn.textContent = 'Hủy';
  cancelBtn.addEventListener('click', close);

  const submitBtn = doc.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'ops-cm-btn-submit';
  submitBtn.setAttribute('data-action', 'submit-create-customer-modal');
  submitBtn.textContent = 'Lưu & chọn khách';

  function setModalError(msg) {
    if (!msg) {
      errEl.hidden = true;
      errEl.textContent = '';
      return;
    }
    errEl.hidden = false;
    errEl.textContent = msg;
  }

  const renderDuplicateMatches = (matches, headline, fallbackPhone = '') => {
    dupEl.hidden = false;
    dupEl.innerHTML = '';
    const warn = doc.createElement('div');
    warn.className = 'ops-alert ops-alert-amber';
    warn.style.margin = '0';
    const wTitle = doc.createElement('div');
    wTitle.style.fontWeight = '700';
    wTitle.textContent = headline || 'Số điện thoại này đã tồn tại — chọn dùng hồ sơ cũ:';
    warn.appendChild(wTitle);
    for (const ex of matches) {
      const row = doc.createElement('div');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.gap = '8px';
      row.style.marginTop = '6px';
      const info = doc.createElement('span');
      info.style.fontSize = '12.5px';
      const exCode = ex.profileCode || ex.customerCode || ex.customerId || '';
      const exName = ex.aliasName || ex.ctvName || ex.defaultGuestRepName || ex.name || 'Hồ sơ cũ';
      info.textContent = `${exName} \u00b7 ${formatDetailedCustomerTypeLabel(ex.customerType)}${exCode ? ` \u00b7 ${exCode}` : ''} \u00b7 ${ex.phone || fallbackPhone}`;
      const useBtn = doc.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      useBtn.setAttribute('data-action', 'use-existing-modal-customer');
      useBtn.textContent = 'Dùng hồ sơ này';
      useBtn.addEventListener('click', () => {
        onSelectCustomer(ex);
        onToast?.(`Đã chọn hồ sơ "${exName}" vào đơn.`, 'success');
        close();
      });
      row.append(info, useBtn);
      warn.appendChild(row);
    }
    dupEl.appendChild(warn);
  };

  let dupLookupSeq = 0;
  async function checkDuplicateHintOnBlur() {
    if (closed || submitting || !client || typeof client.searchCustomers !== 'function') return;
    const rawPhone = phoneInp.value.trim();
    const digits = rawPhone.replace(/\D+/g, '');
    const rawName = nameInp.value.trim();
    const q = digits.length >= 8 ? digits : (rawName.length >= 3 ? rawName : '');
    if (!q) return;
    const seq = ++dupLookupSeq;
    try {
      const sr = await client.searchCustomers(q, { limit: 10 });
      if (closed || submitting || seq !== dupLookupSeq) return;
      const rows = Array.isArray(sr?.customers) ? sr.customers : (Array.isArray(sr?.items) ? sr.items : []);
      const tail = digits.length >= 9 ? digits.slice(-9) : digits;
      const foldName = rawName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();
      const matched = rows.filter((row) => {
        const d = String(row?.phone || '').replace(/\D+/g, '');
        const phoneHit = digits.length >= 8 && d.length >= 8 && (d === digits || (tail.length >= 9 && d.endsWith(tail)));
        if (phoneHit) return true;
        if (!digits && foldName.length >= 3) {
          const rn = String(row?.aliasName || row?.displayName || row?.defaultGuestRepName || row?.name || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();
          return Boolean(rn && rn === foldName);
        }
        return false;
      });
      if (matched.length) {
        renderDuplicateMatches(
          matched.slice(0, 3),
          digits.length >= 8 ? 'Phát hiện SĐT trùng hồ sơ đã có — chọn dùng hồ sơ cũ:' : 'Phát hiện tên trùng hồ sơ đã có — bạn có muốn dùng hồ sơ cũ:',
          rawPhone
        );
      }
    } catch (_) {
      // Non-blocking duplicate preview only
    }
  }
  phoneInp.addEventListener('blur', checkDuplicateHintOnBlur);
  nameInp.addEventListener('blur', checkDuplicateHintOnBlur);

  submitBtn.addEventListener('click', async () => {
    if (submitting || closed) return;
    setModalError('');
    dupEl.hidden = true;
    dupEl.innerHTML = '';

    const cType = String(typeSel.value || '').trim().toUpperCase();
    const cName = nameInp.value.trim();
    const cPhone = phoneInp.value.trim();
    const phoneDigits = cPhone.replace(/\D+/g, '');
    const cSource = normalizeStrictOrderCustomerSourceKey(srcSel.value);
    const cEmail = emailInp.value.trim();
    const cDobRaw = dobInp.value.trim();
    const cAddress = addrInp.value.trim();
    const cCompanyName = compNameInp.value.trim();
    const cTaxCode = taxCodeInp.value.trim();
    const cInvoiceAddress = invAddrInp.value.trim();
    const cInvoiceEmail = invEmailInp.value.trim();

    if (!cType) {
      setModalError('Vui lòng chọn Loại khách (*).');
      typeSel.focus();
      return;
    }
    if (!cName) {
      setModalError('Vui lòng nhập Tên khách / đại lý (*).');
      nameInp.focus();
      return;
    }
    if (phoneDigits.length < 8) {
      setModalError('Vui lòng nhập Số điện thoại hợp lệ (tối thiểu 8 chữ số).');
      phoneInp.focus();
      return;
    }
    if (!cSource) {
      setModalError('Vui lòng chọn Nguồn khách (*).');
      srcSel.focus();
      return;
    }
    if (cEmail && !cEmail.includes('@')) {
      setModalError('Email khách hàng không hợp lệ.');
      emailInp.focus();
      return;
    }
    if (cInvoiceEmail && !cInvoiceEmail.includes('@')) {
      setModalError('Email nhận hóa đơn không hợp lệ.');
      if (vatBody.hidden) {
        vatBody.hidden = false;
        vatToggleBtn.setAttribute('aria-expanded', 'true');
      }
      invEmailInp.focus();
      return;
    }
    let birthDateIso = '';
    if (cDobRaw) {
      birthDateIso = parseDateDdMmYyyyToIso(cDobRaw);
      if (!birthDateIso) {
        setModalError('Ngày sinh không hợp lệ. Vui lòng nhập theo định dạng dd/mm/yyyy.');
        dobInp.focus();
        return;
      }
    }

    if (!client || typeof client.createCustomer !== 'function') {
      setModalError('Không tìm thấy API tạo khách hàng.');
      return;
    }

    const extractExistingMatches = (sourceObj) => {
      if (!sourceObj || typeof sourceObj !== 'object') return [];
      const payload = (sourceObj.payload && typeof sourceObj.payload === 'object')
        ? sourceObj.payload
        : ((sourceObj.data && typeof sourceObj.data === 'object')
          ? sourceObj.data
          : ((sourceObj.body && typeof sourceObj.body === 'object') ? sourceObj.body : sourceObj));
      if (Array.isArray(payload.existingCustomers) && payload.existingCustomers.length) return payload.existingCustomers;
      if (Array.isArray(sourceObj.existingCustomers) && sourceObj.existingCustomers.length) return sourceObj.existingCustomers;
      if (Array.isArray(payload.matches) && payload.matches.length) return payload.matches;
      if (Array.isArray(sourceObj.matches) && sourceObj.matches.length) return sourceObj.matches;
      const single = payload.existingCustomer || sourceObj.existingCustomer || null;
      if (single && typeof single === 'object') return [single];
      return [];
    };

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Đang lưu...';
    try {
      const res = await client.createCustomer({
        strictRequired: true,
        customerType: cType,
        name: cName,
        aliasName: cName,
        defaultGuestRepName: cName,
        ctvName: cType !== 'RETAIL' ? cName : '',
        phone: cPhone,
        customerSource: cSource,
        email: cEmail,
        birthDate: birthDateIso,
        address: cAddress,
        companyName: cCompanyName,
        taxCode: cTaxCode,
        invoiceAddress: cInvoiceAddress,
        invoiceEmail: cInvoiceEmail
      });
      if (closed) return;
      const resMatches = extractExistingMatches(res);
      if (res?.duplicate === true || resMatches.length > 0) {
        if (resMatches.length) {
          renderDuplicateMatches(resMatches, res?.message || 'Số điện thoại này đã tồn tại — chọn dùng hồ sơ cũ:', cPhone);
        } else {
          setModalError(res?.message || 'Số điện thoại này đã có trong danh sách khách hàng.');
        }
        return;
      }
      const created = res?.customer || res?.data || res || {};
      const resolvedType = normalizeDetailedCustomerType(created.customerType || cType);
      const resolvedSource = normalizeStrictOrderCustomerSourceKey(created.customerSource || created.sourceChannel || cSource) || cSource;
      onSelectCustomer({
        ...created,
        customerId: created.customerId || created.id || '',
        profileCode: created.profileCode || created.customerCode || '',
        customerType: resolvedType,
        aliasName: created.aliasName || created.displayName || cName,
        defaultGuestRepName: created.defaultGuestRepName || cName,
        ctvName: resolvedType !== 'RETAIL' ? (created.ctvName || created.name || cName) : '',
        name: created.name || cName,
        phone: created.phone || cPhone,
        customerSource: resolvedSource,
        email: created.email || cEmail,
        birthDate: created.birthDate || birthDateIso,
        address: created.address || cAddress,
        companyName: created.companyName || cCompanyName,
        taxCode: created.taxCode || cTaxCode,
        invoiceAddress: created.invoiceAddress || cInvoiceAddress,
        invoiceEmail: created.invoiceEmail || cInvoiceEmail
      });
      onToast?.(res?.notice || 'Đã tạo khách mới và điền thẳng vào đơn.', 'success');
      close();
    } catch (err) {
      if (closed) return;
      const errCode = String(err?.code || err?.payload?.code || err?.payload?.error || '').toUpperCase();
      let existingList = extractExistingMatches(err);
      const isDuplicateErr = (
        err?.status === 409
        || errCode === 'CUSTOMER_ALREADY_IN_YOUR_LIST'
        || errCode.includes('DUPLICATE')
        || existingList.length > 0
      );
      if (isDuplicateErr) {
        if (!existingList.length && typeof client?.searchCustomers === 'function') {
          try {
            const sr = await client.searchCustomers(phoneDigits, { limit: 10 });
            const srRows = Array.isArray(sr?.customers) ? sr.customers : (Array.isArray(sr?.items) ? sr.items : []);
            const tail = phoneDigits.length >= 9 ? phoneDigits.slice(-9) : phoneDigits;
            existingList = srRows.filter((row) => {
              const d = String(row?.phone || '').replace(/\D+/g, '');
              return d.length >= 8 && (d === phoneDigits || (tail.length >= 9 && d.endsWith(tail)));
            });
          } catch (_) {
            // fallback gracefully to error text below
          }
        }
        if (closed) return;
        if (existingList.length) {
          renderDuplicateMatches(existingList, err?.message || 'Số điện thoại này đã tồn tại — chọn dùng hồ sơ cũ:', cPhone);
        } else {
          const exCode = err?.payload?.existingProfileCode ? ` (${err.payload.existingProfileCode})` : '';
          setModalError(err?.message || `Số điện thoại này đã có trong danh sách khách hàng${exCode}. Vui lòng chọn từ ô tìm kiếm.`);
        }
      } else {
        setModalError(err?.message || 'Không thể tạo hồ sơ khách hàng.');
      }
    } finally {
      if (!closed) {
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Lưu & chọn khách';
      }
    }
  });

  foot.append(cancelBtn, submitBtn);
  footerRow.append(footerNotes, foot);
  dialog.append(grabBar, head, gridEl, vatBox, errEl, dupEl, footerRow);
  backdrop.appendChild(dialog);
  const mountTarget = doc.getElementById('tt-ops-root') || doc.body || hostEl;
  mountTarget.appendChild(backdrop);
  if (typeof nameInp.focus === 'function') nameInp.focus();

  return { close, element: backdrop, dialog };
}

export const DETAILED_SERVICE_GROUPS_V10 = Object.freeze([
  Object.freeze({
    key: 'main',
    label: 'DỊCH VỤ CHÍNH',
    items: Object.freeze([
      Object.freeze({ value: 'hotel', label: 'Khách sạn', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'voucher', label: 'Voucher', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'car', label: 'Hãng xe', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'ticket', label: 'Vé tham quan', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'restaurant', label: 'Nhà hàng', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'flight', label: 'Vé máy bay', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'ticket_series', label: 'Series vé', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'landtour', label: 'Landtour', requiresCatalogSupplier: true, isOrderCostOnly: false })
    ])
  }),
  Object.freeze({
    key: 'group',
    label: 'DỊCH VỤ ĐOÀN',
    items: Object.freeze([
      Object.freeze({ value: 'tour_guide', label: 'Hướng dẫn viên', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'water', label: 'Nước', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'mc', label: 'MC', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'team_building', label: 'Team Building', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'gala_dinner', label: 'Gala Dinner', requiresCatalogSupplier: true, isOrderCostOnly: false }),
      Object.freeze({ value: 'group_commission', label: 'Hoa hồng cho đoàn', requiresCatalogSupplier: false, isOrderCostOnly: true })
    ])
  }),
  Object.freeze({
    key: 'supplement',
    label: 'BỔ SUNG',
    items: Object.freeze([
      Object.freeze({ value: 'surcharge', label: 'Phụ thu', requiresCatalogSupplier: false, isOrderCostOnly: false }),
      Object.freeze({ value: 'other', label: 'Dịch vụ khác', requiresCatalogSupplier: false, isOrderCostOnly: false })
    ])
  })
]);

export const DETAILED_SERVICE_TYPES_V10 = Object.freeze(
  DETAILED_SERVICE_GROUPS_V10.flatMap((g) => g.items.map((it) => Object.freeze({ ...it, group: g.key, groupLabel: g.label })))
);

const SERVICE_TYPE_OPTIONS = DETAILED_SERVICE_TYPES_V10;

export function getDetailedServiceTypeMeta(serviceType) {
  const key = String(serviceType || 'hotel').trim().toLowerCase();
  return DETAILED_SERVICE_TYPES_V10.find((item) => item.value === key) || DETAILED_SERVICE_TYPES_V10[0];
}

export function isCatalogSupplierRequiredV10(serviceType) {
  const meta = getDetailedServiceTypeMeta(serviceType);
  return meta.requiresCatalogSupplier === true;
}

export function isGroupCommissionServiceTypeV10(serviceType) {
  return String(serviceType || '').trim().toLowerCase() === 'group_commission';
}

export function buildSupplierVoucherEmailLineV10(vouchers = []) {
  const arr = Array.isArray(vouchers) ? vouchers : [];
  const seen = new Set();
  const codes = [];
  for (const entry of arr) {
    const raw = (entry && typeof entry === 'object')
      ? (entry.voucherCode ?? entry.code ?? '')
      : entry;
    const clean = String(raw ?? '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    codes.push(clean);
  }
  if (!codes.length) return '';
  return `Áp dụng voucher số: ${codes.join(', ')}`;
}

function foldOrderMatchKey(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

export function isPaymentServiceOnlyOrderSupplier(supplier) {
  if (!supplier) return false;
  if (typeof supplier === 'object') {
    if (supplier.isPaymentServiceOnly === true) return true;
    const typeFields = [
      supplier.supplierType,
      supplier.category,
      supplier.supplierCategory,
      supplier.serviceType,
      supplier.supplierRole
    ];
    for (const tf of typeFields) {
      const f = foldOrderMatchKey(tf);
      if (f === 'payment_service' || f === 'dich_vu_thanh_toan' || f === 'dich vu thanh toan' || f === 'payment_gateway') {
        return true;
      }
    }
    const codeUpper = String(supplier.supplierCode || supplier.code || '').trim().toUpperCase();
    if (codeUpper === 'TINGEE' || codeUpper.startsWith('TINGEE_') || codeUpper === 'DVTT_TINGEE' || codeUpper === 'TT_TINGEE') {
      return true;
    }
    const nameFold = foldOrderMatchKey(supplier.name || supplier.supplierName || '');
    if (nameFold === 'tingee' || nameFold.includes('tingee')) return true;
    return false;
  }
  const rawFold = foldOrderMatchKey(supplier);
  return rawFold === 'tingee' || rawFold.includes('tingee');
}

export function filterOrderCreateSuppliersList(suppliers = []) {
  if (!Array.isArray(suppliers)) return [];
  return suppliers.filter((s) => s && !isPaymentServiceOnlyOrderSupplier(s));
}

export function isCompactMobileOrderViewport(doc) {
  const w = Number(doc?.defaultView?.innerWidth || globalThis?.window?.innerWidth || 1280);
  return Number.isFinite(w) && w > 0 && w <= 640;
}

function parseOptionalPositiveVnd(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function parseOptionalNonNegVnd(raw) {
  return parseOptionalPositiveVnd(raw);
}

export function reconcileLineNetWithMaster(line, masterNetVnd, nextScopeKey = '', { isOrderLocked = false } = {}) {
  if (!line || typeof line !== 'object') return line;
  if (isOrderLocked === true || line.isLocked === true) return line;
  const cleanMaster = parseOptionalNonNegVnd(masterNetVnd);
  const scopeStr = String(nextScopeKey || '').trim();
  const prevScope = String(line.netScopeKey || '').trim();
  if (prevScope && scopeStr && prevScope !== scopeStr) {
    line.netManualOverride = false;
    line.netScopeKey = scopeStr;
    line.masterNetVnd = cleanMaster;
    line.unitNet = cleanMaster;
    return line;
  }
  if (scopeStr) line.netScopeKey = scopeStr;
  line.masterNetVnd = cleanMaster;
  if (line.netManualOverride === true) {
    return line;
  }
  if ((line.unitNet === null || line.unitNet === undefined) && cleanMaster !== null) {
    line.unitNet = cleanMaster;
  }
  return line;
}

function guessAudienceShortCode(aud) {
  const k = foldOrderMatchKey(aud?.key || aud?.audienceKey || aud?.code || aud?.shortLabel || aud?.label || '');
  if (k.startsWith('nl') || k.includes('nguoi lon') || k.includes('adult') || k.includes('>=140') || k.includes('>= 140')) return 'NL';
  if (k.startsWith('te') || k.includes('tre em') || k.includes('child') || k.includes('100-<140') || k.includes('100-140')) return 'TE';
  if (k.startsWith('nct') || k.includes('cao tuoi') || k.includes('senior') || k.includes('>=60') || k.includes('>= 60')) return 'NCT';
  if (k.startsWith('eb') || k.includes('em be') || k.includes('infant')) return 'EB';
  return String(aud?.shortLabel || aud?.key || 'NL').trim().toUpperCase();
}

export function normalizeOrderTicketPricingResponse(res, { useDate = '', guestCounts = {} } = {}) {
  const cleanDate = String(useDate || res?.useDate || '').trim();
  const counts = {
    adults: Math.max(0, Math.floor(Number(guestCounts?.adults ?? 2) || 0)),
    children: Math.max(0, Math.floor(Number(guestCounts?.children ?? 0) || 0)),
    seniors: Math.max(0, Math.floor(Number(guestCounts?.seniors ?? 0) || 0)),
    infants: Math.max(0, Math.floor(Number(guestCounts?.infants ?? 0) || 0))
  };
  if (!cleanDate || res?.needsDate === true) {
    return {
      ok: true,
      needsDate: true,
      useDate: cleanDate,
      attractions: Array.isArray(res?.attractions) ? res.attractions : [],
      tickets: []
    };
  }
  const rawList = Array.isArray(res?.tickets)
    ? res.tickets
    : (Array.isArray(res?.items) ? res.items : (Array.isArray(res?.options) ? res.options : []));
  const tickets = [];
  const attrMap = new Map();
  if (Array.isArray(res?.attractions)) {
    for (const a of res.attractions) {
      const aName = typeof a === 'string' ? a.trim() : String(a?.attractionName || a?.name || a?.label || '').trim();
      const aId = typeof a === 'string' ? aName : String(a?.attractionId || a?.id || aName).trim();
      if (aName && !attrMap.has(foldOrderMatchKey(aName))) {
        attrMap.set(foldOrderMatchKey(aName), { attractionId: aId, attractionName: aName });
      }
    }
  }
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name || raw.ticketName || raw.productName || raw.title || '').trim();
    if (!name) continue;
    const aName = String(raw.attractionName || raw.attraction || raw.destination || '').trim();
    const aId = String(raw.attractionId || aName).trim();
    if (aName && !attrMap.has(foldOrderMatchKey(aName))) {
      attrMap.set(foldOrderMatchKey(aName), { attractionId: aId, attractionName: aName });
    }
    const rawAuds = Array.isArray(raw.audiences)
      ? raw.audiences
      : (Array.isArray(raw.groups) ? raw.groups : (Array.isArray(raw.tiers) ? raw.tiers : []));
    const audiences = rawAuds.map((a, idx) => {
      const shortCode = guessAudienceShortCode(a);
      const rawLabel = String(a?.label || a?.audienceLabel || a?.name || shortCode).trim();
      const ruleLabel = String(a?.ruleLabel || a?.rule || a?.condition || '').trim();
      const displayLabel = ruleLabel && !rawLabel.includes(ruleLabel)
        ? `${rawLabel} ${ruleLabel}`.trim()
        : rawLabel;
      const defaultQty = a?.defaultQty !== undefined && a?.defaultQty !== null
        ? Math.max(0, Math.floor(Number(a.defaultQty) || 0))
        : (shortCode === 'NL' ? counts.adults : (shortCode === 'TE' ? counts.children : (shortCode === 'NCT' ? counts.seniors : 0)));
      const ctvUnitVnd = parseOptionalNonNegVnd(a?.ctvUnitVnd ?? a?.ctvPriceVnd ?? a?.sellUnitVnd ?? a?.unitSell);
      const netUnitVnd = parseOptionalNonNegVnd(a?.netUnitVnd ?? a?.netPriceVnd ?? a?.unitNet);
      return {
        key: String(a?.key || a?.audienceKey || `${shortCode}_${idx}`).trim(),
        shortCode,
        label: displayLabel,
        ruleLabel: ruleLabel || displayLabel,
        rateLineId: String(a?.rateLineId || a?.priceId || '').trim(),
        defaultQty,
        ctvUnitVnd,
        netUnitVnd
      };
    });

    const activeAuds = audiences.filter((a) => a.defaultQty > 0);
    const calcAuds = activeAuds.length > 0 ? activeAuds : audiences;
    let totalCtvVnd = null;
    let totalNetVnd = null;
    if (calcAuds.length > 0) {
      const allCtv = calcAuds.every((a) => a.ctvUnitVnd !== null);
      if (allCtv) {
        totalCtvVnd = calcAuds.reduce((s, a) => s + (a.ctvUnitVnd * Math.max(1, a.defaultQty || (activeAuds.length ? 0 : 1))), 0);
      }
      const allNet = calcAuds.every((a) => a.netUnitVnd !== null);
      if (allNet) {
        totalNetVnd = calcAuds.reduce((s, a) => s + (a.netUnitVnd * Math.max(1, a.defaultQty || (activeAuds.length ? 0 : 1))), 0);
      }
    } else {
      totalCtvVnd = parseOptionalNonNegVnd(raw.totalCtvVnd ?? raw.ctvTotalVnd);
      totalNetVnd = parseOptionalNonNegVnd(raw.totalNetVnd ?? raw.netTotalVnd);
    }

    const ruleSummary = String(raw.ruleSummary || raw.audienceSummary || '').trim()
      || audiences.map((a) => a.label).filter(Boolean).join(' \u00b7 ');

    tickets.push({
      ticketId: String(raw.ticketId || raw.productId || raw.id || name).trim(),
      productId: String(raw.productId || raw.ticketId || raw.id || '').trim(),
      name,
      attractionId: aId,
      attractionName: aName,
      useDate: cleanDate,
      ruleSummary,
      audiences,
      totalCtvVnd,
      totalNetVnd,
      waitingNet: totalNetVnd === null
    });
  }
  return {
    ok: true,
    needsDate: false,
    useDate: cleanDate,
    attractions: Array.from(attrMap.values()),
    tickets
  };
}

export function normalizeOrderHotelPricingResponse(res, { nights = 1 } = {}) {
  const stayNights = Math.max(1, Math.floor(Number(res?.nights ?? nights) || 1));
  const rawList = Array.isArray(res?.rooms)
    ? res.rooms
    : (Array.isArray(res?.roomOptions) ? res.roomOptions : (Array.isArray(res?.items) ? res.items : []));
  const rooms = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.eligible === false || raw.inPeriod === false || raw.matchesStayPeriod === false || raw.outOfPeriod === true) {
      continue;
    }
    if (Number(raw.missingNights || 0) > 0) continue;
    const roomName = String(raw.roomName || raw.name || raw.title || '').trim();
    if (!roomName) continue;
    const rawBreakdown = Array.isArray(raw.nightlyBreakdown)
      ? raw.nightlyBreakdown
      : (Array.isArray(raw.nightsBreakdown) ? raw.nightsBreakdown : (Array.isArray(raw.breakdown) ? raw.breakdown : []));
    const nightlyBreakdown = rawBreakdown.map((n) => ({
      date: String(n?.date || n?.nightDate || '').trim(),
      dayType: String(n?.dayTypeLabel || n?.dayType || n?.rateType || n?.seasonLabel || '').trim(),
      ctvVnd: parseOptionalPositiveVnd(n?.ctvUnitVnd ?? n?.ctvVnd ?? n?.sellVnd ?? n?.ctvPriceVnd ?? n?.amount),
      netVnd: parseOptionalPositiveVnd(n?.netUnitVnd ?? n?.netVnd ?? n?.netPriceVnd)
    }));

    let totalCtvVnd = parseOptionalPositiveVnd(
      raw.perRoomCtvTotalVnd ?? raw.totalCtvVnd ?? raw.ctvTotalVnd ?? raw.stayTotalCtvVnd ?? raw.totalSellVnd
    );
    let totalNetVnd = parseOptionalPositiveVnd(
      raw.perRoomNetTotalVnd ?? raw.totalNetVnd ?? raw.netTotalVnd ?? raw.stayTotalNetVnd
    );
    if (nightlyBreakdown.length > 0) {
      const anyMissingCtv = nightlyBreakdown.some((n) => n.ctvVnd === null);
      const anyMissingNet = nightlyBreakdown.some((n) => n.netVnd === null);
      totalCtvVnd = anyMissingCtv ? null : nightlyBreakdown.reduce((s, n) => s + n.ctvVnd, 0);
      totalNetVnd = anyMissingNet ? null : nightlyBreakdown.reduce((s, n) => s + n.netVnd, 0);
    }
    if (raw.waitingNet === true) totalNetVnd = null;
    if (raw.waitingCtv === true) totalCtvVnd = null;

    const programTitle = String(raw.programTitle || raw.programName || raw.contractLabel || raw.program || '').trim();
    const stdGuestsLabel = raw.standardGuestsLabel
      || (Number(raw.standardGuests) > 0 ? `${Math.round(Number(raw.standardGuests))} NL` : '');
    const occupancyLabel = String(raw.occupancyLabel || raw.metaLabel || '').trim()
      || [stdGuestsLabel, raw.roomsLabel || (stdGuestsLabel || programTitle ? '1 phòng' : ''), programTitle].filter(Boolean).join(' \u00b7 ');
    const unitCtvPerNight = totalCtvVnd !== null ? Math.round(totalCtvVnd / stayNights) : null;
    const unitNetPerNight = totalNetVnd !== null ? Math.round(totalNetVnd / stayNights) : null;

    rooms.push({
      roomId: String(raw.roomId || raw.roomKey || raw.productId || raw.rateLineId || roomName).trim(),
      roomName,
      programTitle,
      occupancyLabel,
      nights: stayNights,
      totalCtvVnd,
      totalNetVnd,
      unitCtvPerNight,
      unitNetPerNight,
      waitingNet: totalNetVnd === null,
      nightlyBreakdown,
      alternativePrograms: Array.isArray(raw.alternativePrograms) ? raw.alternativePrograms : []
    });
  }
  return { ok: true, nights: stayNights, rooms };
}

function createChevronRightSvg(doc) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.4');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = doc.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  p.setAttribute('points', '9 18 15 12 9 6');
  svg.appendChild(p);
  return svg;
}

const ORDER_TYPE_OPTIONS = Object.freeze([
  { value: 'BOOKING', label: 'Booking' },
  { value: 'RETAIL_SERVICE', label: 'Dịch vụ lẻ' },
  { value: 'TOUR_GROUP', label: 'Tour' }
]);

const BED_TYPE_OPTIONS = Object.freeze([
  { value: 'Double', label: 'Double' },
  { value: 'Twin', label: 'Twin' }
]);

function normalizeDetailedBedType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'twin') return 'Twin';
  if (s === 'double') return 'Double';
  return 'Double';
}

function normalizeDetailedCustomerMode(raw) {
  const u = foldDetailedVi(raw).toUpperCase();
  if (
    u === 'CTV_AGENCY'
    || u === 'CTV/AGENCY'
    || u === 'CONG TAC VIEN/DAI LY'
    || u === 'CTV'
    || u === 'CONG TAC VIEN'
    || u === 'AGENCY'
    || u === 'DAI_LY'
    || u === 'DAILY'
    || u === 'DAI LY'
    || u === 'AGENT'
    || u === 'C'
    || u === 'D'
  ) {
    return 'CTV_AGENCY';
  }
  return 'RETAIL';
}

function normalizeDetailedCustomerType(raw) {
  const u = foldDetailedVi(raw).toUpperCase();
  if (u === 'AGENCY' || u === 'DAI_LY' || u === 'DAILY' || u === 'DAI LY' || u === 'AGENT' || u === 'D') return 'AGENCY';
  if (u === 'CTV' || u === 'CTV_AGENCY' || u === 'CTV/AGENCY' || u === 'CONG TAC VIEN' || u === 'CONG TAC VIEN/DAI LY' || u === 'C') return 'CTV';
  return 'RETAIL';
}

function formatDetailedCustomerTypeLabel(raw) {
  const rawUpper = foldDetailedVi(raw).toUpperCase();
  if (rawUpper === 'CTV_AGENCY' || rawUpper === 'CTV/AGENCY' || rawUpper === 'CONG TAC VIEN/DAI LY') {
    return 'Cộng tác viên/Đại lý';
  }
  const t = normalizeDetailedCustomerType(raw);
  if (t === 'CTV') return 'Cộng tác viên';
  if (t === 'AGENCY') return 'Đại lý';
  return 'Khách lẻ';
}

function filterDetailedCustomersByMode(rows, mode, qText = '') {
  const list = Array.isArray(rows) ? rows : [];
  const qFold = foldDetailedVi(qText);
  const qDigits = String(qText || '').replace(/\D+/g, '');
  const qCode = String(qText || '').replace(/\s+/g, '').toUpperCase();
  const seen = new Set();
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const cType = normalizeDetailedCustomerType(c.customerType);
    if (mode === 'RETAIL' && cType !== 'RETAIL') continue;
    if (mode === 'CTV_AGENCY' && cType === 'RETAIL') continue;
    if (qFold) {
      const hay = foldDetailedVi([
        c.aliasName,
        c.displayName,
        c.officialName,
        c.defaultGuestRepName,
        c.name,
        c.ctvName,
        c.companyName,
        c.email,
        c.customerId,
        c.id,
        c.profileCode,
        c.customerCode,
        c.ctvUid,
        ...(Array.isArray(c.legacyCustomerCodes) ? c.legacyCustomerCodes : [])
      ].filter(Boolean).join(' '));
      const phoneList = [
        String(c.phone || ''),
        ...(Array.isArray(c.phones) ? c.phones.map((p) => (typeof p === 'string' ? p : `${p?.raw || ''} ${p?.digits || ''}`)) : [])
      ].join(' ').replace(/\D+/g, '');
      const codeStr = [
        c.profileCode,
        c.customerCode,
        ...(Array.isArray(c.legacyCustomerCodes) ? c.legacyCustomerCodes : [])
      ].filter(Boolean).join(' ').toUpperCase();
      const textHit = hay.includes(qFold);
      const phoneHit = qDigits.length >= 3 && phoneList.includes(qDigits);
      const codeHit = qCode.length >= 2 && codeStr.includes(qCode);
      if (!textHit && !phoneHit && !codeHit) continue;
    }
    const key = String(c.customerId || c.id || c.profileCode || c.customerCode || `${c.name || c.ctvName || ''}_${c.phone || ''}`);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(c);
  }
  return out;
}

function foldDetailedVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

export const DETAILED_SURCHARGE_PRESETS_V10 = Object.freeze([
  Object.freeze({ label: 'Trẻ em', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Người lớn thứ 3', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Giường phụ', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Nhận phòng sớm', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Trả phòng muộn', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Bữa ăn / Gala', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Lễ / Tết', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Set up phòng', unitLabel: 'đêm' }),
  Object.freeze({ label: 'Khác', unitLabel: 'đêm' })
]);

const SURCHARGE_PRESETS = DETAILED_SURCHARGE_PRESETS_V10;

let uidSeq = 0;
function nextUid(prefix = 'id') {
  uidSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidSeq}`;
}

function todayIsoPlus(days = 1) {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysIso(iso, days = 1) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return todayIsoPlus(days);
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function formatDateRangeCompact(ci, co) {
  const m1 = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ci || '').trim());
  const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(co || '').trim());
  if (!m1 && !m2) return 'Chưa chọn ngày';
  if (m1 && !m2) return `${m1[3]}/${m1[2]}`;
  if (!m1 && m2) return `${m2[3]}/${m2[2]}`;
  if (m1[1] === m2[1] && m1[2] === m2[2]) return `${m1[3]}\u2013${m2[3]}/${m2[2]}`;
  return `${m1[3]}/${m1[2]}\u2013${m2[3]}/${m2[2]}`;
}

export function normalizeDetailedSupplierCcSemicolon(rawCc, primaryTo = '') {
  return normalizeSupplierCcText(rawCc, primaryTo);
}

export function buildCleanDetailedSupplierSwitchPatch(supplier = null, emailInfo = null) {
  const base = {
    selectedSupplier: null,
    supplierId: '',
    supplierCode: '',
    supplierName: '',
    destination: '',
    facilityId: '',
    tempSupplierName: '',
    roomOptions: [],
    catalogProducts: [],
    availableVouchers: [],
    selectedVouchers: [],
    voucherPickerOpen: false,
    verifiedSupplierEmail: '',
    verifiedSupplierCc: [],
    emailStatusLabel: '',
    bookingEmail: '',
    bookingCcText: ''
  };
  if (!supplier || typeof supplier !== 'object') return base;
  const info = emailInfo || extractVerifiedSupplierEmails(supplier);
  const verifiedTo = info?.verified ? String(info.to || '').trim().toLowerCase() : '';
  const verifiedCcList = info?.verified && Array.isArray(info.ccList) ? info.ccList : [];
  const ccStr = verifiedTo ? normalizeDetailedSupplierCcSemicolon(verifiedCcList, verifiedTo) : '';
  const statusLabel = info?.statusLabel || getSupplierEmailStatusBadgeLabel(supplier) || '';
  return {
    ...base,
    selectedSupplier: supplier,
    supplierId: String(supplier.supplierId || supplier.id || supplier.supplierCode || supplier.code || '').trim(),
    supplierCode: String(supplier.supplierCode || supplier.code || '').trim().toUpperCase(),
    supplierName: String(supplier.name || supplier.supplierName || '').trim(),
    destination: String(
      supplier.region
      || supplier.province
      || supplier.location
      || supplier.destination
      || supplier.city
      || supplier.area
      || ''
    ).trim(),
    facilityId: String(supplier.catalogHotelId || supplier.facilityId || supplier.hotelId || '').trim(),
    catalogProducts: Array.isArray(supplier.catalogProducts)
      ? supplier.catalogProducts.filter((p) => p && p.isDeleted !== true)
      : [],
    verifiedSupplierEmail: verifiedTo,
    verifiedSupplierCc: ccStr ? ccStr.split('; ') : [],
    emailStatusLabel: verifiedTo ? (statusLabel || 'Đã xác minh') : statusLabel,
    bookingEmail: verifiedTo,
    bookingCcText: ccStr
  };
}

export function canOpenDetailedOrderQrUi(order = {}, { allowOverRemaining = false } = {}) {
  if (!order || typeof order !== 'object') {
    return { ok: false, allowed: false, error: 'ORDER_REQUIRED', message: 'Thiếu thông tin đơn hàng để tạo QR.' };
  }
  const orderCode = String(order.orderCode || '').trim();
  if (!orderCode) {
    return { ok: false, allowed: false, error: 'ORDER_CODE_REQUIRED', message: 'Đơn hàng chưa có mã để tạo QR.' };
  }
  const pricingStatus = String(order.pricingStatus || '').trim().toUpperCase();
  const totalRec = Math.max(0, Math.round(Number(order.totalReceivable ?? order.totalSell ?? 0) || 0));
  if (pricingStatus === 'PENDING_PRICE' || totalRec <= 0) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_PENDING_PRICE',
      message: 'Đơn hàng đang thiếu giá bán hoặc tổng phải thu bằng 0đ, chưa thể tạo QR thanh toán.'
    };
  }
  const actualRec = Math.max(0, Math.round(Number(order.actualReceived ?? 0) || 0));
  const hasExplicitRem = order.remainingReceivable !== null && order.remainingReceivable !== undefined && String(order.remainingReceivable).trim() !== '';
  const remaining = hasExplicitRem
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, totalRec - actualRec);
  if (!allowOverRemaining && remaining <= 0) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_ALREADY_PAID',
      message: 'Đơn hàng đã thu đủ (còn phải thu 0đ), không tạo thêm mã QR.'
    };
  }
  return { ok: true, allowed: true, error: '', message: '', remainingReceivable: remaining, totalReceivable: totalRec };
}

function parseCcEmails(raw, primaryTo = '') {
  const normalized = normalizeDetailedSupplierCcSemicolon(raw, primaryTo);
  return normalized ? normalized.split('; ') : [];
}

function createLockSvg(doc) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('data-lock-icon', 'true');
  svg.setAttribute('class', 'ops-do-lock-icon');
  const rect = doc.createElementNS(ns, 'rect');
  rect.setAttribute('x', '3');
  rect.setAttribute('y', '7');
  rect.setAttribute('width', '10');
  rect.setAttribute('height', '7');
  rect.setAttribute('rx', '1.5');
  const path = doc.createElementNS(ns, 'path');
  path.setAttribute('d', 'M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2');
  svg.append(rect, path);
  return svg;
}

function setRequiredLabel(doc, el, text, required = false) {
  el.textContent = '';
  el.appendChild(doc.createTextNode(text));
  if (required) {
    const star = doc.createElement('span');
    star.className = 'ops-req-star';
    star.setAttribute('aria-hidden', 'true');
    star.textContent = ' *';
    el.appendChild(star);
  }
}

function createChevronDownSvg(doc) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = doc.createElementNS(ns, 'polyline');
  p.setAttribute('points', '6 9 12 15 18 9');
  svg.appendChild(p);
  return svg;
}

function ensureDetailedV10Styles(doc) {
  if (!doc || !doc.head) return;
  if (!doc.head.querySelector('link[data-tt-ops-css="ops-quick-v9"]') && !doc.head.querySelector('link[href="./assets/ops-quick-v9.css"]')) {
    const linkV9 = doc.createElement('link');
    linkV9.rel = 'stylesheet';
    linkV9.href = './assets/ops-quick-v9.css';
    linkV9.setAttribute('data-tt-ops-css', 'ops-quick-v9');
    doc.head.appendChild(linkV9);
  }
  if (doc.head.querySelector('style[data-tt-ops-inline-style="ops-detailed-v10"]')) return;
  const st = doc.createElement('style');
  st.setAttribute('data-tt-ops-inline-style', 'ops-detailed-v10');
  st.textContent = [
    '.ops-do-wrap .ops-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
    '.ops-req-star{color:#C81E4B;font-weight:700}',
    '.ops-do-header-right{display:inline-flex;align-items:center;gap:6px;flex-wrap:nowrap;justify-content:flex-end;flex-shrink:0}',
    '.ops-do-req-legend{font-size:12px;color:#64748B;font-weight:500;white-space:nowrap}',
    '.ops-do-order-name-req-wrap{display:none;align-items:center;gap:8px;white-space:nowrap}',
    '.ops-do-v10-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:center;gap:4px;background:#ECEAE4;padding:4px;border-radius:12px}',
    '.ops-do-v10-tab{border:0;background:transparent;color:#475569;font-size:13.5px;font-weight:700;padding:8px 12px;border-radius:9px;cursor:pointer;white-space:nowrap;min-height:38px}',
    '.ops-do-v10-tab.is-active{background:#0F5E4D;color:#FFFFFF;box-shadow:0 1px 3px rgba(15,94,77,.22)}',
    '.ops-do-v10-code-row{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-width:0;width:100%}',
    '.ops-do-code-pill{display:flex;align-items:center;gap:6px;flex:1 1 130px;min-width:0}',
    '.ops-do-code-pill .ops-field{flex:1 1 auto;min-width:0;margin:0}',
    '.ops-do-meta-card{display:flex;flex-direction:column;gap:6px;padding:9px 11px}',
    '.ops-do-date-pill{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;background:#F3F4F6;border:1px solid #E5E7EB;color:#1F2937;font-size:12.5px;font-weight:700;white-space:nowrap;flex-shrink:0}',
    '.ops-do-booking-date-row{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:#1F2937}',
    '.ops-do-booking-date-val{display:inline-flex;align-items:center;gap:4px;color:#111827;font-weight:800}',
    '.ops-do-lock-icon{color:#475569;flex-shrink:0}',
    '.ops-do-guest-pax-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;align-items:end}',
    '.ops-do-stepper{display:flex;align-items:center;border:1px solid #D1D5DB;border-radius:10px;background:#FFFFFF;overflow:hidden;min-height:38px}',
    '.ops-do-step-btn{border:0;background:#F9FAFB;color:#374151;width:30px;min-height:36px;font-size:15px;font-weight:700;cursor:pointer;flex:0 0 auto;padding:0}',
    '.ops-do-step-btn:hover{background:#F3F4F6}',
    '.ops-do-stepper input{border:0!important;box-shadow:none!important;text-align:center;width:100%;min-width:0;padding:4px 2px!important;min-height:36px;height:36px!important;font-weight:700;background:transparent}',
    '.ops-do-age-slots-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:6px}',
    '.ops-do-add-svc-wrap{display:flex;flex-direction:column;gap:10px;width:100%}',
    '.ops-do-add-svc-btn{width:100%;border:1px solid #134E3A;background:#134E3A;color:#FFFFFF;padding:11px 16px;border-radius:10px;font-weight:700;font-size:14px;cursor:pointer;text-align:center}',
    '.ops-do-add-svc-btn:hover:not(:disabled){background:#0E3B2C;border-color:#0E3B2C}',
    '.ops-do-svc-picker{background:#FFFFFF;border:1px solid #D1D5DB;border-radius:14px;padding:14px 16px;box-shadow:0 8px 24px rgba(15,23,42,.08);display:flex;flex-direction:column;gap:12px}',
    '.ops-do-svc-picker-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.ops-do-svc-picker-groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}',
    '.ops-do-svc-picker-group-lbl{font-size:11.5px;font-weight:800;color:#64748B;letter-spacing:.04em;text-transform:uppercase;margin:0 0 6px}',
    '.ops-do-svc-picker-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}',
    '.ops-do-svc-picker-opt{display:flex;align-items:center;justify-content:space-between;gap:6px;border:1px solid #E2E8F0;background:#F8FAFC;color:#0F172A;font-size:13px;font-weight:700;padding:9px 11px;border-radius:10px;cursor:pointer;text-align:left}',
    '.ops-do-svc-picker-opt:hover{border-color:#0F766E;background:#ECFDF5;color:#0F5132}',
    '.ops-do-svc-card[data-requires-catalog-supplier="true"] .ops-sup-picker-temp{display:none!important}',
    '.ops-sup-input-wrap{position:relative;display:flex;align-items:center;width:100%}',
    '.ops-sup-input-wrap>input{width:100%;padding-right:34px}',
    '.ops-sup-clear-btn{position:absolute;right:8px;top:50%;transform:translateY(-50%);width:24px;height:24px;border:0;border-radius:999px;background:#E5E7EB;color:#374151;font-size:15px;font-weight:700;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;z-index:2}',
    '.ops-sup-clear-btn:hover{background:#D1D5DB;color:#111827}',
    '.ops-sup-clear-btn[hidden]{display:none!important}',
    '.ops-do-svc-meta-grid{display:flex;flex-direction:column;gap:10px;width:100%;min-width:0}',
    '.ops-do-m09-sup-group{display:flex!important;flex-direction:column!important;gap:10px!important;width:100%}',
    '.ops-do-type-code-row{display:grid;grid-template-columns:minmax(0,60fr) minmax(0,40fr);gap:10px;align-items:start}',
    '.ops-do-supplier-full-row{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}',
    '.ops-do-room-calc-pill{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-radius:10px;background:#ECF7F2;border:1px solid #CDE8DD;color:#0F5E4D;font-size:13px;font-weight:700}',
    '.ops-do-bed-single-row{display:grid;grid-template-columns:minmax(0,.72fr) minmax(0,.78fr) minmax(0,1fr) minmax(0,1.24fr);gap:6px;align-items:end;width:100%;min-width:0}',
    '.ops-do-bed-single-row .ops-input,.ops-do-bed-single-row .ops-select{min-width:0;width:100%;padding-left:6px;padding-right:6px}',
    '.ops-do-bed-single-row [data-field="roomQty"],.ops-do-bed-single-row [data-room-line-nights="true"]{text-align:center}',
    '.ops-room-nights-input{background:#EDF8F2!important;border-color:#9AD7B8!important;color:#0F5132!important;font-weight:800!important;text-align:center}',
    '.ops-room-nights-input:focus{background:#E6F6EE!important;border-color:#0F766E!important;box-shadow:0 0 0 3px rgba(15,118,110,.14)!important}',
    '.ops-do-room-table-head,.ops-do-room-total-col,.ops-do-room-del-col{display:none}',
    '.ops-do-bed-multi-total{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.ops-do-svc-badges{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}',
    '.ops-do-nights-pill{font-size:12px;font-weight:700;color:#0F5132;background:#E6F4EC;padding:2px 10px;border-radius:999px}',
    '.ops-do-svc-type-pill{font-size:15px;font-weight:800;color:#0F3D2E;background:transparent;padding:0;border-radius:0}',
    '.ops-do-inline-action-bar{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;margin-top:6px}',
    '.ops-do-inline-action-left{display:inline-flex;align-items:center;gap:16px;flex-wrap:wrap}',
    '.ops-do-inline-action-bar .ops-room-mode-btn{background:transparent;border:0;color:#A3164B;padding:2px 0;font-size:13px;font-weight:700;cursor:pointer}',
    '.ops-do-inline-action-bar .ops-room-mode-btn:hover{text-decoration:underline}',
    '.ops-do-rooms-total-inline{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;color:#52606D;white-space:nowrap}',
    '.ops-do-rooms-total-inline strong{font-size:16px;font-weight:800;color:#0F5132;font-variant-numeric:tabular-nums}',
    '.ops-do-email-inline-bar{margin-top:8px;padding-top:12px;border-top:1px solid #ECE7DF;display:flex;flex-direction:column;gap:8px}',
    '.ops-do-email-head-row{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.ops-do-email-title-group{display:inline-flex;align-items:center;gap:8px;min-width:0;flex-wrap:nowrap}',
    '.ops-do-email-title-desktop{display:none;font-size:13px;font-weight:800;color:#0F3D2E;white-space:nowrap}',
    '.ops-do-email-title-mobile{display:inline;font-size:16px;font-weight:800;color:#0F3D2E;white-space:nowrap}',
    '.ops-do-email-tag{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:600;line-height:1.3;white-space:nowrap;flex-shrink:0;background:#F1F5F9;color:#64748B;border:1px solid #E2E8F0}',
    '.ops-do-email-tag.is-verified{background:#E6F4EC;color:#0F5E4D;border-color:#C5E2D2}',
    '.ops-do-email-tag.is-manual{background:#FEF3C7;color:#B45309;border-color:#FDE68A}',
    '.ops-do-email-tag[hidden]{display:none!important}',
    '.ops-do-email-fields-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0}',
    '.ops-do-email-field{display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.ops-do-email-urgent-lbl{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:#A3164B;cursor:pointer;white-space:nowrap;user-select:none}',
    '.ops-do-email-urgent-lbl input{accent-color:#A3164B;width:15px;height:15px;margin:0}',
    '.ops-do-svc-collapsed-bar{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;align-items:center}',
    '.ops-do-svc-collapsed-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
    '.ops-do-svc-collapsed-cell{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.ops-do-svc-collapsed-lbl{font-size:11.5px;color:#64748B;font-weight:500}',
    '.ops-do-svc-collapsed-val{font-size:13px;color:#0F172A;font-weight:600;overflow-wrap:anywhere}',
    '.ops-do-expand-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid #D6CEC4;background:#FAF8F5;color:#1E293B;font-size:13px;font-weight:700;padding:7px 14px;border-radius:10px;cursor:pointer;white-space:nowrap}',
    '.ops-do-expand-btn:hover{background:#F1ECE4;border-color:#B8AFA4}',
    '.ops-do-utility-row{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}',
    '.ops-do-util-head{display:flex;align-items:center;justify-content:space-between;gap:10px}',
    '.ops-do-util-title{font-size:14px;font-weight:800;color:#0F3D2E}',
    '.ops-do-sched-list{display:flex;flex-direction:column;gap:8px;margin-top:8px}',
    '.ops-do-sched-head-cols{display:none}',
    '.ops-do-sched-row{display:grid;grid-template-columns:56px minmax(105px,1fr) minmax(105px,1fr) minmax(0,1.25fr) 30px;gap:6px;align-items:center}',
    '.ops-do-sched-badge{font-size:12px;font-weight:700;color:#164637;background:#E8F3EC;border:1px solid #C5DDD0;border-radius:8px;padding:6px 6px;text-align:center;white-space:nowrap}',
    '.ops-do-sched-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:8px 10px;border-radius:10px;background:#F3F8F5;border:1px solid #C5DDD0;font-size:12px}',
    '.ops-do-sched-summary-item{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.ops-do-sched-summary-item span{color:#475569;font-size:11.5px;font-weight:600}',
    '.ops-do-sched-summary-item strong{color:#164637;font-size:13px;font-weight:800;font-variant-numeric:tabular-nums}',
    '.ops-do-sched-summary-item.is-over strong{color:#C81E4E}',
    '.ops-do-sched-warning{background:#FEF2F2;border:1px solid #FECACA;color:#B91C1C;border-radius:10px;padding:8px 10px;font-size:12.5px;font-weight:700}',
    '.ops-do-sched-warning[hidden]{display:none!important}',
    '.ops-do-voucher-panel{background:#F8FAFC;border:1px solid #CBD5E1;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;margin-top:8px}',
    '.ops-do-voucher-item{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid #E2E8F0;border-radius:9px;background:#FFFFFF;cursor:pointer}',
    '.ops-do-voucher-item.is-selected{border-color:#0F766E;background:#ECFDF5}',
    '.ops-do-voucher-summary{background:#FDF2F8;border:1px solid #FBCFE8;border-radius:9px;padding:8px 10px;font-size:12.5px;color:#831843;font-weight:700}',
    '.ops-do-commission-banner{background:#FFFBEB;border:1px solid #F59E0B;color:#92400E;border-radius:10px;padding:9px 12px;font-size:12.5px;font-weight:700}',
    '.ops-do-profit-box{background:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;padding:10px 12px;margin-top:4px}',
    '.ops-do-sum-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.ops-do-sum-toggle{display:none}',
    '.ops-do-sum-divider{border:0;border-top:1px solid #EFE4E8;margin:4px 0}',
    '.ops-do-bottom-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 2px}',
    '.ops-do-prod-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}',
    '.ops-do-prod-chip{border:1px solid #CBD5E1;background:#F8FAFC;color:#0F172A;font-size:12px;font-weight:600;padding:5px 9px;border-radius:8px;cursor:pointer}',
    '.ops-do-prod-chip:hover{border-color:#7A1638;background:#FBF0F4;color:#7A1638}',
    '.ops-do-mobile-bar-acts{display:inline-flex;align-items:center;gap:8px}',
    '.ops-do-email-mobile-act-row{display:flex;justify-content:flex-end;margin-top:4px}',
    '.ops-do-email-mobile-btn{background:#FDF2F6;border:1px solid #E5B4C5;color:#9B1C41;border-radius:10px;padding:7px 18px;font-size:13.5px;font-weight:700;min-height:36px}',
    '.ops-do-email-mobile-btn:hover:not(:disabled){background:#FCE7F0;border-color:#D68FA9}',
    '.ops-do-email-mobile-btn:disabled{opacity:.55;cursor:not-allowed}',
    '.ops-do-remaining-qr-box{background:#E8F6EE;border:1px solid #B7E4CC;border-radius:12px;padding:10px 12px;margin:4px 0;align-items:center;justify-content:space-between;gap:10px}',
    '.ops-do-remaining-qr-left{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.ops-do-inline-qr-trigger{background:#1B4D3E;border:1px solid #1B4D3E;color:#FFFFFF;border-radius:10px;padding:7px 16px;font-size:13.5px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0}',
    '.ops-do-inline-qr-trigger:hover:not(:disabled){background:#133A2E;border-color:#133A2E}',
    '.ops-do-inline-qr-trigger:disabled{opacity:.55;cursor:not-allowed}',
    '.ops-do-inline-qr-slot{margin:8px 0 4px}',
    '@media (max-width:1023px){.ops-do-grid{grid-template-columns:minmax(0,1fr)}.ops-do-svc-picker-groups{grid-template-columns:1fr}.ops-do-sum-toggle{display:inline-flex}.ops-do-sum-details.is-mobile-collapsed{display:none}.ops-do-rooms-total-inline{width:100%;padding-top:4px}.ops-do-sched-row{grid-template-columns:repeat(2,minmax(0,1fr))}.ops-do-svc-head-acts [data-action="toggle-service-email"]{display:none!important}}'
  ].join('\n');
  doc.head.appendChild(st);
}

function ensureDetailedDesktopT30Styles(doc) {
  if (!doc || !doc.head) return;
  if (doc.head.querySelector('style[data-tt-ops-inline-style="ops-detailed-desktop-t30"]')) return;
  const st = doc.createElement('style');
  st.setAttribute('data-tt-ops-inline-style', 'ops-detailed-desktop-t30');
  st.textContent = [
    '[data-existing-feedback="true"][hidden],[data-quote-lookup-box="true"][hidden],[data-saved-success="true"][hidden],.ops-do-svc-metric-bridge[hidden],[data-customer-picker][hidden]{display:none!important}',
    '.ops-do-topbar{display:flex;flex-direction:column;align-items:stretch;gap:6px;margin-bottom:6px}',
    '.ops-do-header-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 8px;width:100%}',
    '.ops-do-header-left{display:flex;flex-direction:row;align-items:center;flex-wrap:nowrap;gap:8px;min-width:0}',
    '.ops-do-topbar .ops-do-title{white-space:nowrap;font-size:19px;line-height:1.2;margin:0}',
    '.ops-do-controls-bar{display:flex;flex-direction:column;gap:6px;margin-bottom:6px;width:100%}',
    '.ops-do-topbar .ops-do-internal-code-card{background:transparent;border:0;box-shadow:none;padding:0;margin:0;width:100%}',
    '.ops-do-topbar .ops-do-internal-code-card>[data-existing-order-box="true"]{background:transparent;border:0;padding:0;gap:6px}',
    '.ops-do-topbar [data-action="lookup-unified-code"]{margin-top:0!important;height:38px!important;padding:0 12px;border-radius:10px;background:#A91D3A;border-color:#A91D3A;color:#FFFFFF;font-size:12.5px;font-weight:700;white-space:nowrap;flex-shrink:0}',
    '.ops-do-topbar [data-attach-later-label="true"]{width:auto!important;min-height:36px!important;font-size:12px;color:#1F2937;white-space:nowrap;flex-shrink:0}',
    '.ops-do-guest-desktop-row{display:flex;flex-direction:column;gap:6px}',
    '.ops-do-guest-row1{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}',
    '.ops-do-guest-row1 [data-guest-rep-field="true"]{grid-column:1 / -1}',
    '.ops-do-guest-row2{display:flex;flex-direction:column;gap:6px}',
    '.ops-do-order-name-field{width:100%;min-width:0;order:-1}',
    '.ops-do-guest-title{display:block!important;font-size:15px;font-weight:800;color:#0F3D2E}',
    '.ops-do-guest-card:not(.is-collapsed) .ops-do-guest-summary-line{display:none}',
    '.ops-do-guest-card [data-action="toggle-guest-edit"]{display:none}',
    '.ops-do-guest-editor{margin-top:4px;padding-top:0;border-top:0;gap:6px}',
    '.ops-do-svc-pax-inline,.ops-do-svc-more-wrap,.ops-do-sc-empty-bar{display:none}',
    '.ops-do-svc-more-menu{position:absolute;top:calc(100% + 4px);right:0;z-index:80;min-width:168px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;box-shadow:0 10px 26px rgba(15,23,42,.14);padding:5px;display:flex;flex-direction:column;gap:2px}',
    '.ops-do-svc-more-menu[hidden]{display:none!important}',
    '.ops-do-svc-more-item{border:0;background:transparent;color:#0F172A;font-size:12.5px;font-weight:700;padding:7px 10px;border-radius:7px;text-align:left;cursor:pointer;white-space:nowrap}',
    '.ops-do-svc-more-item:hover{background:#F8FAFC;color:#A3164B}',
    '.ops-do-svc-more-item.is-danger{color:#B91C1C}',
    '.ops-do-svc-more-item.is-danger:hover{background:#FEF2F2}',
    '.ops-do-order-name-req{display:none}',
    '.ops-do-v64-comm-card{display:flex;flex-direction:column;gap:8px}',
    '@media (max-width:1023.98px){.ops-do-wrap,.ops-detailed-wrap,.ops-do-grid,.ops-do-main{gap:8px}.ops-do-card,.ops-do-summary-card{padding:9px 11px}}',
    '.ops-do-v64-email-col,.ops-do-v64-sup-note-col,.ops-do-v64-int-note-col{display:flex;flex-direction:column;gap:6px;min-width:0}',
    '.ops-do-v64-comm-card .ops-do-email-inline-bar{margin-top:0;padding-top:0;border-top:0}',
    '.ops-do-v64-int-note-col{background:transparent;border:0;padding:0;box-shadow:none}',
    '.ops-do-sched-footer-btn{display:none}',
    '@media (min-width:1024px){',
    '.ops-view-host.is-wide-order-form,.ops-view-host:has(.ops-detailed-wrap),.ops-view-host:has(.ops-do-wrap){max-width:1360px!important}',
    '.ops-do-wrap,.ops-detailed-wrap{max-width:1340px!important;width:100%;gap:6px}',
    '.ops-do-topbar{gap:4px}',
    '.ops-do-topbar .ops-eyebrow,.ops-do-topbar .ops-do-quick-btn{display:none!important}',
    '.ops-do-topbar .ops-do-title{font-size:22px;line-height:1.2;margin:0;white-space:nowrap;color:#134E3A;font-weight:800}',
    '.ops-do-controls-bar{flex-direction:row;align-items:center;justify-content:space-between;gap:12px;padding:5px 12px}',
    '.ops-do-topbar .ops-do-v10-tabs{min-width:290px;flex:0 0 auto;padding:2px;border-radius:10px;gap:6px;background:transparent}',
    '.ops-do-topbar .ops-do-v10-tab{padding:4px 14px;font-size:13px;min-height:32px;border-radius:9px;border:1px solid #DCDAD4;background:#FFFFFF;color:#1F2937}',
    '.ops-do-topbar .ops-do-v10-tab.is-active{background:#134E3A;border-color:#134E3A;color:#FFFFFF}',
    '.ops-do-topbar .ops-do-internal-code-card{flex:1 1 auto;width:auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px 10px}',
    '.ops-do-topbar .ops-do-internal-code-card>[data-existing-order-box="true"]{display:contents}',
    '.ops-do-topbar .ops-do-v10-code-row{width:auto;flex:1 1 auto;justify-content:flex-end;gap:8px}',
    '.ops-do-topbar .ops-do-code-pill{flex:1 1 210px;max-width:340px}',
    '.ops-do-topbar .ops-do-code-pill .ops-input{height:34px;min-height:34px;padding:4px 10px;font-size:13px;border-radius:9px}',
    '.ops-do-topbar [data-action="lookup-unified-code"]{height:34px!important;padding:0 16px;border-radius:9px;background:#9B1D3D;border-color:#9B1D3D}',
    '.ops-do-topbar [data-existing-feedback="true"],.ops-do-topbar [data-saved-success="true"],.ops-do-topbar [data-quote-lookup-box="true"]{flex:1 0 100%;width:100%;margin-top:4px!important}',
    '.ops-do-grid{grid-template-columns:minmax(0,1fr);gap:6px;align-items:stretch}',
    '.ops-do-main{gap:6px}',
    '.ops-do-card{padding:8px 14px;border-radius:14px;border-color:#E5DFD7;box-shadow:0 1px 2px rgba(15,23,42,.03)}',
    '.ops-do-sec-head{display:none}',
    '.ops-do-card .ops-field{margin:0;gap:0}',
    '.ops-do-card .ops-label{font-size:11.5px;font-weight:600;color:#475569;margin:0 0 3px;line-height:1.25}',
    '.ops-do-card .ops-input,.ops-do-card .ops-select{height:34px;min-height:34px;padding:4px 10px;font-size:13px;border-radius:9px;border-color:#DDD7CE;background:#F5F2EE}',
    '.ops-do-card .ops-input:focus,.ops-do-card .ops-select:focus{background:#FFFFFF}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-card{display:grid!important;grid-template-columns:minmax(96px,.88fr) minmax(126px,1.2fr) minmax(136px,1.32fr) minmax(104px,.96fr) minmax(130px,1.22fr) minmax(114px,.92fr) minmax(114px,.92fr) minmax(114px,.92fr);column-gap:10px;row-gap:6px;align-items:end}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-card>.ops-do-guest-editor,.ops-do-wrap.ops-detailed-wrap .ops-do-guest-pax-wrap,.ops-do-wrap.ops-detailed-wrap [data-guest-pax-section="true"],.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row,.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row>.ops-do-guest-row1,.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row>.ops-do-guest-row2,.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row .ops-do-guest-pax-row{display:contents!important}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-order-name-field{grid-column:1 / -1;grid-row:1;order:0;display:grid!important;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:14px;padding:4px 0;border-bottom:1px solid #ECEAE4}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-order-name-field .ops-label{margin:0;font-size:13px;font-weight:700;color:#475569;white-space:nowrap}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-order-name-req-wrap{display:inline-flex;align-items:center;gap:8px;white-space:nowrap}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-order-name-req{display:inline-flex;font-size:12px;font-weight:700;color:#9B1D3D;white-space:nowrap}',
    '.ops-do-help-btn-mobile{display:none!important}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-summary-row{grid-column:1 / -1;grid-row:2;gap:10px;align-items:center;margin:0}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-title{color:#134E3A;font-size:15.5px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-card [data-action="quick-create-customer"]{color:#9B1D3D;font-size:13px;font-weight:700;padding:2px 4px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-row1 [data-guest-rep-field="true"]{grid-column:auto}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row .ops-do-stepper{min-width:112px;min-height:34px;height:34px;border-color:#D1D5DB;background:#FFFFFF;border-radius:9px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row .ops-do-step-btn{display:inline-flex!important;align-items:center;justify-content:center;width:32px;min-width:32px;min-height:32px;height:32px;font-size:16px;font-weight:700;padding:0}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row .ops-do-stepper input{min-width:36px;min-height:32px;height:32px!important;font-size:14px;font-weight:700;-moz-appearance:textfield}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row .ops-do-stepper input::-webkit-inner-spin-button,.ops-do-wrap.ops-detailed-wrap .ops-do-guest-desktop-row .ops-do-stepper input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-age-slots-grid,.ops-do-wrap.ops-detailed-wrap [data-retail-create-panel="true"],.ops-do-wrap.ops-detailed-wrap [data-partner-create-panel="true"]{grid-column:1 / -1}',
    '.ops-do-age-slots-grid{grid-template-columns:repeat(4,minmax(0,1fr))}',
    '.ops-do-svc-card{gap:6px}',
    '.ops-do-svc-head{align-items:center;gap:10px}',
    '.ops-do-svc-head-left{flex-direction:row!important;align-items:center;gap:10px;flex-wrap:wrap}',
    '.ops-do-svc-card.is-expanded .ops-do-svc-title-btn{display:none}',
    '.ops-do-svc-pax-inline{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;color:#64748B;white-space:nowrap}',
    '.ops-do-svc-head-acts [data-action="toggle-service-pax"],.ops-do-svc-head-acts [data-action="toggle-service-email"]{background:transparent;border:0;color:#9B1D3D;padding:2px 8px;font-size:13px;font-weight:700}',
    '.ops-do-svc-head-acts [data-action="toggle-service-pax"]:hover,.ops-do-svc-head-acts [data-action="toggle-service-email"]:hover{background:#FDF2F6}',
    '.ops-do-svc-head-acts [data-action="toggle-service-edit"],.ops-do-svc-head-acts [data-action="remove-service"]{display:none}',
    '.ops-do-svc-more-wrap{display:inline-flex;position:relative}',
    '.ops-do-svc-more-btn{border:0;background:transparent;color:#475569;font-size:16px;font-weight:800;line-height:1;padding:2px 8px;border-radius:8px;cursor:pointer;letter-spacing:.08em}',
    '.ops-do-svc-more-btn:hover{background:#F1F5F9;color:#0F172A}',
    '.ops-do-svc-editor{margin-top:0;padding-top:0;border-top:0;display:flex;flex-direction:column;gap:6px}',
    '.ops-do-svc-meta-grid{display:grid;grid-template-columns:minmax(122px,.88fr) minmax(240px,2.35fr) minmax(210px,1.65fr) minmax(130px,1.05fr);grid-template-areas:"type supplier dates code";gap:10px;align-items:start}',
    '.ops-do-svc-meta-grid>.ops-do-m09-sup-group,.ops-do-svc-meta-grid .ops-do-type-code-row,.ops-do-svc-meta-grid .ops-do-supplier-full-row,.ops-do-svc-meta-grid>.ops-do-date-pax-row{display:contents!important}',
    '.ops-do-svc-meta-grid .ops-do-svc-type-field{grid-area:type}',
    '.ops-do-svc-meta-grid .ops-do-sup-field{grid-area:supplier}',
    '.ops-do-svc-meta-grid .ops-do-date-field{grid-area:dates}',
    '.ops-do-svc-meta-grid .ops-do-code-field{grid-area:code}',
    '.ops-do-svc-card:not(.is-pax-override-open) .ops-do-pax-grid{display:none}',
    '.ops-do-svc-card.is-pax-override-open .ops-do-pax-grid{grid-column:1 / -1;max-width:420px;margin-top:4px}',
    '.ops-do-svc-card .ops-sup-picker-meta{font-size:11px;margin-top:2px;line-height:1.25}',
    '.ops-do-svc-card .tt-drp-trigger{min-height:34px;height:34px;padding:4px 10px;font-size:13px;border-radius:9px;background:#F5F2EE;border-color:#DDD7CE}',
    '.ops-do-rooms-subsec>.ops-do-subsec-head{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0}',
    '.ops-do-room-table-head{display:grid;grid-template-columns:minmax(185px,2.25fr) 70px 70px minmax(92px,.95fr) minmax(112px,1.15fr) minmax(105px,1.05fr) minmax(105px,1.05fr) minmax(98px,.95fr) 28px;column-gap:8px;align-items:center;padding:4px 10px;background:#F4F3EF;border-radius:8px;font-size:12px;font-weight:700;color:#475569}',
    '.ops-do-room-table-head .is-right{text-align:right}',
    '.ops-do-room-row{background:transparent;border:0;padding:0;border-radius:0;gap:4px}',
    '.ops-do-room-row+.ops-do-room-row{padding-top:4px}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row{display:grid;grid-template-columns:minmax(185px,2.25fr) 70px 70px minmax(92px,.95fr) minmax(112px,1.15fr) minmax(105px,1.05fr) minmax(105px,1.05fr) minmax(98px,.95fr) 28px;column-gap:8px;row-gap:4px;align-items:center}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row>.ops-do-room-top,.ops-do-room-row.is-hotel-row.is-single-bed-row>[data-bed-config-table="true"],.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-bed-rows-host,.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-bed-single-row,.ops-do-room-row.is-hotel-row.is-single-bed-row>.ops-do-price-grid{display:contents!important}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-label{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-name-field{grid-column:1}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-qty-col{grid-column:2}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-nights-col{grid-column:3}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-bed-type-col{grid-column:4}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-extrabed-col{grid-column:5}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-sell-col{grid-column:6}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-net-col{grid-column:7}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-total-col{display:flex;grid-column:8;justify-content:flex-end;align-items:center;font-size:14px;font-weight:800;color:#0F172A;white-space:nowrap;font-variant-numeric:tabular-nums}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-del-col{display:inline-flex;grid-column:9;align-items:center;justify-content:center;width:28px;height:32px;border:0;background:transparent;color:#64748B;font-size:16px;font-weight:700;border-radius:7px;cursor:pointer;padding:0}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-del-col:hover:not(:disabled){background:#FEF2F2;color:#B91C1C}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-del-col:disabled{opacity:.3;cursor:default}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-rm-del-foot{display:none!important}',
    '.ops-do-room-row.is-hotel-row.is-single-bed-row [data-room-price-note],.ops-do-room-row.is-hotel-row.is-single-bed-row [data-room-qty-error],.ops-do-room-row.is-hotel-row.is-single-bed-row [data-room-nights-error],.ops-do-room-row.is-hotel-row.is-single-bed-row [data-bed-configs-error],.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-inline-action-bar,.ops-do-room-row.is-hotel-row.is-single-bed-row .ops-do-room-calc-pill{grid-column:1 / -1}',
    '.ops-do-room-row.is-hotel-row .ops-do-room-calc-pill,.ops-do-room-row.is-hotel-row .ops-do-line-sub{display:none}',
    '.ops-do-rooms-total-inline{margin-left:auto;font-size:13px;color:#475569}',
    '.ops-do-rooms-total-inline strong{font-size:14.5px;color:#0F172A}',
    '.ops-do-add-svc-btn{min-height:34px;padding:6px 12px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-comm-card{display:grid;grid-template-columns:minmax(420px,1.9fr) minmax(240px,1fr) minmax(240px,1fr);gap:10px;align-items:stretch;padding:6px 12px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-comm-card.is-no-primary-email{grid-template-columns:minmax(0,1fr)}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-email-col .ops-do-email-inline-bar,.ops-do-email-inline-bar{flex-direction:column!important;align-items:stretch!important;gap:6px;padding-top:0;margin-top:0}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-email-head-row{display:flex!important;align-items:center;justify-content:space-between;gap:8px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-email-title-desktop{display:inline-flex;align-items:center;font-size:14px;font-weight:800;color:#134E3A;order:0}',
    '.ops-do-email-title-mobile,.ops-do-email-to-sub{display:none}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-email-fields-grid{display:grid!important;grid-template-columns:minmax(0,1fr)!important;gap:6px;align-items:center;width:100%;order:0}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-email-field{display:grid!important;grid-template-columns:42px minmax(0,1fr);align-items:center;gap:8px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-email-field .ops-label{margin:0;white-space:nowrap;flex-shrink:0}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-email-urgent-lbl{flex-shrink:0;margin-left:auto;order:0;color:#9B1D3D}',
    '.ops-do-email-mobile-act-row{display:none!important}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-sup-note-col,.ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col{display:flex;flex-direction:column;gap:6px;min-width:0}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-sup-note-title,.ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col .ops-do-util-title{font-size:14px;font-weight:800;color:#134E3A;line-height:1.3}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col [data-action="toggle-internal-note"]{display:none}',
    '#tt-ops-root .ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col .ops-field[hidden],.ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col .ops-field[hidden]{display:flex!important;flex:1 1 auto}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col .ops-field>.ops-label{display:none}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-sup-note-col textarea,.ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col textarea{flex:1 1 auto;min-height:42px;height:42px;box-sizing:border-box;resize:vertical;border-radius:9px;padding:5px 10px;font-size:13px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-sup-note-col textarea{border:1px solid #EED4DC;background:#FDFBFC}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-v64-int-note-col textarea{border:1px solid #E2E5E9;background:#F9FAFB}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-sched-card.is-desktop-collapsed{display:none}',
    '.ops-do-svc-collapsed-bar{grid-template-columns:minmax(180px,1.5fr) minmax(0,3.2fr) auto;gap:16px}',
    '.ops-do-svc-collapsed-meta{grid-template-columns:minmax(140px,1.35fr) minmax(105px,1fr) minmax(82px,.75fr) minmax(110px,1fr);gap:12px;align-items:center}',
    '.ops-do-sc-empty-bar{display:none}',
    '[data-surcharges-section="true"]{border-top:1px solid #EEF2F4;padding-top:6px;margin-top:2px;gap:4px}',
    '[data-surcharges-section="true"] .ops-do-subsec-title{text-transform:none;letter-spacing:0;font-size:13.5px;font-weight:800;color:#0F172A}',
    '.ops-do-sc-head-left{display:inline-flex;align-items:center;gap:12px}',
    '.ops-do-sc-head-left [data-action="add-surcharge"]{background:transparent;border:0;color:#9B1D3D;padding:2px 0;font-size:12.5px;font-weight:700;cursor:pointer}',
    '.ops-do-sc-total-val{font-size:14px;font-weight:800;color:#0F5132}',
    '.ops-do-sc-row{display:grid;grid-template-columns:minmax(215px,2.3fr) 62px 62px minmax(96px,1fr) minmax(96px,1fr) 32px;column-gap:8px;row-gap:4px;align-items:end;background:transparent;border:0;padding:0}',
    '.ops-do-sc-row>.ops-do-room-top,.ops-do-sc-row>.ops-do-sc-grid{display:contents}',
    '.ops-do-sc-row .ops-do-room-name-field{order:1}',
    '.ops-do-sc-row .ops-do-sc-qty-f{order:2}',
    '.ops-do-sc-row .ops-do-sc-nights-f{order:3}',
    '.ops-do-sc-row .ops-do-sc-sell-f{order:4}',
    '.ops-do-sc-row .ops-do-sc-net-f{order:5}',
    '.ops-do-sc-row .ops-do-del-rm-btn{order:6;margin-top:0;width:32px;height:34px;border:1px solid #D8E0E8;background:#FFFFFF;color:#475569;border-radius:8px;font-size:15px}',
    '.ops-do-sc-row .ops-do-del-rm-btn:hover{background:#FEF2F2;border-color:#FECACA;color:#B91C1C}',
    '.ops-do-sc-row .ops-do-line-sub{display:none}',
    '.ops-do-utility-row{grid-template-columns:minmax(0,1fr);gap:6px}',
    '.ops-do-summary-col{position:static;gap:6px}',
    '.ops-do-summary-card{padding:6px 12px}',
    '.ops-do-summary-card .ops-do-sum-head,.ops-do-summary-card .ops-do-sum-divider{display:none}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card .ops-do-sum-rows{display:grid;grid-template-columns:minmax(115px,1fr) minmax(85px,.78fr) minmax(135px,1.15fr) minmax(125px,1.1fr) minmax(120px,1.05fr) minmax(150px,1.25fr) minmax(145px,1.15fr);gap:12px;align-items:center}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card .ops-do-sum-rows.is-no-payable{grid-template-columns:minmax(115px,1fr) minmax(85px,.78fr) minmax(135px,1.15fr) minmax(125px,1.1fr) minmax(150px,1.25fr) minmax(145px,1.15fr)}',
    '.ops-do-summary-card .ops-do-sum-details{display:contents}',
    '.ops-do-summary-card [data-summary-row="room-service-total"],.ops-do-summary-card [data-summary-row="initial-quick-receivable"][hidden],.ops-do-summary-card [data-summary-row="quoted-client-selling"][hidden],.ops-do-summary-card [data-summary-row="group-commission-cost"][hidden]{display:none}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card.is-zero-received [data-summary-row="actual-received"]{display:none}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card.is-zero-received [data-summary-row="remaining-receivable"] .ops-do-remaining-qr-left{display:none}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="services-total"]{order:1}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="surcharge-total"]{order:2}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="adjustment"]{order:3}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="total-receivable"]{order:4}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="total-payable"]{order:5}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="order-profit"]{order:6}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="remaining-receivable"]{order:7;background:transparent!important;border:0!important;padding:0!important;margin:0!important;align-items:stretch!important}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="remaining-receivable"] .ops-do-inline-qr-trigger{width:100%;min-height:38px;background:#134E3A;border-color:#134E3A;color:#FFFFFF;font-size:14px;font-weight:800;border-radius:10px;padding:6px 16px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card [data-summary-row="remaining-receivable"] .ops-do-inline-qr-trigger:hover:not(:disabled){background:#0E3B2C;border-color:#0E3B2C}',
    '.ops-do-summary-card .ops-do-sum-row{flex-direction:column;align-items:flex-start;justify-content:center;gap:2px;font-size:12px;min-width:0}',
    '.ops-do-summary-card .ops-do-sum-lbl{font-size:11.5px;color:#64748B;font-weight:600;white-space:nowrap}',
    '.ops-do-summary-card .ops-do-sum-val{font-size:16px;font-weight:800;color:#111827;text-align:left;font-variant-numeric:tabular-nums}',
    '.ops-do-summary-card [data-summary-row="total-receivable"] .ops-do-sum-val,.ops-do-summary-card [data-summary-row="remaining-receivable"] .ops-do-sum-val{color:#9B1D3D;font-size:16.5px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card .ops-do-profit-box{background:#E6F4EC!important;border:1px solid #C5E2D2!important;border-radius:10px!important;padding:6px 12px!important;margin:0!important;width:100%;box-sizing:border-box}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card .ops-do-profit-box .ops-do-sum-lbl{color:#475569;font-weight:600;font-size:11.5px}',
    '.ops-do-wrap.ops-detailed-wrap .ops-do-summary-card .ops-do-profit-box .ops-do-sum-val{color:#134E3A;font-size:16.5px}',
    '.ops-do-summary-card .ops-do-sum-discount-wrap{width:100%;max-width:120px;padding:1px 6px;height:28px;background:#F5F2EE;border-color:#DDD7CE}',
    '.ops-do-summary-card .ops-do-sum-discount-input{text-align:left;font-size:14px;font-weight:800}',
    '.ops-do-summary-card .ops-do-inline-qr-slot{grid-column:1 / -1;order:99;max-width:460px;width:100%}',
    '.ops-do-inline-qr-slot[hidden]{display:none!important}',
    '.ops-do-bottom-footer{padding:2px}',
    '.ops-do-act-row{display:inline-flex;flex-direction:row;align-items:center;gap:10px}',
    '.ops-do-sched-footer-btn{display:inline-flex;align-items:center;justify-content:center;width:auto;min-width:116px;min-height:34px;background:#FFFFFF;border:1px solid #D1D5DB;color:#111827;padding:6px 16px;border-radius:10px;font-size:13.5px;font-weight:700;cursor:pointer;order:0}',
    '.ops-do-sched-footer-btn:hover:not(:disabled){background:#F8FAFC;border-color:#94A3B8}',
    '.ops-do-sched-footer-btn.is-active{border-color:#134E3A;background:#E6F4EC;color:#134E3A}',
    '.ops-do-act-row .ops-do-save-btn{width:auto;min-width:120px;min-height:34px;background:#134E3A;border-color:#134E3A;color:#FFFFFF;padding:6px 20px;border-radius:10px;font-size:14px;font-weight:800;order:2}',
    '.ops-do-act-row .ops-do-save-btn:hover:not(:disabled){background:#0E3B2C;border-color:#0E3B2C}',
    '.ops-do-act-row .ops-do-cancel-btn{width:auto;min-width:92px;min-height:34px;background:#FFFFFF;border:1px solid #D1D5DB;color:#111827;padding:6px 18px;border-radius:10px;font-size:14px;font-weight:700;order:1}',
    '.ops-do-act-row .ops-do-cancel-btn:hover:not(:disabled){background:#F8FAFC;border-color:#94A3B8}',
    '.ops-do-save-hint{font-size:12.5px;color:#64748B;margin:0}',
    '}'
  ].join('\n');
  doc.head.appendChild(st);
}

function getVnTodayIso() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function formatIsoDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim().slice(0, 10));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function extractVnDateIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const direct = normalizeBookingDateIso(s);
  if (direct && /^\d{4}-\d{2}-\d{2}$/.test(s)) return direct;
  const ts = Date.parse(s);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts + 7 * 3600000).toISOString().slice(0, 10);
}

function normalizeBookingDateIso(raw) {
  const s = String(raw || '').trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const u = new Date(Date.UTC(y, mo - 1, d));
  if (u.getUTCFullYear() !== y || u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== d) return '';
  return s;
}

/** #4 Shared Tuoi be / Ngay sinh evaluation (raw string is never rewritten; ages recomputed vs check-in). */
function evaluateServiceChildAges(svc) {
  const kids = Math.max(0, Math.floor(Number(svc?.children) || 0));
  if (kids <= 0) return parseChildAgesAndBirthdates('', { expectedCount: 0 });
  const ci = String(svc?.checkIn || '').trim().slice(0, 10);
  return parseChildAgesAndBirthdates(String(svc?.childAgesText ?? ''), {
    expectedCount: kids,
    checkInDate: /^\d{4}-\d{2}-\d{2}$/.test(ci) ? ci : undefined
  });
}

function describeChildAgesResult(res) {
  if (!res || res.ok !== true) {
    return { isError: true, text: (res && res.errors && res.errors[0]) || 'Tuổi bé / Ngày sinh chưa hợp lệ.' };
  }
  if (res.empty || !res.childAgesPublic.length) {
    return { isError: false, text: '' };
  }
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(res.referenceDateIso || ''));
  const refTxt = p ? `${p[3]}/${p[2]}/${p[1]}` : '';
  return {
    isError: false,
    text: `Tuổi tính theo ngày nhận phòng${refTxt ? ` ${refTxt}` : ''}: ${res.childAgesPublic.join(', ')}`
  };
}

function buildRoomPriceKey(svc, rm) {
  const hotelKey = String(svc?.facilityId || svc?.supplierCode || svc?.supplierName || '').trim().toLowerCase();
  return `${hotelKey}|${String(rm?.roomName || '').trim().toLowerCase()}|${String(svc?.checkIn || '').trim()}|${String(svc?.checkOut || '').trim()}`;
}

/**
 * #2 Per-room-line sell total. Web-derived lines sum each night x rooms exactly;
 * manual / quote lines use unitSell x rooms x nights; missing nights never count as 0d.
 */
function formatDetailedVnDateTime(tsMs = Date.now()) {
  const ms = Number.isFinite(Number(tsMs)) ? Number(tsMs) : Date.now();
  const vn = new Date(ms + 7 * 3600000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi} (GMT+7)`;
}

function parseStrictRoomQty(raw) {
  const s = String(raw ?? '').trim();
  if (!s) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0.' };
  }
  if (!/^-?\d+$/.test(s)) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0 (không nhập số thập phân).' };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, value: n, error: 'Số phòng phải lớn hơn 0.' };
  }
  return { ok: true, value: n, error: '' };
}

function parseStrictRoomNights(raw) {
  const s = String(raw ?? '').trim();
  if (!s) {
    return { ok: false, value: 0, error: 'Số đêm phải là số nguyên lớn hơn 0.' };
  }
  if (!/^-?\d+$/.test(s)) {
    return { ok: false, value: 0, error: 'Số đêm phải là số nguyên từ 1 đến 365.' };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0 || n > 365) {
    return { ok: false, value: n, error: 'Số đêm phải từ 1 đến 365.' };
  }
  return { ok: true, value: n, error: '' };
}

function getRoomLineNights(svc, rm, fallbackServiceNights) {
  if (svc?.serviceType !== 'hotel') return 1;
  const rawN = Number(rm?.nights);
  if (Number.isSafeInteger(rawN) && rawN >= 1) return Math.min(365, rawN);
  const fb = Number(fallbackServiceNights ?? svc?.nights ?? 1);
  return Number.isFinite(fb) && fb >= 1 ? Math.min(365, Math.floor(fb)) : 1;
}

function computeRoomLineSell(svc, rm, nights) {
  const isHotel = svc.serviceType === 'hotel';
  const isTicketAud = svc.serviceType === 'ticket' && Boolean(rm.audienceKey || rm.ticketId);
  const rawQty = Number(rm.qty);
  if (isTicketAud) {
    if (!Number.isSafeInteger(rawQty) || rawQty < 0) {
      return { total: 0, missing: true, loading: false, hasPrice: false, invalidQty: true };
    }
    if (rawQty === 0) {
      return { total: 0, missing: false, loading: false, hasPrice: true };
    }
  } else if (rm.qtyInvalid === true || !Number.isSafeInteger(rawQty) || rawQty <= 0) {
    return { total: 0, missing: true, loading: false, hasPrice: false, invalidQty: true };
  }
  const qty = rawQty;
  const lineNights = isHotel ? getRoomLineNights(svc, rm, nights) : 1;
  if (isHotel && (rm.nightsInvalid === true || !Number.isSafeInteger(Number(rm.nights)) || Number(rm.nights) <= 0)) {
    return { total: 0, missing: true, loading: false, hasPrice: false, invalidNights: true };
  }
  const mult = isHotel ? (qty * lineNights) : qty;
  const sameAsServiceNights = !isHotel || (lineNights === nights && rm.nightsDirty !== true);
  const isAuto = !rm.manualSellOverride && !rm.quoteSellLocked;
  if (isHotel && isAuto && sameAsServiceNights && rm.stayTotalCtvPerRoom !== null && rm.stayTotalCtvPerRoom !== undefined && Number.isFinite(Number(rm.stayTotalCtvPerRoom))) {
    return { total: Math.round(Number(rm.stayTotalCtvPerRoom) * qty), missing: false, hasPrice: true };
  }
  const keyMatches = Boolean(rm.lookup) && rm.lookupKey === buildRoomPriceKey(svc, rm);
  if (isHotel && isAuto && sameAsServiceNights && keyMatches && rm.lookup.ok && rm.sellSource === 'web') {
    const perRoom = Number(rm.lookup.totalPerRoom);
    if (Number.isFinite(perRoom)) {
      return { total: Math.round(perRoom * qty), missing: false, hasPrice: true };
    }
  }
  if (rm.unitSell !== null && rm.unitSell !== undefined && Number.isFinite(Number(rm.unitSell))) {
    return { total: Math.round(Number(rm.unitSell) * mult), missing: false, hasPrice: true };
  }
  const hasRoomChosen = Boolean(String(rm.roomName || '').trim());
  const loading = isHotel && isAuto && rm.lookupLoading === true;
  // a hotel line with a chosen room but no price yet is "missing" (never silently counted as 0d / complete)
  const missing = (isHotel && isAuto && (loading || hasRoomChosen)) || (isTicketAud && rawQty > 0);
  return { total: 0, missing, loading, hasPrice: false };
}

function syncDetailedLineBedFields(rm) {
  if (!rm || typeof rm !== 'object') return;
  const configs = Array.isArray(rm.bedConfigs) && rm.bedConfigs.length > 0
    ? rm.bedConfigs
    : normalizeBedConfigsForRoomLine(rm);
  rm.bedConfigs = configs;
  rm.bedType = normalizeDetailedBedType(configs[0]?.bedType || rm.bedType || 'Double');
  const hasEb = configs.some((c) => c && c.extraBed === true);
  rm.extraBed = hasEb;
  rm.hasExtraBed = hasEb;
  rm.extraBedQty = hasEb
    ? Math.min(20, configs.reduce((acc, c) => acc + (c && c.extraBed ? Math.max(1, Math.floor(Number(c.qty) || 1)) : 0), 0))
    : 0;
}

function createRoomLine(overrides = {}) {
  const initHasExtra = overrides.extraBed === true || overrides.hasExtraBed === true || Number(overrides.extraBedQty || 0) > 0;
  const prefilledSell = overrides.unitSell !== undefined && overrides.unitSell !== null && overrides.unitSell !== '';
  const manualSellOverride = overrides.manualSellOverride === true;
  const qtyParsed = overrides.qty === undefined
    ? { ok: true, value: 1, error: '' }
    : parseStrictRoomQty(overrides.qty);
  const defaultSvcNights = Math.max(1, Math.min(365, Math.floor(Number(overrides.defaultServiceNights ?? 1) || 1)));
  const hasExplicitNights = overrides.nights !== undefined && overrides.nights !== null && overrides.nights !== '';
  const nightsParsed = hasExplicitNights
    ? parseStrictRoomNights(overrides.nights)
    : { ok: true, value: defaultSvcNights, error: '' };
  const nightsDirty = overrides.nightsDirty === true
    || (hasExplicitNights && nightsParsed.ok && nightsParsed.value !== defaultSvcNights);
  const normalizedConfigs = normalizeBedConfigsForRoomLine({
    qty: qtyParsed.ok ? qtyParsed.value : 1,
    bedType: normalizeDetailedBedType(overrides.bedType),
    bedConfigs: Array.isArray(overrides.bedConfigs) && overrides.bedConfigs.length > 0 ? overrides.bedConfigs : undefined,
    extraBed: initHasExtra,
    extraBedCount: initHasExtra ? Math.max(1, Math.floor(Number(overrides.extraBedQty) || 1)) : 0
  }).map((c) => ({ qty: c.qty, qtyRaw: String(c.qty), bedType: c.bedType, extraBed: Boolean(c.extraBed) }));
  const hasExtraBed = normalizedConfigs.some((c) => c.extraBed === true);
  const extraBedQty = hasExtraBed
    ? Math.min(20, normalizedConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0))
    : 0;
  return {
    manualSellOverride,
    quoteSellLocked: !manualSellOverride && (overrides.quoteSellLocked === true || (prefilledSell && overrides.sellSource !== 'web')),
    sellSource: manualSellOverride ? 'manual' : (prefilledSell ? String(overrides.sellSource || 'quote') : ''),
    selectedProgramKey: String(overrides.selectedProgramKey || ''),
    lookup: null,
    lookupKey: '',
    lookupLoading: false,
    keepPriceNotice: false,
    priceNotice: '',
    lookupSeq: createLookupSequencer(),
    uid: nextUid('rm'),
    roomName: String(overrides.roomName || ''),
    qty: qtyParsed.value,
    qtyRaw: overrides.qty === undefined ? '1' : String(overrides.qty),
    qtyInvalid: !qtyParsed.ok,
    qtyError: qtyParsed.error,
    nights: nightsParsed.ok ? nightsParsed.value : defaultSvcNights,
    nightsRaw: hasExplicitNights ? String(overrides.nights) : String(defaultSvcNights),
    nightsInvalid: !nightsParsed.ok,
    nightsError: nightsParsed.error,
    nightsDirty,
    bedConfigs: normalizedConfigs,
    bedType: normalizedConfigs[0]?.bedType || normalizeDetailedBedType(overrides.bedType),
    bedSplitGroupId: '',
    extraBed: hasExtraBed,
    hasExtraBed,
    extraBedQty,
    isManualRoom: overrides.isManualRoom === true,
    unitSell: overrides.unitSell !== undefined && overrides.unitSell !== null && overrides.unitSell !== ''
      ? Math.max(0, Math.round(Number(overrides.unitSell) || 0))
      : null,
    unitNet: overrides.unitNet !== undefined && overrides.unitNet !== null && overrides.unitNet !== ''
      ? (Number(overrides.unitNet) > 0 || overrides.netManualOverride === true
        ? Math.max(0, Math.round(Number(overrides.unitNet) || 0))
        : null)
      : null,
    netManualOverride: overrides.netManualOverride === true,
    netScopeKey: String(overrides.netScopeKey || ''),
    masterNetVnd: parseOptionalNonNegVnd(overrides.masterNetVnd),
    stayTotalCtvPerRoom: parseOptionalNonNegVnd(overrides.stayTotalCtvPerRoom),
    stayTotalNetPerRoom: parseOptionalNonNegVnd(overrides.stayTotalNetPerRoom),
    nightlyBreakdown: Array.isArray(overrides.nightlyBreakdown) ? overrides.nightlyBreakdown : [],
    programTitle: String(overrides.programTitle || ''),
    audienceKey: String(overrides.audienceKey || ''),
    audienceShortCode: String(overrides.audienceShortCode || ''),
    audienceLabel: String(overrides.audienceLabel || ''),
    ticketId: String(overrides.ticketId || ''),
    ticketName: String(overrides.ticketName || ''),
    rateLineId: String(overrides.rateLineId || ''),
    lineNote: String(overrides.lineNote || ''),
    isLocked: overrides.isLocked === true
  };
}

function createSurchargeLine(overrides = {}) {
  return {
    uid: nextUid('sc'),
    label: String(overrides.label || SURCHARGE_PRESETS[0].label),
    unitLabel: String(overrides.unitLabel || SURCHARGE_PRESETS[0].unitLabel),
    qty: Math.max(1, Math.floor(Number(overrides.qty) || 1)),
    nights: Math.max(1, Math.floor(Number(overrides.nights) || 1)),
    unitSell: overrides.unitSell !== undefined && overrides.unitSell !== null && overrides.unitSell !== ''
      ? Math.max(0, Math.round(Number(overrides.unitSell) || 0))
      : null,
    unitNet: overrides.unitNet !== undefined && overrides.unitNet !== null && overrides.unitNet !== ''
      ? Math.max(0, Math.round(Number(overrides.unitNet) || 0))
      : null
  };
}

function createServiceDraft(overrides = {}) {
  const serviceType = String(overrides.serviceType || 'hotel').toLowerCase();
  const checkIn = overrides.checkIn !== undefined ? String(overrides.checkIn || '') : todayIsoPlus(3);
  const checkOut = overrides.checkOut !== undefined
    ? String(overrides.checkOut || '')
    : (checkIn ? addDaysIso(checkIn, 2) : '');
  const nights = serviceType === 'hotel'
    ? Math.max(1, diffCalendarNights(checkIn, checkOut) || 1)
    : 1;
  const rawRoomsSource = Array.isArray(overrides.roomLines) && overrides.roomLines.length
    ? (serviceType === 'hotel'
      ? collapseLegacyFlatRoomLinesToCategoryBlocks(
        overrides.roomLines.map((l) => (l && typeof l === 'object'
          ? {
            ...l,
            extraBed: l.extraBed === true || l.hasExtraBed === true || Number(l.extraBedQty || l.extraBedCount || 0) > 0,
            extraBedCount: Number(l.extraBedCount ?? l.extraBedQty ?? 0) || 0
          }
          : l))
      )
      : overrides.roomLines)
    : null;
  const rawRooms = rawRoomsSource
    ? rawRoomsSource.map((r) => createRoomLine({ ...r, defaultServiceNights: nights }))
    : [createRoomLine({ nights, defaultServiceNights: nights })];
  const rawSurcharges = Array.isArray(overrides.surcharges)
    ? overrides.surcharges.map((sc) => createSurchargeLine(sc))
    : [];
  const destination = String(
    overrides.destination
    || overrides.region
    || overrides.province
    || overrides.location
    || overrides.selectedSupplier?.region
    || overrides.selectedSupplier?.province
    || overrides.selectedSupplier?.location
    || overrides.selectedSupplier?.destination
    || overrides.selectedSupplier?.city
    || overrides.selectedSupplier?.area
    || ''
  ).trim();

  const childrenInit = Math.max(0, Math.floor(Number(overrides.children) || 0));
  const childAgesInit = childrenInit > 0 && overrides.childAgesText !== undefined && overrides.childAgesText !== null
    ? String(overrides.childAgesText)
    : '';
  const initialSelectedVouchers = Array.isArray(overrides.supplierVouchers)
    ? overrides.supplierVouchers.filter((v) => v && typeof v === 'object').map((v) => ({
      voucherKey: String(v.voucherKey || v.key || v.id || ''),
      voucherCode: String(v.voucherCode ?? v.code ?? '').trim(),
      supplierCode: String(v.supplierCode || overrides.supplierCode || '').trim().toUpperCase(),
      supplierName: String(v.supplierName || overrides.supplierName || '').trim(),
      note: String(v.note || v.condition || '').trim(),
      expiresAt: String(v.expiresAt || v.validTo || '').trim()
    })).filter((v) => v.voucherKey || v.voucherCode)
    : [];

  const initEmailInfo = overrides.selectedSupplier ? extractVerifiedSupplierEmails(overrides.selectedSupplier) : null;
  const initVerifiedTo = String(
    overrides.verifiedSupplierEmail
    || (initEmailInfo?.verified ? initEmailInfo.to : '')
    || ''
  ).trim().toLowerCase();
  const initVerifiedCc = Array.isArray(overrides.verifiedSupplierCc) && overrides.verifiedSupplierCc.length
    ? overrides.verifiedSupplierCc
    : (initEmailInfo?.verified && Array.isArray(initEmailInfo.ccList) ? initEmailInfo.ccList : []);
  const initBookingEmail = String(
    overrides.bookingEmail !== undefined ? overrides.bookingEmail : (overrides.bookingEmailOverride || initVerifiedTo)
  ).trim().toLowerCase();
  const initBookingCcText = overrides.bookingCcText !== undefined
    ? normalizeDetailedSupplierCcSemicolon(overrides.bookingCcText, initBookingEmail)
    : (overrides.bookingCcOverride !== undefined
      ? normalizeDetailedSupplierCcSemicolon(overrides.bookingCcOverride, initBookingEmail)
      : normalizeDetailedSupplierCcSemicolon(initVerifiedCc, initBookingEmail));

  const initEmailStatusLabel = String(
    overrides.emailStatusLabel
    || (initEmailInfo?.verified ? initEmailInfo.statusLabel : '')
    || (initVerifiedTo ? 'Đã xác minh' : '')
  );

  return {
    uid: nextUid('svc'),
    serviceType,
    supplierId: String(overrides.supplierId || overrides.selectedSupplier?.supplierId || overrides.selectedSupplier?.id || ''),
    supplierCode: String(overrides.supplierCode || ''),
    supplierName: String(overrides.supplierName || ''),
    supplierCodeRef: String(overrides.supplierCodeRef || overrides.cod || '').trim(),
    destination,
    facilityId: String(overrides.facilityId || overrides.hotelId || ''),
    tempSupplierName: String(overrides.tempSupplierName || ''),
    selectedSupplier: overrides.selectedSupplier || null,
    verifiedSupplierEmail: initVerifiedTo,
    verifiedSupplierCc: initVerifiedCc,
    emailStatusLabel: initEmailStatusLabel,
    bookingEmail: initBookingEmail,
    bookingCcText: initBookingCcText,
    isUrgent: Boolean(overrides.isUrgent === true || overrides.urgent === true),
    supplierNote: String(overrides.supplierNote || ''),
    emailPanelOpen: overrides.emailPanelOpen === true,
    paxOverrideOpen: false,
    typeEditOpen: false,
    moreMenuOpen: false,
    _supplierSwitchSeq: 0,
    checkIn,
    checkOut,
    nights,
    adults: Math.max(1, Math.floor(Number(overrides.adults) || 2)),
    children: childrenInit,
    infants: Math.max(0, Math.floor(Number(overrides.infants) || 0)),
    childAgesText: childAgesInit,
    roomOptions: Array.isArray(overrides.roomOptions) ? overrides.roomOptions : [],
    loadingRooms: false,
    roomLoadError: false,
    roomLoadSeq: 0,
    catalogProducts: Array.isArray(overrides.catalogProducts)
      ? overrides.catalogProducts
      : (Array.isArray(overrides.selectedSupplier?.catalogProducts) ? overrides.selectedSupplier.catalogProducts : []),
    loadingProducts: false,
    productLoadSeq: 0,
    availableVouchers: Array.isArray(overrides.availableVouchers) ? overrides.availableVouchers : [],
    loadingVouchers: false,
    voucherLoadSeq: 0,
    voucherPickerOpen: false,
    voucherSearchQuery: '',
    selectedVouchers: initialSelectedVouchers,
    roomLines: rawRooms,
    bedSplitNotice: '',
    surcharges: rawSurcharges,
    ticketAttractionId: String(overrides.ticketAttractionId || ''),
    ticketAttractionName: String(overrides.ticketAttractionName || overrides.attractionName || ''),
    selectedTicketId: String(overrides.selectedTicketId || overrides.ticketId || ''),
    selectedTicketName: String(overrides.selectedTicketName || overrides.ticketName || ''),
    ticketScopeKey: String(overrides.ticketScopeKey || ''),
    ticketLookup: null,
    ticketLookupLoading: false,
    ticketLookupSeq: 0,
    ticketDropdownOpen: false,
    ticketSearchQuery: String(overrides.selectedTicketName || overrides.ticketName || ''),
    hotelNetLookup: null,
    hotelNetLookupLoading: false,
    hotelNetLookupSeq: 0,
    hotelNetLookupKey: '',
    isOrderLocked: overrides.isOrderLocked === true || overrides.isLocked === true,
    expanded: overrides.expanded !== undefined ? Boolean(overrides.expanded) : true
  };
}

function computeServiceMetrics(svc) {
  const isHotel = svc.serviceType === 'hotel';
  const isGroupCommission = isGroupCommissionServiceTypeV10(svc.serviceType);
  const nights = isHotel ? Math.max(1, diffCalendarNights(svc.checkIn, svc.checkOut) || svc.nights || 1) : 1;
  let roomSellTotal = 0;
  let surchargeSellTotal = 0;
  let sellTotal = 0;
  let netTotal = 0;
  let groupCommissionCostVnd = 0;
  let missingNetCount = 0;
  let missingSellCount = 0;
  let loadingSellCount = 0;
  let invalidQtyCount = 0;
  let invalidNightsCount = 0;
  let totalRooms = 0;
  let totalRoomNights = 0;

  if (isGroupCommission) {
    for (const rm of svc.roomLines) {
      if (rm.unitNet === null || rm.unitNet === undefined || !Number.isFinite(Number(rm.unitNet))) {
        missingNetCount += 1;
      } else {
        const amt = Math.max(0, Math.round(Number(rm.unitNet)));
        netTotal += amt;
        groupCommissionCostVnd += amt;
      }
    }
    const hasCompleteNet = missingNetCount === 0 && svc.roomLines.length > 0;
    return {
      nights: 1,
      totalRooms: 0,
      totalRoomNights: 0,
      invalidQtyCount: 0,
      invalidNightsCount: 0,
      isGroupCommission: true,
      roomSellTotal: 0,
      surchargeSellTotal: 0,
      sellTotal: 0,
      netTotal,
      groupCommissionCostVnd,
      missingNetCount,
      missingSellCount: 0,
      loadingSellCount: 0,
      hasCompleteNet
    };
  }

  for (const rm of svc.roomLines) {
    const isTicketAud = svc.serviceType === 'ticket' && Boolean(rm.audienceKey || rm.ticketId);
    const rawNumQty = Number(rm.qty);
    const qtyValid = isTicketAud
      ? (Number.isSafeInteger(rawNumQty) && rawNumQty >= 0)
      : (rm.qtyInvalid !== true && Number.isSafeInteger(rawNumQty) && rawNumQty > 0);
    const qty = qtyValid ? rawNumQty : 0;
    const lineNights = isHotel ? getRoomLineNights(svc, rm, nights) : 1;
    const nightsValid = !isHotel || (rm.nightsInvalid !== true && Number.isSafeInteger(Number(rm.nights)) && Number(rm.nights) >= 1);
    const mult = isHotel ? (qty * lineNights) : qty;
    if (!qtyValid) {
      invalidQtyCount += 1;
    } else {
      totalRooms += qty;
      if (nightsValid) totalRoomNights += qty * lineNights;
    }
    if (!nightsValid) invalidNightsCount += 1;
    const sellRes = computeRoomLineSell(svc, rm, nights);
    roomSellTotal += sellRes.total;
    sellTotal += sellRes.total;
    if (sellRes.missing) missingSellCount += 1;
    if (sellRes.loading) loadingSellCount += 1;
    if (isTicketAud && qty === 0) continue;
    const sameAsServiceNights = !isHotel || (lineNights === nights && rm.nightsDirty !== true);
    const hasStayNet = isHotel && !rm.netManualOverride && sameAsServiceNights && rm.stayTotalNetPerRoom !== null && rm.stayTotalNetPerRoom !== undefined && Number.isFinite(Number(rm.stayTotalNetPerRoom)) && Number(rm.stayTotalNetPerRoom) > 0;
    if (hasStayNet) {
      if (qtyValid && nightsValid) netTotal += Math.round(Number(rm.stayTotalNetPerRoom) * qty);
    } else if (rm.unitNet === null || rm.unitNet === undefined || !Number.isFinite(Number(rm.unitNet))) {
      missingNetCount += 1;
    } else if (qtyValid && nightsValid) {
      netTotal += Math.round(Number(rm.unitNet) * mult);
    }
  }

  for (const sc of svc.surcharges) {
    const qty = Math.max(1, Math.floor(Number(sc.qty) || 1));
    const scNights = Math.max(1, Math.floor(Number(sc.nights) || 1));
    const mult = qty * scNights;
    if (sc.unitSell !== null && sc.unitSell !== undefined && Number.isFinite(Number(sc.unitSell))) {
      const scSell = Math.round(Number(sc.unitSell) * mult);
      surchargeSellTotal += scSell;
      sellTotal += scSell;
    }
    if (sc.unitNet === null || sc.unitNet === undefined || !Number.isFinite(Number(sc.unitNet))) {
      missingNetCount += 1;
    } else {
      netTotal += Math.round(Number(sc.unitNet) * mult);
    }
  }

  // [6.2] Supplier vouchers attached to a service NEVER add revenue again to sellTotal
  const hasCompleteNet = missingNetCount === 0 && (svc.roomLines.length > 0 || svc.surcharges.length > 0);
  return {
    nights,
    totalRooms,
    totalRoomNights,
    invalidQtyCount,
    invalidNightsCount,
    isGroupCommission: false,
    roomSellTotal,
    surchargeSellTotal,
    sellTotal,
    netTotal,
    groupCommissionCostVnd: 0,
    missingNetCount,
    missingSellCount,
    loadingSellCount,
    hasCompleteNet
  };
}

function formatServiceSummaryLine(svc) {
  const m = computeServiceMetrics(svc);
  const parts = [];
  if (svc.serviceType === 'hotel') {
    parts.push(formatDateRangeCompact(svc.checkIn, svc.checkOut));
    parts.push(`${m.nights} đêm`);
    parts.push(`${m.totalRooms} phòng`);
  } else {
    const typeOpt = SERVICE_TYPE_OPTIONS.find((o) => o.value === svc.serviceType);
    if (typeOpt) parts.push(typeOpt.label);
    if (svc.checkIn) parts.push(formatDateRangeCompact(svc.checkIn, svc.serviceType === 'landtour' ? svc.checkOut : ''));
  }
  if (svc.adults > 0) parts.push(`${svc.adults} NL`);
  if (svc.children > 0) parts.push(`${svc.children} TE`);
  if (svc.infants > 0) parts.push(`${svc.infants} EB`);
  return parts.join(' \u00b7 ');
}

function formatServiceRoomSummary(svc) {
  const named = svc.roomLines
    .map((rm) => {
      const n = String(rm.roomName || '').trim();
      if (!n) return '';
      const bt = String(rm.bedType || '').toLowerCase();
      const bed = bt === 'twin' ? ' (Twin)' : (bt === 'double' ? ' (Double)' : '');
      return `${n}${bed}`;
    })
    .filter(Boolean);
  if (!named.length) {
    return svc.serviceType === 'hotel' ? 'Chưa chọn hạng phòng' : 'Chưa nhập chi tiết';
  }
  if (named.length === 1) return named[0];
  return `${named[0]} +${named.length - 1}`;
}

function isActorReadOnly(ctx) {
  const actor = ctx?.actor || ctx?.bootstrap?.actor || {};
  return Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );
}

function getFallbackCatalogHotels(ctx) {
  if (Array.isArray(ctx?.state?.catalogHotels) && ctx.state.catalogHotels.length) {
    return ctx.state.catalogHotels;
  }
  if (Array.isArray(ctx?.catalogHotels) && ctx.catalogHotels.length) {
    return ctx.catalogHotels;
  }
  if (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length) {
    return globalThis.window.CATALOG.hotels;
  }
  if (Array.isArray(globalThis?.__ttPortalCatalogHotels) && globalThis.__ttPortalCatalogHotels.length) {
    return globalThis.__ttPortalCatalogHotels;
  }
  return [];
}

export function renderOpsDetailedOrderView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
  hostEl.innerHTML = '';
  if (hostEl?.classList) hostEl.classList.add('is-wide-order-form');
  ensureDetailedV10Styles(doc);
  ensureDetailedDesktopT30Styles(doc);

  const readOnly = isActorReadOnly(ctx) || params.isLocked === true || params.orderLocked === true;
  let destroyed = false;
  let suppliersCache = filterOrderCreateSuppliersList(Array.isArray(ctx?.state?.suppliersCache) ? ctx.state.suppliersCache : []);
  let openAddMenuSvcUid = '';
  let customerSearchTimer = null;
  let retailSearchTimer = null;
  let partnerSearchTimer = null;
  let retailSearchSeq = 0;
  let partnerSearchSeq = 0;
  let activeIdempotencyKey = '';
  let activeFingerprint = '';

  const mountedDestroyers = [];
  function trackDestroyer(fn) {
    if (typeof fn === 'function') mountedDestroyers.push(fn);
  }
  function clearMountedWidgets(list) {
    while (list.length) {
      try { list.pop()(); } catch (_) {}
    }
  }

  const initialServices = Array.isArray(params.items) && params.items.length > 0
    ? params.items.map((it) => createServiceDraft(it))
    : [createServiceDraft({
      serviceType: params.orderType === 'RETAIL_SERVICE' ? 'flight' : (params.orderType === 'TOUR_GROUP' ? 'landtour' : 'hotel'),
      expanded: true
    })];

  const initialQuickReceivable = Math.max(
    0,
    Math.round(Number(params.quickTotalReceivable ?? params.initialQuickReceivable ?? 0) || 0)
  );
  const initialActualReceived = Math.max(0, Math.round(Number(params.actualReceived ?? 0) || 0));
  const initialOrderName = String(params.orderName || '');
  let lastAutoOrderName = '';
  let activeDiscrepancyModal = null;

  const initCustomerMode = normalizeDetailedCustomerMode(
    params.customerMode
    || params.customerType
    || ((params.partnerCustomerId || params.agencyId || params.ctvUid || params.ctvName) ? 'CTV_AGENCY' : 'RETAIL')
  );
  const initPartnerCustomerType = initCustomerMode === 'CTV_AGENCY'
    ? (normalizeDetailedCustomerType(params.customerType) === 'AGENCY' ? 'AGENCY' : 'CTV')
    : '';
  const initRetailCustomerId = initCustomerMode === 'RETAIL'
    ? String(params.retailCustomerId || params.customerId || '')
    : '';
  const initPartnerCustomerId = initCustomerMode === 'CTV_AGENCY'
    ? String(params.partnerCustomerId || params.agencyId || params.customerId || '')
    : '';

  const state = {
    orderType: String(params.orderType || 'BOOKING').toUpperCase(),
    customerId: initCustomerMode === 'RETAIL' ? initRetailCustomerId : initPartnerCustomerId,
    customerMode: initCustomerMode,
    customerType: initCustomerMode === 'RETAIL' ? 'RETAIL' : initPartnerCustomerType,
    partnerCustomerType: initPartnerCustomerType,
    retailCustomerId: initRetailCustomerId,
    retailCustomerName: initCustomerMode === 'RETAIL' ? String(params.retailCustomerName || '') : '',
    retailProfileCode: initCustomerMode === 'RETAIL' ? String(params.retailProfileCode || '') : '',
    partnerCustomerId: initPartnerCustomerId,
    agencyId: initCustomerMode === 'CTV_AGENCY' && initPartnerCustomerType === 'AGENCY'
      ? String(params.agencyId || initPartnerCustomerId || '')
      : '',
    guestRepName: String(params.guestRepName || ''),
    guestPhone: String(params.guestPhone || ''),
    customerSource: resolveInitialOrderCustomerSource(params),
    customerSourceTouched: Object.prototype.hasOwnProperty.call(params, 'customerSource')
      ? Boolean(normalizeStrictOrderCustomerSourceKey(params.customerSource))
      : Boolean(params.sourceCtvRequestId || params.fromWebRequest === true || ['web', 'online_web'].includes(String(params.sourceChannel || '').trim().toLowerCase())),
    customerSourceMissing: false,
    ctvName: initCustomerMode === 'CTV_AGENCY' ? String(params.ctvName || '') : '',
    ctvUid: initCustomerMode === 'CTV_AGENCY' ? String(params.ctvUid || '') : '',
    ctvProfileCode: initCustomerMode === 'CTV_AGENCY' ? String(params.ctvProfileCode || '') : '',
    ctvUnidentified: initCustomerMode === 'CTV_AGENCY' && params.ctvUnidentified === true,
    payerName: initCustomerMode === 'CTV_AGENCY' ? String(params.payerName || params.ctvName || '') : '',
    sourceQuoteCode: String(params.sourceQuoteCode || '').trim().toUpperCase(),
    sourceQuoteVersion: Number(params.sourceQuoteVersion) || 0,
    quotedBaseCtvTotal: Number(params.quotedBaseCtvTotal) || 0,
    quotedClientSellingTotal: Number(params.quotedClientSellingTotal) || 0,
    quoteLinkedOrderCode: String(params.quoteLinkedOrderCode || '').trim().toUpperCase(),
    quoteIsStale: params.quoteIsStale === true,
    allowReuseQuoteCode: false,
    orderName: initialOrderName,
    bookingDate: getVnTodayIso(),
    bookingDateTimeVn: formatDetailedVnDateTime(Date.now()),
    createdDateVn: extractVnDateIso(params.createdDateVn || params.createdAt || ''),
    savedOrderCode: String(params.orderCode || '').trim().toUpperCase(),
    savedItems: [],
    dirtySinceSave: false,
    existingLookupText: String(params.existingOrderCode || ''),
    existingOrderCode: String(params.existingOrderCode || '').trim().toUpperCase(),
    attachLater: params.attachLater === true,
    linkedOrder: null,
    orderNameLocked: Boolean(params.orderNameLocked || initialOrderName.trim()),
    internalNote: String(params.internalNote || ''),
    discountAmount: Math.round(Number(params.discountAmount) || 0),
    initialQuickReceivable,
    actualReceived: initialActualReceived,
    actualPaid: Math.max(0, Math.round(Number(params.actualPaid) || 0)),
    guestEditorOpen: params.guestEditorOpen !== undefined ? Boolean(params.guestEditorOpen) : true,
    showCreateRetail: false,
    showCreatePartner: false,
    internalNoteOpen: Boolean(String(params.internalNote || '').trim()),
    paymentScheduleOpen: Array.isArray(params.paymentSchedules) && params.paymentSchedules.length > 0,
    paymentSchedules: Array.isArray(params.paymentSchedules)
      ? params.paymentSchedules.map((s) => ({
        uid: nextUid('ps'),
        dueDate: String(s?.dueDate || ''),
        amount: s?.amount !== undefined && s?.amount !== null && s?.amount !== '' ? Math.max(0, Math.round(Number(s.amount) || 0)) : null,
        note: String(s?.note || '')
      }))
      : [],
    financeDetailExpanded: true,
    servicePickerOpen: false,
    guestAdults: Math.max(1, Math.floor(Number(params.adults ?? initialServices[0]?.adults ?? 2) || 2)),
    guestChildren: Math.max(0, Math.floor(Number(params.children ?? initialServices[0]?.children ?? 0) || 0)),
    guestInfants: Math.max(0, Math.floor(Number(params.infants ?? initialServices[0]?.infants ?? 0) || 0)),
    guestChildAgeSlots: [],
    guestInfantAgeSlots: [],
    submitting: false,
    services: initialServices
  };

  if (!ORDER_TYPE_OPTIONS.some((o) => o.value === state.orderType)) {
    state.orderType = 'BOOKING';
  }

  function resetSubmissionKey() {
    activeIdempotencyKey = '';
    activeFingerprint = '';
    state.dirtySinceSave = true;
  }

  function extractLocationFromRecord(rec) {
    if (!rec || typeof rec !== 'object') return '';
    return String(
      rec.region
      || rec.province
      || rec.location
      || rec.destination
      || rec.city
      || rec.area
      || ''
    ).trim();
  }

  function resolveComboDestination() {
    const fallbackCatalog = getFallbackCatalogHotels(ctx);
    for (const svc of state.services) {
      if (svc.destination) return svc.destination;
      const fromSelected = extractLocationFromRecord(svc.selectedSupplier);
      if (fromSelected) return fromSelected;
      if (svc.supplierCode && suppliersCache.length) {
        const codeUpper = svc.supplierCode.trim().toUpperCase();
        const foundSup = suppliersCache.find(
          (s) => String(s?.supplierCode || s?.code || '').trim().toUpperCase() === codeUpper
        );
        const fromSup = extractLocationFromRecord(foundSup);
        if (fromSup) return fromSup;
      }
      if ((svc.facilityId || svc.supplierName) && fallbackCatalog.length) {
        const fac = svc.facilityId.trim().toLowerCase();
        const supNameFold = svc.supplierName.trim().toLowerCase();
        const foundHotel = fallbackCatalog.find((h) => (
          (fac && String(h?.id || '').trim().toLowerCase() === fac)
          || (supNameFold && String(h?.name || h?.hotelName || '').trim().toLowerCase() === supNameFold)
        ));
        const fromHotel = extractLocationFromRecord(foundHotel);
        if (fromHotel) return fromHotel;
      }
    }
    const fromParams = String(params.destination || params.province || params.region || '').trim();
    return fromParams || 'Du lịch';
  }

  function computeTripDateSpan() {
    const isoRe = /^\d{4}-\d{2}-\d{2}$/;
    let earliest = '';
    let latest = '';
    for (const svc of state.services) {
      const ci = String(svc.checkIn || '').trim();
      const co = String(svc.checkOut || '').trim();
      if (isoRe.test(ci)) {
        if (!earliest || ci < earliest) earliest = ci;
      }
      const endCandidate = isoRe.test(co)
        ? co
        : ((svc.serviceType !== 'hotel' && svc.serviceType !== 'landtour' && isoRe.test(ci)) ? ci : '');
      if (endCandidate) {
        if (!latest || endCandidate > latest) latest = endCandidate;
      }
    }
    if (!earliest || !latest) return { earliest: '', latest: '', nights: 0, days: 0 };
    const nights = diffCalendarNights(earliest, latest);
    if (nights <= 0) return { earliest, latest, nights: 0, days: 0 };
    return { earliest, latest, nights, days: nights + 1 };
  }

  function computeAutoOrderName() {
    if (!state.services.length) return '';
    let base = '';
    if (state.services.length === 1) {
      const onlySvc = state.services[0];
      base = (onlySvc?.supplierName || onlySvc?.tempSupplierName || '').trim();
      if (!base) return '';
    } else {
      base = `Combo ${resolveComboDestination()}`;
    }
    const span = computeTripDateSpan();
    if (span.nights > 0 && !/\b\d+\s*ngày\s+\d+\s*đêm\b/i.test(base)) {
      return `${base} ${span.days} ngày ${span.nights} đêm`;
    }
    return base;
  }

  function syncAutoOrderName() {
    if (state.orderNameLocked) {
      if (orderNameInputRef) orderNameInputRef.setAttribute('data-order-name-locked', 'true');
      return;
    }
    if (state.orderName.trim() && state.orderName !== lastAutoOrderName) return;
    const next = computeAutoOrderName();
    state.orderName = next;
    lastAutoOrderName = next;
    if (orderNameInputRef) {
      if (orderNameInputRef.value !== next) orderNameInputRef.value = next;
      orderNameInputRef.setAttribute('data-order-name-locked', 'false');
    }
  }

  function computeOrderTotals() {
    let roomServicesTotal = 0;
    let surchargeTotal = 0;
    let servicesSellingTotal = 0;
    let totalNet = 0;
    let groupCommissionCostVnd = 0;
    let missingNetCount = 0;
    let missingSellCount = 0;
    for (const svc of state.services) {
      const m = computeServiceMetrics(svc);
      roomServicesTotal += m.roomSellTotal || 0;
      surchargeTotal += m.surchargeSellTotal || 0;
      servicesSellingTotal += m.sellTotal;
      totalNet += m.netTotal;
      groupCommissionCostVnd += m.groupCommissionCostVnd || 0;
      missingNetCount += m.missingNetCount;
      missingSellCount += m.missingSellCount;
    }
    const discountAmount = Number.isFinite(Number(state.discountAmount))
      ? (Math.round(Number(state.discountAmount)) || 0)
      : 0;
    const receivableAdjustmentVnd = discountAmount === 0 ? 0 : -discountAmount;
    const totalReceivable = Math.max(0, servicesSellingTotal - discountAmount);
    const actualReceived = state.actualReceived;
    const remainingReceivable = Math.max(0, totalReceivable - actualReceived);
    const hasCompleteNet = missingNetCount === 0 && state.services.length > 0;
    const orderProfit = hasCompleteNet ? (totalReceivable - totalNet) : null;
    return {
      roomServicesTotal,
      surchargeTotal,
      servicesSellingTotal,
      discountAmount,
      receivableAdjustmentVnd,
      totalReceivable,
      actualReceived,
      remainingReceivable,
      totalNet,
      groupCommissionCostVnd,
      missingNetCount,
      missingSellCount,
      hasCompleteNet,
      orderProfit
    };
  }

  // Root scaffold
  const wrap = doc.createElement('div');
  wrap.className = 'ops-do-wrap ops-detailed-wrap';
  wrap.setAttribute('data-ops-view', 'create-order');

  // Header M09-A & M09-C (IMG_16 Mobile & IMG_17 Desktop):
  // Hàng 1: Tiêu đề "Tạo đơn chi tiết" + pill "Ngày đặt" góc trên phải (kèm SVG lock, 0 Emoji, 0 "KHU LÀM VIỆC", 0 nút "Tạo đơn nhanh")
  // Hàng 2: Thanh công cụ 1 hàng [Booking | Dịch vụ lẻ | Tour] + [Mã đơn / Mã báo giá | Tìm mã | Đã có mã, điền sau]
  const header = doc.createElement('header');
  header.className = 'ops-do-header ops-do-topbar';
  header.setAttribute('data-topbar', 'true');

  const headerTopRow = doc.createElement('div');
  headerTopRow.className = 'ops-do-header-top';
  headerTopRow.setAttribute('data-header-top-row', 'true');

  const headerLeft = doc.createElement('div');
  headerLeft.className = 'ops-do-header-left';
  const title = doc.createElement('h1');
  title.className = 'ops-page-title ops-do-title';
  title.textContent = 'Tạo đơn chi tiết';
  const livePillSlot = doc.createElement('span');
  livePillSlot.className = 'ops-do-live-pill-slot';
  livePillSlot.setAttribute('data-ops-live-pill-slot', '1');
  if (typeof ctx.renderLiveStatusPill === 'function') {
    const initialPill = ctx.renderLiveStatusPill({ alignRight: false });
    if (initialPill) livePillSlot.appendChild(initialPill);
  }
  headerLeft.append(title, livePillSlot);
  headerTopRow.appendChild(headerLeft);

  const controlsBar = doc.createElement('div');
  controlsBar.className = 'ops-do-controls-bar';
  controlsBar.setAttribute('data-controls-bar', 'true');

  const orderTypeHiddenInput = doc.createElement('input');
  orderTypeHiddenInput.type = 'hidden';
  orderTypeHiddenInput.setAttribute('data-field', 'orderType');
  orderTypeHiddenInput.value = state.orderType;

  const orderTypeTabs = doc.createElement('div');
  orderTypeTabs.className = 'ops-do-v10-tabs';
  orderTypeTabs.setAttribute('role', 'tablist');
  orderTypeTabs.setAttribute('data-order-type-tabs', 'true');
  const orderTypeTabBtns = new Map();
  function syncOrderTypeTabsUi() {
    for (const [val, btn] of orderTypeTabBtns.entries()) {
      const active = state.orderType === val;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    orderTypeHiddenInput.value = state.orderType;
  }
  for (const opt of ORDER_TYPE_OPTIONS) {
    const tBtn = doc.createElement('button');
    tBtn.type = 'button';
    tBtn.className = `ops-do-v10-tab${state.orderType === opt.value ? ' is-active' : ''}`;
    tBtn.setAttribute('role', 'tab');
    tBtn.setAttribute('data-order-type-tab', opt.value);
    tBtn.setAttribute('aria-selected', state.orderType === opt.value ? 'true' : 'false');
    tBtn.textContent = opt.label;
    tBtn.addEventListener('click', () => {
      state.orderType = opt.value;
      syncOrderTypeTabsUi();
      resetSubmissionKey();
    });
    orderTypeTabBtns.set(opt.value, tBtn);
    orderTypeTabs.appendChild(tBtn);
  }

  controlsBar.appendChild(orderTypeTabs);
  header.append(headerTopRow, orderTypeHiddenInput, controlsBar);
  wrap.appendChild(header);

  if (readOnly) {
    const roBanner = doc.createElement('div');
    roBanner.className = 'ops-alert ops-alert-amber';
    roBanner.setAttribute('data-ops-readonly-banner', 'true');
    roBanner.textContent = 'Đang ở chế độ xem thử Pilot chỉ đọc: không thể lưu đơn hoặc gửi email.';
    wrap.appendChild(roBanner);
  }

  const errorBanner = doc.createElement('div');
  errorBanner.className = 'ops-alert ops-alert-red';
  errorBanner.hidden = true;
  wrap.appendChild(errorBanner);

  function showError(msg) {
    if (!msg) {
      errorBanner.hidden = true;
      errorBanner.textContent = '';
      return;
    }
    errorBanner.textContent = msg;
    errorBanner.hidden = false;
  }

  // Main 2-column grid (Desktop 1fr 340px, Mobile single column)
  const grid = doc.createElement('div');
  grid.className = 'ops-do-grid';

  const leftCol = doc.createElement('div');
  leftCol.className = 'ops-do-main';

  // 1. Guest Info Card ("Thông tin khách")
  const guestCard = doc.createElement('section');
  guestCard.className = 'ops-do-card ops-do-guest-card';
  guestCard.setAttribute('data-section', 'guest-info');

  const guestSummaryRow = doc.createElement('div');
  guestSummaryRow.className = 'ops-do-guest-summary-row';

  const guestSummaryTextWrap = doc.createElement('div');
  guestSummaryTextWrap.className = 'ops-do-guest-summary-text';
  const guestCardTitle = doc.createElement('div');
  guestCardTitle.className = 'ops-do-guest-title';
  guestCardTitle.textContent = 'Khách hàng';
  const guestSummaryLine = doc.createElement('div');
  guestSummaryLine.className = 'ops-do-guest-summary-line';
  guestSummaryTextWrap.append(guestCardTitle, guestSummaryLine);

  const guestEditBtn = doc.createElement('button');
  guestEditBtn.type = 'button';
  guestEditBtn.className = 'ops-do-link-btn';
  guestEditBtn.setAttribute('data-action', 'toggle-guest-edit');
  guestEditBtn.addEventListener('click', () => {
    state.guestEditorOpen = !state.guestEditorOpen;
    syncGuestCardUi();
    if (state.guestEditorOpen && guestRepNameInputRef) {
      guestRepNameInputRef.focus();
    }
  });

  const guestHeadLeft = doc.createElement('div');
  guestHeadLeft.className = 'ops-do-guest-head-left';
  guestHeadLeft.appendChild(guestSummaryTextWrap);

  const guestHeadActs = doc.createElement('div');
  guestHeadActs.style.display = 'inline-flex';
  guestHeadActs.style.alignItems = 'center';
  guestHeadActs.style.gap = '8px';
  guestHeadActs.style.flexShrink = '0';

  let activeCreateCustomerModal = null;
  const quickCreateCustBtn = doc.createElement('button');
  quickCreateCustBtn.type = 'button';
  quickCreateCustBtn.className = 'ops-do-link-btn';
  quickCreateCustBtn.setAttribute('data-action', 'quick-create-customer');
  quickCreateCustBtn.textContent = '+ Tạo khách mới';
  quickCreateCustBtn.disabled = readOnly;
  quickCreateCustBtn.addEventListener('click', () => {
    if (readOnly) return;
    if (activeCreateCustomerModal) {
      activeCreateCustomerModal.close();
      activeCreateCustomerModal = null;
    }
    state.guestEditorOpen = true;
    syncGuestCardUi();
    activeCreateCustomerModal = openOrderCreateCustomerModal({
      doc,
      hostEl,
      initialCustomerType: state.customerMode === 'CTV_AGENCY' ? (state.partnerCustomerType || 'CTV') : 'RETAIL',
      initialName: state.customerMode === 'CTV_AGENCY' ? (state.ctvName || '') : (state.retailCustomerName || guestRepNameInputRef.value.trim()),
      initialPhone: state.guestPhone || '',
      initialCustomerSource: state.customerSourceTouched ? (state.customerSource || '') : '',
      client: ctx.client,
      onToast: ctx.onToast,
      onSelectCustomer: (cust) => {
        const cType = normalizeDetailedCustomerType(cust?.customerType);
        if (cType === 'RETAIL') {
          const createdName = String(cust?.defaultGuestRepName || cust?.aliasName || cust?.name || '').trim();
          const createdPhone = String(cust?.phone || '').trim();
          if (createdName) {
            state.guestRepName = createdName;
            guestRepNameInputRef.value = createdName;
          }
          if (createdPhone) {
            state.guestPhone = createdPhone;
            guestPhoneInput.value = createdPhone;
          }
          applySelectedRetailCustomer(cust);
        } else {
          applySelectedPartner(cust);
        }
      },
      onClose: () => {
        activeCreateCustomerModal = null;
      }
    });
  });

  guestHeadActs.append(quickCreateCustBtn, guestEditBtn);
  guestSummaryRow.append(guestHeadLeft, guestHeadActs);

  const guestEditor = doc.createElement('div');
  guestEditor.className = 'ops-do-guest-editor';
  guestEditor.hidden = !state.guestEditorOpen;

  // Guest Row 1 (Desktop 4 cols: Loại khách (2 lựa chọn) | [Khách lẻ HOẶC CTV/Đại lý] | Khách nhận phòng * | Điện thoại)
  const gRow1 = doc.createElement('div');
  gRow1.className = 'ops-do-guest-row1';
  gRow1.setAttribute('data-guest-row-1', 'true');

  const guestNameField = doc.createElement('div');
  guestNameField.className = 'ops-field ops-combo-wrap';
  guestNameField.setAttribute('data-guest-rep-field', 'true');
  const guestNameLbl = doc.createElement('label');
  guestNameLbl.className = 'ops-label';
  setRequiredLabel(doc, guestNameLbl, 'Tên khách', true);
  const guestRepNameInputRef = doc.createElement('input');
  guestRepNameInputRef.type = 'text';
  guestRepNameInputRef.className = 'ops-input';
  guestRepNameInputRef.setAttribute('data-field', 'guestRepName');
  guestRepNameInputRef.placeholder = 'Nguyễn Minh Anh';
  guestRepNameInputRef.autocomplete = 'off';
  guestRepNameInputRef.value = state.guestRepName;
  const custDropdown = doc.createElement('div');
  custDropdown.className = 'ops-combo-dropdown';
  custDropdown.setAttribute('data-guest-crm-dropdown', 'true');
  custDropdown.hidden = true;

  guestRepNameInputRef.addEventListener('input', () => {
    state.guestRepName = guestRepNameInputRef.value;
    syncAutoOrderName();
    syncGuestCardUi();
    resetSubmissionKey();

    const q = guestRepNameInputRef.value.trim();
    if (customerSearchTimer) clearTimeout(customerSearchTimer);
    if (!q || q.length < 2 || typeof ctx.client?.searchCustomers !== 'function') {
      custDropdown.hidden = true;
      return;
    }
    customerSearchTimer = setTimeout(async () => {
      try {
        const res = await ctx.client.searchCustomers(q);
        if (destroyed) return;
        const rows = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
        custDropdown.innerHTML = '';
        if (!rows.length) {
          custDropdown.hidden = true;
          return;
        }
        for (const c of rows.slice(0, 8)) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'ops-combo-item';
          const t = doc.createElement('span');
          t.className = 'ops-combo-title';
          t.textContent = c.defaultGuestRepName || c.aliasName || c.name || '';
          const m = doc.createElement('span');
          m.className = 'ops-combo-meta';
          m.textContent = [c.phone, formatDetailedCustomerTypeLabel(c.customerType)].filter(Boolean).join(' \u00b7 ');
          btn.append(t, m);
          btn.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            // M02 [2.2]: Chọn gợi ý ở ô Khách nhận phòng * TUYỆT ĐỐI KHÔNG tự đổi Loại khách hay ghi đè liên kết đối tác!
            const pickedGuestName = String(c.defaultGuestRepName || c.aliasName || c.name || '').trim();
            if (pickedGuestName) {
              state.guestRepName = pickedGuestName;
              guestRepNameInputRef.value = state.guestRepName;
            }
            if (c.phone) {
              state.guestPhone = String(c.phone || '').trim();
              guestPhoneInput.value = state.guestPhone;
            }
            if (
              state.customerMode === 'RETAIL'
              && normalizeDetailedCustomerType(c.customerType) === 'RETAIL'
            ) {
              const rId = String(c.customerId || c.id || '');
              const rName = String(c.aliasName || c.displayName || c.defaultGuestRepName || c.name || '').trim();
              const rCode = String(c.profileCode || c.customerCode || '').trim();
              if (rId && !state.retailCustomerId) {
                state.retailCustomerId = rId;
                state.customerId = rId;
                state.retailCustomerName = rName;
                state.retailProfileCode = rCode;
                retailInput.value = rCode ? `${rName} (${rCode})` : rName;
    retailInput.title = retailInput.value;
                syncPartnerFieldUi();
              }
              syncCustomerSourceFromProfile(c);
            }
            custDropdown.hidden = true;
            syncAutoOrderName();
            syncGuestCardUi();
            resetSubmissionKey();
          });
          custDropdown.appendChild(btn);
        }
        custDropdown.hidden = false;
      } catch (_) {
        custDropdown.hidden = true;
      }
    }, 220);
  });
  guestRepNameInputRef.addEventListener('blur', () => {
    setTimeout(() => { custDropdown.hidden = true; }, 140);
  });
  guestNameField.append(guestNameLbl, guestRepNameInputRef, custDropdown);

  const custTypeField = doc.createElement('div');
  custTypeField.className = 'ops-field';
  const custTypeLbl = doc.createElement('label');
  custTypeLbl.className = 'ops-label';
  setRequiredLabel(doc, custTypeLbl, 'Loại khách', true);
  const custTypeSelect = doc.createElement('select');
  custTypeSelect.className = 'ops-select';
  custTypeSelect.setAttribute('data-field', 'customerType');
  custTypeSelect.innerHTML = '<option value="RETAIL">Khách lẻ</option><option value="CTV_AGENCY">CTV/Đại lý</option>';
  custTypeSelect.value = state.customerMode;
  custTypeField.append(custTypeLbl, custTypeSelect);

  const phoneField = doc.createElement('div');
  phoneField.className = 'ops-field';
  const phoneLbl = doc.createElement('label');
  phoneLbl.className = 'ops-label';
  phoneLbl.textContent = 'Điện thoại';
  const guestPhoneInput = doc.createElement('input');
  guestPhoneInput.type = 'tel';
  guestPhoneInput.className = 'ops-input';
  guestPhoneInput.setAttribute('data-field', 'guestPhone');
  guestPhoneInput.placeholder = 'Nhập SĐT';
  guestPhoneInput.value = state.guestPhone;
  guestPhoneInput.addEventListener('input', () => {
    state.guestPhone = guestPhoneInput.value;
    resetSubmissionKey();
  });
  phoneField.append(phoneLbl, guestPhoneInput);

  // Nguồn khách * (M35.17: mint tint, 6 canonical sources, NO 'Tất cả')
  const customerSourceField = doc.createElement('div');
  customerSourceField.className = 'ops-field';
  customerSourceField.setAttribute('data-customer-source-field', 'true');
  const customerSourceLbl = doc.createElement('label');
  customerSourceLbl.className = 'ops-label';
  setRequiredLabel(doc, customerSourceLbl, 'Nguồn khách', true);
  const customerSourceSelect = doc.createElement('select');
  customerSourceSelect.className = 'ops-select ops-customer-source-select';
  customerSourceSelect.setAttribute('data-field', 'customerSource');
  customerSourceSelect.setAttribute('required', 'true');
  customerSourceSelect.disabled = readOnly;
  populateCustomerSourceSelect(doc, customerSourceSelect, state.customerSource);
  const customerSourceMissingHint = doc.createElement('span');
  customerSourceMissingHint.className = 'ops-help ops-customer-source-hint';
  customerSourceMissingHint.setAttribute('data-customer-source-hint', 'true');
  customerSourceMissingHint.hidden = true;
  function syncCustomerSourceFromProfile(c, { notifyMissing = true } = {}) {
    const rawSrc = c?.customerSource || c?.sourceChannel || c?.customerSourceLabel || c?.sourceLabel || '';
    const normSrc = normalizeStrictOrderCustomerSourceKey(rawSrc);
    state.customerSource = normSrc;
    state.customerSourceTouched = Boolean(normSrc);
    state.customerSourceMissing = !normSrc;
    customerSourceSelect.value = normSrc;
    customerSourceSelect.classList.toggle('is-empty', !normSrc);
    if (normSrc) {
      customerSourceMissingHint.textContent = '';
      customerSourceMissingHint.hidden = true;
    } else {
      customerSourceMissingHint.textContent = MISSING_CUSTOMER_SOURCE_REMINDER;
      customerSourceMissingHint.hidden = false;
      if (notifyMissing) {
        ctx.onToast?.(MISSING_CUSTOMER_SOURCE_REMINDER, 'warn');
      }
    }
  }
  customerSourceSelect.addEventListener('change', () => {
    const nextSrc = normalizeStrictOrderCustomerSourceKey(customerSourceSelect.value);
    state.customerSource = nextSrc;
    state.customerSourceTouched = Boolean(nextSrc);
    if (nextSrc) {
      state.customerSourceMissing = false;
      customerSourceMissingHint.textContent = '';
      customerSourceMissingHint.hidden = true;
    }
    customerSourceSelect.classList.toggle('is-empty', !nextSrc);
    resetSubmissionKey();
  });
  customerSourceField.append(customerSourceLbl, customerSourceSelect, customerSourceMissingHint);
  ensureCreateCustomerModalStyles(doc);

  // Scoped combobox Khách lẻ (CHỈ hiện khi chọn Khách lẻ; ẩn hoàn toàn & disabled khi chọn CTV/Đại lý — M09-E: 0 nút + Tạo mới trùng)
  const retailField = doc.createElement('div');
  retailField.className = 'ops-field ops-combo-wrap';
  retailField.setAttribute('data-customer-picker', 'retail');
  const retailLbl = doc.createElement('label');
  retailLbl.className = 'ops-label';
  retailLbl.textContent = 'Khách hàng';
  const retailInput = doc.createElement('input');
  retailInput.type = 'text';
  retailInput.className = 'ops-input';
  retailInput.setAttribute('data-field', 'retailCustomerName');
  retailInput.autocomplete = 'off';
  retailInput.placeholder = 'Chọn / tìm khách';
  retailInput.value = state.customerMode === 'RETAIL' && state.retailCustomerName
    ? (state.retailProfileCode ? `${state.retailCustomerName} (${state.retailProfileCode})` : state.retailCustomerName)
    : '';

  const retailDropdown = doc.createElement('div');
  retailDropdown.className = 'ops-combo-dropdown';
  retailDropdown.setAttribute('data-retail-crm-dropdown', 'true');
  retailDropdown.hidden = true;

  const retailStatusTxt = doc.createElement('span');
  retailStatusTxt.className = 'ops-help';
  retailStatusTxt.setAttribute('data-retail-chip', 'true');
  retailStatusTxt.style.fontWeight = '600';
  retailStatusTxt.hidden = true;
  retailField.append(retailLbl, retailInput, retailDropdown, retailStatusTxt);

  // Full-width inline "+ Tạo mới" Khách lẻ panel
  const createRetailPanel = doc.createElement('div');
  createRetailPanel.className = 'ops-inline-panel';
  createRetailPanel.setAttribute('data-retail-create-panel', 'true');
  createRetailPanel.style.marginTop = '8px';
  createRetailPanel.hidden = true;

  const crHead = doc.createElement('div');
  crHead.className = 'ops-inline-panel-head';
  const crTitle = doc.createElement('span');
  crTitle.textContent = 'Tạo mới Khách lẻ tại chỗ';
  const crClose = doc.createElement('button');
  crClose.type = 'button';
  crClose.className = 'ops-back-link';
  crClose.textContent = 'Đóng';
  crClose.addEventListener('click', () => {
    state.showCreateRetail = false;
    createRetailPanel.hidden = true;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
  });
  crHead.append(crTitle, crClose);

  const crGrid = doc.createElement('div');
  crGrid.className = 'ops-grid-2';
  const crNameInp = doc.createElement('input');
  crNameInp.type = 'text';
  crNameInp.className = 'ops-input';
  crNameInp.setAttribute('data-field', 'newRetailName');
  crNameInp.placeholder = 'Tên khách lẻ *';
  const crPhoneInp = doc.createElement('input');
  crPhoneInp.type = 'tel';
  crPhoneInp.className = 'ops-input';
  crPhoneInp.setAttribute('data-field', 'newRetailPhone');
  crPhoneInp.placeholder = 'Số điện thoại * (0... / +84...)';
  crGrid.append(crNameInp, crPhoneInp);

  const crEmailInp = doc.createElement('input');
  crEmailInp.type = 'email';
  crEmailInp.className = 'ops-input';
  crEmailInp.setAttribute('data-field', 'newRetailEmail');
  crEmailInp.placeholder = 'Email (tùy chọn)';

  const crDupSlot = doc.createElement('div');
  crDupSlot.setAttribute('data-retail-duplicate-review', 'true');
  crDupSlot.hidden = true;

  const crSaveBtn = doc.createElement('button');
  crSaveBtn.type = 'button';
  crSaveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  crSaveBtn.setAttribute('data-action', 'save-new-retail');
  crSaveBtn.textContent = 'Lưu & gắn vào đơn';
  createRetailPanel.append(crHead, crGrid, crEmailInp, crDupSlot, crSaveBtn);

  // Scoped combobox Cộng tác viên/Đại lý dùng chung (CHỈ hiện khi chọn CTV/Đại lý; ẩn hoàn toàn & disabled khi chọn Khách lẻ)
  const payerField = doc.createElement('div');
  payerField.className = 'ops-field ops-combo-wrap';
  payerField.setAttribute('data-customer-picker', 'partner');
  const payerLbl = doc.createElement('label');
  payerLbl.className = 'ops-label';
  setRequiredLabel(doc, payerLbl, 'Khách hàng', true);
  const payerInput = doc.createElement('input');
  payerInput.type = 'text';
  payerInput.className = 'ops-input';
  payerInput.setAttribute('data-field', 'ctvName');
  payerInput.autocomplete = 'off';
  payerInput.value = state.customerMode === 'CTV_AGENCY'
    ? (state.ctvProfileCode && state.ctvName ? `${state.ctvName} (${state.ctvProfileCode})` : state.ctvName)
    : '';

  const partnerDropdown = doc.createElement('div');
  partnerDropdown.className = 'ops-combo-dropdown';
  partnerDropdown.setAttribute('data-partner-crm-dropdown', 'true');
  partnerDropdown.hidden = true;

  const partnerStatusTxt = doc.createElement('span');
  partnerStatusTxt.className = 'ops-help';
  partnerStatusTxt.setAttribute('data-partner-chip', 'true');
  partnerStatusTxt.style.fontWeight = '600';
  partnerStatusTxt.hidden = true;

  const createPartnerPanel = doc.createElement('div');
  createPartnerPanel.className = 'ops-inline-panel';
  createPartnerPanel.setAttribute('data-partner-create-panel', 'true');
  createPartnerPanel.style.marginTop = '8px';
  createPartnerPanel.hidden = true;

  const cpHead = doc.createElement('div');
  cpHead.className = 'ops-inline-panel-head';
  const cpTitle = doc.createElement('span');
  cpTitle.textContent = 'Tạo mới Cộng tác viên/Đại lý tại chỗ';
  const cpClose = doc.createElement('button');
  cpClose.type = 'button';
  cpClose.className = 'ops-back-link';
  cpClose.textContent = 'Đóng';
  cpClose.addEventListener('click', () => {
    state.showCreatePartner = false;
    createPartnerPanel.hidden = true;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
  });
  cpHead.append(cpTitle, cpClose);

  const cpSubTypeSel = doc.createElement('select');
  cpSubTypeSel.className = 'ops-select';
  cpSubTypeSel.setAttribute('data-field', 'newPartnerSubType');
  cpSubTypeSel.innerHTML = '<option value="CTV">Cộng tác viên (C)</option><option value="AGENCY">Đại lý (D)</option>';
  cpSubTypeSel.value = 'CTV';

  const cpGrid = doc.createElement('div');
  cpGrid.className = 'ops-grid-2';
  const cpNameInp = doc.createElement('input');
  cpNameInp.type = 'text';
  cpNameInp.className = 'ops-input';
  cpNameInp.setAttribute('data-field', 'newPartnerName');
  cpNameInp.placeholder = 'Tên Cộng tác viên / Đại lý *';
  const cpPhoneInp = doc.createElement('input');
  cpPhoneInp.type = 'tel';
  cpPhoneInp.className = 'ops-input';
  cpPhoneInp.setAttribute('data-field', 'newPartnerPhone');
  cpPhoneInp.placeholder = 'Số điện thoại * (0... / +84...)';
  cpGrid.append(cpNameInp, cpPhoneInp);

  const cpEmailInp = doc.createElement('input');
  cpEmailInp.type = 'email';
  cpEmailInp.className = 'ops-input';
  cpEmailInp.setAttribute('data-field', 'newPartnerEmail');
  cpEmailInp.placeholder = 'Email (tùy chọn)';

  const cpDupSlot = doc.createElement('div');
  cpDupSlot.setAttribute('data-duplicate-phone-review', 'true');
  cpDupSlot.hidden = true;

  const cpSaveBtn = doc.createElement('button');
  cpSaveBtn.type = 'button';
  cpSaveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  cpSaveBtn.setAttribute('data-action', 'save-new-partner');
  cpSaveBtn.textContent = 'Lưu & gắn vào đơn';

  createPartnerPanel.append(cpHead, cpSubTypeSel, cpGrid, cpEmailInp, cpDupSlot, cpSaveBtn);

  function clearPartnerLinksState() {
    state.partnerCustomerType = '';
    state.partnerCustomerId = '';
    state.agencyId = '';
    state.ctvName = '';
    state.ctvUid = '';
    state.ctvProfileCode = '';
    state.payerName = '';
    state.ctvUnidentified = false;
    payerInput.value = '';
    partnerDropdown.hidden = true;
    createPartnerPanel.hidden = true;
    state.showCreatePartner = false;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
  }

  function clearRetailLinksState() {
    state.retailCustomerId = '';
    state.retailCustomerName = '';
    state.retailProfileCode = '';
    retailInput.value = '';
    retailDropdown.hidden = true;
    createRetailPanel.hidden = true;
    state.showCreateRetail = false;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
  }

  function resolveDetailedPayloadCustomerType() {
    if (state.customerMode === 'RETAIL') return 'RETAIL';
    return state.partnerCustomerType === 'AGENCY' ? 'AGENCY' : 'CTV';
  }

  function applySelectedRetailCustomer(c) {
    const rId = String(c.customerId || c.id || '');
    const rName = String(c.aliasName || c.displayName || c.defaultGuestRepName || c.officialName || c.name || '').trim();
    const rCode = String(c.profileCode || c.customerCode || '').trim();
    state.customerMode = 'RETAIL';
    state.customerType = 'RETAIL';
    custTypeSelect.value = 'RETAIL';
    clearPartnerLinksState();
    state.retailCustomerId = rId;
    state.customerId = rId;
    state.retailCustomerName = rName;
    state.retailProfileCode = rCode;
    retailInput.value = rCode ? `${rName} (${rCode})` : rName;
    retailInput.title = retailInput.value;
    if (!guestRepNameInputRef.value.trim() && rName) {
      state.guestRepName = String(c.defaultGuestRepName || rName).trim();
      guestRepNameInputRef.value = state.guestRepName;
    }
    if (!guestPhoneInput.value.trim() && c.phone) {
      state.guestPhone = String(c.phone || '').trim();
      guestPhoneInput.value = state.guestPhone;
    }
    syncCustomerSourceFromProfile(c);
    retailDropdown.hidden = true;
    createRetailPanel.hidden = true;
    state.showCreateRetail = false;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
    syncPartnerFieldUi();
    syncAutoOrderName();
    syncGuestCardUi();
    renderQuoteBanner();
    resetSubmissionKey();
  }

  function applySelectedPartner(c) {
    const rawType = normalizeDetailedCustomerType(c.customerType || state.partnerCustomerType || 'CTV');
    const actualType = rawType === 'AGENCY' ? 'AGENCY' : 'CTV';
    const pId = String(c.customerId || c.id || '');
    const pName = String(c.aliasName || c.displayName || c.ctvName || c.officialName || c.name || c.defaultGuestRepName || '').trim();
    const pCode = String(c.profileCode || c.customerCode || '').trim();
    state.customerMode = 'CTV_AGENCY';
    state.partnerCustomerType = actualType;
    state.customerType = actualType;
    custTypeSelect.value = 'CTV_AGENCY';
    clearRetailLinksState();
    state.partnerCustomerId = pId;
    state.customerId = pId;
    state.agencyId = actualType === 'AGENCY' ? pId : '';
    state.ctvName = pName;
    state.ctvUid = String(c.ctvUid || '');
    state.ctvProfileCode = pCode;
    state.payerName = pName;
    state.ctvUnidentified = false;
    payerInput.value = pCode ? `${pName} (${pCode})` : pName;
    payerInput.title = payerInput.value;
    syncCustomerSourceFromProfile(c);
    partnerDropdown.hidden = true;
    createPartnerPanel.hidden = true;
    state.showCreatePartner = false;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
    syncPartnerFieldUi();
    syncGuestCardUi();
    renderQuoteBanner();
    resetSubmissionKey();
  }

  function syncPartnerFieldUi() {
    const isRetail = state.customerMode === 'RETAIL';
    if (isRetail) {
      retailField.hidden = false;
      retailField.style.display = '';
      retailInput.disabled = false;
      if (state.retailCustomerName && !retailInput.value.trim()) {
        retailInput.value = state.retailProfileCode
          ? `${state.retailCustomerName} (${state.retailProfileCode})`
          : state.retailCustomerName;
      }
      if (state.retailCustomerName) {
        retailStatusTxt.textContent = `Khách lẻ${state.retailProfileCode ? ` · ${state.retailProfileCode}` : ''} · ${state.retailCustomerName}`;
        retailStatusTxt.style.color = '#047857';
        retailStatusTxt.hidden = false;
      } else {
        retailStatusTxt.textContent = '';
        retailStatusTxt.hidden = true;
      }

      payerField.hidden = true;
      payerField.style.display = 'none';
      payerInput.value = '';
      payerInput.disabled = true;
      partnerDropdown.hidden = true;
      createPartnerPanel.hidden = true;
      state.showCreatePartner = false;
      partnerStatusTxt.textContent = '';
      partnerStatusTxt.hidden = true;
    } else {
      retailField.hidden = true;
      retailField.style.display = 'none';
      retailInput.value = '';
      retailInput.disabled = true;
      retailDropdown.hidden = true;
      createRetailPanel.hidden = true;
      state.showCreateRetail = false;
      retailStatusTxt.textContent = '';
      retailStatusTxt.hidden = true;

      payerField.hidden = false;
      payerField.style.display = '';
      payerInput.disabled = false;
      payerInput.placeholder = 'Chọn hoặc tìm CTV/Đại lý (tên, SĐT, mã C/D...)';
      if (state.ctvName && !payerInput.value.trim()) {
        payerInput.value = state.ctvProfileCode ? `${state.ctvName} (${state.ctvProfileCode})` : state.ctvName;
      }
      const typeLbl = formatDetailedCustomerTypeLabel(state.partnerCustomerType || 'CTV_AGENCY');
      cpTitle.textContent = 'Tạo mới Cộng tác viên/Đại lý tại chỗ';
      if (state.ctvName) {
        partnerStatusTxt.textContent = `${typeLbl}${state.ctvProfileCode ? ` · ${state.ctvProfileCode}` : ''} · ${state.ctvName}`;
        partnerStatusTxt.style.color = '#047857';
        partnerStatusTxt.hidden = false;
      } else if (state.ctvUnidentified) {
        partnerStatusTxt.textContent = 'Chưa xác định CTV';
        partnerStatusTxt.style.color = '#B45309';
        partnerStatusTxt.hidden = false;
      } else {
        partnerStatusTxt.textContent = '';
        partnerStatusTxt.hidden = true;
      }
    }
    retailInput.title = retailInput.value || '';
    payerInput.title = payerInput.value || '';
  }

  async function doRetailSearch(q) {
    if (state.customerMode !== 'RETAIL') {
      retailDropdown.hidden = true;
      return;
    }
    if (!ctx.client || typeof ctx.client.searchCustomers !== 'function') return;
    const seq = ++retailSearchSeq;
    try {
      const res = await ctx.client.searchCustomers(q, { customerType: 'RETAIL', limit: 100 });
      if (destroyed || seq !== retailSearchSeq || state.customerMode !== 'RETAIL') return;
      const rawRows = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      const rows = filterDetailedCustomersByMode(rawRows, 'RETAIL', q);
      retailDropdown.innerHTML = '';
      if (!rows.length) {
        const empty = doc.createElement('div');
        empty.className = 'ops-combo-item ops-combo-empty-hint';
        empty.style.whiteSpace = 'pre-line';
        empty.textContent = 'Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!';
        retailDropdown.appendChild(empty);
      } else {
        for (const c of rows.slice(0, 12)) {
          const b = doc.createElement('button');
          b.type = 'button';
          b.className = 'ops-combo-item';
          const rName = c.aliasName || c.displayName || c.defaultGuestRepName || c.officialName || c.name || 'Chưa rõ tên';
          const rCode = c.profileCode || c.customerCode || c.customerId || '';
          const tEl = doc.createElement('span');
          tEl.className = 'ops-combo-title';
          tEl.textContent = rCode ? `${rName} · Khách lẻ · ${rCode}` : `${rName} · Khách lẻ`;
          const mEl = doc.createElement('span');
          mEl.className = 'ops-combo-meta';
          mEl.textContent = [c.phone || 'Chưa có SĐT', c.email || ''].filter(Boolean).join(' · ');
          b.append(tEl, mEl);
          b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            applySelectedRetailCustomer(c);
          });
          retailDropdown.appendChild(b);
        }
      }
      retailDropdown.hidden = false;
    } catch (_) {
      retailDropdown.hidden = true;
    }
  }

  retailInput.addEventListener('input', () => {
    if (state.customerMode !== 'RETAIL') {
      retailInput.value = '';
      return;
    }
    state.retailCustomerName = retailInput.value;
    state.retailProfileCode = '';
    state.retailCustomerId = '';
    state.customerId = '';
    clearTimeout(retailSearchTimer);
    const q = retailInput.value.trim();
    retailSearchTimer = setTimeout(() => doRetailSearch(q), 180);
    syncGuestCardUi();
    resetSubmissionKey();
  });
  retailInput.addEventListener('focus', () => {
    if (state.customerMode === 'RETAIL') doRetailSearch(state.retailCustomerId ? '' : retailInput.value.trim());
  });
  retailInput.addEventListener('click', () => {
    if (state.customerMode === 'RETAIL' && retailDropdown.hidden) doRetailSearch(state.retailCustomerId ? '' : retailInput.value.trim());
  });
  retailInput.addEventListener('blur', () => {
    setTimeout(() => { retailDropdown.hidden = true; }, 160);
  });

  crSaveBtn.addEventListener('click', async () => {
    const rName = crNameInp.value.trim();
    const rPhone = crPhoneInp.value.trim();
    const rEmail = crEmailInp.value.trim();
    if (!rName) {
      ctx.onToast?.('Vui lòng nhập Tên khách lẻ.', 'warn');
      crNameInp.focus();
      return;
    }
    if (!rPhone) {
      ctx.onToast?.('Vui lòng nhập Số điện thoại bắt buộc.', 'warn');
      crPhoneInp.focus();
      return;
    }
    const cleanSourceKey = normalizeStrictOrderCustomerSourceKey(state.customerSource);
    if (!cleanSourceKey) {
      ctx.onToast?.('Vui lòng chọn Nguồn khách hàng (bắt buộc) trước khi tạo khách mới.', 'warn');
      customerSourceSelect.classList.add('is-empty');
      customerSourceSelect.focus();
      return;
    }
    if (crSaveBtn.disabled) return;
    crSaveBtn.disabled = true;
    crDupSlot.hidden = true;
    crDupSlot.innerHTML = '';
    try {
      const res = await ctx.client.createCustomer({
        strictRequired: true,
        customerType: 'RETAIL',
        name: rName,
        aliasName: rName,
        defaultGuestRepName: rName,
        phone: rPhone,
        email: rEmail,
        customerSource: cleanSourceKey,
        sourceChannel: cleanSourceKey
      });
      if (destroyed) return;
      const created = res?.customer || res?.data || res || {};
      applySelectedRetailCustomer({
        ...created,
        customerId: created.customerId || created.id || '',
        profileCode: created.profileCode || created.customerCode || '',
        customerType: 'RETAIL',
        aliasName: created.aliasName || created.displayName || rName,
        defaultGuestRepName: created.defaultGuestRepName || rName,
        name: created.name || rName,
        phone: created.phone || rPhone
      });
      ctx.onToast?.(res?.notice || 'Đã tạo mới Khách lẻ và gắn ngay vào đơn.', 'success');
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.code || err?.payload?.error || '').toUpperCase();
      const singleEx = err?.payload?.existingCustomer || err?.existingCustomer || null;
      const existingList = Array.isArray(err?.payload?.existingCustomers)
        ? err.payload.existingCustomers
        : (Array.isArray(err?.existingCustomers)
          ? err.existingCustomers
          : (Array.isArray(err?.payload?.matches)
            ? err.payload.matches
            : (singleEx ? [singleEx] : [])));
      if (err?.status === 409 || errCode === 'CUSTOMER_ALREADY_IN_YOUR_LIST' || errCode.includes('DUPLICATE') || existingList.length > 0) {
        if (existingList.length) {
          crDupSlot.hidden = false;
          const warn = doc.createElement('div');
          warn.className = 'ops-alert ops-alert-amber';
          warn.style.marginBottom = '0';
          const wTitle = doc.createElement('div');
          wTitle.style.fontWeight = '700';
          wTitle.textContent = err?.message || 'Số điện thoại này đã có trong danh sách của bạn — chọn dùng hồ sơ cũ:';
          warn.appendChild(wTitle);
          for (const ex of existingList) {
            const row = doc.createElement('div');
            row.style.display = 'flex';
            row.style.alignItems = 'center';
            row.style.justifyContent = 'space-between';
            row.style.gap = '8px';
            row.style.marginTop = '6px';
            const info = doc.createElement('span');
            info.style.fontSize = '12.5px';
            const exCode = ex.profileCode || ex.customerCode || ex.customerId || '';
            const exName = ex.aliasName || ex.defaultGuestRepName || ex.name || 'Hồ sơ cũ';
            info.textContent = `${exName} · ${formatDetailedCustomerTypeLabel(ex.customerType)}${exCode ? ` · ${exCode}` : ''} · ${ex.phone || rPhone}`;
            const useBtn = doc.createElement('button');
            useBtn.type = 'button';
            useBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
            useBtn.setAttribute('data-action', 'use-existing-retail');
            useBtn.textContent = 'Dùng hồ sơ này';
            useBtn.addEventListener('click', () => applySelectedRetailCustomer(ex));
            row.append(info, useBtn);
            warn.appendChild(row);
          }
          crDupSlot.appendChild(warn);
        } else {
          const exCode = err?.payload?.existingProfileCode ? ` (${err.payload.existingProfileCode})` : '';
          ctx.onToast?.(`Số điện thoại này đã có trong danh sách khách của bạn${exCode}. Vui lòng chọn từ ô tìm kiếm.`, 'warn');
          doRetailSearch(rPhone);
        }
      } else {
        ctx.onToast?.(err?.message || 'Không thể tạo hồ sơ khách lẻ.', 'error');
      }
    } finally {
      if (!destroyed) crSaveBtn.disabled = false;
    }
  });

  async function doPartnerSearch(q) {
    if (state.customerMode !== 'CTV_AGENCY') {
      partnerDropdown.hidden = true;
      return;
    }
    if (!ctx.client || typeof ctx.client.searchCustomers !== 'function') return;
    const seq = ++partnerSearchSeq;
    try {
      const res = await ctx.client.searchCustomers(q, { customerType: 'ALL', customerMode: 'CTV_AGENCY', limit: 100 });
      if (destroyed || seq !== partnerSearchSeq || state.customerMode !== 'CTV_AGENCY') return;
      const rawRows = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      const rows = filterDetailedCustomersByMode(rawRows, 'CTV_AGENCY', q);
      partnerDropdown.innerHTML = '';
      if (!rows.length) {
        const empty = doc.createElement('div');
        empty.className = 'ops-combo-item ops-combo-empty-hint';
        empty.style.whiteSpace = 'pre-line';
        empty.textContent = 'Ko tìm thấy CTV/ khách?\nNhập để tạo ngay!';
        partnerDropdown.appendChild(empty);
      } else {
        for (const c of rows.slice(0, 12)) {
          const b = doc.createElement('button');
          b.type = 'button';
          b.className = 'ops-combo-item';
          const pName = c.aliasName || c.displayName || c.ctvName || c.defaultGuestRepName || c.name || 'Chưa rõ tên';
          const pCode = c.profileCode || c.customerCode || c.customerId || '';
          const pTypeLbl = formatDetailedCustomerTypeLabel(c.customerType);
          const tEl = doc.createElement('span');
          tEl.className = 'ops-combo-title';
          tEl.textContent = pCode ? `${pName} · ${pTypeLbl} · ${pCode}` : `${pName} · ${pTypeLbl}`;
          const mEl = doc.createElement('span');
          mEl.className = 'ops-combo-meta';
          mEl.textContent = [c.phone || 'Chưa có SĐT', c.email || ''].filter(Boolean).join(' · ');
          b.append(tEl, mEl);
          b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            applySelectedPartner(c);
          });
          partnerDropdown.appendChild(b);
        }
      }
      partnerDropdown.hidden = false;
    } catch (_) {
      partnerDropdown.hidden = true;
    }
  }

  payerInput.addEventListener('input', () => {
    if (state.customerMode !== 'CTV_AGENCY') {
      state.ctvName = '';
      state.payerName = '';
      payerInput.value = '';
      return;
    }
    state.ctvName = payerInput.value;
    state.payerName = payerInput.value;
    state.ctvProfileCode = '';
    state.partnerCustomerId = '';
    state.agencyId = '';
    state.ctvUid = '';
    state.customerId = '';
    if (state.ctvName.trim()) state.ctvUnidentified = false;
    clearTimeout(partnerSearchTimer);
    const q = payerInput.value.trim();
    partnerSearchTimer = setTimeout(() => doPartnerSearch(q), 180);
    syncGuestCardUi();
    resetSubmissionKey();
  });
  payerInput.addEventListener('focus', () => {
    if (state.customerMode === 'CTV_AGENCY') doPartnerSearch(state.partnerCustomerId ? '' : payerInput.value.trim());
  });
  payerInput.addEventListener('click', () => {
    if (state.customerMode === 'CTV_AGENCY' && partnerDropdown.hidden) doPartnerSearch(state.partnerCustomerId ? '' : payerInput.value.trim());
  });
  payerInput.addEventListener('blur', () => {
    setTimeout(() => { partnerDropdown.hidden = true; }, 160);
  });

  cpSaveBtn.addEventListener('click', async () => {
    const pSubType = cpSubTypeSel.value === 'AGENCY' ? 'AGENCY' : 'CTV';
    const pName = cpNameInp.value.trim();
    const pPhone = cpPhoneInp.value.trim();
    const pEmail = cpEmailInp.value.trim();
    if (!pName) {
      ctx.onToast?.('Vui lòng nhập Tên Cộng tác viên/Đại lý.', 'warn');
      cpNameInp.focus();
      return;
    }
    if (!pPhone) {
      ctx.onToast?.('Vui lòng nhập Số điện thoại bắt buộc.', 'warn');
      cpPhoneInp.focus();
      return;
    }
    const cleanPartnerSourceKey = normalizeStrictOrderCustomerSourceKey(state.customerSource);
    if (!cleanPartnerSourceKey) {
      ctx.onToast?.('Vui lòng chọn Nguồn khách hàng (bắt buộc) trước khi tạo khách mới.', 'warn');
      customerSourceSelect.classList.add('is-empty');
      customerSourceSelect.focus();
      return;
    }
    if (cpSaveBtn.disabled) return;
    cpSaveBtn.disabled = true;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
    try {
      const res = await ctx.client.createCustomer({
        strictRequired: true,
        customerType: pSubType,
        name: pName,
        aliasName: pName,
        defaultGuestRepName: pName,
        ctvName: pName,
        phone: pPhone,
        email: pEmail,
        customerSource: cleanPartnerSourceKey,
        sourceChannel: cleanPartnerSourceKey
      });
      if (destroyed) return;
      const created = res?.customer || res?.data || res || {};
      const resolvedPartnerType = normalizeDetailedCustomerType(created.customerType || pSubType) === 'AGENCY' ? 'AGENCY' : 'CTV';
      applySelectedPartner({
        ...created,
        customerId: created.customerId || created.id || '',
        profileCode: created.profileCode || created.customerCode || '',
        customerType: resolvedPartnerType,
        aliasName: created.aliasName || created.displayName || pName,
        ctvName: created.ctvName || created.name || pName,
        defaultGuestRepName: created.defaultGuestRepName || pName,
        ctvUid: created.ctvUid || '',
        phone: created.phone || pPhone
      });
      ctx.onToast?.(res?.notice || `Đã tạo mới ${formatDetailedCustomerTypeLabel(resolvedPartnerType)} và gắn ngay vào đơn.`, 'success');
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.code || err?.payload?.error || '').toUpperCase();
      const singleEx = err?.payload?.existingCustomer || err?.existingCustomer || null;
      const existingList = Array.isArray(err?.payload?.existingCustomers)
        ? err.payload.existingCustomers
        : (Array.isArray(err?.existingCustomers)
          ? err.existingCustomers
          : (Array.isArray(err?.payload?.matches)
            ? err.payload.matches
            : (singleEx ? [singleEx] : [])));
      if (err?.status === 409 || errCode === 'CUSTOMER_ALREADY_IN_YOUR_LIST' || errCode.includes('DUPLICATE') || existingList.length > 0) {
        if (existingList.length) {
          cpDupSlot.hidden = false;
          const warn = doc.createElement('div');
          warn.className = 'ops-alert ops-alert-amber';
          warn.style.marginBottom = '0';
          const wTitle = doc.createElement('div');
          wTitle.style.fontWeight = '700';
          wTitle.textContent = err?.message || 'Số điện thoại này đã có trong danh sách của bạn — chọn dùng hồ sơ cũ:';
          warn.appendChild(wTitle);
          for (const ex of existingList) {
            const row = doc.createElement('div');
            row.style.display = 'flex';
            row.style.alignItems = 'center';
            row.style.justifyContent = 'space-between';
            row.style.gap = '8px';
            row.style.marginTop = '6px';
            const info = doc.createElement('span');
            info.style.fontSize = '12.5px';
            const exCode = ex.profileCode || ex.customerCode || ex.customerId || '';
            const exName = ex.aliasName || ex.ctvName || ex.defaultGuestRepName || ex.name || 'Hồ sơ cũ';
            info.textContent = `${exName} · ${formatDetailedCustomerTypeLabel(ex.customerType)}${exCode ? ` · ${exCode}` : ''} · ${ex.phone || pPhone}`;
            const useBtn = doc.createElement('button');
            useBtn.type = 'button';
            useBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
            useBtn.setAttribute('data-action', 'use-existing-partner');
            useBtn.textContent = 'Dùng hồ sơ này';
            useBtn.addEventListener('click', () => applySelectedPartner(ex));
            row.append(info, useBtn);
            warn.appendChild(row);
          }
          cpDupSlot.appendChild(warn);
        } else {
          const exCode = err?.payload?.existingProfileCode ? ` (${err.payload.existingProfileCode})` : '';
          ctx.onToast?.(`Số điện thoại này đã có trong danh sách của bạn${exCode}. Vui lòng chọn từ ô tìm kiếm.`, 'warn');
          doPartnerSearch(pPhone);
        }
      } else {
        ctx.onToast?.(err?.message || 'Không thể tạo hồ sơ Cộng tác viên/Đại lý.', 'error');
      }
    } finally {
      if (!destroyed) cpSaveBtn.disabled = false;
    }
  });

  payerField.append(payerLbl, payerInput, partnerDropdown, partnerStatusTxt);
  gRow1.append(custTypeField, retailField, payerField, guestNameField, phoneField, customerSourceField);

  custTypeSelect.addEventListener('change', () => {
    const nextMode = normalizeDetailedCustomerMode(custTypeSelect.value);
    state.customerMode = nextMode;
    custTypeSelect.value = nextMode;
    if (nextMode === 'RETAIL') {
      // Đổi sang Khách lẻ -> XÓA SẠCH ngay mọi liên kết CTV/Đại lý cũ
      clearPartnerLinksState();
      state.customerType = 'RETAIL';
      state.customerId = state.retailCustomerId || '';
    } else {
      // Đổi sang Cộng tác viên/Đại lý -> XÓA SẠCH ngay mọi liên kết Khách lẻ cũ
      clearRetailLinksState();
      state.partnerCustomerType = state.partnerCustomerType === 'AGENCY' ? 'AGENCY' : 'CTV';
      state.customerType = state.partnerCustomerType;
      state.customerId = state.partnerCustomerId || '';
    }
    syncPartnerFieldUi();
    syncGuestCardUi();
    renderQuoteBanner();
    resetSubmissionKey();
  });
  syncPartnerFieldUi();

  // M09-A & M09-C: Tên đơn hàng gọn ở cuối card Khách hàng (full-width trên Mobile IMG_16, cùng hàng với NL/TE/EB trên Desktop IMG_17)
  const orderNameField = doc.createElement('div');
  orderNameField.className = 'ops-field ops-do-order-name-field';
  orderNameField.setAttribute('data-order-name-field', 'true');
  const orderNameLbl = doc.createElement('label');
  orderNameLbl.className = 'ops-label';
  orderNameLbl.textContent = 'Tên đơn hàng';
  const orderNameWrap = doc.createElement('div');
  orderNameWrap.className = 'ops-do-clearable-input';
  const orderNameInputRef = doc.createElement('input');
  orderNameInputRef.type = 'text';
  orderNameInputRef.className = 'ops-input';
  orderNameInputRef.setAttribute('data-field', 'orderName');
  orderNameInputRef.setAttribute('data-order-name-locked', state.orderNameLocked ? 'true' : 'false');
  orderNameInputRef.placeholder = 'Tự gợi ý hoặc nhập tên đơn';
  orderNameInputRef.value = state.orderName;
  orderNameInputRef.addEventListener('input', () => {
    state.orderName = orderNameInputRef.value;
    state.orderNameLocked = true;
    lastAutoOrderName = '';
    orderNameInputRef.setAttribute('data-order-name-locked', 'true');
    resetSubmissionKey();
  });
  const clearOrderNameBtn = doc.createElement('button');
  clearOrderNameBtn.type = 'button';
  clearOrderNameBtn.className = 'ops-do-clear-btn';
  clearOrderNameBtn.setAttribute('data-action', 'clear-order-name');
  clearOrderNameBtn.setAttribute('aria-label', 'Xóa sạch tên đơn hàng và giữ nhập tay');
  clearOrderNameBtn.textContent = '\u00d7';
  clearOrderNameBtn.addEventListener('click', () => {
    state.orderName = '';
    state.orderNameLocked = true;
    lastAutoOrderName = '';
    orderNameInputRef.value = '';
    orderNameInputRef.setAttribute('data-order-name-locked', 'true');
    orderNameInputRef.focus();
    resetSubmissionKey();
  });
  orderNameWrap.append(orderNameInputRef, clearOrderNameBtn);
  const createDetailedGuideBtn = (extraCls = '') => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `ops-do-help-btn${extraCls ? ` ${extraCls}` : ''}`;
    btn.textContent = '?';
    btn.setAttribute('data-action', 'open-role-guide');
    btn.setAttribute('data-guide-trigger', 'create-order');
    btn.setAttribute('aria-label', 'Hướng dẫn màn Tạo đơn chi tiết');
    btn.setAttribute('title', 'Hướng dẫn màn Tạo đơn chi tiết');
    btn.addEventListener('click', (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (typeof ctx.openRoleGuide === 'function') ctx.openRoleGuide();
    });
    return btn;
  };
  const orderNameReqWrap = doc.createElement('span');
  orderNameReqWrap.className = 'ops-do-order-name-req-wrap';
  const orderNameReqSpan = doc.createElement('span');
  orderNameReqSpan.className = 'ops-do-order-name-req';
  orderNameReqSpan.textContent = '* Thông tin bắt buộc';
  orderNameReqWrap.append(orderNameReqSpan, createDetailedGuideBtn('ops-do-help-btn-desktop'));
  orderNameField.append(orderNameLbl, orderNameWrap, orderNameReqWrap);

  // Optional internal note
  const noteField = doc.createElement('div');
  noteField.className = 'ops-field';
  const noteLbl = doc.createElement('label');
  noteLbl.className = 'ops-label';
  noteLbl.textContent = 'Ghi chú nội bộ';
  const noteInput = doc.createElement('textarea');
  noteInput.className = 'ops-textarea';
  noteInput.rows = 3;
  noteInput.setAttribute('data-field', 'internalNote');
  noteInput.placeholder = 'Nhập ghi chú nội bộ...';
  noteInput.value = state.internalNote;
  noteInput.disabled = readOnly;
  noteInput.addEventListener('input', () => {
    state.internalNote = noteInput.value;
    resetSubmissionKey();
  });
  noteField.append(noteLbl, noteInput);

  // Dán mã báo giá BG... (#4) inside Topbar Internal Code section (hidden = true until a quote is loaded -> 0px empty box!)
  const quoteBar = doc.createElement('div');
  quoteBar.className = 'ops-inline-panel';
  quoteBar.setAttribute('data-quote-lookup-box', 'true');
  quoteBar.style.marginTop = '10px';
  quoteBar.style.padding = '10px 12px';
  quoteBar.style.gap = '8px';
  quoteBar.hidden = !Boolean(state.sourceQuoteCode);

  const quoteInpRow = doc.createElement('div');
  quoteInpRow.style.display = 'flex';
  quoteInpRow.style.flexWrap = 'wrap';
  quoteInpRow.style.alignItems = 'flex-end';
  quoteInpRow.style.gap = '8px';
  quoteInpRow.hidden = true;

  const quoteField = doc.createElement('div');
  quoteField.className = 'ops-field';
  quoteField.style.flex = '1 1 200px';
  const quoteLbl = doc.createElement('label');
  quoteLbl.className = 'ops-label';
  quoteLbl.textContent = 'Dán mã báo giá';
  const quoteCodeInput = doc.createElement('input');
  quoteCodeInput.type = 'text';
  quoteCodeInput.className = 'ops-input';
  quoteCodeInput.setAttribute('data-field', 'quoteCodeInput');
  quoteCodeInput.placeholder = 'VD: BG000001';
  quoteCodeInput.value = state.sourceQuoteCode;
  quoteField.append(quoteLbl, quoteCodeInput);

  const quoteLookupBtn = doc.createElement('button');
  quoteLookupBtn.type = 'button';
  quoteLookupBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  quoteLookupBtn.setAttribute('data-action', 'lookup-quote-code');
  quoteLookupBtn.style.height = '40px';
  quoteLookupBtn.textContent = 'Lấy báo giá';
  quoteInpRow.append(quoteField, quoteLookupBtn);

  const quoteBannerSlot = doc.createElement('div');
  quoteBannerSlot.setAttribute('data-quote-feedback', 'true');
  quoteBannerSlot.style.display = 'flex';
  quoteBannerSlot.style.flexDirection = 'column';
  quoteBannerSlot.style.gap = '6px';
  quoteBannerSlot.hidden = true;
  quoteBar.append(quoteInpRow, quoteBannerSlot);

  function renderQuoteBanner() {
    quoteBannerSlot.innerHTML = '';
    const hasQuote = Boolean(state.sourceQuoteCode);
    quoteBannerSlot.hidden = !hasQuote;
    quoteBar.hidden = !hasQuote;
    if (!hasQuote) return;

    const info = doc.createElement('div');
    info.className = 'ops-alert ops-alert-blue';
    info.style.marginBottom = '0';
    info.textContent = `Đã nạp mã báo giá ${state.sourceQuoteCode}${state.quotedBaseCtvTotal > 0 ? ` · Phải thu Times (giá CTV gốc): ${formatVnd(state.quotedBaseCtvTotal)}` : ''}`;
    quoteBannerSlot.appendChild(info);

    if (state.quotedClientSellingTotal > 0) {
      const refLine = doc.createElement('div');
      refLine.className = 'ops-help';
      refLine.setAttribute('data-quote-client-selling', 'true');
      refLine.style.fontWeight = '700';
      refLine.style.color = '#374151';
      refLine.textContent = `Giá CTV báo khách (tham khảo): ${formatVnd(state.quotedClientSellingTotal)}`;
      quoteBannerSlot.appendChild(refLine);
    }

    if (state.ctvUnidentified) {
      const unid = doc.createElement('div');
      unid.className = 'ops-alert ops-alert-amber';
      unid.setAttribute('data-quote-unidentified-ctv', 'true');
      unid.style.marginBottom = '0';
      unid.textContent = 'Chưa xác định CTV trên mã báo giá này — chọn CTV ở mục "CTV/ Đại lý" hoặc giữ nhãn nội bộ "Chưa xác định CTV".';
      quoteBannerSlot.appendChild(unid);
    }

    if (state.quoteIsStale) {
      const stale = doc.createElement('div');
      stale.className = 'ops-alert ops-alert-amber';
      stale.setAttribute('data-quote-stale-warning', 'true');
      stale.style.marginBottom = '0';
      stale.textContent = 'Cảnh báo: Báo giá này đã cũ hoặc có thể đã thay đổi giá — vui lòng kiểm tra lại trước khi lưu đơn.';
      quoteBannerSlot.appendChild(stale);
    }

    if (state.quoteLinkedOrderCode) {
      const linked = doc.createElement('div');
      linked.className = 'ops-alert ops-alert-amber';
      linked.setAttribute('data-quote-linked-warning', 'true');
      linked.style.marginBottom = '0';
      linked.style.display = 'flex';
      linked.style.flexDirection = 'column';
      linked.style.gap = '6px';
      const lTxt = doc.createElement('div');
      lTxt.textContent = `Mã báo giá ${state.sourceQuoteCode} đã gắn với đơn ${state.quoteLinkedOrderCode}.`;
      const lActs = doc.createElement('div');
      lActs.style.display = 'flex';
      lActs.style.flexWrap = 'wrap';
      lActs.style.alignItems = 'center';
      lActs.style.gap = '8px';
      const openOldBtn = doc.createElement('button');
      openOldBtn.type = 'button';
      openOldBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      openOldBtn.setAttribute('data-action', 'open-linked-order');
      openOldBtn.textContent = `Mở đơn hiện có (${state.quoteLinkedOrderCode})`;
      openOldBtn.addEventListener('click', () => {
        if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(state.quoteLinkedOrderCode);
        else if (typeof ctx.navigate === 'function') ctx.navigate('order-detail', { orderCode: state.quoteLinkedOrderCode });
      });
      const reuseLbl = doc.createElement('label');
      reuseLbl.style.display = 'inline-flex';
      reuseLbl.style.alignItems = 'center';
      reuseLbl.style.gap = '6px';
      reuseLbl.style.fontSize = '12px';
      reuseLbl.style.fontWeight = '600';
      const reuseChk = doc.createElement('input');
      reuseChk.type = 'checkbox';
      reuseChk.setAttribute('data-field', 'allowReuseQuoteCode');
      reuseChk.checked = state.allowReuseQuoteCode;
      reuseChk.addEventListener('change', () => {
        state.allowReuseQuoteCode = reuseChk.checked;
        resetSubmissionKey();
      });
      reuseLbl.append(reuseChk, doc.createTextNode('Xác nhận dùng lại cho giao dịch khác'));
      lActs.append(openOldBtn, reuseLbl);
      linked.append(lTxt, lActs);
      quoteBannerSlot.appendChild(linked);
    }
  }

  async function handleLookupQuoteDetailed() {
    const rawCode = quoteCodeInput.value.trim().toUpperCase();
    if (!rawCode) {
      ctx.onToast?.('Vui lòng dán mã báo giá (VD: BG000001).', 'warn');
      quoteCodeInput.focus();
      return;
    }
    if (!ctx.client || typeof ctx.client.lookupQuoteByCode !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tra cứu mã báo giá.', 'warn');
      return;
    }
    quoteLookupBtn.disabled = true;
    quoteLookupBtn.textContent = 'Đang lấy...';
    showError('');
    try {
      const res = await ctx.client.lookupQuoteByCode(rawCode);
      if (destroyed) return;
      const q = res?.quote || res?.data || res || {};
      const quoteCode = String(q.quoteCode || rawCode).trim().toUpperCase();
      const baseCtvTotal = Math.max(0, Math.round(Number(q.baseCtvTotal ?? q.ctvTotal ?? 0) || 0));
      const clientSellingTotal = Math.max(0, Math.round(Number(q.clientSellingTotal ?? q.grandTotal ?? 0) || 0));
      const hasCtvIdentity = Boolean(q.ctvUid || q.ctvProfileCode || q.ctvName);

      state.sourceQuoteCode = quoteCode;
      state.sourceQuoteVersion = Number(q.quoteVersion || q.version || 1);
      state.quotedBaseCtvTotal = baseCtvTotal;
      state.quotedClientSellingTotal = clientSellingTotal;
      state.quoteLinkedOrderCode = String(q.linkedOrderCode || '').trim().toUpperCase();
      state.quoteIsStale = Boolean(q.isStale === true || q.expired === true || q.priceChanged === true);
      state.allowReuseQuoteCode = false;
      quoteCodeInput.value = quoteCode;

      clearRetailLinksState();
      state.customerMode = 'CTV_AGENCY';
      state.partnerCustomerType = normalizeDetailedCustomerType(q.customerType) === 'AGENCY' ? 'AGENCY' : 'CTV';
      state.customerType = state.partnerCustomerType;
      custTypeSelect.value = 'CTV_AGENCY';
      if (hasCtvIdentity) {
        state.ctvUid = String(q.ctvUid || '');
        state.ctvName = String(q.ctvName || '');
        state.ctvProfileCode = String(q.ctvProfileCode || '');
        state.payerName = state.ctvName;
        state.ctvUnidentified = false;
      } else {
        state.ctvUid = '';
        state.ctvName = '';
        state.ctvProfileCode = '';
        state.payerName = '';
        state.ctvUnidentified = true;
      }
      state.guestEditorOpen = true;
      syncPartnerFieldUi();

      const hotels = Array.isArray(q.hotels) && q.hotels.length
        ? q.hotels
        : (q.hotelName ? [{
          hotelName: q.hotelName,
          hotelId: q.hotelId || '',
          fromDate: q.fromDate || '',
          toDate: q.toDate || '',
          adults: q.adults,
          children: q.children,
          childAges: q.childAges,
          rooms: Array.isArray(q.rooms) ? q.rooms : []
        }] : []);

      if (hotels.length > 0) {
        const nextServices = hotels.map((h, idx) => {
          const ci = String(h.fromDate || h.checkIn || q.fromDate || todayIsoPlus(3)).slice(0, 10);
          const co = String(h.toDate || h.checkOut || q.toDate || addDaysIso(ci, 2)).slice(0, 10);
          const nts = Math.max(1, diffCalendarNights(ci, co) || 1);
          const hRooms = Array.isArray(h.rooms) && h.rooms.length ? h.rooms : [{ roomName: h.roomName || '', qty: 1 }];
          const roomLines = hRooms.map((r, rIdx) => {
            const qty = Math.max(1, Number(r.qty || r.rooms || 1));
            let unitSell = Number.isFinite(Number(r.ctvUnitPrice ?? r.baseUnitSell))
              ? Math.max(0, Math.round(Number(r.ctvUnitPrice ?? r.baseUnitSell)))
              : null;
            if (unitSell === null && hotels.length === 1 && hRooms.length === 1 && idx === 0 && rIdx === 0 && baseCtvTotal > 0) {
              unitSell = Math.round(baseCtvTotal / (qty * nts));
            }
            return {
              roomName: String(r.roomName || r.name || ''),
              qty,
              bedType: normalizeDetailedBedType(r.bedType),
              unitSell
            };
          });
          const supMatch = suppliersCache.find((s) => (
            (h.hotelId && String(s.catalogHotelId || s.facilityId || s.hotelId || '').trim().toLowerCase() === String(h.hotelId).trim().toLowerCase())
            || (h.hotelName && foldDetailedVi(s.name || s.supplierName || '') === foldDetailedVi(h.hotelName))
          ));
          const info = supMatch ? extractVerifiedSupplierEmails(supMatch) : null;
          return createServiceDraft({
            serviceType: 'hotel',
            selectedSupplier: supMatch || null,
            supplierCode: supMatch ? String(supMatch.supplierCode || supMatch.code || '') : '',
            supplierName: supMatch ? String(supMatch.name || supMatch.supplierName || '') : String(h.hotelName || ''),
            facilityId: supMatch ? String(supMatch.catalogHotelId || supMatch.facilityId || supMatch.hotelId || '') : String(h.hotelId || ''),
            verifiedSupplierEmail: info?.verified ? info.to : '',
            verifiedSupplierCc: info?.verified ? info.ccList : [],
            emailStatusLabel: info?.verified ? (info.statusLabel || 'Đã xác minh') : '',
            bookingEmail: info?.verified ? info.to : '',
            bookingCcText: info?.verified ? normalizeDetailedSupplierCcSemicolon(info.ccList, info.to) : '',
            checkIn: ci,
            checkOut: co,
            adults: Math.max(1, Number(h.adults ?? q.adults ?? 2)),
            children: Math.max(0, Number(h.children ?? q.children ?? 0)),
            childAgesText: normalizeChildAgesText(h.childAges ?? q.childAges ?? ''),
            roomLines,
            expanded: true
          });
        });
        state.services = nextServices;
        for (const svc of state.services) {
          if (svc.serviceType === 'hotel' && (svc.selectedSupplier || svc.supplierCode || svc.facilityId || svc.supplierName)) {
            loadRoomTypesForService(svc, svc.selectedSupplier);
          }
          kickSvcPriceLookups(svc, 'init');
        }
      }

      if (baseCtvTotal > 0) {
        const curTotals = computeOrderTotals();
        if (curTotals.servicesSellingTotal !== baseCtvTotal) {
          state.initialQuickReceivable = baseCtvTotal;
          rQuickOrig.row.hidden = false;
          rQuickOrig.val.textContent = formatVnd(baseCtvTotal);
        }
      }

      syncAutoOrderName();
      syncGuestCardUi();
      renderQuoteBanner();
      renderServices();
      updateTotalsUi();
      resetSubmissionKey();
      ctx.onToast?.(`Đã nạp báo giá ${quoteCode} (${state.services.length} dịch vụ).`, 'success');
    } catch (err) {
      if (!destroyed) showError(err?.message || `Không tìm thấy mã báo giá ${rawCode}.`);
    } finally {
      if (!destroyed) {
        quoteLookupBtn.disabled = false;
        quoteLookupBtn.textContent = 'Lấy báo giá';
      }
    }
  }

  quoteLookupBtn.addEventListener('click', () => handleLookupQuoteDetailed());
  quoteCodeInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      handleLookupQuoteDetailed();
    }
  });

  // V10 Customer Pax Row (NL / TE / EB -> ONLY renders exact N child age & M infant age slots when > 0)
  const guestPaxWrap = doc.createElement('div');
  guestPaxWrap.className = 'ops-do-guest-pax-wrap';
  guestPaxWrap.setAttribute('data-guest-pax-section', 'true');
  const guestPaxRow = doc.createElement('div');
  guestPaxRow.className = 'ops-do-guest-pax-row';
  guestPaxRow.setAttribute('data-guest-pax-row', 'true');

  const guestAgeSlotsHost = doc.createElement('div');
  guestAgeSlotsHost.className = 'ops-do-age-slots-grid';
  guestAgeSlotsHost.setAttribute('data-guest-age-slots', 'true');
  guestAgeSlotsHost.hidden = true;

  function syncGuestAgeSlotsToServices() {
    const childAgesJoined = state.guestChildren > 0
      ? state.guestChildAgeSlots.slice(0, state.guestChildren).map((s) => String(s || '').trim()).filter(Boolean).join(', ')
      : '';
    for (const svc of state.services) {
      if (isGroupCommissionServiceTypeV10(svc.serviceType)) continue;
      svc.adults = state.guestAdults;
      svc.children = state.guestChildren;
      svc.infants = state.guestInfants;
      if (state.guestChildren <= 0) {
        svc.childAgesText = '';
      } else if (childAgesJoined) {
        svc.childAgesText = childAgesJoined;
      }
      updateServiceLiveUi(svc);
    }
  }

  function renderGuestAgeSlots() {
    guestAgeSlotsHost.innerHTML = '';
    const kids = Math.max(0, Math.floor(Number(state.guestChildren) || 0));
    const infs = Math.max(0, Math.floor(Number(state.guestInfants) || 0));
    while (state.guestChildAgeSlots.length < kids) state.guestChildAgeSlots.push('');
    state.guestChildAgeSlots.length = kids;
    while (state.guestInfantAgeSlots.length < infs) state.guestInfantAgeSlots.push('');
    state.guestInfantAgeSlots.length = infs;

    if (kids <= 0 && infs <= 0) {
      guestAgeSlotsHost.hidden = true;
      guestPaxRow.classList.remove('is-single-age-slot');
      return;
    }
    guestAgeSlotsHost.hidden = false;
    guestPaxRow.classList.toggle('is-single-age-slot', (kids + infs) === 1);

    for (let i = 0; i < kids; i += 1) {
      const slotF = doc.createElement('div');
      slotF.className = 'ops-field';
      const slotL = doc.createElement('label');
      slotL.className = 'ops-label';
      slotL.textContent = `Tuổi trẻ em ${i + 1}`;
      const slotI = doc.createElement('input');
      slotI.type = 'text';
      slotI.className = 'ops-input';
      slotI.setAttribute('data-guest-child-age-slot', String(i));
      slotI.placeholder = 'VD: 8';
      slotI.value = state.guestChildAgeSlots[i] || '';
      slotI.addEventListener('input', () => {
        state.guestChildAgeSlots[i] = slotI.value;
        syncGuestAgeSlotsToServices();
        resetSubmissionKey();
      });
      slotF.append(slotL, slotI);
      guestAgeSlotsHost.appendChild(slotF);
    }

    for (let j = 0; j < infs; j += 1) {
      const slotF = doc.createElement('div');
      slotF.className = 'ops-field';
      const slotL = doc.createElement('label');
      slotL.className = 'ops-label';
      slotL.textContent = `Tuổi em bé ${j + 1}`;
      const slotI = doc.createElement('input');
      slotI.type = 'text';
      slotI.className = 'ops-input';
      slotI.setAttribute('data-guest-infant-age-slot', String(j));
      slotI.placeholder = 'VD: 1';
      slotI.value = state.guestInfantAgeSlots[j] || '';
      slotI.addEventListener('input', () => {
        state.guestInfantAgeSlots[j] = slotI.value;
        resetSubmissionKey();
      });
      slotF.append(slotL, slotI);
      guestAgeSlotsHost.appendChild(slotF);
    }
  }

  function makeGuestPaxField(labelText, fieldKey, stateKey, minVal) {
    const f = doc.createElement('div');
    f.className = 'ops-field';
    const l = doc.createElement('label');
    l.className = 'ops-label';
    l.textContent = labelText;
    const stepper = doc.createElement('div');
    stepper.className = 'ops-do-stepper';

    const decBtn = doc.createElement('button');
    decBtn.type = 'button';
    decBtn.className = 'ops-do-step-btn';
    decBtn.setAttribute('aria-label', `Giảm ${labelText}`);
    decBtn.textContent = '-';

    const inp = doc.createElement('input');
    inp.type = 'number';
    inp.min = String(minVal);
    inp.max = '999';
    inp.className = 'ops-input';
    inp.setAttribute('data-field', fieldKey);
    inp.setAttribute('aria-label', labelText);
    inp.value = String(state[stateKey]);

    const incBtn = doc.createElement('button');
    incBtn.type = 'button';
    incBtn.className = 'ops-do-step-btn';
    incBtn.setAttribute('aria-label', `Tăng ${labelText}`);
    incBtn.textContent = '+';

    const applyPaxVal = (nextRaw) => {
      const raw = String(nextRaw ?? '').trim();
      const num = raw === '' ? minVal : Number(raw);
      const val = Number.isFinite(num) ? Math.max(minVal, Math.min(999, Math.floor(num))) : minVal;
      state[stateKey] = val;
      inp.value = String(val);
      renderGuestAgeSlots();
      syncGuestAgeSlotsToServices();
      resetSubmissionKey();
    };
    decBtn.addEventListener('click', () => applyPaxVal((Number(state[stateKey]) || minVal) - 1));
    incBtn.addEventListener('click', () => applyPaxVal((Number(state[stateKey]) || minVal) + 1));
    inp.addEventListener('input', () => applyPaxVal(inp.value));
    inp.addEventListener('change', () => applyPaxVal(inp.value));

    stepper.append(decBtn, inp, incBtn);
    f.append(l, stepper);
    return f;
  }

  guestPaxRow.append(
    makeGuestPaxField('Người lớn', 'guestAdults', 'guestAdults', 1),
    makeGuestPaxField('Trẻ em', 'guestChildren', 'guestChildren', 0),
    makeGuestPaxField('Em bé', 'guestInfants', 'guestInfants', 0)
  );
  const gRow2 = doc.createElement('div');
  gRow2.className = 'ops-do-guest-row2';
  gRow2.setAttribute('data-guest-row-2', 'true');
  gRow2.append(guestPaxRow, orderNameField);

  const guestDesktopRow = doc.createElement('div');
  guestDesktopRow.className = 'ops-do-guest-desktop-row';
  guestDesktopRow.setAttribute('data-guest-desktop-row', 'true');
  guestDesktopRow.append(gRow1, gRow2);

  guestPaxWrap.append(guestDesktopRow, guestAgeSlotsHost);
  renderGuestAgeSlots();

  guestEditor.append(guestPaxWrap, createRetailPanel, createPartnerPanel);

  // M09-A & M09-C: Thanh mã 1 hàng gọn [Mã đơn / Mã báo giá | Tìm mã | Đã có mã, điền sau] (0 khung nét đứt 3 hàng!)
  const internalCodeCard = doc.createElement('section');
  internalCodeCard.className = 'ops-do-internal-code-card';
  internalCodeCard.setAttribute('data-section', 'internal-code');

  const existBox = doc.createElement('div');
  existBox.setAttribute('data-existing-order-box', 'true');
  existBox.style.display = 'flex';
  existBox.style.flexDirection = 'column';
  existBox.style.gap = '6px';

  const savedBox = doc.createElement('div');
  savedBox.className = 'ops-alert ops-alert-green';
  savedBox.setAttribute('data-saved-success', 'true');
  savedBox.style.marginBottom = '0';
  savedBox.hidden = true;

  const codeRowTop = doc.createElement('div');
  codeRowTop.className = 'ops-do-v10-code-row';

  const codePill = doc.createElement('div');
  codePill.className = 'ops-do-code-pill';

  const existField = doc.createElement('div');
  existField.className = 'ops-field ops-combo-wrap';
  const existLabel = doc.createElement('label');
  existLabel.className = 'ops-sr-only';
  existLabel.textContent = 'Mã đơn / Mã báo giá';
  const existInput = doc.createElement('input');
  existInput.type = 'text';
  existInput.className = 'ops-input';
  existInput.autocomplete = 'off';
  existInput.setAttribute('data-field', 'existingOrderLookup');
  existInput.setAttribute('aria-label', 'Mã đơn / Mã báo giá');
  existInput.placeholder = 'Mã đơn / Mã báo giá';
  existInput.value = state.existingLookupText || state.sourceQuoteCode;
  const existDropdown = doc.createElement('div');
  existDropdown.className = 'ops-combo-dropdown';
  existDropdown.hidden = true;
  existField.append(existLabel, existInput, existDropdown);

  let existNoticeMessage = '';

  const unifiedLookupBtn = doc.createElement('button');
  unifiedLookupBtn.type = 'button';
  unifiedLookupBtn.className = 'ops-btn ops-do-save-btn ops-btn-sm';
  unifiedLookupBtn.setAttribute('data-action', 'lookup-unified-code');
  unifiedLookupBtn.textContent = 'Tìm mã';
  unifiedLookupBtn.addEventListener('click', () => {
    const val = existInput.value.trim().toUpperCase();
    if (!val) {
      existNoticeMessage = 'Vui lòng nhập mã đơn (TIMESBK...) hoặc mã báo giá (BG...).';
      renderExistFeedback();
      ctx.onToast?.(existNoticeMessage, 'warn');
      return;
    }
    existNoticeMessage = '';
    if (/^BG/i.test(val)) {
      quoteCodeInput.value = val;
      handleLookupQuoteDetailed();
    } else {
      runExistSearch(val, { manual: true });
    }
  });

  codePill.append(existField, unifiedLookupBtn);

  const attachLabel = doc.createElement('label');
  attachLabel.setAttribute('data-attach-later-label', 'true');
  attachLabel.style.display = 'inline-flex';
  attachLabel.style.alignItems = 'center';
  attachLabel.style.gap = '6px';
  attachLabel.style.minHeight = '36px';
  attachLabel.style.boxSizing = 'border-box';
  attachLabel.style.cursor = 'pointer';
  attachLabel.style.fontWeight = '600';
  attachLabel.style.fontSize = '12.5px';
  const attachCheck = doc.createElement('input');
  attachCheck.type = 'checkbox';
  attachCheck.checked = state.attachLater === true;
  attachCheck.setAttribute('data-field', 'attachLater');
  attachLabel.append(attachCheck, doc.createTextNode('Đã có mã, điền sau'));

  codeRowTop.append(codePill, attachLabel);

  const existFeedback = doc.createElement('div');
  existFeedback.setAttribute('data-existing-feedback', 'true');
  existFeedback.style.display = 'flex';
  existFeedback.style.flexDirection = 'column';
  existFeedback.style.gap = '6px';
  existFeedback.hidden = true;

  existBox.append(codeRowTop, savedBox, existFeedback);

  let existSearchTimer = null;
  let existSearchSeq = 0;

  function closeExistDropdown() {
    existDropdown.hidden = true;
    existDropdown.innerHTML = '';
  }

  function renderDetailedSavedBox() {
    savedBox.innerHTML = '';
    const code = state.savedOrderCode;
    if (!code) {
      savedBox.hidden = true;
      return;
    }
    savedBox.hidden = false;
    const lbl = doc.createElement('div');
    lbl.className = 'ops-label';
    lbl.textContent = 'Mã nội bộ';
    const strong = doc.createElement('strong');
    strong.setAttribute('data-saved-order-code', 'true');
    strong.style.display = 'block';
    strong.style.fontSize = '18px';
    strong.textContent = code;
    savedBox.append(lbl, strong);
    if (state.createdDateVn) {
      const cr = doc.createElement('div');
      cr.className = 'ops-help';
      cr.setAttribute('data-saved-created-date-vn', 'true');
      cr.textContent = `Ngày tạo: ${formatIsoDateVi(state.createdDateVn)}`;
      savedBox.appendChild(cr);
    }
    const totals = computeOrderTotals();
    const qrOrderPayload = {
      orderCode: code,
      pricingStatus: totals.missingSellCount > 0 ? 'PENDING_PRICE' : 'PRICED',
      totalReceivable: Math.max(0, Math.round(Number(totals.totalReceivable) || 0)),
      actualReceived: Math.max(0, Math.round(Number(totals.actualReceived) || 0)),
      remainingReceivable: Math.max(0, Math.round(Number(totals.remainingReceivable) || 0)),
      customerType: resolveDetailedPayloadCustomerType()
    };
    const qrCheck = canOpenDetailedOrderQrUi(qrOrderPayload, { allowOverRemaining: false });
    const qrRow = doc.createElement('div');
    qrRow.style.cssText = 'margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;';
    const qrBtn = doc.createElement('button');
    qrBtn.type = 'button';
    qrBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
    qrBtn.setAttribute('data-action', 'open-detailed-order-qr');
    qrBtn.textContent = 'Tạo QR';
    qrBtn.disabled = !qrCheck.allowed;
    if (!qrCheck.allowed && qrCheck.message) {
      qrBtn.title = qrCheck.message;
    }
    qrBtn.addEventListener('click', () => {
      openOrToggleDetailedInlineQr({ forceOpen: false });
    });
    qrRow.appendChild(qrBtn);
    if (!qrCheck.allowed && qrCheck.message) {
      const qrReason = doc.createElement('span');
      qrReason.className = 'ops-help';
      qrReason.setAttribute('data-detailed-qr-blocked-reason', 'true');
      qrReason.textContent = qrCheck.message;
      qrRow.appendChild(qrReason);
    }
    savedBox.appendChild(qrRow);
  }

  function renderExistFeedback() {
    existFeedback.innerHTML = '';
    if (state.attachLater) {
      const info = doc.createElement('div');
      info.className = 'ops-alert ops-alert-blue';
      info.setAttribute('data-existing-state', 'pending-attach');
      info.style.marginBottom = '0';
      info.textContent = 'Chờ gắn đơn — gắn vào mã đơn có sẵn sau khi lưu.';
      existFeedback.appendChild(info);
      existFeedback.hidden = false;
      return;
    }
    if (state.linkedOrder) {
      const ord = state.linkedOrder;
      const box = doc.createElement('div');
      box.className = 'ops-alert ops-alert-blue';
      box.setAttribute('data-existing-state', 'linked');
      box.style.marginBottom = '0';
      box.style.display = 'flex';
      box.style.flexWrap = 'wrap';
      box.style.alignItems = 'center';
      box.style.gap = '8px';
      const codeStrong = doc.createElement('strong');
      codeStrong.textContent = ord.orderCode || state.existingOrderCode;
      const metaSpan = doc.createElement('span');
      metaSpan.textContent = [ord.guestRepName ? `Khách: ${ord.guestRepName}` : '', ord.orderName || ''].filter(Boolean).join(' · ');
      const openBtn = doc.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      openBtn.textContent = 'Mở đơn này';
      openBtn.addEventListener('click', () => {
        const targetCode = ord.orderCode || state.existingOrderCode;
        if (!targetCode) return;
        if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(targetCode);
        else if (typeof ctx.navigate === 'function') ctx.navigate('order-detail', { orderCode: targetCode });
      });
      const clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      clearBtn.setAttribute('data-action', 'close-existing-feedback');
      clearBtn.textContent = 'Bỏ chọn';
      clearBtn.addEventListener('click', () => {
        state.linkedOrder = null;
        state.existingOrderCode = '';
        state.existingLookupText = '';
        existNoticeMessage = '';
        existInput.value = '';
        renderExistFeedback();
      });
      box.append(codeStrong, metaSpan, openBtn, clearBtn);
      existFeedback.appendChild(box);
      existFeedback.hidden = false;
      return;
    }
    if (existNoticeMessage) {
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-amber';
      errBox.setAttribute('data-existing-state', 'notice');
      errBox.style.marginBottom = '0';
      errBox.style.display = 'flex';
      errBox.style.alignItems = 'center';
      errBox.style.justifyContent = 'space-between';
      errBox.style.gap = '8px';
      const txt = doc.createElement('span');
      txt.textContent = existNoticeMessage;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-do-link-btn';
      closeBtn.setAttribute('data-action', 'close-existing-feedback');
      closeBtn.textContent = 'Đóng \u00d7';
      closeBtn.addEventListener('click', () => {
        existNoticeMessage = '';
        renderExistFeedback();
      });
      errBox.append(txt, closeBtn);
      existFeedback.appendChild(errBox);
      existFeedback.hidden = false;
      return;
    }
    existFeedback.hidden = true;
  }

  async function runExistSearch(raw, { manual = false } = {}) {
    const seq = ++existSearchSeq;
    const q = String(raw || '').trim();
    if (!q) {
      closeExistDropdown();
      return;
    }
    const upper = q.toUpperCase();
    try {
      let matches = [];
      if (/^TIMESBK\d{3,}$/i.test(upper) && typeof ctx.client?.getOrder === 'function') {
        const res = await ctx.client.getOrder(upper);
        if (destroyed || seq !== existSearchSeq) return;
        if (res?.order) matches = [res.order];
      } else if (typeof ctx.client?.listOrders === 'function') {
        const res = await ctx.client.listOrders({ q, limit: 8 });
        if (destroyed || seq !== existSearchSeq) return;
        matches = Array.isArray(res?.orders) ? res.orders : (Array.isArray(res?.items) ? res.items : []);
      }
      existDropdown.innerHTML = '';
      if (!matches.length) {
        closeExistDropdown();
        if (manual) {
          existNoticeMessage = `Không tìm thấy mã đơn hoặc mã báo giá "${upper}".`;
          renderExistFeedback();
        }
        return;
      }
      existNoticeMessage = '';
      if (manual && matches.length === 1) {
        const ord = matches[0];
        state.linkedOrder = ord;
        state.existingOrderCode = String(ord.orderCode || upper).trim().toUpperCase();
        state.existingLookupText = state.existingOrderCode;
        existInput.value = state.existingOrderCode;
        closeExistDropdown();
        renderExistFeedback();
        return;
      }
      for (const ord of matches.slice(0, 8)) {
        const opt = doc.createElement('button');
        opt.type = 'button';
        opt.className = 'ops-combo-option';
        opt.textContent = `${ord.orderCode || ''} — ${ord.guestRepName || 'Chưa rõ khách'}${ord.orderName ? ` (${ord.orderName})` : ''}`;
        opt.addEventListener('click', () => {
          state.linkedOrder = ord;
          state.existingOrderCode = String(ord.orderCode || '').trim().toUpperCase();
          state.existingLookupText = state.existingOrderCode;
          existNoticeMessage = '';
          existInput.value = state.existingOrderCode;
          closeExistDropdown();
          renderExistFeedback();
        });
        existDropdown.appendChild(opt);
      }
      existDropdown.hidden = false;
    } catch (_) {
      if (!destroyed && seq === existSearchSeq) {
        closeExistDropdown();
        if (manual) {
          existNoticeMessage = `Không thể tra cứu mã "${upper}". Vui lòng thử lại.`;
          renderExistFeedback();
        }
      }
    }
  }

  existInput.addEventListener('input', () => {
    const raw = existInput.value.trim();
    state.existingLookupText = existInput.value;
    state.linkedOrder = null;
    existNoticeMessage = '';
    state.existingOrderCode = /^TIMESBK\d{3,}$/i.test(raw) ? raw.toUpperCase() : '';
    clearTimeout(existSearchTimer);
    closeExistDropdown();
    renderExistFeedback();
    if (!raw) return;
    existSearchTimer = setTimeout(() => runExistSearch(raw, { manual: false }), 280);
  });

  existInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      unifiedLookupBtn.click();
    }
  });

  attachCheck.addEventListener('change', () => {
    state.attachLater = attachCheck.checked;
    if (state.attachLater) {
      state.linkedOrder = null;
      state.existingOrderCode = '';
      state.existingLookupText = '';
      existNoticeMessage = '';
      existInput.value = '';
      closeExistDropdown();
    }
    existInput.disabled = state.attachLater || readOnly;
    renderExistFeedback();
  });
  existInput.disabled = state.attachLater || readOnly;
  attachCheck.disabled = readOnly;

  internalCodeCard.append(existBox, quoteBar);
  controlsBar.appendChild(internalCodeCard);

  // M09-A & M09-C (Phương án A — IMG_16 & IMG_17): Pill "Ngày đặt" kèm SVG khóa (0 Emoji) đặt góc trên phải đầu trang
  const bookingDateField = doc.createElement('div');
  bookingDateField.className = 'ops-do-date-pill ops-do-booking-date-field';
  bookingDateField.setAttribute('data-booking-date-box', 'true');
  bookingDateField.setAttribute('data-booking-date-immutable', 'true');
  bookingDateField.setAttribute('data-booking-date-readonly', 'true');
  bookingDateField.setAttribute('aria-readonly', 'true');

  const bookingDateSummary = doc.createElement('div');
  bookingDateSummary.className = 'ops-do-booking-date-row';
  bookingDateSummary.setAttribute('data-booking-date-summary', 'true');

  const bookingDatePrefix = doc.createElement('span');
  bookingDatePrefix.textContent = 'Ngày đặt:';
  const bookingDateValWrap = doc.createElement('span');
  bookingDateValWrap.className = 'ops-do-booking-date-val';
  const bookingDateDisplay = doc.createElement('strong');
  bookingDateDisplay.setAttribute('data-booking-date-display', 'true');
  const bookingDateTzSr = doc.createElement('span');
  bookingDateTzSr.className = 'ops-sr-only';
  bookingDateTzSr.textContent = ' (GMT+7)';
  bookingDateValWrap.append(bookingDateDisplay);
  bookingDateSummary.append(createLockSvg(doc), bookingDatePrefix, bookingDateValWrap);

  const createdDateLine = doc.createElement('div');
  createdDateLine.className = 'ops-help';
  createdDateLine.setAttribute('data-created-date-vn', 'true');
  createdDateLine.style.marginTop = '4px';
  createdDateLine.hidden = true;

  function syncBookingDateUi() {
    const isoDate = normalizeBookingDateIso(state.bookingDate || getVnTodayIso());
    const dateLabel = formatIsoDateVi(isoDate) || formatIsoDateVi(getVnTodayIso());
    bookingDateDisplay.textContent = '';
    bookingDateDisplay.append(doc.createTextNode(dateLabel), bookingDateTzSr);
    bookingDateField.setAttribute('data-booking-date-iso', isoDate);
    if (state.createdDateVn) {
      createdDateLine.textContent = `Ngày tạo: ${formatIsoDateVi(state.createdDateVn)}`;
      createdDateLine.hidden = false;
    } else {
      createdDateLine.textContent = '';
      createdDateLine.hidden = true;
    }
  }

  bookingDateField.append(bookingDateSummary, createdDateLine);
  const headerRightWrap = doc.createElement('div');
  headerRightWrap.className = 'ops-do-header-right';
  const reqLegend = doc.createElement('span');
  reqLegend.className = 'ops-do-req-legend';
  reqLegend.setAttribute('data-required-legend', 'true');
  reqLegend.append(doc.createTextNode('\u00b7 '));
  const reqLegendStar = doc.createElement('span');
  reqLegendStar.className = 'ops-req-star';
  reqLegendStar.textContent = '*';
  reqLegend.append(reqLegendStar, doc.createTextNode(' Bắt buộc'));
  headerRightWrap.append(bookingDateField, reqLegend, createDetailedGuideBtn('ops-do-help-btn-mobile'));
  headerTopRow.appendChild(headerRightWrap);
  syncBookingDateUi();
  renderDetailedSavedBox();
  renderExistFeedback();
  guestCard.append(guestSummaryRow, guestEditor);

  function syncGuestCardUi() {
    const guestTxt = state.guestRepName.trim() || 'Chưa nhập tên khách';
    const typeLbl = formatDetailedCustomerTypeLabel(state.customerMode === 'RETAIL' ? 'RETAIL' : (state.partnerCustomerType || 'CTV_AGENCY'));
    let typeTxt = typeLbl;
    if (state.customerMode === 'CTV_AGENCY') {
      if (state.ctvName.trim()) {
        typeTxt = `${typeLbl} (${state.ctvName.trim()}${state.ctvProfileCode ? ` · ${state.ctvProfileCode}` : ''})`;
      } else if (state.ctvUnidentified) {
        typeTxt = 'Chưa xác định CTV';
      }
    } else if (state.retailCustomerName.trim()) {
      typeTxt = `${typeLbl} (${state.retailCustomerName.trim()}${state.retailProfileCode ? ` · ${state.retailProfileCode}` : ''})`;
    }
    guestSummaryLine.textContent = `${guestTxt} \u00b7 ${typeTxt}`;
    guestEditBtn.textContent = state.guestEditorOpen ? 'Thu gọn' : 'Chỉnh';
    guestEditor.hidden = !state.guestEditorOpen;
    guestCard.classList.toggle('is-collapsed', !state.guestEditorOpen);
  }

  // 2. Services Section Header ("Dịch vụ trong đơn")
  const svcSecHead = doc.createElement('div');
  svcSecHead.className = 'ops-do-sec-head';
  const svcSecTitle = doc.createElement('h2');
  svcSecTitle.className = 'ops-do-sec-title';
  svcSecTitle.textContent = 'Dịch vụ trong đơn';
  const svcSecCount = doc.createElement('span');
  svcSecCount.className = 'ops-do-sec-count';
  svcSecHead.append(svcSecTitle, svcSecCount);

  const servicesHost = doc.createElement('div');
  servicesHost.className = 'ops-do-services';

  // V10 Inline "+ Thêm dịch vụ" button + 16-type inline picker ALWAYS below the last service card (IMG_17 & IMG_19)
  const addServiceWrap = doc.createElement('div');
  addServiceWrap.className = 'ops-do-add-svc-wrap';
  addServiceWrap.setAttribute('data-add-service-wrap', 'true');

  const addServiceBtn = doc.createElement('button');
  addServiceBtn.type = 'button';
  addServiceBtn.className = 'ops-do-soft-btn ops-do-add-svc-btn';
  addServiceBtn.setAttribute('data-action', 'add-service');
  addServiceBtn.setAttribute('aria-expanded', 'false');
  addServiceBtn.textContent = '+ Thêm dịch vụ';
  addServiceBtn.disabled = readOnly;

  const servicePickerPanel = doc.createElement('div');
  servicePickerPanel.className = 'ops-do-svc-picker';
  servicePickerPanel.setAttribute('data-service-picker-panel', 'true');
  servicePickerPanel.hidden = !state.servicePickerOpen;

  const pickerHead = doc.createElement('div');
  pickerHead.className = 'ops-do-svc-picker-head';
  const pickerTitle = doc.createElement('strong');
  pickerTitle.style.fontSize = '14px';
  pickerTitle.textContent = 'Chọn loại dịch vụ';
  const pickerCloseBtn = doc.createElement('button');
  pickerCloseBtn.type = 'button';
  pickerCloseBtn.className = 'ops-do-link-btn';
  pickerCloseBtn.setAttribute('data-action', 'close-service-picker');
  pickerCloseBtn.textContent = 'Đóng \u00d7';
  pickerCloseBtn.addEventListener('click', () => {
    state.servicePickerOpen = false;
    servicePickerPanel.hidden = true;
    addServiceBtn.setAttribute('aria-expanded', 'false');
  });
  pickerHead.append(pickerTitle, pickerCloseBtn);

  const pickerGroupsWrap = doc.createElement('div');
  pickerGroupsWrap.className = 'ops-do-svc-picker-groups';

  function appendServiceByType(serviceType) {
    const prev = state.services[state.services.length - 1];
    const nextCi = prev?.checkOut || todayIsoPlus(3);
    const nextCo = addDaysIso(nextCi, 1);
    const isComm = isGroupCommissionServiceTypeV10(serviceType);
    const nextSvc = createServiceDraft({
      serviceType,
      supplierName: isComm ? 'Hoa hồng cho đoàn' : '',
      checkIn: nextCi,
      checkOut: nextCo,
      adults: state.guestAdults || prev?.adults || 2,
      children: state.guestChildren ?? prev?.children ?? 0,
      infants: state.guestInfants ?? prev?.infants ?? 0,
      childAgesText: state.guestChildren > 0
        ? state.guestChildAgeSlots.slice(0, state.guestChildren).map((s) => String(s || '').trim()).filter(Boolean).join(', ')
        : '',
      roomLines: isComm ? [{ roomName: 'Hoa hồng cho đoàn', qty: 1, unitSell: 0, unitNet: null }] : undefined,
      expanded: true
    });
    state.services.push(nextSvc);
    state.servicePickerOpen = false;
    servicePickerPanel.hidden = true;
    addServiceBtn.setAttribute('aria-expanded', 'false');
    syncAutoOrderName();
    resetSubmissionKey();
    renderServices();
    updateTotalsUi();
  }

  for (const grp of DETAILED_SERVICE_GROUPS_V10) {
    const grpEl = doc.createElement('div');
    grpEl.setAttribute('data-service-picker-group', grp.key);
    const grpLbl = doc.createElement('div');
    grpLbl.className = 'ops-do-svc-picker-group-lbl';
    grpLbl.textContent = grp.label;
    const grpGrid = doc.createElement('div');
    grpGrid.className = 'ops-do-svc-picker-grid';
    for (const item of grp.items) {
      const optBtn = doc.createElement('button');
      optBtn.type = 'button';
      optBtn.className = 'ops-do-svc-picker-opt';
      optBtn.setAttribute('data-add-service-type', item.value);
      optBtn.setAttribute('data-service-group', grp.key);
      const lblSpan = doc.createElement('span');
      lblSpan.textContent = item.label;
      const arrowSpan = doc.createElement('span');
      arrowSpan.style.color = '#94A3B8';
      arrowSpan.textContent = '\u203a';
      optBtn.append(lblSpan, arrowSpan);
      optBtn.addEventListener('click', () => appendServiceByType(item.value));
      grpGrid.appendChild(optBtn);
    }
    grpEl.append(grpLbl, grpGrid);
    pickerGroupsWrap.appendChild(grpEl);
  }

  const pickerFoot = doc.createElement('div');
  pickerFoot.className = 'ops-help';
  pickerFoot.textContent = 'Chọn loại nào, form loại đó xuất hiện ngay phía trên nút "+ Thêm dịch vụ".';

  servicePickerPanel.append(pickerHead, pickerGroupsWrap, pickerFoot);

  addServiceBtn.addEventListener('click', () => {
    state.servicePickerOpen = !state.servicePickerOpen;
    servicePickerPanel.hidden = !state.servicePickerOpen;
    addServiceBtn.setAttribute('aria-expanded', state.servicePickerOpen ? 'true' : 'false');
  });

  addServiceWrap.append(addServiceBtn, servicePickerPanel);
  leftCol.append(guestCard, svcSecHead, servicesHost, addServiceWrap);

  // 3. Unified 3-Col Communication Card (Email NCC + Ghi chú NCC + Ghi chú nội bộ), Payment Schedule & Horizontal Financial Summary Bar
  const rightCol = doc.createElement('aside');
  rightCol.className = 'ops-do-summary-col';
  rightCol.setAttribute('aria-label', 'Tài chính và thông tin đơn hàng');

  const primaryCommCard = doc.createElement('div');
  primaryCommCard.className = 'ops-do-card ops-do-v64-comm-card';
  primaryCommCard.setAttribute('data-detailed-comm-card', 'true');

  const primaryEmailSlot = doc.createElement('div');
  primaryEmailSlot.className = 'ops-do-v64-email-col';
  primaryEmailSlot.setAttribute('data-detailed-email-col', 'true');

  const primarySupNoteSlot = doc.createElement('div');
  primarySupNoteSlot.className = 'ops-do-v64-sup-note-col';
  primarySupNoteSlot.setAttribute('data-detailed-sup-note-col', 'true');

  const utilityRow = doc.createElement('div');
  utilityRow.className = 'ops-do-utility-row';
  utilityRow.setAttribute('data-utility-row', 'true');

  // Left utility card: Lịch thanh toán NCC
  const paymentSchedCard = doc.createElement('div');
  paymentSchedCard.className = 'ops-do-card ops-do-meta-card ops-do-sched-card';
  paymentSchedCard.setAttribute('data-section', 'payment-schedule');

  const schedHead = doc.createElement('div');
  schedHead.className = 'ops-do-util-head';
  const schedTitle = doc.createElement('span');
  schedTitle.className = 'ops-do-util-title';
  schedTitle.textContent = 'Lịch thanh toán NCC';
  const toggleSchedBtn = doc.createElement('button');
  toggleSchedBtn.type = 'button';
  toggleSchedBtn.className = 'ops-do-link-btn';
  toggleSchedBtn.setAttribute('data-action', 'toggle-payment-schedule');
  toggleSchedBtn.textContent = '+ Đặt lịch thanh toán';
  toggleSchedBtn.disabled = readOnly;
  schedHead.append(schedTitle, toggleSchedBtn);

  const schedPanel = doc.createElement('div');
  schedPanel.className = 'ops-do-sched-list';
  schedPanel.setAttribute('data-payment-schedule-panel', 'true');
  schedPanel.hidden = !state.paymentScheduleOpen;

  const schedSummaryBar = doc.createElement('div');
  schedSummaryBar.className = 'ops-do-sched-summary';
  schedSummaryBar.setAttribute('data-payment-schedule-summary', 'true');

  const mkSchedMetric = (labelText, attrName) => {
    const box = doc.createElement('div');
    box.className = 'ops-do-sched-summary-item';
    const lbl = doc.createElement('span');
    lbl.textContent = labelText;
    const val = doc.createElement('strong');
    val.setAttribute(attrName, 'true');
    val.textContent = '0đ';
    box.append(lbl, val);
    return { box, val };
  };
  const schedRemMetric = mkSchedMetric('Còn phải chi', 'data-sched-remaining-payable');
  const schedTotMetric = mkSchedMetric('Tổng lịch dự kiến', 'data-sched-total');
  const schedUnschedMetric = mkSchedMetric('Còn chưa lên lịch', 'data-sched-unscheduled');
  schedSummaryBar.append(schedRemMetric.box, schedTotMetric.box, schedUnschedMetric.box);

  const schedWarningBox = doc.createElement('div');
  schedWarningBox.className = 'ops-do-sched-warning';
  schedWarningBox.setAttribute('data-payment-schedule-warning', 'true');
  schedWarningBox.setAttribute('role', 'alert');
  schedWarningBox.hidden = true;

  const schedRowsHost = doc.createElement('div');
  schedRowsHost.className = 'ops-do-sched-list';

  const addSchedRowBtn = doc.createElement('button');
  addSchedRowBtn.type = 'button';
  addSchedRowBtn.className = 'ops-do-link-btn';
  addSchedRowBtn.setAttribute('data-action', 'add-payment-schedule-row');
  addSchedRowBtn.style.alignSelf = 'flex-start';
  addSchedRowBtn.style.paddingLeft = '0';
  addSchedRowBtn.textContent = '+ Thêm đợt thanh toán';
  addSchedRowBtn.disabled = readOnly;

  function evaluateCurrentPaymentSchedule() {
    const t = computeOrderTotals();
    const remainingPayable = Math.max(0, Math.round((Number(t.totalNet) || 0) - (Number(state.actualPaid) || 0)));
    const activeRows = (state.paymentSchedules || []).filter((ps) => (
      ps && (ps.amount !== null && ps.amount !== undefined && String(ps.amount).trim() !== '')
    ));
    return validatePaymentScheduleAgainstRemaining({
      schedules: activeRows,
      remainingPayable
    });
  }

  function isPaymentScheduleOverLimit() {
    const hasAnyAmt = (state.paymentSchedules || []).some((ps) => Number(ps?.amount) > 0);
    if (!hasAnyAmt) return false;
    return evaluateCurrentPaymentSchedule().isOverLimit === true;
  }

  let detailedSaveBtnsReady = false;
  function syncPaymentScheduleValidationUi() {
    const ev = evaluateCurrentPaymentSchedule();
    const hasAnyAmt = (state.paymentSchedules || []).some((ps) => Number(ps?.amount) > 0);
    const showOver = hasAnyAmt && ev.isOverLimit;
    schedRemMetric.val.textContent = formatVnd(ev.remainingPayable);
    schedTotMetric.val.textContent = formatVnd(ev.scheduledTotal);
    schedUnschedMetric.val.textContent = ev.unscheduledRemaining >= 0
      ? formatVnd(ev.unscheduledRemaining)
      : `Vượt ${formatVnd(ev.overAmount)}`;
    schedTotMetric.box.classList.toggle('is-over', showOver);
    schedUnschedMetric.box.classList.toggle('is-over', showOver);
    schedWarningBox.hidden = !showOver;
    schedWarningBox.textContent = showOver ? ev.warningMessage : '';
    if (detailedSaveBtnsReady) syncSubmittingUi();
  }

  const schedWidgetCleanups = [];
  let schedFooterBtnRef = null;
  function renderPaymentSchedules() {
    clearMountedWidgets(schedWidgetCleanups);
    schedRowsHost.innerHTML = '';
    const count = state.paymentSchedules.length;
    schedTitle.textContent = count > 0 ? `Lịch thanh toán NCC (${count} đợt)` : 'Lịch thanh toán NCC';
    toggleSchedBtn.textContent = state.paymentScheduleOpen
      ? 'Thu gọn'
      : (count > 0 ? `Sửa lịch (${count})` : '+ Đặt lịch thanh toán');
    schedPanel.hidden = !state.paymentScheduleOpen;
    paymentSchedCard.classList.toggle('is-desktop-collapsed', !state.paymentScheduleOpen && count === 0);
    if (schedFooterBtnRef) {
      schedFooterBtnRef.textContent = count > 0 ? `Đặt lịch NCC (${count})` : 'Đặt lịch NCC';
      schedFooterBtnRef.classList.toggle('is-active', state.paymentScheduleOpen || count > 0);
      schedFooterBtnRef.setAttribute('aria-expanded', state.paymentScheduleOpen ? 'true' : 'false');
    }
    syncPaymentScheduleValidationUi();
    if (!state.paymentScheduleOpen) return;
    if (!state.paymentSchedules.length) {
      const emp = doc.createElement('div');
      emp.className = 'ops-help';
      emp.textContent = 'Chưa có đợt thanh toán dự kiến. Bấm "+ Thêm đợt thanh toán" để đặt hạn thanh toán NCC.';
      schedRowsHost.appendChild(emp);
      return;
    }
    state.paymentSchedules.forEach((ps, idx) => {
      const row = doc.createElement('div');
      row.className = 'ops-do-sched-row';
      row.setAttribute('data-payment-schedule-row', String(idx));

      const batchBadge = doc.createElement('span');
      batchBadge.className = 'ops-do-sched-badge';
      batchBadge.setAttribute('data-sched-label', 'true');
      batchBadge.textContent = `Đợt ${idx + 1}`;

      const dateInp = doc.createElement('input');
      dateInp.type = 'text';
      dateInp.className = 'ops-input';
      dateInp.setAttribute('data-sched-field', 'dueDate');
      dateInp.setAttribute('aria-label', `Ngày thanh toán đợt ${idx + 1} (dd/mm/yyyy)`);
      dateInp.placeholder = 'dd/mm/yyyy';
      dateInp.value = formatDateDdMmYyyy(ps.dueDate || '');
      dateInp.disabled = readOnly;
      dateInp.addEventListener('input', () => {
        const iso = parseDateDdMmYyyyToIso(dateInp.value);
        ps.dueDate = iso || dateInp.value.trim();
        resetSubmissionKey();
      });
      dateInp.addEventListener('blur', () => {
        const iso = parseDateDdMmYyyyToIso(dateInp.value);
        if (iso) {
          ps.dueDate = iso;
          dateInp.value = formatDateDdMmYyyy(iso);
        }
      });

      const amtInp = doc.createElement('input');
      amtInp.type = 'text';
      amtInp.inputMode = 'numeric';
      amtInp.className = 'ops-input';
      amtInp.setAttribute('data-sched-field', 'amount');
      amtInp.setAttribute('aria-label', `Số tiền đợt ${idx + 1}`);
      amtInp.placeholder = 'Số tiền (VND)';
      amtInp.value = ps.amount !== null && ps.amount !== undefined ? formatVndNumberDots(ps.amount) : '';
      amtInp.disabled = readOnly;
      const amtCtrl = bindVndMoneyInput(amtInp, {
        allowEmpty: true,
        allowNegative: false,
        onValidChange: (val) => {
          ps.amount = val;
          resetSubmissionKey();
          syncPaymentScheduleValidationUi();
        }
      });
      schedWidgetCleanups.push(() => amtCtrl.destroy());

      const noteI = doc.createElement('input');
      noteI.type = 'text';
      noteI.className = 'ops-input';
      noteI.setAttribute('data-sched-field', 'note');
      noteI.placeholder = 'Ghi chú (VD: Cọc 50%)';
      noteI.value = ps.note || '';
      noteI.disabled = readOnly;
      noteI.addEventListener('input', () => {
        ps.note = noteI.value;
        resetSubmissionKey();
      });

      const delB = doc.createElement('button');
      delB.type = 'button';
      delB.className = 'ops-do-del-btn';
      delB.style.padding = '0';
      delB.style.height = '34px';
      delB.setAttribute('aria-label', `Xóa đợt thanh toán ${idx + 1}`);
      delB.textContent = '\u00d7';
      delB.disabled = readOnly;
      delB.addEventListener('click', () => {
        state.paymentSchedules.splice(idx, 1);
        resetSubmissionKey();
        renderPaymentSchedules();
      });

      row.append(batchBadge, dateInp, amtInp, noteI, delB);
      schedRowsHost.appendChild(row);
    });
  }
  trackDestroyer(() => clearMountedWidgets(schedWidgetCleanups));

  toggleSchedBtn.addEventListener('click', () => {
    if (readOnly) return;
    state.paymentScheduleOpen = !state.paymentScheduleOpen;
    if (state.paymentScheduleOpen && state.paymentSchedules.length === 0) {
      state.paymentSchedules.push({ uid: nextUid('ps'), dueDate: todayIsoPlus(1), amount: null, note: '' });
    }
    renderPaymentSchedules();
  });
  addSchedRowBtn.addEventListener('click', () => {
    if (readOnly) return;
    state.paymentScheduleOpen = true;
    state.paymentSchedules.push({ uid: nextUid('ps'), dueDate: todayIsoPlus(2), amount: null, note: '' });
    renderPaymentSchedules();
  });

  schedPanel.append(schedSummaryBar, schedWarningBox, schedRowsHost, addSchedRowBtn);
  paymentSchedCard.append(schedHead, schedPanel);
  renderPaymentSchedules();

  // Col 3 of Unified Comm Card: Ghi chú nội bộ
  const metaCard = doc.createElement('div');
  metaCard.className = 'ops-do-v64-int-note-col';
  metaCard.setAttribute('data-sidebar-meta-card', 'true');
  metaCard.setAttribute('data-detailed-int-note-col', 'true');

  const metaHead = doc.createElement('div');
  metaHead.className = 'ops-do-util-head';
  const metaTitle = doc.createElement('span');
  metaTitle.className = 'ops-do-util-title';
  metaTitle.textContent = 'Ghi chú nội bộ';

  const toggleNoteBtn = doc.createElement('button');
  toggleNoteBtn.type = 'button';
  toggleNoteBtn.className = 'ops-do-link-btn';
  toggleNoteBtn.setAttribute('data-action', 'toggle-internal-note');
  toggleNoteBtn.textContent = state.internalNoteOpen ? 'Ẩn ghi chú' : '+ Nhập ghi chú';
  metaHead.append(metaTitle, toggleNoteBtn);

  noteField.hidden = !state.internalNoteOpen;
  toggleNoteBtn.addEventListener('click', () => {
    state.internalNoteOpen = !state.internalNoteOpen;
    noteField.hidden = !state.internalNoteOpen;
    toggleNoteBtn.textContent = state.internalNoteOpen ? 'Ẩn ghi chú' : '+ Nhập ghi chú';
    if (state.internalNoteOpen) noteInput.focus();
  });
  metaCard.append(metaHead, noteField);
  primaryCommCard.append(primaryEmailSlot, primarySupNoteSlot, metaCard);
  utilityRow.append(paymentSchedCard);

  const summaryCard = doc.createElement('div');
  summaryCard.className = `ops-do-card ops-do-summary-card${state.actualReceived === 0 ? ' is-zero-received' : ''}`;
  summaryCard.setAttribute('data-section', 'finance-summary');

  const summaryHead = doc.createElement('div');
  summaryHead.className = 'ops-do-sum-head';
  const summaryTitle = doc.createElement('h2');
  summaryTitle.className = 'ops-do-summary-title';
  summaryTitle.textContent = 'Tài chính';
  const financeDetailToggleBtn = doc.createElement('button');
  financeDetailToggleBtn.type = 'button';
  financeDetailToggleBtn.className = 'ops-do-link-btn ops-do-sum-toggle';
  financeDetailToggleBtn.setAttribute('data-action', 'toggle-finance-detail');
  financeDetailToggleBtn.setAttribute('aria-expanded', 'true');
  financeDetailToggleBtn.textContent = 'Xem chi tiết';
  summaryHead.append(summaryTitle, financeDetailToggleBtn);

  const summaryRows = doc.createElement('div');
  summaryRows.className = 'ops-do-sum-rows';

  const summaryDetailRows = doc.createElement('div');
  summaryDetailRows.className = 'ops-do-sum-details';
  summaryDetailRows.setAttribute('data-finance-detail-rows', 'true');

  financeDetailToggleBtn.addEventListener('click', () => {
    state.financeDetailExpanded = !state.financeDetailExpanded;
    summaryDetailRows.classList.toggle('is-mobile-collapsed', !state.financeDetailExpanded);
    financeDetailToggleBtn.setAttribute('aria-expanded', state.financeDetailExpanded ? 'true' : 'false');
    financeDetailToggleBtn.textContent = state.financeDetailExpanded ? 'Thu gọn' : 'Xem chi tiết';
  });

  function makeSummaryRow(label, { strong = false, accent = false } = {}) {
    const row = doc.createElement('div');
    row.className = `ops-do-sum-row${strong ? ' is-strong' : ''}${accent ? ' is-accent' : ''}`;
    const lbl = doc.createElement('span');
    lbl.className = 'ops-do-sum-lbl';
    lbl.textContent = label;
    const val = doc.createElement('span');
    val.className = 'ops-do-sum-val';
    row.append(lbl, val);
    return { row, val };
  }

  const rRoomSvc = makeSummaryRow('Tiền phòng / dịch vụ');
  rRoomSvc.row.setAttribute('data-summary-row', 'room-service-total');
  const rTotalSvc = makeSummaryRow('Tổng dịch vụ');
  rTotalSvc.row.setAttribute('data-summary-row', 'services-total');
  const rSurcharge = makeSummaryRow('Phụ thu');
  rSurcharge.row.setAttribute('data-summary-row', 'surcharge-total');

  const discountRow = doc.createElement('div');
  discountRow.className = 'ops-do-sum-row ops-do-sum-discount-row';
  discountRow.setAttribute('data-summary-row', 'adjustment');
  const discountLbl = doc.createElement('label');
  discountLbl.className = 'ops-do-sum-lbl';
  discountLbl.textContent = 'Giảm giá / điều chỉnh';
  const discountInpWrap = doc.createElement('div');
  discountInpWrap.className = 'ops-do-sum-discount-wrap';
  const discountInput = doc.createElement('input');
  discountInput.type = 'text';
  discountInput.className = 'ops-do-sum-discount-input';
  discountInput.setAttribute('data-field', 'discountAmount');
  discountInput.setAttribute('aria-label', 'Giảm giá hoặc điều chỉnh VND');
  discountInput.placeholder = '0';
  discountInput.value = state.discountAmount ? formatVndNumberDots(state.discountAmount) : '';
  const discountUnit = doc.createElement('span');
  discountUnit.className = 'ops-do-sum-discount-unit';
  discountUnit.textContent = 'đ';
  discountInpWrap.append(discountInput, discountUnit);
  discountRow.append(discountLbl, discountInpWrap);

  const discountVndCtrl = bindVndMoneyInput(discountInput, {
    allowEmpty: true,
    allowNegative: true,
    onValidChange: (val) => {
      state.discountAmount = val === null ? 0 : val;
      resetSubmissionKey();
      updateTotalsUi();
    }
  });
  trackDestroyer(() => discountVndCtrl.destroy());

  const rQuickOrig = makeSummaryRow('Phải thu Times (theo mã BG / gốc)');
  rQuickOrig.row.setAttribute('data-summary-row', 'initial-quick-receivable');
  rQuickOrig.row.hidden = !(state.initialQuickReceivable > 0);
  rQuickOrig.val.textContent = formatVnd(state.initialQuickReceivable);

  const rClientSellingRef = makeSummaryRow('Giá CTV đã báo khách (tham khảo)');
  rClientSellingRef.row.setAttribute('data-summary-row', 'quoted-client-selling');
  rClientSellingRef.row.hidden = !(state.quotedClientSellingTotal > 0);
  rClientSellingRef.val.textContent = formatVnd(state.quotedClientSellingTotal);

  const rReceivable = makeSummaryRow('Tổng phải thu', { strong: true, accent: true });
  rReceivable.row.setAttribute('data-summary-row', 'total-receivable');
  const rActualReceived = makeSummaryRow('Đã thu');
  rActualReceived.row.setAttribute('data-summary-row', 'actual-received');
  const rRemaining = makeSummaryRow('Còn phải thu', { strong: true, accent: true });
  rRemaining.row.classList.add('ops-do-remaining-qr-box');
  rRemaining.row.setAttribute('data-summary-row', 'remaining-receivable');
  const rRemainingLeft = doc.createElement('div');
  rRemainingLeft.className = 'ops-do-remaining-qr-left';
  while (rRemaining.row.firstChild) rRemainingLeft.appendChild(rRemaining.row.firstChild);
  const inlineQrTriggerBtn = doc.createElement('button');
  inlineQrTriggerBtn.type = 'button';
  inlineQrTriggerBtn.className = 'ops-do-inline-qr-trigger';
  inlineQrTriggerBtn.setAttribute('data-action', 'toggle-detailed-inline-qr');
  inlineQrTriggerBtn.setAttribute('aria-expanded', 'false');
  inlineQrTriggerBtn.textContent = 'Tạo QR';
  inlineQrTriggerBtn.disabled = readOnly;
  rRemaining.row.append(rRemainingLeft, inlineQrTriggerBtn);

  const detailedInlineQrSlot = doc.createElement('div');
  detailedInlineQrSlot.className = 'ops-do-inline-qr-slot';
  detailedInlineQrSlot.setAttribute('data-detailed-inline-qr-slot', 'true');
  detailedInlineQrSlot.hidden = true;

  let detailedInlineQrCtrl = null;
  let detailedInlineQrOpen = false;
  let detailedInlineQrBusy = false;

  function collapseDetailedInlineQr() {
    detailedInlineQrOpen = false;
    if (detailedInlineQrCtrl) {
      try { detailedInlineQrCtrl.destroy(); } catch (_) {}
      detailedInlineQrCtrl = null;
    }
    detailedInlineQrSlot.innerHTML = '';
    detailedInlineQrSlot.hidden = true;
    inlineQrTriggerBtn.setAttribute('aria-expanded', 'false');
  }

  async function openOrToggleDetailedInlineQr({ forceOpen = false } = {}) {
    if (destroyed || readOnly || detailedInlineQrBusy) return;
    if (detailedInlineQrOpen && !forceOpen) {
      collapseDetailedInlineQr();
      return;
    }
    const liveTotals = computeOrderTotals();
    if (liveTotals.missingSellCount > 0 || Math.round(Number(liveTotals.totalReceivable) || 0) <= 0) {
      const msg = 'Chưa đủ giá bán / Tổng phải thu bằng 0đ — vui lòng nhập giá bán trước khi tạo QR.';
      showError(msg);
      ctx.onToast?.(msg, 'warn');
      return;
    }
    if (Math.round(Number(liveTotals.remainingReceivable) || 0) <= 0) {
      const msg = 'Đơn hàng đã thu đủ tiền (còn phải thu 0đ). Không tạo mã QR mới.';
      ctx.onToast?.(msg, 'info');
      return;
    }

    detailedInlineQrBusy = true;
    inlineQrTriggerBtn.disabled = true;
    try {
      if (!state.savedOrderCode) {
        const saveRes = await handleSubmitOrder({ openEmailForIndex: -1, stayOnPageForQr: true });
        if (destroyed || !saveRes?.ok || !state.savedOrderCode) return;
      }
      const postTotals = computeOrderTotals();
      const liveOrder = {
        orderCode: state.savedOrderCode,
        pricingStatus: postTotals.missingSellCount > 0 ? 'PENDING_PRICE' : 'PRICED',
        totalReceivable: Math.max(0, Math.round(Number(postTotals.totalReceivable) || 0)),
        actualReceived: Math.max(0, Math.round(Number(postTotals.actualReceived) || 0)),
        remainingReceivable: Math.max(0, Math.round(Number(postTotals.remainingReceivable) || 0)),
        customerType: resolveDetailedPayloadCustomerType()
      };
      const qrMod = await import('../../utils/OpsVietQr.js');
      if (destroyed) return;
      const policyFn = typeof qrMod.canOpenOrderPaymentQrUi === 'function'
        ? qrMod.canOpenOrderPaymentQrUi
        : canOpenDetailedOrderQrUi;
      const liveCheck = policyFn(liveOrder, { allowOverRemaining: false });
      if (!liveCheck?.ok && !liveCheck?.allowed) {
        ctx.onToast?.(liveCheck?.message || 'Chưa đủ điều kiện tạo QR thanh toán.', 'warn');
        return;
      }
      collapseDetailedInlineQr();
      const dataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase();
      const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
        || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
        || [];
      detailedInlineQrSlot.hidden = false;
      detailedInlineQrCtrl = qrMod.mountInlineOrderPaymentQr({
        container: detailedInlineQrSlot,
        order: liveOrder,
        dataEnv,
        bankAccounts,
        allowOverRemaining: false,
        autoGenerate: true,
        opsClient: ctx.client,
        payerType: state.customerMode === 'CTV_AGENCY' ? 'CTV' : 'CUSTOMER',
        touchpoint: 'detailed_order',
        doc,
        onToast: ctx.onToast,
        onCollapse: collapseDetailedInlineQr
      });
      detailedInlineQrOpen = true;
      inlineQrTriggerBtn.setAttribute('aria-expanded', 'true');
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể mở khung QR thanh toán.', 'error');
    } finally {
      if (!destroyed) {
        detailedInlineQrBusy = false;
        inlineQrTriggerBtn.disabled = readOnly || state.submitting;
      }
    }
  }

  inlineQrTriggerBtn.addEventListener('click', () => {
    openOrToggleDetailedInlineQr({ forceOpen: false });
  });
  const actorObj = ctx?.bootstrap?.actor || ctx?.actor || {};
  const canViewDetailedNet = actorObj.canViewNet !== false && actorObj.permissions?.canViewNet !== false;
  const rGroupComm = makeSummaryRow('Hoa hồng cho đoàn (khoản chi)');
  rGroupComm.row.setAttribute('data-summary-row', 'group-commission-cost');
  rGroupComm.row.hidden = true;
  const rPayable = makeSummaryRow('Tổng phải chi');
  rPayable.row.setAttribute('data-summary-row', 'total-payable');
  rPayable.row.hidden = !canViewDetailedNet;
  summaryRows.classList.toggle('is-no-payable', !canViewDetailedNet);
  const rProfit = makeSummaryRow('Lợi nhuận', { strong: true, accent: true });
  rProfit.row.classList.add('ops-do-profit-box');
  rProfit.row.setAttribute('data-summary-row', 'order-profit');

  summaryDetailRows.append(
    rQuickOrig.row,
    rClientSellingRef.row,
    rRoomSvc.row,
    rTotalSvc.row,
    rSurcharge.row,
    discountRow,
    rReceivable.row,
    rActualReceived.row,
    rRemaining.row,
    detailedInlineQrSlot
  );
  const sumDivider = doc.createElement('hr');
  sumDivider.className = 'ops-do-sum-divider';

  summaryRows.append(
    summaryDetailRows,
    sumDivider,
    rGroupComm.row,
    rPayable.row,
    rProfit.row
  );
  summaryCard.append(summaryHead, summaryRows);

  const bottomFooter = doc.createElement('div');
  bottomFooter.className = 'ops-do-bottom-footer';
  bottomFooter.setAttribute('data-bottom-footer', 'true');

  const saveHint = doc.createElement('p');
  saveHint.className = 'ops-do-save-hint';
  saveHint.textContent = 'CODE và NET có thể bổ sung sau';

  const desktopActRow = doc.createElement('div');
  desktopActRow.className = 'ops-do-act-row';

  const schedFooterBtn = doc.createElement('button');
  schedFooterBtn.type = 'button';
  schedFooterBtn.className = 'ops-do-soft-btn ops-do-sched-footer-btn';
  schedFooterBtn.setAttribute('data-action', 'toggle-payment-schedule-footer');
  schedFooterBtn.setAttribute('aria-expanded', state.paymentScheduleOpen ? 'true' : 'false');
  schedFooterBtn.textContent = state.paymentSchedules.length > 0
    ? `Đặt lịch NCC (${state.paymentSchedules.length})`
    : 'Đặt lịch NCC';
  schedFooterBtn.disabled = readOnly;
  schedFooterBtn.addEventListener('click', () => {
    toggleSchedBtn.click();
  });
  schedFooterBtnRef = schedFooterBtn;

  const cancelBtnDesktop = doc.createElement('button');
  cancelBtnDesktop.type = 'button';
  cancelBtnDesktop.className = 'ops-do-soft-btn ops-do-cancel-btn';
  cancelBtnDesktop.setAttribute('data-action', 'cancel-order');
  cancelBtnDesktop.textContent = 'Hủy';
  cancelBtnDesktop.addEventListener('click', () => {
    if (typeof ctx.navigate === 'function') ctx.navigate('orders', {});
  });

  const saveBtnDesktop = doc.createElement('button');
  saveBtnDesktop.type = 'button';
  saveBtnDesktop.className = 'ops-btn ops-do-save-btn';
  saveBtnDesktop.setAttribute('data-action', 'save-order');
  saveBtnDesktop.textContent = 'Lưu đơn';
  saveBtnDesktop.disabled = readOnly;
  saveBtnDesktop.addEventListener('click', () => handleSubmitOrder({ openEmailForIndex: -1 }));

  desktopActRow.append(schedFooterBtn, cancelBtnDesktop, saveBtnDesktop);
  bottomFooter.append(saveHint, desktopActRow);

  rightCol.append(primaryCommCard, utilityRow, summaryCard, bottomFooter);

  grid.append(leftCol, rightCol);
  wrap.appendChild(grid);

  // Mobile sticky bottom bar V10 (IMG_16: Tổng phải thu | Hủy | Lưu đơn)
  const mobileBar = doc.createElement('div');
  mobileBar.className = 'ops-do-mobile-bar';
  const mobileBarLeft = doc.createElement('div');
  mobileBarLeft.className = 'ops-do-mobile-bar-left';
  const mobileBarLbl = doc.createElement('span');
  mobileBarLbl.className = 'ops-do-mobile-bar-lbl';
  mobileBarLbl.textContent = 'Tổng phải thu';
  const mobileBarTotal = doc.createElement('strong');
  mobileBarTotal.className = 'ops-do-mobile-bar-val';
  mobileBarTotal.textContent = '0đ';
  mobileBarLeft.append(mobileBarLbl, mobileBarTotal);

  const mobileBarActs = doc.createElement('div');
  mobileBarActs.className = 'ops-do-mobile-bar-acts';

  const cancelBtnMobile = doc.createElement('button');
  cancelBtnMobile.type = 'button';
  cancelBtnMobile.className = 'ops-do-link-btn';
  cancelBtnMobile.setAttribute('data-action', 'cancel-order-mobile');
  cancelBtnMobile.textContent = 'Hủy';
  cancelBtnMobile.addEventListener('click', () => {
    if (typeof ctx.navigate === 'function') ctx.navigate('orders', {});
  });

  const saveBtnMobile = doc.createElement('button');
  saveBtnMobile.type = 'button';
  saveBtnMobile.className = 'ops-btn ops-do-save-btn ops-do-mobile-save-btn';
  saveBtnMobile.setAttribute('data-action', 'save-order-mobile');
  saveBtnMobile.textContent = 'Lưu đơn';
  saveBtnMobile.disabled = readOnly;
  saveBtnMobile.addEventListener('click', () => handleSubmitOrder({ openEmailForIndex: -1 }));

  mobileBarActs.append(cancelBtnMobile, saveBtnMobile);
  mobileBar.append(mobileBarLeft, mobileBarActs);
  wrap.appendChild(mobileBar);
  hostEl.appendChild(wrap);
  detailedSaveBtnsReady = true;

  // Live reference map per service card so typing never loses focus
  const serviceDomRefs = new Map();
  const serviceWidgetCleanups = [];

  function updateServiceLiveUi(svc) {
    const refs = serviceDomRefs.get(svc.uid);
    if (!refs) return;
    const m = computeServiceMetrics(svc);
    const titleTxt = svc.supplierName.trim()
      || svc.tempSupplierName.trim()
      || (svc.serviceType === 'hotel' ? 'Chưa chọn khách sạn' : 'Chưa chọn nhà cung cấp');
    refs.titleEl.textContent = titleTxt;
    if (refs.summaryEl) refs.summaryEl.textContent = formatServiceSummaryLine(svc);
    const hasKids = Math.max(0, Math.floor(Number(svc.children) || 0)) > 0;
    if (!hasKids) {
      clearChildAgesIfZero(0, svc);
      svc.childAgesText = '';
    }
    if (refs.childAgeWrap) {
      refs.childAgeWrap.hidden = !hasKids;
    }
    if (typeof refs.syncChildAges === 'function') refs.syncChildAges();
    if (refs.roomValEl) refs.roomValEl.textContent = formatServiceRoomSummary(svc);
    if (refs.surchargeTagEl) {
      if (svc.surcharges.length > 0) {
        refs.surchargeTagEl.textContent = `+ ${svc.surcharges.length} phụ thu`;
        refs.surchargeTagEl.hidden = false;
      } else {
        refs.surchargeTagEl.hidden = true;
      }
    }
    if (refs.nightsPillEl) {
      refs.nightsPillEl.textContent = `${m.nights} đêm`;
    }
    if (refs.paxInlineEl) {
      refs.paxInlineEl.textContent = `${svc.adults} NL \u00b7 ${svc.children} TE \u00b7 ${svc.infants} EB`;
    }
    if (refs.roomsTotalMetaEl) {
      if (svc.serviceType === 'hotel') {
        const singleLineNights = svc.roomLines.length === 1
          ? getRoomLineNights(svc, svc.roomLines[0], m.nights)
          : m.nights;
        refs.roomsTotalMetaEl.textContent = svc.roomLines.length > 1
          ? `${m.totalRooms} phòng \u00b7 ${m.totalRoomNights} đêm phòng`
          : `${m.totalRooms} phòng \u00d7 ${singleLineNights} đêm`;
      } else {
        refs.roomsTotalMetaEl.textContent = `${m.totalRooms} dịch vụ`;
      }
    }
    if (refs.roomsTotalValEl) {
      refs.roomsTotalValEl.textContent = m.missingSellCount > 0
        ? (m.loadingSellCount > 0 ? 'Đang tra giá' : 'Chưa có giá')
        : formatVnd(m.roomSellTotal);
    }
    if (refs.surchargeTotalValEl) {
      refs.surchargeTotalValEl.textContent = formatVnd(m.surchargeSellTotal);
    }
    if (refs.sellValEl) {
      refs.sellValEl.textContent = m.missingSellCount > 0
        ? (m.loadingSellCount > 0 ? 'Đang tra giá' : 'Chưa có giá')
        : formatVnd(m.sellTotal);
      refs.sellValEl.classList.toggle('is-missing-net', m.missingSellCount > 0);
    }
    if (refs.netValEl) {
      refs.netValEl.textContent = m.hasCompleteNet ? formatVnd(m.netTotal) : 'Chờ NET';
      refs.netValEl.classList.toggle('is-missing-net', !m.hasCompleteNet);
    }
    if (refs.toInput && doc.activeElement !== refs.toInput) {
      const nextTo = String(svc.bookingEmail || '');
      if (refs.toInput.value !== nextTo) refs.toInput.value = nextTo;
    }
    if (refs.ccInput && doc.activeElement !== refs.ccInput) {
      const nextCc = String(svc.bookingCcText || '');
      if (refs.ccInput.value !== nextCc) refs.ccInput.value = nextCc;
    }
    if (refs.ccChipsWrap) {
      renderEmailCcWrapChips(doc, refs.ccChipsWrap, svc.bookingCcText, svc.bookingEmail);
    }
    if (refs.toVerifiedTag) {
      const hasVerified = Boolean(
        svc.verifiedSupplierEmail
        && (!svc.bookingEmail || svc.bookingEmail.toLowerCase() === svc.verifiedSupplierEmail.toLowerCase())
      );
      const isManual = !hasVerified && Boolean(svc.bookingEmail);
      const badgeLabel = hasVerified
        ? (svc.emailStatusLabel || (svc.selectedSupplier ? getSupplierEmailStatusBadgeLabel(svc.selectedSupplier) : 'Đã xác minh'))
        : (isManual ? 'Nhập tay cho đơn này' : (svc.supplierCode ? 'Chưa có email xác minh' : ''));
      refs.toVerifiedTag.hidden = !badgeLabel;
      refs.toVerifiedTag.textContent = badgeLabel;
      refs.toVerifiedTag.classList.toggle('is-verified', hasVerified);
      refs.toVerifiedTag.classList.toggle('is-manual', isManual);
    }

    // Update individual room/surcharge subtotal badges + Desktop Thành tiền column + M09-D mint calculation pill
    const isHotel = svc.serviceType === 'hotel';
    for (const rm of svc.roomLines) {
      const subEl = refs.roomSubtotals.get(rm.uid);
      const calcEl = refs.roomCalcPills?.get(rm.uid);
      const lineTotalEl = refs.roomLineTotals?.get(rm.uid);
      const lineNights = isHotel ? getRoomLineNights(svc, rm, m.nights) : 1;
      const mult = isHotel ? (Math.max(1, rm.qty) * lineNights) : Math.max(1, rm.qty);
      const lineSell = computeRoomLineSell(svc, rm, m.nights);
      const sellSub = lineSell.loading
        ? 'Đang tra giá'
        : (lineSell.missing ? 'Chưa có giá' : (lineSell.hasPrice ? formatVnd(lineSell.total) : '0đ'));
      const netSub = rm.unitNet !== null ? formatVnd(rm.unitNet * mult) : 'Chờ NET';
      if (subEl) subEl.textContent = `Bán: ${sellSub} \u00b7 NET: ${netSub}`;
      if (lineTotalEl) {
        lineTotalEl.textContent = sellSub;
      }
      if (calcEl && isHotel) {
        const qtyValid = rm.qtyInvalid !== true && Number.isSafeInteger(Number(rm.qty)) && Number(rm.qty) > 0;
        const nightsValid = rm.nightsInvalid !== true && Number.isSafeInteger(Number(rm.nights)) && Number(rm.nights) >= 1;
        if (qtyValid && nightsValid && lineSell.hasPrice) {
          calcEl.hidden = false;
          calcEl.innerHTML = '';
          const leftMeta = doc.createElement('span');
          leftMeta.textContent = `${rm.qty} phòng \u00d7 ${lineNights} đêm`;
          const rightVal = doc.createElement('strong');
          rightVal.textContent = formatVnd(lineSell.total);
          calcEl.append(leftMeta, rightVal);
        } else {
          calcEl.hidden = true;
          calcEl.innerHTML = '';
        }
      }
    }
    for (const rm of svc.roomLines) refreshRoomPriceUi(svc, rm);
    for (const sc of svc.surcharges) {
      const subEl = refs.surchargeSubtotals.get(sc.uid);
      if (!subEl) continue;
      const scQty = Math.max(1, sc.qty);
      const scNts = Math.max(1, sc.nights);
      const mult = scQty * scNts;
      const sellSub = sc.unitSell !== null ? formatVnd(sc.unitSell * mult) : '0đ';
      const netSub = sc.unitNet !== null ? formatVnd(sc.unitNet * mult) : 'Chờ NET';
      const formulaPrefix = sc.unitSell !== null
        ? `${formatVnd(sc.unitSell)} \u00d7 ${scQty} \u00d7 ${scNts} đêm = ${sellSub}`
        : `Bán: ${sellSub}`;
      subEl.textContent = `${formulaPrefix} \u00b7 NET: ${netSub}`;
    }
  }

  function updateTotalsUi() {
    const t = computeOrderTotals();
    const allHotels = state.services.every((s) => s.serviceType === 'hotel');
    svcSecCount.textContent = `${state.services.length} ${allHotels ? 'khách sạn' : 'dịch vụ'}`;

    rRoomSvc.val.textContent = formatVnd(t.roomServicesTotal);
    rSurcharge.val.textContent = formatVnd(t.surchargeTotal);
    rTotalSvc.val.textContent = t.missingSellCount > 0
      ? `${formatVnd(t.servicesSellingTotal)} (thiếu giá)`
      : formatVnd(t.servicesSellingTotal);
    rClientSellingRef.row.hidden = !(state.quotedClientSellingTotal > 0);
    if (state.quotedClientSellingTotal > 0) {
      rClientSellingRef.val.textContent = formatVnd(state.quotedClientSellingTotal);
    }
    rReceivable.val.textContent = t.missingSellCount > 0
      ? `${formatVnd(t.totalReceivable)} (thiếu giá)`
      : formatVnd(t.totalReceivable);
    rActualReceived.val.textContent = formatVnd(t.actualReceived);
    rRemaining.val.textContent = formatVnd(t.remainingReceivable);
    summaryCard.classList.toggle('is-zero-received', !(Number(t.actualReceived) > 0));

    rGroupComm.row.hidden = !(t.groupCommissionCostVnd > 0);
    if (t.groupCommissionCostVnd > 0) {
      rGroupComm.val.textContent = formatVnd(t.groupCommissionCostVnd);
    }

    rPayable.val.textContent = t.hasCompleteNet
      ? formatVnd(t.totalNet)
      : 'Chờ NET';
    rPayable.val.classList.toggle('is-missing-net', !t.hasCompleteNet);

    if (t.hasCompleteNet && t.orderProfit !== null) {
      rProfit.val.textContent = formatVnd(t.orderProfit);
      rProfit.val.classList.remove('is-missing-net');
      rProfit.val.classList.toggle('is-loss', t.orderProfit < 0);
    } else {
      rProfit.val.textContent = 'Chờ NET';
      rProfit.val.classList.add('is-missing-net');
      rProfit.val.classList.remove('is-loss');
    }

    mobileBarTotal.textContent = formatVnd(t.totalReceivable);
    syncPaymentScheduleValidationUi();
  }

  async function loadSupplierVouchersForService(svc) {
    if (!svc) return;
    const code = String(svc.supplierCode || '').trim().toUpperCase();
    if (!code || isGroupCommissionServiceTypeV10(svc.serviceType) || typeof ctx.client?.listSupplierVouchers !== 'function') {
      svc.availableVouchers = [];
      svc.loadingVouchers = false;
      return;
    }
    const seq = ++svc.voucherLoadSeq;
    const switchSeq = svc._supplierSwitchSeq || 0;
    svc.loadingVouchers = true;
    try {
      const res = await ctx.client.listSupplierVouchers({ supplierCode: code, status: 'AVAILABLE' });
      if (destroyed || seq !== svc.voucherLoadSeq || (svc._supplierSwitchSeq || 0) !== switchSeq) return;
      if (String(svc.supplierCode || '').trim().toUpperCase() !== code) return;
      const raw = Array.isArray(res?.vouchers) ? res.vouchers : (Array.isArray(res?.items) ? res.items : []);
      svc.availableVouchers = raw.filter((v) => {
        if (!v || typeof v !== 'object') return false;
        const st = String(v.status || 'AVAILABLE').trim().toUpperCase();
        if (st !== 'AVAILABLE') return false;
        const vSup = String(v.supplierCode || '').trim().toUpperCase();
        return !vSup || vSup === code;
      }).map((v) => ({
        voucherKey: String(v.voucherKey || v.key || v.id || `${code}__${v.voucherCode ?? v.code ?? ''}`),
        voucherCode: String(v.voucherCode ?? v.code ?? '').trim(),
        supplierCode: String(v.supplierCode || code).trim().toUpperCase(),
        supplierName: String(v.supplierName || svc.supplierName || '').trim(),
        note: String(v.note || v.condition || v.description || 'Voucher 1 đêm · điều kiện theo mã').trim(),
        expiresAt: String(v.expiresAt || v.validTo || '').trim()
      })).filter((v) => Boolean(v.voucherCode));
      // Keep only previously selected vouchers that still match this supplier
      svc.selectedVouchers = (svc.selectedVouchers || []).filter((sv) => !sv.supplierCode || sv.supplierCode === code);
      svc.loadingVouchers = false;
      renderServices();
    } catch (_) {
      if (destroyed || seq !== svc.voucherLoadSeq || (svc._supplierSwitchSeq || 0) !== switchSeq) return;
      svc.availableVouchers = [];
      svc.loadingVouchers = false;
    }
  }

  async function loadSupplierProductsForService(svc, supplierObj) {
    if (!svc) return;
    const code = String(svc.supplierCode || '').trim().toUpperCase();
    const inlineProducts = Array.isArray(supplierObj?.catalogProducts)
      ? supplierObj.catalogProducts.filter((p) => p && p.isDeleted !== true)
      : [];
    if (inlineProducts.length > 0) {
      svc.catalogProducts = inlineProducts;
    }
    if (!code || isGroupCommissionServiceTypeV10(svc.serviceType) || typeof ctx.client?.listSupplierProducts !== 'function') {
      svc.loadingProducts = false;
      return;
    }
    const seq = ++svc.productLoadSeq;
    const switchSeq = svc._supplierSwitchSeq || 0;
    svc.loadingProducts = true;
    try {
      const res = await ctx.client.listSupplierProducts({ supplierCode: code });
      if (destroyed || seq !== svc.productLoadSeq || (svc._supplierSwitchSeq || 0) !== switchSeq) return;
      if (String(svc.supplierCode || '').trim().toUpperCase() !== code) return;
      const rows = Array.isArray(res?.products)
        ? res.products
        : (Array.isArray(res?.catalogProducts) ? res.catalogProducts : (Array.isArray(res?.items) ? res.items : []));
      svc.catalogProducts = rows.filter((p) => p && p.isDeleted !== true);
      svc.loadingProducts = false;
      renderServices();
    } catch (_) {
      if (destroyed || seq !== svc.productLoadSeq || (svc._supplierSwitchSeq || 0) !== switchSeq) return;
      svc.loadingProducts = false;
    }
  }

  async function loadRoomTypesForService(svc, supplierObj, { forceRefresh = false } = {}) {
    if (!svc || svc.serviceType !== 'hotel') {
      svc.roomOptions = [];
      svc.loadingRooms = false;
      svc.roomLoadError = false;
      return;
    }
    const sup = supplierObj && typeof supplierObj === 'object'
      ? supplierObj
      : {
        supplierCode: svc.supplierCode,
        catalogHotelId: svc.facilityId,
        facilityId: svc.facilityId,
        supplierName: svc.supplierName,
        name: svc.supplierName
      };
    if (!sup.supplierCode && !sup.catalogHotelId && !sup.facilityId && !sup.supplierName) {
      svc.roomOptions = [];
      svc.loadingRooms = false;
      svc.roomLoadError = false;
      return;
    }

    const seq = ++svc.roomLoadSeq;
    const switchSeq = svc._supplierSwitchSeq || 0;
    svc.loadingRooms = true;
    svc.roomLoadError = false;
    renderServices();

    let resolved = { options: [], hasCatalogRooms: false, matchedHotelId: '', loadError: false };
    try {
      if (typeof ctx.getHotelRoomTypes === 'function') {
        resolved = await ctx.getHotelRoomTypes(sup, { forceRefresh });
      } else {
        resolved = resolveHotelRoomTypeOptions(sup, getFallbackCatalogHotels(ctx));
      }
    } catch (_) {
      const fb = resolveHotelRoomTypeOptions(sup, getFallbackCatalogHotels(ctx));
      resolved = { ...fb, loadError: !(fb?.options?.length > 0) };
    }

    if (destroyed || seq !== svc.roomLoadSeq || (svc._supplierSwitchSeq || 0) !== switchSeq) return;
    svc.loadingRooms = false;
    svc.roomOptions = Array.isArray(resolved?.options) ? resolved.options : [];
    svc.roomLoadError = Boolean(resolved?.loadError && svc.roomOptions.length === 0);
    if (resolved?.matchedHotelId && !svc.facilityId) {
      svc.facilityId = resolved.matchedHotelId;
    }

    if (svc.roomOptions.length > 0) {
      for (const rm of svc.roomLines) {
        if (!rm.roomName) rm.isManualRoom = false;
      }
    }
    renderServices();
    kickSvcPriceLookups(svc, 'init');
  }

  function buildTicketScopeKey(svc, ticketId = '') {
    return [
      String(svc.supplierCode || svc.supplierName || '').trim().toUpperCase(),
      foldOrderMatchKey(svc.ticketAttractionId || svc.ticketAttractionName || ''),
      String(ticketId || svc.selectedTicketId || '').trim(),
      String(svc.checkIn || '').trim()
    ].join('|');
  }

  async function loadTicketPricingForService(svc, { rerender = true } = {}) {
    if (!svc || svc.serviceType !== 'ticket') return null;
    const useDate = String(svc.checkIn || '').trim();
    if (!useDate) {
      svc.ticketLookup = { ok: true, needsDate: true, useDate: '', attractions: [], tickets: [] };
      svc.ticketLookupLoading = false;
      if (rerender) renderServices();
      return svc.ticketLookup;
    }
    const supCode = String(svc.supplierCode || '').trim().toUpperCase();
    if (!supCode || typeof ctx.client?.lookupOrderTicketPricingNet !== 'function') {
      svc.ticketLookupLoading = false;
      return svc.ticketLookup;
    }
    const seq = ++svc.ticketLookupSeq;
    svc.ticketLookupLoading = true;
    try {
      const res = await ctx.client.lookupOrderTicketPricingNet({
        supplierCode: supCode,
        attractionId: svc.ticketAttractionId || undefined,
        attractionName: svc.ticketAttractionName || undefined,
        useDate,
        guestCounts: {
          adults: Math.max(0, Math.floor(Number(svc.adults) || 0)),
          children: Math.max(0, Math.floor(Number(svc.children) || 0)),
          seniors: 0,
          infants: Math.max(0, Math.floor(Number(svc.infants) || 0))
        }
      });
      if (destroyed || seq !== svc.ticketLookupSeq) return null;
      const norm = normalizeOrderTicketPricingResponse(res, {
        useDate,
        guestCounts: { adults: svc.adults, children: svc.children, seniors: 0, infants: svc.infants }
      });
      svc.ticketLookup = norm;
      svc.ticketLookupLoading = false;
      // Reconcile existing unlocked ticket rows against fresh master NET
      if (!norm.needsDate && svc.selectedTicketId) {
        const matched = norm.tickets.find((t) => t.ticketId === svc.selectedTicketId || foldOrderMatchKey(t.name) === foldOrderMatchKey(svc.selectedTicketName));
        if (matched) {
          const scopeKey = buildTicketScopeKey(svc, matched.ticketId);
          const locked = readOnly || svc.isOrderLocked === true;
          for (const rm of svc.roomLines) {
            if (!rm.audienceKey) continue;
            const aud = matched.audiences.find((a) => a.key === rm.audienceKey || a.shortCode === rm.audienceShortCode);
            if (!aud) continue;
            reconcileLineNetWithMaster(rm, aud.netUnitVnd, `${scopeKey}|${aud.key}`, { isOrderLocked: locked });
            if (!locked && !rm.manualSellOverride && aud.ctvUnitVnd !== null) {
              rm.unitSell = aud.ctvUnitVnd;
            }
          }
          svc.ticketScopeKey = scopeKey;
        }
      }
      if (rerender) {
        renderServices();
        updateTotalsUi();
      }
      return norm;
    } catch (_) {
      if (destroyed || seq !== svc.ticketLookupSeq) return null;
      svc.ticketLookupLoading = false;
      return svc.ticketLookup;
    }
  }

  function applySelectedTicketToService(svc, ticketOpt) {
    if (!svc || !ticketOpt) return;
    const locked = readOnly || svc.isOrderLocked === true;
    if (locked) return;
    const nextScope = buildTicketScopeKey(svc, ticketOpt.ticketId);
    const sameScope = Boolean(svc.ticketScopeKey && svc.ticketScopeKey === nextScope);
    const prevByAud = new Map();
    if (sameScope) {
      for (const rm of svc.roomLines) {
        if (rm.audienceKey) prevByAud.set(rm.audienceKey, rm);
      }
    }
    svc.selectedTicketId = ticketOpt.ticketId;
    svc.selectedTicketName = ticketOpt.name;
    svc.ticketSearchQuery = ticketOpt.name;
    if (ticketOpt.attractionName && !svc.ticketAttractionName) {
      svc.ticketAttractionName = ticketOpt.attractionName;
      svc.ticketAttractionId = ticketOpt.attractionId || ticketOpt.attractionName;
    }
    svc.ticketScopeKey = nextScope;
    svc.ticketDropdownOpen = false;

    const activeAuds = ticketOpt.audiences.filter((a) => a.defaultQty > 0);
    const chosenAuds = activeAuds.length > 0 ? activeAuds : ticketOpt.audiences;
    svc.roomLines = chosenAuds.map((aud) => {
      const prev = prevByAud.get(aud.key);
      const audScope = `${nextScope}|${aud.key}`;
      const ln = createRoomLine({
        roomName: `${ticketOpt.name} - ${aud.label}`,
        qty: prev ? prev.qty : Math.max(1, aud.defaultQty || 1),
        unitSell: aud.ctvUnitVnd,
        unitNet: prev && prev.netManualOverride ? prev.unitNet : aud.netUnitVnd,
        netManualOverride: prev ? prev.netManualOverride === true : false,
        netScopeKey: audScope,
        masterNetVnd: aud.netUnitVnd,
        audienceKey: aud.key,
        audienceShortCode: aud.shortCode,
        audienceLabel: aud.label,
        ticketId: ticketOpt.ticketId,
        ticketName: ticketOpt.name,
        rateLineId: aud.rateLineId,
        lineNote: prev ? prev.lineNote : '',
        sellSource: 'web'
      });
      reconcileLineNetWithMaster(ln, aud.netUnitVnd, audScope, { isOrderLocked: locked });
      return ln;
    });
    if (!svc.roomLines.length) {
      svc.roomLines = [createRoomLine({ roomName: ticketOpt.name, qty: 1, unitSell: ticketOpt.totalCtvVnd, unitNet: ticketOpt.totalNetVnd, ticketId: ticketOpt.ticketId, ticketName: ticketOpt.name })];
    }
    resetSubmissionKey();
    renderServices();
    updateTotalsUi();
  }

  async function loadHotelNetPricingForService(svc, { rerender = true } = {}) {
    if (!svc || svc.serviceType !== 'hotel') return null;
    const supCode = String(svc.supplierCode || '').trim().toUpperCase();
    const nights = diffCalendarNights(svc.checkIn, svc.checkOut);
    if (!supCode || !svc.checkIn || !svc.checkOut || nights <= 0 || typeof ctx.client?.lookupOrderHotelPricingNet !== 'function') {
      svc.hotelNetLookup = null;
      svc.hotelNetLookupLoading = false;
      svc.hotelNetLookupKey = '';
      return null;
    }
    const key = `${supCode}|${svc.checkIn}|${svc.checkOut}|${svc.adults}|${svc.children}`;
    const seq = ++svc.hotelNetLookupSeq;
    svc.hotelNetLookupLoading = true;
    svc.hotelNetLookupKey = key;
    try {
      const res = await ctx.client.lookupOrderHotelPricingNet({
        supplierCode: supCode,
        facilityId: svc.facilityId || undefined,
        checkIn: svc.checkIn,
        checkOut: svc.checkOut,
        roomsCount: Math.max(1, svc.roomLines.reduce((s, r) => s + Math.max(1, Number(r.qty) || 1), 0)),
        adults: svc.adults,
        children: svc.children
      });
      if (destroyed || seq !== svc.hotelNetLookupSeq) return null;
      const norm = normalizeOrderHotelPricingResponse(res, { nights });
      svc.hotelNetLookup = norm;
      svc.hotelNetLookupLoading = false;
      // Reconcile existing unlocked hotel roomLines matching eligible rooms
      const locked = readOnly || svc.isOrderLocked === true;
      for (const rm of svc.roomLines) {
        if (!rm.roomName) continue;
        const matched = norm.rooms.find((r) => foldOrderMatchKey(r.roomName) === foldOrderMatchKey(rm.roomName));
        if (!matched) continue;
        const rmScope = buildRoomPriceKey(svc, rm);
        if (!locked && !rm.manualSellOverride && !rm.quoteSellLocked && matched.totalCtvVnd !== null) {
          rm.stayTotalCtvPerRoom = matched.totalCtvVnd;
          rm.unitSell = matched.unitCtvPerNight;
          rm.programTitle = matched.programTitle;
          rm.nightlyBreakdown = matched.nightlyBreakdown;
        }
        reconcileLineNetWithMaster(rm, matched.unitNetPerNight, rmScope, { isOrderLocked: locked });
        if (!locked && !rm.netManualOverride) {
          rm.stayTotalNetPerRoom = matched.totalNetVnd;
          rm.unitNet = matched.unitNetPerNight;
        }
      }
      if (rerender) {
        renderServices();
        updateTotalsUi();
      }
      return norm;
    } catch (_) {
      if (destroyed || seq !== svc.hotelNetLookupSeq) return null;
      svc.hotelNetLookupLoading = false;
      return null;
    }
  }

  // ---------------------------------------------------------------------
  // #2 Auto-fill pure CTV nightly sell price (per room line, race-safe)
  // ---------------------------------------------------------------------
  const hotelDetailCache = new Map();
  const hotelDetailInFlight = new Map();
  const priceDebounceTimers = new Map();

  function resolveHotelIdForPricing(svc) {
    const sel = svc.selectedSupplier || {};
    const direct = String(
      svc.facilityId || sel.catalogHotelId || sel.facilityId || sel.hotelId || ''
    ).trim();
    if (direct) return direct;
    try {
      const resolved = resolveHotelRoomTypeOptions(
        { supplierCode: svc.supplierCode, supplierName: svc.supplierName, name: svc.supplierName },
        getFallbackCatalogHotels(ctx)
      );
      return String(resolved?.matchedHotelId || '').trim();
    } catch (_) {
      return '';
    }
  }

  async function getHotelDetailForPricing(svc) {
    const id = resolveHotelIdForPricing(svc);
    if (!id) return { id: '', detail: null };
    const key = id.toLowerCase();
    if (hotelDetailCache.has(key)) return { id, detail: hotelDetailCache.get(key) };
    let pending = hotelDetailInFlight.get(key);
    if (!pending) {
      pending = Promise.resolve()
        .then(() => (typeof ctx.client?.fetchHotelCatalogFull === 'function'
          ? ctx.client.fetchHotelCatalogFull(id)
          : null))
        .then((detail) => (detail && typeof detail === 'object' ? detail : null))
        .catch(() => null)
        .finally(() => { hotelDetailInFlight.delete(key); });
      hotelDetailInFlight.set(key, pending);
    }
    const detail = await pending;
    if (detail) hotelDetailCache.set(key, detail);
    return { id, detail };
  }

  function isStayRangeValid(svc) {
    return Boolean(svc.checkIn && svc.checkOut && diffCalendarNights(svc.checkIn, svc.checkOut) > 0);
  }

  function isPriceContextComplete(svc, rm) {
    return svc.serviceType === 'hotel'
      && Boolean(resolveHotelIdForPricing(svc))
      && Boolean(String(rm.roomName || '').trim())
      && isStayRangeValid(svc);
  }

  function syncRoomSellInput(svc, rm) {
    const ui = serviceDomRefs.get(svc.uid)?.roomPriceUi?.get(rm.uid);
    if (ui?.sellCtrl && typeof ui.sellCtrl.setValue === 'function') {
      ui.sellCtrl.setValue(rm.unitSell);
    }
  }

  function renderRoomPriceNote(noteEl, svc, rm) {
    noteEl.textContent = '';
    noteEl.hidden = true;
    if (svc.serviceType !== 'hotel') return;
    const addLine = (text, attrs = {}, style = {}) => {
      const el = doc.createElement('div');
      el.className = 'ops-help';
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      for (const [k, v] of Object.entries(style)) el.style[k] = v;
      el.textContent = text;
      noteEl.appendChild(el);
      noteEl.hidden = false;
      return el;
    };

    if (rm.lookupLoading) {
      addLine('Đang tra giá bán CTV theo bảng giá web...', { 'data-price-note': 'loading' });
    }

    const isAuto = !rm.manualSellOverride && !rm.quoteSellLocked;
    const lk = rm.lookup && rm.lookupKey === buildRoomPriceKey(svc, rm) ? rm.lookup : null;
    if (lk && isAuto && !rm.lookupLoading) {
      const qty = Math.max(1, Math.floor(Number(rm.qty) || 1));
      if (lk.programBadgeText) {
        addLine(lk.programBadgeText, { 'data-program-badge': 'true' }, { fontSize: '11.5px', fontWeight: '700', color: '#7A1638' });
      }
      if (lk.ok && Array.isArray(lk.eligiblePrograms) && lk.eligiblePrograms.length > 1) {
        const progWrap = doc.createElement('div');
        progWrap.setAttribute('data-ops-program-wrap', 'true');
        progWrap.style.display = 'flex';
        progWrap.style.flexWrap = 'wrap';
        progWrap.style.alignItems = 'center';
        progWrap.style.gap = '6px';
        progWrap.style.margin = '4px 0';
        const progLbl = doc.createElement('label');
        progLbl.style.fontSize = '11.5px';
        progLbl.style.fontWeight = '600';
        progLbl.style.color = '#475569';
        progLbl.textContent = 'Đổi chương trình:';
        const progSel = doc.createElement('select');
        progSel.className = 'ops-input';
        progSel.setAttribute('data-ops-program-select', 'true');
        progSel.style.fontSize = '12px';
        progSel.style.minHeight = '34px';
        progSel.style.width = 'auto';
        progSel.style.maxWidth = '100%';
        for (const p of lk.eligiblePrograms) {
          const opt = doc.createElement('option');
          opt.value = p.key;
          const totalForQty = Math.round((Number(p.totalPerRoom) || 0) * qty);
          opt.textContent = `${p.title}${p.isLowest ? ' (Thấp nhất)' : ''} — ${formatVnd(totalForQty)}`;
          if (p.key === lk.selectedProgramKey || p.selected) opt.selected = true;
          progSel.appendChild(opt);
        }
        progSel.addEventListener('change', () => {
          const nextLk = selectEligibleProgram(lk, progSel.value);
          if (!nextLk || !nextLk.ok) return;
          rm.lookup = nextLk;
          rm.selectedProgramKey = nextLk.selectedProgramKey || '';
          rm.manualSellOverride = false;
          rm.quoteSellLocked = false;
          rm.keepPriceNotice = false;
          rm.unitSell = nextLk.unitSellPerNight;
          rm.sellSource = 'web';
          syncRoomSellInput(svc, rm);
          resetSubmissionKey();
          updateServiceLiveUi(svc);
          updateTotalsUi();
        });
        progWrap.append(progLbl, progSel);
        noteEl.appendChild(progWrap);
        noteEl.hidden = false;
      }
      if (lk.ok) {
        if (lk.isUniformRate) {
          addLine(
            `${formatVnd(lk.unitSellPerNight)}/đêm \u00d7 ${lk.nightsCount} đêm \u00d7 ${qty} phòng = ${formatVnd(lk.totalPerRoom * qty)}`,
            { 'data-price-note': 'uniform' }
          );
        } else {
          addLine('Giá CTV khác nhau theo đêm:', { 'data-price-note': 'variable' });
          for (const seg of lk.segments) {
            addLine(seg.label, { 'data-price-segment': 'true' }, { paddingLeft: '10px' });
          }
          addLine(`Tổng ${qty} phòng = ${formatVnd(lk.totalPerRoom * qty)}`, { 'data-price-note': 'variable-total' }, { fontWeight: '700' });
        }
      } else {
        for (const seg of lk.segments) {
          if (seg.missing) {
            addLine(seg.label, { 'data-price-segment': 'true', 'data-price-missing': 'true' }, { paddingLeft: '10px', color: '#B91C1C' });
          }
        }
        const missingText = /^Chưa có giá/.test(String(lk.summaryText || ''))
          ? lk.summaryText
          : `Chưa có giá — ${lk.summaryText}`;
        addLine(missingText, { 'data-price-note': 'missing' }, { color: '#B91C1C', fontWeight: '600' });
      }
    }

    if (rm.manualSellOverride) {
      addLine('Giá bán đã sửa tay', { 'data-price-note': 'manual' });
    } else if (rm.quoteSellLocked) {
      addLine('Giá bán từ báo giá', { 'data-price-note': 'quote' });
    }
    if (rm.keepPriceNotice) {
      addLine('Đang giữ giá cũ theo kỳ trước.', { 'data-price-note': 'kept-old' }, { color: '#B45309', fontWeight: '600' });
      const reloadBtn = doc.createElement('button');
      reloadBtn.type = 'button';
      reloadBtn.className = 'ops-room-mode-btn';
      reloadBtn.setAttribute('data-action', 'reload-web-price');
      reloadBtn.textContent = 'Lấy lại giá web theo kỳ mới';
      reloadBtn.addEventListener('click', () => {
        if (!isPriceContextComplete(svc, rm)) {
          ctx.onToast?.('Chọn đủ khách sạn, hạng phòng và ngày nhận–trả trước khi lấy giá web.', 'warn');
          return;
        }
        rm.manualSellOverride = false;
        rm.quoteSellLocked = false;
        rm.keepPriceNotice = false;
        rm.sellSource = '';
        resetSubmissionKey();
        runRoomPriceLookup(svc, rm);
      });
      noteEl.appendChild(reloadBtn);
    }
    if (rm.priceNotice) {
      addLine(rm.priceNotice, { 'data-price-note': 'notice' });
    }
  }

  function refreshRoomPriceUi(svc, rm) {
    const ui = serviceDomRefs.get(svc.uid)?.roomPriceUi?.get(rm.uid);
    if (!ui || !ui.noteEl) return;
    renderRoomPriceNote(ui.noteEl, svc, rm);
  }

  async function runRoomPriceLookup(svc, rm) {
    const token = rm.lookupSeq.next();
    const switchSeq = svc._supplierSwitchSeq || 0;
    rm.lookupLoading = true;
    rm.priceNotice = '';
    updateServiceLiveUi(svc);
    updateTotalsUi();
    let pack = { id: '', detail: null };
    try {
      pack = await getHotelDetailForPricing(svc);
    } catch (_) {
      pack = { id: '', detail: null };
    }
    if (destroyed || !rm.lookupSeq.isCurrent(token) || (svc._supplierSwitchSeq || 0) !== switchSeq) return;
    if (!state.services.includes(svc) || !svc.roomLines.includes(rm)) return;
    rm.lookupLoading = false;
    if (rm.manualSellOverride || rm.quoteSellLocked) {
      refreshRoomPriceUi(svc, rm);
      return;
    }
    if (!pack.detail) {
      rm.lookup = null;
      rm.lookupKey = '';
      if (rm.sellSource === 'web') {
        rm.unitSell = null;
        rm.sellSource = '';
        syncRoomSellInput(svc, rm);
      }
      rm.priceNotice = pack.id ? 'Chưa tải được bảng giá web — vui lòng nhập giá bán thủ công.' : '';
      updateServiceLiveUi(svc);
      updateTotalsUi();
      return;
    }
    const result = lookupOpsRoomNightlySellPrice(pack.detail, {
      roomName: rm.roomName,
      checkIn: svc.checkIn,
      checkOut: svc.checkOut,
      rooms: rm.qty,
      bookingDate: state.bookingDate || undefined,
      preferredProgramKey: rm.selectedProgramKey || undefined
    });
    rm.lookup = result;
    rm.lookupKey = buildRoomPriceKey(svc, rm);
    if (result.ok) {
      rm.selectedProgramKey = result.selectedProgramKey || '';
      rm.unitSell = result.unitSellPerNight;
      rm.sellSource = 'web';
    } else {
      rm.selectedProgramKey = '';
      rm.unitSell = null;
      rm.sellSource = '';
    }
    syncRoomSellInput(svc, rm);
    resetSubmissionKey();
    updateServiceLiveUi(svc);
    updateTotalsUi();
  }

  function onRoomPriceContextChanged(svc, rm, reason = 'change') {
    if (svc.serviceType !== 'hotel') return;
    rm.lookupSeq.invalidate();
    rm.lookupLoading = false;
    rm.priceNotice = '';
    if (rm.manualSellOverride || rm.quoteSellLocked) {
      rm.keepPriceNotice = reason !== 'init' && reason !== 'booking-date';
      refreshRoomPriceUi(svc, rm);
      return;
    }
    rm.keepPriceNotice = false;
    if (reason !== 'init') rm.selectedProgramKey = '';
    if (!isPriceContextComplete(svc, rm)) {
      rm.lookup = null;
      rm.lookupKey = '';
      if (rm.sellSource === 'web') {
        rm.unitSell = null;
        rm.sellSource = '';
        syncRoomSellInput(svc, rm);
      }
      updateServiceLiveUi(svc);
      updateTotalsUi();
      return;
    }
    runRoomPriceLookup(svc, rm);
  }

  function kickSvcPriceLookups(svc, reason = 'change') {
    if (!svc || svc.serviceType !== 'hotel') return;
    for (const rm of svc.roomLines) {
      if (reason === 'init' && (rm.lookup || rm.manualSellOverride || rm.quoteSellLocked)) continue;
      onRoomPriceContextChanged(svc, rm, reason);
    }
  }

  function refreshAllRoomPriceLookups(reason = 'change') {
    for (const svc of state.services) {
      for (const rm of svc.roomLines) onRoomPriceContextChanged(svc, rm, reason);
    }
  }

  function scheduleRoomPriceLookupDebounced(svc, rm) {
    const prev = priceDebounceTimers.get(rm.uid);
    if (prev) clearTimeout(prev);
    rm.lookupSeq.invalidate();
    const t = setTimeout(() => {
      priceDebounceTimers.delete(rm.uid);
      if (destroyed) return;
      onRoomPriceContextChanged(svc, rm, 'room');
    }, 350);
    priceDebounceTimers.set(rm.uid, t);
  }

  function closeAllAddMenus() {
    if (!openAddMenuSvcUid) return;
    openAddMenuSvcUid = '';
    for (const refs of serviceDomRefs.values()) {
      if (refs.addMenuEl) refs.addMenuEl.hidden = true;
    }
  }

  function renderServices() {
    clearMountedWidgets(serviceWidgetCleanups);
    serviceDomRefs.clear();
    servicesHost.innerHTML = '';
    primaryEmailSlot.innerHTML = '';
    primarySupNoteSlot.innerHTML = '';

    state.services.forEach((svc, svcIdx) => {
      const svcMeta = getDetailedServiceTypeMeta(svc.serviceType);
      const isGroupCommission = isGroupCommissionServiceTypeV10(svc.serviceType);
      const requiresCatalog = isCatalogSupplierRequiredV10(svc.serviceType);
      const card = doc.createElement('article');
      card.className = `ops-do-card ops-do-svc-card${svc.expanded ? ' is-expanded' : ''}${svc.paxOverrideOpen ? ' is-pax-override-open' : ''}${svc.typeEditOpen ? ' is-type-edit-open' : ''}`;
      card.setAttribute('data-service-index', String(svcIdx));
      card.setAttribute('data-service-uid', svc.uid);
      card.setAttribute('data-service-type', svc.serviceType);
      card.setAttribute('data-requires-catalog-supplier', requiresCatalog ? 'true' : 'false');

      // 1. Card header: "01 / Khách sạn" + Nights Pill + Muted Pax on left; Điều chỉnh | Gửi email | ⋯ on right
      const svcOrderNum = String(svcIdx + 1).padStart(2, '0');
      const cardHead = doc.createElement('div');
      cardHead.className = 'ops-do-svc-head';
      cardHead.hidden = !svc.expanded;

      const headLeft = doc.createElement('div');
      headLeft.className = 'ops-do-svc-head-left';
      headLeft.style.display = 'flex';
      headLeft.style.flexDirection = 'column';
      headLeft.style.gap = '4px';
      headLeft.style.minWidth = '0';

      const badgeRow = doc.createElement('div');
      badgeRow.className = 'ops-do-svc-badges';
      const typePill = doc.createElement('span');
      typePill.className = 'ops-do-svc-type-pill';
      typePill.textContent = `${svcOrderNum} / ${svcMeta.label}`;
      badgeRow.appendChild(typePill);
      let nightsPillEl = null;
      if (svc.serviceType === 'hotel' || svc.serviceType === 'landtour') {
        nightsPillEl = doc.createElement('span');
        nightsPillEl.className = 'ops-do-nights-pill';
        nightsPillEl.setAttribute('data-service-nights-pill', 'true');
        const nts = Math.max(1, diffCalendarNights(svc.checkIn, svc.checkOut) || svc.nights || 1);
        nightsPillEl.textContent = `${nts} đêm`;
        badgeRow.appendChild(nightsPillEl);
      }

      let paxInlineEl = null;
      if (!isGroupCommission) {
        const paxInlineWrap = doc.createElement('span');
        paxInlineWrap.className = 'ops-do-svc-pax-inline';
        paxInlineEl = doc.createElement('span');
        paxInlineEl.setAttribute('data-service-pax-summary', 'true');
        paxInlineEl.textContent = `${svc.adults} NL \u00b7 ${svc.children} TE \u00b7 ${svc.infants} EB`;
        paxInlineWrap.appendChild(paxInlineEl);
        badgeRow.appendChild(paxInlineWrap);
      }

      const titleBtn = doc.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'ops-do-svc-title-btn';
      titleBtn.addEventListener('click', () => {
        svc.expanded = !svc.expanded;
        renderServices();
      });
      headLeft.append(badgeRow, titleBtn);

      const headBtns = doc.createElement('div');
      headBtns.className = 'ops-do-svc-head-acts';

      if (!isGroupCommission) {
        const paxToggleBtn = doc.createElement('button');
        paxToggleBtn.type = 'button';
        paxToggleBtn.className = 'ops-do-link-btn';
        paxToggleBtn.setAttribute('data-action', 'toggle-service-pax');
        paxToggleBtn.textContent = svc.paxOverrideOpen ? 'Xong' : 'Điều chỉnh';
        paxToggleBtn.addEventListener('click', () => {
          svc.expanded = true;
          svc.paxOverrideOpen = !svc.paxOverrideOpen;
          renderServices();
        });
        headBtns.appendChild(paxToggleBtn);

        const sendEmailBtn = doc.createElement('button');
        sendEmailBtn.type = 'button';
        sendEmailBtn.className = 'ops-do-soft-btn ops-do-email-btn';
        sendEmailBtn.setAttribute('data-action', 'toggle-service-email');
        sendEmailBtn.setAttribute('aria-expanded', svc.emailPanelOpen ? 'true' : 'false');
        sendEmailBtn.textContent = 'Gửi email';
        sendEmailBtn.disabled = readOnly || state.submitting;
        sendEmailBtn.addEventListener('click', () => {
          svc.expanded = true;
          svc.emailPanelOpen = !svc.emailPanelOpen;
          renderServices();
        });
        headBtns.appendChild(sendEmailBtn);
      }

      // Desktop '⋯' more menu
      const moreWrap = doc.createElement('div');
      moreWrap.className = 'ops-do-svc-more-wrap ops-do-add-menu-wrap';
      const moreBtn = doc.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'ops-do-svc-more-btn';
      moreBtn.setAttribute('data-action', 'service-more-menu');
      moreBtn.setAttribute('aria-label', 'Thao tác khác cho dịch vụ');
      moreBtn.setAttribute('aria-expanded', openAddMenuSvcUid === svc.uid ? 'true' : 'false');
      moreBtn.textContent = '\u22ef';
      const moreMenu = doc.createElement('div');
      moreMenu.className = 'ops-do-svc-more-menu';
      moreMenu.hidden = openAddMenuSvcUid !== svc.uid;

      if (!isGroupCommission) {
        const changeTypeItem = doc.createElement('button');
        changeTypeItem.type = 'button';
        changeTypeItem.className = 'ops-do-svc-more-item';
        changeTypeItem.setAttribute('data-action', 'toggle-service-type-edit');
        changeTypeItem.textContent = svc.typeEditOpen ? 'Ẩn chọn loại dịch vụ' : 'Đổi loại dịch vụ';
        changeTypeItem.addEventListener('click', () => {
          openAddMenuSvcUid = '';
          svc.expanded = true;
          svc.typeEditOpen = !svc.typeEditOpen;
          renderServices();
        });
        moreMenu.appendChild(changeTypeItem);
      }
      const toggleCollapseItem = doc.createElement('button');
      toggleCollapseItem.type = 'button';
      toggleCollapseItem.className = 'ops-do-svc-more-item';
      toggleCollapseItem.textContent = svc.expanded ? 'Thu gọn thẻ' : 'Mở rộng thẻ';
      toggleCollapseItem.addEventListener('click', () => {
        openAddMenuSvcUid = '';
        svc.expanded = !svc.expanded;
        renderServices();
      });
      moreMenu.appendChild(toggleCollapseItem);
      if (state.services.length > 1) {
        const removeSvcItem = doc.createElement('button');
        removeSvcItem.type = 'button';
        removeSvcItem.className = 'ops-do-svc-more-item is-danger';
        removeSvcItem.textContent = 'Xóa dịch vụ này';
        removeSvcItem.addEventListener('click', () => {
          openAddMenuSvcUid = '';
          state.services.splice(svcIdx, 1);
          syncAutoOrderName();
          resetSubmissionKey();
          renderServices();
          updateTotalsUi();
        });
        moreMenu.appendChild(removeSvcItem);
      }
      moreBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nextOpen = openAddMenuSvcUid !== svc.uid;
        closeAllAddMenus();
        if (nextOpen) {
          openAddMenuSvcUid = svc.uid;
          moreMenu.hidden = false;
          moreBtn.setAttribute('aria-expanded', 'true');
        }
      });
      moreWrap.append(moreBtn, moreMenu);
      headBtns.appendChild(moreWrap);

      const toggleEditBtn = doc.createElement('button');
      toggleEditBtn.type = 'button';
      toggleEditBtn.className = 'ops-do-link-btn';
      toggleEditBtn.setAttribute('data-action', 'toggle-service-edit');
      toggleEditBtn.textContent = svc.expanded ? 'Thu gọn' : 'Sửa';
      toggleEditBtn.addEventListener('click', () => {
        svc.expanded = !svc.expanded;
        renderServices();
      });

      headBtns.appendChild(toggleEditBtn);

      if (state.services.length > 1) {
        const delSvcBtn = doc.createElement('button');
        delSvcBtn.type = 'button';
        delSvcBtn.className = 'ops-do-del-btn';
        delSvcBtn.setAttribute('data-action', 'remove-service');
        delSvcBtn.setAttribute('aria-label', 'Xóa dịch vụ này');
        delSvcBtn.textContent = 'Xóa';
        delSvcBtn.addEventListener('click', () => {
          state.services.splice(svcIdx, 1);
          syncAutoOrderName();
          resetSubmissionKey();
          renderServices();
          updateTotalsUi();
        });
        headBtns.appendChild(delSvcBtn);
      }

      cardHead.append(headLeft, headBtns);

      // Hidden live metric bridge for automated test & accessibility telemetry (0px visual footprint, NOT .ops-do-svc-metrics)
      const metricBridge = doc.createElement('div');
      metricBridge.className = 'ops-do-svc-metric-bridge';
      metricBridge.hidden = true;
      const sellCell = doc.createElement('div');
      sellCell.className = 'ops-do-metric-cell';
      const sellCellLbl = doc.createElement('span');
      sellCellLbl.className = 'ops-do-metric-lbl';
      sellCellLbl.textContent = 'Giá bán';
      const sellValEl = doc.createElement('span');
      sellValEl.className = 'ops-do-metric-val';
      sellCell.append(sellCellLbl, sellValEl);
      const netCell = doc.createElement('div');
      netCell.className = 'ops-do-metric-cell';
      const netCellLbl = doc.createElement('span');
      netCellLbl.className = 'ops-do-metric-lbl';
      netCellLbl.textContent = 'NET';
      const netValEl = doc.createElement('span');
      netValEl.className = 'ops-do-metric-val';
      netCell.append(netCellLbl, netValEl);
      metricBridge.append(sellCell, netCell);

      // 2. Collapsed compact horizontal summary bar (matching 02 / Vé vui chơi with "Mở chi tiết")
      const summaryRow = doc.createElement('div');
      summaryRow.className = 'ops-do-svc-summary-row ops-do-svc-collapsed-bar';
      summaryRow.setAttribute('data-service-collapsed-bar', 'true');
      summaryRow.hidden = Boolean(svc.expanded);

      const summaryEl = doc.createElement('div');
      summaryEl.className = 'ops-do-svc-summary-txt';

      if (!svc.expanded) {
        const cm = computeServiceMetrics(svc);
        const colLeft = doc.createElement('div');
        colLeft.className = 'ops-do-svc-collapsed-cell';
        const colTitle = doc.createElement('div');
        colTitle.className = 'ops-do-svc-type-pill';
        colTitle.textContent = `${svcOrderNum} / ${svcMeta.label}`;
        const colSub = doc.createElement('div');
        colSub.className = 'ops-do-svc-collapsed-lbl';
        const paxDesc = [
          svc.adults > 0 ? `${svc.adults} người lớn` : '',
          svc.children > 0 ? `${svc.children} trẻ em` : '',
          svc.infants > 0 ? `${svc.infants} em bé` : ''
        ].filter(Boolean).join(' \u00b7 ');
        colSub.textContent = [formatServiceRoomSummary(svc), paxDesc].filter(Boolean).join(' \u00b7 ');
        colLeft.append(colTitle, colSub);

        const colMeta = doc.createElement('div');
        colMeta.className = 'ops-do-svc-collapsed-meta';
        const mkCollapsedCell = (lblTxt, valTxt, bold = false) => {
          const c = doc.createElement('div');
          c.className = 'ops-do-svc-collapsed-cell';
          const l = doc.createElement('span');
          l.className = 'ops-do-svc-collapsed-lbl';
          l.textContent = lblTxt;
          const v = doc.createElement(bold ? 'strong' : 'span');
          v.className = 'ops-do-svc-collapsed-val';
          v.textContent = valTxt;
          c.append(l, v);
          return c;
        };
        const supVal = svc.supplierName.trim() || svc.tempSupplierName.trim() || 'Chưa chọn NCC';
        const dateLblTxt = svc.serviceType === 'hotel' ? 'Nhận \u2013 Trả phòng' : 'Ngày sử dụng';
        const dateValTxt = svc.serviceType === 'hotel'
          ? formatDateRangeCompact(svc.checkIn, svc.checkOut)
          : (formatIsoDateVi(svc.checkIn) || 'Chưa chọn ngày');
        const qtyUnit = svc.serviceType === 'hotel' ? 'phòng' : (svc.serviceType === 'ticket' ? 'vé' : 'SL');
        colMeta.append(
          mkCollapsedCell('Nhà cung cấp', supVal),
          mkCollapsedCell(dateLblTxt, dateValTxt),
          mkCollapsedCell('Số lượng', `${cm.totalRooms} ${qtyUnit}`),
          mkCollapsedCell('Thành tiền', cm.missingSellCount > 0 ? 'Chưa có giá' : formatVnd(cm.sellTotal), true)
        );

        const expandBtn = doc.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'ops-do-expand-btn';
        expandBtn.setAttribute('data-action', 'expand-service');
        expandBtn.append(doc.createTextNode('Mở chi tiết '), createChevronDownSvg(doc));
        expandBtn.addEventListener('click', () => {
          svc.expanded = true;
          renderServices();
        });

        summaryRow.append(colLeft, colMeta, expandBtn);
      } else {
        summaryRow.append(summaryEl);
      }

      const childAgeWrap = doc.createElement('div');
      childAgeWrap.className = 'ops-do-child-age-wrap';
      childAgeWrap.setAttribute('data-child-age-box', 'true');
      childAgeWrap.hidden = !(svc.children > 0);

      const childAgeLbl = doc.createElement('label');
      childAgeLbl.className = 'ops-do-child-age-lbl';
      childAgeLbl.textContent = 'Tuổi bé / Ngày sinh';

      const childAgeInput = doc.createElement('input');
      childAgeInput.type = 'text';
      childAgeInput.className = 'ops-do-child-age-input';
      childAgeInput.setAttribute('data-field', 'childAgesText');
      childAgeInput.placeholder = CHILD_AGE_INPUT_PLACEHOLDER;
      childAgeInput.value = svc.children > 0 ? svc.childAgesText : '';

      const childAgeHint = doc.createElement('div');
      childAgeHint.className = 'ops-help';
      childAgeHint.setAttribute('data-child-age-hint', 'true');
      childAgeHint.style.flexBasis = '100%';

      function syncChildAgesUi() {
        const kidsCount = Math.max(0, Math.floor(Number(svc.children) || 0));
        if (kidsCount <= 0) {
          clearChildAgesIfZero(0, svc);
          svc.childAgesText = '';
          childAgeWrap.hidden = true;
          if (childAgeInput.value !== '') childAgeInput.value = '';
          childAgeInput.classList.remove('is-error');
          childAgeInput.removeAttribute('aria-invalid');
          childAgeInput.style.borderColor = '';
          childAgeHint.textContent = '';
          childAgeHint.style.color = '';
          return;
        }
        childAgeWrap.hidden = false;
        const info = describeChildAgesResult(evaluateServiceChildAges(svc));
        childAgeHint.textContent = info.text;
        childAgeHint.style.color = info.isError ? '#B91C1C' : '';
        childAgeInput.classList.toggle('is-error', info.isError);
        childAgeInput.style.borderColor = info.isError ? '#B91C1C' : '';
        if (info.isError) childAgeInput.setAttribute('aria-invalid', 'true');
        else childAgeInput.removeAttribute('aria-invalid');
      }

      const handleChildAgeInput = () => {
        svc.childAgesText = childAgeInput.value;
        syncChildAgesUi();
        resetSubmissionKey();
      };
      childAgeInput.addEventListener('input', handleChildAgeInput);
      childAgeInput.addEventListener('change', handleChildAgeInput);

      childAgeWrap.style.flexWrap = 'wrap';
      childAgeWrap.append(childAgeLbl, childAgeInput, childAgeHint);

      const roomSubtotals = new Map();
      const roomCalcPills = new Map();
      const roomLineTotals = new Map();
      const roomNightsInputs = new Map();
      const surchargeSubtotals = new Map();

      const svcDomEntry = {
        titleEl: titleBtn,
        summaryEl,
        nightsPillEl,
        paxInlineEl,
        addMenuEl: moreMenu,
        sellValEl,
        netValEl,
        roomsTotalMetaEl: null,
        roomsTotalValEl: null,
        surchargeTotalValEl: null,
        toInput: null,
        ccInput: null,
        toVerifiedTag: null,
        childAgeWrap,
        syncChildAges: syncChildAgesUi,
        roomPriceUi: new Map(),
        roomSubtotals,
        roomCalcPills,
        roomLineTotals,
        roomNightsInputs,
        surchargeSubtotals
      };
      serviceDomRefs.set(svc.uid, svcDomEntry);

      card.append(cardHead, metricBridge, summaryRow);

      // 4. Inline Service Editor Panel (when expanded)
      if (svc.expanded && isGroupCommission) {
        // [6.3] Dedicated "Hoa hồng cho đoàn" cost-only card
        const commEditor = doc.createElement('div');
        commEditor.className = 'ops-do-svc-editor';
        commEditor.setAttribute('data-group-commission-card', 'true');

        // M09-B: Loại dịch vụ + CODE trên cùng 1 hàng (cho phép đổi loại DV an toàn không mất dữ liệu)
        const commTypeCodeRow = doc.createElement('div');
        commTypeCodeRow.className = 'ops-do-type-code-row';
        commTypeCodeRow.setAttribute('data-service-type-code-row', 'true');
        const commTypeF = doc.createElement('div');
        commTypeF.className = 'ops-field ops-do-svc-type-field';
        const commTypeL = doc.createElement('label');
        commTypeL.className = 'ops-label';
        setRequiredLabel(doc, commTypeL, 'Loại dịch vụ', true);
        const commTypeSel = doc.createElement('select');
        commTypeSel.className = 'ops-select';
        commTypeSel.setAttribute('data-field', 'serviceType');
        for (const grp of DETAILED_SERVICE_GROUPS_V10) {
          const og = doc.createElement('optgroup');
          og.label = grp.label;
          for (const opt of grp.items) {
            const o = doc.createElement('option');
            o.value = opt.value;
            o.textContent = opt.label;
            og.appendChild(o);
          }
          commTypeSel.appendChild(og);
        }
        commTypeSel.value = svc.serviceType;
        commTypeSel.addEventListener('change', () => {
          svc.serviceType = commTypeSel.value;
          svc.roomOptions = [];
          syncAutoOrderName();
          resetSubmissionKey();
          renderServices();
          updateTotalsUi();
        });
        commTypeF.append(commTypeL, commTypeSel);

        const commCodeF = doc.createElement('div');
        commCodeF.className = 'ops-field';
        const commCodeL = doc.createElement('label');
        commCodeL.className = 'ops-label';
        commCodeL.setAttribute('data-field-label', 'supplierCodeRef');
        commCodeL.textContent = 'CODE';
        const commCodeI = doc.createElement('input');
        commCodeI.type = 'text';
        commCodeI.className = 'ops-input';
        commCodeI.setAttribute('data-field', 'supplierCodeRef');
        commCodeI.placeholder = 'Nhập CODE';
        commCodeI.value = svc.supplierCodeRef;
        commCodeI.addEventListener('input', () => {
          svc.supplierCodeRef = commCodeI.value.trim();
          resetSubmissionKey();
        });
        commCodeF.append(commCodeL, commCodeI);
        commTypeCodeRow.append(commTypeF, commCodeF);
        commEditor.appendChild(commTypeCodeRow);

        const commNotice = doc.createElement('div');
        commNotice.className = 'ops-do-commission-banner';
        commNotice.setAttribute('data-group-commission-notice', 'true');
        commNotice.textContent = 'Khoản phải chi của đơn (giảm lợi nhuận đơn, không cộng phải thu khách)';
        commEditor.appendChild(commNotice);

        const commLine = svc.roomLines[0] || createRoomLine({ roomName: 'Hoa hồng cho đoàn', qty: 1, unitSell: 0 });
        if (!svc.roomLines.length) svc.roomLines.push(commLine);

        const commGrid = doc.createElement('div');
        commGrid.className = 'ops-grid-2';

        const descF = doc.createElement('div');
        descF.className = 'ops-field';
        const descL = doc.createElement('label');
        descL.className = 'ops-label';
        descL.textContent = 'Nội dung / Người nhận hoa hồng';
        const descI = doc.createElement('input');
        descI.type = 'text';
        descI.className = 'ops-input';
        descI.setAttribute('data-field', 'roomName');
        descI.placeholder = 'VD: Hoa hồng trưởng đoàn / công ty đối tác';
        descI.value = commLine.roomName || 'Hoa hồng cho đoàn';
        descI.addEventListener('input', () => {
          commLine.roomName = descI.value;
          svc.supplierName = descI.value.trim() || 'Hoa hồng cho đoàn';
          resetSubmissionKey();
          updateServiceLiveUi(svc);
        });
        descF.append(descL, descI);

        const costF = doc.createElement('div');
        costF.className = 'ops-field';
        const costL = doc.createElement('label');
        costL.className = 'ops-label';
        costL.textContent = 'Khoản chi / NET (VND) *';
        const costI = doc.createElement('input');
        costI.type = 'text';
        costI.className = 'ops-input';
        costI.setAttribute('data-field', 'unitNet');
        costI.setAttribute('data-group-commission-amount', 'true');
        costI.placeholder = 'VD: 1.500.000';
        costI.value = commLine.unitNet !== null ? formatVndNumberDots(commLine.unitNet) : '';
        const costCtrl = bindVndMoneyInput(costI, {
          allowEmpty: true,
          allowNegative: false,
          onValidChange: (val) => {
            commLine.unitSell = 0;
            commLine.unitNet = val;
            resetSubmissionKey();
            updateServiceLiveUi(svc);
            updateTotalsUi();
          }
        });
        serviceWidgetCleanups.push(() => costCtrl.destroy());
        costF.append(costL, costI);

        commGrid.append(descF, costF);
        commEditor.appendChild(commGrid);

        const commNoteF = doc.createElement('div');
        commNoteF.className = 'ops-field';
        const commNoteL = doc.createElement('label');
        commNoteL.className = 'ops-label';
        commNoteL.textContent = 'Ghi chú khoản chi đoàn';
        const commNoteI = doc.createElement('input');
        commNoteI.type = 'text';
        commNoteI.className = 'ops-input';
        commNoteI.setAttribute('data-field', 'supplierNote');
        commNoteI.placeholder = 'Thông tin thanh toán / điều kiện chi hoa hồng...';
        commNoteI.value = svc.supplierNote;
        commNoteI.addEventListener('input', () => {
          svc.supplierNote = commNoteI.value;
          resetSubmissionKey();
        });
        commNoteF.append(commNoteL, commNoteI);
        commEditor.appendChild(commNoteF);

        card.appendChild(commEditor);
      } else if (svc.expanded) {
        const editor = doc.createElement('div');
        editor.className = 'ops-do-svc-editor';

        // Meta row: Desktop 1-row [Loại dịch vụ * | Nhà cung cấp * | Nhận phòng → Trả phòng * | CODE];
        // Mobile: Row 1 [Loại dịch vụ * | CODE], Row 2 [Nhà cung cấp *], Row 3 [Nhận phòng → Trả phòng *]
        const svcMetaGrid = doc.createElement('div');
        svcMetaGrid.className = 'ops-do-svc-meta-grid';
        svcMetaGrid.setAttribute('data-service-meta-grid', 'true');

        const supRow = doc.createElement('div');
        supRow.className = 'ops-do-sup-row ops-do-m09-sup-group';

        const typeCodeRow = doc.createElement('div');
        typeCodeRow.className = 'ops-do-type-code-row';
        typeCodeRow.setAttribute('data-service-type-code-row', 'true');

        const svcTypeField = doc.createElement('div');
        svcTypeField.className = 'ops-field ops-do-svc-type-field';
        const svcTypeLbl = doc.createElement('label');
        svcTypeLbl.className = 'ops-label';
        setRequiredLabel(doc, svcTypeLbl, 'Loại dịch vụ', true);
        const svcTypeSel = doc.createElement('select');
        svcTypeSel.className = 'ops-select';
        svcTypeSel.setAttribute('data-field', 'serviceType');
        for (const grp of DETAILED_SERVICE_GROUPS_V10) {
          const og = doc.createElement('optgroup');
          og.label = grp.label;
          for (const opt of grp.items) {
            const o = doc.createElement('option');
            o.value = opt.value;
            o.textContent = opt.label;
            og.appendChild(o);
          }
          svcTypeSel.appendChild(og);
        }
        svcTypeSel.value = svc.serviceType;
        svcTypeSel.addEventListener('change', () => {
          svc.serviceType = svcTypeSel.value;
          svc.roomOptions = [];
          if (isGroupCommissionServiceTypeV10(svc.serviceType)) {
            svc.supplierName = svc.supplierName || 'Hoa hồng cho đoàn';
            for (const rmLine of svc.roomLines) rmLine.unitSell = 0;
          }
          syncAutoOrderName();
          resetSubmissionKey();
          for (const rmLine of svc.roomLines) onRoomPriceContextChanged(svc, rmLine, 'service-type');
          if (svc.serviceType === 'hotel' && (svc.selectedSupplier || svc.supplierCode || svc.supplierName)) {
            loadRoomTypesForService(svc, svc.selectedSupplier);
          } else {
            renderServices();
          }
          updateTotalsUi();
        });
        svcTypeField.append(svcTypeLbl, svcTypeSel);

        const codField = doc.createElement('div');
        codField.className = 'ops-field ops-do-code-field';
        const codLbl = doc.createElement('label');
        codLbl.className = 'ops-label';
        codLbl.setAttribute('data-field-label', 'supplierCodeRef');
        codLbl.textContent = 'CODE';
        const codInput = doc.createElement('input');
        codInput.type = 'text';
        codInput.className = 'ops-input';
        codInput.setAttribute('data-field', 'supplierCodeRef');
        codInput.placeholder = 'Nhập CODE';
        codInput.value = svc.supplierCodeRef;
        codInput.addEventListener('input', () => {
          svc.supplierCodeRef = codInput.value.trim();
          resetSubmissionKey();
        });
        codField.append(codLbl, codInput);
        typeCodeRow.append(svcTypeField, codField);

        const supplierFullRow = doc.createElement('div');
        supplierFullRow.className = 'ops-do-supplier-full-row';
        supplierFullRow.setAttribute('data-supplier-full-row', 'true');

        const supPickerField = doc.createElement('div');
        supPickerField.className = 'ops-field ops-do-sup-field';
        const supPickerLbl = doc.createElement('label');
        supPickerLbl.className = 'ops-label';
        if (requiresCatalog) {
          setRequiredLabel(doc, supPickerLbl, 'Nhà cung cấp', true);
        } else {
          supPickerLbl.textContent = 'Nhà cung cấp (tùy chọn)';
        }
        const supPickerHost = doc.createElement('div');
        supPickerField.append(supPickerLbl, supPickerHost);

        const isSvcLocked = Boolean(readOnly || svc.isOrderLocked === true);
        let syncSupClearBtn = () => {};

        const pickerHandle = mountOpsSupplierPicker(supPickerHost, {
          doc,
          getSuppliers: () => filterOrderCreateSuppliersList(suppliersCache),
          serviceType: svc.serviceType === 'hotel' ? 'hotel' : '',
          initialValue: svc.supplierName || svc.tempSupplierName || '',
          initialSupplier: svc.selectedSupplier,
          placeholder: svc.serviceType === 'hotel'
            ? 'Tìm tên khách sạn, địa phương hoặc mã (VD: Sheraton, KS0012)...'
            : 'Tìm nhà cung cấp trong danh mục (VD: AG29, KK...)...',
          confirmSwitchWhenDirty: () => Boolean(
            svc.roomLines.some((rm) => String(rm.roomName || '').trim())
            || String(svc.bookingEmail || '').trim()
            || String(svc.bookingCcText || '').trim()
          ),
          onSelectSupplier: (sup, emailInfo) => {
            // Bump switch sequence & async request counters immediately to prevent stale async overwrite
            svc._supplierSwitchSeq = (svc._supplierSwitchSeq || 0) + 1;
            svc.roomLoadSeq += 1;
            svc.productLoadSeq += 1;
            svc.voucherLoadSeq += 1;
            // Wipe stale room names, products, vouchers & old To/CC cleanly before applying new supplier
            const patch = buildCleanDetailedSupplierSwitchPatch(sup, emailInfo);
            Object.assign(svc, patch);
            if (!svc.destination) svc.destination = extractLocationFromRecord(sup);
            for (const rm of svc.roomLines) {
              rm.roomName = '';
              rm.isManualRoom = false;
              rm.lookup = null;
              rm.lookupKey = '';
              rm.lookupLoading = false;
              rm.lookupSeq.invalidate();
              rm.netManualOverride = false;
              rm.netScopeKey = '';
              rm.stayTotalCtvPerRoom = null;
              rm.stayTotalNetPerRoom = null;
              rm.nightlyBreakdown = [];
            }
            svc.selectedTicketId = '';
            svc.selectedTicketName = '';
            svc.ticketSearchQuery = '';
            svc.ticketScopeKey = '';
            svc.ticketLookup = null;
            svc.hotelNetLookup = null;
            syncAutoOrderName();
            resetSubmissionKey();
            updateServiceLiveUi(svc);
            syncSupClearBtn();
            for (const rmLine of svc.roomLines) onRoomPriceContextChanged(svc, rmLine, 'supplier');
            loadSupplierVouchersForService(svc);
            loadSupplierProductsForService(svc, sup);
            if (svc.serviceType === 'hotel') {
              loadRoomTypesForService(svc, sup);
              loadHotelNetPricingForService(svc);
            } else if (svc.serviceType === 'ticket') {
              loadTicketPricingForService(svc);
            } else {
              renderServices();
            }
          },
          onSelectTemporary: (tempName) => {
            if (requiresCatalog) {
              ctx.onToast?.('Dịch vụ chính/đoàn bắt buộc chọn Nhà cung cấp có thật trong danh mục. Vui lòng liên hệ Phòng Sản phẩm nếu thiếu NCC.', 'warn');
              svc._supplierSwitchSeq = (svc._supplierSwitchSeq || 0) + 1;
              svc.roomLoadSeq += 1;
              svc.productLoadSeq += 1;
              svc.voucherLoadSeq += 1;
              Object.assign(svc, buildCleanDetailedSupplierSwitchPatch(null));
              pickerHandle.setSupplier(null);
              syncSupClearBtn();
              return;
            }
            svc._supplierSwitchSeq = (svc._supplierSwitchSeq || 0) + 1;
            svc.roomLoadSeq += 1;
            svc.productLoadSeq += 1;
            svc.voucherLoadSeq += 1;
            Object.assign(svc, buildCleanDetailedSupplierSwitchPatch(null));
            svc.supplierName = tempName;
            svc.tempSupplierName = tempName;
            for (const rm of svc.roomLines) {
              rm.roomName = '';
              rm.isManualRoom = true;
              rm.lookup = null;
              rm.lookupKey = '';
              rm.lookupLoading = false;
              rm.lookupSeq.invalidate();
            }
            syncAutoOrderName();
            resetSubmissionKey();
            syncSupClearBtn();
            for (const rmLine of svc.roomLines) onRoomPriceContextChanged(svc, rmLine, 'supplier');
            renderServices();
          },
          onClear: () => {
            svc._supplierSwitchSeq = (svc._supplierSwitchSeq || 0) + 1;
            svc.roomLoadSeq += 1;
            svc.productLoadSeq += 1;
            svc.voucherLoadSeq += 1;
            Object.assign(svc, buildCleanDetailedSupplierSwitchPatch(null));
            for (const rm of svc.roomLines) {
              rm.lookup = null;
              rm.lookupKey = '';
              rm.lookupLoading = false;
              rm.lookupSeq.invalidate();
            }
            syncAutoOrderName();
            resetSubmissionKey();
            updateServiceLiveUi(svc);
            syncSupClearBtn();
            for (const rmLine of svc.roomLines) onRoomPriceContextChanged(svc, rmLine, 'supplier');
          }
        });
        serviceWidgetCleanups.push(() => pickerHandle.destroy());

        // Wrap supplier input with inline quick-clear "×" button (Điểm #5)
        const supInputEl = pickerHandle.input;
        supInputEl.setAttribute('data-field', 'supplierName');
        supInputEl.style.width = '100%';
        supInputEl.style.paddingRight = '34px';
        if (isSvcLocked) supInputEl.disabled = true;

        const supInputWrap = doc.createElement('div');
        supInputWrap.className = 'ops-sup-input-wrap';
        supInputWrap.style.position = 'relative';
        supInputWrap.style.display = 'flex';
        supInputWrap.style.alignItems = 'center';
        supInputWrap.style.width = '100%';
        pickerHandle.element.insertBefore(supInputWrap, supInputEl);

        const supClearBtn = doc.createElement('button');
        supClearBtn.type = 'button';
        supClearBtn.className = 'ops-sup-clear-btn';
        supClearBtn.setAttribute('data-action', 'clear-supplier');
        supClearBtn.setAttribute('aria-label', 'Xóa nhà cung cấp đã chọn');
        supClearBtn.title = 'Xóa nhà cung cấp đã chọn';
        supClearBtn.textContent = '\u00d7';
        supClearBtn.style.position = 'absolute';
        supClearBtn.style.right = '8px';
        supClearBtn.style.top = '50%';
        supClearBtn.style.transform = 'translateY(-50%)';
        supClearBtn.style.width = '24px';
        supClearBtn.style.height = '24px';
        supClearBtn.style.border = '0';
        supClearBtn.style.borderRadius = '999px';
        supClearBtn.style.background = '#E5E7EB';
        supClearBtn.style.color = '#374151';
        supClearBtn.style.fontSize = '15px';
        supClearBtn.style.fontWeight = '700';
        supClearBtn.style.lineHeight = '1';
        supClearBtn.style.alignItems = 'center';
        supClearBtn.style.justifyContent = 'center';
        supClearBtn.style.padding = '0';
        supClearBtn.style.cursor = 'pointer';
        supClearBtn.style.zIndex = '2';
        supInputWrap.append(supInputEl, supClearBtn);

        syncSupClearBtn = () => {
          const lockedNow = Boolean(readOnly || svc.isOrderLocked === true || supInputEl.disabled || supInputEl.readOnly);
          const hasVal = Boolean(
            String(supInputEl.value || '').trim()
            || svc.selectedSupplier
            || String(svc.supplierId || '').trim()
            || String(svc.supplierCode || '').trim()
            || String(svc.supplierName || '').trim()
            || String(svc.tempSupplierName || '').trim()
          );
          const show = !lockedNow && hasVal;
          supClearBtn.hidden = !show;
          supClearBtn.disabled = !show;
          supClearBtn.style.display = show ? 'inline-flex' : 'none';
        };

        supInputEl.addEventListener('input', syncSupClearBtn);
        supClearBtn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
        });
        supClearBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (readOnly || svc.isOrderLocked === true || supInputEl.disabled || supInputEl.readOnly) return;
          svc._supplierSwitchSeq = (svc._supplierSwitchSeq || 0) + 1;
          svc.roomLoadSeq += 1;
          svc.productLoadSeq += 1;
          svc.voucherLoadSeq += 1;
          svc.ticketLookupSeq += 1;
          svc.hotelNetLookupSeq += 1;
          for (const rm of svc.roomLines) {
            if (rm?.lookupSeq && typeof rm.lookupSeq.invalidate === 'function') rm.lookupSeq.invalidate();
          }
          Object.assign(svc, buildCleanDetailedSupplierSwitchPatch(null));
          svc.supplierId = '';
          svc.supplierCodeRef = '';
          svc.loadingRooms = false;
          svc.roomLoadError = false;
          svc.loadingProducts = false;
          svc.loadingVouchers = false;
          svc.voucherSearchQuery = '';
          svc.bedSplitNotice = '';
          svc.selectedTicketId = '';
          svc.selectedTicketName = '';
          svc.ticketAttractionId = '';
          svc.ticketAttractionName = '';
          svc.ticketScopeKey = '';
          svc.ticketSearchQuery = '';
          svc.ticketLookup = null;
          svc.ticketLookupLoading = false;
          svc.ticketDropdownOpen = false;
          svc.hotelNetLookup = null;
          svc.hotelNetLookupLoading = false;
          svc.hotelNetLookupKey = '';
          svc.roomLines = [createRoomLine({ nights: svc.nights, defaultServiceNights: svc.nights })];
          syncAutoOrderName();
          resetSubmissionKey();
          renderServices();
          updateTotalsUi();
          const nextRefs = serviceDomRefs.get(svc.uid);
          if (nextRefs && nextRefs.supInput) {
            nextRefs.supInput.focus();
            if (!nextRefs.supDropdown || nextRefs.supDropdown.hidden) {
              const EvtCtor = doc.defaultView?.Event || Event;
              nextRefs.supInput.dispatchEvent(new EvtCtor('focus'));
            }
          }
        });

        svcDomEntry.supInput = supInputEl;
        svcDomEntry.supDropdown = pickerHandle.element.querySelector('.ops-sup-picker-menu');
        svcDomEntry.supClearBtn = supClearBtn;
        syncSupClearBtn();

        supplierFullRow.appendChild(supPickerField);
        supRow.append(typeCodeRow, supplierFullRow);
        svcMetaGrid.appendChild(supRow);

        // Row B: DateRangePicker + Pax (NL / TE / EB)
        const datePaxRow = doc.createElement('div');
        datePaxRow.className = 'ops-do-date-pax-row';

        const dateField = doc.createElement('div');
        dateField.className = 'ops-field ops-do-date-field';
        const dateLbl = doc.createElement('label');
        dateLbl.className = 'ops-label';
        setRequiredLabel(doc, dateLbl, svc.serviceType === 'hotel' ? 'Nhận phòng \u2192 Trả phòng' : 'Ngày sử dụng', true);
        const dateHost = doc.createElement('div');
        const drp = mountDateRangePicker(dateHost, {
          doc,
          singleDate: svc.serviceType !== 'hotel' && svc.serviceType !== 'landtour',
          fromDate: svc.checkIn,
          toDate: svc.checkOut,
          onChange: (range) => {
            svc.checkIn = range.fromDate || '';
            svc.checkOut = range.toDate || range.fromDate || '';
            svc.nights = svc.serviceType === 'hotel'
              ? Math.max(1, diffCalendarNights(svc.checkIn, svc.checkOut) || 1)
              : 1;
            // Scope changed -> update ONLY non-overridden room lines' nights; reset NET manual overrides & stay cache
            const liveRefs = serviceDomRefs.get(svc.uid);
            for (const rmLine of svc.roomLines) {
              if (svc.serviceType === 'hotel' && rmLine.nightsDirty !== true) {
                rmLine.nights = svc.nights;
                rmLine.nightsRaw = String(svc.nights);
                rmLine.nightsInvalid = false;
                rmLine.nightsError = '';
                const nInp = liveRefs?.roomNightsInputs?.get(rmLine.uid);
                if (nInp) {
                  nInp.value = String(svc.nights);
                  nInp.removeAttribute('aria-invalid');
                  nInp.style.borderColor = '';
                }
              }
              rmLine.netManualOverride = false;
              rmLine.netScopeKey = '';
              rmLine.stayTotalCtvPerRoom = null;
              rmLine.stayTotalNetPerRoom = null;
            }
            svc.ticketScopeKey = '';
            syncAutoOrderName();
            resetSubmissionKey();
            updateServiceLiveUi(svc);
            updateTotalsUi();
            for (const rmLine of svc.roomLines) onRoomPriceContextChanged(svc, rmLine, 'dates');
            if (svc.serviceType === 'hotel') loadHotelNetPricingForService(svc);
            else if (svc.serviceType === 'ticket') loadTicketPricingForService(svc);
          }
        });
        serviceWidgetCleanups.push(() => drp.destroy());
        dateField.append(dateLbl, dateHost);

        const paxGrid = doc.createElement('div');
        paxGrid.className = 'ops-do-pax-grid';

        function makePaxInput(lblTxt, key, minVal) {
          const f = doc.createElement('div');
          f.className = 'ops-field';
          const l = doc.createElement('label');
          l.className = 'ops-label';
          l.textContent = lblTxt;
          const inp = doc.createElement('input');
          inp.type = 'number';
          inp.min = String(minVal);
          inp.max = '999';
          inp.className = 'ops-input';
          inp.setAttribute('data-field', key);
          inp.value = String(svc[key]);
          const handlePaxChange = () => {
            const rawStr = String(inp.value ?? '').trim();
            const parsedNum = rawStr === '' ? minVal : Number(rawStr);
            const v = Number.isFinite(parsedNum) ? Math.max(minVal, Math.floor(parsedNum)) : minVal;
            svc[key] = v;
            if (key === 'children') {
              const cleared = clearChildAgesIfZero(v, svc);
              if (cleared.isZero) {
                svc.childAgesText = '';
                childAgeInput.value = '';
              }
            }
            resetSubmissionKey();
            updateServiceLiveUi(svc);
          };
          inp.addEventListener('input', handlePaxChange);
          inp.addEventListener('change', handlePaxChange);
          inp.addEventListener('keyup', handlePaxChange);
          f.append(l, inp);
          return f;
        }

        paxGrid.append(
          makePaxInput('Người lớn', 'adults', 1),
          makePaxInput('Trẻ em', 'children', 0),
          makePaxInput('Em bé', 'infants', 0)
        );

        datePaxRow.append(dateField, paxGrid);
        svcMetaGrid.appendChild(datePaxRow);
        editor.appendChild(svcMetaGrid);
        // v6.8.22 (#10): Mount childAgeWrap right underneath paxGrid so iPhone Safari never hides/clips it
        editor.appendChild(childAgeWrap);

        // Row C: Room Lines (#1)
        const roomsSec = doc.createElement('div');
        roomsSec.className = 'ops-do-subsec ops-do-rooms-subsec';

        const roomsHead = doc.createElement('div');
        roomsHead.className = 'ops-do-subsec-head';
        const roomsTitle = doc.createElement('span');
        roomsTitle.className = 'ops-do-subsec-title';
        roomsTitle.textContent = svc.serviceType === 'hotel' ? 'Danh sách hạng phòng' : 'Chi tiết dịch vụ & Giá';
        const roomsHeadRight = doc.createElement('div');
        roomsHeadRight.className = 'ops-do-subsec-acts';

        if (svc.loadingRooms) {
          const ldTag = doc.createElement('span');
          ldTag.className = 'ops-do-loading-tag';
          ldTag.textContent = 'Đang tải hạng phòng...';
          roomsHeadRight.appendChild(ldTag);
        }

        const isHotel = svc.serviceType === 'hotel';
        const isTicket = svc.serviceType === 'ticket';
        const isLockedOrder = readOnly || svc.isOrderLocked === true;
        if (!isHotel && !isTicket) {
          const addRoomInlineBtn = doc.createElement('button');
          addRoomInlineBtn.type = 'button';
          addRoomInlineBtn.className = 'ops-room-mode-btn';
          addRoomInlineBtn.setAttribute('data-action', 'add-room-line');
          addRoomInlineBtn.textContent = '+ Thêm dòng dịch vụ';
          addRoomInlineBtn.addEventListener('click', () => {
            svc.roomLines.push(createRoomLine({}));
            resetSubmissionKey();
            renderServices();
            updateTotalsUi();
          });
          roomsHeadRight.appendChild(addRoomInlineBtn);
        }

        const addSurchargeInlineBtn = doc.createElement('button');
        addSurchargeInlineBtn.type = 'button';
        addSurchargeInlineBtn.className = 'ops-room-mode-btn';
        addSurchargeInlineBtn.setAttribute('data-action', 'add-surcharge');
        addSurchargeInlineBtn.textContent = '+ Thêm phụ thu';
        addSurchargeInlineBtn.addEventListener('click', () => {
          svc.surcharges.push(createSurchargeLine({ nights: svc.serviceType === 'hotel' ? svc.nights : 1 }));
          resetSubmissionKey();
          renderServices();
          updateTotalsUi();
        });
        roomsHeadRight.appendChild(addSurchargeInlineBtn);

        roomsHead.append(roomsTitle, roomsHeadRight);
        roomsSec.appendChild(roomsHead);

        const hasNetHotelRooms = isHotel && Array.isArray(svc.hotelNetLookup?.rooms) && svc.hotelNetLookup.rooms.length > 0;
        const hasCatalogRooms = isHotel && ((Array.isArray(svc.roomOptions) && svc.roomOptions.length > 0) || hasNetHotelRooms);
        const hasSupplierSelected = Boolean(svc.supplierCode || svc.supplierName.trim() || svc.tempSupplierName.trim());

        const bedSplitNoticeEl = doc.createElement('div');
        bedSplitNoticeEl.className = 'ops-help';
        bedSplitNoticeEl.setAttribute('data-bed-split-notice', 'true');
        bedSplitNoticeEl.setAttribute('role', 'status');
        bedSplitNoticeEl.style.color = '#0F766E';
        bedSplitNoticeEl.style.fontWeight = '600';
        bedSplitNoticeEl.hidden = !svc.bedSplitNotice;
        bedSplitNoticeEl.textContent = svc.bedSplitNotice || '';
        roomsSec.appendChild(bedSplitNoticeEl);

        if (isTicket) {
          const isMobView = isCompactMobileOrderViewport(doc);
          const ticketBlock = doc.createElement('div');
          ticketBlock.className = 'ops-do-room-row';
          ticketBlock.setAttribute('data-ticket-inline-section', 'true');

          const paxParts = [];
          if (svc.adults > 0) paxParts.push(`${svc.adults} NL`);
          if (svc.children > 0) paxParts.push(`${svc.children} TE`);
          const selectedAudLines = svc.roomLines.filter((r) => Boolean(r.audienceKey || r.ticketId));
          const totalTicketQty = selectedAudLines.reduce((s, r) => s + Math.max(0, Math.floor(Number(r.qty) || 0)), 0);

          const topMetaRow = doc.createElement('div');
          topMetaRow.style.display = 'flex';
          topMetaRow.style.alignItems = 'center';
          topMetaRow.style.justifyContent = 'space-between';
          topMetaRow.style.gap = '8px';
          topMetaRow.style.marginBottom = '6px';
          const tkHeading = doc.createElement('span');
          tkHeading.className = 'ops-label';
          tkHeading.style.margin = '0';
          tkHeading.textContent = isMobView ? 'Loại vé tham quan' : 'Điểm tham quan & Loại vé';
          const tkBadge = doc.createElement('span');
          tkBadge.className = 'ops-qv10-nights-badge';
          tkBadge.setAttribute('data-ticket-count-badge', 'true');
          tkBadge.textContent = selectedAudLines.length > 0 && totalTicketQty > 0
            ? `${totalTicketQty} vé`
            : (paxParts.join(' \u00b7 ') || '1 NL');
          topMetaRow.append(tkHeading, tkBadge);
          ticketBlock.appendChild(topMetaRow);

          const attrField = doc.createElement('div');
          attrField.className = 'ops-field';
          attrField.style.marginBottom = '8px';
          const attrLbl = doc.createElement('label');
          attrLbl.className = 'ops-label';
          attrLbl.textContent = 'Điểm tham quan';
          const attrInp = doc.createElement('input');
          attrInp.type = 'text';
          attrInp.className = 'ops-input';
          attrInp.setAttribute('data-field', 'ticketAttraction');
          attrInp.placeholder = 'VD: VinWonders Phú Quốc';
          attrInp.value = svc.ticketAttractionName || '';
          attrInp.disabled = isLockedOrder;
          attrInp.addEventListener('input', () => {
            svc.ticketAttractionName = attrInp.value;
            svc.ticketAttractionId = attrInp.value.trim();
            svc.ticketScopeKey = '';
            for (const r of svc.roomLines) {
              r.netManualOverride = false;
              r.netScopeKey = '';
            }
            resetSubmissionKey();
          });
          attrInp.addEventListener('change', () => {
            loadTicketPricingForService(svc);
          });
          attrField.append(attrLbl, attrInp);
          ticketBlock.appendChild(attrField);

          if (!String(svc.checkIn || '').trim()) {
            const needDateBox = doc.createElement('div');
            needDateBox.className = 'tt-net-inline-state';
            needDateBox.setAttribute('data-ticket-pricing-state', 'needs_date');
            needDateBox.textContent = 'Chọn ngày để xem giá';
            ticketBlock.appendChild(needDateBox);
          } else {
            const tkTypeField = doc.createElement('div');
            tkTypeField.className = 'ops-field tt-net-inline-dd-anchor';
            if (!isMobView) {
              const tkTypeLbl = doc.createElement('label');
              tkTypeLbl.className = 'ops-label';
              tkTypeLbl.textContent = 'Loại vé';
              tkTypeField.appendChild(tkTypeLbl);
            }
            const tkSearchInp = doc.createElement('input');
            tkSearchInp.type = 'text';
            tkSearchInp.className = 'ops-input';
            tkSearchInp.setAttribute('data-field', 'ticketTypeSearch');
            tkSearchInp.autocomplete = 'off';
            tkSearchInp.placeholder = isMobView ? 'Chọn loại vé / chương trình' : 'Chọn loại vé';
            tkSearchInp.value = svc.ticketSearchQuery || svc.selectedTicketName || '';
            tkSearchInp.disabled = isLockedOrder;

            const tkDd = doc.createElement('div');
            tkDd.className = `tt-net-inline-dd${isMobView ? ' is-mobile' : ''}`;
            tkDd.setAttribute('data-net-inline-dd', 'ticket');
            tkDd.hidden = !svc.ticketDropdownOpen;

            const drawTicketDd = (queryStr) => {
              tkDd.innerHTML = '';
              const lk = svc.ticketLookup;
              if (lk?.needsDate || !String(svc.checkIn || '').trim()) {
                const st = doc.createElement('div');
                st.className = 'tt-net-inline-dd-empty';
                st.setAttribute('data-ticket-pricing-state', 'needs_date');
                st.textContent = 'Chọn ngày để xem giá';
                tkDd.appendChild(st);
                tkDd.hidden = false;
                return;
              }
              const allTickets = Array.isArray(lk?.tickets) ? lk.tickets : [];
              const qFold = foldOrderMatchKey(queryStr);
              const matched = qFold
                ? allTickets.filter((t) => foldOrderMatchKey(`${t.name} ${t.attractionName}`).includes(qFold))
                : allTickets;

              if (!isMobView) {
                const hd = doc.createElement('div');
                hd.className = 'tt-net-inline-dd-head';
                hd.setAttribute('data-net-dd-header', 'ticket');
                const h1 = doc.createElement('span');
                h1.textContent = 'Loại vé';
                const h2 = doc.createElement('span');
                h2.textContent = 'Giá CTV / vé';
                const h3Wrap = doc.createElement('div');
                h3Wrap.className = 'tt-net-inline-dd-head-right';
                const h3 = doc.createElement('span');
                h3.textContent = 'NET / vé';
                const hDate = doc.createElement('span');
                hDate.className = 'tt-net-inline-dd-head-date';
                hDate.textContent = formatIsoDateVi(svc.checkIn);
                h3Wrap.append(h3, hDate);
                const h4 = doc.createElement('span');
                hd.append(h1, h2, h3Wrap, h4);
                tkDd.appendChild(hd);
              }

              const listEl = doc.createElement('div');
              listEl.className = 'tt-net-inline-dd-list';
              if (svc.ticketLookupLoading && matched.length === 0) {
                const ld = doc.createElement('div');
                ld.className = 'tt-net-inline-dd-empty';
                ld.textContent = 'Đang tải bảng giá vé...';
                listEl.appendChild(ld);
              } else if (!matched.length) {
                const emp = doc.createElement('div');
                emp.className = 'tt-net-inline-dd-empty';
                emp.textContent = 'Chưa có loại vé áp dụng cho ngày đã chọn.';
                listEl.appendChild(emp);
              } else {
                for (const tk of matched) {
                  const rowBtn = doc.createElement('button');
                  rowBtn.type = 'button';
                  rowBtn.className = `tt-net-inline-dd-item${tk.ticketId === svc.selectedTicketId ? ' is-active' : ''}`;
                  rowBtn.setAttribute('data-net-dd-option', tk.ticketId);
                  rowBtn.setAttribute('data-ticket-option-name', tk.name);

                  const ctvAria = tk.totalCtvVnd !== null ? `${formatVndNumberDots(tk.totalCtvVnd)}đ` : 'Chờ giá';
                  const netAria = tk.totalNetVnd !== null ? `${formatVndNumberDots(tk.totalNetVnd)}đ` : 'Chờ NET';
                  rowBtn.setAttribute('aria-label', `${tk.name}, Giá CTV ${ctvAria}, Giá NET ${netAria}`);

                  if (isMobView) {
                    const leftCol = doc.createElement('div');
                    leftCol.className = 'tt-net-inline-dd-name-col';
                    const nEl = doc.createElement('div');
                    nEl.className = 'tt-net-inline-dd-name';
                    nEl.textContent = tk.name;
                    leftCol.appendChild(nEl);

                    const rightStack = doc.createElement('div');
                    rightStack.className = 'tt-net-inline-dd-prices-stack';
                    const topPrice = doc.createElement('div');
                    topPrice.className = `tt-net-inline-dd-ctv${tk.totalCtvVnd === null ? ' tt-net-inline-dd-pending' : ''}`;
                    topPrice.setAttribute('data-mobile-price', 'ctv');
                    topPrice.textContent = tk.totalCtvVnd !== null ? formatVndNumberDots(tk.totalCtvVnd) : 'Chờ giá';
                    const botPrice = doc.createElement('div');
                    botPrice.className = `tt-net-inline-dd-net${tk.totalNetVnd === null ? ' tt-net-inline-dd-pending' : ''}`;
                    botPrice.setAttribute('data-mobile-price', 'net');
                    botPrice.textContent = tk.totalNetVnd !== null ? formatVndNumberDots(tk.totalNetVnd) : 'Chờ NET';
                    rightStack.append(topPrice, botPrice);
                    rowBtn.append(leftCol, rightStack);
                  } else {
                    const nameCol = doc.createElement('div');
                    nameCol.className = 'tt-net-inline-dd-name-col';
                    const nEl = doc.createElement('div');
                    nEl.className = 'tt-net-inline-dd-name';
                    nEl.textContent = tk.name;
                    nameCol.appendChild(nEl);
                    if (tk.ruleSummary) {
                      const subEl = doc.createElement('div');
                      subEl.className = 'tt-net-inline-dd-sub';
                      subEl.textContent = tk.ruleSummary;
                      nameCol.appendChild(subEl);
                    }

                    const ctvCol = doc.createElement('div');
                    ctvCol.className = 'tt-net-inline-dd-ctv';
                    const ctvParts = tk.audiences.map((a) => (
                      a.ctvUnitVnd !== null ? `${a.shortCode} ${formatVndNumberDots(a.ctvUnitVnd)}` : `${a.shortCode} Chờ giá bán`
                    ));
                    ctvCol.textContent = ctvParts.length ? ctvParts.join(' \u00b7 ') : (tk.totalCtvVnd !== null ? formatVndNumberDots(tk.totalCtvVnd) : 'Chờ giá bán');

                    const netCol = doc.createElement('div');
                    netCol.className = 'tt-net-inline-dd-net';
                    const allMissingNet = tk.audiences.length > 0 && tk.audiences.every((a) => a.netUnitVnd === null);
                    const anyMissingNet = tk.audiences.some((a) => a.netUnitVnd === null);
                    if (allMissingNet || (tk.audiences.length === 0 && tk.totalNetVnd === null)) {
                      netCol.classList.add('tt-net-inline-dd-pending');
                      netCol.textContent = 'Chờ NET';
                    } else if (tk.audiences.length > 0) {
                      if (anyMissingNet) netCol.classList.add('tt-net-inline-dd-pending');
                      netCol.textContent = tk.audiences.map((a) => (
                        a.netUnitVnd !== null ? `${a.shortCode} ${formatVndNumberDots(a.netUnitVnd)}` : `${a.shortCode} Chờ NET`
                      )).join(' \u00b7 ');
                    } else {
                      netCol.textContent = formatVndNumberDots(tk.totalNetVnd);
                    }

                    const chev = doc.createElement('span');
                    chev.className = 'tt-net-inline-dd-chev';
                    chev.appendChild(createChevronRightSvg(doc));

                    rowBtn.append(nameCol, ctvCol, netCol, chev);
                  }

                  rowBtn.addEventListener('mousedown', (ev) => {
                    ev.preventDefault();
                    applySelectedTicketToService(svc, tk);
                  });
                  rowBtn.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    applySelectedTicketToService(svc, tk);
                  });
                  listEl.appendChild(rowBtn);
                }
              }
              tkDd.appendChild(listEl);
              tkDd.hidden = false;
            };

            const openAndLoadTickets = () => {
              if (isLockedOrder) return;
              svc.ticketDropdownOpen = true;
              drawTicketDd('');
              if (!svc.ticketLookup || svc.ticketLookup.useDate !== svc.checkIn) {
                loadTicketPricingForService(svc, { rerender: false }).then(() => {
                  if (!destroyed && svc.ticketDropdownOpen) drawTicketDd(tkSearchInp.value === svc.selectedTicketName ? '' : tkSearchInp.value);
                });
              }
            };

            tkSearchInp.addEventListener('focus', openAndLoadTickets);
            tkSearchInp.addEventListener('click', openAndLoadTickets);
            tkSearchInp.addEventListener('input', () => {
              svc.ticketSearchQuery = tkSearchInp.value;
              svc.ticketDropdownOpen = true;
              drawTicketDd(tkSearchInp.value);
            });
            tkSearchInp.addEventListener('blur', () => {
              setTimeout(() => {
                svc.ticketDropdownOpen = false;
                tkDd.hidden = true;
              }, 160);
            });

            if (svc.ticketDropdownOpen) drawTicketDd('');
            tkTypeField.append(tkSearchInp, tkDd);
            ticketBlock.appendChild(tkTypeField);

            // NET-04 Audience Table right under Loại vé when a ticket is selected
            if (selectedAudLines.length > 0) {
              const audTable = doc.createElement('div');
              audTable.className = 'tt-net-inline-table';
              audTable.setAttribute('data-ticket-audience-table', 'true');

              const audHead = doc.createElement('div');
              audHead.className = 'tt-net-inline-table-head';
              for (const hTxt of ['Đối tượng', 'SL', 'Giá CTV / vé', 'NET / vé', 'Ghi chú']) {
                const sp = doc.createElement('span');
                sp.textContent = hTxt;
                audHead.appendChild(sp);
              }
              audTable.appendChild(audHead);

              const audFootLeft = doc.createElement('span');
              audFootLeft.setAttribute('data-ticket-table-qty-summary', 'true');
              const audFootTotal = doc.createElement('span');
              audFootTotal.className = 'tt-net-inline-table-total';
              audFootTotal.setAttribute('data-ticket-table-sell-total', 'true');

              const syncTicketTableFooter = () => {
                const parts = [];
                let sumQ = 0;
                let sumSell = 0;
                let hasMissingSell = false;
                for (const ln of selectedAudLines) {
                  const q = Math.max(0, Math.floor(Number(ln.qty) || 0));
                  sumQ += q;
                  if (q > 0) {
                    parts.push(`${q} ${ln.audienceShortCode || ln.audienceLabel || 'vé'}`);
                    if (ln.unitSell === null || ln.unitSell === undefined) hasMissingSell = true;
                    else sumSell += Math.round(Number(ln.unitSell) * q);
                  }
                }
                tkBadge.textContent = `${sumQ} vé`;
                audFootLeft.textContent = `${parts.join(' + ')} = ${sumQ} vé`;
                audFootTotal.textContent = hasMissingSell ? 'Chờ giá bán' : formatVnd(sumSell);
              };

              selectedAudLines.forEach((ln) => {
                const row = doc.createElement('div');
                row.className = 'tt-net-inline-table-row';
                row.setAttribute('data-ticket-audience-row', ln.audienceKey || ln.uid);

                const audLbl = doc.createElement('div');
                audLbl.className = 'tt-net-inline-table-aud';
                audLbl.textContent = ln.audienceLabel || ln.roomName;

                const qInp = doc.createElement('input');
                qInp.type = 'number';
                qInp.min = '0';
                qInp.max = '999';
                qInp.step = '1';
                qInp.className = 'ops-input';
                qInp.style.textAlign = 'center';
                qInp.setAttribute('data-ticket-line-field', 'qty');
                qInp.setAttribute('aria-label', `Số lượng ${ln.audienceLabel || ''}`);
                qInp.value = String(ln.qty);
                qInp.disabled = isLockedOrder;
                qInp.addEventListener('input', () => {
                  const n = Math.max(0, Math.floor(Number(qInp.value) || 0));
                  ln.qty = n;
                  ln.qtyRaw = String(n);
                  ln.qtyInvalid = false;
                  syncTicketTableFooter();
                  resetSubmissionKey();
                  updateServiceLiveUi(svc);
                  updateTotalsUi();
                });

                const ctvInp = doc.createElement('input');
                ctvInp.type = 'text';
                ctvInp.inputMode = 'numeric';
                ctvInp.className = 'ops-input';
                ctvInp.setAttribute('data-ticket-line-field', 'unitSell');
                ctvInp.setAttribute('data-field', 'unitSell');
                ctvInp.setAttribute('aria-label', `Giá CTV / vé ${ln.audienceLabel || ''}`);
                ctvInp.placeholder = 'Chờ giá bán';
                ctvInp.value = ln.unitSell !== null && ln.unitSell !== undefined ? formatVndNumberDots(ln.unitSell) : '';
                ctvInp.disabled = isLockedOrder;
                const ctvCtrl = bindVndMoneyInput(ctvInp, {
                  allowEmpty: true,
                  allowNegative: false,
                  onValidChange: (val) => {
                    ln.unitSell = val;
                    ln.manualSellOverride = true;
                    syncTicketTableFooter();
                    resetSubmissionKey();
                    updateServiceLiveUi(svc);
                    updateTotalsUi();
                  }
                });
                serviceWidgetCleanups.push(() => ctvCtrl.destroy());

                const netInp = doc.createElement('input');
                netInp.type = 'text';
                netInp.inputMode = 'numeric';
                netInp.className = 'ops-input tt-net-inline-input';
                netInp.setAttribute('data-ticket-line-field', 'unitNet');
                netInp.setAttribute('data-field', 'unitNet');
                netInp.setAttribute('aria-label', `NET / vé ${ln.audienceLabel || ''}`);
                netInp.placeholder = 'Chờ NET';
                netInp.value = ln.unitNet !== null && ln.unitNet !== undefined ? formatVndNumberDots(ln.unitNet) : '';
                netInp.disabled = isLockedOrder;
                const netCtrl = bindVndMoneyInput(netInp, {
                  allowEmpty: true,
                  allowNegative: false,
                  onValidChange: (val) => {
                    ln.unitNet = val;
                    ln.netManualOverride = true;
                    ln.netScopeKey = ln.netScopeKey || `${buildTicketScopeKey(svc, ln.ticketId)}|${ln.audienceKey}`;
                    resetSubmissionKey();
                    updateServiceLiveUi(svc);
                    updateTotalsUi();
                  }
                });
                serviceWidgetCleanups.push(() => netCtrl.destroy());

                const noteInp = doc.createElement('input');
                noteInp.type = 'text';
                noteInp.className = 'ops-input';
                noteInp.setAttribute('data-ticket-line-field', 'lineNote');
                noteInp.setAttribute('aria-label', `Ghi chú ${ln.audienceLabel || ''}`);
                noteInp.placeholder = 'Ghi chú dòng vé';
                noteInp.value = ln.lineNote || '';
                noteInp.disabled = isLockedOrder;
                noteInp.addEventListener('input', () => {
                  ln.lineNote = noteInp.value;
                  resetSubmissionKey();
                });

                row.append(audLbl, qInp, ctvInp, netInp, noteInp);
                audTable.appendChild(row);
              });

              const audFoot = doc.createElement('div');
              audFoot.className = 'tt-net-inline-table-foot';
              audFoot.append(audFootLeft, audFootTotal);
              audTable.appendChild(audFoot);
              syncTicketTableFooter();
              ticketBlock.appendChild(audTable);

              const addTicketTypeBtn = doc.createElement('button');
              addTicketTypeBtn.type = 'button';
              addTicketTypeBtn.className = 'ops-do-link-btn';
              addTicketTypeBtn.setAttribute('data-action', 'add-ticket-type');
              addTicketTypeBtn.style.marginTop = '6px';
              addTicketTypeBtn.textContent = '+ Thêm loại vé';
              addTicketTypeBtn.disabled = isLockedOrder;
              addTicketTypeBtn.addEventListener('click', () => {
                svc.ticketDropdownOpen = true;
                tkSearchInp.focus();
                openAndLoadTickets();
              });
              ticketBlock.appendChild(addTicketTypeBtn);
            }
          }
          roomsSec.appendChild(ticketBlock);
        }

        const roomLinesToRender = isTicket ? [] : svc.roomLines;
        const isSoleHotelRoomLine = isHotel && roomLinesToRender.length === 1;
        let soleRoomAddBedBtn = null;
        let soleRoomBoxRef = null;

        // Desktop 8-column room table header (1:1 Desktop mockup: Hạng phòng * | Số phòng * | Số đêm * | Loại giường | Giường phụ | Giá bán / đêm | NET / đêm | Thành tiền | )
        if (isHotel && roomLinesToRender.length > 0 && roomLinesToRender.every((r) => (Array.isArray(r.bedConfigs) ? r.bedConfigs.length : 1) === 1)) {
          const rmTableHead = doc.createElement('div');
          rmTableHead.className = 'ops-do-room-table-head';
          rmTableHead.setAttribute('data-room-table-head', 'true');
          const cols = [
            { text: 'Hạng phòng', req: true, right: false },
            { text: 'Số phòng', req: true, right: false },
            { text: 'Số đêm', req: true, right: false },
            { text: 'Loại giường', req: false, right: false },
            { text: 'Giường phụ', req: false, right: false },
            { text: 'Giá bán / đêm', req: false, right: false },
            { text: 'NET / đêm', req: false, right: false },
            { text: 'Thành tiền', req: false, right: true },
            { text: '', req: false, right: false }
          ];
          for (const col of cols) {
            const sp = doc.createElement('span');
            if (col.right) sp.className = 'is-right';
            if (col.text) setRequiredLabel(doc, sp, col.text, col.req);
            rmTableHead.appendChild(sp);
          }
          roomsSec.appendChild(rmTableHead);
        }

        roomLinesToRender.forEach((rm, rmIdx) => {
          if (isHotel) syncDetailedLineBedFields(rm);

          const rmBox = doc.createElement('div');
          rmBox.className = `ops-do-room-row${isHotel ? ` is-hotel-row${rm.bedConfigs.length === 1 ? ' is-single-bed-row' : ' is-multi-bed-row'}${isSoleHotelRoomLine ? ' is-sole-room-line' : ''}` : ''}`;
          rmBox.setAttribute('data-room-line-index', String(rmIdx));

          // Room line top: Hạng phòng *
          const rmTop = doc.createElement('div');
          rmTop.className = 'ops-do-room-top';

          const rmNameField = doc.createElement('div');
          rmNameField.className = 'ops-field ops-do-room-name-field';
          const rmNameLblRow = doc.createElement('div');
          rmNameLblRow.className = 'ops-room-label-row';
          rmNameLblRow.style.display = 'flex';
          rmNameLblRow.style.alignItems = 'center';
          rmNameLblRow.style.justifyContent = 'space-between';
          rmNameLblRow.style.gap = '8px';
          rmNameLblRow.style.flexWrap = 'wrap';

          const rmLblLeft = doc.createElement('div');
          rmLblLeft.style.display = 'inline-flex';
          rmLblLeft.style.alignItems = 'center';
          rmLblLeft.style.gap = '6px';
          const rmNameLbl = doc.createElement('label');
          rmNameLbl.className = 'ops-label';
          rmNameLbl.style.margin = '0';
          if (isHotel) {
            setRequiredLabel(doc, rmNameLbl, svc.roomLines.length > 1 ? `Hạng phòng #${rmIdx + 1}` : 'Hạng phòng', true);
          } else {
            rmNameLbl.textContent = svc.roomLines.length > 1 ? `Mô tả dịch vụ ${rmIdx + 1}` : 'Mô tả dịch vụ';
          }
          rmLblLeft.appendChild(rmNameLbl);

          const useCatalogCombo = isHotel && hasCatalogRooms && !rm.isManualRoom;
          const showManualBadge = isHotel && hasSupplierSelected && !svc.loadingRooms && !svc.roomLoadError && (rm.isManualRoom || !hasCatalogRooms);

          if (showManualBadge || (hasCatalogRooms && rm.isManualRoom)) {
            const badgeGrp = doc.createElement('div');
            badgeGrp.className = 'ops-do-inline-badges';
            if (showManualBadge) {
              const mb = doc.createElement('span');
              mb.className = 'ops-manual-badge';
              mb.setAttribute('data-manual-room-badge', 'true');
              mb.textContent = 'Nhập tay';
              badgeGrp.appendChild(mb);
            }
            if (hasCatalogRooms && rm.isManualRoom) {
              const backCatBtn = doc.createElement('button');
              backCatBtn.type = 'button';
              backCatBtn.className = 'ops-room-mode-btn';
              backCatBtn.textContent = 'Chọn theo KS';
              backCatBtn.addEventListener('click', () => {
                rm.isManualRoom = false;
                rm.roomName = '';
                resetSubmissionKey();
                onRoomPriceContextChanged(svc, rm, 'room');
                renderServices();
              });
              badgeGrp.appendChild(backCatBtn);
            }
            rmLblLeft.appendChild(badgeGrp);
          }

          rmNameLblRow.appendChild(rmLblLeft);
          rmNameField.appendChild(rmNameLblRow);

          let hotelTotalQtyErr = null;
          if (isHotel) {
            hotelTotalQtyErr = doc.createElement('p');
            hotelTotalQtyErr.className = 'ops-help';
            hotelTotalQtyErr.setAttribute('data-room-qty-error', 'true');
            hotelTotalQtyErr.setAttribute('role', 'alert');
            hotelTotalQtyErr.style.color = '#DC2626';
            hotelTotalQtyErr.style.fontWeight = '600';
            hotelTotalQtyErr.style.margin = '0';
            hotelTotalQtyErr.hidden = !rm.qtyInvalid;
            hotelTotalQtyErr.textContent = rm.qtyInvalid ? (rm.qtyError || 'Số phòng phải lớn hơn 0.') : '';
          }

          if (isHotel && !hasSupplierSelected) {
            const noHotelHint = doc.createElement('div');
            noHotelHint.className = 'ops-help';
            noHotelHint.setAttribute('data-room-picker-state', 'no_hotel');
            noHotelHint.textContent = 'Chọn khách sạn trước';
            rmNameField.appendChild(noHotelHint);
          } else if (isHotel && svc.loadingRooms && !hasNetHotelRooms) {
            const ldHint = doc.createElement('div');
            ldHint.className = 'ops-help';
            ldHint.setAttribute('data-room-picker-state', 'loading');
            ldHint.textContent = 'Đang tải danh mục hạng phòng...';
            rmNameField.appendChild(ldHint);
          } else if (isHotel && svc.roomLoadError && !hasCatalogRooms) {
            const errRow = doc.createElement('div');
            errRow.setAttribute('data-room-picker-state', 'error');
            errRow.style.display = 'flex';
            errRow.style.alignItems = 'center';
            errRow.style.gap = '8px';
            errRow.style.flexWrap = 'wrap';
            const errTxt = doc.createElement('span');
            errTxt.className = 'ops-help';
            errTxt.style.color = '#B91C1C';
            errTxt.textContent = 'Chưa tải được hạng phòng';
            const retryBtn = doc.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'ops-room-mode-btn';
            retryBtn.setAttribute('data-action', 'retry-room-types');
            retryBtn.textContent = 'Thử lại';
            retryBtn.addEventListener('click', () => {
              loadRoomTypesForService(svc, svc.selectedSupplier, { forceRefresh: true });
            });
            errRow.append(errTxt, retryBtn);
            rmNameField.appendChild(errRow);
          } else if (useCatalogCombo) {
            const isMobHotel = isCompactMobileOrderViewport(doc);
            const comboWrap = doc.createElement('div');
            comboWrap.className = 'ops-combo-wrap tt-net-inline-dd-anchor';
            comboWrap.setAttribute('data-room-picker-state', 'catalog');
            const roomSearchInp = doc.createElement('input');
            roomSearchInp.type = 'text';
            roomSearchInp.className = 'ops-input';
            roomSearchInp.setAttribute('data-field', 'roomTypeSelect');
            roomSearchInp.autocomplete = 'off';
            roomSearchInp.placeholder = isMobHotel ? 'Chọn hạng phòng / chương trình' : 'Chọn hạng phòng';
            roomSearchInp.value = rm.roomName;
            roomSearchInp.disabled = isLockedOrder;

            const roomDd = doc.createElement('div');
            roomDd.className = hasNetHotelRooms
              ? `tt-net-inline-dd${isMobHotel ? ' is-mobile' : ''}`
              : 'ops-combo-dropdown';
            if (hasNetHotelRooms) roomDd.setAttribute('data-net-inline-dd', 'hotel');
            roomDd.hidden = true;

            let openBreakdownRoomId = '';
            let ddInteractionLock = false;

            const applyHotelNetRoomOption = (opt) => {
              if (isLockedOrder) return;
              const prevScope = rm.netScopeKey || buildRoomPriceKey(svc, rm);
              rm.isManualRoom = false;
              rm.roomName = opt.roomName;
              rm.programTitle = opt.programTitle || '';
              rm.nightlyBreakdown = Array.isArray(opt.nightlyBreakdown) ? opt.nightlyBreakdown : [];
              const nextScope = buildRoomPriceKey(svc, rm);
              rm.stayTotalCtvPerRoom = opt.totalCtvVnd;
              rm.unitSell = opt.unitCtvPerNight;
              rm.manualSellOverride = false;
              rm.quoteSellLocked = false;
              rm.sellSource = 'web';
              if (prevScope !== nextScope) {
                rm.netManualOverride = false;
                rm.netScopeKey = nextScope;
              }
              reconcileLineNetWithMaster(rm, opt.unitNetPerNight, nextScope, { isOrderLocked: isLockedOrder });
              if (!rm.netManualOverride) {
                rm.stayTotalNetPerRoom = opt.totalNetVnd;
                rm.unitNet = opt.unitNetPerNight;
              }
              roomSearchInp.value = opt.roomName;
              roomDd.hidden = true;
              resetSubmissionKey();
              renderServices();
              updateTotalsUi();
            };

            const drawDd = (qStr) => {
              roomDd.innerHTML = '';
              const qF = foldDetailedVi(qStr);
              const netRooms = Array.isArray(svc.hotelNetLookup?.rooms) ? svc.hotelNetLookup.rooms : [];
              if (netRooms.length > 0) {
                roomDd.className = `tt-net-inline-dd${isMobHotel ? ' is-mobile' : ''}`;
                roomDd.setAttribute('data-net-inline-dd', 'hotel');
                const nightsCount = Math.max(1, svc.hotelNetLookup?.nights || diffCalendarNights(svc.checkIn, svc.checkOut) || 1);
                if (!isMobHotel) {
                  const hd = doc.createElement('div');
                  hd.className = 'tt-net-inline-dd-head';
                  hd.setAttribute('data-net-dd-header', 'hotel');
                  const h1 = doc.createElement('span');
                  h1.textContent = 'Hạng phòng';
                  const h2 = doc.createElement('span');
                  h2.textContent = `Giá CTV / ${nightsCount} đêm`;
                  const h3 = doc.createElement('span');
                  h3.textContent = `NET / ${nightsCount} đêm`;
                  const h4 = doc.createElement('span');
                  hd.append(h1, h2, h3, h4);
                  roomDd.appendChild(hd);
                }

                const listEl = doc.createElement('div');
                listEl.className = 'tt-net-inline-dd-list';
                const matched = qF ? netRooms.filter((o) => foldDetailedVi(o.roomName).includes(qF)) : netRooms;
                if (!matched.length) {
                  const emp = doc.createElement('div');
                  emp.className = 'tt-net-inline-dd-empty';
                  emp.textContent = 'Không có hạng phòng khớp từ khóa.';
                  listEl.appendChild(emp);
                } else {
                  for (const opt of matched) {
                    const rowWrap = doc.createElement('div');
                    const rowBtn = doc.createElement('div');
                    rowBtn.setAttribute('role', 'button');
                    rowBtn.tabIndex = 0;
                    rowBtn.className = `tt-net-inline-dd-item${foldDetailedVi(opt.roomName) === foldDetailedVi(rm.roomName) ? ' is-active' : ''}`;
                    rowBtn.setAttribute('data-net-dd-option', opt.roomName);

                    const ctvAria = opt.totalCtvVnd !== null ? `${formatVndNumberDots(opt.totalCtvVnd)}đ` : 'Chờ giá';
                    const netAria = opt.totalNetVnd !== null ? `${formatVndNumberDots(opt.totalNetVnd)}đ` : 'Chờ NET';
                    rowBtn.setAttribute('aria-label', `${opt.roomName}, Giá CTV ${ctvAria}, Giá NET ${netAria}`);

                    const toggleBreakdown = (ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();
                      ddInteractionLock = true;
                      openBreakdownRoomId = openBreakdownRoomId === opt.roomId ? '' : opt.roomId;
                      drawDd(qStr);
                      setTimeout(() => { ddInteractionLock = false; }, 180);
                    };

                    if (isMobHotel) {
                      const leftCol = doc.createElement('div');
                      leftCol.className = 'tt-net-inline-dd-name-col';
                      const nEl = doc.createElement('div');
                      nEl.className = 'tt-net-inline-dd-name';
                      nEl.textContent = opt.roomName;
                      leftCol.appendChild(nEl);

                      const rightStack = doc.createElement('div');
                      rightStack.className = 'tt-net-inline-dd-prices-stack';
                      const topPrice = doc.createElement('button');
                      topPrice.type = 'button';
                      topPrice.className = `tt-net-inline-dd-price-btn tt-net-inline-dd-ctv${opt.totalCtvVnd === null ? ' tt-net-inline-dd-pending' : ''}`;
                      topPrice.setAttribute('data-mobile-price', 'ctv');
                      topPrice.setAttribute('data-net-dd-price-trigger', 'true');
                      topPrice.textContent = opt.totalCtvVnd !== null ? formatVndNumberDots(opt.totalCtvVnd) : 'Chờ giá';
                      topPrice.addEventListener('mousedown', toggleBreakdown);
                      topPrice.addEventListener('click', toggleBreakdown);

                      const botPrice = doc.createElement('button');
                      botPrice.type = 'button';
                      botPrice.className = `tt-net-inline-dd-price-btn tt-net-inline-dd-net${opt.totalNetVnd === null ? ' tt-net-inline-dd-pending' : ''}`;
                      botPrice.setAttribute('data-mobile-price', 'net');
                      botPrice.setAttribute('data-net-dd-price-trigger', 'true');
                      botPrice.textContent = opt.totalNetVnd !== null ? formatVndNumberDots(opt.totalNetVnd) : 'Chờ NET';
                      botPrice.addEventListener('mousedown', toggleBreakdown);
                      botPrice.addEventListener('click', toggleBreakdown);

                      rightStack.append(topPrice, botPrice);
                      rowBtn.append(leftCol, rightStack);
                    } else {
                      const nameCol = doc.createElement('div');
                      nameCol.className = 'tt-net-inline-dd-name-col';
                      const nEl = doc.createElement('div');
                      nEl.className = 'tt-net-inline-dd-name';
                      nEl.textContent = opt.roomName;
                      nameCol.appendChild(nEl);
                      if (opt.occupancyLabel) {
                        const subEl = doc.createElement('div');
                        subEl.className = 'tt-net-inline-dd-sub';
                        subEl.textContent = opt.occupancyLabel;
                        nameCol.appendChild(subEl);
                      }

                      const ctvBtn = doc.createElement('button');
                      ctvBtn.type = 'button';
                      ctvBtn.className = `tt-net-inline-dd-price-btn tt-net-inline-dd-ctv${opt.totalCtvVnd === null ? ' tt-net-inline-dd-pending' : ''}`;
                      ctvBtn.setAttribute('data-net-dd-price-trigger', 'true');
                      ctvBtn.textContent = opt.totalCtvVnd !== null ? formatVndNumberDots(opt.totalCtvVnd) : 'Chờ giá bán';
                      ctvBtn.addEventListener('mousedown', toggleBreakdown);
                      ctvBtn.addEventListener('click', toggleBreakdown);

                      const netBtn = doc.createElement('button');
                      netBtn.type = 'button';
                      netBtn.className = `tt-net-inline-dd-price-btn tt-net-inline-dd-net${opt.totalNetVnd === null ? ' tt-net-inline-dd-pending' : ''}`;
                      netBtn.setAttribute('data-net-dd-price-trigger', 'true');
                      netBtn.textContent = opt.totalNetVnd !== null ? formatVndNumberDots(opt.totalNetVnd) : 'Chờ NET';
                      netBtn.addEventListener('mousedown', toggleBreakdown);
                      netBtn.addEventListener('click', toggleBreakdown);

                      const chev = doc.createElement('span');
                      chev.className = 'tt-net-inline-dd-chev';
                      chev.appendChild(createChevronRightSvg(doc));

                      rowBtn.append(nameCol, ctvBtn, netBtn, chev);
                    }

                    rowBtn.addEventListener('mousedown', (ev) => {
                      if (ev.target?.closest?.('[data-net-dd-price-trigger="true"]')) return;
                      ev.preventDefault();
                      applyHotelNetRoomOption(opt);
                    });
                    rowBtn.addEventListener('click', (ev) => {
                      if (ev.target?.closest?.('[data-net-dd-price-trigger="true"]')) return;
                      ev.preventDefault();
                      applyHotelNetRoomOption(opt);
                    });

                    rowWrap.appendChild(rowBtn);
                    if (openBreakdownRoomId === opt.roomId && opt.nightlyBreakdown.length > 0) {
                      const bdBox = doc.createElement('div');
                      bdBox.className = 'tt-net-inline-dd-breakdown';
                      bdBox.setAttribute('data-nightly-breakdown-popover', opt.roomName);
                      for (const ng of opt.nightlyBreakdown) {
                        const br = doc.createElement('div');
                        br.className = 'tt-net-inline-dd-breakdown-row';
                        const left = doc.createElement('span');
                        left.textContent = [formatIsoDateVi(ng.date) || ng.date, ng.dayType].filter(Boolean).join(' \u00b7 ');
                        const right = doc.createElement('span');
                        right.className = 'tt-net-inline-dd-breakdown-prices';
                        const cSp = doc.createElement('strong');
                        cSp.style.color = '#0D5A4D';
                        cSp.textContent = ng.ctvVnd !== null ? formatVndNumberDots(ng.ctvVnd) : 'Chờ giá';
                        const nSp = doc.createElement('span');
                        nSp.className = ng.netVnd === null ? 'tt-net-inline-dd-pending' : '';
                        nSp.textContent = ng.netVnd !== null ? formatVndNumberDots(ng.netVnd) : 'Chờ NET';
                        right.append(cSp, nSp);
                        br.append(left, right);
                        bdBox.appendChild(br);
                      }
                      rowWrap.appendChild(bdBox);
                    }
                    listEl.appendChild(rowWrap);
                  }
                }
                roomDd.appendChild(listEl);
                const manBtn = doc.createElement('button');
                manBtn.type = 'button';
                manBtn.className = 'tt-net-inline-dd-manual';
                manBtn.textContent = 'Nhập tay hạng phòng khác';
                manBtn.addEventListener('mousedown', (ev) => {
                  ev.preventDefault();
                  rm.isManualRoom = true;
                  roomDd.hidden = true;
                  resetSubmissionKey();
                  renderServices();
                });
                roomDd.appendChild(manBtn);
                roomDd.hidden = false;
                return;
              }

              const matched = qF ? svc.roomOptions.filter((o) => foldDetailedVi(o).includes(qF)) : svc.roomOptions;
              for (const optName of matched.slice(0, 40)) {
                const b = doc.createElement('button');
                b.type = 'button';
                b.className = 'ops-combo-item';
                b.textContent = optName;
                b.addEventListener('mousedown', (ev) => {
                  ev.preventDefault();
                  rm.isManualRoom = false;
                  rm.roomName = optName;
                  rm.stayTotalCtvPerRoom = null;
                  rm.stayTotalNetPerRoom = null;
                  rm.netManualOverride = false;
                  roomSearchInp.value = optName;
                  roomDd.hidden = true;
                  resetSubmissionKey();
                  updateServiceLiveUi(svc);
                  onRoomPriceContextChanged(svc, rm, 'room');
                });
                roomDd.appendChild(b);
              }
              const manBtn = doc.createElement('button');
              manBtn.type = 'button';
              manBtn.className = 'ops-combo-create-btn';
              manBtn.textContent = 'Nhập tay hạng phòng khác';
              manBtn.addEventListener('mousedown', (ev) => {
                ev.preventDefault();
                rm.isManualRoom = true;
                roomDd.hidden = true;
                resetSubmissionKey();
                renderServices();
              });
              roomDd.appendChild(manBtn);
              roomDd.hidden = false;
            };

            roomSearchInp.addEventListener('focus', () => drawDd(''));
            roomSearchInp.addEventListener('click', () => drawDd(''));
            roomSearchInp.addEventListener('input', () => {
              rm.roomName = roomSearchInp.value;
              drawDd(roomSearchInp.value);
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              scheduleRoomPriceLookupDebounced(svc, rm);
            });
            roomSearchInp.addEventListener('blur', () => setTimeout(() => { if (!ddInteractionLock) roomDd.hidden = true; }, 160));
            comboWrap.append(roomSearchInp, roomDd);
            rmNameField.appendChild(comboWrap);
          } else {
            const inp = doc.createElement('input');
            inp.type = 'text';
            inp.className = 'ops-input';
            inp.setAttribute('data-field', 'roomName');
            if (isHotel) inp.setAttribute('data-room-picker-state', 'manual');
            else inp.setAttribute('data-order-only-description', 'true');
            inp.placeholder = isHotel ? 'VD: Deluxe Ocean View' : 'VD: Xe 16 chỗ đón sân bay / Vé máy bay (chỉ lưu trên đơn)';
            inp.value = rm.roomName;
            inp.addEventListener('input', () => {
              rm.roomName = inp.value;
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              scheduleRoomPriceLookupDebounced(svc, rm);
            });
            rmNameField.appendChild(inp);

            // [6.1] If NCC has catalogProducts, suggest quick-pick buttons without mutating master NCC
            if (!isHotel && Array.isArray(svc.catalogProducts) && svc.catalogProducts.length > 0) {
              const chipWrap = doc.createElement('div');
              chipWrap.className = 'ops-do-prod-chips';
              chipWrap.setAttribute('data-supplier-products-suggestions', 'true');
              for (const prod of svc.catalogProducts.slice(0, 12)) {
                const pName = String(prod.name || prod.productName || '').trim();
                if (!pName) continue;
                const pBtn = doc.createElement('button');
                pBtn.type = 'button';
                pBtn.className = 'ops-do-prod-chip';
                pBtn.setAttribute('data-catalog-product-pick', String(prod.productId || prod.id || pName));
                pBtn.textContent = prod.unit ? `${pName} (${prod.unit})` : pName;
                pBtn.addEventListener('click', () => {
                  rm.roomName = pName;
                  inp.value = pName;
                  if (Number(prod.defaultSellVnd) > 0 && rm.unitSell === null) {
                    rm.unitSell = Math.round(Number(prod.defaultSellVnd));
                    syncRoomSellInput(svc, rm);
                  }
                  resetSubmissionKey();
                  updateServiceLiveUi(svc);
                  updateTotalsUi();
                });
                chipWrap.appendChild(pBtn);
              }
              rmNameField.appendChild(chipWrap);
            }
          }

          rmTop.appendChild(rmNameField);

          if (!isHotel && svc.roomLines.length > 1) {
            const delRmBtn = doc.createElement('button');
            delRmBtn.type = 'button';
            delRmBtn.className = 'ops-do-del-btn ops-do-del-rm-btn';
            delRmBtn.setAttribute('aria-label', 'Xóa dòng dịch vụ');
            delRmBtn.textContent = '\u00d7';
            delRmBtn.addEventListener('click', () => {
              svc.roomLines.splice(rmIdx, 1);
              svc.bedSplitNotice = '';
              resetSubmissionKey();
              renderServices();
              updateTotalsUi();
            });
            rmTop.appendChild(delRmBtn);
          }
          rmBox.appendChild(rmTop);
          if (isHotel && hotelTotalQtyErr) rmBox.appendChild(hotelTotalQtyErr);

          // Per-room-line Số phòng * | Số đêm * | Loại giường | Giường phụ (4-col Mobile & 8-col Desktop table)
          if (isHotel) {
            const hotelNightsErr = doc.createElement('p');
            hotelNightsErr.className = 'ops-help';
            hotelNightsErr.setAttribute('data-room-nights-error', 'true');
            hotelNightsErr.setAttribute('role', 'alert');
            hotelNightsErr.style.color = '#DC2626';
            hotelNightsErr.style.fontWeight = '600';
            hotelNightsErr.style.margin = '0';
            hotelNightsErr.hidden = !rm.nightsInvalid;
            hotelNightsErr.textContent = rm.nightsInvalid ? (rm.nightsError || 'Số đêm phải là số nguyên lớn hơn 0.') : '';
            rmBox.appendChild(hotelNightsErr);

            const applyDetailedRoomLineNights = (rawVal, inputEl) => {
              const parsed = parseStrictRoomNights(rawVal);
              rm.nightsRaw = rawVal;
              rm.nightsDirty = true;
              rm.nightsInvalid = !parsed.ok;
              rm.nightsError = parsed.error;
              hotelNightsErr.hidden = parsed.ok;
              hotelNightsErr.textContent = parsed.error;
              if (parsed.ok) {
                rm.nights = parsed.value;
                if (inputEl) {
                  inputEl.removeAttribute('aria-invalid');
                  inputEl.style.borderColor = '';
                }
              } else if (inputEl) {
                inputEl.setAttribute('aria-invalid', 'true');
                inputEl.style.borderColor = '#DC2626';
              }
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
              syncSubmittingUi();
            };

            const bedTableWrap = doc.createElement('div');
            bedTableWrap.setAttribute('data-bed-config-table', 'true');
            bedTableWrap.style.display = 'flex';
            bedTableWrap.style.flexDirection = 'column';
            bedTableWrap.style.gap = '6px';

            const bedRowsHost = doc.createElement('div');
            bedRowsHost.className = 'ops-do-bed-rows-host';
            bedRowsHost.style.display = 'flex';
            bedRowsHost.style.flexDirection = 'column';
            bedRowsHost.style.gap = '6px';

            const bedConfigsErrEl = doc.createElement('p');
            bedConfigsErrEl.className = 'ops-help';
            bedConfigsErrEl.setAttribute('data-bed-configs-error', 'true');
            bedConfigsErrEl.setAttribute('role', 'alert');
            bedConfigsErrEl.style.color = '#DC2626';
            bedConfigsErrEl.style.fontWeight = '600';
            bedConfigsErrEl.style.margin = '0';
            bedConfigsErrEl.hidden = true;

            const addBedBtn = doc.createElement('button');
            addBedBtn.type = 'button';
            addBedBtn.className = 'ops-room-mode-btn';
            addBedBtn.setAttribute('data-action', 'add-bed-row');
            addBedBtn.style.alignSelf = 'flex-start';
            addBedBtn.textContent = '+ Loại giường';

            const syncDetailedBedFeedback = () => {
              if (rm.qtyInvalid === true) {
                bedConfigsErrEl.hidden = true;
                bedConfigsErrEl.textContent = '';
                addBedBtn.hidden = true;
                addBedBtn.disabled = true;
                addBedBtn.setAttribute('aria-disabled', 'true');
                return;
              }
              const sumCheck = validateBedConfigsSum(rm);
              bedConfigsErrEl.hidden = sumCheck.ok;
              bedConfigsErrEl.textContent = sumCheck.ok ? '' : sumCheck.error;
              const canSplit = sumCheck.ok && canAddBedConfigRow(rm);
              addBedBtn.hidden = !canSplit;
              addBedBtn.disabled = !canSplit;
              addBedBtn.setAttribute('aria-disabled', canSplit ? 'false' : 'true');
            };

            const applyDetailedTotalRoomQty = (rawVal, inputEl) => {
              const prevCount = rm.bedConfigs.length;
              const parsed = parseStrictRoomQty(rawVal);
              rm.qtyRaw = rawVal;
              rm.qty = parsed.value;
              rm.qtyInvalid = !parsed.ok;
              rm.qtyError = parsed.error;
              hotelTotalQtyErr.hidden = parsed.ok;
              hotelTotalQtyErr.textContent = parsed.error;
              if (!parsed.ok) {
                if (inputEl) {
                  inputEl.setAttribute('aria-invalid', 'true');
                  inputEl.style.borderColor = '#DC2626';
                }
              } else {
                if (inputEl) {
                  inputEl.removeAttribute('aria-invalid');
                  inputEl.style.borderColor = '';
                }
                const rec = reconcileBedConfigsToTotalRooms(rm, parsed.value);
                rm.bedConfigs = rec.line.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
                syncDetailedLineBedFields(rm);
                svc.bedSplitNotice = rec.message || '';
                bedSplitNoticeEl.textContent = svc.bedSplitNotice;
                bedSplitNoticeEl.hidden = !svc.bedSplitNotice;
                if (rec.message) ctx.onToast?.(rec.message, 'info');
              }
              const structureChanged = prevCount !== rm.bedConfigs.length;
              if (structureChanged || rm.bedConfigs.length > 1) {
                renderDetailedBedRows();
              } else {
                syncDetailedBedFeedback();
              }
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
              syncSubmittingUi();
            };

            const renderDetailedBedRows = () => {
              bedRowsHost.innerHTML = '';
              syncDetailedLineBedFields(rm);
              const configs = rm.bedConfigs;
              const single = configs.length === 1;
              rmBox.classList.toggle('is-single-bed-row', single);
              rmBox.classList.toggle('is-multi-bed-row', !single);

              if (single) {
                const cfg = configs[0];
                const rEl = doc.createElement('div');
                rEl.className = 'ops-do-bed-single-row';
                rEl.setAttribute('data-bed-config-row', '0');

                const qtyCol = doc.createElement('div');
                qtyCol.className = 'ops-field ops-do-room-qty-col';
                const qtyLbl = doc.createElement('label');
                qtyLbl.className = 'ops-label';
                setRequiredLabel(doc, qtyLbl, 'Số phòng', true);
                const qtyInp = doc.createElement('input');
                qtyInp.type = 'number';
                qtyInp.min = '1';
                qtyInp.max = '999';
                qtyInp.step = '1';
                qtyInp.className = 'ops-input';
                qtyInp.setAttribute('data-field', 'roomQty');
                qtyInp.setAttribute('data-bed-field', 'qty');
                qtyInp.setAttribute('aria-label', 'Số phòng');
                qtyInp.value = rm.qtyRaw !== undefined ? String(rm.qtyRaw) : String(rm.qty);
                qtyInp.disabled = isLockedOrder;
                if (rm.qtyInvalid) {
                  qtyInp.setAttribute('aria-invalid', 'true');
                  qtyInp.style.borderColor = '#DC2626';
                }
                const onSingleQty = () => applyDetailedTotalRoomQty(qtyInp.value, qtyInp);
                qtyInp.addEventListener('input', onSingleQty);
                qtyInp.addEventListener('change', onSingleQty);
                qtyCol.append(qtyLbl, qtyInp);

                const nightsCol = doc.createElement('div');
                nightsCol.className = 'ops-field ops-do-room-nights-col';
                const nightsLbl = doc.createElement('label');
                nightsLbl.className = 'ops-label';
                setRequiredLabel(doc, nightsLbl, 'Số đêm', true);
                const nightsInp = doc.createElement('input');
                nightsInp.type = 'number';
                nightsInp.min = '1';
                nightsInp.max = '365';
                nightsInp.step = '1';
                nightsInp.className = 'ops-input ops-room-nights-input';
                nightsInp.setAttribute('data-field', 'roomNights');
                nightsInp.setAttribute('data-room-line-nights', 'true');
                nightsInp.setAttribute('aria-label', 'Số đêm');
                nightsInp.value = rm.nightsRaw !== undefined ? String(rm.nightsRaw) : String(getRoomLineNights(svc, rm, svc.nights));
                nightsInp.disabled = isLockedOrder;
                if (rm.nightsInvalid) {
                  nightsInp.setAttribute('aria-invalid', 'true');
                  nightsInp.style.borderColor = '#DC2626';
                }
                const onSingleNights = () => applyDetailedRoomLineNights(nightsInp.value, nightsInp);
                nightsInp.addEventListener('input', onSingleNights);
                nightsInp.addEventListener('change', onSingleNights);
                roomNightsInputs.set(rm.uid, nightsInp);
                nightsCol.append(nightsLbl, nightsInp);

                const subBedWrap = doc.createElement('div');
                subBedWrap.className = 'ops-field ops-do-bed-type-col';
                const subBedLbl = doc.createElement('label');
                subBedLbl.className = 'ops-label';
                subBedLbl.textContent = 'Loại giường';
                const subBedSel = doc.createElement('select');
                subBedSel.className = 'ops-select';
                subBedSel.setAttribute('data-bed-field', 'bedType');
                subBedSel.setAttribute('data-field', 'bedType');
                subBedSel.setAttribute('aria-label', 'Loại giường');
                for (const bo of BED_TYPE_OPTIONS) {
                  const o = doc.createElement('option');
                  o.value = bo.value;
                  o.textContent = bo.label;
                  subBedSel.appendChild(o);
                }
                subBedSel.value = normalizeDetailedBedType(cfg.bedType);
                subBedSel.addEventListener('change', () => {
                  cfg.bedType = normalizeDetailedBedType(subBedSel.value);
                  syncDetailedLineBedFields(rm);
                  resetSubmissionKey();
                  updateServiceLiveUi(svc);
                });
                subBedWrap.append(subBedLbl, subBedSel);

                const subEbWrap = doc.createElement('div');
                subEbWrap.className = 'ops-field ops-do-extrabed-col';
                const subEbLbl = doc.createElement('label');
                subEbLbl.className = 'ops-label';
                subEbLbl.textContent = 'Giường phụ';
                const subEbSel = doc.createElement('select');
                subEbSel.className = 'ops-select';
                subEbSel.setAttribute('data-bed-field', 'extraBed');
                subEbSel.setAttribute('data-field', 'hasExtraBed');
                subEbSel.setAttribute('aria-label', 'Giường phụ');
                subEbSel.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
                subEbSel.value = cfg.extraBed ? 'yes' : 'no';
                subEbSel.addEventListener('change', () => {
                  cfg.extraBed = subEbSel.value === 'yes';
                  syncDetailedLineBedFields(rm);
                  resetSubmissionKey();
                });
                subEbWrap.append(subEbLbl, subEbSel);

                rEl.append(qtyCol, nightsCol, subBedWrap, subEbWrap);
                bedRowsHost.appendChild(rEl);
                syncDetailedBedFeedback();
                return;
              }

              // Multi-bed split mode (>= 2 dòng giường): thanh Tổng số phòng + Số đêm * + bảng tách
              const multiTotalBar = doc.createElement('div');
              multiTotalBar.className = 'ops-do-bed-multi-total';
              const multiTotalLbl = doc.createElement('label');
              multiTotalLbl.className = 'ops-label';
              multiTotalLbl.style.margin = '0';
              setRequiredLabel(doc, multiTotalLbl, 'Tổng số phòng', true);
              const multiTotalInp = doc.createElement('input');
              multiTotalInp.type = 'number';
              multiTotalInp.min = '1';
              multiTotalInp.max = '999';
              multiTotalInp.step = '1';
              multiTotalInp.className = 'ops-input';
              multiTotalInp.setAttribute('data-field', 'roomQty');
              multiTotalInp.setAttribute('aria-label', 'Tổng số phòng');
              multiTotalInp.style.width = '72px';
              multiTotalInp.style.textAlign = 'center';
              multiTotalInp.style.padding = '5px 8px';
              multiTotalInp.value = rm.qtyRaw !== undefined ? String(rm.qtyRaw) : String(rm.qty);
              if (rm.qtyInvalid) {
                multiTotalInp.setAttribute('aria-invalid', 'true');
                multiTotalInp.style.borderColor = '#DC2626';
              }
              const onMultiTotal = () => applyDetailedTotalRoomQty(multiTotalInp.value, multiTotalInp);
              multiTotalInp.addEventListener('input', onMultiTotal);
              multiTotalInp.addEventListener('change', onMultiTotal);

              const multiNightsLbl = doc.createElement('label');
              multiNightsLbl.className = 'ops-label';
              multiNightsLbl.style.margin = '0';
              setRequiredLabel(doc, multiNightsLbl, 'Số đêm', true);
              const multiNightsInp = doc.createElement('input');
              multiNightsInp.type = 'number';
              multiNightsInp.min = '1';
              multiNightsInp.max = '365';
              multiNightsInp.step = '1';
              multiNightsInp.className = 'ops-input ops-room-nights-input';
              multiNightsInp.setAttribute('data-field', 'roomNights');
              multiNightsInp.setAttribute('data-room-line-nights', 'true');
              multiNightsInp.setAttribute('aria-label', 'Số đêm');
              multiNightsInp.style.width = '72px';
              multiNightsInp.style.padding = '5px 8px';
              multiNightsInp.value = rm.nightsRaw !== undefined ? String(rm.nightsRaw) : String(getRoomLineNights(svc, rm, svc.nights));
              multiNightsInp.disabled = isLockedOrder;
              if (rm.nightsInvalid) {
                multiNightsInp.setAttribute('aria-invalid', 'true');
                multiNightsInp.style.borderColor = '#DC2626';
              }
              const onMultiNights = () => applyDetailedRoomLineNights(multiNightsInp.value, multiNightsInp);
              multiNightsInp.addEventListener('input', onMultiNights);
              multiNightsInp.addEventListener('change', onMultiNights);
              roomNightsInputs.set(rm.uid, multiNightsInp);

              const multiPairLeft = doc.createElement('div');
              multiPairLeft.style.cssText = 'display:inline-flex;align-items:center;gap:8px;';
              multiPairLeft.append(multiTotalLbl, multiTotalInp);
              const multiPairRight = doc.createElement('div');
              multiPairRight.style.cssText = 'display:inline-flex;align-items:center;gap:8px;';
              multiPairRight.append(multiNightsLbl, multiNightsInp);

              multiTotalBar.append(multiPairLeft, multiPairRight);
              bedRowsHost.appendChild(multiTotalBar);

              const bedHeadRow = doc.createElement('div');
              bedHeadRow.className = 'ops-do-bed-head-row';
              bedHeadRow.style.display = 'grid';
              bedHeadRow.style.gridTemplateColumns = 'minmax(58px, 0.7fr) minmax(88px, 1fr) minmax(110px, 1.2fr) 26px';
              bedHeadRow.style.gap = '6px';
              bedHeadRow.style.alignItems = 'center';
              for (const hTxt of ['Số phòng', 'Loại giường', 'Giường phụ', '']) {
                const hSpan = doc.createElement('span');
                hSpan.className = 'ops-label';
                hSpan.style.margin = '0';
                hSpan.style.fontSize = '11.5px';
                hSpan.textContent = hTxt;
                bedHeadRow.appendChild(hSpan);
              }
              bedRowsHost.appendChild(bedHeadRow);

              configs.forEach((cfg, cIdx) => {
                const rEl = doc.createElement('div');
                rEl.setAttribute('data-bed-config-row', String(cIdx));
                rEl.style.display = 'grid';
                rEl.style.gridTemplateColumns = 'minmax(58px, 0.7fr) minmax(88px, 1fr) minmax(110px, 1.2fr) 26px';
                rEl.style.gap = '6px';
                rEl.style.alignItems = 'center';

                const subQtyI = doc.createElement('input');
                subQtyI.type = 'number';
                subQtyI.min = '1';
                subQtyI.max = '999';
                subQtyI.step = '1';
                subQtyI.className = 'ops-input';
                subQtyI.setAttribute('data-bed-field', 'qty');
                subQtyI.setAttribute('aria-label', `Số phòng dòng giường ${cIdx + 1}`);
                subQtyI.style.padding = '6px 8px';
                subQtyI.style.textAlign = 'center';
                subQtyI.value = cfg.qtyRaw !== undefined ? String(cfg.qtyRaw) : String(cfg.qty);
                const onSubQtyChanged = () => {
                  cfg.qtyRaw = subQtyI.value;
                  const pSub = parseStrictRoomQty(subQtyI.value);
                  cfg.qty = pSub.ok ? pSub.value : 0;
                  syncDetailedLineBedFields(rm);
                  syncDetailedBedFeedback();
                  resetSubmissionKey();
                  updateServiceLiveUi(svc);
                  syncSubmittingUi();
                };
                subQtyI.addEventListener('input', onSubQtyChanged);
                subQtyI.addEventListener('change', onSubQtyChanged);

                const subBedSel = doc.createElement('select');
                subBedSel.className = 'ops-select';
                subBedSel.setAttribute('data-bed-field', 'bedType');
                subBedSel.setAttribute('data-field', 'bedType');
                subBedSel.setAttribute('aria-label', `Loại giường dòng ${cIdx + 1}`);
                for (const bo of BED_TYPE_OPTIONS) {
                  const o = doc.createElement('option');
                  o.value = bo.value;
                  o.textContent = bo.label;
                  subBedSel.appendChild(o);
                }
                subBedSel.value = normalizeDetailedBedType(cfg.bedType);
                subBedSel.addEventListener('change', () => {
                  cfg.bedType = normalizeDetailedBedType(subBedSel.value);
                  syncDetailedLineBedFields(rm);
                  resetSubmissionKey();
                  updateServiceLiveUi(svc);
                });

                const subEbSel = doc.createElement('select');
                subEbSel.className = 'ops-select';
                subEbSel.setAttribute('data-bed-field', 'extraBed');
                subEbSel.setAttribute('data-field', 'hasExtraBed');
                subEbSel.setAttribute('aria-label', `Giường phụ dòng ${cIdx + 1}`);
                subEbSel.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
                subEbSel.value = cfg.extraBed ? 'yes' : 'no';
                subEbSel.addEventListener('change', () => {
                  cfg.extraBed = subEbSel.value === 'yes';
                  syncDetailedLineBedFields(rm);
                  resetSubmissionKey();
                });

                const rmSubBtn = doc.createElement('button');
                rmSubBtn.type = 'button';
                rmSubBtn.className = 'ops-back-link';
                rmSubBtn.setAttribute('data-bed-action', 'remove-bed-config');
                rmSubBtn.setAttribute('aria-label', `Xóa dòng loại giường ${cIdx + 1}`);
                rmSubBtn.style.color = '#B91C1C';
                rmSubBtn.style.fontSize = '16px';
                rmSubBtn.style.fontWeight = '700';
                rmSubBtn.style.padding = '0';
                rmSubBtn.style.minWidth = '24px';
                rmSubBtn.style.textAlign = 'center';
                rmSubBtn.textContent = '\u00d7';
                rmSubBtn.addEventListener('click', () => {
                  const nextRm = removeBedConfigRowFromLine(rm, cIdx);
                  rm.bedConfigs = nextRm.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
                  syncDetailedLineBedFields(rm);
                  svc.bedSplitNotice = '';
                  bedSplitNoticeEl.textContent = '';
                  bedSplitNoticeEl.hidden = true;
                  renderDetailedBedRows();
                  resetSubmissionKey();
                  updateServiceLiveUi(svc);
                  updateTotalsUi();
                  syncSubmittingUi();
                });

                rEl.append(subQtyI, subBedSel, subEbSel, rmSubBtn);
                bedRowsHost.appendChild(rEl);
              });
              syncDetailedBedFeedback();
            };

            addBedBtn.addEventListener('click', () => {
              if (rm.qtyInvalid === true || !validateBedConfigsSum(rm).ok || !canAddBedConfigRow(rm)) return;
              const nextRm = addBedConfigRowToLine(rm);
              if (!Array.isArray(nextRm.bedConfigs) || nextRm.bedConfigs.length <= rm.bedConfigs.length) return;
              rm.bedConfigs = nextRm.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
              syncDetailedLineBedFields(rm);
              svc.bedSplitNotice = '';
              bedSplitNoticeEl.textContent = '';
              bedSplitNoticeEl.hidden = true;
              renderDetailedBedRows();
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
              syncSubmittingUi();
            });

            renderDetailedBedRows();
            bedTableWrap.append(bedRowsHost, bedConfigsErrEl);
            if (isSoleHotelRoomLine) {
              soleRoomAddBedBtn = addBedBtn;
              soleRoomBoxRef = rmBox;
            } else {
              bedTableWrap.appendChild(addBedBtn);
            }
            rmBox.appendChild(bedTableWrap);
          }

          // Price grid: for hotel -> 2-col (Giá bán / đêm + NET / đêm); for non-hotel -> SL + Giá bán + Giá NET
          const rmGrid = doc.createElement('div');
          rmGrid.className = isHotel ? 'ops-grid-2 ops-do-price-grid' : 'ops-do-room-grid is-non-hotel';
          if (isHotel) rmGrid.style.marginTop = '6px';

          if (!isHotel) {
            const qtyF = doc.createElement('div');
            qtyF.className = 'ops-field';
            const qtyL = doc.createElement('label');
            qtyL.className = 'ops-label';
            qtyL.textContent = 'Số lượng';
            const qtyI = doc.createElement('input');
            qtyI.type = 'number';
            qtyI.min = '1';
            qtyI.max = '999';
            qtyI.step = '1';
            qtyI.className = 'ops-input';
            qtyI.setAttribute('data-field', 'roomQty');
            qtyI.value = rm.qtyRaw !== undefined ? String(rm.qtyRaw) : String(rm.qty);
            const qtyErr = doc.createElement('p');
            qtyErr.className = 'ops-help';
            qtyErr.setAttribute('data-room-qty-error', 'true');
            qtyErr.setAttribute('role', 'alert');
            qtyErr.style.color = '#DC2626';
            qtyErr.style.fontWeight = '600';
            qtyErr.hidden = !rm.qtyInvalid;
            qtyErr.textContent = rm.qtyInvalid ? (rm.qtyError || 'Số lượng phải lớn hơn 0.') : '';
            if (rm.qtyInvalid) {
              qtyI.setAttribute('aria-invalid', 'true');
              qtyI.style.borderColor = '#DC2626';
            }
            const onQtyChanged = () => {
              const parsed = parseStrictRoomQty(qtyI.value);
              rm.qtyRaw = qtyI.value;
              rm.qty = parsed.value;
              rm.qtyInvalid = !parsed.ok;
              rm.qtyError = parsed.error;
              qtyErr.hidden = parsed.ok;
              qtyErr.textContent = parsed.error;
              if (!parsed.ok) {
                qtyI.setAttribute('aria-invalid', 'true');
                qtyI.style.borderColor = '#DC2626';
              } else {
                qtyI.removeAttribute('aria-invalid');
                qtyI.style.borderColor = '';
              }
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
              syncSubmittingUi();
            };
            qtyI.addEventListener('input', onQtyChanged);
            qtyI.addEventListener('change', onQtyChanged);
            qtyF.append(qtyL, qtyI, qtyErr);
            rmGrid.appendChild(qtyF);
          }

          // Unit Sell (VND dot formatted)
          const sellF = doc.createElement('div');
          sellF.className = 'ops-field ops-do-sell-col';
          const sellL = doc.createElement('label');
          sellL.className = 'ops-label';
          sellL.textContent = isHotel ? 'Giá bán / đêm' : 'Giá bán';
          const sellI = doc.createElement('input');
          sellI.type = 'text';
          sellI.className = 'ops-input';
          sellI.setAttribute('data-field', 'unitSell');
          sellI.placeholder = 'VD: 3.000.000';
          sellI.value = rm.unitSell !== null ? formatVndNumberDots(rm.unitSell) : '';
          const sellCtrl = bindVndMoneyInput(sellI, {
            allowEmpty: true,
            allowNegative: false,
            onValidChange: (val) => {
              if (val === null || val === undefined) {
                rm.unitSell = null;
                rm.manualSellOverride = false;
                rm.quoteSellLocked = false;
                rm.keepPriceNotice = false;
                rm.sellSource = '';
                resetSubmissionKey();
                updateServiceLiveUi(svc);
                updateTotalsUi();
                onRoomPriceContextChanged(svc, rm, 'reset');
                return;
              }
              const autoUnit = (rm.lookup && rm.lookup.ok && rm.lookupKey === buildRoomPriceKey(svc, rm))
                ? rm.lookup.unitSellPerNight
                : null;
              rm.unitSell = val;
              if (!(autoUnit !== null && val === autoUnit && rm.sellSource === 'web')) {
                rm.manualSellOverride = true;
                rm.quoteSellLocked = false;
                rm.sellSource = 'manual';
                rm.keepPriceNotice = false;
                rm.lookupSeq.invalidate();
                rm.lookupLoading = false;
              }
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
            }
          });
          serviceWidgetCleanups.push(() => sellCtrl.destroy());
          sellF.append(sellL, sellI);
          rmGrid.appendChild(sellF);

          // Unit NET (VND dot formatted)
          const netF = doc.createElement('div');
          netF.className = 'ops-field ops-do-net-col';
          const netL = doc.createElement('label');
          netL.className = 'ops-label';
          netL.textContent = isHotel ? 'NET / đêm' : 'Giá NET';
          const netI = doc.createElement('input');
          netI.type = 'text';
          netI.className = 'ops-input tt-net-inline-input';
          netI.setAttribute('data-field', 'unitNet');
          netI.placeholder = 'Chờ NET';
          netI.value = rm.unitNet !== null && rm.unitNet !== undefined && (rm.unitNet > 0 || rm.netManualOverride === true)
            ? formatVndNumberDots(rm.unitNet)
            : '';
          netI.disabled = isLockedOrder;
          const netCtrl = bindVndMoneyInput(netI, {
            allowEmpty: true,
            allowNegative: false,
            onValidChange: (val) => {
              rm.unitNet = val;
              rm.netManualOverride = true;
              rm.stayTotalNetPerRoom = null;
              rm.netScopeKey = buildRoomPriceKey(svc, rm);
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
            }
          });
          serviceWidgetCleanups.push(() => netCtrl.destroy());
          netF.append(netL, netI);
          rmGrid.appendChild(netF);

          const calcPill = doc.createElement('div');
          calcPill.className = 'ops-do-room-calc-pill';
          calcPill.setAttribute('data-room-calc-line', 'true');
          calcPill.hidden = true;
          if (isHotel) roomCalcPills.set(rm.uid, calcPill);

          const subLine = doc.createElement('div');
          subLine.className = 'ops-do-line-sub';
          roomSubtotals.set(rm.uid, subLine);

          const priceNote = doc.createElement('div');
          priceNote.className = 'ops-do-price-note';
          priceNote.setAttribute('data-room-price-note', rm.uid);
          priceNote.hidden = true;
          serviceDomRefs.get(svc.uid).roomPriceUi.set(rm.uid, { noteEl: priceNote, sellInput: sellI, sellCtrl });
          renderRoomPriceNote(priceNote, svc, rm);

          if (isHotel) {
            const rowTotalCol = doc.createElement('div');
            rowTotalCol.className = 'ops-do-room-total-col';
            rowTotalCol.setAttribute('data-room-line-total', 'true');
            roomLineTotals.set(rm.uid, rowTotalCol);

            const rowDelCol = doc.createElement('button');
            rowDelCol.type = 'button';
            rowDelCol.className = 'ops-do-room-del-col';
            rowDelCol.setAttribute('data-action', 'remove-room-line-inline');
            rowDelCol.setAttribute('aria-label', `Xóa hạng phòng #${rmIdx + 1}`);
            rowDelCol.textContent = '\u00d7';
            rowDelCol.disabled = isLockedOrder || svc.roomLines.length <= 1;
            rowDelCol.addEventListener('click', () => {
              if (svc.roomLines.length <= 1 || isLockedOrder) return;
              svc.roomLines.splice(rmIdx, 1);
              svc.bedSplitNotice = '';
              resetSubmissionKey();
              renderServices();
              updateTotalsUi();
            });

            rmBox.append(rmGrid, rowTotalCol, rowDelCol, calcPill, subLine, priceNote);
          } else {
            rmBox.append(rmGrid, subLine, priceNote);
          }

          if (isHotel && svc.roomLines.length > 1) {
            const rmFoot = doc.createElement('div');
            rmFoot.className = 'ops-do-rm-del-foot';
            rmFoot.style.display = 'flex';
            rmFoot.style.justifyContent = 'flex-end';
            rmFoot.style.marginTop = '4px';
            const delCatBtn = doc.createElement('button');
            delCatBtn.type = 'button';
            delCatBtn.className = 'ops-back-link';
            delCatBtn.setAttribute('data-action', 'remove-room-line');
            delCatBtn.style.color = '#B91C1C';
            delCatBtn.style.fontWeight = '600';
            delCatBtn.textContent = 'Xóa hạng';
            delCatBtn.addEventListener('click', () => {
              svc.roomLines.splice(rmIdx, 1);
              svc.bedSplitNotice = '';
              resetSubmissionKey();
              renderServices();
              updateTotalsUi();
            });
            rmFoot.appendChild(delCatBtn);
            rmBox.appendChild(rmFoot);
          }

          roomsSec.appendChild(rmBox);
        });
        // V10 + v6.11.58 Inline Action Strip: + Hạng phòng | + Phụ thu | + Voucher NCC (left) — "2 phòng · 3 đêm phòng  8.150.000đ" (right)
        const inlineActionBar = doc.createElement('div');
        inlineActionBar.className = 'ops-do-inline-action-bar';
        inlineActionBar.setAttribute('data-service-inline-actions', 'true');
        const inlineActionLeft = doc.createElement('div');
        inlineActionLeft.className = 'ops-do-inline-action-left';

        if (isHotel) {
          const addRoomBottomBtn = doc.createElement('button');
          addRoomBottomBtn.type = 'button';
          addRoomBottomBtn.className = 'ops-room-mode-btn';
          addRoomBottomBtn.setAttribute('data-action', 'add-room-line');
          addRoomBottomBtn.textContent = '+ Hạng phòng';
          addRoomBottomBtn.addEventListener('click', () => {
            svc.roomLines.push(createRoomLine({ nights: svc.nights, defaultServiceNights: svc.nights }));
            resetSubmissionKey();
            renderServices();
            updateTotalsUi();
          });
          inlineActionLeft.appendChild(addRoomBottomBtn);
          if (isSoleHotelRoomLine && soleRoomAddBedBtn) {
            inlineActionLeft.appendChild(soleRoomAddBedBtn);
          }
        }

        const addSurchargeBottomBtn = doc.createElement('button');
        addSurchargeBottomBtn.type = 'button';
        addSurchargeBottomBtn.className = 'ops-room-mode-btn';
        addSurchargeBottomBtn.setAttribute('data-action', 'add-surcharge');
        addSurchargeBottomBtn.textContent = '+ Phụ thu';
        addSurchargeBottomBtn.addEventListener('click', () => {
          svc.surcharges.push(createSurchargeLine({ nights: svc.serviceType === 'hotel' ? svc.nights : 1 }));
          resetSubmissionKey();
          renderServices();
          updateTotalsUi();
        });
        inlineActionLeft.appendChild(addSurchargeBottomBtn);

        // [6.2] "+ Voucher NCC" STRICTLY ONLY rendered when selected supplier has AVAILABLE vouchers!
        const hasAvailVouchers = Array.isArray(svc.availableVouchers) && svc.availableVouchers.length > 0;
        if (hasAvailVouchers) {
          const vCount = Array.isArray(svc.selectedVouchers) ? svc.selectedVouchers.length : 0;
          const addVoucherBtn = doc.createElement('button');
          addVoucherBtn.type = 'button';
          addVoucherBtn.className = 'ops-room-mode-btn';
          addVoucherBtn.setAttribute('data-action', 'toggle-voucher-picker');
          addVoucherBtn.setAttribute('aria-expanded', svc.voucherPickerOpen ? 'true' : 'false');
          addVoucherBtn.textContent = vCount > 0 ? `+ Voucher NCC (${vCount})` : '+ Voucher NCC';
          addVoucherBtn.addEventListener('click', () => {
            svc.voucherPickerOpen = !svc.voucherPickerOpen;
            renderServices();
          });
          inlineActionLeft.appendChild(addVoucherBtn);
        }

        const roomsTotalInline = doc.createElement('div');
        roomsTotalInline.className = 'ops-do-rooms-total-inline';
        const roomsTotalMetaEl = doc.createElement('span');
        roomsTotalMetaEl.setAttribute('data-rooms-total-meta', 'true');
        const roomsTotalValEl = doc.createElement('strong');
        roomsTotalValEl.setAttribute('data-rooms-total-val', 'true');
        roomsTotalInline.append(roomsTotalMetaEl, roomsTotalValEl);
        svcDomEntry.roomsTotalMetaEl = roomsTotalMetaEl;
        svcDomEntry.roomsTotalValEl = roomsTotalValEl;

        inlineActionBar.append(inlineActionLeft, roomsTotalInline);
        if (isSoleHotelRoomLine && soleRoomBoxRef) {
          soleRoomBoxRef.appendChild(inlineActionBar);
        } else {
          roomsSec.appendChild(inlineActionBar);
        }

        // Attached Supplier Vouchers summary strip (NEVER adds to totalReceivable!)
        if (Array.isArray(svc.selectedVouchers) && svc.selectedVouchers.length > 0) {
          const attachedBar = doc.createElement('div');
          attachedBar.className = 'ops-do-voucher-summary';
          attachedBar.setAttribute('data-attached-vouchers-bar', 'true');
          const codesTxt = svc.selectedVouchers.map((v) => v.voucherCode).filter(Boolean).join(', ');
          attachedBar.textContent = `Đã chọn: ${svc.selectedVouchers.length} voucher (${codesTxt}) · Gắn voucher vào dịch vụ trong đơn. Không cộng lại giá phòng đã nhập.`;
          roomsSec.appendChild(attachedBar);
        }

        // [6.2] Inline Voucher NCC multi-select panel (IMG_20 right column)
        if (hasAvailVouchers && svc.voucherPickerOpen) {
          const vPanel = doc.createElement('div');
          vPanel.className = 'ops-do-voucher-panel';
          vPanel.setAttribute('data-voucher-picker-panel', 'true');

          const vHead = doc.createElement('div');
          vHead.style.display = 'flex';
          vHead.style.alignItems = 'center';
          vHead.style.justifyContent = 'space-between';
          vHead.style.gap = '8px';
          const vTitle = doc.createElement('strong');
          vTitle.style.fontSize = '13.5px';
          vTitle.textContent = `Voucher khả dụng · ${svc.supplierName || svc.supplierCode}`;
          const vClose = doc.createElement('button');
          vClose.type = 'button';
          vClose.className = 'ops-do-link-btn';
          vClose.setAttribute('data-action', 'close-voucher-picker');
          vClose.textContent = 'Đóng \u00d7';
          vClose.addEventListener('click', () => {
            svc.voucherPickerOpen = false;
            renderServices();
          });
          vHead.append(vTitle, vClose);
          vPanel.appendChild(vHead);

          const vSearchInp = doc.createElement('input');
          vSearchInp.type = 'search';
          vSearchInp.className = 'ops-input';
          vSearchInp.setAttribute('data-field', 'voucherSearch');
          vSearchInp.placeholder = 'Nhập mã voucher / loại';
          vSearchInp.value = svc.voucherSearchQuery || '';
          vSearchInp.addEventListener('input', () => {
            svc.voucherSearchQuery = vSearchInp.value;
            renderVoucherList();
          });
          vPanel.appendChild(vSearchInp);

          const vListHost = doc.createElement('div');
          vListHost.style.display = 'flex';
          vListHost.style.flexDirection = 'column';
          vListHost.style.gap = '6px';

          const vSelectedSummary = doc.createElement('div');
          vSelectedSummary.className = 'ops-do-voucher-summary';
          vSelectedSummary.setAttribute('data-voucher-selected-summary', 'true');

          const vNoDoubleNote = doc.createElement('div');
          vNoDoubleNote.className = 'ops-help';
          vNoDoubleNote.textContent = 'Gắn voucher vào dịch vụ trong đơn. Không cộng lại giá phòng đã nhập.';

          const vConfirmBtn = doc.createElement('button');
          vConfirmBtn.type = 'button';
          vConfirmBtn.className = 'ops-btn ops-do-save-btn ops-btn-sm';
          vConfirmBtn.setAttribute('data-action', 'confirm-voucher-picker');
          vConfirmBtn.addEventListener('click', () => {
            svc.voucherPickerOpen = false;
            renderServices();
            updateTotalsUi();
          });

          const syncVoucherPanelSummary = () => {
            const count = svc.selectedVouchers.length;
            const codes = svc.selectedVouchers.map((x) => x.voucherCode).join(', ');
            vSelectedSummary.hidden = count === 0;
            vSelectedSummary.textContent = count > 0 ? `Đã chọn: ${count} voucher (${codes})` : '';
            vConfirmBtn.textContent = count > 0 ? `Gắn ${count} voucher` : 'Xong';
          };

          const renderVoucherList = () => {
            vListHost.innerHTML = '';
            const qF = foldDetailedVi(svc.voucherSearchQuery || '');
            const selectedKeys = new Set(svc.selectedVouchers.map((x) => x.voucherKey));
            const filtered = svc.availableVouchers.filter((v) => {
              if (!qF) return true;
              return foldDetailedVi(`${v.voucherCode} ${v.note} ${v.supplierName}`).includes(qF);
            });
            if (!filtered.length) {
              const emptyEl = doc.createElement('div');
              emptyEl.className = 'ops-help';
              emptyEl.textContent = 'Không có mã voucher khớp từ khóa tìm kiếm.';
              vListHost.appendChild(emptyEl);
            } else {
              for (const v of filtered) {
                const isSel = selectedKeys.has(v.voucherKey);
                const lbl = doc.createElement('label');
                lbl.className = `ops-do-voucher-item${isSel ? ' is-selected' : ''}`;
                lbl.setAttribute('data-voucher-option', v.voucherCode);

                const leftPart = doc.createElement('div');
                leftPart.style.display = 'flex';
                leftPart.style.alignItems = 'flex-start';
                leftPart.style.gap = '8px';

                const cb = doc.createElement('input');
                cb.type = 'checkbox';
                cb.checked = isSel;
                cb.setAttribute('data-voucher-checkbox', v.voucherKey);
                cb.setAttribute('data-voucher-code', v.voucherCode);
                cb.addEventListener('change', () => {
                  if (cb.checked) {
                    if (!svc.selectedVouchers.some((x) => x.voucherKey === v.voucherKey)) {
                      svc.selectedVouchers.push({ ...v });
                    }
                  } else {
                    svc.selectedVouchers = svc.selectedVouchers.filter((x) => x.voucherKey !== v.voucherKey);
                  }
                  lbl.classList.toggle('is-selected', cb.checked);
                  syncVoucherPanelSummary();
                  resetSubmissionKey();
                  updateTotalsUi();
                });

                const infoDiv = doc.createElement('div');
                const codeStrong = doc.createElement('strong');
                codeStrong.style.display = 'block';
                codeStrong.style.fontSize = '13.5px';
                codeStrong.textContent = v.voucherCode;
                const metaSpan = doc.createElement('span');
                metaSpan.className = 'ops-help';
                metaSpan.textContent = v.expiresAt ? `${v.note} · HSD: ${v.expiresAt}` : v.note;
                infoDiv.append(codeStrong, metaSpan);

                leftPart.append(cb, infoDiv);

                const availTag = doc.createElement('span');
                availTag.className = 'ops-do-nights-pill';
                availTag.textContent = 'Khả dụng';

                lbl.append(leftPart, availTag);
                vListHost.appendChild(lbl);
              }
            }
            syncVoucherPanelSummary();
          };

          renderVoucherList();
          vPanel.append(vListHost, vSelectedSummary, vNoDoubleNote, vConfirmBtn);
          roomsSec.appendChild(vPanel);
        }

        editor.appendChild(roomsSec);

        // Row D: Surcharges V10 + T30-M02 (9 presets, 1 free-edit name input, Số lượng, Số đêm, Giá bán, NET — ZERO "/lần")
        if (svc.surcharges.length === 0) {
          const scEmptyBar = doc.createElement('div');
          scEmptyBar.className = 'ops-do-sc-empty-bar';
          scEmptyBar.setAttribute('data-surcharges-empty-bar', 'true');
          const scEmptyLeft = doc.createElement('div');
          scEmptyLeft.className = 'ops-do-sc-head-left';
          const scEmptyTitle = doc.createElement('span');
          scEmptyTitle.className = 'ops-do-sc-empty-title';
          scEmptyTitle.textContent = isHotel ? 'Phụ thu khách sạn' : 'Phụ thu dịch vụ';
          const scEmptyAddBtn = doc.createElement('button');
          scEmptyAddBtn.type = 'button';
          scEmptyAddBtn.setAttribute('data-action', 'add-surcharge');
          scEmptyAddBtn.textContent = '+ Thêm phụ thu';
          scEmptyAddBtn.addEventListener('click', () => {
            svc.surcharges.push(createSurchargeLine({ nights: svc.serviceType === 'hotel' ? svc.nights : 1 }));
            resetSubmissionKey();
            renderServices();
            updateTotalsUi();
          });
          scEmptyLeft.append(scEmptyTitle, scEmptyAddBtn);
          const scEmptyVal = doc.createElement('span');
          scEmptyVal.className = 'ops-do-sc-total-val';
          scEmptyVal.textContent = '0đ';
          scEmptyBar.append(scEmptyLeft, scEmptyVal);
          editor.appendChild(scEmptyBar);
        } else {
          const scSec = doc.createElement('div');
          scSec.className = 'ops-do-subsec';
          scSec.setAttribute('data-surcharges-section', 'true');

          const scHead = doc.createElement('div');
          scHead.className = 'ops-do-subsec-head';
          const scHeadLeft = doc.createElement('div');
          scHeadLeft.className = 'ops-do-sc-head-left';
          const scTitle = doc.createElement('span');
          scTitle.className = 'ops-do-subsec-title';
          scTitle.textContent = isHotel ? 'Phụ thu khách sạn' : 'Phụ thu dịch vụ';
          const scHeadAddBtn = doc.createElement('button');
          scHeadAddBtn.type = 'button';
          scHeadAddBtn.setAttribute('data-action', 'add-surcharge');
          scHeadAddBtn.textContent = '+ Thêm phụ thu';
          scHeadAddBtn.addEventListener('click', () => {
            svc.surcharges.push(createSurchargeLine({ nights: svc.serviceType === 'hotel' ? svc.nights : 1 }));
            resetSubmissionKey();
            renderServices();
            updateTotalsUi();
          });
          scHeadLeft.append(scTitle, scHeadAddBtn);
          const scTotalValEl = doc.createElement('span');
          scTotalValEl.className = 'ops-do-sc-total-val';
          scTotalValEl.setAttribute('data-surcharge-total-val', 'true');
          svcDomEntry.surchargeTotalValEl = scTotalValEl;
          scHead.append(scHeadLeft, scTotalValEl);
          scSec.appendChild(scHead);

          svc.surcharges.forEach((sc, scIdx) => {
            const scRow = doc.createElement('div');
            scRow.className = 'ops-do-room-row ops-do-sc-row';
            scRow.setAttribute('data-surcharge-index', String(scIdx));

            const scTop = doc.createElement('div');
            scTop.className = 'ops-do-room-top';

            const scNameField = doc.createElement('div');
            scNameField.className = 'ops-field ops-do-room-name-field';
            const scNameLbl = doc.createElement('label');
            scNameLbl.className = 'ops-label ops-do-bed-field-lbl';
            scNameLbl.textContent = 'Loại phụ thu / Nội dung';
            const scPresetSel = doc.createElement('select');
            scPresetSel.className = 'ops-select';
            scPresetSel.setAttribute('data-field', 'surchargePreset');
            for (const pr of SURCHARGE_PRESETS) {
              const o = doc.createElement('option');
              o.value = pr.label;
              o.textContent = pr.label;
              scPresetSel.appendChild(o);
            }
            const knownPreset = SURCHARGE_PRESETS.some((p) => p.label === sc.label);
            if (!knownPreset) {
              const customOpt = doc.createElement('option');
              customOpt.value = sc.label;
              customOpt.textContent = sc.label;
              scPresetSel.appendChild(customOpt);
            }
            scPresetSel.value = sc.label;

            const scCustomInp = doc.createElement('input');
            scCustomInp.type = 'text';
            scCustomInp.className = 'ops-input';
            scCustomInp.setAttribute('data-field', 'surchargeName');
            scCustomInp.placeholder = 'Tên phụ thu (sửa tự do)...';
            scCustomInp.value = sc.label;
            scPresetSel.addEventListener('change', () => {
              const found = SURCHARGE_PRESETS.find((p) => p.label === scPresetSel.value);
              sc.label = scPresetSel.value;
              if (found) sc.unitLabel = found.unitLabel;
              scCustomInp.value = sc.label;
              resetSubmissionKey();
            });
            scCustomInp.addEventListener('input', () => {
              sc.label = scCustomInp.value;
              resetSubmissionKey();
            });
            const scNamePair = doc.createElement('div');
            scNamePair.className = 'ops-grid-2';
            scNamePair.append(scPresetSel, scCustomInp);
            scNameField.append(scNameLbl, scNamePair);

            const delScBtn = doc.createElement('button');
            delScBtn.type = 'button';
            delScBtn.className = 'ops-do-del-btn ops-do-del-rm-btn';
            delScBtn.setAttribute('aria-label', 'Xóa phụ thu');
            delScBtn.textContent = '\u00d7';
            delScBtn.addEventListener('click', () => {
              svc.surcharges.splice(scIdx, 1);
              resetSubmissionKey();
              renderServices();
              updateTotalsUi();
            });
            scTop.append(scNameField, delScBtn);

            const scGrid = doc.createElement('div');
            scGrid.className = 'ops-do-sc-grid';

            const scQtyF = doc.createElement('div');
            scQtyF.className = 'ops-field ops-do-sc-qty-f';
            const scQtyL = doc.createElement('label');
            scQtyL.className = 'ops-label';
            scQtyL.textContent = 'Số lượng';
            const scQtyI = doc.createElement('input');
            scQtyI.type = 'number';
            scQtyI.min = '1';
            scQtyI.className = 'ops-input';
            scQtyI.setAttribute('data-field', 'surchargeQty');
            scQtyI.value = String(sc.qty);
            scQtyI.addEventListener('input', () => {
              sc.qty = Math.max(1, Math.floor(Number(scQtyI.value) || 1));
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
            });
            scQtyF.append(scQtyL, scQtyI);

            const scNightsF = doc.createElement('div');
            scNightsF.className = 'ops-field ops-do-sc-nights-f';
            const scNightsL = doc.createElement('label');
            scNightsL.className = 'ops-label';
            scNightsL.textContent = 'Số đêm';
            const scNightsI = doc.createElement('input');
            scNightsI.type = 'number';
            scNightsI.min = '1';
            scNightsI.className = 'ops-input';
            scNightsI.setAttribute('data-field', 'surchargeNights');
            scNightsI.value = String(sc.nights);
            scNightsI.addEventListener('input', () => {
              sc.nights = Math.max(1, Math.floor(Number(scNightsI.value) || 1));
              resetSubmissionKey();
              updateServiceLiveUi(svc);
              updateTotalsUi();
            });
            scNightsF.append(scNightsL, scNightsI);

            const scSellF = doc.createElement('div');
            scSellF.className = 'ops-field ops-do-sc-sell-f';
            const scSellL = doc.createElement('label');
            scSellL.className = 'ops-label';
            scSellL.textContent = 'Giá bán';
            const scSellI = doc.createElement('input');
            scSellI.type = 'text';
            scSellI.className = 'ops-input';
            scSellI.setAttribute('data-field', 'surchargeSell');
            scSellI.placeholder = '0';
            scSellI.value = sc.unitSell !== null ? formatVndNumberDots(sc.unitSell) : '';
            const scSellCtrl = bindVndMoneyInput(scSellI, {
              allowEmpty: true,
              allowNegative: false,
              onValidChange: (val) => {
                sc.unitSell = val;
                resetSubmissionKey();
                updateServiceLiveUi(svc);
                updateTotalsUi();
              }
            });
            serviceWidgetCleanups.push(() => scSellCtrl.destroy());
            scSellF.append(scSellL, scSellI);

            const scNetF = doc.createElement('div');
            scNetF.className = 'ops-field ops-do-sc-net-f';
            const scNetL = doc.createElement('label');
            scNetL.className = 'ops-label';
            scNetL.textContent = 'NET';
            const scNetI = doc.createElement('input');
            scNetI.type = 'text';
            scNetI.className = 'ops-input';
            scNetI.setAttribute('data-field', 'surchargeNet');
            scNetI.placeholder = 'Chờ NET';
            scNetI.value = sc.unitNet !== null ? formatVndNumberDots(sc.unitNet) : '';
            const scNetCtrl = bindVndMoneyInput(scNetI, {
              allowEmpty: true,
              allowNegative: false,
              onValidChange: (val) => {
                sc.unitNet = val;
                resetSubmissionKey();
                updateServiceLiveUi(svc);
                updateTotalsUi();
              }
            });
            serviceWidgetCleanups.push(() => scNetCtrl.destroy());
            scNetF.append(scNetL, scNetI);

            scGrid.append(scQtyF, scNightsF, scSellF, scNetF);

            const scSubLine = doc.createElement('div');
            scSubLine.className = 'ops-do-line-sub';
            surchargeSubtotals.set(sc.uid, scSubLine);

            scRow.append(scTop, scGrid, scSubLine);
            scSec.appendChild(scRow);
          });
          editor.appendChild(scSec);
        }

        // Row E: Directly Visible Email NCC (To & CC + [ ] Gấp) at bottom of EVERY service card (NOT collapsed in <details>!)
        const emailInlineBar = doc.createElement('div');
        emailInlineBar.className = 'ops-do-email-inline-bar';
        emailInlineBar.setAttribute('data-service-email-inline', 'true');

        const emailHeadRow = doc.createElement('div');
        emailHeadRow.className = 'ops-do-email-head-row';
        const emailTitleGroup = doc.createElement('div');
        emailTitleGroup.className = 'ops-do-email-title-group';
        const emailTitleDesk = doc.createElement('span');
        emailTitleDesk.className = 'ops-do-email-title-desktop';
        emailTitleDesk.textContent = 'Email NCC';
        const emailTitleMob = doc.createElement('span');
        emailTitleMob.className = 'ops-do-email-title-mobile';
        emailTitleMob.textContent = 'Email nhà cung cấp';
        const toTag = doc.createElement('span');
        toTag.setAttribute('data-email-status-tag', 'true');
        const initHasVerified = Boolean(
          svc.verifiedSupplierEmail
          && (!svc.bookingEmail || svc.bookingEmail.toLowerCase() === svc.verifiedSupplierEmail.toLowerCase())
        );
        const initIsManual = !initHasVerified && Boolean(svc.bookingEmail);
        const initBadgeLabel = initHasVerified
          ? (svc.emailStatusLabel || (svc.selectedSupplier ? getSupplierEmailStatusBadgeLabel(svc.selectedSupplier) : 'Đã xác minh'))
          : (initIsManual ? 'Nhập tay cho đơn này' : (svc.supplierCode ? 'Chưa có email xác minh' : ''));
        toTag.className = `ops-do-email-tag${initHasVerified ? ' is-verified' : ''}${initIsManual ? ' is-manual' : ''}`;
        toTag.textContent = initBadgeLabel;
        toTag.hidden = !initBadgeLabel;
        emailTitleGroup.append(emailTitleDesk, emailTitleMob, toTag);

        const urgentLbl = doc.createElement('label');
        urgentLbl.className = 'ops-do-email-urgent-lbl';
        urgentLbl.setAttribute('data-service-urgent-wrap', 'true');
        const urgentChk = doc.createElement('input');
        urgentChk.type = 'checkbox';
        urgentChk.setAttribute('data-field', 'isUrgent');
        urgentChk.checked = svc.isUrgent === true;
        urgentChk.disabled = isLockedOrder;
        urgentChk.addEventListener('change', () => {
          svc.isUrgent = urgentChk.checked;
          resetSubmissionKey();
        });
        urgentLbl.append(urgentChk, doc.createTextNode('Gấp'));
        emailHeadRow.append(emailTitleGroup, urgentLbl);

        const emailFieldsGrid = doc.createElement('div');
        emailFieldsGrid.className = 'ops-do-email-fields-grid';

        const toField = doc.createElement('div');
        toField.className = 'ops-field ops-do-email-field';
        toField.setAttribute('data-email-row', 'to');
        const toLbl = doc.createElement('label');
        toLbl.className = 'ops-label';
        const toLblTxt = doc.createElement('span');
        toLblTxt.append(doc.createTextNode('To'));
        const toSubSpan = doc.createElement('span');
        toSubSpan.className = 'ops-do-email-to-sub';
        toSubSpan.textContent = ' (Người nhận)';
        toLblTxt.appendChild(toSubSpan);
        toLbl.append(toLblTxt);
        const toInput = doc.createElement('input');
        toInput.type = 'email';
        toInput.className = 'ops-input';
        toInput.setAttribute('data-field', 'bookingEmail');
        toInput.placeholder = 'booking@hotel.com';
        toInput.value = svc.bookingEmail;
        toInput.disabled = isLockedOrder;
        toInput.addEventListener('input', () => {
          svc.bookingEmail = toInput.value.trim();
          resetSubmissionKey();
        });
        toField.append(toLbl, toInput);

        const ccField = doc.createElement('div');
        ccField.className = 'ops-field ops-do-email-field';
        ccField.setAttribute('data-email-row', 'cc');
        const ccLbl = doc.createElement('label');
        ccLbl.className = 'ops-label';
        ccLbl.textContent = 'CC';
        const ccInputWrap = doc.createElement('div');
        ccInputWrap.style.minWidth = '0';
        ccInputWrap.style.width = '100%';
        const ccInput = doc.createElement('input');
        ccInput.type = 'text';
        ccInput.className = 'ops-input';
        ccInput.setAttribute('data-field', 'bookingCcText');
        ccInput.placeholder = 'sales@hotel.com';
        ccInput.value = svc.bookingCcText;
        ccInput.disabled = isLockedOrder;
        const ccChipsWrap = doc.createElement('div');
        ccChipsWrap.className = 'ops-email-cc-chips';
        ccChipsWrap.setAttribute('data-email-cc-wrap-list', 'true');
        renderEmailCcWrapChips(doc, ccChipsWrap, svc.bookingCcText, svc.bookingEmail);
        ccInput.addEventListener('input', () => {
          svc.bookingCcText = ccInput.value;
          renderEmailCcWrapChips(doc, ccChipsWrap, svc.bookingCcText, svc.bookingEmail);
          resetSubmissionKey();
        });
        ccInputWrap.append(ccInput, ccChipsWrap);
        ccField.append(ccLbl, ccInputWrap);

        svcDomEntry.toInput = toInput;
        svcDomEntry.ccInput = ccInput;
        svcDomEntry.ccChipsWrap = ccChipsWrap;
        svcDomEntry.toVerifiedTag = toTag;

        emailFieldsGrid.append(toField, ccField);

        const mobileEmailActRow = doc.createElement('div');
        mobileEmailActRow.className = 'ops-do-email-mobile-act-row';
        const mobileSendEmailBtn = doc.createElement('button');
        mobileSendEmailBtn.type = 'button';
        mobileSendEmailBtn.className = 'ops-do-soft-btn ops-do-email-mobile-btn';
        mobileSendEmailBtn.setAttribute('data-action', 'mobile-service-email');
        mobileSendEmailBtn.setAttribute('data-mobile-email-svc-index', String(svcIdx));
        mobileSendEmailBtn.textContent = 'Gửi email';
        mobileSendEmailBtn.disabled = readOnly || state.submitting || hasInvalidDetailedRoomQty();
        mobileSendEmailBtn.addEventListener('click', () => handleSubmitOrder({ openEmailForIndex: svcIdx }));
        mobileEmailActRow.appendChild(mobileSendEmailBtn);

        emailInlineBar.append(emailHeadRow, emailFieldsGrid, mobileEmailActRow);
        if (svcIdx === 0) {
          primaryEmailSlot.appendChild(emailInlineBar);
          const supNoteHead = doc.createElement('span');
          supNoteHead.className = 'ops-do-v64-sup-note-title';
          supNoteHead.textContent = 'Ghi chú cho nhà cung cấp';
          const primarySupNoteTa = doc.createElement('textarea');
          primarySupNoteTa.className = 'ops-textarea ops-note-box';
          primarySupNoteTa.rows = 3;
          primarySupNoteTa.setAttribute('data-field', 'supplierNote');
          primarySupNoteTa.placeholder = 'Nhập ghi chú cho NCC...';
          primarySupNoteTa.value = svc.supplierNote;
          primarySupNoteTa.disabled = isLockedOrder;
          primarySupNoteTa.addEventListener('input', () => {
            svc.supplierNote = primarySupNoteTa.value;
            resetSubmissionKey();
          });
          primarySupNoteSlot.append(supNoteHead, primarySupNoteTa);
        } else {
          editor.appendChild(emailInlineBar);
        }

        // Optional extra email drawer (#Note + "Lưu & xem trước email dịch vụ này"), toggled via header "Gửi email"
        const emailPanel = doc.createElement('div');
        emailPanel.className = 'ops-inline-panel ops-do-email-extra-panel';
        emailPanel.setAttribute('data-service-email-panel', 'true');
        emailPanel.hidden = !svc.emailPanelOpen;
        emailPanel.style.marginTop = '4px';

        if (svcIdx > 0) {
          const supNoteField = doc.createElement('div');
          supNoteField.className = 'ops-field';
          const supNoteLbl = doc.createElement('label');
          supNoteLbl.className = 'ops-label';
          supNoteLbl.textContent = 'Ghi chú gửi NCC (#Note)';
          const supNoteInput = doc.createElement('input');
          supNoteInput.type = 'text';
          supNoteInput.className = 'ops-input ops-note-box';
          supNoteInput.setAttribute('data-field', 'supplierNote');
          supNoteInput.placeholder = 'VD: Yêu cầu tầng cao, ghép giường, sinh nhật khách...';
          supNoteInput.value = svc.supplierNote;
          supNoteInput.addEventListener('input', () => {
            svc.supplierNote = supNoteInput.value;
            resetSubmissionKey();
          });
          supNoteField.append(supNoteLbl, supNoteInput);
          emailPanel.appendChild(supNoteField);
        }

        const voucherEmailLineTxt = buildSupplierVoucherEmailLineV10(svc.selectedVouchers);
        if (voucherEmailLineTxt) {
          const vMailLine = doc.createElement('div');
          vMailLine.className = 'ops-help';
          vMailLine.setAttribute('data-voucher-email-preview', 'true');
          vMailLine.style.color = '#0F5132';
          vMailLine.style.fontWeight = '700';
          vMailLine.textContent = voucherEmailLineTxt;
          emailPanel.appendChild(vMailLine);
        }

        const emailActionRow = doc.createElement('div');
        emailActionRow.style.display = 'flex';
        emailActionRow.style.justifyContent = 'flex-end';
        emailActionRow.style.gap = '8px';
        emailActionRow.style.marginTop = '6px';
        const openEmailPreviewBtn = doc.createElement('button');
        openEmailPreviewBtn.type = 'button';
        openEmailPreviewBtn.className = 'ops-btn ops-do-save-btn ops-btn-sm';
        openEmailPreviewBtn.setAttribute('data-action', 'save-and-email');
        openEmailPreviewBtn.disabled = readOnly || state.submitting;
        openEmailPreviewBtn.textContent = 'Lưu & xem trước email dịch vụ này';
        openEmailPreviewBtn.addEventListener('click', () => handleSubmitOrder({ openEmailForIndex: svcIdx }));
        emailActionRow.appendChild(openEmailPreviewBtn);
        emailPanel.appendChild(emailActionRow);

        editor.appendChild(emailPanel);

        card.appendChild(editor);
      }

      servicesHost.appendChild(card);
      updateServiceLiveUi(svc);
    });
    const hasPrimaryCommEmail = primaryEmailSlot.childElementCount > 0;
    primaryEmailSlot.hidden = !hasPrimaryCommEmail;
    primarySupNoteSlot.hidden = !hasPrimaryCommEmail;
    primaryCommCard.classList.toggle('is-no-primary-email', !hasPrimaryCommEmail);
  }

  function buildSubmitPayload() {
    const guestRepName = state.guestRepName.trim();
    if (!guestRepName) {
      state.guestEditorOpen = true;
      syncGuestCardUi();
      guestRepNameInputRef.focus();
      return { ok: false, message: 'Vui lòng nhập tên khách đại diện lưu trú.' };
    }
    const cleanCustomerSource = normalizeStrictOrderCustomerSourceKey(state.customerSource);
    if (!cleanCustomerSource) {
      state.guestEditorOpen = true;
      syncGuestCardUi();
      customerSourceSelect.focus();
      return {
        ok: false,
        message: state.customerSourceMissing ? MISSING_CUSTOMER_SOURCE_REMINDER : 'Vui lòng chọn Nguồn khách hàng (*).'
      };
    }
    if (state.customerMode === 'CTV_AGENCY' && !payerInput.value.trim() && !state.ctvUnidentified) {
      state.guestEditorOpen = true;
      syncGuestCardUi();
      payerInput.focus();
      return { ok: false, message: 'Vui lòng chọn Khách hàng CTV/Đại lý (*).' };
    }
    if (isPaymentScheduleOverLimit()) {
      const schedEval = evaluateCurrentPaymentSchedule();
      state.paymentScheduleOpen = true;
      renderPaymentSchedules();
      return { ok: false, message: schedEval.warningMessage || 'Tổng lịch thanh toán dự kiến vượt quá còn phải chi.' };
    }
    if (!state.services.length) {
      return { ok: false, message: 'Đơn hàng cần có ít nhất 1 dịch vụ.' };
    }
    if (discountVndCtrl.hasError) {
      return { ok: false, message: 'Số tiền Giảm giá / điều chỉnh không hợp lệ.' };
    }

    const bookingDateIso = normalizeBookingDateIso(state.bookingDate) || getVnTodayIso();

    const discountCheck = parseStrictVndInput(discountInput.value, { allowEmpty: true, allowNegative: true });
    if (!discountCheck.ok) {
      return { ok: false, message: discountCheck.message || 'Số tiền Giảm giá / điều chỉnh không hợp lệ.' };
    }
    state.discountAmount = discountCheck.isEmpty || discountCheck.value === null ? 0 : discountCheck.value;

    const serializedItems = [];
    for (let i = 0; i < state.services.length; i++) {
      const svc = state.services[i];
      const isGroupCommission = isGroupCommissionServiceTypeV10(svc.serviceType);
      const requiresCatalog = isCatalogSupplierRequiredV10(svc.serviceType);
      const supName = isGroupCommission
        ? (svc.supplierName.trim() || 'Hoa hồng cho đoàn')
        : (svc.supplierName || svc.tempSupplierName || '').trim();

      if (requiresCatalog && !String(svc.supplierCode || '').trim()) {
        svc.expanded = true;
        renderServices();
        return {
          ok: false,
          message: `Dịch vụ #${i + 1} (${getDetailedServiceTypeMeta(svc.serviceType).label}) bắt buộc chọn Nhà cung cấp có thật trong danh mục. Vui lòng liên hệ Phòng Sản phẩm nếu thiếu NCC.`
        };
      }
      if (!isGroupCommission && !supName) {
        svc.expanded = true;
        renderServices();
        return { ok: false, message: `Vui lòng chọn nhà cung cấp cho dịch vụ #${i + 1}.` };
      }

      if (isGroupCommission) {
        const commLine = svc.roomLines[0] || { roomName: 'Hoa hồng cho đoàn', unitNet: null };
        const commCost = commLine.unitNet !== null && commLine.unitNet !== undefined && Number.isFinite(Number(commLine.unitNet))
          ? Math.max(0, Math.round(Number(commLine.unitNet)))
          : null;
        if (commCost === null || commCost <= 0) {
          svc.expanded = true;
          renderServices();
          return { ok: false, message: 'Vui lòng nhập số tiền Khoản chi / NET cho mục Hoa hồng cho đoàn.' };
        }
        serializedItems.push({
          serviceType: 'group_commission',
          supplierCode: '',
          supplierName: supName,
          title: String(commLine.roomName || supName || 'Hoa hồng cho đoàn').trim(),
          isOrderCostOnly: true,
          sellingAmount: 0,
          netAmount: commCost,
          roomLines: [{
            roomName: String(commLine.roomName || 'Hoa hồng cho đoàn').trim(),
            label: String(commLine.roomName || 'Hoa hồng cho đoàn').trim(),
            qty: 1,
            nights: 1,
            unitSell: 0,
            sellTotal: 0,
            unitNet: commCost,
            netStatus: 'set'
          }],
          surcharges: [],
          supplierNote: String(svc.supplierNote || '').trim()
        });
        continue;
      }

      const isHotel = svc.serviceType === 'hotel';
      const nights = isHotel ? diffCalendarNights(svc.checkIn, svc.checkOut) : 1;
      if (isHotel && (!svc.checkIn || !svc.checkOut || nights <= 0)) {
        svc.expanded = true;
        renderServices();
        return { ok: false, message: `Vui lòng chọn ngày nhận – trả phòng hợp lệ cho ${supName}.` };
      }

      const roomLines = [];
      for (let rIdx = 0; rIdx < svc.roomLines.length; rIdx++) {
        const rm = svc.roomLines[rIdx];
        const roomName = String(rm.roomName || '').trim();
        if (isHotel && !roomName) {
          svc.expanded = true;
          renderServices();
          return { ok: false, message: `Vui lòng chọn hoặc nhập hạng phòng #${rIdx + 1} cho ${supName}.` };
        }
        const isTicketAud = svc.serviceType === 'ticket' && Boolean(rm.audienceKey || rm.ticketId);
        if (isTicketAud && Number(rm.qty) === 0) continue;
        if (rm.qtyInvalid === true || !Number.isSafeInteger(Number(rm.qty)) || Number(rm.qty) <= 0) {
          svc.expanded = true;
          renderServices();
          return { ok: false, message: `${supName}: Số phòng hạng #${rIdx + 1} phải là số nguyên lớn hơn 0.` };
        }
        const lineNights = isHotel ? getRoomLineNights(svc, rm, nights) : 1;
        if (isHotel && (rm.nightsInvalid === true || !Number.isSafeInteger(Number(rm.nights)) || Number(rm.nights) <= 0)) {
          svc.expanded = true;
          renderServices();
          return { ok: false, message: `${supName}: Số đêm hạng #${rIdx + 1} phải là số nguyên lớn hơn 0.` };
        }
        if (isHotel) {
          syncDetailedLineBedFields(rm);
          const bedCheck = validateBedConfigsSum(rm);
          if (!bedCheck.ok) {
            svc.expanded = true;
            renderServices();
            return { ok: false, message: `${supName} (Hạng #${rIdx + 1}): ${bedCheck.error}` };
          }
        }
        const qty = Number(rm.qty);
        const cleanConfigs = isHotel
          ? normalizeBedConfigsForRoomLine(rm).map((c) => ({ qty: c.qty, bedType: c.bedType, extraBed: Boolean(c.extraBed) }))
          : null;
        const hasEb = isHotel && cleanConfigs ? cleanConfigs.some((c) => c.extraBed === true) : false;
        const ebQty = hasEb && cleanConfigs
          ? Math.min(20, cleanConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0))
          : 0;
        const unitNet = rm.unitNet !== null && rm.unitNet !== undefined ? Math.round(Number(rm.unitNet)) : null;
        const netStatus = unitNet === null ? 'missing' : (unitNet === 0 ? 'zero' : 'set');
        const unitSell = rm.unitSell !== null && rm.unitSell !== undefined ? Math.round(Number(rm.unitSell)) : 0;
        const lineSell = computeRoomLineSell(svc, rm, nights);
        const webLookupApplied = isHotel && rm.sellSource === 'web' && !rm.manualSellOverride && !rm.quoteSellLocked
          && lineNights === nights && rm.nightsDirty !== true
          && rm.lookup && rm.lookup.ok && rm.lookupKey === buildRoomPriceKey(svc, rm);

        roomLines.push({
          roomName: roomName || supName,
          label: roomName || supName,
          qty,
          nights: isHotel ? lineNights : 1,
          bedType: isHotel ? (cleanConfigs?.[0]?.bedType || normalizeDetailedBedType(rm.bedType)) : '',
          ...(isHotel && cleanConfigs ? { bedConfigs: cleanConfigs, extraBed: hasEb } : {}),
          hasExtraBed: hasEb,
          extraBedQty: ebQty,
          isManualRoom: Boolean(rm.isManualRoom),
          unitSell,
          sellTotal: lineSell.total,
          sellSource: webLookupApplied ? 'web' : (rm.manualSellOverride ? 'manual' : (rm.quoteSellLocked ? 'quote' : '')),
          ...(lineSell.missing ? { sellStatus: 'missing' } : {}),
          ...(webLookupApplied ? {
            webProgramTitle: rm.lookup.programTitle || '',
            nightlySell: rm.lookup.nights.map((n) => ({ date: n.date, amount: n.amount }))
          } : {}),
          unitNet,
          netStatus,
          netManualOverride: rm.netManualOverride === true,
          ...(rm.netScopeKey ? { netScopeKey: rm.netScopeKey } : {}),
          ...(rm.lineNote ? { lineNote: String(rm.lineNote).trim() } : {}),
          ...(rm.audienceKey ? { audienceKey: rm.audienceKey, audienceLabel: rm.audienceLabel || '' } : {}),
          ...(rm.ticketId ? { ticketId: rm.ticketId, ticketName: rm.ticketName || '' } : {}),
          ...(rm.stayTotalCtvPerRoom !== null && rm.stayTotalCtvPerRoom !== undefined ? { stayTotalCtvPerRoom: rm.stayTotalCtvPerRoom } : {}),
          ...(rm.stayTotalNetPerRoom !== null && rm.stayTotalNetPerRoom !== undefined ? { stayTotalNetPerRoom: rm.stayTotalNetPerRoom } : {}),
          ...(Array.isArray(rm.nightlyBreakdown) && rm.nightlyBreakdown.length > 0 ? { nightlyBreakdown: rm.nightlyBreakdown } : {})
        });
      }

      const surcharges = svc.surcharges.map((sc) => {
        const qty = Math.max(1, Math.floor(Number(sc.qty) || 1));
        const scNights = Math.max(1, Math.floor(Number(sc.nights) || 1));
        const unitNet = sc.unitNet !== null && sc.unitNet !== undefined ? Math.round(Number(sc.unitNet)) : null;
        const netStatus = unitNet === null ? 'missing' : (unitNet === 0 ? 'zero' : 'set');
        const unitSell = sc.unitSell !== null && sc.unitSell !== undefined ? Math.round(Number(sc.unitSell)) : 0;
        return {
          label: String(sc.label || 'Phụ thu').trim(),
          unitLabel: String(sc.unitLabel || 'đêm').trim(),
          qty,
          nights: scNights,
          unitSell,
          sellTotal: Math.round(unitSell * qty * scNights),
          unitNet,
          netStatus
        };
      });

      const m = computeServiceMetrics(svc);
      const childAgesRes = evaluateServiceChildAges(svc);
      if (!childAgesRes.ok) {
        svc.expanded = true;
        renderServices();
        const bad = servicesHost.querySelector(`[data-service-uid="${svc.uid}"] [data-field="childAgesText"]`);
        if (bad && typeof bad.focus === 'function') bad.focus();
        return { ok: false, message: `${supName}: ${childAgesRes.errors[0] || 'Tuổi bé / Ngày sinh chưa hợp lệ.'}` };
      }
      const childrenCount = Math.max(0, Math.floor(Number(svc.children) || 0));
      const clearedIfZero = clearChildAgesIfZero(childrenCount, svc);
      const childAgesRaw = clearedIfZero.isZero ? '' : childAgesRes.childAgesRaw;
      const childAgesEntries = clearedIfZero.isZero ? [] : childAgesRes.childAgesEntries;
      const childAgesPublic = clearedIfZero.isZero ? [] : childAgesRes.childAgesPublic;
      const childAgesText = clearedIfZero.isZero ? '' : childAgesRes.agesCsv;
      const bookingEmail = String(svc.bookingEmail || '').trim().toLowerCase();
      const verifiedEmail = String(svc.verifiedSupplierEmail || '').trim().toLowerCase();
      const ccList = parseCcEmails(svc.bookingCcText, bookingEmail);

      const attachedVouchers = Array.isArray(svc.selectedVouchers)
        ? svc.selectedVouchers.map((v) => ({
          voucherKey: String(v.voucherKey || ''),
          voucherCode: String(v.voucherCode || ''),
          supplierCode: String(v.supplierCode || svc.supplierCode || '').trim().toUpperCase(),
          supplierName: String(v.supplierName || supName).trim()
        })).filter((v) => v.voucherKey || v.voucherCode)
        : [];
      const voucherEmailLine = buildSupplierVoucherEmailLineV10(attachedVouchers);

      serializedItems.push({
        serviceType: svc.serviceType,
        supplierCode: svc.supplierCode || '',
        supplierName: supName,
        supplierCodeRef: String(svc.supplierCodeRef || '').trim(),
        title: supName,
        facilityId: svc.facilityId || '',
        tempSupplierName: svc.supplierCode ? '' : (svc.tempSupplierName || supName),
        supplierPendingMapping: Boolean(!svc.supplierCode && (svc.tempSupplierName || supName)),
        checkIn: svc.checkIn || '',
        checkOut: isHotel || svc.serviceType === 'landtour' ? (svc.checkOut || '') : '',
        nights: isHotel ? nights : 1,
        roomsCount: isHotel ? m.totalRooms : Math.max(1, roomLines.reduce((s, r) => s + r.qty, 0)),
        adults: Math.max(1, Math.floor(Number(svc.adults) || 1)),
        children: Math.max(0, Math.floor(Number(svc.children) || 0)),
        infants: Math.max(0, Math.floor(Number(svc.infants) || 0)),
        childAgesRaw,
        childAgesEntries,
        childAgesText,
        childAgesPublic,
        roomSummary: isHotel
          ? roomLines.map((r) => {
            const hasSplitOrEb = Array.isArray(r.bedConfigs) && (r.bedConfigs.length > 1 || r.bedConfigs.some((c) => c.extraBed));
            const cfgSummary = hasSplitOrEb ? formatBedConfigsSummaryVi(r) : '';
            return cfgSummary ? `${r.roomName} (${cfgSummary})` : r.roomName;
          }).filter(Boolean).join(', ')
          : '',
        roomLines,
        surcharges,
        supplierVouchers: attachedVouchers,
        supplierVoucherKeys: attachedVouchers.map((v) => v.voucherKey).filter(Boolean),
        supplierVoucherCodes: attachedVouchers.map((v) => v.voucherCode).filter(Boolean),
        voucherEmailLine,
        sellingAmount: m.sellTotal,
        verifiedSupplierEmail: verifiedEmail,
        bookingEmailOverride: bookingEmail && bookingEmail !== verifiedEmail ? bookingEmail : '',
        bookingCcOverride: ccList,
        isUrgent: Boolean(svc.isUrgent),
        supplierNote: String(svc.supplierNote || '').trim(),
        ...(svc.serviceType === 'ticket' ? {
          ticketAttractionName: String(svc.ticketAttractionName || '').trim(),
          selectedTicketId: String(svc.selectedTicketId || '').trim(),
          selectedTicketName: String(svc.selectedTicketName || '').trim()
        } : {})
      });
    }

    const totals = computeOrderTotals();
    const isPartnerMode = state.customerMode === 'CTV_AGENCY';
    const payloadCustomerType = resolveDetailedPayloadCustomerType();
    const cleanPartnerName = isPartnerMode ? (state.ctvName.trim() || payerInput.value.trim()) : '';
    const orderHeader = {
      orderType: state.orderType,
      sourceCtvRequestId: params.sourceCtvRequestId || undefined,
      sourceQuoteCode: state.sourceQuoteCode || undefined,
      sourceQuoteVersion: state.sourceQuoteVersion || undefined,
      quotedClientSellingTotal: state.quotedClientSellingTotal || undefined,
      allowReuseQuoteCode: state.allowReuseQuoteCode === true ? true : undefined,
      guestRepName,
      guestPhone: state.guestPhone.trim(),
      customerSource: cleanCustomerSource,
      customerSourceLabel: getOrderCustomerSourceLabel(cleanCustomerSource),
      strictCustomerSource: true,
      customerId: isPartnerMode
        ? (state.partnerCustomerId || '')
        : (state.retailCustomerId || state.customerId || ''),
      customerMode: state.customerMode,
      customerType: payloadCustomerType,
      retailCustomerId: isPartnerMode ? '' : (state.retailCustomerId || state.customerId || ''),
      partnerCustomerId: isPartnerMode ? (state.partnerCustomerId || '') : '',
      agencyId: isPartnerMode && payloadCustomerType === 'AGENCY' ? (state.agencyId || state.partnerCustomerId || '') : '',
      ctvName: cleanPartnerName,
      ctvUid: isPartnerMode ? state.ctvUid : '',
      ctvProfileCode: isPartnerMode ? state.ctvProfileCode : '',
      ctvUnidentified: isPartnerMode && state.ctvUnidentified === true ? true : undefined,
      payerName: cleanPartnerName,
      orderName: state.orderName.trim(),
      orderNameLocked: state.orderNameLocked === true,
      bookingDate: bookingDateIso,
      discountAmount: totals.discountAmount,
      adjustmentAmount: totals.receivableAdjustmentVnd,
      receivableAdjustmentVnd: totals.receivableAdjustmentVnd,
      totalServiceAmount: totals.servicesSellingTotal,
      totalReceivable: totals.totalReceivable,
      groupCommissionCostVnd: totals.groupCommissionCostVnd,
      totalPayable: totals.totalNet,
      internalNote: state.internalNote.trim(),
      ...(Array.isArray(state.paymentSchedules) && state.paymentSchedules.length > 0 ? {
        paymentSchedules: state.paymentSchedules
          .filter((ps) => String(ps.dueDate || '').trim() || Number(ps.amount) > 0 || String(ps.note || '').trim())
          .map((ps, idx) => {
            const amt = ps.amount !== null && ps.amount !== undefined ? Math.max(0, Math.round(Number(ps.amount) || 0)) : 0;
            const isoDue = parseDateDdMmYyyyToIso(ps.dueDate) || String(ps.dueDate || '').trim();
            return {
              label: `Đợt ${idx + 1}`,
              dueDate: isoDue,
              amount: amt,
              amountVnd: amt,
              note: String(ps.note || '').trim()
            };
          })
      } : {})
    };

    const fingerprint = JSON.stringify({ orderHeader, serializedItems });
    if (!activeIdempotencyKey || activeFingerprint !== fingerprint) {
      activeFingerprint = fingerprint;
      activeIdempotencyKey = `ordd_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }

    return {
      ok: true,
      payload: {
        ...orderHeader,
        order: orderHeader,
        items: serializedItems,
        idempotencyKey: activeIdempotencyKey
      }
    };
  }

  function hasInvalidDetailedRoomQty() {
    return state.services.some((svc) => (
      Array.isArray(svc.roomLines)
      && svc.roomLines.some((rm) => (
        rm.qtyInvalid === true
        || !Number.isSafeInteger(Number(rm.qty))
        || Number(rm.qty) <= 0
        || (svc.serviceType === 'hotel' && (rm.nightsInvalid === true || !Number.isSafeInteger(Number(rm.nights)) || Number(rm.nights) <= 0))
      ))
    ));
  }

  function syncSubmittingUi() {
    const scheduleOver = isPaymentScheduleOverLimit();
    const disabled = readOnly || state.submitting || hasInvalidDetailedRoomQty() || scheduleOver;
    saveBtnDesktop.disabled = disabled;
    saveBtnMobile.disabled = disabled;
    saveBtnDesktop.textContent = state.submitting ? 'Đang lưu...' : 'Lưu đơn';
    saveBtnMobile.textContent = state.submitting ? 'Đang lưu...' : 'Lưu đơn';
    if (inlineQrTriggerBtn) inlineQrTriggerBtn.disabled = readOnly || state.submitting || detailedInlineQrBusy;
    for (const btn of wrap.querySelectorAll('[data-action="save-and-email"], [data-action="mobile-service-email"], [data-action="toggle-service-email"]')) {
      btn.disabled = disabled;
    }
  }

  function closeDiscrepancyModal() {
    if (!activeDiscrepancyModal) return;
    const { backdrop, onModalKey } = activeDiscrepancyModal;
    activeDiscrepancyModal = null;
    doc.removeEventListener('keydown', onModalKey);
    if (backdrop && backdrop.parentNode) {
      backdrop.parentNode.removeChild(backdrop);
    }
  }

  function openReceivableDiscrepancyModal({ totals, openEmailForIndex }) {
    closeDiscrepancyModal();
    const prevRec = state.initialQuickReceivable;
    const detailTotal = totals.servicesSellingTotal;
    const nextDetailReceivable = totals.totalReceivable;
    const diffFromPrev = nextDetailReceivable - prevRec;
    const adjustmentToKeepPrev = prevRec - detailTotal;
    const neededDiscountToKeepPrev = detailTotal - prevRec;

    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop';
    backdrop.setAttribute('data-modal', 'receivable-discrepancy');
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'ops-do-discrepancy-title');

    const modal = doc.createElement('div');
    modal.className = 'ops-modal';

    const mHead = doc.createElement('div');
    mHead.className = 'ops-modal-head';
    const mTitle = doc.createElement('h3');
    mTitle.id = 'ops-do-discrepancy-title';
    mTitle.className = 'ops-modal-title';
    mTitle.textContent = 'Chênh lệch Tổng phải thu';
    const mClose = doc.createElement('button');
    mClose.type = 'button';
    mClose.className = 'ops-modal-close';
    mClose.setAttribute('data-action', 'discrepancy-cancel');
    mClose.setAttribute('aria-label', 'Đóng hộp thoại');
    mClose.textContent = '\u00d7';
    mHead.append(mTitle, mClose);

    const mDesc = doc.createElement('p');
    mDesc.className = 'ops-help';
    mDesc.style.margin = '0';
    mDesc.style.fontSize = '13.5px';
    mDesc.style.color = '#374151';
    mDesc.textContent = 'Tổng tiền dịch vụ chi tiết đang khác với Tổng phải thu cũ của đơn nhanh. Vui lòng chọn cách xử lý minh bạch trước khi lưu:';

    const summaryBox = doc.createElement('div');
    summaryBox.className = 'ops-inline-panel';
    summaryBox.style.gap = '6px';
    summaryBox.style.fontSize = '13px';

    function makeModalLine(lbl, val, bold = false) {
      const row = doc.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.gap = '10px';
      const l = doc.createElement('span');
      l.style.color = '#4B5563';
      l.textContent = lbl;
      const v = doc.createElement('strong');
      v.style.fontWeight = bold ? '800' : '700';
      v.style.color = '#111827';
      v.textContent = val;
      row.append(l, v);
      return row;
    }

    const diffLabel = `${diffFromPrev > 0 ? '+' : ''}${formatVnd(diffFromPrev)}`;
    const adjLabel = `${adjustmentToKeepPrev > 0 ? '+' : ''}${formatVnd(adjustmentToKeepPrev)}`;
    summaryBox.append(
      makeModalLine('Tổng phải thu cũ (đơn nhanh)', formatVnd(prevRec), true),
      makeModalLine('Tổng tiền dịch vụ chi tiết', formatVnd(detailTotal), true),
      makeModalLine('Chênh lệch so với đơn cũ', diffLabel, false),
      makeModalLine('Khoản điều chỉnh nếu giữ tổng cũ', adjLabel, false)
    );

    const guardNote = doc.createElement('p');
    guardNote.className = 'ops-help';
    guardNote.style.margin = '0';
    guardNote.style.fontSize = '12.5px';
    guardNote.textContent = 'Hệ thống không tự áp giảm giá ngầm và không tự thay đổi phiếu thu hoặc số tiền đã thu trước đó.';

    const btnStack = doc.createElement('div');
    btnStack.style.display = 'flex';
    btnStack.style.flexDirection = 'column';
    btnStack.style.gap = '8px';

    const optUpdateBtn = doc.createElement('button');
    optUpdateBtn.type = 'button';
    optUpdateBtn.className = 'ops-btn ops-do-save-btn';
    optUpdateBtn.setAttribute('data-action', 'discrepancy-update-detail');
    optUpdateBtn.textContent = `Cập nhật Tổng phải thu theo chi tiết (${formatVnd(nextDetailReceivable)})`;
    optUpdateBtn.addEventListener('click', () => {
      closeDiscrepancyModal();
      handleSubmitOrder({ openEmailForIndex, skipDiscrepancyCheck: true });
    });

    const optKeepBtn = doc.createElement('button');
    optKeepBtn.type = 'button';
    optKeepBtn.className = 'ops-do-soft-btn';
    optKeepBtn.setAttribute('data-action', 'discrepancy-keep-previous');
    optKeepBtn.textContent = `Giữ nguyên Tổng phải thu cũ (${formatVnd(prevRec)}) bằng khoản điều chỉnh ${adjLabel}`;
    optKeepBtn.addEventListener('click', () => {
      state.discountAmount = neededDiscountToKeepPrev;
      discountInput.value = neededDiscountToKeepPrev ? formatVndNumberDots(neededDiscountToKeepPrev) : '';
      resetSubmissionKey();
      updateTotalsUi();
      closeDiscrepancyModal();
      handleSubmitOrder({ openEmailForIndex, skipDiscrepancyCheck: true });
    });

    const optCancelBtn = doc.createElement('button');
    optCancelBtn.type = 'button';
    optCancelBtn.className = 'ops-do-link-btn';
    optCancelBtn.setAttribute('data-action', 'discrepancy-cancel');
    optCancelBtn.textContent = 'Quay lại chỉnh sửa';
    optCancelBtn.addEventListener('click', () => closeDiscrepancyModal());

    mClose.addEventListener('click', () => closeDiscrepancyModal());
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeDiscrepancyModal();
    });

    const onModalKey = (ev) => {
      if (ev.key === 'Escape') closeDiscrepancyModal();
    };
    doc.addEventListener('keydown', onModalKey);

    btnStack.append(optUpdateBtn, optKeepBtn, optCancelBtn);
    modal.append(mHead, mDesc, summaryBox, guardNote, btnStack);
    backdrop.appendChild(modal);
    (doc.body || wrap).appendChild(backdrop);
    activeDiscrepancyModal = { backdrop, onModalKey };
  }

  async function handleSubmitOrder({ openEmailForIndex = -1, skipDiscrepancyCheck = false, stayOnPageForQr = false } = {}) {
    if (readOnly || state.submitting) return { ok: false };
    showError('');

    // If order is already saved & unchanged and user clicks Gửi email, open preview directly without duplicate save
    if (openEmailForIndex >= 0 && state.savedOrderCode && !state.dirtySinceSave) {
      const targetItem = state.savedItems[openEmailForIndex] || state.savedItems[0] || null;
      const itemId = targetItem?.itemId || `${state.savedOrderCode}_i${openEmailForIndex + 1}`;
      if (typeof ctx.onOpenEmailPreview === 'function') {
        ctx.onOpenEmailPreview({ orderCode: state.savedOrderCode, itemId, items: state.savedItems });
      } else if (typeof ctx.navigate === 'function') {
        ctx.navigate('email-preview', { orderCode: state.savedOrderCode, itemId, items: state.savedItems });
      }
      return { ok: true, orderCode: state.savedOrderCode };
    }

    const built = buildSubmitPayload();
    if (!built.ok) {
      showError(built.message);
      ctx.onToast?.(built.message, 'warn');
      return { ok: false, message: built.message };
    }

    const totals = computeOrderTotals();
    if (
      !skipDiscrepancyCheck
      && state.initialQuickReceivable > 0
      && totals.totalReceivable !== state.initialQuickReceivable
    ) {
      openReceivableDiscrepancyModal({ totals, openEmailForIndex });
      return { ok: false };
    }

    if (typeof ctx.client?.createDetailedOrder !== 'function') {
      showError('Không tìm thấy API tạo đơn chi tiết.');
      return { ok: false };
    }

    state.submitting = true;
    syncSubmittingUi();
    try {
      const res = await ctx.client.createDetailedOrder(built.payload);
      if (destroyed) return { ok: false };
      const orderCode = String(res?.orderCode || res?.order?.orderCode || '').trim();
      const createdItems = Array.isArray(res?.items) ? res.items : [];
      if (!orderCode) {
        throw new Error('Máy chủ không trả về mã đơn hàng.');
      }
      state.savedOrderCode = orderCode;
      state.savedItems = createdItems;
      state.dirtySinceSave = false;
      state.createdDateVn = extractVnDateIso(res?.order?.createdDateVn || res?.order?.createdAt || '') || getVnTodayIso();
      syncBookingDateUi();
      renderDetailedSavedBox();

      if (stayOnPageForQr) {
        ctx.onToast?.(`Đã lưu đơn ${orderCode} (chưa gửi email). Đang mở mã QR thanh toán...`, 'success');
        return { ok: true, orderCode, items: createdItems };
      }

      if (openEmailForIndex >= 0) {
        const targetItem = createdItems[openEmailForIndex] || createdItems[0] || null;
        const itemId = targetItem?.itemId || `${orderCode}_i${openEmailForIndex + 1}`;
        ctx.onToast?.(`Đã lưu đơn ${orderCode}. Đang mở xem trước email...`, 'success');
        if (typeof ctx.onOpenEmailPreview === 'function') {
          ctx.onOpenEmailPreview({ orderCode, itemId, items: createdItems });
        } else if (typeof ctx.navigate === 'function') {
          ctx.navigate('email-preview', { orderCode, itemId, items: createdItems });
        }
      } else {
        ctx.onToast?.(`Đã lưu đơn ${orderCode}. Lưu đơn không tự gửi email.`, 'success');
        if (typeof ctx.onOpenOrderDetail === 'function') {
          ctx.onOpenOrderDetail(orderCode);
        } else if (typeof ctx.navigate === 'function') {
          ctx.navigate('order-detail', { orderCode });
        }
      }
      return { ok: true, orderCode, items: createdItems };
    } catch (err) {
      if (destroyed) return { ok: false };
      const errCode = String(err?.code || err?.payload?.error || '');
      if (err?.status === 409 || errCode === 'QUOTE_CODE_ALREADY_ORDERED') {
        state.quoteLinkedOrderCode = String(err?.payload?.existingOrderCode || state.quoteLinkedOrderCode || '').trim().toUpperCase();
        renderQuoteBanner();
      }
      const msg = err?.message || 'Không thể lưu đơn hàng. Vui lòng thử lại.';
      showError(msg);
      ctx.onToast?.(msg, 'error');
      return { ok: false, message: msg };
    } finally {
      if (!destroyed) {
        state.submitting = false;
        syncSubmittingUi();
      }
    }
  }

  // Global click handler to close "+ Thêm" popovers
  const onDocClick = (ev) => {
    if (ev?.target) {
      if (!guestNameField.contains(ev.target)) custDropdown.hidden = true;
      if (!retailField.contains(ev.target)) retailDropdown.hidden = true;
      if (!payerField.contains(ev.target)) partnerDropdown.hidden = true;
    }
    if (!openAddMenuSvcUid) return;
    if (ev?.target?.closest?.('.ops-do-add-menu-wrap')) return;
    closeAllAddMenus();
  };
  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') closeAllAddMenus();
  };
  doc.addEventListener('click', onDocClick);
  doc.addEventListener('keydown', onKeyDown);

  // Initial render
  syncAutoOrderName();
  syncGuestCardUi();
  renderQuoteBanner();
  renderServices();
  updateTotalsUi();

  // Warm up suppliers & catalog hotels in background (non-blocking)
  if (!suppliersCache.length && typeof ctx.client?.listSuppliers === 'function') {
    ctx.client.listSuppliers({ limit: 500, forOrderCreate: true })
      .then((res) => {
        if (destroyed) return;
        const rawList = Array.isArray(res?.suppliers)
          ? res.suppliers
          : (Array.isArray(res?.items) ? res.items : []);
        const list = filterOrderCreateSuppliersList(rawList);
        if (list.length) {
          suppliersCache = list;
          if (ctx.state && typeof ctx.state === 'object') {
            ctx.state.suppliersCache = list;
          }
          syncAutoOrderName();
        }
      })
      .catch(() => {});
  }
  if (typeof ctx.ensureCatalogHotelsLoaded === 'function') {
    ctx.ensureCatalogHotelsLoaded().catch(() => {});
  }
  for (const svc of state.services) {
    if (svc.serviceType === 'hotel' && (svc.selectedSupplier || svc.supplierCode || svc.facilityId || svc.supplierName)) {
      loadRoomTypesForService(svc, svc.selectedSupplier);
      loadHotelNetPricingForService(svc);
    } else if (svc.serviceType === 'ticket' && svc.supplierCode && svc.checkIn) {
      loadTicketPricingForService(svc);
    }
    if (svc.supplierCode) {
      loadSupplierVouchersForService(svc);
      loadSupplierProductsForService(svc, svc.selectedSupplier);
    }
    kickSvcPriceLookups(svc, 'init');
  }

  return {
    destroy() {
      destroyed = true;
      if (hostEl?.classList) hostEl.classList.remove('is-wide-order-form');
      collapseDetailedInlineQr();
      if (activeCreateCustomerModal) {
        activeCreateCustomerModal.close();
        activeCreateCustomerModal = null;
      }
      for (const t of priceDebounceTimers.values()) clearTimeout(t);
      priceDebounceTimers.clear();
      closeDiscrepancyModal();
      if (customerSearchTimer) clearTimeout(customerSearchTimer);
      if (retailSearchTimer) clearTimeout(retailSearchTimer);
      if (partnerSearchTimer) clearTimeout(partnerSearchTimer);
      if (existSearchTimer) clearTimeout(existSearchTimer);
      doc.removeEventListener('click', onDocClick);
      doc.removeEventListener('keydown', onKeyDown);
      clearMountedWidgets(serviceWidgetCleanups);
      clearMountedWidgets(mountedDestroyers);
    }
  };
}
