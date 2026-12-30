/**
 * Times Travel CTV v6.8.7 — Email Preview & Send View (#1, #2, #26 + Pilot Persona Read-Only Lock)
 * - Displays OrderCode · Status, verified To + multiple CC from Supplier Catalog (blank for manual entry when unverified)
 * - Mandatory CC chips locked (founder@timestravel.vn, agm.timestravel@gmail.com, dieuhanh.timestravel@gmail.com)
 * - "Dung email lan truoc" scoped per Sales & Supplier (getLastSenderRecipient); ALWAYS previews before sending
 * - Editable Subject (+ Urgent toggle) & Editable Body ("Co the sua") reflecting:
 *   - "- Ma noi bo: TIMESBK..." right after opening sentence
 *   - Multiple room lines with bedType (Twin/Double) & extra bed
 *   - "- Tuoi tre em: Duoi 1 tuoi, 4 tuoi" when children ages exist
 *   - Live #Note highlight & quick verification strip
 * - Locks Send & Pilot Simulation buttons when ctx.actor?.isPilotPersonaReadOnly === true
 */
import { formatChildAgesForEmail } from '../../utils/OpsClient.js';
import {
  mountInlineOrderPaymentQr,
  canOpenOrderPaymentQrUi,
  canGenerateOrderPaymentQr,
  buildVietQrPayload,
  renderVietQrSvg,
  OFFICIAL_COMPANY_MB_ACCOUNT
} from '../../utils/OpsVietQr.js';
import { formatVndDot } from '../../utils/CurrencyMarkupInput.js';
import { sanitizeEmailSignatureHtml } from '../../utils/EmailSignatureSanitizer.js';

function isPreviewSigImgReferenced(html, img) {
  if (!html || !img) return false;
  const hay = String(html);
  if (img.previewUrl && hay.includes(img.previewUrl)) return true;
  if (img.cid && hay.includes(img.cid)) return true;
  if (img.r2Key) {
    if (hay.includes(img.r2Key)) return true;
    const encoded = encodeURIComponent(img.r2Key);
    if (encoded && hay.includes(encoded)) return true;
  }
  return false;
}

function populateSalesSignatureNotice(doc, containerEl, {
  hasSignature = false,
  signatureHtml = '',
  signatureImages = [],
  configuredCaption = 'Chữ ký Sales tự gắn theo cấu hình cá nhân (tự đính kèm khi gửi, đúng 1 lần theo tài khoản đăng nhập).',
  emptyCaption = 'Chữ ký Sales tự gắn theo cấu hình cá nhân (chưa thiết lập — cấu hình tại Menu → Cài đặt cá nhân → Chữ ký email).'
} = {}) {
  containerEl.innerHTML = '';
  const cleanHtml = sanitizeEmailSignatureHtml(signatureHtml || '');
  const active = Boolean(hasSignature || cleanHtml);
  const headLine = doc.createElement('div');
  const strongEl = doc.createElement('strong');
  strongEl.textContent = 'Chữ ký Sales tự gắn theo cấu hình cá nhân';
  const rest = active ? configuredCaption.replace(/^Chữ ký Sales tự gắn theo cấu hình cá nhân\s*/i, '') : emptyCaption.replace(/^Chữ ký Sales tự gắn theo cấu hình cá nhân\s*/i, '');
  headLine.append(strongEl, doc.createTextNode(rest ? ` ${rest}` : ''));
  containerEl.appendChild(headLine);

  if (cleanHtml) {
    let rendered = cleanHtml;
    const imgs = Array.isArray(signatureImages) ? signatureImages : [];
    for (const img of imgs) {
      if (img?.cid && img?.previewUrl && rendered.includes(`cid:${img.cid}`)) {
        rendered = rendered.split(`cid:${img.cid}`).join(img.previewUrl);
      }
      if (img?.previewUrl && !isPreviewSigImgReferenced(rendered, img)) {
        rendered += `<div style="margin-top:6px;"><img src="${img.previewUrl}" alt="${String(img.alt || 'Logo').replace(/["<>]/g, '')}" style="max-width:200px;height:auto;display:block;"></div>`;
      }
    }
    const previewBox = doc.createElement('div');
    previewBox.className = 'ops-sig-preview-frame ops-emv9-sig-preview';
    previewBox.setAttribute('data-sales-sig-preview', 'true');
    previewBox.innerHTML = rendered;
    containerEl.appendChild(previewBox);
  }
}

function ensureQuickV9CssForEmail(doc) {
  const head = doc?.head;
  if (!head) return;
  if (head.querySelector('link[data-tt-ops-css="ops-quick-v9"]') || head.querySelector('link[href="./assets/ops-quick-v9.css"]')) {
    return;
  }
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = './assets/ops-quick-v9.css';
  link.setAttribute('data-tt-ops-css', 'ops-quick-v9');
  head.appendChild(link);
}

const MANDATORY_CC = [
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
];

// v6.8.20 (#9): strip EVERY repeated "[GẤP] " prefix before re-attaching exactly one
const URGENT_PREFIX_RE = /^(?:\[GẤP\]\s*)+/u;
const LEGACY_URGENT_PREFIX_RE = /^\[URGENT\]\s*\|?\s*/i;

export function applyUrgentToSubject(subject, urgent) {
  const base = String(subject ?? '').trim().replace(LEGACY_URGENT_PREFIX_RE, '').replace(URGENT_PREFIX_RE, '').trim();
  return urgent === true ? `[GẤP] ${base}` : base;
}

const STATUS_LABELS = {
  draft_unsent: 'Chưa gửi',
  pilot_simulated_sent: 'Đã mô phỏng gửi (Pilot)',
  waiting_supplier: 'Chờ NCC',
  confirmed: 'Đã xác nhận',
  completed: 'Đã hoàn thành',
  send_error: 'Gửi lỗi · Cần gửi lại',
  cancelled: 'Đã hủy'
};

function extractNoteBlock(bodyText) {
  const text = String(bodyText || '');
  const idx = text.indexOf('#Note');
  if (idx < 0) return '';
  const after = text.slice(idx + 5);
  const stopIdx = after.indexOf('\n\n');
  const noteBody = (stopIdx >= 0 ? after.slice(0, stopIdx) : after).trim();
  return noteBody;
}

