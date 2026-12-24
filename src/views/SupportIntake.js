/* TimesTravelCTV v4.0 | Mục "Muốn Times làm gì cho bạn?" (chuẩn tài liệu PDF 14/12/2026)
 * - 3 lựa chọn bắt buộc: Thêm giá KS mình cần (Sản phẩm) · Tìm giá tốt hơn (Sales) · Góp ý web (IT/Quản trị)
 * - 4 lựa chọn mở rộng dưới "Hỗ trợ thêm": Báo lỗi · Kiểm tra giá/chính sách · Kiểm tra phòng · Hỗ trợ khác
 * - Tự điền KS / báo giá đang xem, khóa chống trùng idempotencyKey, trạng thái chuẩn & câu chữ chính xác 100% PDF */

import { viDate } from '../PortalData.js';
import {
  openSharedBookingRequestModal,
  buildSharedBookingRequestDraft,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';

export const SUPPORT_PRIMARY_TYPES = Object.freeze([
  { id: 'add_price', label: 'Thêm giá khách sạn mình cần', ownerTeam: 'product', ownerLabel: 'Phòng Sản phẩm' },
  { id: 'better_price', label: 'Tìm giá tốt hơn giúp mình', ownerTeam: 'sales', ownerLabel: 'Sales phụ trách' },
  { id: 'feedback_web', label: 'Góp ý để web tiện hơn', ownerTeam: 'web_admin', ownerLabel: 'Quản trị web / IT' }
]);

export const SUPPORT_EXTRA_TYPES = Object.freeze([
  { id: 'report_bug', label: 'Báo lỗi cho Times', ownerTeam: 'web_admin', ownerLabel: 'IT / CSKH' },
  { id: 'check_policy', label: 'Kiểm tra giá/chính sách giúp mình', ownerTeam: 'sales_product', ownerLabel: 'Sales & Phòng Sản phẩm' },
  { id: 'check_room', label: 'Kiểm tra phòng cho chuyến này', ownerTeam: 'sales', ownerLabel: 'Sales phụ trách' },
  { id: 'other_support', label: 'Mình cần hỗ trợ khác', ownerTeam: 'cskh', ownerLabel: 'CSKH' }
]);

export const ALL_SUPPORT_TYPES = Object.freeze([...SUPPORT_PRIMARY_TYPES, ...SUPPORT_EXTRA_TYPES]);

export const SUPPORT_STATUS_LABELS = Object.freeze({
  RECEIVED: 'Đã nhận',
  IN_PROGRESS: 'Đang xử lý',
  NEED_INFO: 'Cần bổ sung',
  REPLIED: 'Đã phản hồi',
  NO_FIT: 'Chưa có phương án phù hợp',
  DONE: 'Hoàn tất'
});

export function routeSupportOwner(typeId, ctvAssignedSales = '') {
  const def = ALL_SUPPORT_TYPES.find(x => x.id === typeId) || SUPPORT_EXTRA_TYPES[3];
  if (typeId === 'better_price' || typeId === 'check_room') {
    return {
      ownerTeam: ctvAssignedSales ? 'sales' : 'cskh_queue',
      ownerEmail: ctvAssignedSales || '',
      salesOwnerEmail: ctvAssignedSales || '',
      ownerLabel: ctvAssignedSales ? 'Sales phụ trách' : 'Hàng chờ CSKH / Quản lý phân công'
    };
  }
  if (typeId === 'add_price') {
    return { ownerTeam: 'product', ownerEmail: '', salesOwnerEmail: ctvAssignedSales || '', ownerLabel: 'Phòng Sản phẩm' };
  }
  if (typeId === 'feedback_web' || typeId === 'report_bug') {
    return { ownerTeam: 'web_admin', ownerEmail: '', salesOwnerEmail: ctvAssignedSales || '', ownerLabel: 'Quản trị web / IT' };
  }
  if (typeId === 'check_policy') {
    return { ownerTeam: 'sales_product', ownerEmail: ctvAssignedSales || '', salesOwnerEmail: ctvAssignedSales || '', ownerLabel: 'Sales phối hợp Phòng Sản phẩm' };
  }
  return { ownerTeam: 'cskh', ownerEmail: '', salesOwnerEmail: ctvAssignedSales || '', ownerLabel: def.ownerLabel };
}

export function makeIdempotencyKey(payload) {
  const raw = [
    payload.typeId || '',
    payload.hotelId || payload.hotelName || '',
    payload.stayDates || '',
    String(payload.content || '').trim().slice(0, 120),
    payload.senderUid || payload.contactInfo || 'anon',
    new Date().toISOString().slice(0, 13) // 1-hour bucket to block accidental retries
  ].join('|');
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'sup_' + (h >>> 0).toString(16).padStart(8, '0');
}

export function buildSuccessMessage({ requestCode, isLoggedIn, hasContact }) {
  if (isLoggedIn) {
    return `Times nhận được rồi nhé!\nMã yêu cầu: ${requestCode}. Bạn có thể theo dõi phản hồi trong “Yêu cầu của tôi”.`;
  }
  if (hasContact) {
    return 'Times nhận được rồi nhé! Khi có phản hồi, Times sẽ liên hệ qua thông tin bạn đã để lại.';
  }
  return 'Times nhận được góp ý của bạn rồi. Cảm ơn bạn đã giúp Times hoàn thiện hơn nhé!';
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const btn = (label, onClick, cls = 'action soft') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};

export function openFlightBookingRequest({
  quoteCode = '',
  productTitle = 'Yêu cầu báo giá / đặt Vé máy bay nội bộ',
  stayDates = '',
  useDate = '',
  paxSummary = '',
  totalVnd = null,
  assignedSalesEmail = '',
  activeSalesList = [],
  extraBody = '',
  onSubmit,
  onFallback,
  openBookingModal
} = {}) {
  const modalOpener = typeof openBookingModal === 'function'
    ? openBookingModal
    : openSharedBookingRequestModal;
  return modalOpener({
    entryPoint: 'flight',
    quoteCode,
    productTitle: normalizeBookingTextNfc(productTitle || 'Vé máy bay nội bộ'),
    stayDates: normalizeBookingTextNfc(stayDates || useDate || ''),
    useDate: normalizeBookingTextNfc(useDate || stayDates || ''),
    paxSummary: normalizeBookingTextNfc(paxSummary || ''),
    totalVnd: Number.isFinite(Number(totalVnd)) && Number(totalVnd) > 0 ? Math.round(Number(totalVnd)) : null,
    assignedSalesEmail: String(assignedSalesEmail || '').trim(),
    activeSalesList: Array.isArray(activeSalesList) ? activeSalesList : [],
    extraBody: normalizeBookingTextNfc(extraBody || ''),
    onSubmit,
    onFallback
  });
}

export function openCtvCornerBookingRequest({
  quoteCode = '',
  productTitle = 'Yêu cầu đặt dịch vụ từ Góc CTV',
  stayDates = '',
  useDate = '',
  paxSummary = '',
  totalVnd = null,
  assignedSalesEmail = '',
  activeSalesList = [],
  extraBody = '',
  onSubmit,
  onFallback,
  openBookingModal
} = {}) {
  const modalOpener = typeof openBookingModal === 'function'
    ? openBookingModal
    : openSharedBookingRequestModal;
  return modalOpener({
    entryPoint: 'ctv_corner',
    quoteCode,
    productTitle: normalizeBookingTextNfc(productTitle || 'Yêu cầu đặt dịch vụ từ Góc CTV'),
    stayDates: normalizeBookingTextNfc(stayDates || useDate || ''),
    useDate: normalizeBookingTextNfc(useDate || stayDates || ''),
    paxSummary: normalizeBookingTextNfc(paxSummary || ''),
    totalVnd: Number.isFinite(Number(totalVnd)) && Number(totalVnd) > 0 ? Math.round(Number(totalVnd)) : null,
    assignedSalesEmail: String(assignedSalesEmail || '').trim(),
    activeSalesList: Array.isArray(activeSalesList) ? activeSalesList : [],
    extraBody: normalizeBookingTextNfc(extraBody || ''),
    onSubmit,
    onFallback
  });
}

export { buildSharedBookingRequestDraft };

export function renderSupportHomeBlock(onOpen) {
  const sec = el('section', undefined, 'tt-support-home-card');
  const copy = el('div', undefined, 'tt-support-home-copy');
  copy.append(
    el('h2', 'Muốn Times làm gì cho bạn?'),
    el('p', 'Thiếu giá, cần giá tốt hơn hay có ý tưởng mới? Kể Times nghe nhé.')
  );
  const chips = el('div', undefined, 'tt-support-home-chips');
  for (const t of SUPPORT_PRIMARY_TYPES) {
    chips.append(btn(t.label, () => onOpen({ typeId: t.id }), 'action soft'));
  }
  chips.append(btn('Hỗ trợ thêm', () => onOpen({ typeId: 'other_support', showExtra: true }), 'action soft'));
  sec.append(copy, chips);
  return sec;
}

export async function submitSupportIntakeToApi(payload = {}, {
  getToken = null,
  transport = (...a) => globalThis.fetch(...a),
  baseUrl = ''
} = {}) {
  const headers = { 'Content-Type': 'application/json' };
  let token = '';
  try {
    if (typeof getToken === 'function') token = String((await getToken()) || '').trim();
    else {
      const u = globalThis?.window?.__ttCurrentAuthUser || globalThis?.window?.firebaseAuth?.currentUser || null;
      if (u && typeof u.getIdToken === 'function') token = String((await u.getIdToken()) || '').trim();
      else if (typeof globalThis?.window?.__ttGetFirebaseIdToken === 'function') {
        token = String((await globalThis.window.__ttGetFirebaseIdToken()) || '').trim();
      }
    }
  } catch (_) {
    token = '';
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const persona = String(globalThis?.sessionStorage?.getItem('tt_ops_pilot_persona') || '').trim().toLowerCase();
    if (persona) headers['X-TT-Pilot-Persona'] = persona;
  } catch (_) {}

  const res = await transport(`${String(baseUrl || '').replace(/\/$/, '')}/api/submit-ticket`, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: JSON.stringify({
      action: 'submit_support_intake',
      ...payload
    })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw Object.assign(
      new Error(data?.message || data?.error || `HTTP_${res.status}`),
      { status: res.status, code: data?.error || `HTTP_${res.status}`, payload: data }
    );
  }
  return data;
}

export function openSupportModal({
  initialType = 'add_price',
  showExtra = false,
  hotel = null,
  quoteSummary = '',
  user = null,
  assignedSalesEmail = '',
  activeSalesList = [],
  onCheckRoomBridge,
  openBookingModal,
  onSubmit,
  transport = null,
  baseUrl = ''
}) {
  const dlg = document.getElementById('tt-support-modal');
  const body = document.getElementById('tt-support-body');
  if (!dlg || !body) return;

  body.replaceChildren();
  let selectedType = initialType || 'add_price';
  let extraOpen = Boolean(showExtra || SUPPORT_EXTRA_TYPES.some(x => x.id === selectedType));
  let activeKey = null;

  body.append(el('p', 'Thiếu giá, cần giá tốt hơn hay có ý tưởng mới? Kể Times nghe nhé.', 'tt-support-lead'));

  const primaryRow = el('div', undefined, 'tt-support-choices');
  const extraToggle = btn(extraOpen ? 'Thu gọn Hỗ trợ thêm' : 'Hỗ trợ thêm', () => {
    extraOpen = !extraOpen;
    extraRow.hidden = !extraOpen;
    extraToggle.textContent = extraOpen ? 'Thu gọn Hỗ trợ thêm' : 'Hỗ trợ thêm';
  }, 'tt-sheet-link-btn tt-support-more-btn');
  const extraRow = el('div', undefined, 'tt-support-choices');
  extraRow.hidden = !extraOpen;

  const formWrap = el('form', undefined, 'p4input tt-support-form');
  const dynamicFields = el('div', undefined, 'tt-support-fields');
  const statusEl = el('div', undefined, 'tt-support-status');
  statusEl.setAttribute('role', 'status');

  const allChoiceBtns = [];
  const selectType = (id) => {
    if (id === 'check_room') {
      const effectiveSales = String(assignedSalesEmail || user?.assignedSalesEmail || '').trim();
      const effectiveSalesList = Array.isArray(activeSalesList) && activeSalesList.length
        ? activeSalesList
        : (Array.isArray(user?.activeSalesList) ? user.activeSalesList : []);
      if (dlg.open) dlg.close();
      openCtvCornerBookingRequest({
        productTitle: hotel ? normalizeBookingTextNfc(hotel.hotelName || '') : 'Kiểm tra phòng & đặt dịch vụ',
        assignedSalesEmail: effectiveSales,
        activeSalesList: effectiveSalesList,
        extraBody: quoteSummary ? normalizeBookingTextNfc(quoteSummary) : '',
        openBookingModal,
        onSubmit: async (modalPayload) => {
          if (typeof onCheckRoomBridge === 'function') return onCheckRoomBridge(hotel, modalPayload);
          if (typeof onSubmit === 'function') return onSubmit(modalPayload);
          return modalPayload;
        },
        onFallback: () => {
          if (typeof onCheckRoomBridge === 'function') return onCheckRoomBridge(hotel);
          return null;
        }
      });
      return;
    }
    selectedType = id;
    activeKey = null;
    allChoiceBtns.forEach(b => b.className = b.dataset.id === selectedType ? 'action p4primary' : 'action soft');
    drawFields();
  };

  for (const t of SUPPORT_PRIMARY_TYPES) {
    const b = btn(t.label, () => selectType(t.id), 'action soft');
    b.dataset.id = t.id;
    allChoiceBtns.push(b);
    primaryRow.append(b);
  }
  for (const t of SUPPORT_EXTRA_TYPES) {
    const b = btn(t.label, () => selectType(t.id), 'action soft');
    b.dataset.id = t.id;
    allChoiceBtns.push(b);
    extraRow.append(b);
  }

  let inputs = {};
  const drawFields = () => {
    dynamicFields.replaceChildren();
    inputs = {};
    const needHotel = ['add_price', 'better_price', 'check_policy'].includes(selectedType);
    const needStay = ['add_price', 'better_price'].includes(selectedType);
    const needBudget = selectedType === 'better_price';
    const allowAnon = selectedType === 'feedback_web';

    if (needHotel) {
      const lH = el('label', selectedType === 'add_price' ? 'Khách sạn / điểm đến (có thể nhập tên chưa có trong danh mục)' : 'Khách sạn / sản phẩm');
      const iH = el('input');
      iH.value = hotel ? [hotel.hotelName, hotel.province].filter(Boolean).join(' · ') : '';
      iH.placeholder = 'VD: InterContinental Đà Nẵng hoặc tên KS bạn cần…';
      iH.required = selectedType !== 'feedback_web';
      lH.append(iH);
      inputs.hotelName = iH;
      dynamicFields.append(lH);
    }

    if (needStay) {
      const g = el('div', undefined, 'p4grid');
      const lDates = el('label', selectedType === 'add_price' ? 'Ngày ở / chương trình (không bắt buộc)' : 'Ngày ở dự kiến');
      const iDates = el('input'); iDates.placeholder = 'VD: 20/06 – 22/06/2026';
      lDates.append(iDates); inputs.stayDates = iDates;

      const lPax = el('label', 'Số phòng & số khách (không bắt buộc)');
      const iPax = el('input'); iPax.placeholder = 'VD: 2 phòng · 4 NL, 2 TE (5 & 8 tuổi)';
      lPax.append(iPax); inputs.paxInfo = iPax;
      g.append(lDates, lPax);
      dynamicFields.append(g);
    }

    if (needBudget) {
      const g = el('div', undefined, 'p4grid');
      const lBud = el('label', 'Ngân sách mong muốn (tùy chọn)');
      const iBud = el('input'); iBud.type = 'number'; iBud.min = '0'; iBud.step = '50000'; iBud.placeholder = 'VD: 3500000';
      lBud.append(iBud); inputs.budgetAmount = iBud;

      const lUnit = el('label', 'Đơn vị ngân sách');
      const sUnit = el('select');
      for (const [v, lbl] of [['per_room_night', 'VNĐ / phòng / đêm'], ['total_trip', 'VNĐ / tổng chuyến']]) {
        const o = el('option', lbl); o.value = v; sUnit.append(o);
      }
      lUnit.append(sUnit); inputs.budgetUnit = sUnit;
      g.append(lBud, lUnit);
      dynamicFields.append(g);
    }

    const lMsg = el('label', 'Chi tiết bạn muốn chia sẻ');
    const ta = el('textarea');
    ta.rows = 4;
    ta.placeholder = 'Bạn kể Times nghe một chút nhé…';
    ta.value = quoteSummary ? `Liên quan báo giá đang xem: ${quoteSummary}\n` : '';
    ta.required = true;
    lMsg.append(ta);
    inputs.content = ta;
    dynamicFields.append(lMsg);

    if (!user?.logged) {
      const lContact = el('label', allowAnon ? 'SĐT / Zalo hoặc Email (không bắt buộc — có thể gửi góp ý ẩn danh)' : 'SĐT / Zalo hoặc Email để Times phản hồi lại cho bạn');
      const iContact = el('input');
      iContact.placeholder = 'VD: 09xx.xxx.xxx hoặc email của bạn';
      iContact.required = !allowAnon;
      lContact.append(iContact);
      inputs.contactInfo = iContact;
      dynamicFields.append(lContact);
    }
  };

  const submitBtn = el('button', 'Gửi Times nhé', 'action p4primary');
  submitBtn.type = 'submit';
  const btnWrap = el('div', undefined, 'p4controls');
  btnWrap.append(submitBtn);

  formWrap.append(dynamicFields, btnWrap, statusEl);
  let submitting = false;
  formWrap.onsubmit = async (ev) => {
    ev.preventDefault();
    if (submitting) return;
    const content = String(inputs.content?.value || '').trim();
    if (!content) return;
    const budgetAmt = Number(inputs.budgetAmount?.value || 0);
    const contactInfo = user?.logged ? (user.email || '') : String(inputs.contactInfo?.value || '').trim();
    const routing = routeSupportOwner(selectedType, user?.assignedSalesEmail || '');
    const payload = {
      typeId: selectedType,
      typeLabel: (ALL_SUPPORT_TYPES.find(x => x.id === selectedType)?.label) || 'Hỗ trợ khác',
      hotelId: hotel?.id || '',
      hotelName: String(inputs.hotelName?.value || hotel?.hotelName || '').trim(),
      stayDates: String(inputs.stayDates?.value || '').trim(),
      paxInfo: String(inputs.paxInfo?.value || '').trim(),
      budgetAmount: budgetAmt > 0 ? budgetAmt : null,
      budgetUnit: budgetAmt > 0 ? (inputs.budgetUnit?.value || 'per_room_night') : null,
      content,
      pageUrl: typeof location !== 'undefined' ? location.hash || location.pathname : '',
      senderUid: user?.logged ? (user.uid || user.email || '') : '',
      senderEmail: user?.logged ? (user.email || '') : '',
      senderName: user?.logged ? String(user.displayName || user.name || user.email || '') : '',
      contactInfo,
      requestCategory: 'SUPPORT',
      ...routing,
      status: 'RECEIVED',
      createdAt: new Date().toISOString()
    };
    activeKey ||= makeIdempotencyKey(payload);
    payload.idempotencyKey = activeKey;
    payload.requestCode = 'TT-' + activeKey.slice(-6).toUpperCase();

    submitting = true;
    submitBtn.disabled = true;
    statusEl.className = 'tt-support-status';
    statusEl.textContent = 'Đang gửi tới Times Travel…';
    try {
      let apiRes = null;
      const canCallApi = typeof transport === 'function' || typeof globalThis.fetch === 'function';
      if (canCallApi && (typeof transport === 'function' || typeof onSubmit !== 'function')) {
        apiRes = await submitSupportIntakeToApi(payload, {
          getToken: typeof user?.getToken === 'function' ? () => user.getToken() : null,
          ...(typeof transport === 'function' ? { transport } : {}),
          baseUrl
        });
      } else if (canCallApi) {
        try {
          apiRes = await submitSupportIntakeToApi(payload, {
            getToken: typeof user?.getToken === 'function' ? () => user.getToken() : null,
            baseUrl
          });
        } catch (_) {
          apiRes = null;
        }
      }
      const enrichedPayload = apiRes
        ? {
            ...payload,
            id: apiRes.id || apiRes.requestId || payload.id,
            requestId: apiRes.requestId || apiRes.id || payload.requestCode,
            requestCode: apiRes.requestCode || payload.requestCode,
            ownerTeam: apiRes.ownerTeam || payload.ownerTeam,
            assignedOwnerEmail: apiRes.assignedOwnerEmail || payload.ownerEmail || '',
            slaMinutes: apiRes.slaMinutes ?? null,
            slaDueAt: apiRes.slaDueAt || '',
            serverPersisted: true
          }
        : payload;
      const saved = typeof onSubmit === 'function' ? await onSubmit(enrichedPayload) : enrichedPayload;
      const code = saved?.requestCode || enrichedPayload.requestCode || payload.requestCode;
      statusEl.className = 'tt-support-status ok';
      statusEl.textContent = buildSuccessMessage({
        requestCode: code,
        isLoggedIn: Boolean(user?.logged),
        hasContact: Boolean(contactInfo)
      });
      inputs.content.value = '';
      activeKey = null;
    } catch (e) {
      statusEl.className = 'tt-support-status err';
      statusEl.textContent = e?.message && !/^HTTP_\d+$/.test(e.message)
        ? e.message
        : 'Chưa gửi được do kết nối mạng. Bạn bấm "Gửi Times nhé" lần nữa (hệ thống tự chống gửi trùng).';
    } finally {
      submitting = false;
      submitBtn.disabled = false;
    }
  };

  body.append(primaryRow, extraToggle, extraRow, formWrap);
  selectType(selectedType);
  if (!dlg.open) dlg.showModal();
}