function parseExtraCc(raw, primaryTo = '') {
  const toNorm = String(primaryTo || '').trim().toLowerCase();
  const seen = new Set();
  const out = [];
  const parts = Array.isArray(raw)
    ? raw.flatMap((x) => String(x || '').split(/[;,\s]+/))
    : String(raw || '').split(/[;,\s]+/);
  for (const part of parts) {
    const clean = part.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) continue;
    if (toNorm && clean === toNorm) continue;
    if (MANDATORY_CC.includes(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function extractBodyBulletValue(bodyText, prefixRe) {
  const lines = String(bodyText || '').split(/\r?\n/);
  for (const line of lines) {
    const m = prefixRe.exec(line.trim());
    if (m && m[1]) return m[1].trim();
  }
  return '';
}

const ACCOUNTING_NOTE_PREVIEW_LINE_RE = /^\s*(?:[-*•]\s*)?(?:ghi\s*ch[uú]\s*(?:cho\s*)?k[eế]\s*to[aá]n|accounting\s*note|accountingNote|hasAccountingNote)\s*[:：\-]?/iu;
const CUSTOMER_EMAIL_FORBIDDEN_LINE_RE = /^\s*(?:[-*•]\s*)?(?:ghi\s*ch[uú]\s*(?:cho\s*)?k[eế]\s*to[aá]n|ghi\s*ch[uú]\s*n[oộ]i\s*b[oộ]|accounting\s*note|accountingNote|hasAccountingNote|internalNote|supplierNote|(?:đơn\s*)?gi[aá]\s*net|t[oổ]ng\s*net|gi[aá]\s*v[oố]n|l[oợ]i\s*nhu[aậ]n|phi[eế]u\s*chi|chi\s*ncc|t[oổ]ng\s*ph[aả]i\s*chi|c[oò]n\s*ph[aả]i\s*chi|đ[aã]\s*chi|email\s*ncc|email\s*đ[aặ]t\s*ph[oò]ng|voucher\s*ncc|hoa\s*h[oồ]ng\s*cho\s*đo[aà]n|net\s*kh[aá]ch\s*s[aạ]n)\s*[:：\-]?/iu;

export function stripAccountingNoteFromEmailPreview(rawText, leakedNote = '') {
  let out = String(rawText ?? '');
  if (!out) return '';
  const needle = String(leakedNote || '').trim();
  if (needle && needle.length >= 3) {
    out = out.split(needle).join('');
  }
  return out
    .split(/\r?\n/)
    .filter((ln) => !ACCOUNTING_NOTE_PREVIEW_LINE_RE.test(ln))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sanitizeCustomerEmailText(rawText, leakedNeedles = []) {
  let out = String(rawText ?? '');
  if (!out) return '';
  for (const rawNeedle of (Array.isArray(leakedNeedles) ? leakedNeedles : [leakedNeedles])) {
    const needle = String(rawNeedle || '').trim();
    if (needle && needle.length >= 3) {
      out = out.split(needle).join('');
    }
  }
  return out
    .split(/\r?\n/)
    .filter((ln) => !ACCOUNTING_NOTE_PREVIEW_LINE_RE.test(ln) && !CUSTOMER_EMAIL_FORBIDDEN_LINE_RE.test(ln))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parsePosMoneyClient(raw) {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'string' && raw.trim() === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function formatIsoDateVn(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || '').trim());
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function diffIsoNightsClient(checkIn, checkOut) {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(checkIn || '').trim());
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(checkOut || '').trim());
  if (!a || !b) return 0;
  const msA = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const msB = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  if (msB <= msA) return 0;
  return Math.round((msB - msA) / 86400000);
}

function formatBedLabelForCustomer(rl = {}) {
  if (Array.isArray(rl.bedConfigs) && rl.bedConfigs.length > 0) {
    const parts = rl.bedConfigs
      .filter((c) => c && typeof c === 'object')
      .map((c) => {
        const q = Math.max(1, Math.floor(Number(c.qty ?? c.rooms ?? 1) || 1));
        const rawBt = String(c.bedType || c.bedPreference || '').trim().toLowerCase();
        const bt = rawBt === 'twin' ? 'Twin' : (rawBt === 'double' ? 'Double' : (String(c.bedType || '').trim() || 'Double'));
        const hasEb = c.extraBed === true || Number(c.extraBedCount || 0) > 0;
        if (rl.bedConfigs.length === 1) {
          return `${bt}${hasEb ? ' · +1 giường phụ' : ''}`;
        }
        return `${q} ${bt}${hasEb ? ' (có giường phụ)' : ''}`;
      });
    if (parts.length) return parts.join(' + ');
  }
  const rawBt = String(rl.bedType || rl.bedPreference || '').trim().toLowerCase();
  let bt = '';
  if (rawBt === 'twin' || rawBt === '2 giuong' || rawBt === '2 giường') bt = 'Twin';
  else if (rawBt === 'double' || rawBt === 'dbl' || rawBt === '1 giuong' || rawBt === '1 giường' || rawBt === 'king' || rawBt === 'queen') bt = 'Double';
  else if (rl.bedType) bt = String(rl.bedType).trim();
  const ebQty = (rl.hasExtraBed === true || rl.extraBed === true || Number(rl.extraBedQty || 0) > 0)
    ? Math.max(1, Math.floor(Number(rl.extraBedQty) || 1))
    : 0;
  if (bt && ebQty > 0) return `${bt} · +${ebQty} giường phụ`;
  if (bt) return bt;
  if (ebQty > 0) return `+${ebQty} giường phụ`;
  return '';
}

function formatPaxForCustomer(item = {}) {
  const adults = Math.max(0, Math.floor(Number(item.adults) || 0));
  const children = Math.max(0, Math.floor(Number(item.children) || 0));
  const infants = Math.max(0, Math.floor(Number(item.infants) || 0));
  const parts = [];
  if (adults > 0) parts.push(`${adults} người lớn`);
  if (children > 0) {
    const childAgesFmt = formatChildAgesForEmail(item.childAgesText ?? item.childAges ?? '')
      || String(item.childAgesRaw || '').trim();
    parts.push(childAgesFmt ? `${children} trẻ em (${childAgesFmt})` : `${children} trẻ em`);
  }
  if (infants > 0) parts.push(`${infants} em bé`);
  return parts.join(', ');
}

function getCustomerServiceTypeLabel(serviceType) {
  const key = String(serviceType || 'hotel').trim().toLowerCase();
  const map = {
    hotel: 'Khách sạn',
    voucher: 'Voucher',
    car: 'Xe đưa đón',
    ticket: 'Vé tham quan',
    restaurant: 'Nhà hàng',
    flight: 'Vé máy bay',
    ticket_series: 'Series vé',
    landtour: 'Tour / Landtour',
    tour_guide: 'Hướng dẫn viên',
    water: 'Nước uống',
    mc: 'MC',
    team_building: 'Team Building',
    gala_dinner: 'Gala Dinner',
    surcharge: 'Phụ thu',
    other: 'Dịch vụ'
  };
  return map[key] || 'Dịch vụ';
}

function computeCustomerItemPricing(item = {}) {
  const serviceType = String(item.serviceType || 'hotel').trim().toLowerCase();
  const isHotel = serviceType === 'hotel';
  const checkIn = String(item.checkIn || '').slice(0, 10);
  const checkOut = String(item.checkOut || '').slice(0, 10);
  const nights = Math.max(1, Number(item.nights) || diffIsoNightsClient(checkIn, checkOut) || 1);
  const rawRoomLines = Array.isArray(item.roomLines) ? item.roomLines : [];
  const rawSurcharges = Array.isArray(item.surcharges) ? item.surcharges : [];

  const roomRows = [];
  let roomSum = 0;
  let hasRoomSell = false;
  for (const rl of rawRoomLines) {
    if (!rl || typeof rl !== 'object') continue;
    const roomName = String(rl.roomName || rl.label || item.roomSummary || 'Hạng phòng tiêu chuẩn').trim();
    const qty = Math.max(1, Math.floor(Number(rl.qty ?? rl.rooms ?? 1) || 1));
    const lineNights = isHotel
      ? Math.max(1, Number(rl.nights) || diffIsoNightsClient(rl.checkIn || checkIn, rl.checkOut || checkOut) || nights)
      : Math.max(1, Number(rl.nights ?? rl.days ?? 1) || 1);
    const bedLabel = formatBedLabelForCustomer(rl);
    const unitSell = parsePosMoneyClient(
      rl.sellPricePerNight ?? rl.unitSell ?? rl.unitSelling ?? rl.sellingPrice ?? rl.sellPrice
    );
    const explicitLineTotal = parsePosMoneyClient(rl.totalSellVnd ?? rl.lineSellTotal ?? rl.sellTotal);
    const lineTotal = unitSell > 0 ? Math.round(unitSell * qty * lineNights) : explicitLineTotal;
    if (lineTotal > 0) {
      hasRoomSell = true;
      roomSum += lineTotal;
    }
    roomRows.push({ roomName, qty, nights: lineNights, bedLabel, unitSell, lineTotal });
  }

  const surchargeRows = [];
  let surchargeSum = 0;
  for (const sc of rawSurcharges) {
    if (!sc || typeof sc !== 'object') continue;
    const label = String(sc.label || sc.type || 'Phụ thu').trim();
    const qty = Math.max(1, Math.floor(Number(sc.qty ?? 1) || 1));
    const scNights = Math.max(1, Math.floor(Number(sc.nights ?? sc.days ?? 1) || 1));
    const unitLabel = String(sc.unitLabel || 'đêm').trim();
    const unitSell = parsePosMoneyClient(
      sc.unitSell ?? sc.unitSelling ?? sc.sellingPrice ?? sc.sellPrice ?? sc.unitPrice
    );
    const explicitScTotal = parsePosMoneyClient(sc.totalSellVnd ?? sc.lineSellTotal ?? sc.sellTotal);
    const scTotal = unitSell > 0 ? Math.round(unitSell * qty * scNights) : explicitScTotal;
    if (scTotal > 0) {
      surchargeSum += scTotal;
      surchargeRows.push({ label, qty, nights: scNights, unitLabel, unitSell, scTotal });
    }
  }

  const totalRooms = isHotel
    ? (roomRows.length
      ? roomRows.reduce((s, r) => s + r.qty, 0)
      : Math.max(0, Math.floor(Number(item.roomsCount) || 0)))
    : 0;

  let itemTotal = 0;
  let itemUnitSellPerNight = 0;
  if (hasRoomSell || surchargeSum > 0) {
    itemTotal = roomSum + surchargeSum;
  } else {
    const itemPerNight = parsePosMoneyClient(item.sellPricePerNight);
    if (itemPerNight > 0) {
      itemUnitSellPerNight = itemPerNight;
      itemTotal = Math.round(itemPerNight * Math.max(1, totalRooms || 1) * nights);
    } else {
      itemTotal = parsePosMoneyClient(
        item.totalSellVnd
          ?? item.lineSellTotal
          ?? item.sellTotal
          ?? item.sellingAmount
          ?? item.sellAmount
          ?? item.unitSell
          ?? item.unitSelling
          ?? item.sellingPrice
          ?? item.sellPrice
      );
    }
  }

  return {
    serviceType,
    isHotel,
    supplierName: String(item.supplierName || item.title || '').trim(),
    checkIn,
    checkOut,
    serviceDate: String(item.serviceDate || item.flightDate || '').slice(0, 10),
    nights,
    totalRooms,
    roomRows,
    surchargeRows,
    roomSum,
    surchargeSum,
    itemUnitSellPerNight,
    itemTotal
  };
}

export function buildCustomerEmailContent({ order = {}, items = [], leakedNotes = [] } = {}) {
  const safeOrder = stripAccountingNoteObject(order && typeof order === 'object' ? order : {});
  const orderCode = String(safeOrder.orderCode || '').trim().toUpperCase();
  const rawList = Array.isArray(items) && items.length
    ? items
    : (Array.isArray(safeOrder.items) ? safeOrder.items : []);

  const supplierEmailsToScrub = [];
  const activeItems = [];
  for (const it of rawList) {
    if (!it || typeof it !== 'object' || it.isDeleted === true) continue;
    if (it.verifiedSupplierEmail) supplierEmailsToScrub.push(String(it.verifiedSupplierEmail));
    if (it.bookingEmailOverride) supplierEmailsToScrub.push(String(it.bookingEmailOverride));
    if (Array.isArray(it.bookingCcOverride)) supplierEmailsToScrub.push(...it.bookingCcOverride.map(String));
    if (Array.isArray(it.supplierCc)) supplierEmailsToScrub.push(...it.supplierCc.map(String));
    const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
    const svType = String(it.serviceType || 'hotel').trim().toLowerCase();
    if (st === 'cancelled' || st === 'deleted' || svType === 'group_commission') continue;
    activeItems.push(it);
  }

  const scrubNeedles = [
    order?.accountingNote,
    order?.internalNote,
    order?.supplierNote,
    ...supplierEmailsToScrub,
    ...(Array.isArray(leakedNotes) ? leakedNotes : [leakedNotes])
  ].filter((x) => typeof x === 'string' && x.trim().length >= 3);

  const computedItems = activeItems.map((it) => ({
    raw: it,
    calc: computeCustomerItemPricing(it)
  }));

  const primaryServiceName = String(
    computedItems[0]?.calc?.supplierName
      || safeOrder.primaryServiceName
      || ''
  ).trim();
  const subjectServicePart = computedItems.length > 1
    ? `${primaryServiceName || 'Nhiều dịch vụ'} (+${computedItems.length - 1} dịch vụ)`
    : primaryServiceName;
  const subjectRaw = ['TIMES TRAVEL', orderCode, subjectServicePart].filter(Boolean).join(' | ');

  const rawGuestName = String(safeOrder.guestRepName || '').trim();
  const hasNamedGuest = Boolean(rawGuestName && !/^chờ bổ sung$/i.test(rawGuestName));

  const itemsSellSum = computedItems.reduce((sum, entry) => sum + entry.calc.itemTotal, 0);
  const headerTotalRec = parsePosMoneyClient(safeOrder.totalReceivable);
  const resolvedTotalReceivable = headerTotalRec > 0
    ? headerTotalRec
    : (itemsSellSum > 0 ? itemsSellSum : null);
  const isPendingPrice = !(resolvedTotalReceivable > 0);
  const actualReceived = Math.max(0, Math.round(Number(safeOrder.actualReceived) || 0));
  const customerRefundPaid = Math.max(0, Math.round(Number(safeOrder.customerRefundPaid) || 0));
  const netReceived = Math.max(0, actualReceived - customerRefundPaid);
  const remainingReceivable = isPendingPrice
    ? 0
    : Math.max(0, resolvedTotalReceivable - netReceived);

  const lines = [
    hasNamedGuest ? `Kính gửi Anh/Chị ${rawGuestName},` : 'Kính gửi Quý khách,',
    '',
    hasNamedGuest
      ? 'Times Travel gửi Anh/Chị thông tin đơn dịch vụ như sau:'
      : 'Times Travel gửi Quý khách thông tin đơn dịch vụ như sau:',
    '',
    '1. THÔNG TIN DỊCH VỤ',
    `Mã đơn: ${orderCode}`
  ];

  const appendServiceDetails = (entry, index, isMulti) => {
    const it = entry.raw;
    const c = entry.calc;
    const name = c.supplierName || (c.isHotel ? 'Khách sạn' : 'Dịch vụ');
    if (isMulti) {
      lines.push('');
      lines.push(`Dịch vụ ${index + 1}: ${name}`);
    } else {
      lines.push(`${getCustomerServiceTypeLabel(c.serviceType)}: ${name}`);
    }

    const ciIso = c.checkIn || (!isMulti ? String(safeOrder.checkIn || '').slice(0, 10) : '');
    const coIso = c.checkOut || (!isMulti ? String(safeOrder.checkOut || '').slice(0, 10) : '');
    const ciFmt = formatIsoDateVn(ciIso);
    const coFmt = formatIsoDateVn(coIso);

    if (c.isHotel) {
      const effectiveNights = Math.max(1, Number(it.nights) || diffIsoNightsClient(ciIso, coIso) || c.nights || 1);
      if (ciFmt) lines.push(`Nhận phòng: ${ciFmt}`);
      if (coFmt) lines.push(`Trả phòng: ${coFmt} (${effectiveNights} đêm)`);
      else if (effectiveNights > 0) lines.push(`Số đêm: ${effectiveNights} đêm`);

      if (c.roomRows.length === 1) {
        const r = c.roomRows[0];
        lines.push(`Hạng phòng: ${r.roomName}`);
        lines.push(`Số phòng: ${r.qty} phòng${r.bedLabel ? ` · ${r.bedLabel}` : ''}`);
      } else if (c.roomRows.length > 1) {
        const summaryDesc = c.roomRows
          .map((r) => `${r.roomName} (${r.qty} phòng${r.bedLabel ? ` · ${r.bedLabel}` : ''})`)
          .join('; ');
        lines.push(`Hạng phòng: ${summaryDesc}`);
        lines.push(`Số phòng: ${c.totalRooms} phòng`);
      } else {
        const fallbackRoom = String(it.roomSummary || safeOrder.roomSummary || '').trim();
        if (fallbackRoom) lines.push(`Hạng phòng: ${fallbackRoom}`);
        if (c.totalRooms > 0) lines.push(`Số phòng: ${c.totalRooms} phòng`);
      }
    } else {
      const useDateFmt = formatIsoDateVn(c.serviceDate) || ciFmt;
      if (ciFmt && coFmt && coFmt !== ciFmt) {
        lines.push(`Ngày sử dụng: ${ciFmt} - ${coFmt}`);
      } else if (useDateFmt) {
        lines.push(`Ngày sử dụng: ${useDateFmt}`);
      }
      const desc = String(it.roomSummary || it.routeLabel || it.description || it.catalogProductName || '').trim();
      if (desc && desc !== name) lines.push(`Chi tiết: ${desc}`);
      const qty = Math.max(0, Math.floor(Number(it.ticketQty ?? it.quantity ?? it.qty ?? 0) || 0));
      if (qty > 0) {
        const defaultUnit = (c.serviceType === 'ticket' || c.serviceType === 'flight' || c.serviceType === 'ticket_series')
          ? 'vé'
          : (c.serviceType === 'car' ? 'xe' : (c.serviceType === 'voucher' ? 'voucher' : 'đơn vị'));
        const unitLabel = String(it.unitLabel || defaultUnit).trim();
        lines.push(`Số lượng: ${qty} ${unitLabel}`);
      }
    }

    const paxStr = formatPaxForCustomer(it);
    if (paxStr) lines.push(`Số khách: ${paxStr}`);
  };

  if (computedItems.length > 0) {
    const isMulti = computedItems.length > 1;
    computedItems.forEach((entry, idx) => appendServiceDetails(entry, idx, isMulti));
  } else {
    if (primaryServiceName) lines.push(`Dịch vụ: ${primaryServiceName}`);
    const ciFmt = formatIsoDateVn(safeOrder.checkIn);
    const coFmt = formatIsoDateVn(safeOrder.checkOut);
    const fallbackNights = diffIsoNightsClient(safeOrder.checkIn, safeOrder.checkOut);
    if (ciFmt) lines.push(`Nhận phòng: ${ciFmt}`);
    if (coFmt) lines.push(`Trả phòng: ${coFmt}${fallbackNights > 0 ? ` (${fallbackNights} đêm)` : ''}`);
    if (safeOrder.roomSummary) lines.push(`Hạng phòng: ${String(safeOrder.roomSummary).trim()}`);
  }

  lines.push('', '2. CHI PHÍ');

  if (isPendingPrice) {
    lines.push('TỔNG TIỀN ĐƠN: (Chưa có giá bán — vui lòng cập nhật giá bán trước khi gửi khách)');
  } else if (computedItems.length <= 1) {
    const only = computedItems[0]?.calc || null;
    if (only && only.isHotel) {
      if (only.roomRows.length === 1 && only.roomRows[0].unitSell > 0) {
        const r = only.roomRows[0];
        lines.push(`Đơn giá bán: ${formatVndDot(r.unitSell)}/phòng/đêm`);
        lines.push(`Thành tiền: ${formatVndDot(r.unitSell)} × ${r.qty} phòng × ${r.nights} đêm = ${formatVndDot(r.lineTotal)}`);
      } else if (only.roomRows.length > 1 && only.roomSum > 0) {
        for (const r of only.roomRows) {
          if (r.unitSell > 0) {
            lines.push(`${r.roomName}: ${formatVndDot(r.unitSell)} × ${r.qty} phòng × ${r.nights} đêm = ${formatVndDot(r.lineTotal)}`);
          } else if (r.lineTotal > 0) {
            lines.push(`${r.roomName}: ${formatVndDot(r.lineTotal)}`);
          }
        }
      } else if (only.itemUnitSellPerNight > 0) {
        const rooms = Math.max(1, only.totalRooms || 1);
        lines.push(`Đơn giá bán: ${formatVndDot(only.itemUnitSellPerNight)}/phòng/đêm`);
        lines.push(`Thành tiền: ${formatVndDot(only.itemUnitSellPerNight)} × ${rooms} phòng × ${only.nights} đêm = ${formatVndDot(only.itemTotal)}`);
      } else {
        const baseAmt = only.roomSum > 0 ? only.roomSum : (only.itemTotal > 0 ? Math.max(0, only.itemTotal - only.surchargeSum) : resolvedTotalReceivable);
        if (baseAmt > 0) lines.push(`Thành tiền: ${formatVndDot(baseAmt)}`);
      }
      for (const sc of only.surchargeRows) {
        if (sc.unitSell > 0 && (sc.qty > 1 || sc.nights > 1)) {
          lines.push(`Phụ thu (${sc.label}): ${formatVndDot(sc.unitSell)} × ${sc.qty} × ${sc.nights} ${sc.unitLabel} = ${formatVndDot(sc.scTotal)}`);
        } else {
          lines.push(`Phụ thu (${sc.label}): ${formatVndDot(sc.scTotal)}`);
        }
      }
    } else if (only) {
      const baseAmt = only.itemTotal > 0 ? Math.max(0, only.itemTotal - only.surchargeSum) : resolvedTotalReceivable;
      if (baseAmt > 0) lines.push(`Thành tiền: ${formatVndDot(baseAmt)}`);
      for (const sc of only.surchargeRows) {
        if (sc.unitSell > 0 && (sc.qty > 1 || sc.nights > 1)) {
          lines.push(`Phụ thu (${sc.label}): ${formatVndDot(sc.unitSell)} × ${sc.qty} × ${sc.nights} ${sc.unitLabel} = ${formatVndDot(sc.scTotal)}`);
        } else {
          lines.push(`Phụ thu (${sc.label}): ${formatVndDot(sc.scTotal)}`);
        }
      }
    } else {
      lines.push(`Thành tiền: ${formatVndDot(resolvedTotalReceivable)}`);
    }

    if (itemsSellSum > 0 && resolvedTotalReceivable !== itemsSellSum) {
      const diff = resolvedTotalReceivable - itemsSellSum;
      lines.push(`Điều chỉnh / Ưu đãi: ${diff < 0 ? '-' : '+'}${formatVndDot(Math.abs(diff))}`);
    }
    lines.push(`TỔNG TIỀN ĐƠN: ${formatVndDot(resolvedTotalReceivable)}`);
    if (actualReceived > 0) {
      lines.push(`Đã thu: ${formatVndDot(netReceived)}`);
      lines.push(`Còn phải thu: ${formatVndDot(remainingReceivable)}`);
    }
  } else {
    computedItems.forEach((entry, idx) => {
      const c = entry.calc;
      const label = `Dịch vụ ${idx + 1} (${c.supplierName || 'Dịch vụ'})`;
      if (c.isHotel && c.roomRows.length === 1 && c.roomRows[0].unitSell > 0) {
        const r = c.roomRows[0];
        lines.push(`${label}: ${formatVndDot(r.unitSell)} × ${r.qty} phòng × ${r.nights} đêm = ${formatVndDot(r.lineTotal)}`);
      } else if (c.isHotel && c.roomRows.length > 1 && c.roomSum > 0) {
        lines.push(`${label}: ${formatVndDot(c.roomSum)}`);
        for (const r of c.roomRows) {
          if (r.unitSell > 0) {
            lines.push(`  - ${r.roomName}: ${formatVndDot(r.unitSell)} × ${r.qty} phòng × ${r.nights} đêm = ${formatVndDot(r.lineTotal)}`);
          } else if (r.lineTotal > 0) {
            lines.push(`  - ${r.roomName}: ${formatVndDot(r.lineTotal)}`);
          }
        }
      } else if (c.itemTotal > 0) {
        const svcBase = Math.max(0, c.itemTotal - c.surchargeSum);
        if (svcBase > 0) lines.push(`${label}: ${formatVndDot(svcBase)}`);
      } else {
        lines.push(`${label}: Bao gồm trong tổng đơn`);
      }
      for (const sc of c.surchargeRows) {
        if (sc.unitSell > 0 && (sc.qty > 1 || sc.nights > 1)) {
          lines.push(`Phụ thu (${sc.label}): ${formatVndDot(sc.unitSell)} × ${sc.qty} × ${sc.nights} ${sc.unitLabel} = ${formatVndDot(sc.scTotal)}`);
        } else {
          lines.push(`Phụ thu (${sc.label}): ${formatVndDot(sc.scTotal)}`);
        }
      }
    });
    if (itemsSellSum > 0 && resolvedTotalReceivable !== itemsSellSum) {
      const diff = resolvedTotalReceivable - itemsSellSum;
      lines.push(`Điều chỉnh / Ưu đãi: ${diff < 0 ? '-' : '+'}${formatVndDot(Math.abs(diff))}`);
    }
    lines.push(`TỔNG TIỀN ĐƠN: ${formatVndDot(resolvedTotalReceivable)}`);
    if (actualReceived > 0) {
      lines.push(`Đã thu: ${formatVndDot(netReceived)}`);
      lines.push(`Còn phải thu: ${formatVndDot(remainingReceivable)}`);
    }
  }

  lines.push(
    '',
    'Quý khách vui lòng kiểm tra thông tin và phản hồi nếu cần điều chỉnh.',
    'Trân trọng cảm ơn!',
    'Times Travel'
  );

  return {
    subject: sanitizeCustomerEmailText(subjectRaw, scrubNeedles),
    bodyText: sanitizeCustomerEmailText(lines.join('\n'), scrubNeedles),
    totalReceivable: resolvedTotalReceivable,
    isPendingPrice,
    actualReceived,
    netReceived,
    remainingReceivable,
    activeItemsCount: computedItems.length
  };
}

function stripAccountingNoteObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const clone = { ...obj };
  delete clone.accountingNote;
  delete clone.hasAccountingNote;
  delete clone.accounting_note;
  delete clone.has_accounting_note;
  return clone;
}

function buildFallbackBodyIfMissing(preview, orderCode) {
  const leakedNote = String(preview?.order?.accountingNote || preview?.accountingNote || '').trim();
  const existing = stripAccountingNoteFromEmailPreview(String(preview?.bodyText || ''), leakedNote);
  if (existing.trim()) return existing;
  const item = preview?.item || {};
  const guestName = String(preview?.guestRepName || preview?.order?.guestRepName || 'KHÁCH ĐẠI DIỆN').trim();
  const supplierName = String(item.supplierName || preview?.supplierName || 'KHÁCH SẠN').trim();
  const roomLines = Array.isArray(item.roomLines) && item.roomLines.length
    ? item.roomLines
    : [{ roomName: item.roomSummary || 'Theo yêu cầu', qty: item.roomsCount || 1 }];
  const roomDesc = roomLines.map((r) => {
    const details = [`${Math.max(1, Number(r.qty) || 1)} phòng`];
    const bt = String(r.bedType || '').toLowerCase();
    if (bt === 'twin') details.push('giường Twin');
    else if (bt === 'double') details.push('giường Double');
    const eb = (r.hasExtraBed === true || Number(r.extraBedQty || 0) > 0)
      ? Math.max(1, Math.floor(Number(r.extraBedQty) || 1))
      : 0;
    if (eb > 0) details.push(`+${eb} giường phụ`);
    return `${r.roomName || r.label || 'Hạng phòng'} (${details.join(' · ')})`;
  }).join('; ');
  const totalRooms = roomLines.reduce((s, r) => s + Math.max(1, Number(r.qty) || 1), 0);
  const nights = Math.max(1, Number(item.nights) || 1);
  const adults = Math.max(0, Number(item.adults) || 0);
  const children = Math.max(0, Number(item.children) || 0);
  const infants = Math.max(0, Number(item.infants) || 0);
  const totalPax = adults + children + infants;
  const paxText = totalPax > 0
    ? `${totalPax} (${[adults ? `${adults} NL` : '', children ? `${children} TE` : '', infants ? `${infants} EB` : ''].filter(Boolean).join(', ')})`
    : 'Theo danh sách';
  const childAgesFmt = children > 0 ? formatChildAgesForEmail(item.childAgesText ?? item.childAges ?? '') : '';
  const lines = [
    'Dear Team,',
    '',
    'Times Travel gửi booking như sau:',
    `- Mã nội bộ: ${orderCode}`,
    `- Tên khách sạn / dịch vụ: ${supplierName}`,
    `- Tên khách: ${guestName}`,
    `- Hạng phòng / dịch vụ: ${roomDesc}`,
    `- Số lượng phòng: ${totalRooms} · Số đêm: ${nights} · Số lượng khách: ${paxText}`
  ];
  if (childAgesFmt) lines.push(`- Tuổi trẻ em: ${childAgesFmt}`);
  lines.push('', 'Nhờ khách sạn kiểm tra và xác nhận sớm!', 'Trân trọng.');
  return lines.join('\n');
}

export function renderOpsEmailPreviewView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
  ensureQuickV9CssForEmail(doc);
  hostEl.innerHTML = '';

  const orderCode = String(params.orderCode || '').trim();
  let currentItemId = String(params.itemId || '').trim();
  let orderItems = Array.isArray(params.items)
    ? params.items.filter((it) => it && typeof it === 'object' && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
    : [];
  const isThreadMode = params.mode === 'thread';
  // v6.8.20 (#9): urgent state isolated per orderCode::itemId (never shared across suppliers of one order)
  const urgentByItemId = Object.create(null);
  const urgentKey = (id) => `${orderCode}::${String(id || '').trim()}`;
  const isUrgentItem = (id) => urgentByItemId[urgentKey(id)] === true;
  const showQuickOrderQr = params.fromQuickOrder === true || params.allowOverRemainingQr === true;
  {
    const seedId = String(params.itemId || '').trim()
      || String((orderItems[0] && (orderItems[0].itemId || orderItems[0].id)) || '').trim();
    if (params.urgent === true && seedId) urgentByItemId[urgentKey(seedId)] = true;
  }
  let customNote = String(params.customNote || '');
  let destroyed = false;
  let loadSeq = 0;

  const actor = ctx?.actor || ctx?.bootstrap?.actor || {};
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const preferredStorageKey = actorEmail
    ? `tt_ops_preferred_mailbox_${actorEmail}`
    : 'tt_ops_preferred_mailbox_default';
  const win = ctx?.window || doc.defaultView || globalThis.window;
  const readCachedPreferredMailbox = () => {
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.getItem !== 'function') return '';
      return String(storage.getItem(preferredStorageKey) || '').trim().toLowerCase();
    } catch (_) {
      return '';
    }
  };
  const writeCachedPreferredMailbox = (addr) => {
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return;
      if (addr) storage.setItem(preferredStorageKey, addr);
    } catch (_) {
      // Ignore storage quota or private-mode restrictions
    }
  };
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );
  const isCtvSession = Boolean(
    actor.isCtv === true
    || String(actor.staffRole || actor.role || '').toLowerCase() === 'ctv'
    || String(actor.pilotPersonaActive || '').toLowerCase() === 'ctv'
  );
  let activeEmailTab = params.initialTab === 'customer' ? 'customer' : 'supplier';
  let currentEmailPurpose = '';

  const wrap = doc.createElement('div');
  wrap.className = 'ops-narrow-wrap ops-qv9-shell';

  const loading = doc.createElement('div');
  loading.className = 'ops-loading-box';
  loading.textContent = 'Đang tạo bản xem trước email booking...';
  wrap.appendChild(loading);
  hostEl.appendChild(wrap);

  function goBack() {
    if (orderCode) ctx.onOpenOrderDetail(orderCode);
    else ctx.navigate('orders');
  }

  function updateItemStatusLocal(targetId, nextStatus) {
    if (!targetId || !nextStatus) return;
    for (const it of orderItems) {
      const id = String(it.itemId || it.id || '').trim();
      if (id === targetId) {
        it.itemStatus = nextStatus;
        it.status = nextStatus;
      }
    }
  }

  function buildSupplierSwitcherBar(activeId) {
    if (!Array.isArray(orderItems) || orderItems.length < 2) return null;
    const bar = doc.createElement('div');
    bar.className = 'ops-inline-panel';
    bar.setAttribute('data-email-supplier-switcher', 'true');
    bar.style.marginBottom = '12px';
    bar.style.padding = '10px 12px';

    const lbl = doc.createElement('div');
    lbl.className = 'ops-meta-label';
    lbl.style.marginBottom = '8px';
    lbl.textContent = `Chuyển nhanh nhà cung cấp trong đơn (${orderItems.length} dịch vụ · bấm Gửi email chỉ gửi đúng thư đang xem)`;

    const tabs = doc.createElement('div');
    tabs.style.display = 'flex';
    tabs.style.flexWrap = 'wrap';
    tabs.style.gap = '6px';

    for (let i = 0; i < orderItems.length; i++) {
      const it = orderItems[i];
      const itId = String(it.itemId || it.id || '').trim();
      if (!itId) continue;
      const isActive = itId === activeId;
      const stKey = String(it.itemStatus || it.status || 'draft_unsent').toLowerCase();
      const stLabel = STATUS_LABELS[stKey] || 'Chưa gửi';
      const supTitle = String(it.supplierName || it.title || `Dịch vụ #${i + 1}`).trim();

      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `ops-btn ops-btn-sm ${isActive ? 'ops-btn-primary' : 'ops-btn-outline'}`;
      btn.setAttribute('data-switch-item-id', itId);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.textContent = `${i + 1}. ${supTitle} · ${stLabel}`;
      btn.addEventListener('click', () => {
        if (currentItemId === itId) return;
        currentItemId = itId;
        customNote = String(it.supplierNote || '');
        loadAndRender();
      });
      tabs.appendChild(btn);
    }

    bar.append(lbl, tabs);
    return bar;
  }

  async function loadAndRender() {
    const mySeq = ++loadSeq;
    let itemId = currentItemId || String(orderItems[0]?.itemId || orderItems[0]?.id || '').trim();
    currentItemId = itemId;

    if (!orderCode) {
      wrap.innerHTML = '';
      const err = doc.createElement('div');
      err.className = 'ops-alert ops-alert-red';
      err.textContent = 'Thiếu mã đơn hoặc mã dịch vụ để xem trước email.';
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Quay lại';
      backBtn.addEventListener('click', goBack);
      wrap.append(err, backBtn);
      return;
    }

    try {
      let detailRes = null;
      if (!itemId && typeof ctx.client?.getOrderDetail === 'function') {
        detailRes = await ctx.client.getOrderDetail(orderCode).catch(() => null);
        if (destroyed || mySeq !== loadSeq) return;
        const fetchedCode = String(detailRes?.order?.orderCode || detailRes?.orderCode || '').trim().toUpperCase();
        if (fetchedCode && fetchedCode !== orderCode.toUpperCase()) {
          detailRes = null;
        }
        const preItems = Array.isArray(detailRes?.items)
          ? detailRes.items
          : (Array.isArray(detailRes?.order?.items) ? detailRes.order.items : []);
        const activePre = preItems.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled');
        if (activePre.length > 0) {
          orderItems = activePre;
          itemId = String(activePre[0]?.itemId || activePre[0]?.id || '').trim();
          currentItemId = itemId;
        }
      }

      if (!itemId) {
        wrap.innerHTML = '';
        const err = doc.createElement('div');
        err.className = 'ops-alert ops-alert-red';
        err.textContent = 'Thiếu mã đơn hoặc mã dịch vụ để xem trước email.';
        const backBtn = doc.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'ops-btn ops-btn-outline';
        backBtn.textContent = 'Quay lại';
        backBtn.addEventListener('click', goBack);
        wrap.append(err, backBtn);
        return;
      }

      const shouldFetchDetailNow = !detailRes && typeof ctx.client?.getOrderDetail === 'function';
      const [previewRes, threadRes, fetchedDetailRes] = await Promise.all([
        ctx.client.previewBookingEmail({ orderCode, itemId, urgent: isUrgentItem(itemId), customNote }),
        isThreadMode ? ctx.client.getEmailThread(orderCode, itemId).catch(() => null) : Promise.resolve(null),
        shouldFetchDetailNow ? ctx.client.getOrderDetail(orderCode).catch(() => null) : Promise.resolve(null)
      ]);
      if (destroyed || mySeq !== loadSeq) return;

      if (fetchedDetailRes) {
        const fetchedCode = String(fetchedDetailRes?.order?.orderCode || fetchedDetailRes?.orderCode || '').trim().toUpperCase();
        if (!fetchedCode || fetchedCode === orderCode.toUpperCase()) {
          detailRes = fetchedDetailRes;
        }
      }

      if (detailRes) {
        const fetchedItems = Array.isArray(detailRes?.items)
          ? detailRes.items
          : (Array.isArray(detailRes?.order?.items) ? detailRes.order.items : []);
        const activeFetched = fetchedItems.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled');
        if (activeFetched.length > 0) {
          orderItems = activeFetched;
        }
      }

      const leakedAccountingNote = String(
        detailRes?.order?.accountingNote || params?.order?.accountingNote || previewRes?.preview?.order?.accountingNote || previewRes?.order?.accountingNote || ''
      ).trim();
      const rawPreviewObj = previewRes?.preview || previewRes || {};
      const preview = stripAccountingNoteObject({
        ...rawPreviewObj,
        ...(rawPreviewObj.order ? { order: stripAccountingNoteObject(rawPreviewObj.order) } : {}),
        ...(rawPreviewObj.subject ? { subject: stripAccountingNoteFromEmailPreview(rawPreviewObj.subject, leakedAccountingNote) } : {}),
        ...(rawPreviewObj.bodyText ? { bodyText: stripAccountingNoteFromEmailPreview(rawPreviewObj.bodyText, leakedAccountingNote) } : {})
      });
      const itemStatus = String(preview.itemStatus || params.itemStatus || 'draft_unsent').toLowerCase();
      const gmailSendMode = String(
        preview.gmailSendMode || ctx.bootstrap?.config?.gmailSendMode || 'preview_only'
      ).toLowerCase();
      const mailboxes = Array.isArray(preview.senderMailboxes)
        ? preview.senderMailboxes
        : (Array.isArray(ctx.bootstrap?.allowedMailboxes) ? ctx.bootstrap.allowedMailboxes : []);
      const templateApproved = preview.templateApproved !== false;
      const supplierCode = String(preview.supplierCode || params.supplierCode || '').trim().toUpperCase();
      const dataEnv = String(preview.dataEnv || ctx.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase();
      const isPilotEnv = dataEnv !== 'live';
      const isInitialPilotSim = isPilotEnv && (
        itemStatus === 'pilot_simulated_sent'
        || preview.pilotSimulated === true
        || String(preview.deliveryMode || '').toUpperCase() === 'PILOT_SIMULATED'
      );
      const statusText = isInitialPilotSim
        ? STATUS_LABELS.pilot_simulated_sent
        : (STATUS_LABELS[itemStatus] || 'Chưa gửi');
      const initialTo = String(preview.to || '').trim().toLowerCase();
      const serverCc = Array.isArray(preview.cc) ? preview.cc : MANDATORY_CC;
      const initialSupplierCc = parseExtraCc(
        Array.isArray(preview.supplierCc)
          ? preview.supplierCc
          : serverCc.filter((e) => !MANDATORY_CC.includes(String(e).toLowerCase())),
        initialTo
      );
      let cachedLastRecipient = preview.lastSenderRecipient || null;

      wrap.innerHTML = '';

      // Header matching v9-05..06 + Img 02
      const head = doc.createElement('div');
      head.style.marginBottom = '14px';
      const eyebrow = doc.createElement('p');
      eyebrow.className = 'ops-eyebrow';
      eyebrow.textContent = isThreadMode ? '02 / CHUỖI EMAIL' : '02 / XEM TRƯỚC';
      const title = doc.createElement('h1');
      title.className = 'ops-page-title ops-qv9-title';
      title.textContent = isThreadMode ? 'Xem & phản hồi email booking' : 'Xem trước email';
      const sub = doc.createElement('p');
      sub.className = 'ops-page-sub ops-emv9-banner';
      sub.setAttribute('data-email-status-label', statusText);
      sub.textContent = `${orderCode} · ${statusText}`;
      head.append(eyebrow, title, sub);

      // 2-Tab Bar (v9-05..06: Gửi NCC | Gửi khách)
      const emailTabsBar = doc.createElement('div');
      emailTabsBar.className = 'ops-qv9-tabs is-two-tabs';
      emailTabsBar.setAttribute('role', 'tablist');
      emailTabsBar.setAttribute('data-email-tabs', 'true');

      const tabSupplierBtn = doc.createElement('button');
      tabSupplierBtn.type = 'button';
      tabSupplierBtn.className = 'ops-qv9-tab';
      tabSupplierBtn.setAttribute('role', 'tab');
      tabSupplierBtn.setAttribute('data-email-tab', 'supplier');
      tabSupplierBtn.textContent = 'Gửi NCC';

      const tabCustomerBtn = doc.createElement('button');
      tabCustomerBtn.type = 'button';
      tabCustomerBtn.className = 'ops-qv9-tab';
      tabCustomerBtn.setAttribute('role', 'tab');
      tabCustomerBtn.setAttribute('data-email-tab', 'customer');
      tabCustomerBtn.textContent = 'Gửi khách';

      emailTabsBar.append(tabSupplierBtn, tabCustomerBtn);

      const card = doc.createElement('div');
      card.className = 'ops-card';
      card.setAttribute('data-email-panel', 'supplier');

      // v6.8.41 (T22-M04 [9.2]): Mode switch on Supplier Tab — Đặt chỗ chính thức vs Hỏi phòng / Kiểm tra dịch vụ
      const detailOrderObj = detailRes?.order || (detailRes && detailRes.orderCode ? detailRes : null) || params.order || {};
      const resolvedGuestNameInit = String(preview.guestRepName || detailOrderObj.guestRepName || '').trim();
      const hasRealGuestName = Boolean(resolvedGuestNameInit && !/^(?:khách đại diện|khách lẻ|chờ bổ sung)$/i.test(resolvedGuestNameInit));
      currentEmailPurpose = preview.emailPurpose === 'room_inquiry' || preview.emailPurpose === 'confirm_booking'
        ? preview.emailPurpose
        : (hasRealGuestName ? 'confirm_booking' : 'room_inquiry');

      const purposeBar = doc.createElement('div');
      purposeBar.className = 'ops-emv9-purpose-bar';
      purposeBar.setAttribute('data-supplier-purpose-bar', 'true');

      const purposeConfirmBtn = doc.createElement('button');
      purposeConfirmBtn.type = 'button';
      purposeConfirmBtn.className = 'ops-emv9-purpose-pill';
      purposeConfirmBtn.setAttribute('data-email-purpose', 'confirm_booking');
      purposeConfirmBtn.textContent = 'Đặt chỗ chính thức';

      const purposeInquiryBtn = doc.createElement('button');
      purposeInquiryBtn.type = 'button';
      purposeInquiryBtn.className = 'ops-emv9-purpose-pill';
      purposeInquiryBtn.setAttribute('data-email-purpose', 'room_inquiry');
      purposeInquiryBtn.textContent = 'Hỏi phòng / Kiểm tra dịch vụ';

      purposeBar.append(purposeConfirmBtn, purposeInquiryBtn);

      // Inline quick-fill guest name box when blocked on confirm_booking
      const missingGuestBox = doc.createElement('div');
      missingGuestBox.className = 'ops-alert ops-alert-amber';
      missingGuestBox.setAttribute('data-missing-guest-quickfill', 'true');
      missingGuestBox.hidden = true;
      const mgTitle = doc.createElement('div');
      mgTitle.style.fontWeight = '700';
      mgTitle.style.marginBottom = '6px';
      mgTitle.textContent = `Bổ sung tên khách cho đơn ${orderCode} (giữ nguyên mã đơn)`;
      const mgRow = doc.createElement('div');
      mgRow.style.display = 'flex';
      mgRow.style.flexWrap = 'wrap';
      mgRow.style.gap = '8px';
      const mgInput = doc.createElement('input');
      mgInput.type = 'text';
      mgInput.className = 'ops-input';
      mgInput.style.flex = '1 1 200px';
      mgInput.setAttribute('data-quickfill-field', 'guestRepName');
      mgInput.placeholder = 'Nhập tên khách đại diện lưu trú...';
      const mgSaveBtn = doc.createElement('button');
      mgSaveBtn.type = 'button';
      mgSaveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      mgSaveBtn.setAttribute('data-quickfill-action', 'save-guest-name');
      mgSaveBtn.textContent = 'Lưu tên khách';
      const mgSwitchInquiryBtn = doc.createElement('button');
      mgSwitchInquiryBtn.type = 'button';
      mgSwitchInquiryBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      mgSwitchInquiryBtn.textContent = 'Chuyển sang Hỏi phòng';
      mgRow.append(mgInput, mgSaveBtn, mgSwitchInquiryBtn);
      missingGuestBox.append(mgTitle, mgRow);

      function syncPurposePills() {
        const isConfirm = currentEmailPurpose === 'confirm_booking';
        purposeConfirmBtn.classList.toggle('is-active', isConfirm);
        purposeConfirmBtn.setAttribute('aria-pressed', isConfirm ? 'true' : 'false');
        purposeInquiryBtn.classList.toggle('is-active', !isConfirm);
        purposeInquiryBtn.setAttribute('aria-pressed', !isConfirm ? 'true' : 'false');
      }
      syncPurposePills();
      purposeConfirmBtn.addEventListener('click', () => {
        currentEmailPurpose = 'confirm_booking';
        syncPurposePills();
      });
      purposeInquiryBtn.addEventListener('click', () => {
        currentEmailPurpose = 'room_inquiry';
        missingGuestBox.hidden = true;
        syncPurposePills();
      });
      mgSwitchInquiryBtn.addEventListener('click', () => {
        currentEmailPurpose = 'room_inquiry';
        missingGuestBox.hidden = true;
        syncPurposePills();
      });
      mgSaveBtn.addEventListener('click', async () => {
        const nextName = mgInput.value.trim();
        if (!nextName) return;
        mgSaveBtn.disabled = true;
        try {
          if (typeof ctx.client?.updateOrderHeader === 'function') {
            await ctx.client.updateOrderHeader(orderCode, { guestRepName: nextName, bookingIntent: 'confirm_booking' });
          }
          if (destroyed) return;
          missingGuestBox.hidden = true;
          ctx.onToast?.(`Đã bổ sung tên khách cho đơn ${orderCode}.`, 'success');
          loadAndRender();
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || 'Không thể lưu tên khách.');
        } finally {
          if (!destroyed) mgSaveBtn.disabled = false;
        }
      });

      // Mode & authorization notices
      const alertsWrap = doc.createElement('div');
      if (isPersonaReadOnly) {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-amber';
        a.setAttribute('data-persona-readonly-banner', 'true');
        a.innerHTML = '<strong>Chế độ xem thử vai trò (chỉ đọc):</strong> Bạn chỉ được xem trước nội dung email; các nút <strong>Gửi email</strong> và <strong>Mô phỏng gửi</strong> đã được khóa an toàn.';
        alertsWrap.appendChild(a);
      }
      if (gmailSendMode === 'preview_only') {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-amber';
        a.innerHTML = isPilotEnv
          ? '<strong>Chế độ Chạy thử Pilot (A\u2013Z):</strong> Bấm <strong>Gửi email</strong> sẽ ghi nhận gửi mô phỏng trên Pilot (chuyển trạng thái Chờ NCC) mà không gửi thư thật ra Gmail ngoài.'
          : '<strong>Chế độ Xem trước Email (Preview Only):</strong> Hệ thống chưa bật gửi email thật ra nhà cung cấp. Bấm <strong>Gửi email</strong> sẽ lưu bản nháp kiểm thử an toàn và không gửi thư thật.';
        alertsWrap.appendChild(a);
      } else if (gmailSendMode === 'pilot_allowlist') {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-blue';
        a.innerHTML = '<strong>Chế độ Thử nghiệm nội bộ (Pilot Allowlist):</strong> Chỉ gửi được tới các hộp thư nằm trong danh sách cho phép thử nghiệm.';
        alertsWrap.appendChild(a);
      }

      const primaryMailbox = mailboxes.find((m) => m && typeof m === 'object' && m.mailboxScope === 'personal')
        || (mailboxes[0] && typeof mailboxes[0] === 'object' ? mailboxes[0] : null);
      const hasPrimaryTokenWarning = Boolean(primaryMailbox?.tokenHealthWarning === true);

      if ((!mailboxes.length || hasPrimaryTokenWarning) && !isCtvSession) {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-amber ops-gmail-notice-strip';
        a.setAttribute('data-gmail-connect-strip', 'true');
        const msgWrap = doc.createElement('div');
        msgWrap.className = 'ops-gmail-notice-strip-text';
        const strongEl = doc.createElement('strong');
        if (!mailboxes.length) {
          strongEl.textContent = 'Tài khoản chưa kết nối hộp thư @timestravel.vn được cấp quyền gửi: ';
          msgWrap.append(
            strongEl,
            doc.createTextNode('Bạn vẫn lưu và xem trước bình thường; hãy kết nối hộp thư công ty để gửi email trực tiếp cho nhà cung cấp.')
          );
        } else {
          strongEl.textContent = `Hộp thư ${primaryMailbox.companyEmail || '@timestravel.vn'} đang ở chế độ Testing (cần gia hạn mỗi 7 ngày): `;
          msgWrap.append(
            strongEl,
            doc.createTextNode('Hãy gia hạn kết nối ngay hoặc xem hướng dẫn chuyển sang Google Workspace Internal (0đ phí, vĩnh viễn).')
          );
        }
        const guideBtn = doc.createElement('button');
        guideBtn.type = 'button';
        guideBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        guideBtn.setAttribute('data-action', 'open-gmail-connect-guide');
        guideBtn.textContent = 'Hướng dẫn & Kết nối Gmail';
        guideBtn.addEventListener('click', () => {
          if (typeof ctx.navigate === 'function') ctx.navigate('gmail-connect', {});
        });
        a.append(msgWrap, guideBtn);
        alertsWrap.appendChild(a);
      }

      if (!templateApproved) {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-blue';
        a.textContent = 'Mẫu email cho dịch vụ ngoài khách sạn đang ở trạng thái chờ Nguồn hàng duyệt bản chuẩn — vui lòng rà kỹ nội dung trước khi gửi.';
        alertsWrap.appendChild(a);
      }

      const feedbackBox = doc.createElement('div');
      feedbackBox.hidden = true;

      // Thread history if opened from "Xem email"
      const messages = Array.isArray(threadRes?.messages)
        ? threadRes.messages
        : (Array.isArray(threadRes?.thread?.messages) ? threadRes.thread.messages : []);
      const threadBox = doc.createElement('div');
      threadBox.className = 'ops-thread-box';
      threadBox.hidden = !messages.length;
      if (messages.length) {
        const thTitle = doc.createElement('div');
        thTitle.className = 'ops-meta-label';
        thTitle.textContent = `Lịch sử chuỗi thư đã trao đổi (${messages.length})`;
        threadBox.appendChild(thTitle);
        for (const msg of messages) {
          const mEl = doc.createElement('div');
          mEl.className = 'ops-thread-msg';
          const mHead = doc.createElement('div');
          mHead.className = 'ops-thread-msg-head';
          const fromSpan = doc.createElement('strong');
          fromSpan.textContent = msg.from || msg.senderCompanyEmail || 'Times Travel';
          const timeSpan = doc.createElement('span');
          timeSpan.textContent = msg.sentAt || msg.date || msg.createdAt || '';
          mHead.append(fromSpan, timeSpan);
          const mBody = doc.createElement('div');
          mBody.className = 'ops-thread-msg-body';
          mBody.textContent = msg.bodyText || msg.snippet || '';
          mEl.append(mHead, mBody);
          threadBox.appendChild(mEl);
        }
      }

      // Meta section matching Img 02
      const metaGroup = doc.createElement('div');
      metaGroup.className = 'ops-email-meta-group';

      // Nguoi nhan + Nut "Dung email lan truoc" (theo dung Sales + Ma NCC, giu CC cong ty, luon xem truoc)
      const toField = doc.createElement('div');
      toField.className = 'ops-field';
      const toHead = doc.createElement('div');
      toHead.className = 'ops-email-body-head';
      const toLabel = doc.createElement('label');
      toLabel.className = 'ops-label';
      toLabel.textContent = 'Người nhận (To)';
      toHead.appendChild(toLabel);

      const canUseLastRecipient = Boolean(supplierCode) && !(isThreadMode && messages.length > 0);
      const useLastBtn = doc.createElement('button');
      useLastBtn.type = 'button';
      useLastBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      useLastBtn.setAttribute('data-email-action', 'use-last-recipient');
      useLastBtn.textContent = 'Dùng email lần trước';
      useLastBtn.hidden = !canUseLastRecipient;
      useLastBtn.disabled = isPersonaReadOnly;
      toHead.appendChild(useLastBtn);

      const toInput = doc.createElement('input');
      toInput.type = 'email';
      toInput.className = 'ops-input';
      toInput.setAttribute('data-email-field', 'to');
      toInput.disabled = isPersonaReadOnly;
      toInput.placeholder = preview.supplierEmailVerified === false
        ? 'Cơ sở chưa có email xác minh — nhập tay email nhận booking'
        : 'Nhập email nhận booking của nhà cung cấp';
      toInput.value = initialTo;

      const toHelp = doc.createElement('p');
      toHelp.className = 'ops-help';
      if (isThreadMode && messages.length > 0) {
        toHelp.textContent = 'Đang trả lời trong luồng cũ: hệ thống giữ nguyên người nhận của luồng thư trước đó.';
      } else if (preview.supplierEmailVerified === true && initialTo) {
        const ccCountTxt = initialSupplierCc.length ? ` và ${initialSupplierCc.length} CC phía NCC` : '';
        toHelp.textContent = `Ưu tiên email đã xác minh mới nhất từ Danh mục NCC (${initialTo}${ccCountTxt}).`;
      } else {
        toHelp.textContent = 'Chưa có email xác minh từ Danh mục NCC — để trống cho Sales nhập tay hoặc bấm "Dùng email lần trước".';
      }
      toField.append(toHead, toInput, toHelp);

      // Sender mailbox (only shown if >= 1 mailbox) + 1-tap mailbox pill bar synced 2-way
      const normalizedMailboxes = mailboxes
        .map((mb) => {
          const emailAddr = String(typeof mb === 'string' ? mb : (mb?.companyEmail || mb?.email || '')).trim().toLowerCase();
          if (!emailAddr) return null;
          const scopeLabel = typeof mb === 'object' && mb?.mailboxScope === 'shared_desk' ? ' (Hộp thư dùng chung)' : '';
          const isSelected = Boolean(typeof mb === 'object' && mb?.isSelected === true);
          return { emailAddr, scopeLabel, isSelected };
        })
        .filter(Boolean);
      const availableSenderEmails = normalizedMailboxes.map((m) => m.emailAddr);
      const preferredMailboxEmail = String(preview.preferredMailboxEmail || '').trim().toLowerCase();
      const cachedPreferredMailbox = readCachedPreferredMailbox();
      const flaggedMailbox = normalizedMailboxes.find((m) => m.isSelected)?.emailAddr || '';
      const initialSelectedSender = (preferredMailboxEmail && availableSenderEmails.includes(preferredMailboxEmail))
        ? preferredMailboxEmail
        : ((cachedPreferredMailbox && availableSenderEmails.includes(cachedPreferredMailbox))
          ? cachedPreferredMailbox
          : (flaggedMailbox || availableSenderEmails[0] || ''));

      const senderField = doc.createElement('div');
      senderField.className = 'ops-field';
      senderField.hidden = !normalizedMailboxes.length;
      const senderLabel = doc.createElement('label');
      senderLabel.className = 'ops-label';
      senderLabel.textContent = 'Gửi từ hộp thư công ty (@timestravel.vn)';
      const senderSelect = doc.createElement('select');
      senderSelect.className = 'ops-select';
      senderSelect.disabled = isPersonaReadOnly;
      for (const mb of normalizedMailboxes) {
        const opt = doc.createElement('option');
        opt.value = mb.emailAddr;
        opt.textContent = `${mb.emailAddr}${mb.scopeLabel}`;
        senderSelect.appendChild(opt);
      }
      if (initialSelectedSender) {
        senderSelect.value = initialSelectedSender;
      }

      const senderPillButtons = [];
      function syncSenderSelection(nextAddr, { persist = true } = {}) {
        const cleanAddr = String(nextAddr || '').trim().toLowerCase();
        if (!cleanAddr || !availableSenderEmails.includes(cleanAddr)) return;
        senderSelect.value = cleanAddr;
        for (const btn of senderPillButtons) {
          const isAct = btn.getAttribute('data-sender-email') === cleanAddr;
          btn.classList.toggle('is-active', isAct);
          btn.setAttribute('aria-pressed', isAct ? 'true' : 'false');
        }
        if (persist && !isPersonaReadOnly) {
          writeCachedPreferredMailbox(cleanAddr);
          if (typeof ctx.client?.setPreferredMailbox === 'function') {
            Promise.resolve(ctx.client.setPreferredMailbox(cleanAddr)).catch(() => {});
          }
        }
      }

      senderField.appendChild(senderLabel);
      if (normalizedMailboxes.length > 1) {
        const supplierPillBar = doc.createElement('div');
        supplierPillBar.className = 'ops-gmail-sender-pill-bar';
        supplierPillBar.setAttribute('data-email-sender-pills', 'true');
        for (const mb of normalizedMailboxes) {
          const pillBtn = doc.createElement('button');
          pillBtn.type = 'button';
          pillBtn.className = 'ops-gmail-sender-pill';
          pillBtn.setAttribute('data-sender-email', mb.emailAddr);
          pillBtn.setAttribute('data-supplier-sender-pill', mb.emailAddr);
          pillBtn.disabled = isPersonaReadOnly;
          pillBtn.textContent = mb.emailAddr;
          pillBtn.addEventListener('click', () => syncSenderSelection(mb.emailAddr, { persist: true }));
          senderPillButtons.push(pillBtn);
          supplierPillBar.appendChild(pillBtn);
        }
        senderField.appendChild(supplierPillBar);
      }
      senderSelect.addEventListener('change', () => syncSenderSelection(senderSelect.value, { persist: true }));
      senderField.appendChild(senderSelect);

      // CC (mandatory locked chips + supplier CC chips + editable multi CC input)
      const ccField = doc.createElement('div');
      ccField.className = 'ops-field';
      const ccLabel = doc.createElement('div');
      ccLabel.className = 'ops-meta-label';
      ccLabel.textContent = 'CC (cố định giữ Founder & Điều hành + nhiều CC phía NCC)';
      const ccList = doc.createElement('div');
      ccList.className = 'ops-cc-list';
      for (const addr of MANDATORY_CC) {
        const chip = doc.createElement('span');
        chip.className = 'ops-cc-chip is-locked';
        chip.textContent = addr;
        ccList.appendChild(chip);
      }
      const supplierCcChipsWrap = doc.createElement('div');
      supplierCcChipsWrap.className = 'ops-cc-list';
      supplierCcChipsWrap.style.marginTop = '4px';

      const extraCcInput = doc.createElement('input');
      extraCcInput.type = 'text';
      extraCcInput.className = 'ops-input';
      extraCcInput.setAttribute('data-email-field', 'supplierCc');
      extraCcInput.style.marginTop = '6px';
      extraCcInput.disabled = isPersonaReadOnly;
      extraCcInput.placeholder = 'CC phía nhà cung cấp (nhiều email cách nhau bằng dấu ;)';
      extraCcInput.value = initialSupplierCc.join('; ');

      function syncSupplierCcChips() {
        supplierCcChipsWrap.innerHTML = '';
        const list = parseExtraCc(extraCcInput.value, toInput.value);
        supplierCcChipsWrap.hidden = list.length === 0;
        for (const addr of list) {
          const chip = doc.createElement('span');
          chip.className = 'ops-cc-chip';
          chip.setAttribute('data-supplier-cc-chip', addr);
          chip.textContent = addr;
          supplierCcChipsWrap.appendChild(chip);
        }
      }
      extraCcInput.addEventListener('input', syncSupplierCcChips);
      toInput.addEventListener('input', syncSupplierCcChips);
      syncSupplierCcChips();

      ccField.append(ccLabel, ccList, supplierCcChipsWrap, extraCcInput);

      useLastBtn.addEventListener('click', async () => {
        if (isPersonaReadOnly || !supplierCode) return;
        feedbackBox.hidden = true;
        useLastBtn.disabled = true;
        try {
          let rec = cachedLastRecipient;
          if (typeof ctx.client.getLastSenderRecipient === 'function') {
            const res = await ctx.client.getLastSenderRecipient(supplierCode);
            if (destroyed) return;
            rec = res?.found ? res.recipient : null;
            cachedLastRecipient = rec;
          }
          if (!rec || !rec.to) {
            showFeedback('amber', `Chưa có lịch sử gửi thành công trước đó của bạn cho mã ${supplierCode}.`);
            if (typeof ctx.onToast === 'function') ctx.onToast('Chưa có lịch sử email lần trước cho cơ sở này.', 'warn');
            return;
          }
          toInput.value = rec.to;
          extraCcInput.value = Array.isArray(rec.supplierCc) ? rec.supplierCc.join('; ') : '';
          syncSupplierCcChips();
          showFeedback(
            'blue',
            `Đã điền email lần trước của bạn (${rec.to}${rec.supplierCc?.length ? ` · CC NCC: ${rec.supplierCc.join('; ')}` : ''}). CC nội bộ công ty vẫn được giữ nguyên và bạn có thể kiểm tra trước khi gửi.`
          );
          if (typeof ctx.onToast === 'function') ctx.onToast('Đã áp dụng email lần trước cho đơn này.', 'success');
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || 'Không thể tải lịch sử email lần trước.');
        } finally {
          if (!destroyed) useLastBtn.disabled = isPersonaReadOnly;
        }
      });

      // Tieu de + Urgent toggle
      const subjField = doc.createElement('div');
      subjField.className = 'ops-field';
      const subjHead = doc.createElement('div');
      subjHead.className = 'ops-email-body-head';
      const subjLabel = doc.createElement('label');
      subjLabel.className = 'ops-label';
      subjLabel.textContent = 'Tiêu đề';
      subjHead.append(subjLabel);

      const subjInput = doc.createElement('input');
      subjInput.type = 'text';
      subjInput.className = 'ops-input ops-subject-input';
      subjInput.disabled = isPersonaReadOnly;
      const openedWithUrgentPrefix = URGENT_PREFIX_RE.test(String(preview.subject || '').trim());
      if (openedWithUrgentPrefix) urgentByItemId[urgentKey(itemId)] = true;
      subjInput.value = applyUrgentToSubject(String(preview.subject || ''), isUrgentItem(itemId));

      subjField.append(subjHead, subjInput);

      metaGroup.append(toField, senderField, ccField, subjField);

      // Noi dung email ("Co the sua") + live structured check strip
      const bodyField = doc.createElement('div');
      bodyField.className = 'ops-field';
      const bodyHead = doc.createElement('div');
      bodyHead.className = 'ops-email-body-head';
      const bodyLabel = doc.createElement('label');
      bodyLabel.className = 'ops-label';
      bodyLabel.textContent = 'Nội dung email';
      const editableTag = doc.createElement('span');
      editableTag.className = 'ops-editable-tag';
      editableTag.textContent = isPersonaReadOnly ? 'Chỉ đọc' : 'Có thể sửa';
      bodyHead.append(bodyLabel, editableTag);

      const checkStrip = doc.createElement('div');
      checkStrip.className = 'ops-cc-list';
      checkStrip.setAttribute('data-email-check-strip', 'true');
      checkStrip.style.marginBottom = '6px';

      const bodyEditor = doc.createElement('textarea');
      bodyEditor.className = 'ops-email-editor';
      bodyEditor.setAttribute('data-email-field', 'bodyText');
      bodyEditor.readOnly = isPersonaReadOnly;
      bodyEditor.value = stripAccountingNoteFromEmailPreview(buildFallbackBodyIfMissing(preview, orderCode), leakedAccountingNote);

      const noteHighlight = doc.createElement('div');
      noteHighlight.className = 'ops-email-note-preview';
      function syncBodyPreviews() {
        const text = bodyEditor.value;
        // 1. Live quick verification chips (Mã nội bộ, Hạng phòng/giường/giường phụ, Tuổi trẻ em)
        checkStrip.innerHTML = '';
        const codeInBody = extractBodyBulletValue(text, /^-\s*Mã nội bộ:\s*(.+)$/i);
        const roomInBody = extractBodyBulletValue(text, /^-\s*Hạng phòng\s*\/\s*dịch vụ:\s*(.+)$/i);
        const agesInBody = extractBodyBulletValue(text, /^-\s*(?:Tuổi trẻ em|Trẻ em):\s*(.+)$/i);

        const codeChip = doc.createElement('span');
        codeChip.className = `ops-cc-chip${codeInBody ? ' is-locked' : ''}`;
        codeChip.setAttribute('data-preview-check', 'order-code');
        codeChip.textContent = codeInBody
          ? `Mã nội bộ: ${codeInBody}`
          : `Thiếu dòng "- Mã nội bộ: ${orderCode}"`;
        checkStrip.appendChild(codeChip);

        if (roomInBody) {
          const roomChip = doc.createElement('span');
          roomChip.className = 'ops-cc-chip';
          roomChip.setAttribute('data-preview-check', 'room-summary');
          roomChip.textContent = roomInBody.length > 90 ? `${roomInBody.slice(0, 87)}...` : roomInBody;
          checkStrip.appendChild(roomChip);
        }

        if (agesInBody) {
          const ageChip = doc.createElement('span');
          ageChip.className = 'ops-cc-chip';
          ageChip.setAttribute('data-preview-check', 'child-ages');
          ageChip.textContent = `Trẻ em: ${agesInBody}`;
          checkStrip.appendChild(ageChip);
        }

        // 2. Live #Note highlight
        const noteText = extractNoteBlock(text);
        if (noteText) {
          noteHighlight.hidden = false;
          noteHighlight.innerHTML = '';
          const st = doc.createElement('strong');
          st.textContent = '#Note (sẽ gửi kèm cho nhà cung cấp)';
          const txt = doc.createTextNode(noteText);
          noteHighlight.append(st, txt);
        } else {
          noteHighlight.hidden = true;
        }
      }
      bodyEditor.addEventListener('input', syncBodyPreviews);
      syncBodyPreviews();
      const sigNotice = doc.createElement('div');
      sigNotice.className = 'ops-emv9-sig-notice';
      sigNotice.setAttribute('data-sales-sig-notice', 'true');
      populateSalesSignatureNotice(doc, sigNotice, {
        hasSignature: Boolean(preview.hasSalesSignature),
        signatureHtml: preview.salesSignatureHtml || '',
        signatureImages: Array.isArray(preview.salesSignatureImages) ? preview.salesSignatureImages : []
      });

      const noQrSupplierNote = doc.createElement('p');
      noQrSupplierNote.className = 'ops-qv9-hint-green';
      noQrSupplierNote.textContent = 'Không kèm QR hoặc giá bán cho khách.';

      bodyField.append(bodyHead, checkStrip, bodyEditor, noteHighlight, sigNotice, noQrSupplierNote);

      // 2 Buttons matching Img 02: "Quay lai" & "Gui email"
      const divider = doc.createElement('hr');
      divider.className = 'ops-action-divider';
      divider.style.marginTop = '14px';

      const actionRow = doc.createElement('div');
      actionRow.className = 'ops-action-row';

      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Quay lại';
      backBtn.addEventListener('click', goBack);

      const copySupplierBtn = doc.createElement('button');
      copySupplierBtn.type = 'button';
      copySupplierBtn.className = 'ops-btn ops-btn-outline';
      copySupplierBtn.setAttribute('data-email-action', 'copy-supplier');
      copySupplierBtn.textContent = 'Sao chép';
      copySupplierBtn.addEventListener('click', async () => {
        try {
          const clipText = `${subjInput.value}\n\n${bodyEditor.value}`;
          await globalThis?.navigator?.clipboard?.writeText?.(clipText);
          ctx.onToast?.('Đã sao chép nội dung email NCC.', 'success');
        } catch (_) {
          ctx.onToast?.('Không thể sao chép tự động — vui lòng bôi đen nội dung.', 'warn');
        }
      });

      const sendBtn = doc.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'ops-btn ops-btn-primary';
      sendBtn.setAttribute('data-email-action', 'send');
      sendBtn.textContent = 'Gửi email';
      sendBtn.disabled = isPersonaReadOnly;

      // v6.8.20 (#9): single GAP switch right before "Gui email", isolated per itemId
      const urgentWrap = doc.createElement('label');
      urgentWrap.setAttribute('data-urgent-toggle', 'booking');
      urgentWrap.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:#9F1239;margin-left:auto;cursor:pointer;';
      const urgentChk = doc.createElement('input');
      urgentChk.type = 'checkbox';
      urgentChk.setAttribute('data-urgent-checkbox', 'true');
      urgentChk.disabled = isPersonaReadOnly;
      urgentChk.checked = isUrgentItem(itemId);
      urgentWrap.append(urgentChk, doc.createTextNode('Đánh dấu booking GẤP'));
      urgentChk.addEventListener('change', () => {
        if (isPersonaReadOnly) return;
        if (urgentChk.checked) urgentByItemId[urgentKey(itemId)] = true;
        else delete urgentByItemId[urgentKey(itemId)];
        subjInput.value = applyUrgentToSubject(subjInput.value, urgentChk.checked);
      });

      actionRow.append(backBtn, copySupplierBtn, urgentWrap, sendBtn);

      // Pilot Simulation Bar (0 gửi Gmail thật)
      const pilotSimBar = doc.createElement('div');
      pilotSimBar.className = 'ops-inline-panel';
      pilotSimBar.setAttribute('data-pilot-sim-bar', 'true');
      pilotSimBar.style.marginTop = '12px';
      pilotSimBar.hidden = !isPilotEnv;

      const simTitle = doc.createElement('div');
      simTitle.className = 'ops-meta-label';
      simTitle.textContent = 'Kiểm thử Pilot (0 gửi email thật · chỉ lưu lịch sử trên Pilot khi mô phỏng thành công)';
      const simRow = doc.createElement('div');
      simRow.className = 'ops-action-row';
      simRow.style.marginTop = '8px';

      const simOkBtn = doc.createElement('button');
      simOkBtn.type = 'button';
      simOkBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      simOkBtn.setAttribute('data-email-action', 'simulate-pilot-success');
      simOkBtn.textContent = 'Mô phỏng gửi thành công';
      simOkBtn.disabled = isPersonaReadOnly;

      const simErrBtn = doc.createElement('button');
      simErrBtn.type = 'button';
      simErrBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      simErrBtn.setAttribute('data-email-action', 'simulate-pilot-error');
      simErrBtn.textContent = 'Mô phỏng gửi lỗi';
      simErrBtn.disabled = isPersonaReadOnly;

      simRow.append(simOkBtn, simErrBtn);
      pilotSimBar.append(simTitle, simRow);

      async function runPilotSimulation(outcome) {
        if (isPersonaReadOnly) return;
        feedbackBox.hidden = true;
        const to = toInput.value.trim().toLowerCase();
        if (outcome === 'success' && (!to || !to.includes('@'))) {
          showFeedback('red', 'Vui lòng nhập email người nhận (To) hợp lệ trước khi mô phỏng gửi thành công.');
          toInput.focus();
          return;
        }
        const supplierCc = parseExtraCc(extraCcInput.value, to);
        const cc = [...MANDATORY_CC, ...supplierCc];
        simOkBtn.disabled = true;
        simErrBtn.disabled = true;
        try {
          if (typeof ctx.client.simulatePilotEmailSend !== 'function') {
            throw new Error('OpsClient chưa hỗ trợ simulatePilotEmailSend.');
          }
          const res = await ctx.client.simulatePilotEmailSend({
            orderCode,
            itemId,
            supplierCode,
            to,
            supplierCc,
            cc,
            subject: applyUrgentToSubject(subjInput.value, isUrgentItem(itemId)),
            urgent: isUrgentItem(itemId),
            bodyText: bodyEditor.value.trim(),
            outcome
          });
          if (destroyed) return;
          if (outcome === 'success') {
            if (res?.savedHistory) {
              cachedLastRecipient = {
                to: res.to || to,
                supplierCc: Array.isArray(res.supplierCc) ? res.supplierCc : supplierCc,
                mode: 'pilot_simulation'
              };
            }
            const simLabel = STATUS_LABELS.pilot_simulated_sent;
            updateItemStatusLocal(itemId, 'pilot_simulated_sent');
            sub.textContent = `${orderCode} \u00b7 ${simLabel}`;
            sub.setAttribute('data-email-status-label', simLabel);
            feedbackBox.setAttribute('data-email-sent-banner', 'pilot_simulated');
            const activeSwitchBtn = wrap.querySelector(`[data-switch-item-id="${itemId}"]`);
            if (activeSwitchBtn) {
              activeSwitchBtn.textContent = activeSwitchBtn.textContent.replace(/·\s*[^·]+$/, `\u00b7 ${simLabel}`);
            }
            showFeedback(
              'blue',
              res?.message || 'Đã mô phỏng gửi (Pilot) thành công — 0 Gmail thật. Đã lưu lịch sử cho nút "Dùng email lần trước".',
              { showOpenDetail: true }
            );
            if (typeof ctx.onToast === 'function') ctx.onToast('Đã mô phỏng gửi (Pilot).', 'success');
          } else {
            showFeedback('amber', res?.message || 'Mô phỏng gửi lỗi (Pilot). Không lưu lịch sử người nhận.');
            if (typeof ctx.onToast === 'function') ctx.onToast('Mô phỏng gửi lỗi (không lưu lịch sử).', 'warn');
          }
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || 'Không thể chạy mô phỏng Pilot.');
        } finally {
          if (!destroyed) {
            simOkBtn.disabled = isPersonaReadOnly;
            simErrBtn.disabled = isPersonaReadOnly;
          }
        }
      }

      simOkBtn.addEventListener('click', () => runPilotSimulation('success'));
      simErrBtn.addEventListener('click', () => runPilotSimulation('error'));

      const footnote = doc.createElement('p');
      footnote.className = 'ops-help';
      footnote.setAttribute('data-email-footnote', 'true');
      footnote.style.marginTop = '8px';
      footnote.textContent = isPersonaReadOnly
        ? 'Đang ở chế độ xem thử vai trò (chỉ đọc) — không thể gửi hoặc mô phỏng gửi email.'
        : (isPilotEnv
          ? 'Đang ở chế độ mô phỏng Pilot — thao tác gửi chỉ ghi nhận trạng thái kiểm thử trên Pilot, không gửi Gmail thật.'
          : (gmailSendMode === 'preview_only'
            ? 'Đang ở chế độ Xem trước (Preview Only) — bấm Gửi email chỉ lưu bản nháp kiểm thử, chưa gửi Gmail thật.'
            : 'Bấm Gửi email là gửi ngay cho nhà cung cấp.'));

      function showFeedback(kind, msg, { showOpenDetail = false } = {}) {
        feedbackBox.hidden = false;
        feedbackBox.className = `ops-alert ops-alert-${kind}`;
        feedbackBox.innerHTML = '';
        const textSpan = doc.createElement('div');
        textSpan.textContent = msg;
        feedbackBox.appendChild(textSpan);
        if (showOpenDetail && orderCode) {
          const openRow = doc.createElement('div');
          openRow.style.marginTop = '8px';
          openRow.style.display = 'flex';
          openRow.style.flexWrap = 'wrap';
          openRow.style.gap = '8px';
          const detailBtn = doc.createElement('button');
          detailBtn.type = 'button';
          detailBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
          detailBtn.setAttribute('data-action', 'open-order-detail-after-send');
          detailBtn.textContent = `Mở Chi tiết đơn ${orderCode}`;
          detailBtn.addEventListener('click', () => ctx.onOpenOrderDetail(orderCode));
          openRow.appendChild(detailBtn);
          feedbackBox.appendChild(openRow);
        }
      }

      sendBtn.addEventListener('click', async () => {
        if (isPersonaReadOnly) return;
        feedbackBox.hidden = true;
        const to = toInput.value.trim().toLowerCase();
        const subject = applyUrgentToSubject(subjInput.value, isUrgentItem(itemId));
        const bodyText = bodyEditor.value.trim();
        if (!to || !to.includes('@')) {
          showFeedback('red', 'Vui lòng nhập email người nhận hợp lệ trước khi gửi.');
          toInput.focus();
          return;
        }
        if (!subject) {
          showFeedback('red', 'Tiêu đề email không được để trống.');
          subjInput.focus();
          return;
        }
        if (!bodyText) {
          showFeedback('red', 'Nội dung email không được để trống.');
          bodyEditor.focus();
          return;
        }

        const supplierCc = parseExtraCc(extraCcInput.value, to);
        const cc = [...MANDATORY_CC, ...supplierCc];
        const senderCompanyEmail = senderSelect.value || '';

        sendBtn.disabled = true;
        backBtn.disabled = true;
        sendBtn.textContent = 'Đang gửi...';
        try {
          const res = await ctx.client.sendItemEmail({
            orderCode,
            itemId,
            to,
            cc,
            supplierCc,
            subject,
            urgent: isUrgentItem(itemId),
            emailPurpose: currentEmailPurpose,
            bodyText,
            senderCompanyEmail
          });
          if (destroyed) return;
          const sendStatus = String(res?.sendStatus || res?.status || '').toLowerCase();
          const deliveryMode = String(res?.deliveryMode || '').toUpperCase();
          const isPilotSimulated = deliveryMode === 'PILOT_SIMULATED'
            || res?.simulated === true
            || sendStatus === 'pilot_simulated_sent';
          if (isPilotSimulated) {
            const simLabel = STATUS_LABELS.pilot_simulated_sent;
            updateItemStatusLocal(itemId, 'pilot_simulated_sent');
            sub.textContent = `${orderCode} \u00b7 ${simLabel}`;
            sub.setAttribute('data-email-status-label', simLabel);
            feedbackBox.setAttribute('data-email-sent-banner', 'pilot_simulated');
            showFeedback(
              'blue',
              res?.message || `Đã ghi nhận gửi email mô phỏng trên Pilot cho ${to} (chưa gửi Gmail thật).`,
              { showOpenDetail: true }
            );
            const activeSwitchBtn = wrap.querySelector(`[data-switch-item-id="${itemId}"]`);
            if (activeSwitchBtn) {
              activeSwitchBtn.textContent = activeSwitchBtn.textContent.replace(/·\s*[^·]+$/, `\u00b7 ${simLabel}`);
            }
            if (typeof ctx.onToast === 'function') ctx.onToast(`Đã mô phỏng gửi (Pilot) cho ${to}.`, 'success');
            return;
          }
          if (sendStatus === 'preview_blocked' || res?.previewOnly === true) {
            showFeedback(
              'amber',
              res?.message || 'Hệ thống đang ở chế độ Xem trước (chưa bật gửi Gmail thật). Bản nháp email đã được lưu vào hàng đợi kiểm thử.',
              { showOpenDetail: true }
            );
            ctx.onToast('Chưa bật gửi email thật (Chế độ Xem trước / Pilot).', 'warn');
            return;
          }
          updateItemStatusLocal(itemId, 'waiting_supplier');
          ctx.onToast(`Đã gửi email cho ${to}.`, 'success');
          if (orderItems.length >= 2) {
            sub.textContent = `${orderCode} \u00b7 ${STATUS_LABELS.waiting_supplier}`;
            showFeedback(
              'blue',
              `Đã gửi email cho ${to}. Bạn có thể chọn NCC tiếp theo ở thanh trên hoặc mở Chi tiết đơn.`,
              { showOpenDetail: true }
            );
            const activeSwitchBtn = wrap.querySelector(`[data-switch-item-id="${itemId}"]`);
            if (activeSwitchBtn) {
              activeSwitchBtn.textContent = activeSwitchBtn.textContent.replace(/·\s*[^·]+$/, `\u00b7 ${STATUS_LABELS.waiting_supplier}`);
            }
            return;
          }
          ctx.onOpenOrderDetail(orderCode);
        } catch (err) {
          if (destroyed) return;
          const code = String(err?.code || '');
          if (code === 'MAILBOX_NOT_AUTHORIZED') {
            showFeedback(
              'amber',
              'Tài khoản của bạn chưa được cấp quyền gửi từ hộp thư @timestravel.vn. Vui lòng chuyển Sales có quyền gửi xử lý.'
            );
          } else if (code === 'PILOT_ALLOWLIST_BLOCKED') {
            showFeedback(
              'amber',
              'Địa chỉ người nhận chưa nằm trong danh sách cho phép thử nghiệm (Pilot Allowlist).'
            );
          } else if (code === 'ORDER_LOCKED') {
            showFeedback('red', 'Đơn hàng đã bị Kế toán khóa sổ, không thể gửi lại email.');
          } else if (code === 'MISSING_REQUIRED_BOOKING_INFO') {
            missingGuestBox.hidden = false;
            showFeedback('amber', err?.message || 'Thiếu thông tin bắt buộc để gửi Đặt chỗ chính thức. Vui lòng bổ sung tên khách hoặc chuyển sang Hỏi phòng.');
          } else if (code === 'PERSONA_PREVIEW_READ_ONLY') {
            showFeedback('amber', 'Chế độ xem thử vai trò (chỉ đọc) không được phép gửi email.');
          } else {
            showFeedback('red', err?.message || 'Gửi email thất bại. Mã đơn và trạng thái các dịch vụ khác không bị ảnh hưởng.');
          }
        } finally {
          if (!destroyed) {
            sendBtn.disabled = isPersonaReadOnly;
            backBtn.disabled = false;
            sendBtn.textContent = 'Gửi email';
          }
        }
      });

      const switcherBar = buildSupplierSwitcherBar(itemId);
      card.append(purposeBar, missingGuestBox, alertsWrap, feedbackBox, threadBox, metaGroup, bodyField, divider, actionRow, pilotSimBar, footnote);

      // ==================== TAB 2: GỬI KHÁCH (v6.11.53 #6 — Full Service & Pricing Breakdown) ====================
      const customerPanel = doc.createElement('div');
      customerPanel.setAttribute('data-email-panel', 'customer');
      customerPanel.style.display = 'flex';
      customerPanel.style.flexDirection = 'column';
      customerPanel.style.gap = '12px';

      let latestCustomerOrder = {
        ...detailOrderObj,
        orderCode: String(detailOrderObj.orderCode || orderCode).trim().toUpperCase(),
        guestRepName: detailOrderObj.guestRepName || preview.guestRepName || '',
        totalReceivable: detailOrderObj.totalReceivable !== undefined ? detailOrderObj.totalReceivable : params.totalReceivable,
        pricingStatus: detailOrderObj.pricingStatus || params.pricingStatus || '',
        actualReceived: detailOrderObj.actualReceived ?? params.actualReceived ?? 0,
        remainingReceivable: detailOrderObj.remainingReceivable !== undefined ? detailOrderObj.remainingReceivable : params.remainingReceivable
      };
      let latestCustomerItems = orderItems.slice();
      let builtCustomerInitial = buildCustomerEmailContent({
        order: latestCustomerOrder,
        items: latestCustomerItems,
        leakedNotes: [leakedAccountingNote, latestCustomerOrder.internalNote, latestCustomerOrder.supplierNote]
      });

      const resolvedCustTotalReceivable = builtCustomerInitial.isPendingPrice
        ? null
        : builtCustomerInitial.totalReceivable;
      const resolvedCustPricingStatus = builtCustomerInitial.isPendingPrice
        ? 'PENDING_PRICE'
        : 'COMPLETE';
      const custOrderMeta = {
        orderCode,
        pricingStatus: resolvedCustPricingStatus,
        totalReceivable: resolvedCustTotalReceivable,
        actualReceived: builtCustomerInitial.actualReceived,
        remainingReceivable: builtCustomerInitial.remainingReceivable
      };
      const qrGate = canGenerateOrderPaymentQr(custOrderMeta);
      let custIncludeQr = !isCtvSession && qrGate.allowed;
      let custQrAmount = qrGate.allowed ? qrGate.amount : 0;

      // Block 1: Thanh toán (tùy chọn) + QR (hidden completely for CTV)
      const custPayCard = doc.createElement('div');
      custPayCard.className = 'ops-qv9-card';
      custPayCard.setAttribute('data-customer-payment-box', 'true');
      custPayCard.hidden = isCtvSession;

      const custPayTitle = doc.createElement('h2');
      custPayTitle.className = 'ops-qv9-card-title';
      custPayTitle.textContent = 'Thanh toán (tùy chọn)';
      custPayCard.appendChild(custPayTitle);

      const custQrFeedback = doc.createElement('div');
      custQrFeedback.className = 'ops-help';
      custQrFeedback.style.marginTop = '6px';

      const custQrAmountInput = doc.createElement('input');
      custQrAmountInput.type = 'text';
      custQrAmountInput.inputMode = 'numeric';
      custQrAmountInput.className = 'ops-input';
      custQrAmountInput.setAttribute('data-customer-field', 'qrAmount');
      custQrAmountInput.disabled = isPersonaReadOnly || !qrGate.allowed;
      custQrAmountInput.value = custQrAmount > 0 ? formatVndDot(custQrAmount) : '';

      const custQrPreviewHost = doc.createElement('div');
      custQrPreviewHost.className = 'ops-emv9-qr-preview';
      custQrPreviewHost.setAttribute('data-customer-qr-preview', 'true');

      const custUpdateQrBtn = doc.createElement('button');
      custUpdateQrBtn.type = 'button';
      custUpdateQrBtn.className = 'ops-btn ops-btn-primary';
      custUpdateQrBtn.setAttribute('data-customer-action', 'update-qr');
      custUpdateQrBtn.textContent = 'Cập nhật QR';
      custUpdateQrBtn.disabled = isPersonaReadOnly || !qrGate.allowed;

      const custRemoveQrBtn = doc.createElement('button');
      custRemoveQrBtn.type = 'button';
      custRemoveQrBtn.className = 'ops-btn ops-btn-outline';
      custRemoveQrBtn.setAttribute('data-customer-action', 'remove-qr');
      custRemoveQrBtn.textContent = 'Bỏ QR';
      custRemoveQrBtn.disabled = isPersonaReadOnly || !qrGate.allowed;

      function renderCustomerQrPreview() {
        custQrPreviewHost.innerHTML = '';
        if (!qrGate.allowed) {
          custQrFeedback.textContent = qrGate.message || 'Đơn chưa có tiền phải thu nên chưa tạo mã QR.';
          const emptyTxt = doc.createElement('div');
          emptyTxt.className = 'ops-help';
          emptyTxt.style.textAlign = 'center';
          emptyTxt.textContent = 'Chưa tạo QR';
          custQrPreviewHost.appendChild(emptyTxt);
          return;
        }
        if (!custIncludeQr) {
          custQrFeedback.textContent = `Còn phải thu: ${formatVndDot(qrGate.remainingReceivable)} · Đang ẩn QR (bấm "Cập nhật QR" để đính kèm lại).`;
          const offTxt = doc.createElement('div');
          offTxt.className = 'ops-help';
          offTxt.style.textAlign = 'center';
          offTxt.textContent = 'Đã bỏ QR khỏi email';
          custQrPreviewHost.appendChild(offTxt);
          return;
        }
        const builtQr = buildVietQrPayload({
          dataEnv,
          orderCode,
          amount: custQrAmount,
          remainingReceivable: qrGate.remainingReceivable,
          order: custOrderMeta
        });
        if (!builtQr.ok) {
          custQrFeedback.textContent = builtQr.message || 'Số tiền QR chưa hợp lệ.';
          custQrPreviewHost.textContent = 'QR chưa hợp lệ';
          return;
        }
        custQrFeedback.textContent = `Còn phải thu: ${formatVndDot(qrGate.remainingReceivable)} · ${OFFICIAL_COMPANY_MB_ACCOUNT.bankName} · STK ${OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber}`;
        const svgWrap = doc.createElement('div');
        svgWrap.innerHTML = renderVietQrSvg(builtQr.qrPayload, { sizePx: 132 });
        custQrPreviewHost.appendChild(svgWrap);
        if (builtQr.isPilotMock) {
          const pTag = doc.createElement('div');
          pTag.style.fontSize = '10px';
          pTag.style.fontWeight = '700';
          pTag.style.color = '#B91C1C';
          pTag.style.marginTop = '4px';
          pTag.style.textAlign = 'center';
          pTag.textContent = 'MẪU TEST PILOT';
          custQrPreviewHost.appendChild(pTag);
        }
      }

      if (qrGate.allowed) {
        const remLine = doc.createElement('div');
        remLine.style.fontWeight = '700';
        remLine.style.fontSize = '14px';
        remLine.style.marginTop = '6px';
        remLine.textContent = `Còn phải thu: ${formatVndDot(qrGate.remainingReceivable)}`;

        const amtField = doc.createElement('div');
        amtField.className = 'ops-field';
        amtField.style.marginTop = '8px';
        const amtLbl = doc.createElement('label');
        amtLbl.className = 'ops-label';
        amtLbl.textContent = 'Số tiền QR (tự điền, sửa được)';
        const amtHint = doc.createElement('p');
        amtHint.className = 'ops-help';
        amtHint.textContent = 'Có thể sửa số tiền (> 0đ), không vượt quá còn phải thu.';
        amtField.append(amtLbl, custQrAmountInput, amtHint);

        const qrGrid = doc.createElement('div');
        qrGrid.className = 'ops-emv9-qr-grid';
        const qrBtnsCol = doc.createElement('div');
        qrBtnsCol.style.display = 'flex';
        qrBtnsCol.style.flexDirection = 'column';
        qrBtnsCol.style.gap = '8px';
        qrBtnsCol.append(custUpdateQrBtn, custRemoveQrBtn);
        qrGrid.append(custQrPreviewHost, qrBtnsCol);

        custPayCard.append(remLine, amtField, qrGrid, custQrFeedback);
      } else {
        custPayCard.append(custQrFeedback, custQrPreviewHost);
      }
      renderCustomerQrPreview();

      custUpdateQrBtn.addEventListener('click', () => {
        const parsed = Math.round(Number(String(custQrAmountInput.value || '').replace(/[^\d]/g, '')) || 0);
        const check = canGenerateOrderPaymentQr(custOrderMeta, { amount: parsed });
        if (!check.allowed) {
          custQrFeedback.textContent = check.message;
          ctx.onToast?.(check.message, 'warn');
          return;
        }
        custIncludeQr = true;
        custQrAmount = check.amount;
        custQrAmountInput.value = formatVndDot(custQrAmount);
        renderCustomerQrPreview();
      });
      custRemoveQrBtn.addEventListener('click', () => {
        custIncludeQr = false;
        renderCustomerQrPreview();
      });

      // Block 2: Email gửi khách card
      const custMailCard = doc.createElement('div');
      custMailCard.className = 'ops-qv9-card';
      custMailCard.setAttribute('data-customer-email-card', 'true');
      const custMailTitle = doc.createElement('h2');
      custMailTitle.className = 'ops-qv9-card-title';
      custMailTitle.textContent = 'Email gửi khách';

      const custFeedbackBox = doc.createElement('div');
      custFeedbackBox.hidden = true;

      let custSenderField = null;
      if (normalizedMailboxes.length > 0) {
        custSenderField = doc.createElement('div');
        custSenderField.className = 'ops-field';
        custSenderField.style.marginTop = '10px';
        custSenderField.setAttribute('data-customer-sender-bar', 'true');
        const custSenderLbl = doc.createElement('label');
        custSenderLbl.className = 'ops-label';
        custSenderLbl.textContent = 'Gửi từ hộp thư công ty (@timestravel.vn)';
        const custPillBar = doc.createElement('div');
        custPillBar.className = 'ops-gmail-sender-pill-bar';
        custPillBar.setAttribute('data-customer-sender-pills', 'true');
        for (const mb of normalizedMailboxes) {
          const pillBtn = doc.createElement('button');
          pillBtn.type = 'button';
          pillBtn.className = 'ops-gmail-sender-pill';
          pillBtn.setAttribute('data-sender-email', mb.emailAddr);
          pillBtn.setAttribute('data-customer-sender-pill', mb.emailAddr);
          pillBtn.disabled = isPersonaReadOnly;
          pillBtn.textContent = mb.emailAddr;
          pillBtn.addEventListener('click', () => syncSenderSelection(mb.emailAddr, { persist: true }));
          senderPillButtons.push(pillBtn);
          custPillBar.appendChild(pillBtn);
        }
        custSenderField.append(custSenderLbl, custPillBar);
      }

      if (initialSelectedSender) {
        syncSenderSelection(initialSelectedSender, { persist: false });
      }

      const custToField = doc.createElement('div');
      custToField.className = 'ops-field';
      custToField.style.marginTop = '10px';
      const custToLbl = doc.createElement('label');
      custToLbl.className = 'ops-label';
      custToLbl.textContent = 'To (email khách)';
      const custToInput = doc.createElement('input');
      custToInput.type = 'email';
      custToInput.className = 'ops-input';
      custToInput.setAttribute('data-customer-field', 'to');
      custToInput.placeholder = 'Nhập email khách hàng';
      custToInput.value = String(detailOrderObj.customerEmail || detailOrderObj.ctvEmail || '').trim().toLowerCase();
      custToInput.disabled = isPersonaReadOnly;
      custToField.append(custToLbl, custToInput);

      const custCcNote = doc.createElement('div');
      custCcNote.className = 'ops-help';
      custCcNote.style.marginTop = '6px';
      custCcNote.textContent = 'CC nội bộ bắt buộc: founder@timestravel.vn (không CC nhà cung cấp, không đổi trạng thái Chờ NCC).';

      const custSubjField = doc.createElement('div');
      custSubjField.className = 'ops-field';
      custSubjField.style.marginTop = '10px';
      const custSubjLbl = doc.createElement('label');
      custSubjLbl.className = 'ops-label';
      custSubjLbl.textContent = 'Tiêu đề';
      const custSubjInput = doc.createElement('input');
      custSubjInput.type = 'text';
      custSubjInput.className = 'ops-input';
      custSubjInput.setAttribute('data-customer-field', 'subject');
      custSubjInput.disabled = isPersonaReadOnly;
      custSubjInput.value = builtCustomerInitial.subject;
      custSubjField.append(custSubjLbl, custSubjInput);

      const custBodyField = doc.createElement('div');
      custBodyField.className = 'ops-field';
      custBodyField.style.marginTop = '10px';
      const custBodyLbl = doc.createElement('label');
      custBodyLbl.className = 'ops-label';
      custBodyLbl.textContent = 'Nội dung email gửi khách';
      const custBodyEditor = doc.createElement('textarea');
      custBodyEditor.className = 'ops-email-editor';
      custBodyEditor.setAttribute('data-customer-field', 'bodyText');
      custBodyEditor.readOnly = isPersonaReadOnly;
      custBodyEditor.value = builtCustomerInitial.bodyText;
      let customerContentManuallyEdited = false;
      custSubjInput.addEventListener('input', () => { customerContentManuallyEdited = true; });
      custBodyEditor.addEventListener('input', () => { customerContentManuallyEdited = true; });
      custBodyField.append(custBodyLbl, custBodyEditor);

      const custSigNote = doc.createElement('div');
      custSigNote.className = 'ops-emv9-sig-notice';
      custSigNote.setAttribute('data-customer-sig-notice', 'true');
      populateSalesSignatureNotice(doc, custSigNote, {
        hasSignature: Boolean(preview.hasSalesSignature),
        signatureHtml: preview.salesSignatureHtml || '',
        signatureImages: Array.isArray(preview.salesSignatureImages) ? preview.salesSignatureImages : [],
        configuredCaption: 'Chữ ký Sales tự gắn theo cấu hình riêng (đính kèm ảnh logo & mã QR PNG CID trực tiếp từ máy chủ).',
        emptyCaption: 'Chữ ký Sales tự gắn theo cấu hình riêng (chưa thiết lập — cấu hình tại Menu → Cài đặt cá nhân → Chữ ký email).'
      });

      const custActionsRow = doc.createElement('div');
      custActionsRow.className = 'ops-action-row';
      custActionsRow.style.marginTop = '12px';

      const copyCustBtn = doc.createElement('button');
      copyCustBtn.type = 'button';
      copyCustBtn.className = 'ops-btn ops-btn-outline';
      copyCustBtn.setAttribute('data-customer-action', 'copy-customer');
      copyCustBtn.textContent = 'Sao chép';
      copyCustBtn.addEventListener('click', async () => {
        try {
          await globalThis?.navigator?.clipboard?.writeText?.(`${custSubjInput.value}\n\n${custBodyEditor.value}`);
          ctx.onToast?.('Đã sao chép nội dung email khách.', 'success');
        } catch (_) {
          ctx.onToast?.('Không thể sao chép tự động.', 'warn');
        }
      });

      const sendCustBtn = doc.createElement('button');
      sendCustBtn.type = 'button';
      sendCustBtn.className = 'ops-btn ops-btn-primary';
      sendCustBtn.setAttribute('data-customer-action', 'send-customer');
      sendCustBtn.textContent = 'Gửi mail khách';
      sendCustBtn.disabled = isPersonaReadOnly || isCtvSession;

      const backDetailBtn = doc.createElement('button');
      backDetailBtn.type = 'button';
      backDetailBtn.className = 'ops-btn ops-btn-outline';
      backDetailBtn.style.marginTop = '8px';
      backDetailBtn.style.width = '100%';
      backDetailBtn.textContent = 'Về chi tiết đơn';
      backDetailBtn.addEventListener('click', goBack);

      custActionsRow.append(copyCustBtn, sendCustBtn);
      if (custSenderField) {
        custMailCard.append(custMailTitle, custFeedbackBox, custSenderField, custToField, custCcNote, custSubjField, custBodyField, custSigNote, custActionsRow, backDetailBtn);
      } else {
        custMailCard.append(custMailTitle, custFeedbackBox, custToField, custCcNote, custSubjField, custBodyField, custSigNote, custActionsRow, backDetailBtn);
      }
      customerPanel.append(custPayCard, custMailCard);

      let customerPreviewLoaded = false;
      let customerRefreshSeq = 0;

      function applyLatestCustomerContent(nextOrder, nextItems) {
        latestCustomerOrder = {
          ...nextOrder,
          orderCode: String(nextOrder?.orderCode || orderCode).trim().toUpperCase()
        };
        latestCustomerItems = Array.isArray(nextItems) ? nextItems : latestCustomerItems;
        builtCustomerInitial = buildCustomerEmailContent({
          order: latestCustomerOrder,
          items: latestCustomerItems,
          leakedNotes: [
            leakedAccountingNote,
            latestCustomerOrder.accountingNote,
            latestCustomerOrder.internalNote,
            latestCustomerOrder.supplierNote
          ]
        });
        if (!customerContentManuallyEdited) {
          custSubjInput.value = builtCustomerInitial.subject;
          custBodyEditor.value = builtCustomerInitial.bodyText;
        }
        const nextTo = String(latestCustomerOrder.customerEmail || latestCustomerOrder.ctvEmail || '').trim().toLowerCase();
        if (nextTo && !custToInput.value) custToInput.value = nextTo;
      }

      async function refreshCustomerPreviewData({ forceDetailRefresh = false } = {}) {
        const myCustSeq = ++customerRefreshSeq;
        if (forceDetailRefresh && typeof ctx.client?.getOrderDetail === 'function') {
          try {
            const freshDetail = await ctx.client.getOrderDetail(orderCode);
            if (destroyed || mySeq !== loadSeq || myCustSeq !== customerRefreshSeq) return;
            const freshOrder = freshDetail?.order || (freshDetail && freshDetail.orderCode ? freshDetail : null);
            const freshCode = String(freshOrder?.orderCode || '').trim().toUpperCase();
            if (freshOrder && (!freshCode || freshCode === orderCode.toUpperCase())) {
              const rawFreshItems = Array.isArray(freshDetail?.items)
                ? freshDetail.items
                : (Array.isArray(freshOrder.items) ? freshOrder.items : latestCustomerItems);
              const activeFreshItems = rawFreshItems.filter(
                (it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled'
              );
              applyLatestCustomerContent(freshOrder, activeFreshItems);
            }
          } catch (_) {
            // Keep already-fetched latest detail
          }
        }
        if (customerPreviewLoaded || typeof ctx.client?.previewCustomerEmail !== 'function') return;
        customerPreviewLoaded = true;
        try {
          const cRes = await ctx.client.previewCustomerEmail({
            orderCode,
            includeQr: custIncludeQr,
            ...(custIncludeQr && custQrAmount > 0 ? { qrAmount: custQrAmount } : {})
          });
          if (destroyed || mySeq !== loadSeq || !cRes?.ok) return;
          const respCode = String(cRes.orderCode || '').trim().toUpperCase();
          if (respCode && respCode !== orderCode.toUpperCase()) return;
          if (cRes.to && !custToInput.value) custToInput.value = String(cRes.to).trim().toLowerCase();
          if (cRes.salesSignatureHtml || cRes.hasSalesSignature !== undefined) {
            populateSalesSignatureNotice(doc, custSigNote, {
              hasSignature: Boolean(cRes.hasSalesSignature),
              signatureHtml: cRes.salesSignatureHtml || preview.salesSignatureHtml || '',
              signatureImages: Array.isArray(cRes.salesSignatureImages)
                ? cRes.salesSignatureImages
                : (Array.isArray(preview.salesSignatureImages) ? preview.salesSignatureImages : []),
              configuredCaption: 'Chữ ký Sales tự gắn theo cấu hình riêng (đính kèm ảnh logo & mã QR PNG CID trực tiếp từ máy chủ).',
              emptyCaption: 'Chữ ký Sales tự gắn theo cấu hình riêng (chưa thiết lập — cấu hình tại Menu → Cài đặt cá nhân → Chữ ký email).'
            });
          }
          // Keep canonical 1:1 customer email format (do NOT overwrite with legacy sparse server text);
          // only hydrate missing money metadata if getOrderDetail was unavailable.
          if (
            builtCustomerInitial.isPendingPrice
            && Number(cRes.totalReceivable) > 0
            && !detailRes
          ) {
            applyLatestCustomerContent(
              {
                ...latestCustomerOrder,
                totalReceivable: Number(cRes.totalReceivable),
                actualReceived: cRes.actualReceived ?? latestCustomerOrder.actualReceived,
                remainingReceivable: cRes.remainingReceivable ?? latestCustomerOrder.remainingReceivable,
                pricingStatus: 'COMPLETE'
              },
              latestCustomerItems
            );
          }
        } catch (_) {
          // Keep canonical client customer preview built from latest getOrderDetail
        }
      }

      sendCustBtn.addEventListener('click', async () => {
        if (isPersonaReadOnly || isCtvSession) return;
        custFeedbackBox.hidden = true;
        const to = custToInput.value.trim().toLowerCase();
        if (!to || !to.includes('@')) {
          custFeedbackBox.hidden = false;
          custFeedbackBox.className = 'ops-alert ops-alert-red';
          custFeedbackBox.textContent = 'Vui lòng nhập email khách hàng hợp lệ trước khi gửi.';
          custToInput.focus();
          return;
        }
        sendCustBtn.disabled = true;
        sendCustBtn.textContent = 'Đang gửi...';
        try {
          const scrubSendNeedles = [
            leakedAccountingNote,
            latestCustomerOrder.accountingNote,
            latestCustomerOrder.internalNote,
            latestCustomerOrder.supplierNote
          ];
          const res = await ctx.client.sendCustomerEmail({
            orderCode,
            to,
            subject: sanitizeCustomerEmailText(custSubjInput.value.trim(), scrubSendNeedles),
            bodyText: sanitizeCustomerEmailText(custBodyEditor.value.trim(), scrubSendNeedles),
            includeQr: custIncludeQr,
            ...(custIncludeQr && custQrAmount > 0 ? { qrAmount: custQrAmount } : {}),
            senderCompanyEmail: senderSelect.value || ''
          });
          if (destroyed) return;
          custFeedbackBox.hidden = false;
          custFeedbackBox.className = 'ops-alert ops-alert-blue';
          custFeedbackBox.textContent = res?.message || `Đã gửi email khách hàng tới ${to}.`;
          ctx.onToast?.(`Đã gửi email khách hàng tới ${to}.`, 'success');
        } catch (err) {
          if (!destroyed) {
            custFeedbackBox.hidden = false;
            custFeedbackBox.className = 'ops-alert ops-alert-red';
            custFeedbackBox.textContent = err?.message || 'Gửi email khách hàng thất bại.';
          }
        } finally {
          if (!destroyed) {
            sendCustBtn.disabled = isPersonaReadOnly || isCtvSession;
            sendCustBtn.textContent = 'Gửi mail khách';
          }
        }
      });

      function syncEmailTabView({ fromTabClick = false } = {}) {
        const isSup = activeEmailTab === 'supplier';
        tabSupplierBtn.classList.toggle('is-active', isSup);
        tabSupplierBtn.setAttribute('aria-selected', isSup ? 'true' : 'false');
        tabCustomerBtn.classList.toggle('is-active', !isSup);
        tabCustomerBtn.setAttribute('aria-selected', !isSup ? 'true' : 'false');
        card.hidden = !isSup;
        customerPanel.hidden = isSup;
        if (!isSup) refreshCustomerPreviewData({ forceDetailRefresh: fromTabClick });
      }
      tabSupplierBtn.addEventListener('click', () => {
        activeEmailTab = 'supplier';
        syncEmailTabView();
      });
      tabCustomerBtn.addEventListener('click', () => {
        activeEmailTab = 'customer';
        syncEmailTabView({ fromTabClick: true });
      });
      syncEmailTabView({ fromTabClick: false });

      if (switcherBar) wrap.append(head, emailTabsBar, switcherBar, customerPanel, card);
      else wrap.append(head, emailTabsBar, customerPanel, card);

      // v6.8.20 (#10): inline customer-payment QR directly BELOW the supplier email preview (Quick Order only).
      // NEVER attached to the supplier email body/files; no jump button at the top of the screen.
      if (showQuickOrderQr) {
        const qrHost = doc.createElement('div');
        qrHost.setAttribute('data-quick-order-qr-host', 'true');
        wrap.appendChild(qrHost);
        try {
          const detailOrder = detailRes?.order || (detailRes && detailRes.orderCode ? detailRes : null) || params.order || {};
          const qrOrderCode = String(detailOrder.orderCode || orderCode || '').trim().toUpperCase();
          const rawTotalReceivable = detailOrder.totalReceivable !== undefined
            ? detailOrder.totalReceivable
            : params.totalReceivable;
          const rawPricingStatus = String(detailOrder.pricingStatus || params.pricingStatus || '').trim().toUpperCase();
          const totalReceivable = rawTotalReceivable === null || rawPricingStatus === 'PENDING_PRICE'
            ? null
            : (rawTotalReceivable === undefined || rawTotalReceivable === ''
              ? 0
              : Math.max(0, Math.round(Number(rawTotalReceivable) || 0)));
          const pricingStatus = rawPricingStatus || (totalReceivable === null ? 'PENDING_PRICE' : '');
          const actualReceived = Math.max(0, Math.round(Number(detailOrder.actualReceived ?? params.actualReceived ?? 0) || 0));
          const rawRemaining = detailOrder.remainingReceivable !== undefined
            ? detailOrder.remainingReceivable
            : params.remainingReceivable;
          const remainingReceivable = totalReceivable === null
            ? 0
            : Math.max(0, Math.round(Number(rawRemaining !== undefined && rawRemaining !== null ? rawRemaining : (totalReceivable - actualReceived)) || 0));
          const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
            || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
            || [];
          const qrOrderPayload = {
            orderCode: qrOrderCode,
            status: detailOrder.status || params.status || 'confirmed',
            isDeleted: detailOrder.isDeleted === true,
            pricingStatus,
            totalReceivable,
            actualReceived,
            voucherDiscountVnd: detailOrder.voucherDiscountVnd ?? params.voucherDiscountVnd ?? 0,
            customerRefundPaid: detailOrder.customerRefundPaid ?? params.customerRefundPaid ?? 0,
            remainingReceivable,
            pendingAttach: params.pendingAttach === true || detailOrder.pendingAttach === true
          };
          const qrEligibility = canOpenOrderPaymentQrUi(qrOrderPayload, {
            allowOverRemaining: true,
            pendingAttach: qrOrderPayload.pendingAttach || !qrOrderCode || /^PENDING/i.test(qrOrderCode)
          });
          qrHost.setAttribute('data-qr-eligible', qrEligibility.ok ? '1' : '0');
          mountInlineOrderPaymentQr({
            container: qrHost,
            order: qrOrderPayload,
            dataEnv,
            bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [],
            allowOverRemaining: true,
            pendingAttach: params.pendingAttach === true || detailOrder.pendingAttach === true || !qrOrderCode || /^PENDING/i.test(qrOrderCode),
            opsClient: ctx.client,
            payerType: String(detailOrder.customerType || '').trim().toUpperCase() === 'CTV' ? 'CTV' : 'CUSTOMER',
            touchpoint: 'quick_order_email_preview',
            doc,
            onToast: typeof ctx.onToast === 'function' ? ctx.onToast : null
          });
        } catch (qrErr) {
          qrHost.textContent = 'Không thể hiển thị khối QR thu tiền khách. Vẫn có thể gửi email nhà cung cấp bình thường.';
        }
      }
    } catch (err) {
      if (destroyed) return;
      wrap.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.textContent = `Không thể tải bản xem trước email: ${err?.message || 'Lỗi kết nối'}`;
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Quay lại';
      backBtn.addEventListener('click', goBack);
      wrap.append(errBox, backBtn);
    }
  }

  loadAndRender();

  return () => {
    destroyed = true;
  };
}
