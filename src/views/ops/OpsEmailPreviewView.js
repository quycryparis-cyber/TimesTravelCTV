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
  OFFICIAL_COMPANY_MB_ACCOUNT,
  buildVietQrPayload,
  encodeQrMatrix,
  renderVietQrSvg
} from '../../utils/OpsVietQr.js';
import { formatVndDot, formatVndNumberDots, parseStrictVndInput } from '../../utils/CurrencyMarkupInput.js';
import { sanitizeEmailSignatureHtml } from '../../utils/EmailSignatureSanitizer.js';

const TET_EMAIL_HEADER_PREVIEW_IMG_SRC = './assets/tet-mai-vang-header.png';
const TET_EMAIL_FRAME_BORDER_COLOR = '#D6AB61';

/**
 * Festive Tet header preview HTML matching opsTetEmailHeader.js & Header-Tet-LIEN-NEN-1621.png 1:1,
 * rendered with local ./assets/tet-mai-vang-header.png (750x200 seamless full-width banner)
 * for all 3 email preview screens (01 Gui booking NCC, 02 Phan hoi NCC, 03 Gui khach / Xac nhan dat phong).
 */
export function buildTetEmailHeaderPreviewHtml({ imageSrc = TET_EMAIL_HEADER_PREVIEW_IMG_SRC } = {}) {
  const safeSrc = String(imageSrc || TET_EMAIL_HEADER_PREVIEW_IMG_SRC)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="#7B1326" style="width:100%;border-collapse:collapse;border:0;background-color:#7B1326;font-family:Arial,Helvetica,sans-serif;"><tr><td align="center" valign="middle" bgcolor="#7B1326" style="padding:0;margin:0;line-height:0;font-size:0;background-color:#7B1326;border:0;"><a href="https://timestravel.vn" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;border:0;"><img src="${safeSrc}" width="640" alt="TIMES TRAVEL · CHÀO XUÂN ĐINH MÙI · 2027 · timestravel.vn" style="width:100%;display:block;height:auto;border:0;outline:none;text-decoration:none;background-color:#7B1326;color:#FFF8E9;font-family:Arial,Helvetica,sans-serif;font-size:18px;font-weight:bold;line-height:1.4;"/></a></td></tr></table>`;
}

function createTetEmailHeaderPreviewBanner(doc, flowKey) {
  const wrapEl = doc.createElement('div');
  wrapEl.className = 'ops-tet-header-preview';
  wrapEl.setAttribute('data-tet-email-header-preview', String(flowKey || 'default'));
  wrapEl.style.marginBottom = '0';
  wrapEl.style.borderRadius = '0';
  wrapEl.style.overflow = 'hidden';
  wrapEl.innerHTML = buildTetEmailHeaderPreviewHtml();
  return wrapEl;
}

/**
 * Wraps the Tet header banner + email body + Sales signature inside ONE unified gold-bordered card
 * (#D6AB61) matching the real outbound email frame 1:1 across Booking NCC, Reply NCC, and Customer tabs.
 */
function createTetGoldFramePreviewBox(doc, flowKey, innerNodes = []) {
  const frameEl = doc.createElement('div');
  frameEl.className = 'ops-tet-gold-frame-preview';
  frameEl.setAttribute('data-tt-tet-frame', '1');
  frameEl.setAttribute('data-tt-tet-frame-preview', String(flowKey || 'default'));
  frameEl.style.cssText = `width:100%;max-width:640px;margin:0 auto 10px auto;background:#FFFFFF;border:1px solid ${TET_EMAIL_FRAME_BORDER_COLOR};border-radius:8px;overflow:hidden;box-sizing:border-box;`;

  const headerEl = createTetEmailHeaderPreviewBanner(doc, flowKey);
  const bodyEl = doc.createElement('div');
  bodyEl.className = 'ops-tet-gold-frame-body';
  bodyEl.setAttribute('data-tt-tet-body-preview', String(flowKey || 'default'));
  bodyEl.style.cssText = 'padding:14px 16px 16px 16px;background:#FFFFFF;display:flex;flex-direction:column;gap:10px;box-sizing:border-box;max-width:100%;overflow-x:auto;';
  for (const node of innerNodes) {
    if (node) bodyEl.appendChild(node);
  }
  frameEl.append(headerEl, bodyEl);
  return frameEl;
}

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
    previewBox.style.cssText = 'max-width:100%;overflow-x:auto;box-sizing:border-box;';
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

const DEFAULT_HOTEL_BOOKING_NOTE_TEXT = 'Nhờ khách sạn hỗ trợ chọn phòng sạch sẽ, view đẹp, tầng cao và xếp gần nhau. Khách sạn hỗ trợ check-in sớm khi có phòng trống.';
const DEFAULT_HOTEL_BOOKING_NOTE_LINE = `- Note: ${DEFAULT_HOTEL_BOOKING_NOTE_TEXT}`;

function buildFallbackBodyIfMissing(preview, orderCode) {
  const leakedNote = String(preview?.order?.accountingNote || preview?.accountingNote || '').trim();
  const existing = stripAccountingNoteFromEmailPreview(String(preview?.bodyText || ''), leakedNote);
  if (existing.trim()) return existing;
  const item = preview?.item || {};
  const serviceType = String(item.serviceType || 'hotel').toLowerCase();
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
  const fmtIsoShort = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  };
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
  const ciShort = fmtIsoShort(item.checkIn || preview?.order?.checkIn);
  const coShort = fmtIsoShort(item.checkOut || preview?.order?.checkOut);
  if (ciShort || coShort) {
    lines.push(`- Ngày check in: ${ciShort || '—'} · Ngày check out: ${coShort || '—'}`);
  }
  const customFallbackNote = stripAccountingNoteFromEmailPreview(
    String(preview?.customNote || item.supplierNote || ''),
    leakedNote
  ).trim();
  if (serviceType === 'hotel' && !customFallbackNote.includes(DEFAULT_HOTEL_BOOKING_NOTE_TEXT)) {
    lines.push(DEFAULT_HOTEL_BOOKING_NOTE_LINE);
  }
  if (customFallbackNote) {
    lines.push('', '#Note', customFallbackNote);
  }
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
  let activeCustomerQrCtrl = null;
  function destroyActiveCustomerQrCtrl() {
    if (activeCustomerQrCtrl) {
      try { activeCustomerQrCtrl.destroy(); } catch (_) {}
      activeCustomerQrCtrl = null;
    }
  }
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
      destroyActiveCustomerQrCtrl();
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
        destroyActiveCustomerQrCtrl();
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

      destroyActiveCustomerQrCtrl();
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
        const rawVerStatus = String(preview.emailVerifiedStatus || '').trim();
        const verStatusLabel = rawVerStatus
          ? (/^ch[oố]t\s+theo\s+sales$/i.test(rawVerStatus) ? 'Chốt theo Sales' : rawVerStatus)
          : 'Đã xác minh';
        toHelp.setAttribute('data-supplier-email-verified-status', verStatusLabel);
        toHelp.textContent = `Ưu tiên email (${verStatusLabel}) mới nhất từ Danh mục NCC (${initialTo}${ccCountTxt}).`;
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

      const supplierAttachmentPicker = createEmailAttachmentPicker(doc, {
        disabled: isPersonaReadOnly,
        onToast: typeof ctx.onToast === 'function' ? ctx.onToast : null
      });

      const supplierTetFrame = createTetGoldFramePreviewBox(doc, 'booking-ncc', [
        bodyEditor,
        noteHighlight,
        sigNotice
      ]);

      bodyField.append(bodyHead, checkStrip, supplierTetFrame, noQrSupplierNote, supplierAttachmentPicker.rootEl);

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

      let isSendingSupplier = false;
      sendBtn.addEventListener('click', async () => {
        if (isPersonaReadOnly || isSendingSupplier) return;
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

        if (supplierAttachmentPicker.getError()) {
          showFeedback('red', supplierAttachmentPicker.getError());
          return;
        }
        const supplierCc = parseExtraCc(extraCcInput.value, to);
        const cc = [...MANDATORY_CC, ...supplierCc];
        const senderCompanyEmail = senderSelect.value || '';
        const attachments = supplierAttachmentPicker.getAttachments();

        isSendingSupplier = true;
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
            senderCompanyEmail,
            ...(attachments.length ? { attachments } : {})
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
          isSendingSupplier = false;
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
        status: detailOrderObj.status || params.status || 'confirmed',
        isDeleted: detailOrderObj.isDeleted === true,
        pricingStatus: resolvedCustPricingStatus,
        totalReceivable: resolvedCustTotalReceivable,
        actualReceived: builtCustomerInitial.actualReceived,
        remainingReceivable: builtCustomerInitial.remainingReceivable,
        pendingAttach: params.pendingAttach === true || detailOrderObj.pendingAttach === true
      };
      const qrGate = canOpenOrderPaymentQrUi(custOrderMeta, { allowOverRemaining: false });
      const qrGateAllowed = Boolean(qrGate.ok && qrGate.allowed && canGenerateOrderPaymentQr(custOrderMeta).allowed);
      let custIncludeQr = !isCtvSession && qrGateAllowed;
      let custQrAmount = qrGateAllowed ? qrGate.amount : 0;
      let custQrPanelExpanded = true;
      let isSendingCustomer = false;
      let custQrState = {
        canCopy: false,
        isDirty: false,
        isUpdating: false,
        hasConfirmedQr: false,
        confirmedAmount: qrGateAllowed ? qrGate.amount : 0,
        draftAmount: qrGateAllowed ? qrGate.amount : 0,
        error: qrGateAllowed ? '' : (qrGate.error || '')
      };

      // Block 1: QR thanh toán card (shared mountInlineOrderPaymentQr, hidden completely for CTV)
      const custPayCard = doc.createElement('div');
      custPayCard.className = 'ops-qv9-card ops-emv60-qr-card';
      custPayCard.setAttribute('data-customer-payment-box', 'true');
      custPayCard.hidden = isCtvSession;

      const custPayHead = doc.createElement('div');
      custPayHead.className = 'ops-emv60-qr-card-head';
      const custPayHeadLeft = doc.createElement('div');
      custPayHeadLeft.className = 'ops-emv60-qr-card-head-left';
      const custPayTitle = doc.createElement('h2');
      custPayTitle.className = 'ops-qv9-card-title ops-emv60-qr-card-title';
      custPayTitle.textContent = 'QR thanh toán';
      const custPayRemLine = doc.createElement('div');
      custPayRemLine.className = 'ops-emv60-qr-card-rem';
      custPayRemLine.textContent = qrGateAllowed
        ? `Còn phải thu: ${formatVndDot(qrGate.remainingReceivable)}`
        : (qrGate.message || 'Chưa có số tiền hợp lệ để tạo QR.');
      custPayHeadLeft.append(custPayTitle, custPayRemLine);

      const custToggleQrBtn = doc.createElement('button');
      custToggleQrBtn.type = 'button';
      custToggleQrBtn.className = 'ops-emv60-qr-toggle-btn';
      custToggleQrBtn.setAttribute('data-customer-action', 'toggle-qr-panel');
      custToggleQrBtn.textContent = custQrPanelExpanded ? 'Thu gọn khung' : 'Tạo QR';
      custToggleQrBtn.disabled = isPersonaReadOnly || !qrGateAllowed;
      custPayHead.append(custPayHeadLeft, custToggleQrBtn);

      const custAttachRow = doc.createElement('label');
      custAttachRow.className = 'ops-emv60-qr-attach-row';
      const custIncludeQrChk = doc.createElement('input');
      custIncludeQrChk.type = 'checkbox';
      custIncludeQrChk.setAttribute('data-customer-field', 'includeQr');
      custIncludeQrChk.checked = custIncludeQr;
      custIncludeQrChk.disabled = isPersonaReadOnly || !qrGateAllowed;
      const custIncludeQrTxt = doc.createElement('span');
      custIncludeQrTxt.textContent = 'Đính kèm QR khi gửi';
      custAttachRow.append(custIncludeQrChk, custIncludeQrTxt);

      const custQrLockHint = doc.createElement('div');
      custQrLockHint.className = 'ops-emv60-qr-lock-hint';
      custQrLockHint.setAttribute('data-customer-qr-lock-hint', 'true');
      custQrLockHint.hidden = true;

      const custQrInlineHost = doc.createElement('div');
      custQrInlineHost.className = 'ops-emv60-qr-inline-host';
      custQrInlineHost.setAttribute('data-customer-qr-inline-host', 'true');
      custQrInlineHost.hidden = !custQrPanelExpanded;

      custPayCard.append(custPayHead, custAttachRow, custQrLockHint, custQrInlineHost);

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

      const custTetFrame = createTetGoldFramePreviewBox(doc, 'customer-tab', [
        custBodyEditor,
        custSigNote
      ]);
      custBodyField.append(custBodyLbl, custTetFrame);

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
      sendCustBtn.textContent = 'Gửi khách';
      sendCustBtn.disabled = isPersonaReadOnly || isCtvSession;

      const backDetailBtn = doc.createElement('button');
      backDetailBtn.type = 'button';
      backDetailBtn.className = 'ops-btn ops-btn-outline';
      backDetailBtn.style.marginTop = '8px';
      backDetailBtn.style.width = '100%';
      backDetailBtn.textContent = 'Quay lại';
      backDetailBtn.addEventListener('click', goBack);

      function syncCustQrPanelUi() {
        custQrInlineHost.hidden = !custQrPanelExpanded;
        custToggleQrBtn.textContent = custQrPanelExpanded ? 'Thu gọn khung' : 'Tạo QR';
        custToggleQrBtn.setAttribute('aria-expanded', custQrPanelExpanded ? 'true' : 'false');
      }

      function syncCustomerSendGuard() {
        const qrNeedsUpdate = Boolean(
          custQrState.isDirty
          || custQrState.isUpdating
          || !custQrState.hasConfirmedQr
        );
        const lockAttachToggle = Boolean(
          isPersonaReadOnly
          || isCtvSession
          || !qrGateAllowed
          || custQrState.isDirty
          || custQrState.isUpdating
        );
        custIncludeQrChk.disabled = lockAttachToggle;
        const blockedByQr = Boolean(custIncludeQr && qrNeedsUpdate);
        sendCustBtn.disabled = Boolean(isPersonaReadOnly || isCtvSession || isSendingCustomer || blockedByQr);
        if (blockedByQr) {
          const msg = custQrState.isUpdating
            ? 'Đang cập nhật mã QR thanh toán — vui lòng chờ hoàn tất trước khi gửi khách.'
            : 'Vui lòng bấm "Cập nhật QR" để xác nhận số tiền mới trước khi gửi khách.';
          sendCustBtn.title = msg;
          custQrLockHint.textContent = msg;
          custQrLockHint.hidden = false;
        } else {
          sendCustBtn.title = '';
          custQrLockHint.textContent = '';
          custQrLockHint.hidden = true;
        }
      }

      function ensureCustomerQrMounted() {
        if (isCtvSession || activeCustomerQrCtrl) return;
        const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
          || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
          || [];
        activeCustomerQrCtrl = mountInlineOrderPaymentQr({
          container: custQrInlineHost,
          order: custOrderMeta,
          dataEnv,
          bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [],
          allowOverRemaining: false,
          autoGenerate: true,
          hideHeader: true,
          opsClient: ctx.client,
          payerType: String(detailOrderObj.customerType || '').trim().toUpperCase() === 'CTV' ? 'CTV' : 'CUSTOMER',
          touchpoint: 'customer_email_preview',
          doc,
          onToast: typeof ctx.onToast === 'function' ? ctx.onToast : null,
          onCollapse: () => {
            custQrPanelExpanded = false;
            syncCustQrPanelUi();
          },
          onStateChange: (nextQrState) => {
            custQrState = { ...custQrState, ...nextQrState };
            if (nextQrState.hasConfirmedQr && Number(nextQrState.confirmedAmount) > 0) {
              custQrAmount = Math.round(Number(nextQrState.confirmedAmount));
            }
            syncCustomerSendGuard();
          }
        });
      }

      custToggleQrBtn.addEventListener('click', () => {
        if (!qrGateAllowed) return;
        custQrPanelExpanded = !custQrPanelExpanded;
        if (custQrPanelExpanded) {
          ensureCustomerQrMounted();
        }
        syncCustQrPanelUi();
      });

      custIncludeQrChk.addEventListener('change', () => {
        if (custIncludeQrChk.disabled) return;
        custIncludeQr = Boolean(custIncludeQrChk.checked);
        syncCustomerSendGuard();
      });

      const isStaticBlockedQrGate = !qrGateAllowed && (
        qrGate.error === 'ORDER_CODE_REQUIRED'
        || qrGate.error === 'ORDER_PENDING_PRICE'
        || qrGate.error === 'ORDER_ALREADY_PAID'
      );
      if (!isCtvSession && isStaticBlockedQrGate) {
        ensureCustomerQrMounted();
      }
      syncCustQrPanelUi();
      syncCustomerSendGuard();

      custActionsRow.append(copyCustBtn, sendCustBtn);
      if (custSenderField) {
        custMailCard.append(custMailTitle, custFeedbackBox, custSenderField, custToField, custCcNote, custSubjField, custBodyField);
      } else {
        custMailCard.append(custMailTitle, custFeedbackBox, custToField, custCcNote, custSubjField, custBodyField);
      }
      const custFooterCard = doc.createElement('div');
      custFooterCard.className = 'ops-qv9-card';
      custFooterCard.append(custActionsRow, backDetailBtn);
      customerPanel.append(custMailCard, custPayCard, custFooterCard);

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
            const cSigDisabled = cRes.hasSalesSignature === false;
            populateSalesSignatureNotice(doc, custSigNote, {
              hasSignature: Boolean(cRes.hasSalesSignature),
              signatureHtml: cSigDisabled ? '' : (cRes.salesSignatureHtml || preview.salesSignatureHtml || ''),
              signatureImages: cSigDisabled
                ? []
                : (Array.isArray(cRes.salesSignatureImages)
                  ? cRes.salesSignatureImages
                  : (Array.isArray(preview.salesSignatureImages) ? preview.salesSignatureImages : [])),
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
        if (isPersonaReadOnly || isCtvSession || isSendingCustomer) return;
        if (custIncludeQr && (custQrState.isDirty || custQrState.isUpdating || !custQrState.hasConfirmedQr)) {
          custFeedbackBox.hidden = false;
          custFeedbackBox.className = 'ops-alert ops-alert-amber';
          custFeedbackBox.textContent = 'Vui lòng bấm "Cập nhật QR" để xác nhận số tiền mới trước khi gửi email khách.';
          syncCustomerSendGuard();
          return;
        }
        custFeedbackBox.hidden = true;
        const to = custToInput.value.trim().toLowerCase();
        if (!to || !to.includes('@')) {
          custFeedbackBox.hidden = false;
          custFeedbackBox.className = 'ops-alert ops-alert-red';
          custFeedbackBox.textContent = 'Vui lòng nhập email khách hàng hợp lệ trước khi gửi.';
          custToInput.focus();
          return;
        }
        isSendingCustomer = true;
        sendCustBtn.disabled = true;
        sendCustBtn.textContent = 'Đang gửi...';
        try {
          const scrubSendNeedles = [
            leakedAccountingNote,
            latestCustomerOrder.accountingNote,
            latestCustomerOrder.internalNote,
            latestCustomerOrder.supplierNote
          ];
          const confirmedAmtToSend = custIncludeQr
            ? Math.round(Number(custQrState.confirmedAmount || custQrAmount) || 0)
            : 0;
          const res = await ctx.client.sendCustomerEmail({
            orderCode,
            to,
            subject: sanitizeCustomerEmailText(custSubjInput.value.trim(), scrubSendNeedles),
            bodyText: sanitizeCustomerEmailText(custBodyEditor.value.trim(), scrubSendNeedles),
            includeQr: custIncludeQr,
            ...(custIncludeQr && confirmedAmtToSend > 0 ? { qrAmount: confirmedAmtToSend } : {}),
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
          isSendingCustomer = false;
          if (!destroyed) {
            sendCustBtn.textContent = 'Gửi khách';
            syncCustomerSendGuard();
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
        if (!isSup) {
          if (!activeCustomerQrCtrl && !isCtvSession) {
            ensureCustomerQrMounted();
          }
          refreshCustomerPreviewData({ forceDetailRefresh: fromTabClick });
        }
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
    } catch (err) {
      if (destroyed) return;
      destroyActiveCustomerQrCtrl();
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
    destroyActiveCustomerQrCtrl();
  };
}

// ============================================================================
// v6.11.69 — Shared Attachment Picker, CHOT HTML Customer Preview,
//            openSupplierReplyModal (09-Phan-hoi-NCC-gon) &
//            openCustomerEmailModal (16/17-CHOT + 18..21)
// ============================================================================

const MAX_EMAIL_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_EMAIL_TOTAL_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv'
]);
const ALLOWED_ATTACHMENT_EXT_MAP = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  csv: 'text/csv'
});

const OFFICIAL_CUSTOMER_BANK_INFO = Object.freeze({
  bankName: 'MB Bank · Chi nhánh Việt Trì',
  accountNumber: '9991995119999',
  accountHolder: 'CTY TNHH TIMES TRAVEL VIET NAM'
});

const INTERNAL_CC_OPTIONS = Object.freeze([
  { email: 'founder@timestravel.vn', shortLabel: 'founder' },
  { email: 'agm.timestravel@gmail.com', shortLabel: 'agm' },
  { email: 'dieuhanh.timestravel@gmail.com', shortLabel: 'dieuhanh' }
]);

const VN_WEEKDAYS = Object.freeze([
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy'
]);

const PHONE_SCRUB_RE = /(?:\+?84|0)(?:[\s.\-()]?\d){8,10}\b/g;

function escapeHtmlAttrAndText(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createCheckmarkSvg(doc, size = 12) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = doc.createElementNS(ns, 'path');
  p.setAttribute('d', 'M3.2 8.4l3.1 3.1 6.5-6.8');
  svg.appendChild(p);
  return svg;
}

function resolveModalMountRoot(doc) {
  return doc.getElementById('tt-ops-root') || doc.body;
}

function resolveAttachmentMime(file) {
  const rawMime = String(file?.type || '').trim().toLowerCase();
  if (rawMime && ALLOWED_ATTACHMENT_MIMES.has(rawMime)) {
    return rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  }
  const name = String(file?.name || '').trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  if (ext && ALLOWED_ATTACHMENT_EXT_MAP[ext]) {
    return ALLOWED_ATTACHMENT_EXT_MAP[ext];
  }
  return '';
}

function bytesToBase64(bytes) {
  if (!bytes || !bytes.length) return '';
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  if (typeof globalThis.btoa === 'function') return globalThis.btoa(bin);
  if (typeof globalThis.Buffer !== 'undefined') return globalThis.Buffer.from(bytes).toString('base64');
  return '';
}

function readFileToBase64Strict(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('Tệp không hợp lệ.'));
      return;
    }
    const FileReaderCtor = globalThis.FileReader;
    if (typeof FileReaderCtor === 'function') {
      try {
        const reader = new FileReaderCtor();
        reader.onload = () => {
          const str = String(reader.result || '');
          const comma = str.indexOf(',');
          const b64 = (comma >= 0 ? str.slice(comma + 1) : str).replace(/\s+/g, '');
          if (!b64) {
            reject(new Error(`Không thể đọc dữ liệu tệp "${file.name || 'tệp'}".`));
            return;
          }
          resolve(b64);
        };
        reader.onerror = () => {
          reject(new Error(`Đọc tệp "${file.name || 'tệp'}" thất bại. Vui lòng thử lại.`));
        };
        reader.readAsDataURL(file);
        return;
      } catch (_) {
        // Fallback below if synthetic File object in test doesn't satisfy native FileReader
      }
    }
    if (typeof file.arrayBuffer === 'function') {
      Promise.resolve(file.arrayBuffer())
        .then((buf) => {
          const b64 = bytesToBase64(new Uint8Array(buf));
          if (!b64) reject(new Error(`Không thể đọc dữ liệu tệp "${file.name || 'tệp'}".`));
          else resolve(b64);
        })
        .catch(() => reject(new Error(`Đọc tệp "${file.name || 'tệp'}" thất bại.`)));
      return;
    }
    reject(new Error(`Trình duyệt không đọc được tệp "${file.name || 'tệp'}".`));
  });
}

function openAttachmentPreviewOverlay(doc, att) {
  if (!doc || !att) return;
  const mountRoot = resolveModalMountRoot(doc);
  if (!mountRoot) return;
  const existing = doc.querySelector('[data-ops-modal="attachment-preview"]');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const backdrop = doc.createElement('div');
  backdrop.className = 'ops-v69-modal-backdrop is-preview-layer';
  backdrop.setAttribute('data-ops-modal', 'attachment-preview');
  backdrop.style.zIndex = '99980';

  const card = doc.createElement('div');
  card.className = 'ops-v69-preview-card';
  const head = doc.createElement('div');
  head.className = 'ops-v69-modal-head';
  const title = doc.createElement('div');
  title.className = 'ops-v69-preview-title';
  title.textContent = att.filename;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-v69-modal-close';
  closeBtn.setAttribute('aria-label', 'Đóng xem tệp');
  closeBtn.textContent = '\u00d7';
  const close = () => {
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  };
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });
  head.append(title, closeBtn);

  const body = doc.createElement('div');
  body.className = 'ops-v69-preview-body';
  const dataUrl = `data:${att.mimeType};base64,${att.base64}`;
  if (String(att.mimeType || '').startsWith('image/')) {
    const img = doc.createElement('img');
    img.src = dataUrl;
    img.alt = att.filename;
    img.className = 'ops-v69-preview-img';
    body.appendChild(img);
  } else {
    const info = doc.createElement('div');
    info.className = 'ops-v69-preview-file-meta';
    const kb = Math.max(1, Math.round((Number(att.size) || 0) / 1024));
    info.textContent = `${att.filename} (${kb} KB · ${att.mimeType})`;
    const link = doc.createElement('a');
    link.href = dataUrl;
    link.download = att.filename;
    link.className = 'ops-btn ops-btn-outline ops-btn-sm';
    link.textContent = 'Tải / Mở tệp';
    body.append(info, link);
  }

  card.append(head, body);
  backdrop.appendChild(card);
  mountRoot.appendChild(backdrop);
}

export function createEmailAttachmentPicker(doc, { disabled = false, onChange = null } = {}) {
  const attachments = [];
  let isDisabled = Boolean(disabled);
  let lastError = '';

  const rootEl = doc.createElement('div');
  rootEl.className = 'ops-v69-attach-wrap';
  rootEl.setAttribute('data-email-attachment-picker', 'true');

  const row = doc.createElement('div');
  row.className = 'ops-v69-attach-row';

  const fileInput = doc.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.accept = 'image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv';
  fileInput.hidden = true;
  fileInput.disabled = isDisabled;
  fileInput.setAttribute('data-attachment-input', 'true');

  const addBtn = doc.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'ops-v69-attach-btn';
  addBtn.setAttribute('data-action', 'add-email-attachment');
  addBtn.disabled = isDisabled;
  addBtn.textContent = '+ Đính kèm ảnh/tệp';
  addBtn.addEventListener('click', () => {
    if (isDisabled) return;
    fileInput.value = '';
    fileInput.click();
  });

  const chipsWrap = doc.createElement('div');
  chipsWrap.className = 'ops-v69-attach-chips';
  chipsWrap.setAttribute('data-attachment-list', 'true');

  const errEl = doc.createElement('div');
  errEl.className = 'ops-v69-attach-error';
  errEl.setAttribute('data-attachment-error', 'true');
  errEl.setAttribute('role', 'alert');
  errEl.hidden = true;

  function setError(msg) {
    lastError = String(msg || '').trim();
    errEl.textContent = lastError;
    errEl.hidden = !lastError;
  }

  function renderChips() {
    chipsWrap.innerHTML = '';
    for (let i = 0; i < attachments.length; i += 1) {
      const att = attachments[i];
      const chip = doc.createElement('div');
      chip.className = 'ops-v69-attach-chip';
      chip.setAttribute('data-attachment-chip', att.filename);

      const nameBtn = doc.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'ops-v69-attach-chip-name';
      nameBtn.setAttribute('data-action', 'preview-attachment');
      nameBtn.title = `Xem ${att.filename}`;
      nameBtn.textContent = att.filename;
      nameBtn.addEventListener('click', () => openAttachmentPreviewOverlay(doc, att));

      const rmBtn = doc.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'ops-v69-attach-chip-rm';
      rmBtn.setAttribute('data-action', 'remove-attachment');
      rmBtn.setAttribute('aria-label', `Xóa tệp ${att.filename}`);
      rmBtn.disabled = isDisabled;
      rmBtn.textContent = '\u00d7';
      rmBtn.addEventListener('click', () => {
        if (isDisabled) return;
        const idx = attachments.indexOf(att);
        if (idx >= 0) attachments.splice(idx, 1);
        setError('');
        renderChips();
        if (typeof onChange === 'function') onChange(attachments.slice());
      });

      chip.append(nameBtn, rmBtn);
      chipsWrap.appendChild(chip);
    }
  }

  async function addFiles(fileList) {
    if (isDisabled) return { ok: false, added: 0, error: 'Đang ở chế độ chỉ đọc.' };
    const files = Array.from(fileList || []);
    if (!files.length) return { ok: true, added: 0, error: '' };
    setError('');

    const errors = [];
    let added = 0;
    let totalBytes = attachments.reduce((s, a) => s + (Number(a.size) || 0), 0);

    for (const file of files) {
      const filename = String(file?.name || '').trim() || 'tep-dinh-kem';
      const mimeType = resolveAttachmentMime(file);
      const size = Number(file?.size ?? 0);
      if (!mimeType) {
        errors.push(`Tệp "${filename}" không đúng định dạng cho phép (ảnh, PDF, Word, Excel).`);
        continue;
      }
      if (!Number.isFinite(size) || size <= 0) {
        errors.push(`Tệp "${filename}" rỗng hoặc không hợp lệ.`);
        continue;
      }
      if (size > MAX_EMAIL_ATTACHMENT_BYTES) {
        errors.push(`Tệp "${filename}" vượt quá giới hạn 5MB.`);
        continue;
      }
      if (totalBytes + size > MAX_EMAIL_TOTAL_ATTACHMENT_BYTES) {
        errors.push(`Tổng dung lượng tệp đính kèm vượt quá 15MB.`);
        continue;
      }
      try {
        const base64 = await readFileToBase64Strict(file);
        const approxBytes = Math.floor((base64.length * 3) / 4);
        if (approxBytes > MAX_EMAIL_ATTACHMENT_BYTES) {
          errors.push(`Tệp "${filename}" vượt quá giới hạn 5MB sau mã hóa.`);
          continue;
        }
        attachments.push({ filename, mimeType, base64, size });
        totalBytes += size;
        added += 1;
      } catch (err) {
        errors.push(err?.message || `Không thể đọc tệp "${filename}".`);
      }
    }

    renderChips();
    if (errors.length) {
      setError(errors.join(' '));
    }
    if (added > 0 && typeof onChange === 'function') {
      onChange(attachments.slice());
    }
    return { ok: errors.length === 0, added, error: errors.join(' ') };
  }

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length > 0) {
      addFiles(fileInput.files);
    }
  });

  row.append(addBtn, fileInput, chipsWrap);
  rootEl.append(row, errEl);

  return {
    rootEl,
    fileInput,
    addFiles,
    getAttachments: () => attachments.map((a) => ({
      filename: a.filename,
      mimeType: a.mimeType,
      base64: a.base64,
      size: a.size
    })),
    getError: () => lastError,
    clear: () => {
      attachments.length = 0;
      setError('');
      renderChips();
      if (typeof onChange === 'function') onChange([]);
    },
    setDisabled: (flag) => {
      isDisabled = Boolean(flag);
      addBtn.disabled = isDisabled;
      fileInput.disabled = isDisabled;
      renderChips();
    }
  };
}

function scrubPhoneFromGuestName(rawName) {
  const cleaned = String(rawName || '')
    .replace(PHONE_SCRUB_RE, ' ')
    .replace(/[-–—|•·/(),]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned;
}

export function scrubCustomerPreviewText(rawText, leakedNeedles = []) {
  const base = sanitizeCustomerEmailText(rawText, leakedNeedles);
  return base
    .replace(PHONE_SCRUB_RE, '')
    .replace(/\b(?:UNC[\-_]?\d*|DNC\d{3,}|PC\d{3,}|PT\d{3,}|PTC\d{3,}|VOUCHER[\-_][A-Z0-9\-]+)\b/gi, '')
    .replace(/\b(?:UNC|phiếu\s*chi|phiếu\s*thu|đề\s*nghị\s*chi|giá\s*NET|tổng\s*NET|giá\s*vốn|lợi\s*nhuận|hoa\s*hồng|commission|unitNet|totalNet)\b[^\n]*/giu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatIsoDateWithWeekdayVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return { dateStr: '', weekdayStr: '' };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  const wd = VN_WEEKDAYS[dt.getUTCDay()] || '';
  return {
    dateStr: `${m[3]}/${m[2]}/${m[1]}`,
    weekdayStr: wd
  };
}

function formatChotBedLabel(item = {}) {
  const lines = Array.isArray(item.roomLines) ? item.roomLines : [];
  const parts = [];
  for (const rl of lines) {
    if (!rl || typeof rl !== 'object') continue;
    const raw = formatBedLabelForCustomer(rl);
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (lower === 'double') parts.push('Giường đôi (Double)');
    else if (lower === 'twin') parts.push('2 giường đơn (Twin)');
    else parts.push(raw);
  }
  const uniq = Array.from(new Set(parts.filter(Boolean)));
  return uniq.join(' · ');
}

function formatChotRoomSummary(item = {}, order = {}) {
  const lines = Array.isArray(item.roomLines) ? item.roomLines : [];
  if (lines.length === 1) {
    const r = lines[0];
    const qty = Math.max(1, Math.floor(Number(r.qty ?? r.rooms ?? 1) || 1));
    const name = String(r.roomName || r.label || item.roomSummary || 'Hạng phòng tiêu chuẩn').trim();
    return `${qty} phòng ${name}`;
  }
  if (lines.length > 1) {
    return lines
      .map((r) => `${Math.max(1, Math.floor(Number(r.qty ?? r.rooms ?? 1) || 1))} phòng ${String(r.roomName || r.label || 'Hạng phòng').trim()}`)
      .join(' · ');
  }
  const fallbackName = String(item.roomSummary || order.roomSummary || '').trim();
  const fallbackQty = Math.max(1, Math.floor(Number(item.roomsCount || 1) || 1));
  return fallbackName ? `${fallbackQty} phòng ${fallbackName}` : '';
}

function formatChotPaxSummary(item = {}) {
  const adults = Math.max(0, Math.floor(Number(item.adults) || 0));
  const children = Math.max(0, Math.floor(Number(item.children) || 0));
  const infants = Math.max(0, Math.floor(Number(item.infants) || 0));
  const parts = [];
  if (adults > 0) parts.push(`${adults} người lớn`);
  if (children > 0) {
    const ages = formatChildAgesForEmail(item.childAgesText ?? item.childAges ?? '')
      || String(item.childAgesPublic?.join?.(', ') || item.childAgesRaw || '').trim();
    parts.push(ages ? `${children} trẻ em (${ages})` : `${children} trẻ em`);
  }
  if (infants > 0) parts.push(`${infants} em bé`);
  return parts.join(' · ');
}

function formatVndSpaceD(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  return `${formatVndNumberDots(n)} đ`;
}

/**
 * v6.11.70 (Group 4) — Canonical current supplier CODE resolver for an item/order.
 * Checks item.supplierCodeRef -> item.supplierCodes[0] -> item.bookingCode ->
 * item.confirmationCode -> item.code, then (when single/primary/matching item)
 * order.supplierCodeRef -> order.primarySupplierCodeRef -> order.supplierCodes[0].
 */
export function resolveCurrentItemSupplierCode(item = {}, order = {}, items = []) {
  const clean = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v).trim();
    return s && s !== '—' && s !== '-' ? s : '';
  };
  const firstFromList = (arr) => {
    if (!Array.isArray(arr)) return '';
    for (const el of arr) {
      const s = clean(el);
      if (s) return s;
    }
    return '';
  };
  const fromItem = clean(item?.supplierCodeRef)
    || firstFromList(item?.supplierCodes)
    || clean(item?.bookingCode)
    || clean(item?.confirmationCode)
    || clean(item?.code);
  if (fromItem) return fromItem;

  const activeList = Array.isArray(items)
    ? items.filter((it) => it && typeof it === 'object' && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
    : [];
  const itemId = clean(item?.itemId || item?.id);
  const primaryItemId = clean(order?.primaryItemId);
  const isSingleOrPrimary = activeList.length <= 1
    || (primaryItemId && itemId && itemId === primaryItemId)
    || (
      !primaryItemId
      && activeList.length > 0
      && clean(activeList[0]?.itemId || activeList[0]?.id) === itemId
      && !activeList.slice(1).some((other) => Boolean(
        clean(other?.supplierCodeRef)
        || firstFromList(other?.supplierCodes)
        || clean(other?.bookingCode)
        || clean(other?.confirmationCode)
        || clean(other?.code)
      ))
    );

  if (isSingleOrPrimary) {
    return clean(order?.supplierCodeRef)
      || clean(order?.primarySupplierCodeRef)
      || firstFromList(order?.supplierCodes);
  }
  return '';
}

function resolveSupplierCodeForModal(item = {}, order = {}, items = []) {
  return resolveCurrentItemSupplierCode(item, order, items);
}

export const DEFAULT_SPECIAL_REQUEST_DISCLAIMER = 'Các yêu cầu đặc biệt được ghi nhận và sẽ đáp ứng tuỳ tình trạng phòng.';

const INTERNAL_PHONE_HINT_RE_CLIENT = /\b(?:sales|ctv|zalo|n[oộ]i\s*b[oộ]|kh[aá]ch\s*h[aà]ng|net|unc|commission|hoa\s*h[oồ]ng)\b/iu;

const HOTEL_PIN_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6B7280" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:5px;" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const HOTEL_PHONE_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6B7280" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:5px;" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';

function normalizePhoneDigitsClient(raw) {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

function collectPhoneDigitsClient(raw) {
  const out = [];
  const text = String(raw || '');
  if (!text) return out;
  const matches = text.match(/(?:\+?\d[\d\s.\-()]{6,18}\d)/g) || [];
  for (const m of matches) {
    const d = normalizePhoneDigitsClient(m);
    if (d.length >= 8 && d.length <= 15) out.push(d);
  }
  return out;
}

function sanitizePublicHotelPhoneClient(rawPhone, {
  order = {},
  item = {},
  supplier = null,
  blockedPhones = [],
  allowedPublicPhones = []
} = {}) {
  const rawStr = String(rawPhone ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!rawStr) return '';
  if (INTERNAL_PHONE_HINT_RE_CLIENT.test(rawStr)) return '';
  if (/\b(?:UNC[\-_]?\d*|DNC\d{3,}|PC\d{3,}|PT\d{3,}|PTC\d{3,}|VOUCHER[\-_][A-Z0-9\-]+|giá\s*NET|lợi\s*nhuận|hoa\s*hồng)\b/iu.test(rawStr)) {
    return '';
  }
  const cleaned = rawStr.replace(/[^0-9+\-.\s()]/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const digits = normalizePhoneDigitsClient(cleaned);
  if (!digits || digits.length < 8 || digits.length > 15) return '';

  const allowedDigits = new Set();
  for (const src of [
    ...(Array.isArray(allowedPublicPhones) ? allowedPublicPhones : [allowedPublicPhones]),
    supplier?.publicHotelPhone,
    supplier?.hotelPublicPhone,
    item?.hotelPublicPhone,
    item?.publicHotelPhone,
    item?.hotelHotline,
    order?.hotelPublicPhone
  ]) {
    for (const d of collectPhoneDigitsClient(src)) allowedDigits.add(d);
  }

  const blockedDigits = new Set();
  const addBlocked = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      for (const v of val) addBlocked(v);
      return;
    }
    if (typeof val === 'object') {
      addBlocked(val.phone);
      addBlocked(val.hotline);
      addBlocked(val.zalo);
      addBlocked(val.mobile);
      return;
    }
    for (const d of collectPhoneDigitsClient(val)) blockedDigits.add(d);
  };
  addBlocked(blockedPhones);
  addBlocked(order?.guestPhone);
  addBlocked(order?.phone);
  addBlocked(order?.ctvPhone);
  addBlocked(order?.salesPhone);
  addBlocked(order?.operatorPhone);
  addBlocked(item?.guestPhone);
  addBlocked(item?.salesPhone);
  if (supplier) {
    for (const supInternal of [supplier.phone, supplier.phoneRawText]) {
      for (const d of collectPhoneDigitsClient(supInternal)) {
        if (!allowedDigits.has(d)) blockedDigits.add(d);
      }
    }
  }
  if (blockedDigits.has(digits)) return '';
  return cleaned;
}

function formatInlineCheckInTimeVi(rawTime) {
  const s = String(rawTime || '').replace(/[\r\n]+/g, ' ').trim();
  if (!s) return '';
  if (/^(?:t[ừu]|sau|nh[ậa]n)/iu.test(s)) return s;
  return `Từ ${s}`;
}

function formatInlineCheckOutTimeVi(rawTime) {
  const s = String(rawTime || '').replace(/[\r\n]+/g, ' ').trim();
  if (!s) return '';
  if (/^(?:tr[ưu][ớo]c|tr[ảa])/iu.test(s)) return s;
  return `Trước ${s}`;
}

function buildDateSublineClient(weekdayStr, inlineTimeText) {
  return [String(weekdayStr || '').trim(), String(inlineTimeText || '').trim()].filter(Boolean).join(' · ');
}

function buildDefaultSpecialRequestWithDisclaimer(rawReq, scrubNeedles = []) {
  const cleaned = scrubCustomerPreviewText(String(rawReq || ''), scrubNeedles);
  if (!cleaned) return DEFAULT_SPECIAL_REQUEST_DISCLAIMER;
  if (/t[uùỳy]\s*t[ìi]nh\s*tr[ạa]ng\s*ph[òo]ng/iu.test(cleaned)) return cleaned;
  return `${cleaned}\n${DEFAULT_SPECIAL_REQUEST_DISCLAIMER}`;
}

function resolveDynamicClosingWishClient({
  explicitWish = '',
  renderedItems = [],
  order = {},
  hydratedMetaMap = null,
  scrubNeedles = []
} = {}) {
  const custom = scrubCustomerPreviewText(String(explicitWish || ''), scrubNeedles).replace(/[\r\n]+/g, ' ').trim();
  if (custom) return custom;

  const regionMap = new Map();
  const addRegion = (raw) => {
    const clean = scrubCustomerPreviewText(String(raw || ''), scrubNeedles).replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return;
    const normKey = clean.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!regionMap.has(normKey)) regionMap.set(normKey, clean);
  };

  for (const it of renderedItems) {
    const iid = String(it?.itemId || it?.id || '').trim();
    const hm = (iid && hydratedMetaMap && hydratedMetaMap.get(iid)) || null;
    addRegion(
      it?.hotelRegion
      || it?.supplierRegion
      || it?.region
      || it?.province
      || it?.destination
      || hm?.region
      || ''
    );
  }
  if (regionMap.size === 0) {
    addRegion(order?.destination || order?.region || order?.hotelRegion || '');
  }
  if (regionMap.size === 1) {
    const [onlyRegion] = Array.from(regionMap.values());
    return `Chúc anh/chị có một kỳ nghỉ trọn vẹn tại ${onlyRegion}!`;
  }
  return 'Chúc anh/chị có một kỳ nghỉ trọn vẹn!';
}

export function buildCustomerChotHtmlPreview({
  order = {},
  item = {},
  items = [],
  mode = 'confirm',
  requestedAmount = null,
  customIntro = '',
  customSpecialRequest = null,
  displayOverrides = null,
  includeQr = false,
  qrSvgHtml = '',
  qrPayload = '',
  showAllItems = false,
  hydratedHotelMetaByItemId = null,
  blockedPhones = []
} = {}) {
  const safeOrder = stripAccountingNoteObject(order && typeof order === 'object' ? order : {});
  const ov = displayOverrides && typeof displayOverrides === 'object' ? displayOverrides : {};
  const orderCode = String(safeOrder.orderCode || '').trim().toUpperCase();
  const activeItems = Array.isArray(items) && items.length
    ? items.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
    : (item && Object.keys(item).length ? [item] : []);
  const primaryItem = (item && Object.keys(item).length ? item : activeItems[0]) || {};
  const renderedItems = (showAllItems === true || (!item?.itemId && !item?.id && activeItems.length > 1)) && activeItems.length > 1
    ? activeItems
    : [primaryItem];

  const scrubNeedles = [
    order?.accountingNote,
    order?.internalNote,
    order?.supplierNote,
    order?.guestPhone,
    order?.phone,
    order?.ctvPhone,
    order?.salesPhone,
    primaryItem?.verifiedSupplierEmail,
    primaryItem?.bookingEmailOverride,
    ...(Array.isArray(primaryItem?.supplierCc) ? primaryItem.supplierCc : []),
    ...(Array.isArray(primaryItem?.bookingCcOverride) ? primaryItem.bookingCcOverride : [])
  ].filter((x) => typeof x === 'string' && x.trim().length >= 3);

  const rawCodeOverride = ov.code !== undefined ? String(ov.code ?? '').trim() : null;
  const code = rawCodeOverride !== null
    ? scrubCustomerPreviewText(rawCodeOverride, scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
    : resolveSupplierCodeForModal(primaryItem, safeOrder, activeItems);
  const hasCode = renderedItems.length > 1
    ? renderedItems.some((it) => Boolean(resolveSupplierCodeForModal(it, safeOrder, activeItems)))
    : Boolean(code);
  const wantsPayment = mode === 'confirm_payment' || mode === 'initial_payment';
  const effectiveMode = hasCode
    ? (wantsPayment ? 'confirm_payment' : 'confirm')
    : (wantsPayment ? 'initial_payment' : 'initial');
  const isPaymentTemplate = Boolean(wantsPayment);

  const rawGuestSource = ov.guestRepName !== undefined && String(ov.guestRepName).trim() !== ''
    ? String(ov.guestRepName)
    : String(safeOrder.guestRepName || safeOrder.customerName || '');
  const rawGuest = scrubCustomerPreviewText(scrubPhoneFromGuestName(rawGuestSource), scrubNeedles);
  const hasNamedGuest = Boolean(rawGuest && !/^chờ bổ sung$/i.test(rawGuest));
  const guestDisplay = hasNamedGuest ? rawGuest : 'Quý khách';

  const rawSupplierSource = ov.supplierName !== undefined && String(ov.supplierName).trim() !== ''
    ? String(ov.supplierName)
    : String(primaryItem.supplierName || primaryItem.title || safeOrder.primaryServiceName || 'Dịch vụ Times Travel');
  const supplierName = scrubCustomerPreviewText(rawSupplierSource, scrubNeedles) || 'Dịch vụ Times Travel';
  const supplierShort = supplierName.length > 42 ? `${supplierName.slice(0, 39)}...` : supplierName;

  const rawSpecial = ov.specialRequestText !== undefined
    ? scrubCustomerPreviewText(String(ov.specialRequestText), scrubNeedles)
    : (customSpecialRequest !== null && customSpecialRequest !== undefined
      ? scrubCustomerPreviewText(String(customSpecialRequest), scrubNeedles)
      : buildDefaultSpecialRequestWithDisclaimer(
        primaryItem.customerSpecialRequest || primaryItem.specialRequest || primaryItem.guestRequest || '',
        scrubNeedles
      ));
  const specialRequestText = rawSpecial;

  const defaultGreetingLine = `Kính gửi anh/chị ${guestDisplay},`;
  const customGreetingLine = ov.greeting !== undefined && String(ov.greeting).trim() !== ''
    ? scrubCustomerPreviewText(String(ov.greeting), scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
    : '';
  const greetingLine = customGreetingLine || defaultGreetingLine;

  const footerNoteText = ov.footerNote !== undefined && String(ov.footerNote).trim() !== ''
    ? scrubCustomerPreviewText(String(ov.footerNote), scrubNeedles)
    : '';

  const closingWish = resolveDynamicClosingWishClient({
    explicitWish: ov.closingWish || '',
    renderedItems,
    order: safeOrder,
    hydratedMetaMap: hydratedHotelMetaByItemId,
    scrubNeedles
  });

  const rawTransferContent = ov.transferContent !== undefined && String(ov.transferContent).trim() !== ''
    ? scrubCustomerPreviewText(String(ov.transferContent), scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
    : '';
  const transferContent = rawTransferContent || orderCode;

  const totalReceivable = parsePosMoneyClient(safeOrder.totalReceivable);
  const actualReceived = Math.max(0, Math.round(Number(safeOrder.actualReceived) || 0));
  const customerRefundPaid = Math.max(0, Math.round(Number(safeOrder.customerRefundPaid) || 0));
  const netReceived = Math.max(0, actualReceived - customerRefundPaid);
  const remainingReceivable = safeOrder.remainingReceivable !== undefined && safeOrder.remainingReceivable !== null
    ? Math.max(0, Math.round(Number(safeOrder.remainingReceivable) || 0))
    : Math.max(0, totalReceivable - netReceived);
  const effectiveReqSource = ov.paymentAmountVnd !== undefined && ov.paymentAmountVnd !== null && String(ov.paymentAmountVnd).trim() !== ''
    ? Number(ov.paymentAmountVnd)
    : (requestedAmount !== null && requestedAmount !== undefined ? Number(requestedAmount) : remainingReceivable);
  const payAmount = Math.max(0, Math.round(Number(effectiveReqSource) || 0));

  const title = hasCode ? 'Xác nhận đặt phòng' : 'Thông tin đặt phòng';
  const introText = scrubCustomerPreviewText(
    customIntro || (hasCode
      ? 'Times Travel xin xác nhận thông tin đặt phòng của anh/chị.'
      : 'Times Travel gửi anh/chị thông tin đặt phòng dự kiến (đang chờ mã xác nhận từ khách sạn).'),
    scrubNeedles
  );

  const subject = scrubCustomerPreviewText(
    hasCode
      ? (isPaymentTemplate
        ? `Xác nhận đặt phòng & thanh toán | ${supplierShort} | ${orderCode}`
        : `Xác nhận đặt phòng | ${supplierShort} | ${orderCode}`)
      : (isPaymentTemplate
        ? `Thông tin đặt phòng & yêu cầu thanh toán | ${supplierShort} | ${orderCode}`
        : `Thông tin đặt phòng | ${supplierShort} | ${orderCode}`),
    scrubNeedles
  );

  const buildHotelBlockModel = (it, idx) => {
    const isPrimary = idx === 0;
    const iid = String(it?.itemId || it?.id || '').trim();
    const hMeta = (iid && hydratedHotelMetaByItemId && hydratedHotelMetaByItemId.get(iid)) || null;

    const blockSupplierName = (isPrimary && ov.supplierName !== undefined && String(ov.supplierName).trim() !== '')
      ? scrubCustomerPreviewText(String(ov.supplierName), scrubNeedles) || 'Dịch vụ Times Travel'
      : (scrubCustomerPreviewText(String(it?.supplierName || it?.title || (isPrimary ? safeOrder.primaryServiceName : '') || 'Dịch vụ Times Travel'), scrubNeedles) || 'Dịch vụ Times Travel');

    const rawAddr = (isPrimary && ov.hotelAddress !== undefined)
      ? String(ov.hotelAddress)
      : String(it?.hotelAddress || it?.supplierAddress || it?.address || hMeta?.address || (isPrimary ? safeOrder.hotelAddress : '') || '');
    const hotelAddress = scrubCustomerPreviewText(rawAddr, scrubNeedles).replace(/[\r\n]+/g, ' ').trim();

    const rawPhone = (isPrimary && ov.hotelPublicPhone !== undefined)
      ? String(ov.hotelPublicPhone)
      : String(it?.hotelPublicPhone || it?.publicHotelPhone || it?.hotelHotline || hMeta?.publicHotelPhone || (isPrimary ? safeOrder.hotelPublicPhone : '') || '');
    const hotelPublicPhone = sanitizePublicHotelPhoneClient(rawPhone, {
      order,
      item: it,
      supplier: hMeta?.supplier || null,
      blockedPhones,
      allowedPublicPhones: hMeta?.publicHotelPhone ? [hMeta.publicHotelPhone] : []
    });

    const blockCode = (isPrimary && rawCodeOverride !== null)
      ? code
      : resolveSupplierCodeForModal(it, renderedItems.length === 1 ? safeOrder : {}, activeItems);
    const blockHasCode = Boolean(blockCode);

    const ciIso = String(it?.checkIn || (isPrimary ? safeOrder.checkIn : '') || '').slice(0, 10);
    const coIso = String(it?.checkOut || (isPrimary ? safeOrder.checkOut : '') || '').slice(0, 10);
    const ciObj = formatIsoDateWithWeekdayVi(ciIso);
    const coObj = formatIsoDateWithWeekdayVi(coIso);
    const nights = Math.max(1, Number(it?.nights) || diffIsoNightsClient(ciIso, coIso) || 1);

    // STRICT NO-GUESS: Only use verified or Sales-entered check-in / check-out time!
    const verifiedCiTime = (isPrimary && ov.checkInTime !== undefined)
      ? scrubCustomerPreviewText(String(ov.checkInTime), scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
      : scrubCustomerPreviewText(String(it?.checkInTime || hMeta?.checkInTime || ''), scrubNeedles).replace(/[\r\n]+/g, ' ').trim();
    const verifiedCoTime = (isPrimary && ov.checkOutTime !== undefined)
      ? scrubCustomerPreviewText(String(ov.checkOutTime), scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
      : scrubCustomerPreviewText(String(it?.checkOutTime || hMeta?.checkOutTime || ''), scrubNeedles).replace(/[\r\n]+/g, ' ').trim();

    const checkInSubline = buildDateSublineClient(ciObj.weekdayStr, formatInlineCheckInTimeVi(verifiedCiTime));
    const checkOutSubline = buildDateSublineClient(coObj.weekdayStr, formatInlineCheckOutTimeVi(verifiedCoTime));

    const defaultStayDatesText = (ciObj.dateStr || coObj.dateStr)
      ? `${ciObj.dateStr || '—'}${ciObj.weekdayStr ? ` (${ciObj.weekdayStr})` : ''} - ${coObj.dateStr || '—'}${coObj.weekdayStr ? ` (${coObj.weekdayStr})` : ''} · ${nights} đêm`
      : '';
    const customStayDatesText = (isPrimary && ov.stayDatesText !== undefined && String(ov.stayDatesText).trim() !== '')
      ? scrubCustomerPreviewText(String(ov.stayDatesText), scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
      : '';
    const isCustomStayDates = Boolean(customStayDatesText && customStayDatesText !== defaultStayDatesText);

    const defaultRoomSummary = formatChotRoomSummary(it, isPrimary ? safeOrder : {});
    const defaultBedSummary = formatChotBedLabel(it);
    const defaultCombinedRoomInfo = [defaultRoomSummary, defaultBedSummary].filter(Boolean).join(' · ');
    const customRoomInfoText = (isPrimary && ov.roomInfoText !== undefined && String(ov.roomInfoText).trim() !== '')
      ? scrubCustomerPreviewText(String(ov.roomInfoText), scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
      : '';
    const isCustomRoomInfo = Boolean(customRoomInfoText && customRoomInfoText !== defaultCombinedRoomInfo);
    const roomText = isCustomRoomInfo ? customRoomInfoText : defaultRoomSummary;
    const bedText = isCustomRoomInfo ? '' : defaultBedSummary;

    const defaultPaxText = formatChotPaxSummary(it);
    const paxText = (isPrimary && ov.guestCountText !== undefined && String(ov.guestCountText).trim() !== '')
      ? scrubCustomerPreviewText(String(ov.guestCountText), scrubNeedles).replace(/[\r\n]+/g, ' ').trim()
      : defaultPaxText;

    const rawEntitlements = (isPrimary && ov.entitlementsText !== undefined)
      ? String(ov.entitlementsText)
      : String(
        it?.entitlements
        || it?.inclusions
        || it?.mealPlan
        || (it?.breakfastIncluded === true ? 'Ăn sáng' : '')
        || ''
      ).trim();
    const entitlementsText = scrubCustomerPreviewText(rawEntitlements, scrubNeedles);

    const detailRows = [
      ['Khách nhận phòng', guestDisplay],
      roomText ? ['Hạng phòng', roomText] : null,
      bedText ? ['Loại giường', bedText] : null,
      paxText ? ['Số khách', paxText] : null,
      entitlementsText ? ['Đã bao gồm', entitlementsText] : null
    ].filter(Boolean);

    const detailRowsHtml = detailRows.map(([k, v]) => (
      `<tr>`
      + `<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#6B7280;font-size:13.5px;vertical-align:top;width:42%;">${escapeHtmlAttrAndText(k)}</td>`
      + `<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#111827;font-size:13.5px;font-weight:700;text-align:right;vertical-align:top;">${escapeHtmlAttrAndText(v)}</td>`
      + `</tr>`
    )).join('');

    const stayDateStripHtml = isCustomStayDates
      ? [
        '<tr><td style="background:#EEF6F2;padding:12px 16px;">',
        '<div style="font-size:11.5px;color:#4B6358;">Nhận phòng / Trả phòng</div>',
        `<div style="font-size:14.5px;font-weight:800;color:#134E3A;margin-top:3px;">${escapeHtmlAttrAndText(customStayDatesText)}</div>`,
        '</td></tr>'
      ].join('')
      : ((ciObj.dateStr || coObj.dateStr)
        ? [
          '<tr><td style="background:#EEF6F2;padding:12px 16px;">',
          '<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>',
          `<td style="width:40%;vertical-align:top;"><div style="font-size:11.5px;color:#4B6358;">Nhận phòng</div><div style="font-size:15px;font-weight:800;color:#111827;margin-top:2px;">${escapeHtmlAttrAndText(ciObj.dateStr || '—')}</div><div style="font-size:11.5px;color:#6B7280;margin-top:2px;">${escapeHtmlAttrAndText(checkInSubline)}</div></td>`,
          `<td style="width:20%;text-align:center;vertical-align:middle;"><div style="font-size:12px;font-weight:700;color:#174A3B;">${nights} đêm</div><div style="font-size:15px;color:#174A3B;">&rarr;</div></td>`,
          `<td style="width:40%;text-align:right;vertical-align:top;"><div style="font-size:11.5px;color:#4B6358;">Trả phòng</div><div style="font-size:15px;font-weight:800;color:#111827;margin-top:2px;">${escapeHtmlAttrAndText(coObj.dateStr || '—')}</div><div style="font-size:11.5px;color:#6B7280;margin-top:2px;">${escapeHtmlAttrAndText(checkOutSubline)}</div></td>`,
          '</tr></table>',
          '</td></tr>'
        ].join('')
        : '');

    const hotelMetaLinesHtml = [
      hotelAddress
        ? `<div style="font-size:12.5px;line-height:1.45;color:#6B7280;margin:2px 0 0;">${HOTEL_PIN_ICON_SVG}<span>${escapeHtmlAttrAndText(hotelAddress)}</span></div>`
        : '',
      hotelPublicPhone
        ? `<div style="font-size:12.5px;line-height:1.45;color:#6B7280;margin:2px 0 0;">${HOTEL_PHONE_ICON_SVG}<span>${escapeHtmlAttrAndText(hotelPublicPhone)}</span></div>`
        : ''
    ].filter(Boolean).join('');

    const topBannerBg = blockHasCode ? '#174A3B' : '#475569';
    const topBannerLbl = blockHasCode ? 'Mã xác nhận phòng' : 'Mã đơn tham chiếu';
    const topBannerCode = blockHasCode ? blockCode : (orderCode || 'Đang chờ mã xác nhận');
    const topBannerBadgeHtml = blockHasCode
      ? '<span style="font-size:12.5px;font-weight:700;color:#D8F3E6;">&#10003; Đã xác nhận</span>'
      : '<span style="font-size:12.5px;font-weight:700;color:#E2E8F0;">Đang chờ xác nhận</span>';
    const pendingBannerHtml = !blockHasCode
      ? '<div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:8px 12px;font-size:12.5px;color:#92400E;margin:0 0 12px;">Đơn đang chờ mã xác nhận từ khách sạn.</div>'
      : '';

    const wrapStyle = idx > 0 ? 'margin-top:18px;padding-top:16px;border-top:1px solid #E5E7EB;' : '';
    const blockHtml = [
      `<div style="${wrapStyle}">`,
      `<div style="font-size:16px;font-weight:800;color:#134E3A;margin:0 0 ${hotelMetaLinesHtml ? '3px' : '10px'};">${escapeHtmlAttrAndText(blockSupplierName)}</div>`,
      hotelMetaLinesHtml ? `<div style="margin:0 0 10px;">${hotelMetaLinesHtml}</div>` : '',
      pendingBannerHtml,
      '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-radius:10px;overflow:hidden;border:1px solid #D9EBE2;margin-bottom:14px;">',
      `<tr><td style="background:${topBannerBg};padding:14px 16px;">`,
      '<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>',
      `<td><div style="font-size:11.5px;color:${blockHasCode ? '#C8E6D9' : '#CBD5E1'};margin-bottom:3px;">${escapeHtmlAttrAndText(topBannerLbl)}</div><div style="font-size:22px;font-weight:800;letter-spacing:0.04em;color:#FFFFFF;">${escapeHtmlAttrAndText(topBannerCode)}</div></td>`,
      `<td style="text-align:right;vertical-align:middle;">${topBannerBadgeHtml}</td>`,
      '</tr></table>',
      '</td></tr>',
      stayDateStripHtml,
      '</table>',
      `<table role="presentation" cellpadding="0" cellspacing="0" width="100%">${detailRowsHtml}</table>`,
      '</div>'
    ].join('');

    const blockPlainLines = [blockSupplierName];
    if (hotelAddress) blockPlainLines.push(`Địa chỉ: ${hotelAddress}`);
    if (hotelPublicPhone) blockPlainLines.push(`Điện thoại khách sạn: ${hotelPublicPhone}`);
    if (blockHasCode) {
      blockPlainLines.push(`Mã xác nhận phòng: ${blockCode} (Đã xác nhận)`);
    } else {
      blockPlainLines.push(`Mã đơn tham chiếu: ${orderCode || 'Đang chờ mã xác nhận'} (Đang chờ mã xác nhận từ khách sạn)`);
    }
    if (isCustomStayDates) {
      blockPlainLines.push(`Thời gian lưu trú: ${customStayDatesText}`);
    } else if (ciObj.dateStr || coObj.dateStr) {
      blockPlainLines.push(`Nhận phòng: ${ciObj.dateStr}${checkInSubline ? ` (${checkInSubline})` : ''} -> Trả phòng: ${coObj.dateStr}${checkOutSubline ? ` (${checkOutSubline})` : ''} · ${nights} đêm`);
    }
    for (const [k, v] of detailRows) {
      blockPlainLines.push(`- ${k}: ${v}`);
    }

    return {
      supplierName: blockSupplierName,
      hotelAddress,
      hotelPublicPhone,
      hasCode: blockHasCode,
      code: blockCode,
      orderCode,
      checkInDate: ciObj.dateStr || '',
      checkInWeekday: ciObj.weekdayStr || '',
      checkInTime: verifiedCiTime,
      checkInSubline,
      checkOutDate: coObj.dateStr || '',
      checkOutWeekday: coObj.weekdayStr || '',
      checkOutTime: verifiedCoTime,
      checkOutSubline,
      nights,
      stayDatesText: isCustomStayDates ? customStayDatesText : '',
      defaultStayDatesText,
      defaultCombinedRoomInfo,
      detailRows,
      blockHtml,
      blockPlainLines
    };
  };

  const hotelBlocks = renderedItems.map((it, idx) => buildHotelBlockModel(it, idx));
  const primaryBlock = hotelBlocks[0];
  const allHotelBlocksHtml = hotelBlocks.map((b) => b.blockHtml).join('');

  const specialHtml = specialRequestText
    ? `<div style="margin-top:14px;background:#FEF9EC;border-left:3px solid #D97706;border-radius:4px;padding:10px 14px;font-size:13px;line-height:1.5;color:#78350F;">${escapeHtmlAttrAndText(specialRequestText).replace(/\n/g, '<br>')}</div>`
    : '';

  const footerNoteHtml = footerNoteText
    ? `<div style="margin-top:14px;font-size:13px;line-height:1.55;color:#374151;">${escapeHtmlAttrAndText(footerNoteText).replace(/\n/g, '<br>')}</div>`
    : '';

  const paymentHtml = isPaymentTemplate
    ? [
      '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:16px;border-collapse:collapse;">',
      '<tr>',
      '<td colspan="2" style="background:#EEF6F2;border-radius:8px;padding:12px 14px;">',
      '<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>',
      '<td style="font-size:14px;font-weight:700;color:#174A3B;">Đề nghị thanh toán</td>',
      `<td style="font-size:20px;font-weight:800;color:#134E3A;text-align:right;">${escapeHtmlAttrAndText(formatVndSpaceD(payAmount))}</td>`,
      '</tr></table>',
      '</td>',
      '</tr>',
      '<tr>',
      '<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#6B7280;font-size:13.5px;width:42%;">Ngân hàng</td>',
      `<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#111827;font-size:13.5px;font-weight:700;text-align:right;">${escapeHtmlAttrAndText(OFFICIAL_CUSTOMER_BANK_INFO.bankName)}</td>`,
      '</tr>',
      '<tr>',
      '<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#6B7280;font-size:13.5px;">Số tài khoản</td>',
      `<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#111827;font-size:14px;font-weight:800;text-align:right;">${escapeHtmlAttrAndText(OFFICIAL_CUSTOMER_BANK_INFO.accountNumber)}</td>`,
      '</tr>',
      '<tr>',
      '<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#6B7280;font-size:13.5px;">Chủ tài khoản</td>',
      `<td style="padding:10px 0;border-bottom:1px solid #EFECE9;color:#111827;font-size:13.5px;font-weight:700;text-align:right;">${escapeHtmlAttrAndText(OFFICIAL_CUSTOMER_BANK_INFO.accountHolder)}</td>`,
      '</tr>',
      '<tr>',
      '<td style="padding:10px 0;color:#6B7280;font-size:13.5px;">Nội dung chuyển khoản</td>',
      `<td style="padding:10px 0;color:#9B1D3D;font-size:14px;font-weight:800;text-align:right;">${escapeHtmlAttrAndText(transferContent)}</td>`,
      '</tr>',
      '</table>',
      (includeQr && payAmount > 0
        ? `<div style="margin-top:12px;background:#F3FAF6;border:1px solid #C6E3D2;border-radius:8px;padding:10px 14px;font-size:12.5px;font-weight:700;color:#134E3A;display:flex;align-items:center;justify-content:space-between;gap:10px;">`
          + `<span>QR thanh toán đính kèm · ${escapeHtmlAttrAndText(formatVndDot(payAmount))} · ${escapeHtmlAttrAndText(transferContent)}</span>`
          + (qrSvgHtml ? `<span style="display:inline-block;width:54px;height:54px;background:#fff;padding:3px;border-radius:6px;border:1px solid #D1E7DD;">${qrSvgHtml}</span>` : '')
          + '</div>'
        : '')
    ].join('')
    : '';

  const bodyHtml = [
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" data-tt-tet-frame="1" style="width:100%;max-width:640px;table-layout:fixed;margin:0 auto;border-collapse:separate;border-spacing:0;border:1px solid #D6AB61;border-radius:8px;overflow:hidden;background:#FFFFFF;font-family:Arial,Helvetica,sans-serif;color:#1F2937;">',
    `<tr><td style="padding:0;margin:0;line-height:0;font-size:0;background:#7B1326;">${buildTetEmailHeaderPreviewHtml()}</td></tr>`,
    '<tr><td style="background:#FFFFFF;border:0;padding:20px 24px 24px;">',
    `<div style="font-size:24px;font-weight:800;color:#134E3A;margin:0 0 10px;">${escapeHtmlAttrAndText(title)}</div>`,
    `<div style="font-size:13.5px;line-height:1.55;color:#374151;margin-bottom:16px;">${escapeHtmlAttrAndText(greetingLine)}<br>${escapeHtmlAttrAndText(introText)}</div>`,
    allHotelBlocksHtml,
    specialHtml,
    footerNoteHtml,
    paymentHtml,
    `<div style="margin-top:18px;font-size:13.5px;line-height:1.6;color:#374151;">${escapeHtmlAttrAndText(closingWish)}</div>`,
    '<div style="margin-top:12px;font-size:13px;line-height:1.6;color:#374151;">Trân trọng,<br><strong style="color:#134E3A;">Đội ngũ Times Travel</strong></div>',
    '</td></tr></table>'
  ].join('');

  const plainLines = [greetingLine, introText];
  for (const blk of hotelBlocks) {
    plainLines.push('', ...blk.blockPlainLines);
  }
  if (specialRequestText) plainLines.push('', `Lưu ý: ${specialRequestText}`);
  if (footerNoteText) plainLines.push('', footerNoteText);

  if (isPaymentTemplate) {
    plainLines.push(
      '',
      `Đề nghị thanh toán: ${formatVndSpaceD(payAmount)}`,
      `- Ngân hàng: ${OFFICIAL_CUSTOMER_BANK_INFO.bankName}`,
      `- Số tài khoản: ${OFFICIAL_CUSTOMER_BANK_INFO.accountNumber}`,
      `- Chủ tài khoản: ${OFFICIAL_CUSTOMER_BANK_INFO.accountHolder}`,
      `- Nội dung chuyển khoản: ${transferContent}`
    );
  }
  plainLines.push('', closingWish, 'Trân trọng,', 'Đội ngũ Times Travel');

  const cardModel = {
    orderCode,
    hasCode,
    effectiveMode,
    isPaymentTemplate,
    title,
    code,
    guestName: guestDisplay,
    supplierName: primaryBlock.supplierName,
    hotelAddress: primaryBlock.hotelAddress,
    hotelPublicPhone: primaryBlock.hotelPublicPhone,
    greetingLine,
    introText,
    checkInDate: primaryBlock.checkInDate,
    checkInWeekday: primaryBlock.checkInWeekday,
    checkInTime: primaryBlock.checkInTime,
    checkInSubline: primaryBlock.checkInSubline,
    checkOutDate: primaryBlock.checkOutDate,
    checkOutWeekday: primaryBlock.checkOutWeekday,
    checkOutTime: primaryBlock.checkOutTime,
    checkOutSubline: primaryBlock.checkOutSubline,
    nights: primaryBlock.nights,
    stayDatesText: primaryBlock.stayDatesText,
    defaultStayDatesText: primaryBlock.defaultStayDatesText,
    defaultCombinedRoomInfo: primaryBlock.defaultCombinedRoomInfo,
    detailRows: primaryBlock.detailRows,
    hotelBlocks: hotelBlocks.map((b) => ({
      supplierName: b.supplierName,
      hotelAddress: b.hotelAddress,
      hotelPublicPhone: b.hotelPublicPhone,
      hasCode: b.hasCode,
      code: b.code,
      orderCode: b.orderCode,
      checkInDate: b.checkInDate,
      checkInWeekday: b.checkInWeekday,
      checkInTime: b.checkInTime,
      checkInSubline: b.checkInSubline,
      checkOutDate: b.checkOutDate,
      checkOutWeekday: b.checkOutWeekday,
      checkOutTime: b.checkOutTime,
      checkOutSubline: b.checkOutSubline,
      nights: b.nights,
      stayDatesText: b.stayDatesText,
      detailRows: b.detailRows
    })),
    specialRequestText,
    footerNote: footerNoteText,
    closingWish,
    payAmount,
    transferContent,
    includeQr: Boolean(includeQr && isPaymentTemplate && payAmount > 0),
    qrPayload: includeQr && isPaymentTemplate && payAmount > 0 ? String(qrPayload || '') : ''
  };

  return {
    subject,
    bodyHtml,
    bodyText: plainLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    hasCode,
    effectiveMode,
    code,
    guestName: guestDisplay,
    supplierName: primaryBlock.supplierName,
    hotelAddress: primaryBlock.hotelAddress,
    hotelPublicPhone: primaryBlock.hotelPublicPhone,
    closingWish,
    transferContent,
    totalReceivable,
    actualReceived: netReceived,
    remainingReceivable,
    payAmount,
    cardModel
  };
}

function wrapCanvasTextLines(ctx2d, rawText, maxWidth) {
  const paragraphs = String(rawText || '').split(/\r?\n/);
  const out = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const words = trimmed.split(/\s+/);
    let line = '';
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      const measured = typeof ctx2d.measureText === 'function'
        ? (Number(ctx2d.measureText(candidate)?.width) || candidate.length * 7.2)
        : candidate.length * 7.2;
      if (line && measured > maxWidth) {
        out.push(line);
        line = w;
      } else {
        line = candidate;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function drawRoundedRectPath(ctx2d, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx2d.beginPath();
  ctx2d.moveTo(x + rad, y);
  ctx2d.lineTo(x + w - rad, y);
  ctx2d.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx2d.lineTo(x + w, y + h - rad);
  ctx2d.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx2d.lineTo(x + rad, y + h);
  ctx2d.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx2d.lineTo(x, y + rad);
  ctx2d.quadraticCurveTo(x, y, x + rad, y);
  ctx2d.closePath();
}

function loadImageForCanvas(dataUrl, doc) {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve(null);
      return;
    }
    const ImgCtor = doc?.defaultView?.Image || globalThis.Image;
    if (typeof ImgCtor !== 'function') {
      resolve(null);
      return;
    }
    try {
      const img = new ImgCtor();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    } catch (_) {
      resolve(null);
    }
  });
}

function dataUrlToPngBlob(dataUrl) {
  const str = String(dataUrl || '');
  const comma = str.indexOf(',');
  const b64 = comma >= 0 ? str.slice(comma + 1) : '';
  if (!b64) return null;
  let bytes;
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  } else if (typeof globalThis.Buffer !== 'undefined') {
    bytes = new Uint8Array(globalThis.Buffer.from(b64, 'base64'));
  } else {
    return null;
  }
  const BlobCtor = globalThis.Blob;
  return typeof BlobCtor === 'function' ? new BlobCtor([bytes], { type: 'image/png' }) : null;
}

/**
 * v6.11.70 (Group 5) — Pure-JS 2x Retina (1280px) HTML5 <canvas> renderer for Zalo PNG export.
 * Reproduces the exact 16-CHOT / 17-CHOT card with ZERO external CDN, ZERO Unicode emoji,
 * and defense-in-depth scrubbing so NET / UNC / phone / internal cost NEVER leak.
 */
export async function renderCustomerConfirmationCardToPngBlob(model = {}, qrImageDataUrl = '', opts = {}) {
  const doc = opts.doc || globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new Error('Trình duyệt không hỗ trợ tạo ảnh PNG.');
  }

  const scrub = (v) => scrubCustomerPreviewText(String(v ?? ''));
  const cleanCode = scrub(model.code || '').replace(/[\r\n]+/g, ' ').trim();
  const hasCode = Boolean(model.hasCode !== false && cleanCode);
  const title = scrub(model.title || (hasCode ? 'Xác nhận đặt phòng' : 'Thông tin đặt phòng'));
  const greetingLine = scrub(model.greetingLine || (model.guestName ? `Kính gửi anh/chị ${model.guestName},` : 'Kính gửi anh/chị,'));
  const introText = scrub(model.introText || (hasCode
    ? 'Times Travel xin xác nhận thông tin đặt phòng của anh/chị.'
    : 'Times Travel gửi anh/chị thông tin đặt phòng dự kiến.'));
  const closingWish = scrub(model.closingWish || 'Chúc anh/chị có một kỳ nghỉ trọn vẹn!').replace(/[\r\n]+/g, ' ').trim()
    || 'Chúc anh/chị có một kỳ nghỉ trọn vẹn!';
  const specialRequestText = scrub(model.specialRequestText || '');
  const footerNote = scrub(model.footerNote || '');
  const payAmount = Math.max(0, Math.round(Number(model.payAmount) || 0));
  const isPaymentTemplate = Boolean(model.isPaymentTemplate && payAmount > 0);
  const transferContent = scrub(model.transferContent || model.orderCode || '').replace(/[\r\n]+/g, ' ').trim()
    || String(model.orderCode || '').trim().toUpperCase();
  const qrPayload = String(model.qrPayload || '').trim();
  const wantsQr = Boolean(isPaymentTemplate && model.includeQr && (qrPayload || qrImageDataUrl));

  const rawBlocks = Array.isArray(model.hotelBlocks) && model.hotelBlocks.length
    ? model.hotelBlocks
    : [{
      supplierName: model.supplierName || 'Dịch vụ Times Travel',
      hotelAddress: model.hotelAddress || '',
      hotelPublicPhone: model.hotelPublicPhone || '',
      hasCode,
      code: cleanCode,
      orderCode: model.orderCode || '',
      checkInDate: model.checkInDate || '',
      checkInWeekday: model.checkInWeekday || '',
      checkInSubline: model.checkInSubline || buildDateSublineClient(model.checkInWeekday || '', formatInlineCheckInTimeVi(model.checkInTime || '')),
      checkOutDate: model.checkOutDate || '',
      checkOutWeekday: model.checkOutWeekday || '',
      checkOutSubline: model.checkOutSubline || buildDateSublineClient(model.checkOutWeekday || '', formatInlineCheckOutTimeVi(model.checkOutTime || '')),
      nights: model.nights || 0,
      stayDatesText: model.stayDatesText || '',
      detailRows: model.detailRows || []
    }];

  let qrMatrix = null;
  if (wantsQr && qrPayload) {
    try {
      qrMatrix = encodeQrMatrix(qrPayload, { eccLevel: 'M' });
    } catch (_) {
      qrMatrix = null;
    }
  }
  const loadedQrImg = wantsQr && !qrMatrix && qrImageDataUrl
    ? await loadImageForCanvas(qrImageDataUrl, doc)
    : null;
  const hasDrawableQr = Boolean(wantsQr && (qrMatrix || loadedQrImg));

  const scale = 2;
  const logicalW = 640;
  const padX = 28;
  const contentW = logicalW - padX * 2;
  const fontStack = 'Arial, Helvetica, sans-serif';

  const measureCanvas = doc.createElement('canvas');
  const mCtx = measureCanvas.getContext ? measureCanvas.getContext('2d') : null;
  if (!mCtx) {
    throw new Error('Trình duyệt không hỗ trợ Canvas 2D để xuất ảnh PNG.');
  }

  // Pre-measure dynamic vertical layout
  mCtx.font = `400 13.5px ${fontStack}`;
  const greetingLines = wrapCanvasTextLines(mCtx, greetingLine, contentW);
  const introLines = wrapCanvasTextLines(mCtx, introText, contentW);
  const closingWishLines = wrapCanvasTextLines(mCtx, closingWish, contentW);

  const measuredBlocks = rawBlocks.map((blk) => {
    const bCode = scrub(blk.code || '').replace(/[\r\n]+/g, ' ').trim();
    const bHasCode = Boolean(blk.hasCode !== false && bCode);
    const bSupplierName = scrub(blk.supplierName || 'Dịch vụ Times Travel');
    const bAddress = scrub(blk.hotelAddress || '').replace(/[\r\n]+/g, ' ').trim();
    const bPublicPhone = sanitizePublicHotelPhoneClient(blk.hotelPublicPhone || '', {
      blockedPhones: opts.blockedPhones || []
    });
    const bStayDatesText = scrub(blk.stayDatesText || '').replace(/[\r\n]+/g, ' ').trim();
    const bCiDate = scrub(blk.checkInDate || '');
    const bCiSubline = scrub(blk.checkInSubline || buildDateSublineClient(blk.checkInWeekday || '', formatInlineCheckInTimeVi(blk.checkInTime || '')));
    const bCoDate = scrub(blk.checkOutDate || '');
    const bCoSubline = scrub(blk.checkOutSubline || buildDateSublineClient(blk.checkOutWeekday || '', formatInlineCheckOutTimeVi(blk.checkOutTime || '')));
    const bNights = Math.max(0, Math.round(Number(blk.nights) || 0));
    const bDetailRows = Array.isArray(blk.detailRows)
      ? blk.detailRows
        .map((pair) => [scrub(pair?.[0] || ''), scrub(pair?.[1] || '')])
        .filter(([k, v]) => Boolean(k && v))
      : [];

    mCtx.font = `700 16px ${fontStack}`;
    const bSupplierLines = wrapCanvasTextLines(mCtx, bSupplierName, contentW);
    mCtx.font = `400 12.5px ${fontStack}`;
    const bAddrLines = bAddress ? wrapCanvasTextLines(mCtx, bAddress, contentW - 22) : [];
    const bPhoneLines = bPublicPhone ? wrapCanvasTextLines(mCtx, bPublicPhone, contentW - 22) : [];
    mCtx.font = `700 13.5px ${fontStack}`;
    const bMeasuredRows = bDetailRows.map(([k, v]) => {
      const valLines = wrapCanvasTextLines(mCtx, v, Math.floor(contentW * 0.58));
      const rowH = Math.max(36, valLines.length * 19 + 16);
      return { label: k, valLines, rowH };
    });
    mCtx.font = `400 13px ${fontStack}`;
    const bStayCustomLines = bStayDatesText ? wrapCanvasTextLines(mCtx, bStayDatesText, contentW - 32) : [];
    const bHasDateStrip = Boolean(bStayCustomLines.length || bCiDate || bCoDate);
    const bCodeTopH = 68;
    const bDateStripH = bHasDateStrip
      ? (bStayCustomLines.length ? (30 + bStayCustomLines.length * 20 + 12) : 74)
      : 0;

    return {
      bHasCode,
      bCode,
      bOrderCode: scrub(blk.orderCode || model.orderCode || '').replace(/[\r\n]+/g, ' ').trim(),
      bSupplierLines,
      bAddrLines,
      bPhoneLines,
      bStayCustomLines,
      bHasDateStrip,
      bCodeTopH,
      bDateStripH,
      bCiDate,
      bCiSubline,
      bCoDate,
      bCoSubline,
      bNights,
      bMeasuredRows
    };
  });

  mCtx.font = `400 13px ${fontStack}`;
  const specialLines = specialRequestText ? wrapCanvasTextLines(mCtx, specialRequestText, contentW - 28) : [];
  const footerNoteLines = footerNote ? wrapCanvasTextLines(mCtx, footerNote, contentW) : [];

  let totalH = 0;
  totalH += 6; // burgundy top bar
  totalH += 22; // top padding
  totalH += 34; // TIMES TRAVEL | timestravel.vn header + border
  totalH += 18; // gap
  totalH += 34; // headline
  totalH += greetingLines.length * 20 + introLines.length * 20 + 16;

  measuredBlocks.forEach((mb, idx) => {
    if (idx > 0) totalH += 24;
    totalH += mb.bSupplierLines.length * 22 + 4;
    if (mb.bAddrLines.length) totalH += mb.bAddrLines.length * 18 + 2;
    if (mb.bPhoneLines.length) totalH += mb.bPhoneLines.length * 18 + 2;
    totalH += 10;
    if (!mb.bHasCode) totalH += 44;
    totalH += mb.bCodeTopH + mb.bDateStripH + 14;
    for (const row of mb.bMeasuredRows) totalH += row.rowH;
  });

  // Special request callout
  if (specialLines.length) {
    totalH += 14 + (specialLines.length * 19 + 20);
  }
  // Footer note
  if (footerNoteLines.length) {
    totalH += 14 + (footerNoteLines.length * 19);
  }
  // Payment block (17-CHOT / initial-payment)
  if (isPaymentTemplate) {
    totalH += 18 + 48 + (4 * 36);
    if (hasDrawableQr) {
      totalH += 14 + 242;
    }
  }
  // Closing footer
  totalH += 24 + (closingWishLines.length * 20) + 12 + 20 + 20 + 28;

  const canvas = doc.createElement('canvas');
  canvas.width = logicalW * scale;
  canvas.height = Math.ceil(totalH) * scale;
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) {
    throw new Error('Không khởi tạo được bộ vẽ ảnh Canvas 2D.');
  }
  ctx2d.scale(scale, scale);

  // Outer card background
  ctx2d.fillStyle = '#FFFFFF';
  ctx2d.fillRect(0, 0, logicalW, totalH);
  ctx2d.strokeStyle = '#EAE4E0';
  ctx2d.lineWidth = 1;
  ctx2d.strokeRect(0.5, 0.5, logicalW - 1, totalH - 1);

  // Top burgundy accent bar #9B1D3D
  ctx2d.fillStyle = '#9B1D3D';
  ctx2d.fillRect(0, 0, logicalW, 6);

  let y = 28;

  // Brand header
  ctx2d.textBaseline = 'top';
  ctx2d.textAlign = 'left';
  ctx2d.fillStyle = '#9B1D3D';
  ctx2d.font = `800 15px ${fontStack}`;
  ctx2d.fillText('TIMES TRAVEL', padX, y);

  ctx2d.textAlign = 'right';
  ctx2d.fillStyle = '#6B7280';
  ctx2d.font = `400 12px ${fontStack}`;
  ctx2d.fillText('timestravel.vn', logicalW - padX, y + 2);

  y += 28;
  ctx2d.strokeStyle = '#E5E7EB';
  ctx2d.lineWidth = 1;
  ctx2d.beginPath();
  ctx2d.moveTo(padX, y);
  ctx2d.lineTo(logicalW - padX, y);
  ctx2d.stroke();
  y += 18;

  // Title
  ctx2d.textAlign = 'left';
  ctx2d.fillStyle = '#134E3A';
  ctx2d.font = `800 24px ${fontStack}`;
  ctx2d.fillText(title, padX, y);
  y += 34;

  // Greeting + Intro
  ctx2d.fillStyle = '#374151';
  ctx2d.font = `400 13.5px ${fontStack}`;
  for (const ln of greetingLines) {
    ctx2d.fillText(ln, padX, y);
    y += 20;
  }
  for (const ln of introLines) {
    ctx2d.fillText(ln, padX, y);
    y += 20;
  }
  y += 14;

  const drawPinIcon = (ix, iy) => {
    ctx2d.strokeStyle = '#6B7280';
    ctx2d.lineWidth = 1.4;
    ctx2d.beginPath();
    ctx2d.moveTo(ix + 5, iy + 11);
    ctx2d.quadraticCurveTo(ix + 1, iy + 7, ix + 1, iy + 4.5);
    ctx2d.quadraticCurveTo(ix + 1, iy + 1, ix + 5, iy + 1);
    ctx2d.quadraticCurveTo(ix + 9, iy + 1, ix + 9, iy + 4.5);
    ctx2d.quadraticCurveTo(ix + 9, iy + 7, ix + 5, iy + 11);
    ctx2d.closePath();
    ctx2d.stroke();
  };

  const drawPhoneIcon = (ix, iy) => {
    ctx2d.strokeStyle = '#6B7280';
    ctx2d.lineWidth = 1.4;
    ctx2d.beginPath();
    ctx2d.moveTo(ix + 2, iy + 2);
    ctx2d.lineTo(ix + 4.5, iy + 2);
    ctx2d.lineTo(ix + 5.5, iy + 5);
    ctx2d.lineTo(ix + 4, iy + 6.5);
    ctx2d.lineTo(ix + 6.5, iy + 9);
    ctx2d.lineTo(ix + 8, iy + 7.5);
    ctx2d.lineTo(ix + 10.5, iy + 8.5);
    ctx2d.lineTo(ix + 10.5, iy + 10.5);
    ctx2d.quadraticCurveTo(ix + 2, iy + 10.5, ix + 2, iy + 2);
    ctx2d.closePath();
    ctx2d.stroke();
  };

  // Render each hotel block
  measuredBlocks.forEach((mb, bIdx) => {
    if (bIdx > 0) {
      y += 10;
      ctx2d.strokeStyle = '#E5E7EB';
      ctx2d.lineWidth = 1;
      ctx2d.beginPath();
      ctx2d.moveTo(padX, y);
      ctx2d.lineTo(logicalW - padX, y);
      ctx2d.stroke();
      y += 14;
    }

    // Supplier name
    ctx2d.textAlign = 'left';
    ctx2d.fillStyle = '#134E3A';
    ctx2d.font = `800 16px ${fontStack}`;
    for (const ln of mb.bSupplierLines) {
      ctx2d.fillText(ln, padX, y);
      y += 22;
    }

    // Hotel address under name (only if present)
    if (mb.bAddrLines.length) {
      y += 2;
      drawPinIcon(padX, y + 1);
      ctx2d.fillStyle = '#6B7280';
      ctx2d.font = `400 12.5px ${fontStack}`;
      for (const ln of mb.bAddrLines) {
        ctx2d.fillText(ln, padX + 16, y);
        y += 18;
      }
    }

    // Public hotel phone under address (only if verified/entered)
    if (mb.bPhoneLines.length) {
      y += 2;
      drawPhoneIcon(padX, y + 1);
      ctx2d.fillStyle = '#6B7280';
      ctx2d.font = `400 12.5px ${fontStack}`;
      for (const ln of mb.bPhoneLines) {
        ctx2d.fillText(ln, padX + 16, y);
        y += 18;
      }
    }
    y += 10;

    if (!mb.bHasCode) {
      drawRoundedRectPath(ctx2d, padX, y, contentW, 34, 8);
      ctx2d.fillStyle = '#FFFBEB';
      ctx2d.fill();
      ctx2d.strokeStyle = '#FDE68A';
      ctx2d.stroke();
      ctx2d.textAlign = 'left';
      ctx2d.fillStyle = '#92400E';
      ctx2d.font = `600 12.5px ${fontStack}`;
      ctx2d.fillText('Đơn đang chờ mã xác nhận từ khách sạn.', padX + 14, y + 10);
      y += 44;
    }

    // Confirmation / pending card + #EEF6F2 date strip
    const cardTotalH = mb.bCodeTopH + mb.bDateStripH;
    drawRoundedRectPath(ctx2d, padX, y, contentW, cardTotalH, 10);
    ctx2d.fillStyle = mb.bHasCode ? '#174A3B' : '#475569';
    ctx2d.fill();

    ctx2d.textAlign = 'left';
    ctx2d.fillStyle = mb.bHasCode ? '#C8E6D9' : '#CBD5E1';
    ctx2d.font = `400 11.5px ${fontStack}`;
    ctx2d.fillText(mb.bHasCode ? 'Mã xác nhận phòng' : 'Mã đơn tham chiếu', padX + 16, y + 13);

    ctx2d.fillStyle = '#FFFFFF';
    ctx2d.font = `800 22px ${fontStack}`;
    ctx2d.fillText(mb.bHasCode ? mb.bCode : (mb.bOrderCode || 'Đang chờ xác nhận'), padX + 16, y + 32);

    ctx2d.textAlign = 'right';
    ctx2d.fillStyle = mb.bHasCode ? '#D8F3E6' : '#E2E8F0';
    ctx2d.font = `700 12.5px ${fontStack}`;
    const badgeTxt = mb.bHasCode ? 'Đã xác nhận' : 'Đang chờ xác nhận';
    const badgeW = Number(ctx2d.measureText?.(badgeTxt)?.width) || 82;
    ctx2d.fillText(badgeTxt, logicalW - padX - 16, y + 28);
    if (mb.bHasCode) {
      const ckX = logicalW - padX - 16 - badgeW - 14;
      const ckY = y + 35;
      ctx2d.strokeStyle = '#D8F3E6';
      ctx2d.lineWidth = 2;
      ctx2d.beginPath();
      ctx2d.moveTo(ckX, ckY);
      ctx2d.lineTo(ckX + 3.5, ckY + 3.5);
      ctx2d.lineTo(ckX + 9.5, ckY - 3.5);
      ctx2d.stroke();
    }

    if (mb.bHasDateStrip) {
      const stripY = y + mb.bCodeTopH;
      ctx2d.fillStyle = '#EEF6F2';
      ctx2d.fillRect(padX + 1, stripY, contentW - 2, mb.bDateStripH - 1);
      if (mb.bStayCustomLines.length) {
        ctx2d.textAlign = 'left';
        ctx2d.fillStyle = '#4B6358';
        ctx2d.font = `400 11.5px ${fontStack}`;
        ctx2d.fillText('Nhận phòng / Trả phòng', padX + 16, stripY + 12);
        ctx2d.fillStyle = '#134E3A';
        ctx2d.font = `700 14px ${fontStack}`;
        let sy = stripY + 30;
        for (const ln of mb.bStayCustomLines) {
          ctx2d.fillText(ln, padX + 16, sy);
          sy += 20;
        }
      } else {
        ctx2d.textAlign = 'left';
        ctx2d.fillStyle = '#4B6358';
        ctx2d.font = `400 11.5px ${fontStack}`;
        ctx2d.fillText('Nhận phòng', padX + 16, stripY + 12);
        ctx2d.fillStyle = '#111827';
        ctx2d.font = `800 15px ${fontStack}`;
        ctx2d.fillText(mb.bCiDate || '—', padX + 16, stripY + 30);
        ctx2d.fillStyle = '#6B7280';
        ctx2d.font = `400 11.5px ${fontStack}`;
        ctx2d.fillText(mb.bCiSubline, padX + 16, stripY + 50);

        const cx = padX + contentW / 2;
        ctx2d.textAlign = 'center';
        ctx2d.fillStyle = '#174A3B';
        ctx2d.font = `700 12px ${fontStack}`;
        if (mb.bNights > 0) ctx2d.fillText(`${mb.bNights} đêm`, cx, stripY + 18);
        ctx2d.strokeStyle = '#174A3B';
        ctx2d.lineWidth = 1.6;
        ctx2d.beginPath();
        ctx2d.moveTo(cx - 14, stripY + 42);
        ctx2d.lineTo(cx + 14, stripY + 42);
        ctx2d.moveTo(cx + 9, stripY + 37);
        ctx2d.lineTo(cx + 14, stripY + 42);
        ctx2d.lineTo(cx + 9, stripY + 47);
        ctx2d.stroke();

        ctx2d.textAlign = 'right';
        ctx2d.fillStyle = '#4B6358';
        ctx2d.font = `400 11.5px ${fontStack}`;
        ctx2d.fillText('Trả phòng', logicalW - padX - 16, stripY + 12);
        ctx2d.fillStyle = '#111827';
        ctx2d.font = `800 15px ${fontStack}`;
        ctx2d.fillText(mb.bCoDate || '—', logicalW - padX - 16, stripY + 30);
        ctx2d.fillStyle = '#6B7280';
        ctx2d.font = `400 11.5px ${fontStack}`;
        ctx2d.fillText(mb.bCoSubline, logicalW - padX - 16, stripY + 50);
      }
    }

    drawRoundedRectPath(ctx2d, padX, y, contentW, cardTotalH, 10);
    ctx2d.strokeStyle = '#D9EBE2';
    ctx2d.lineWidth = 1;
    ctx2d.stroke();

    y += cardTotalH + 14;

    // Detail rows for this hotel
    for (let i = 0; i < mb.bMeasuredRows.length; i += 1) {
      const row = mb.bMeasuredRows[i];
      ctx2d.textAlign = 'left';
      ctx2d.fillStyle = '#6B7280';
      ctx2d.font = `400 13.5px ${fontStack}`;
      ctx2d.fillText(row.label, padX, y + 10);

      ctx2d.textAlign = 'right';
      ctx2d.fillStyle = '#111827';
      ctx2d.font = `700 13.5px ${fontStack}`;
      let vy = y + 10;
      for (const vln of row.valLines) {
        ctx2d.fillText(vln, logicalW - padX, vy);
        vy += 19;
      }

      y += row.rowH;
      if (i < mb.bMeasuredRows.length - 1) {
        ctx2d.strokeStyle = '#EFECE9';
        ctx2d.lineWidth = 1;
        ctx2d.beginPath();
        ctx2d.moveTo(padX, y);
        ctx2d.lineTo(logicalW - padX, y);
        ctx2d.stroke();
      }
    }
  });

  // Special request callout
  if (specialLines.length) {
    y += 14;
    const boxH = specialLines.length * 19 + 20;
    drawRoundedRectPath(ctx2d, padX, y, contentW, boxH, 4);
    ctx2d.fillStyle = '#FEF9EC';
    ctx2d.fill();
    ctx2d.fillStyle = '#D97706';
    ctx2d.fillRect(padX, y, 3, boxH);
    ctx2d.textAlign = 'left';
    ctx2d.fillStyle = '#78350F';
    ctx2d.font = `400 13px ${fontStack}`;
    let sy = y + 10;
    for (const ln of specialLines) {
      ctx2d.fillText(ln, padX + 14, sy);
      sy += 19;
    }
    y += boxH;
  }

  // Footer note
  if (footerNoteLines.length) {
    y += 14;
    ctx2d.textAlign = 'left';
    ctx2d.fillStyle = '#374151';
    ctx2d.font = `400 13px ${fontStack}`;
    for (const ln of footerNoteLines) {
      ctx2d.fillText(ln, padX, y);
      y += 19;
    }
  }

  // Payment block (17-CHOT)
  if (isPaymentTemplate) {
    y += 18;
    drawRoundedRectPath(ctx2d, padX, y, contentW, 46, 8);
    ctx2d.fillStyle = '#EEF6F2';
    ctx2d.fill();

    ctx2d.textAlign = 'left';
    ctx2d.fillStyle = '#174A3B';
    ctx2d.font = `700 14px ${fontStack}`;
    ctx2d.fillText('Đề nghị thanh toán', padX + 14, y + 15);

    ctx2d.textAlign = 'right';
    ctx2d.fillStyle = '#134E3A';
    ctx2d.font = `800 20px ${fontStack}`;
    ctx2d.fillText(formatVndSpaceD(payAmount), logicalW - padX - 14, y + 12);
    y += 48;

    const payRows = [
      { label: 'Ngân hàng', value: 'MB Bank – Chi nhánh Việt Trì', color: '#111827', weight: '700' },
      { label: 'Số tài khoản', value: '9991995119999', color: '#111827', weight: '800' },
      { label: 'Chủ tài khoản', value: 'CTY TNHH TIMES TRAVEL VIET NAM', color: '#111827', weight: '700' },
      { label: 'Nội dung chuyển khoản', value: transferContent, color: '#9B1D3D', weight: '800' }
    ];
    for (let i = 0; i < payRows.length; i += 1) {
      const pr = payRows[i];
      ctx2d.textAlign = 'left';
      ctx2d.fillStyle = '#6B7280';
      ctx2d.font = `400 13.5px ${fontStack}`;
      ctx2d.fillText(pr.label, padX, y + 10);

      ctx2d.textAlign = 'right';
      ctx2d.fillStyle = pr.color;
      ctx2d.font = `${pr.weight} 13.5px ${fontStack}`;
      ctx2d.fillText(pr.value, logicalW - padX, y + 10);
      y += 36;
      if (i < payRows.length - 1) {
        ctx2d.strokeStyle = '#EFECE9';
        ctx2d.lineWidth = 1;
        ctx2d.beginPath();
        ctx2d.moveTo(padX, y);
        ctx2d.lineTo(logicalW - padX, y);
        ctx2d.stroke();
      }
    }

    if (hasDrawableQr) {
      y += 14;
      const qrBoxH = 240;
      drawRoundedRectPath(ctx2d, padX, y, contentW, qrBoxH, 8);
      ctx2d.fillStyle = '#F8FAFC';
      ctx2d.fill();
      ctx2d.strokeStyle = '#E5E7EB';
      ctx2d.stroke();

      ctx2d.textAlign = 'center';
      ctx2d.fillStyle = '#134E3A';
      ctx2d.font = `700 12.5px ${fontStack}`;
      ctx2d.fillText('Quét mã VietQR để chuyển khoản nhanh', logicalW / 2, y + 12);

      const qrFrameSize = 172;
      const qrX = Math.floor((logicalW - qrFrameSize) / 2);
      const qrY = y + 34;
      ctx2d.fillStyle = '#FFFFFF';
      ctx2d.fillRect(qrX, qrY, qrFrameSize, qrFrameSize);
      ctx2d.strokeStyle = '#D1E7DD';
      ctx2d.strokeRect(qrX, qrY, qrFrameSize, qrFrameSize);

      if (qrMatrix) {
        const quiet = 2;
        const totalMod = qrMatrix.size + quiet * 2;
        const modPx = qrFrameSize / totalMod;
        ctx2d.fillStyle = '#111827';
        for (let r = 0; r < qrMatrix.size; r += 1) {
          for (let c = 0; c < qrMatrix.size; c += 1) {
            if (qrMatrix.modules[r][c]) {
              ctx2d.fillRect(qrX + (c + quiet) * modPx, qrY + (r + quiet) * modPx, Math.ceil(modPx), Math.ceil(modPx));
            }
          }
        }
      } else if (loadedQrImg && typeof ctx2d.drawImage === 'function') {
        ctx2d.drawImage(loadedQrImg, qrX + 4, qrY + 4, qrFrameSize - 8, qrFrameSize - 8);
      }

      ctx2d.textAlign = 'center';
      ctx2d.fillStyle = '#4B5563';
      ctx2d.font = `700 12px ${fontStack}`;
      ctx2d.fillText(`Số tiền: ${formatVndSpaceD(payAmount)} · Nội dung: ${transferContent}`, logicalW / 2, y + 216);
      y += qrBoxH;
    }
  }

  // Closing footer
  y += 22;
  ctx2d.textAlign = 'left';
  ctx2d.fillStyle = '#374151';
  ctx2d.font = `400 13.5px ${fontStack}`;
  for (const ln of closingWishLines) {
    ctx2d.fillText(ln, padX, y);
    y += 20;
  }
  y += 8;
  ctx2d.font = `400 13px ${fontStack}`;
  ctx2d.fillText('Trân trọng,', padX, y);
  y += 19;
  ctx2d.fillStyle = '#134E3A';
  ctx2d.font = `700 13.5px ${fontStack}`;
  ctx2d.fillText('Đội ngũ Times Travel', padX, y);

  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b || null), 'image/png');
      } catch (_) {
        resolve(null);
      }
    });
    if (blob) return blob;
  }
  if (typeof canvas.toDataURL === 'function') {
    const fallbackBlob = dataUrlToPngBlob(canvas.toDataURL('image/png'));
    if (fallbackBlob) return fallbackBlob;
  }
  throw new Error('Không thể xuất ảnh PNG từ bộ vẽ trình duyệt.');
}

function formatReplyTimeShort(rawIso) {
  const s = String(rawIso || '').trim();
  if (!s) return '';
  if (/^\d{2}\/\d{2}\s*[·•-]\s*\d{2}:\d{2}/.test(s) || /^\d{2}:\d{2}$/.test(s)) return s;
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(dt);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    return `${get('day')}/${get('month')} · ${get('hour')}:${get('minute')}`;
  } catch (_) {
    const d = String(dt.getDate()).padStart(2, '0');
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return `${d}/${m} · ${hh}:${mm}`;
  }
}

async function callReplySupplierThreadApi(client, payload) {
  if (!client) throw new Error('Thiếu kết nối OpsClient.');
  if (typeof client.replySupplierThread === 'function') {
    return client.replySupplierThread(payload);
  }
  if (typeof client._request === 'function') {
    return client._request('/api/ops-email', {
      method: 'POST',
      body: { action: 'reply_supplier_thread', ...payload }
    });
  }
  throw new Error('OpsClient chưa hỗ trợ action reply_supplier_thread.');
}

async function callConfirmSupplierCodeApi(client, { orderCode, itemId, code }) {
  if (!client || !orderCode || !itemId || !code) return { ok: true, localOnly: true };
  if (typeof client.quickSaveSupplierCode === 'function') {
    return client.quickSaveSupplierCode({
      orderCode,
      itemId,
      supplierCodes: [code],
      supplierCodeRef: code,
      source: 'ai_accepted',
      supplierCodeSource: 'manual_confirmed'
    });
  }
  if (typeof client.setItemSupplierCode === 'function') {
    return client.setItemSupplierCode(orderCode, itemId, code, {
      mode: 'accept_suggestion',
      source: 'ai_accepted',
      supplierCodeSource: 'manual_confirmed',
      supplierCodes: [code]
    });
  }
  return { ok: true, localOnly: true };
}

/**
 * v6.11.69 — In-place Supplier Reply Modal matching 09-Phan-hoi-NCC-gon.png
 * Mounts inside #tt-ops-root (z-index: 99960), ZERO page navigation.
 */
export function openSupplierReplyModal(ctx = {}, opts = {}) {
  const doc = ctx.doc || globalThis.document;
  const mountRoot = resolveModalMountRoot(doc);
  if (!mountRoot) return { close: () => {}, el: null };

  const existing = doc.querySelector('[data-ops-modal="supplier-reply"]');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const actor = ctx?.actor || ctx?.bootstrap?.actor || {};
  const isReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );

  let order = opts.order && typeof opts.order === 'object' ? { ...opts.order } : {};
  const orderCode = String(opts.orderCode || order.orderCode || '').trim().toUpperCase();
  let items = Array.isArray(opts.items)
    ? opts.items.filter((it) => it && typeof it === 'object' && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
    : (opts.item ? [opts.item] : (Array.isArray(order.items) ? order.items : []));
  let activeItem = opts.item && typeof opts.item === 'object'
    ? opts.item
    : (items.find((it) => String(it.itemId || it.id || '') === String(opts.itemId || '')) || items[0] || {});
  let activeItemId = String(opts.itemId || activeItem.itemId || activeItem.id || '').trim();
  let closed = false;
  let isSending = false;
  let threadData = opts.thread && typeof opts.thread === 'object' ? opts.thread : null;

  const backdrop = doc.createElement('div');
  backdrop.className = 'ops-v69-modal-backdrop';
  backdrop.setAttribute('data-ops-modal', 'supplier-reply');
  backdrop.style.zIndex = '99960';

  const dialog = doc.createElement('div');
  dialog.className = 'ops-v69-modal-dialog ops-v69-reply-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Phản hồi nhà cung cấp');

  const close = () => {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof opts.onClose === 'function') opts.onClose();
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
    }
  };
  doc.addEventListener('keydown', onKeyDown);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });

  // Header
  const head = doc.createElement('div');
  head.className = 'ops-v69-modal-head';
  const headTitleWrap = doc.createElement('div');
  headTitleWrap.className = 'ops-v69-modal-head-titles';
  const h2 = doc.createElement('h2');
  h2.className = 'ops-v69-modal-title';
  h2.textContent = 'Phản hồi nhà cung cấp';
  const subEl = doc.createElement('div');
  subEl.className = 'ops-v69-modal-sub';
  headTitleWrap.append(h2, subEl);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-v69-modal-close';
  closeBtn.setAttribute('data-action', 'close-supplier-reply-modal');
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.textContent = '\u00d7';
  closeBtn.addEventListener('click', close);
  head.append(headTitleWrap, closeBtn);

  const bodyWrap = doc.createElement('div');
  bodyWrap.className = 'ops-v69-modal-body';

  const feedbackEl = doc.createElement('div');
  feedbackEl.className = 'ops-v69-modal-feedback';
  feedbackEl.setAttribute('data-reply-feedback', 'true');
  feedbackEl.hidden = true;

  function showModalFeedback(kind, msg) {
    feedbackEl.hidden = !msg;
    feedbackEl.className = `ops-v69-modal-feedback is-${kind}`;
    feedbackEl.textContent = msg || '';
  }

  // Multi-service switcher pills (rendered when order has > 1 active service)
  const itemSwitcherBar = doc.createElement('div');
  itemSwitcherBar.className = 'ops-v69-item-switcher';
  itemSwitcherBar.setAttribute('data-reply-item-switcher', 'true');
  itemSwitcherBar.hidden = true;

  // CODE Banner Card
  const codeBanner = doc.createElement('div');
  codeBanner.className = 'ops-v69-code-banner';
  codeBanner.setAttribute('data-reply-code-banner', 'true');

  // Honest warning box when service has NO real Gmail thread (NO Fake Reply All!)
  const noThreadWarningBox = doc.createElement('div');
  noThreadWarningBox.className = 'ops-v69-no-thread-box';
  noThreadWarningBox.setAttribute('data-no-gmail-thread-warning', 'true');
  noThreadWarningBox.hidden = true;
  const noThreadMsg = doc.createElement('div');
  noThreadMsg.className = 'ops-v69-no-thread-msg';
  noThreadMsg.textContent = 'Chưa có chuỗi email gửi/nhận với nhà cung cấp trên Gmail cho dịch vụ này. Hệ thống không tạo Reply All giả.';
  const openNewEmailBtn = doc.createElement('button');
  openNewEmailBtn.type = 'button';
  openNewEmailBtn.className = 'ops-v69-btn-forest';
  openNewEmailBtn.setAttribute('data-action', 'open-new-supplier-email');
  openNewEmailBtn.disabled = isReadOnly;
  openNewEmailBtn.textContent = 'Gửi email mới cho NCC';
  openNewEmailBtn.addEventListener('click', () => {
    if (isReadOnly) return;
    close();
    if (typeof opts.onOpenNewSupplierEmail === 'function') {
      opts.onOpenNewSupplierEmail({ orderCode, itemId: activeItemId, order, item: activeItem, items });
    } else if (typeof ctx.onOpenEmailPreview === 'function') {
      ctx.onOpenEmailPreview({
        orderCode,
        itemId: activeItemId,
        items,
        itemStatus: activeItem.itemStatus || activeItem.status || 'draft_unsent',
        mode: 'compose',
        initialTab: 'supplier'
      });
    } else if (typeof ctx.navigate === 'function') {
      ctx.navigate('email-preview', { orderCode, itemId: activeItemId, items, initialTab: 'supplier' });
    }
  });
  noThreadWarningBox.append(noThreadMsg, openNewEmailBtn);

  const codeBannerLeft = doc.createElement('div');
  codeBannerLeft.className = 'ops-v69-code-banner-left';
  const codeBannerLabel = doc.createElement('div');
  codeBannerLabel.className = 'ops-v69-code-banner-label';
  codeBannerLabel.setAttribute('data-reply-code-status-label', 'true');
  const codeBannerVal = doc.createElement('div');
  codeBannerVal.className = 'ops-v69-code-banner-value';
  codeBannerVal.setAttribute('data-reply-code-value', 'true');
  codeBannerLeft.append(codeBannerLabel, codeBannerVal);

  const codeBannerActions = doc.createElement('div');
  codeBannerActions.className = 'ops-v69-code-banner-actions';
  codeBanner.append(codeBannerLeft, codeBannerActions);

  // Original Supplier Email Card
  const origSec = doc.createElement('div');
  origSec.className = 'ops-v69-section';
  const origHead = doc.createElement('div');
  origHead.className = 'ops-v69-section-head';
  const origTitle = doc.createElement('div');
  origTitle.className = 'ops-v69-section-title';
  origTitle.textContent = 'Thư gốc từ NCC';
  const openGmailLink = doc.createElement('a');
  openGmailLink.className = 'ops-v69-gmail-link';
  openGmailLink.setAttribute('data-action', 'open-in-gmail');
  openGmailLink.target = '_blank';
  openGmailLink.rel = 'noopener noreferrer';
  openGmailLink.textContent = 'Mở trong Gmail';
  origHead.append(origTitle, openGmailLink);

  const origCard = doc.createElement('div');
  origCard.className = 'ops-v69-orig-mail-card';
  origCard.setAttribute('data-reply-original-card', 'true');
  const origTop = doc.createElement('div');
  origTop.className = 'ops-v69-orig-mail-top';
  const origFromEl = doc.createElement('strong');
  origFromEl.className = 'ops-v69-orig-mail-from';
  const origDateEl = doc.createElement('span');
  origDateEl.className = 'ops-v69-orig-mail-date';
  origTop.append(origFromEl, origDateEl);
  const origSubjEl = doc.createElement('div');
  origSubjEl.className = 'ops-v69-orig-mail-subj';
  const origBodyEl = doc.createElement('div');
  origBodyEl.className = 'ops-v69-orig-mail-body';
  origCard.append(origTop, origSubjEl, origBodyEl);
  origSec.append(origHead, origCard);

  // Reply All Section
  const replySec = doc.createElement('div');
  replySec.className = 'ops-v69-section';
  const replyHead = doc.createElement('div');
  replyHead.className = 'ops-v69-section-head';
  const replyTitle = doc.createElement('div');
  replyTitle.className = 'ops-v69-section-title';
  replyTitle.textContent = 'Trả lời NCC';
  const replyAllTag = doc.createElement('span');
  replyAllTag.className = 'ops-v69-reply-all-tag';
  replyAllTag.textContent = 'Reply All';
  replyHead.append(replyTitle, replyAllTag);

  const replyGrid = doc.createElement('div');
  replyGrid.className = 'ops-v69-form-rows';

  // TO row
  const toRow = doc.createElement('div');
  toRow.className = 'ops-v69-field-row';
  const toLbl = doc.createElement('label');
  toLbl.className = 'ops-v69-field-lbl';
  toLbl.textContent = 'TO';
  const toInp = doc.createElement('input');
  toInp.type = 'email';
  toInp.className = 'ops-v69-input';
  toInp.setAttribute('data-reply-field', 'to');
  toInp.placeholder = 'Email nhà cung cấp';
  toInp.disabled = isReadOnly;
  toRow.append(toLbl, toInp);

  // CC row (locked 3 mandatory CC + removable extra NCC CC + "+ Thêm CC")
  const ccRow = doc.createElement('div');
  ccRow.className = 'ops-v69-field-row is-top';
  const ccLbl = doc.createElement('div');
  ccLbl.className = 'ops-v69-field-lbl';
  ccLbl.textContent = 'CC';
  const ccCol = doc.createElement('div');
  ccCol.className = 'ops-v69-cc-col';

  const mandatoryWrap = doc.createElement('div');
  mandatoryWrap.className = 'ops-v69-mandatory-cc-row';
  mandatoryWrap.setAttribute('data-mandatory-cc-list', 'true');
  for (const addr of MANDATORY_CC) {
    const chip = doc.createElement('span');
    chip.className = 'ops-v69-cc-chip is-mandatory-locked';
    chip.setAttribute('data-mandatory-cc-chip', addr);
    chip.append(createCheckmarkSvg(doc, 12), doc.createTextNode(addr));
    mandatoryWrap.appendChild(chip);
  }

  let extraCcList = [];
  const extraCcWrap = doc.createElement('div');
  extraCcWrap.className = 'ops-v69-extra-cc-row';
  extraCcWrap.setAttribute('data-extra-cc-list', 'true');

  const addCcInput = doc.createElement('input');
  addCcInput.type = 'email';
  addCcInput.className = 'ops-v69-inline-add-cc';
  addCcInput.setAttribute('data-reply-field', 'add-cc');
  addCcInput.placeholder = '+ Thêm CC';
  addCcInput.disabled = isReadOnly;

  const addCcBtn = doc.createElement('button');
  addCcBtn.type = 'button';
  addCcBtn.className = 'ops-v69-add-cc-btn';
  addCcBtn.setAttribute('data-action', 'reply-add-cc');
  addCcBtn.disabled = isReadOnly;
  addCcBtn.textContent = '+ Thêm CC';

  function renderExtraCcChips() {
    extraCcWrap.innerHTML = '';
    for (const addr of extraCcList) {
      const chip = doc.createElement('span');
      chip.className = 'ops-v69-cc-chip is-removable';
      chip.setAttribute('data-extra-cc-chip', addr);
      const txt = doc.createElement('span');
      txt.textContent = addr;
      const rm = doc.createElement('button');
      rm.type = 'button';
      rm.className = 'ops-v69-cc-chip-rm';
      rm.setAttribute('data-action', 'remove-extra-cc');
      rm.setAttribute('aria-label', `Xóa CC ${addr}`);
      rm.disabled = isReadOnly;
      rm.textContent = '\u00d7';
      rm.addEventListener('click', () => {
        if (isReadOnly) return;
        extraCcList = extraCcList.filter((x) => x !== addr);
        renderExtraCcChips();
      });
      chip.append(txt, rm);
      extraCcWrap.appendChild(chip);
    }
    const addInline = doc.createElement('div');
    addInline.className = 'ops-v69-add-cc-inline';
    addInline.append(addCcInput, addCcBtn);
    extraCcWrap.appendChild(addInline);
  }

  function commitExtraCcInput() {
    const parsed = parseExtraCc(addCcInput.value, toInp.value);
    if (!parsed.length) return;
    let changed = false;
    for (const addr of parsed) {
      if (!extraCcList.includes(addr) && !MANDATORY_CC.includes(addr)) {
        extraCcList.push(addr);
        changed = true;
      }
    }
    addCcInput.value = '';
    if (changed) renderExtraCcChips();
  }
  addCcBtn.addEventListener('click', commitExtraCcInput);
  addCcInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ',' || ev.key === ';') {
      ev.preventDefault();
      commitExtraCcInput();
    }
  });
  addCcInput.addEventListener('blur', commitExtraCcInput);

  ccCol.append(mandatoryWrap, extraCcWrap);
  ccRow.append(ccLbl, ccCol);

  // Subject row
  const subjRow = doc.createElement('div');
  subjRow.className = 'ops-v69-field-row';
  const subjLbl = doc.createElement('label');
  subjLbl.className = 'ops-v69-field-lbl';
  subjLbl.textContent = 'Tiêu đề';
  const subjInp = doc.createElement('input');
  subjInp.type = 'text';
  subjInp.className = 'ops-v69-input';
  subjInp.setAttribute('data-reply-field', 'subject');
  subjInp.disabled = isReadOnly;
  subjRow.append(subjLbl, subjInp);

  // Body textarea + Sales signature wrapped inside unified #D6AB61 gold border matching sent email 1:1
  const bodyInp = doc.createElement('textarea');
  bodyInp.className = 'ops-v69-textarea';
  bodyInp.setAttribute('data-reply-field', 'body');
  bodyInp.rows = 4;
  bodyInp.disabled = isReadOnly;

  const replySigNotice = doc.createElement('div');
  replySigNotice.className = 'ops-emv9-sig-notice';
  replySigNotice.setAttribute('data-reply-sig-notice', 'true');
  const initialReplySigHtml = String(
    opts.salesSignatureHtml
    || ctx?.bootstrap?.actor?.emailSignature?.html
    || ''
  );
  const initialReplySigImages = Array.isArray(opts.salesSignatureImages)
    ? opts.salesSignatureImages
    : (Array.isArray(ctx?.bootstrap?.actor?.emailSignature?.images) ? ctx.bootstrap.actor.emailSignature.images : []);
  populateSalesSignatureNotice(doc, replySigNotice, {
    hasSignature: Boolean(initialReplySigHtml),
    signatureHtml: initialReplySigHtml,
    signatureImages: initialReplySigImages
  });

  const replyTetFrame = createTetGoldFramePreviewBox(doc, 'reply-ncc', [bodyInp, replySigNotice]);

  replyGrid.append(toRow, ccRow, subjRow, replyTetFrame);
  replySec.append(replyHead, replyGrid);

  // Attachment picker
  const attachPicker = createEmailAttachmentPicker(doc, { disabled: isReadOnly });

  bodyWrap.append(feedbackEl, itemSwitcherBar, codeBanner, noThreadWarningBox, origSec, replySec, attachPicker.rootEl);

  // Footer
  const footer = doc.createElement('div');
  footer.className = 'ops-v69-modal-foot';
  const closeFootBtn = doc.createElement('button');
  closeFootBtn.type = 'button';
  closeFootBtn.className = 'ops-v69-btn-outline';
  closeFootBtn.setAttribute('data-action', 'cancel-supplier-reply');
  closeFootBtn.textContent = 'Đóng';
  closeFootBtn.addEventListener('click', close);

  const sendReplyBtn = doc.createElement('button');
  sendReplyBtn.type = 'button';
  sendReplyBtn.className = 'ops-v69-btn-burgundy';
  sendReplyBtn.setAttribute('data-action', 'send-supplier-reply');
  sendReplyBtn.disabled = isReadOnly;
  sendReplyBtn.textContent = 'Gửi trả lời';
  footer.append(closeFootBtn, sendReplyBtn);

  dialog.append(head, bodyWrap, footer);
  backdrop.appendChild(dialog);
  mountRoot.appendChild(backdrop);

  let threadLoadSeq = 0;

  function computeHasRealGmailThread() {
    const messages = Array.isArray(threadData?.messages)
      ? threadData.messages
      : (Array.isArray(threadData?.thread?.messages) ? threadData.thread.messages : []);
    return Boolean(
      String(
        threadData?.gmailThreadId
        || threadData?.thread?.gmailThreadId
        || activeItem?.gmailThreadId
        || ''
      ).trim()
      || messages.length > 0
      || String(activeItem?.lastSupplierReplyMessageId || '').trim()
      || String(activeItem?.lastSentMessageId || '').trim()
    );
  }

  function extractSuggestedAndConfirmedCode(it) {
    const confirmedRef = resolveCurrentItemSupplierCode(it, order, items);
    const src = String(it?.supplierCodeSource || it?.codeSource || '').trim().toLowerCase();
    const sugObj = it?.emailCodeSuggestion;
    const rawSug = String(
      it?.suggestedSupplierCode
      || (typeof sugObj === 'string' ? sugObj : (sugObj?.bestCode || (Array.isArray(sugObj?.candidates) ? sugObj.candidates[0] : '')))
      || ''
    ).trim();
    if (confirmedRef && src === 'email_suggested') {
      return { code: confirmedRef, isConfirmed: false, isSuggested: true };
    }
    if (confirmedRef) {
      return { code: confirmedRef, isConfirmed: true, isSuggested: false };
    }
    if (rawSug) {
      return { code: rawSug, isConfirmed: false, isSuggested: true };
    }
    return { code: '', isConfirmed: false, isSuggested: false };
  }

  function renderItemSwitcherPills() {
    itemSwitcherBar.innerHTML = '';
    if (!Array.isArray(items) || items.length <= 1) {
      itemSwitcherBar.hidden = true;
      return;
    }
    itemSwitcherBar.hidden = false;
    for (let idx = 0; idx < items.length; idx += 1) {
      const it = items[idx];
      const iid = String(it?.itemId || it?.id || '').trim();
      const labelName = String(it?.supplierName || it?.title || `Dịch vụ ${idx + 1}`).trim();
      const itCode = resolveCurrentItemSupplierCode(it, order, items);
      const pill = doc.createElement('button');
      pill.type = 'button';
      const isSelected = iid === activeItemId;
      pill.className = `ops-v69-item-pill${isSelected ? ' is-active' : ''}`;
      pill.setAttribute('data-reply-item-pill', iid);
      pill.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      pill.textContent = itCode ? `${labelName} · ${itCode}` : labelName;
      pill.addEventListener('click', () => {
        if (!iid || iid === activeItemId) return;
        activeItem = it;
        activeItemId = iid;
        threadData = null;
        toInp.value = '';
        subjInp.value = '';
        bodyInp.value = '';
        showModalFeedback('', '');
        hydrateFromState();
        loadThreadForActiveItem();
      });
      itemSwitcherBar.appendChild(pill);
    }
  }

  async function loadThreadForActiveItem() {
    if (!orderCode || !activeItemId || typeof ctx.client?.getEmailThread !== 'function') return;
    const seq = ++threadLoadSeq;
    try {
      const tRes = await ctx.client.getEmailThread(orderCode, activeItemId).catch(() => null);
      if (closed || seq !== threadLoadSeq) return;
      if (tRes) threadData = tRes;
      hydrateFromState();
    } catch (_) {
      // Keep current state
    }
  }

  function renderCodeBanner() {
    const st = extractSuggestedAndConfirmedCode(activeItem);
    codeBannerActions.innerHTML = '';
    if (st.code && st.isConfirmed) {
      codeBannerLabel.textContent = 'CODE NCC · ĐÃ XÁC NHẬN';
      codeBannerVal.textContent = st.code;
      const sendCustBtn = doc.createElement('button');
      sendCustBtn.type = 'button';
      sendCustBtn.className = 'ops-v69-btn-burgundy';
      sendCustBtn.setAttribute('data-action', 'open-send-code-customer');
      sendCustBtn.textContent = 'Gửi CODE cho khách';
      sendCustBtn.addEventListener('click', () => {
        close();
        openCustomerEmailModal(ctx, {
          orderCode,
          itemId: activeItemId,
          order,
          item: activeItem,
          items,
          defaultMode: 'confirm',
          onSent: opts.onUpdated
        });
      });
      codeBannerActions.appendChild(sendCustBtn);
    } else if (st.code && st.isSuggested) {
      codeBannerLabel.textContent = 'CODE NCC · GỢI Ý';
      codeBannerVal.textContent = st.code;
      if (!isReadOnly) {
        const confirmBtn = doc.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'ops-v69-btn-forest';
        confirmBtn.setAttribute('data-action', 'confirm-supplier-code');
        confirmBtn.textContent = 'Xác nhận CODE';
        confirmBtn.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          confirmBtn.textContent = 'Đang xác nhận...';
          try {
            await callConfirmSupplierCodeApi(ctx.client, {
              orderCode,
              itemId: activeItemId,
              code: st.code
            });
            if (closed) return;
            activeItem.supplierCodeRef = st.code;
            activeItem.supplierCodes = [st.code];
            activeItem.supplierCodeSource = 'manual_confirmed';
            activeItem.codeSuggestionBadge = '';
            renderCodeBanner();
            ctx.onToast?.(`Đã xác nhận CODE ${st.code}.`, 'success');
            if (typeof opts.onUpdated === 'function') opts.onUpdated({ orderCode, itemId: activeItemId, code: st.code });
          } catch (err) {
            if (!closed) {
              showModalFeedback('error', err?.message || 'Không thể xác nhận CODE.');
              confirmBtn.disabled = false;
              confirmBtn.textContent = 'Xác nhận CODE';
            }
          }
        });
        codeBannerActions.appendChild(confirmBtn);
      }
    } else {
      codeBannerLabel.textContent = 'CODE NCC · CHƯA CÓ CODE';
      codeBannerVal.textContent = '—';
    }
  }

  function hydrateFromState() {
    const supName = String(activeItem.supplierName || activeItem.title || order.primaryServiceName || 'Nhà cung cấp').trim();
    subEl.textContent = [orderCode, supName].filter(Boolean).join(' · ');

    renderItemSwitcherPills();
    renderCodeBanner();

    const messages = Array.isArray(threadData?.messages)
      ? threadData.messages
      : (Array.isArray(threadData?.thread?.messages) ? threadData.thread.messages : []);
    const hasRealGmailThread = computeHasRealGmailThread();

    noThreadWarningBox.hidden = hasRealGmailThread;
    replyAllTag.hidden = !hasRealGmailThread;
    if (!hasRealGmailThread) {
      sendReplyBtn.disabled = true;
      sendReplyBtn.setAttribute('data-no-gmail-thread', 'true');
    } else {
      sendReplyBtn.disabled = isReadOnly || isSending;
      sendReplyBtn.removeAttribute('data-no-gmail-thread');
    }

    const supplierMessages = messages.filter((m) => m && (m.direction === 'inbound' || m.isSupplierReply === true || !String(m.from || '').toLowerCase().includes('@timestravel.vn')));
    const latestInbound = supplierMessages[supplierMessages.length - 1] || messages[messages.length - 1] || null;

    const origFrom = hasRealGmailThread
      ? String(
        latestInbound?.from
        || activeItem.lastSupplierReplyFrom
        || activeItem.supplierReplyFrom
        || `Bộ phận đặt phòng ${supName}`
      ).trim()
      : supName;
    const origTime = hasRealGmailThread
      ? formatReplyTimeShort(
        latestInbound?.sentAt
        || latestInbound?.date
        || latestInbound?.receivedAt
        || activeItem.lastSupplierReplyAt
        || activeItem.supplierReplyAt
        || ''
      )
      : '';
    const origSubject = hasRealGmailThread
      ? String(
        latestInbound?.subject
        || threadData?.subject
        || activeItem.lastEmailSubject
        || `Re: ${supName} | ${orderCode}`
      ).trim()
      : 'Chưa có chuỗi email trên Gmail';
    const origSnippet = hasRealGmailThread
      ? String(
        latestInbound?.bodyText
        || latestInbound?.snippet
        || activeItem.lastSupplierReplySnippet
        || activeItem.supplierReplySnippet
        || 'Chưa có nội dung phản hồi chi tiết từ nhà cung cấp.'
      ).trim()
      : 'Chưa có chuỗi email gửi/nhận với nhà cung cấp trên Gmail cho dịch vụ này.';

    origFromEl.textContent = origFrom;
    origDateEl.textContent = origTime;
    origSubjEl.textContent = origSubject;
    origBodyEl.textContent = origSnippet;

    const gmailUrl = hasRealGmailThread
      ? String(
        threadData?.gmailWebUrl
        || threadData?.thread?.gmailWebUrl
        || activeItem.gmailWebUrl
        || ''
      ).trim()
      : '';
    if (/^https:\/\/mail\.google\.com\//.test(gmailUrl)) {
      openGmailLink.href = gmailUrl;
      openGmailLink.classList.remove('is-disabled');
      openGmailLink.removeAttribute('aria-disabled');
    } else {
      openGmailLink.removeAttribute('href');
      openGmailLink.classList.add('is-disabled');
      openGmailLink.setAttribute('aria-disabled', 'true');
    }

    const extractEmailAddr = (raw) => {
      const m = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(String(raw || ''));
      return m ? m[1].toLowerCase() : '';
    };
    const replyToDefault = extractEmailAddr(latestInbound?.replyTo || latestInbound?.from)
      || String(activeItem.bookingEmailOverride || activeItem.verifiedSupplierEmail || '').trim().toLowerCase();
    if (!toInp.value) toInp.value = replyToDefault;

    const seedCcSources = [
      ...(Array.isArray(latestInbound?.cc) ? latestInbound.cc : (latestInbound?.cc ? [latestInbound.cc] : [])),
      ...(Array.isArray(threadData?.cc) ? threadData.cc : []),
      ...(Array.isArray(activeItem.bookingCcOverride) ? activeItem.bookingCcOverride : []),
      ...(Array.isArray(activeItem.supplierCc) ? activeItem.supplierCc : [])
    ];
    extraCcList = parseExtraCc(seedCcSources, toInp.value);
    renderExtraCcChips();

    if (!subjInp.value) {
      subjInp.value = hasRealGmailThread
        ? (/^re:/i.test(origSubject) ? origSubject : `Re: ${origSubject}`)
        : `${supName} | ${orderCode}`;
    }
    if (!bodyInp.value) {
      const st = extractSuggestedAndConfirmedCode(activeItem);
      bodyInp.value = st.code
        ? 'Dear team,\n\nTimes Travel đã nhận CODE. Cảm ơn team!'
        : 'Dear team,\n\nTimes Travel đã nhận được thông tin phản hồi từ khách sạn. Cảm ơn team!';
    }
  }

  sendReplyBtn.addEventListener('click', async () => {
    if (isReadOnly || isSending) return;
    if (!computeHasRealGmailThread()) {
      showModalFeedback('error', 'Chưa có chuỗi email gửi/nhận với nhà cung cấp trên Gmail cho dịch vụ này. Hệ thống không tạo Reply All giả.');
      return;
    }
    if (attachPicker.getError()) {
      showModalFeedback('error', attachPicker.getError());
      return;
    }
    commitExtraCcInput();
    showModalFeedback('', '');
    const to = toInp.value.trim().toLowerCase();
    const subject = subjInp.value.trim();
    const body = bodyInp.value.trim();
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
      showModalFeedback('error', 'Vui lòng nhập email người nhận (TO) hợp lệ.');
      toInp.focus();
      return;
    }
    if (!subject) {
      showModalFeedback('error', 'Tiêu đề email không được để trống.');
      subjInp.focus();
      return;
    }
    if (!body) {
      showModalFeedback('error', 'Nội dung trả lời không được để trống.');
      bodyInp.focus();
      return;
    }
    const cc = [...MANDATORY_CC, ...parseExtraCc(extraCcList, to)];
    const attachments = attachPicker.getAttachments();
    const activeGmailThreadId = String(
      threadData?.gmailThreadId
      || threadData?.thread?.gmailThreadId
      || activeItem?.gmailThreadId
      || ''
    ).trim();

    isSending = true;
    sendReplyBtn.disabled = true;
    sendReplyBtn.textContent = 'Đang gửi...';
    try {
      await callReplySupplierThreadApi(ctx.client, {
        orderCode,
        itemId: activeItemId,
        ...(activeGmailThreadId ? { gmailThreadId: activeGmailThreadId } : {}),
        to,
        cc,
        subject,
        body,
        bodyText: body,
        attachments
      });
      if (closed) return;
      ctx.onToast?.(`Đã gửi trả lời tới ${to}.`, 'success');
      if (typeof opts.onUpdated === 'function') opts.onUpdated({ orderCode, itemId: activeItemId, replied: true });
      close();
    } catch (err) {
      if (!closed) {
        showModalFeedback('error', err?.message || 'Gửi trả lời NCC thất bại.');
      }
    } finally {
      isSending = false;
      if (!closed) {
        sendReplyBtn.disabled = isReadOnly || !computeHasRealGmailThread();
        sendReplyBtn.textContent = 'Gửi trả lời';
      }
    }
  });

  hydrateFromState();

  // Async hydration if invoked from Order List (missing/partial items or missing thread)
  (async () => {
    try {
      const isPartialActiveItem = Boolean(
        !activeItemId
        || !items.length
        || (
          !activeItem?.roomLines
          && !activeItem?.gmailThreadId
          && !activeItem?.lastSentMessageId
          && !activeItem?.lastSupplierReplyMessageId
          && !activeItem?.verifiedSupplierEmail
        )
      );
      if (isPartialActiveItem && orderCode && typeof ctx.client?.getOrderDetail === 'function') {
        const dRes = await ctx.client.getOrderDetail(orderCode).catch(() => null);
        if (closed) return;
        if (dRes?.order) order = { ...order, ...dRes.order };
        const fetchedItems = Array.isArray(dRes?.items)
          ? dRes.items.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
          : [];
        if (fetchedItems.length) {
          items = fetchedItems;
          activeItem = fetchedItems.find((it) => String(it.itemId || it.id || '') === activeItemId) || fetchedItems[0];
          activeItemId = String(activeItem.itemId || activeItem.id || '').trim();
        }
        if (!closed) hydrateFromState();
      }
      if (!threadData && orderCode && activeItemId && typeof ctx.client?.getEmailThread === 'function') {
        await loadThreadForActiveItem();
      }
      if (!initialReplySigHtml && !closed && typeof ctx.client?.getEmailSignature === 'function') {
        const sigRes = await ctx.client.getEmailSignature().catch(() => null);
        if (!closed && sigRes?.signature) {
          const sigObj = sigRes.signature;
          const sigEnabled = sigObj.enabled !== false;
          populateSalesSignatureNotice(doc, replySigNotice, {
            hasSignature: Boolean(sigEnabled && sigObj.html),
            signatureHtml: sigEnabled ? String(sigObj.html || '') : '',
            signatureImages: Array.isArray(sigObj.images) ? sigObj.images : []
          });
        }
      }
    } catch (_) {
      // Keep already-hydrated state
    }
  })();

  return { close, el: backdrop };
}

/**
 * v6.11.69 — In-place Customer Email Modal matching 16-CHOT, 17-CHOT, 18..21
 * Mounts inside #tt-ops-root (z-index: 99960), Desktop max-width 760px & Mobile bottom-sheet/screen.
 */
export function openCustomerEmailModal(ctx = {}, opts = {}) {
  const doc = ctx.doc || globalThis.document;
  const mountRoot = resolveModalMountRoot(doc);
  if (!mountRoot) return { close: () => {}, el: null };

  const existing = doc.querySelector('[data-ops-modal="customer-email"]');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const actor = ctx?.actor || ctx?.bootstrap?.actor || {};
  const isReadOnly = Boolean(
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
  const dataEnv = String(opts.dataEnv || opts.order?.dataEnv || ctx?.bootstrap?.config?.activeDataEnv || 'live').toLowerCase();

  let order = opts.order && typeof opts.order === 'object' ? { ...opts.order } : {};
  const orderCode = String(opts.orderCode || order.orderCode || '').trim().toUpperCase();
  let items = Array.isArray(opts.items)
    ? opts.items.filter((it) => it && typeof it === 'object' && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
    : (opts.item ? [opts.item] : (Array.isArray(order.items) ? order.items : []));
  let activeItem = opts.item && typeof opts.item === 'object'
    ? opts.item
    : (items.find((it) => String(it.itemId || it.id || '') === String(opts.itemId || '')) || items[0] || {});
  let activeItemId = String(opts.itemId || activeItem.itemId || activeItem.id || '').trim();

  let closed = false;
  let isSending = false;
  let currentMode = opts.defaultMode === 'confirm_payment' ? 'confirm_payment' : 'confirm';
  const showAllItems = Boolean(!opts.itemId && !opts.item && items.length > 1);
  const hydratedHotelMetaByItemId = new Map();
  let subjectManuallyEdited = false;
  let customIntroText = '';
  let customSpecialRequest = null;
  let isEditingBody = false;

  // Optional internal CC (unchecked by default!)
  const selectedInternalCcSet = new Set();
  let customExtraCcList = [];

  // Payment & QR state (fail-closed: never sends mismatched QR!)
  let requestedAmountVal = 0;
  let verifiedQr = null; // { amount, qrPayload, svgHtml, paymentIntentId }
  let qrAttached = false;
  let qrInvalidatedMsg = '';
  let qrGenerating = false;

  const backdrop = doc.createElement('div');
  backdrop.className = 'ops-v69-modal-backdrop';
  backdrop.setAttribute('data-ops-modal', 'customer-email');
  backdrop.style.zIndex = '99960';

  const dialog = doc.createElement('div');
  dialog.className = 'ops-v69-modal-dialog ops-v69-customer-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Gửi email cho khách');

  const close = () => {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof opts.onClose === 'function') opts.onClose();
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
    }
  };
  doc.addEventListener('keydown', onKeyDown);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });

  // Header
  const head = doc.createElement('div');
  head.className = 'ops-v69-modal-head';
  const headTitles = doc.createElement('div');
  headTitles.className = 'ops-v69-modal-head-titles';
  const h2 = doc.createElement('h2');
  h2.className = 'ops-v69-modal-title';
  h2.textContent = 'Gửi email cho khách';
  const subEl = doc.createElement('div');
  subEl.className = 'ops-v69-modal-sub';
  headTitles.append(h2, subEl);

  const headRight = doc.createElement('div');
  headRight.className = 'ops-v69-modal-head-right';
  const codePill = doc.createElement('span');
  codePill.className = 'ops-v69-header-code-pill';
  codePill.setAttribute('data-customer-modal-code-pill', 'true');
  codePill.hidden = true;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-v69-modal-close';
  closeBtn.setAttribute('data-action', 'close-customer-email-modal');
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.textContent = '\u00d7';
  closeBtn.addEventListener('click', close);
  headRight.append(codePill, closeBtn);
  head.append(headTitles, headRight);

  const bodyWrap = doc.createElement('div');
  bodyWrap.className = 'ops-v69-modal-body';

  const feedbackEl = doc.createElement('div');
  feedbackEl.className = 'ops-v69-modal-feedback';
  feedbackEl.setAttribute('data-customer-modal-feedback', 'true');
  feedbackEl.hidden = true;
  function showFeedback(kind, msg) {
    feedbackEl.hidden = !msg;
    feedbackEl.className = `ops-v69-modal-feedback is-${kind}`;
    feedbackEl.textContent = msg || '';
  }

  // Mobile CODE banner (mirrors 20/21 mobile top bar)
  const mobileCodeBar = doc.createElement('div');
  mobileCodeBar.className = 'ops-v69-mob-code-bar';
  mobileCodeBar.setAttribute('data-customer-mobile-code-bar', 'true');
  const mobCodeLbl = doc.createElement('span');
  mobCodeLbl.textContent = 'CODE PHÒNG';
  const mobCodeVal = doc.createElement('strong');
  mobileCodeBar.append(mobCodeLbl, mobCodeVal);
  mobileCodeBar.hidden = true;

  // TO row
  const toRow = doc.createElement('div');
  toRow.className = 'ops-v69-field-row';
  const toLbl = doc.createElement('label');
  toLbl.className = 'ops-v69-field-lbl';
  toLbl.textContent = 'TO';
  const toInp = doc.createElement('input');
  toInp.type = 'email';
  toInp.className = 'ops-v69-input';
  toInp.setAttribute('data-cust-modal-field', 'to');
  toInp.placeholder = 'khach@example.com';
  toInp.value = String(order.customerEmail || order.ctvEmail || '').trim().toLowerCase();
  toInp.disabled = isReadOnly;
  toRow.append(toLbl, toInp);

  // CC row (OPTIONAL 3 internal checkboxes + "Chọn cả 3" + "+ Thêm CC")
  const ccRow = doc.createElement('div');
  ccRow.className = 'ops-v69-field-row is-top';
  const ccLbl = doc.createElement('div');
  ccLbl.className = 'ops-v69-field-lbl';
  ccLbl.textContent = 'CC';
  const ccCol = doc.createElement('div');
  ccCol.className = 'ops-v69-cc-col';

  const internalCcRow = doc.createElement('div');
  internalCcRow.className = 'ops-v69-internal-cc-row';
  const internalCheckboxes = new Map();

  const toggleAllBtn = doc.createElement('button');
  toggleAllBtn.type = 'button';
  toggleAllBtn.className = 'ops-v69-toggle-all-cc-btn';
  toggleAllBtn.setAttribute('data-action', 'toggle-all-internal-cc');
  toggleAllBtn.disabled = isReadOnly;
  toggleAllBtn.textContent = 'Chọn cả 3';

  function syncInternalCcUi() {
    let checkedCount = 0;
    for (const [addr, cb] of internalCheckboxes.entries()) {
      const checked = selectedInternalCcSet.has(addr);
      cb.checked = checked;
      cb.closest('label')?.classList.toggle('is-checked', checked);
      if (checked) checkedCount += 1;
    }
    const allChecked = checkedCount === INTERNAL_CC_OPTIONS.length;
    toggleAllBtn.setAttribute('aria-pressed', allChecked ? 'true' : 'false');
    toggleAllBtn.classList.toggle('is-all-selected', allChecked);
  }

  for (const opt of INTERNAL_CC_OPTIONS) {
    const lbl = doc.createElement('label');
    lbl.className = 'ops-v69-internal-cc-opt';
    const cb = doc.createElement('input');
    cb.type = 'checkbox';
    cb.setAttribute('data-internal-cc-checkbox', opt.email);
    cb.disabled = isReadOnly;
    cb.checked = false;
    cb.addEventListener('change', () => {
      if (cb.checked) selectedInternalCcSet.add(opt.email);
      else selectedInternalCcSet.delete(opt.email);
      syncInternalCcUi();
    });
    const fullSpan = doc.createElement('span');
    fullSpan.className = 'ops-v69-cc-full-lbl';
    fullSpan.textContent = opt.email;
    const shortSpan = doc.createElement('span');
    shortSpan.className = 'ops-v69-cc-short-lbl';
    shortSpan.textContent = opt.shortLabel;
    lbl.append(cb, fullSpan, shortSpan);
    internalCheckboxes.set(opt.email, cb);
    internalCcRow.appendChild(lbl);
  }

  toggleAllBtn.addEventListener('click', () => {
    if (isReadOnly) return;
    const allChecked = INTERNAL_CC_OPTIONS.every((o) => selectedInternalCcSet.has(o.email));
    if (allChecked) {
      selectedInternalCcSet.clear();
    } else {
      for (const o of INTERNAL_CC_OPTIONS) selectedInternalCcSet.add(o.email);
    }
    syncInternalCcUi();
  });
  internalCcRow.appendChild(toggleAllBtn);

  const customCcWrap = doc.createElement('div');
  customCcWrap.className = 'ops-v69-extra-cc-row';
  const addCcInp = doc.createElement('input');
  addCcInp.type = 'email';
  addCcInp.className = 'ops-v69-inline-add-cc is-wide';
  addCcInp.setAttribute('data-cust-modal-field', 'add-cc');
  addCcInp.placeholder = '+ Thêm CC';
  addCcInp.disabled = isReadOnly;

  function renderCustomCcChips() {
    customCcWrap.innerHTML = '';
    for (const addr of customExtraCcList) {
      const chip = doc.createElement('span');
      chip.className = 'ops-v69-cc-chip is-removable';
      chip.setAttribute('data-cust-extra-cc-chip', addr);
      const t = doc.createElement('span');
      t.textContent = addr;
      const rm = doc.createElement('button');
      rm.type = 'button';
      rm.className = 'ops-v69-cc-chip-rm';
      rm.setAttribute('aria-label', `Xóa CC ${addr}`);
      rm.textContent = '\u00d7';
      rm.addEventListener('click', () => {
        customExtraCcList = customExtraCcList.filter((x) => x !== addr);
        renderCustomCcChips();
      });
      chip.append(t, rm);
      customCcWrap.appendChild(chip);
    }
    customCcWrap.appendChild(addCcInp);
  }

  function commitCustomCc() {
    const raw = String(addCcInp.value || '').trim();
    if (!raw) return;
    const toNorm = toInp.value.trim().toLowerCase();
    const parts = raw.split(/[;,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    for (const p of parts) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p) || p === toNorm) continue;
      if (INTERNAL_CC_OPTIONS.some((o) => o.email === p)) {
        selectedInternalCcSet.add(p);
        syncInternalCcUi();
      } else if (!customExtraCcList.includes(p)) {
        customExtraCcList.push(p);
      }
    }
    addCcInp.value = '';
    renderCustomCcChips();
  }
  addCcInp.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ',' || ev.key === ';') {
      ev.preventDefault();
      commitCustomCc();
    }
  });
  addCcInp.addEventListener('blur', commitCustomCc);
  renderCustomCcChips();

  ccCol.append(internalCcRow, customCcWrap);
  ccRow.append(ccLbl, ccCol);

  // Mode Toggle row (ALWAYS visible — both with CODE and without CODE per M21!)
  const modeRow = doc.createElement('div');
  modeRow.className = 'ops-v69-field-row';
  modeRow.setAttribute('data-cust-mode-row', 'true');
  const modeLbl = doc.createElement('div');
  modeLbl.className = 'ops-v69-field-lbl';
  modeLbl.textContent = 'Mẫu';
  const modeTabs = doc.createElement('div');
  modeTabs.className = 'ops-v69-mode-tabs';

  const modeConfirmBtn = doc.createElement('button');
  modeConfirmBtn.type = 'button';
  modeConfirmBtn.className = 'ops-v69-mode-tab';
  modeConfirmBtn.setAttribute('data-cust-template-mode', 'confirm');
  modeConfirmBtn.textContent = 'Gửi CODE';

  const modePayBtn = doc.createElement('button');
  modePayBtn.type = 'button';
  modePayBtn.className = 'ops-v69-mode-tab';
  modePayBtn.setAttribute('data-cust-template-mode', 'confirm_payment');
  modePayBtn.textContent = 'Gửi CODE + thanh toán';

  modeTabs.append(modeConfirmBtn, modePayBtn);
  modeRow.append(modeLbl, modeTabs);

  // Payment Summary Bar (Template 2 only)
  const paySummaryBar = doc.createElement('div');
  paySummaryBar.className = 'ops-v69-pay-summary-bar';
  paySummaryBar.setAttribute('data-cust-payment-summary-bar', 'true');
  paySummaryBar.hidden = true;

  const mkSummaryCell = (lblTxt, key) => {
    const cell = doc.createElement('div');
    cell.className = 'ops-v69-pay-cell';
    const l = doc.createElement('span');
    l.className = 'ops-v69-pay-cell-lbl';
    l.textContent = lblTxt;
    const v = doc.createElement('strong');
    v.className = 'ops-v69-pay-cell-val';
    v.setAttribute('data-cust-pay-metric', key);
    cell.append(l, v);
    return { cell, valEl: v };
  };
  const sumTotalCell = mkSummaryCell('Tổng thu', 'total_receivable');
  const sumReceivedCell = mkSummaryCell('Đã thu', 'actual_received');
  const sumRemainCell = mkSummaryCell('Còn phải thu', 'remaining_receivable');
  sumRemainCell.valEl.classList.add('is-amber');

  const reqAmtCell = doc.createElement('div');
  reqAmtCell.className = 'ops-v69-pay-cell is-input-cell';
  const reqAmtLbl = doc.createElement('label');
  reqAmtLbl.className = 'ops-v69-pay-cell-lbl is-amber';
  reqAmtLbl.textContent = 'Yêu cầu thanh toán';
  const reqAmtInput = doc.createElement('input');
  reqAmtInput.type = 'text';
  reqAmtInput.inputMode = 'numeric';
  reqAmtInput.className = 'ops-v69-pay-amount-input';
  reqAmtInput.setAttribute('data-cust-modal-field', 'requestedAmount');
  reqAmtInput.disabled = isReadOnly;
  reqAmtCell.append(reqAmtLbl, reqAmtInput);

  paySummaryBar.append(sumTotalCell.cell, sumReceivedCell.cell, sumRemainCell.cell, reqAmtCell);

  // Subject row
  const subjRow = doc.createElement('div');
  subjRow.className = 'ops-v69-field-row';
  const subjLbl = doc.createElement('label');
  subjLbl.className = 'ops-v69-field-lbl';
  subjLbl.textContent = 'Tiêu đề';
  const subjInp = doc.createElement('input');
  subjInp.type = 'text';
  subjInp.className = 'ops-v69-input';
  subjInp.setAttribute('data-cust-modal-field', 'subject');
  subjInp.disabled = isReadOnly;
  subjInp.addEventListener('input', () => { subjectManuallyEdited = true; });
  subjRow.append(subjLbl, subjInp);

  // Nội dung email section + Chỉnh sửa toggle + live CHOT HTML preview
  const contentHead = doc.createElement('div');
  contentHead.className = 'ops-v69-section-head';
  const contentLbl = doc.createElement('div');
  contentLbl.className = 'ops-v69-section-title';
  contentLbl.textContent = 'Nội dung email';
  const editToggleBtn = doc.createElement('button');
  editToggleBtn.type = 'button';
  editToggleBtn.className = 'ops-v69-link-burgundy';
  editToggleBtn.setAttribute('data-action', 'toggle-edit-customer-body');
  editToggleBtn.disabled = isReadOnly;
  editToggleBtn.textContent = 'Chỉnh sửa';
  contentHead.append(contentLbl, editToggleBtn);

  const editorPanel = doc.createElement('div');
  editorPanel.className = 'ops-v69-inline-body-editor';
  editorPanel.setAttribute('data-cust-modal-editor', 'true');
  editorPanel.hidden = true;

  const displayOverrides = {};
  const editedOverrideKeys = new Set();
  const editorFields = {};

  const editorGrid = doc.createElement('div');
  editorGrid.className = 'ops-v69-editor-grid';

  function addEditorField({ key, label, placeholder = '', multiline = false, fullWidth = false, inputMode = '' }) {
    const fieldWrap = doc.createElement('div');
    fieldWrap.className = `ops-v69-editor-field${fullWidth ? ' is-full' : ''}`;
    const lbl = doc.createElement('label');
    lbl.className = 'ops-v69-editor-sub-lbl';
    lbl.textContent = label;
    const ctrl = multiline ? doc.createElement('textarea') : doc.createElement('input');
    if (multiline) {
      ctrl.className = 'ops-v69-textarea';
      ctrl.rows = 2;
    } else {
      ctrl.type = 'text';
      ctrl.className = 'ops-v69-input';
      if (inputMode) ctrl.inputMode = inputMode;
    }
    ctrl.setAttribute('data-cust-modal-field', key);
    ctrl.placeholder = placeholder;
    ctrl.disabled = isReadOnly;
    fieldWrap.append(lbl, ctrl);
    editorGrid.appendChild(fieldWrap);
    editorFields[key] = ctrl;
    return ctrl;
  }

  const edGuestInp = addEditorField({ key: 'guestRepName', label: 'Khách đại diện nhận phòng', placeholder: 'VD: Nguyễn Văn A' });
  const edSupplierInp = addEditorField({ key: 'supplierName', label: 'Khách sạn / Nhà cung cấp', placeholder: 'VD: KOI Resort & Residence Đà Nẵng' });
  const edHotelAddressInp = addEditorField({ key: 'hotelAddress', label: 'Địa chỉ khách sạn', placeholder: 'VD: 11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng' });
  const edHotelPhoneInp = addEditorField({ key: 'hotelPublicPhone', label: 'Hotline / SĐT lễ tân khách sạn', placeholder: 'VD: 0236 3556 999 (chỉ SĐT công khai KS)' });
  const edCodeInp = addEditorField({ key: 'code', label: 'Mã xác nhận phòng / CODE', placeholder: 'VD: 669766' });
  const edStayDatesInp = addEditorField({ key: 'stayDatesText', label: 'Nhận phòng / Trả phòng / Số đêm', placeholder: 'VD: 02/01/2027 - 04/01/2027 · 2 đêm' });
  const edCheckInTimeInp = addEditorField({ key: 'checkInTime', label: 'Giờ nhận phòng (chỉ điền khi đã xác nhận)', placeholder: 'VD: 15:00' });
  const edCheckOutTimeInp = addEditorField({ key: 'checkOutTime', label: 'Giờ trả phòng (chỉ điền khi đã xác nhận)', placeholder: 'VD: 12:00' });
  const edRoomInfoInp = addEditorField({ key: 'roomInfoText', label: 'Hạng phòng / Giường / Số phòng', placeholder: 'VD: 1 phòng Deluxe Studio · Giường đôi (Double)' });
  const edGuestCountInp = addEditorField({ key: 'guestCountText', label: 'Số khách & tuổi trẻ em', placeholder: 'VD: 2 người lớn · 1 trẻ em (8 tuổi)' });
  const edEntitlementsInp = addEditorField({ key: 'entitlementsText', label: 'Dịch vụ bao gồm', placeholder: 'VD: Ăn sáng' });
  const edSpecialReqInp = addEditorField({ key: 'specialRequestText', label: 'Yêu cầu đặc biệt', placeholder: DEFAULT_SPECIAL_REQUEST_DISCLAIMER });
  const edGreetingInp = addEditorField({ key: 'greeting', label: 'Lời chào', placeholder: 'VD: Kính gửi anh/chị Nguyễn Văn A,', fullWidth: true });
  const introTa = addEditorField({ key: 'customIntro', label: 'Lời mở đầu gửi khách', placeholder: 'Times Travel xin xác nhận thông tin đặt phòng của anh/chị.', multiline: true, fullWidth: true });
  const edFooterNoteTa = addEditorField({ key: 'footerNote', label: 'Lưu ý cuối thư', placeholder: 'VD: Quý khách vui lòng mang theo CCCD khi nhận phòng.', multiline: true, fullWidth: true });
  const edClosingWishInp = addEditorField({ key: 'closingWish', label: 'Lời chúc cuối thư', placeholder: 'VD: Chúc anh/chị có một kỳ nghỉ trọn vẹn tại Đà Nẵng!', fullWidth: true });
  const edPayAmtInp = addEditorField({ key: 'paymentAmountVnd', label: 'Số tiền đề nghị thanh toán (VND)', placeholder: 'VD: 46.000', inputMode: 'numeric' });
  const edTransferContentInp = addEditorField({ key: 'transferContent', label: 'Nội dung chuyển khoản', placeholder: orderCode || 'Mã đơn hàng' });

  function getEffectiveTransferContent() {
    const raw = editedOverrideKeys.has('transferContent')
      ? String(displayOverrides.transferContent || '').trim()
      : String(edTransferContentInp.value || '').trim();
    return raw || orderCode;
  }

  function invalidateStaleQr(reasonMsg) {
    if (!verifiedQr) return;
    verifiedQr = null;
    qrAttached = false;
    qrPreviewPopover.hidden = true;
    qrInvalidatedMsg = reasonMsg;
  }

  function applyPaymentAmountChange(rawVal, source) {
    const parsed = parseStrictVndInput(rawVal, { allowEmpty: true, allowNegative: false });
    const nextAmt = parsed.ok && parsed.value !== null ? Math.round(parsed.value) : 0;
    requestedAmountVal = nextAmt;
    displayOverrides.paymentAmountVnd = nextAmt;
    editedOverrideKeys.add('paymentAmountVnd');
    if (source !== 'summary') {
      reqAmtInput.value = nextAmt > 0 ? formatVndNumberDots(nextAmt) : '0';
    }
    if (source !== 'editor') {
      edPayAmtInp.value = nextAmt > 0 ? formatVndNumberDots(nextAmt) : '0';
    }
    if (verifiedQr && Number(verifiedQr.amount) !== nextAmt) {
      invalidateStaleQr('Số tiền yêu cầu thanh toán đã thay đổi — mã QR cũ đã bị hủy. Bấm Tạo lại QR nếu muốn đính kèm QR mới.');
    }
    renderQrBar();
    refreshPreviewOnly();
  }

  const bindTextOverride = (ctrl, key, { syncCodePill = false } = {}) => {
    ctrl.addEventListener('input', () => {
      editedOverrideKeys.add(key);
      displayOverrides[key] = ctrl.value;
      if (key === 'specialRequestText') customSpecialRequest = ctrl.value;
      if (syncCodePill) {
        hydrateCodePillAndModeFromCurrentCode();
      }
      refreshPreviewOnly();
      syncQuickActionButtons();
    });
  };

  bindTextOverride(edGuestInp, 'guestRepName');
  bindTextOverride(edSupplierInp, 'supplierName');
  bindTextOverride(edHotelAddressInp, 'hotelAddress');
  bindTextOverride(edHotelPhoneInp, 'hotelPublicPhone');
  bindTextOverride(edCodeInp, 'code', { syncCodePill: true });
  bindTextOverride(edStayDatesInp, 'stayDatesText');
  bindTextOverride(edCheckInTimeInp, 'checkInTime');
  bindTextOverride(edCheckOutTimeInp, 'checkOutTime');
  bindTextOverride(edRoomInfoInp, 'roomInfoText');
  bindTextOverride(edGuestCountInp, 'guestCountText');
  bindTextOverride(edEntitlementsInp, 'entitlementsText');
  bindTextOverride(edSpecialReqInp, 'specialRequestText');
  bindTextOverride(edGreetingInp, 'greeting');
  bindTextOverride(edFooterNoteTa, 'footerNote');
  bindTextOverride(edClosingWishInp, 'closingWish');

  introTa.addEventListener('input', () => {
    customIntroText = introTa.value;
    displayOverrides.editableIntro = introTa.value;
    editedOverrideKeys.add('customIntro');
    refreshPreviewOnly();
  });

  edPayAmtInp.addEventListener('input', () => {
    applyPaymentAmountChange(edPayAmtInp.value, 'editor');
  });

  edTransferContentInp.addEventListener('input', () => {
    editedOverrideKeys.add('transferContent');
    displayOverrides.transferContent = edTransferContentInp.value;
    const nextTc = getEffectiveTransferContent();
    if (verifiedQr && String(verifiedQr.transferContent || orderCode).trim().toUpperCase() !== nextTc.toUpperCase()) {
      invalidateStaleQr('Nội dung chuyển khoản đã thay đổi — mã QR cũ đã bị hủy. Bấm Tạo lại QR nếu muốn đính kèm QR mới.');
    }
    renderQrBar();
    refreshPreviewOnly();
    syncQuickActionButtons();
  });

  editorPanel.appendChild(editorGrid);

  editToggleBtn.addEventListener('click', () => {
    isEditingBody = !isEditingBody;
    editorPanel.hidden = !isEditingBody;
    editToggleBtn.textContent = isEditingBody ? 'Xong chỉnh sửa' : 'Chỉnh sửa';
  });

  // Compact Copyable Bank/Code & Zalo PNG Action Bar
  const quickActionsBar = doc.createElement('div');
  quickActionsBar.className = 'ops-v69-quick-actions-bar';
  quickActionsBar.setAttribute('data-customer-quick-actions', 'true');

  const mkQuickActionBtn = (action, label, extraClass = '') => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `ops-v69-quick-action-btn${extraClass ? ` ${extraClass}` : ''}`;
    b.setAttribute('data-action', action);
    b.textContent = label;
    return b;
  };

  const copyBankAccBtn = mkQuickActionBtn('copy-bank-account', 'Sao chép số TK');
  const copyTransferBtn = mkQuickActionBtn('copy-transfer-content', 'Sao chép nội dung CK');
  const copyCodeBtn = mkQuickActionBtn('copy-supplier-code', 'Sao chép CODE');
  const copyPngBtn = mkQuickActionBtn('copy-customer-card-png', 'Sao chép ảnh', 'is-accent');
  const downloadPngBtn = mkQuickActionBtn('download-customer-card-png', 'Tải PNG', 'is-accent');
  quickActionsBar.append(copyBankAccBtn, copyTransferBtn, copyCodeBtn, copyPngBtn, downloadPngBtn);

  async function copyPlainTextSmart(text, successMsg) {
    const val = String(text || '').trim();
    if (!val) {
      showFeedback('error', 'Không có nội dung để sao chép.');
      return false;
    }
    const nav = doc?.defaultView?.navigator || globalThis.navigator;
    try {
      if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
        await nav.clipboard.writeText(val);
        ctx.onToast?.(successMsg, 'success');
        return true;
      }
    } catch (_) {
      // Fall through to mobile-safe execCommand fallback
    }
    try {
      if (doc?.body && typeof doc.execCommand === 'function') {
        const ta = doc.createElement('textarea');
        ta.value = val;
        ta.setAttribute('readonly', 'readonly');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        doc.body.appendChild(ta);
        ta.focus();
        ta.select();
        if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(0, val.length);
        const copied = doc.execCommand('copy');
        ta.remove();
        if (copied) {
          ctx.onToast?.(successMsg, 'success');
          return true;
        }
      }
    } catch (_) {
      // Fall through to honest feedback
    }
    showFeedback('error', 'Trình duyệt chặn sao chép tự động — bạn có thể bôi đen trực tiếp trên khung xem trước.');
    return false;
  }

  copyBankAccBtn.addEventListener('click', () => {
    copyPlainTextSmart(OFFICIAL_CUSTOMER_BANK_INFO.accountNumber, `Đã sao chép số TK ${OFFICIAL_CUSTOMER_BANK_INFO.accountNumber}.`);
  });
  copyTransferBtn.addEventListener('click', () => {
    const tc = getEffectiveTransferContent();
    copyPlainTextSmart(tc, `Đã sao chép nội dung CK: ${tc}.`);
  });
  copyCodeBtn.addEventListener('click', () => {
    const currentCode = String(lastBuiltPreview?.code || '').trim();
    if (!currentCode) {
      showFeedback('error', 'Đơn chưa có CODE xác nhận để sao chép.');
      return;
    }
    copyPlainTextSmart(currentCode, `Đã sao chép CODE: ${currentCode}.`);
  });

  copyPngBtn.addEventListener('click', async () => {
    if (!lastBuiltPreview?.cardModel) return;
    showFeedback('', '');
    copyPngBtn.disabled = true;
    const prevTxt = copyPngBtn.textContent;
    copyPngBtn.textContent = 'Đang tạo ảnh...';
    try {
      const blob = await renderCustomerConfirmationCardToPngBlob(lastBuiltPreview.cardModel, '', { doc });
      const nav = doc?.defaultView?.navigator || globalThis.navigator;
      const ClipItemCtor = doc?.defaultView?.ClipboardItem || globalThis.ClipboardItem;
      if (nav?.clipboard && typeof nav.clipboard.write === 'function' && typeof ClipItemCtor === 'function') {
        try {
          await nav.clipboard.write([new ClipItemCtor({ 'image/png': blob })]);
          ctx.onToast?.('Đã sao chép ảnh xác nhận cho Zalo.', 'success');
          return;
        } catch (_) {
          // On iOS/Android Mobile where image clipboard is blocked, fall back to native Share sheet (Zalo)
        }
      }
      const FileCtor = doc?.defaultView?.File || globalThis.File;
      if (nav && typeof nav.share === 'function' && typeof FileCtor === 'function') {
        const pngFile = new FileCtor([blob], `XacNhan_${orderCode || 'TimesTravel'}.png`, { type: 'image/png' });
        if (!nav.canShare || nav.canShare({ files: [pngFile] })) {
          await nav.share({ files: [pngFile], title: `Xác nhận đặt phòng ${orderCode || ''}`.trim() });
          ctx.onToast?.('Đã mở chia sẻ ảnh xác nhận (Zalo / ứng dụng).', 'success');
          return;
        }
      }
      throw new Error('CLIPBOARD_IMAGE_UNSUPPORTED');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      const blockedMsg = 'Trình duyệt không cho phép sao chép ảnh tự động — vui lòng bấm "Tải PNG" rồi gửi ảnh qua Zalo.';
      showFeedback('error', blockedMsg);
      ctx.onToast?.(blockedMsg, 'warn');
    } finally {
      if (!closed) {
        copyPngBtn.disabled = false;
        copyPngBtn.textContent = prevTxt;
      }
    }
  });

  downloadPngBtn.addEventListener('click', async () => {
    if (!lastBuiltPreview?.cardModel) return;
    showFeedback('', '');
    downloadPngBtn.disabled = true;
    const prevTxt = downloadPngBtn.textContent;
    downloadPngBtn.textContent = 'Đang tải...';
    try {
      const blob = await renderCustomerConfirmationCardToPngBlob(lastBuiltPreview.cardModel, '', { doc });
      const urlApi = doc?.defaultView?.URL || globalThis.URL;
      const fileName = `XacNhan_${orderCode || 'TimesTravel'}.png`;
      if (!urlApi || typeof urlApi.createObjectURL !== 'function') {
        throw new Error('Trình duyệt không hỗ trợ tạo liên kết tải ảnh PNG.');
      }
      const objUrl = urlApi.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = objUrl;
      a.download = fileName;
      a.setAttribute('data-downloaded-png', fileName);
      doc.body.appendChild(a);
      a.click();
      a.remove();
      if (typeof urlApi.revokeObjectURL === 'function') {
        setTimeout(() => { try { urlApi.revokeObjectURL(objUrl); } catch (_) {} }, 1000);
      }
      ctx.onToast?.(`Đã tải ảnh ${fileName}.`, 'success');
    } catch (err) {
      showFeedback('error', err?.message || 'Không thể tải ảnh PNG.');
    } finally {
      if (!closed) {
        downloadPngBtn.disabled = false;
        downloadPngBtn.textContent = prevTxt;
      }
    }
  });

  const htmlPreviewBox = doc.createElement('div');
  htmlPreviewBox.className = 'ops-v69-html-preview-frame';
  htmlPreviewBox.setAttribute('data-cust-html-preview', 'true');

  // Optional QR chip bar (Template 2 only)
  const qrBar = doc.createElement('div');
  qrBar.className = 'ops-v69-qr-bar';
  qrBar.setAttribute('data-customer-qr-bar', 'true');
  qrBar.hidden = true;

  const qrInvalidatedBanner = doc.createElement('div');
  qrInvalidatedBanner.className = 'ops-v69-qr-stale-note';
  qrInvalidatedBanner.setAttribute('data-customer-qr-invalidated', 'true');
  qrInvalidatedBanner.hidden = true;

  const qrPreviewPopover = doc.createElement('div');
  qrPreviewPopover.className = 'ops-v69-qr-visual-pop';
  qrPreviewPopover.setAttribute('data-customer-qr-preview-box', 'true');
  qrPreviewPopover.hidden = true;

  // Attachments picker
  const attachPicker = createEmailAttachmentPicker(doc, { disabled: isReadOnly });

  bodyWrap.append(
    feedbackEl,
    mobileCodeBar,
    toRow,
    ccRow,
    modeRow,
    paySummaryBar,
    subjRow,
    contentHead,
    editorPanel,
    quickActionsBar,
    htmlPreviewBox,
    qrBar,
    qrInvalidatedBanner,
    qrPreviewPopover,
    attachPicker.rootEl
  );

  // Footer
  const footer = doc.createElement('div');
  footer.className = 'ops-v69-modal-foot';
  const backBtn = doc.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'ops-v69-btn-outline';
  backBtn.setAttribute('data-action', 'cancel-customer-email-modal');
  backBtn.textContent = 'Quay lại';
  backBtn.addEventListener('click', close);

  const sendBtn = doc.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'ops-v69-btn-burgundy';
  sendBtn.setAttribute('data-action', 'send-customer-modal-email');
  sendBtn.disabled = isReadOnly || isCtvSession;
  sendBtn.textContent = 'Gửi email';
  footer.append(backBtn, sendBtn);

  dialog.append(head, bodyWrap, footer);
  backdrop.appendChild(dialog);
  mountRoot.appendChild(backdrop);

  function buildCurrentOverridesPayload() {
    const out = {};
    for (const k of editedOverrideKeys) {
      if (displayOverrides[k] !== undefined) out[k] = displayOverrides[k];
    }
    const tc = getEffectiveTransferContent();
    if (tc) out.transferContent = tc;
    if (editedOverrideKeys.has('paymentAmountVnd')) {
      out.paymentAmountVnd = Math.round(Number(requestedAmountVal) || 0);
    }
    return out;
  }

  function syncQuickActionButtons() {
    const currentCode = String(lastBuiltPreview?.code || '').trim();
    copyCodeBtn.disabled = !currentCode;
  }

  function hydrateCodePillAndModeFromCurrentCode() {
    const fin = computeFinancials();
    if (fin.hasCode) {
      codePill.textContent = fin.code;
      codePill.hidden = false;
      mobCodeVal.textContent = fin.code;
      mobileCodeBar.hidden = false;
    } else {
      codePill.hidden = true;
      mobileCodeBar.hidden = true;
    }
    // M21: ALWAYS show both compact scenario buttons ("Gửi CODE" & "Gửi CODE + thanh toán") even when !fin.hasCode!
    modeRow.hidden = false;
    if (currentMode !== 'confirm' && currentMode !== 'confirm_payment') {
      currentMode = 'confirm';
    }
    modeConfirmBtn.classList.toggle('is-active', currentMode === 'confirm');
    modeConfirmBtn.setAttribute('aria-pressed', currentMode === 'confirm' ? 'true' : 'false');
    modePayBtn.classList.toggle('is-active', currentMode === 'confirm_payment');
    modePayBtn.setAttribute('aria-pressed', currentMode === 'confirm_payment' ? 'true' : 'false');
    const isPay = currentMode === 'confirm_payment';
    paySummaryBar.hidden = !isPay;
    if (isPay) {
      sumTotalCell.valEl.textContent = formatVndDot(fin.totalReceivable);
      sumReceivedCell.valEl.textContent = formatVndDot(fin.actualReceived);
      sumRemainCell.valEl.textContent = formatVndDot(fin.remainingReceivable);
    }
    renderQrBar();
  }

  function computeFinancials() {
    const built = buildCustomerChotHtmlPreview({
      order,
      item: activeItem,
      items,
      mode: currentMode,
      requestedAmount: requestedAmountVal,
      displayOverrides: buildCurrentOverridesPayload(),
      showAllItems,
      hydratedHotelMetaByItemId
    });
    return {
      hasCode: built.hasCode,
      code: built.code,
      totalReceivable: built.totalReceivable,
      actualReceived: built.actualReceived,
      remainingReceivable: built.remainingReceivable
    };
  }

  let lastBuiltPreview = null;

  function renderQrBar() {
    qrBar.innerHTML = '';
    const fin = computeFinancials();
    const showQrBar = Boolean(currentMode === 'confirm_payment' && !isCtvSession);
    qrBar.hidden = !showQrBar;
    qrInvalidatedBanner.hidden = !showQrBar || !qrInvalidatedMsg;
    qrInvalidatedBanner.textContent = qrInvalidatedMsg;
    if (!showQrBar) {
      qrPreviewPopover.hidden = true;
      return;
    }

    const currentTransferContent = getEffectiveTransferContent();
    const isQrValidForCurrentAmt = Boolean(
      verifiedQr
      && Number(verifiedQr.amount) > 0
      && Number(verifiedQr.amount) === Math.round(Number(requestedAmountVal) || 0)
      && String(verifiedQr.transferContent || orderCode).trim().toUpperCase() === currentTransferContent.toUpperCase()
    );

    if (isQrValidForCurrentAmt) {
      const chip = doc.createElement('div');
      chip.className = 'ops-v69-qr-chip';
      chip.setAttribute('data-customer-qr-chip', 'true');

      const chkLbl = doc.createElement('label');
      chkLbl.className = 'ops-v69-qr-chip-check';
      const chk = doc.createElement('input');
      chk.type = 'checkbox';
      chk.setAttribute('data-customer-qr-attach-checkbox', 'true');
      chk.checked = qrAttached;
      chk.disabled = isReadOnly;
      chk.addEventListener('change', () => {
        qrAttached = Boolean(chk.checked);
        refreshPreviewOnly();
      });
      chkLbl.append(chk, doc.createTextNode(`QR thanh toán · ${formatVndDot(verifiedQr.amount)}`));

      const viewBtn = doc.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'ops-v69-qr-chip-view';
      viewBtn.setAttribute('data-action', 'preview-customer-qr');
      viewBtn.textContent = qrPreviewPopover.hidden ? 'Xem' : 'Ẩn';
      viewBtn.addEventListener('click', () => {
        qrPreviewPopover.hidden = !qrPreviewPopover.hidden;
        if (!qrPreviewPopover.hidden) {
          qrPreviewPopover.innerHTML = '';
          const box = doc.createElement('div');
          box.className = 'ops-v69-qr-visual-inner';
          box.innerHTML = verifiedQr.svgHtml || '';
          const cap = doc.createElement('div');
          cap.className = 'ops-v69-qr-visual-cap';
          cap.textContent = `${OFFICIAL_CUSTOMER_BANK_INFO.accountNumber} · ${formatVndDot(verifiedQr.amount)} · ${verifiedQr.transferContent || orderCode}`;
          qrPreviewPopover.append(box, cap);
        }
        viewBtn.textContent = qrPreviewPopover.hidden ? 'Xem' : 'Ẩn';
      });

      const rmBtn = doc.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'ops-v69-cc-chip-rm';
      rmBtn.setAttribute('data-action', 'remove-customer-qr');
      rmBtn.setAttribute('aria-label', 'Gỡ QR thanh toán');
      rmBtn.textContent = '\u00d7';
      rmBtn.addEventListener('click', () => {
        verifiedQr = null;
        qrAttached = false;
        qrPreviewPopover.hidden = true;
        renderQrBar();
        refreshPreviewOnly();
      });

      chip.append(chkLbl, viewBtn, rmBtn);
      qrBar.appendChild(chip);
    } else {
      qrPreviewPopover.hidden = true;
      const genBtn = doc.createElement('button');
      genBtn.type = 'button';
      genBtn.className = 'ops-v69-qr-gen-btn';
      genBtn.setAttribute('data-action', 'generate-customer-qr');
      const amtValid = requestedAmountVal > 0 && (fin.remainingReceivable <= 0 || requestedAmountVal <= fin.remainingReceivable);
      genBtn.disabled = isReadOnly || qrGenerating || !amtValid;
      genBtn.textContent = qrGenerating
        ? 'Đang tạo QR...'
        : (qrInvalidatedMsg
          ? `Tạo lại QR thanh toán · ${formatVndDot(Math.max(0, requestedAmountVal))}`
          : `+ Đính kèm QR thanh toán · ${formatVndDot(Math.max(0, requestedAmountVal))}`);
      genBtn.addEventListener('click', async () => {
        if (isReadOnly || qrGenerating || !amtValid) return;
        const targetAmt = Math.round(Number(requestedAmountVal) || 0);
        const targetTransferContent = getEffectiveTransferContent();
        if (targetAmt <= 0) return;
        showFeedback('', '');
        qrGenerating = true;
        renderQrBar();
        try {
          let qrPayload = '';
          let paymentIntentId = '';
          if (typeof ctx.client?.createTingeeDynamicQr === 'function') {
            const res = await ctx.client.createTingeeDynamicQr({
              orderCode,
              amount: targetAmt,
              memo: targetTransferContent,
              dataEnv,
              touchpoint: 'customer_email_modal'
            });
            if (res && res.ok === false) {
              throw new Error(res.message || res.error || 'Không thể tạo mã QR thanh toán hợp lệ.');
            }
            qrPayload = String(res?.qrCode || res?.qrPayload || '').trim();
            paymentIntentId = String(res?.paymentIntentId || '').trim();
          }
          if (!qrPayload) {
            const builtQr = buildVietQrPayload({
              dataEnv,
              bankAccount: OFFICIAL_COMPANY_MB_ACCOUNT,
              amount: targetAmt,
              orderCode: targetTransferContent || orderCode,
              allowOverRemaining: true
            });
            if (!builtQr?.ok || !builtQr.qrPayload) {
              throw new Error(builtQr?.message || 'Không thể tạo mã QR hợp lệ cho số tiền này.');
            }
            qrPayload = builtQr.qrPayload;
          }
          if (closed) return;
          // Discard if amount or transferContent changed while generating!
          if (
            Math.round(Number(requestedAmountVal) || 0) !== targetAmt
            || getEffectiveTransferContent().toUpperCase() !== targetTransferContent.toUpperCase()
          ) {
            qrInvalidatedMsg = 'Thông tin thanh toán đã thay đổi trong lúc tạo QR — vui lòng tạo lại QR khớp thông tin mới.';
            verifiedQr = null;
            qrAttached = false;
          } else {
            const svgHtml = renderVietQrSvg(qrPayload, { sizePx: 140, quietModules: 2 });
            if (!svgHtml || !svgHtml.includes('<svg')) {
              throw new Error('Không thể vẽ ảnh mã QR hợp lệ.');
            }
            verifiedQr = {
              amount: targetAmt,
              transferContent: targetTransferContent,
              qrPayload,
              svgHtml,
              paymentIntentId
            };
            qrAttached = true;
            qrInvalidatedMsg = '';
          }
        } catch (err) {
          if (!closed) {
            verifiedQr = null;
            qrAttached = false;
            showFeedback('error', err?.message || 'Không thể tạo QR thanh toán.');
          }
        } finally {
          qrGenerating = false;
          if (!closed) {
            renderQrBar();
            refreshPreviewOnly();
          }
        }
      });
      qrBar.appendChild(genBtn);
    }
  }

  function refreshPreviewOnly() {
    const currentTc = getEffectiveTransferContent();
    const isQrExact = Boolean(
      qrAttached
      && verifiedQr
      && Number(verifiedQr.amount) === Math.round(Number(requestedAmountVal) || 0)
      && String(verifiedQr.transferContent || orderCode).trim().toUpperCase() === currentTc.toUpperCase()
    );
    const built = buildCustomerChotHtmlPreview({
      order,
      item: activeItem,
      items,
      mode: currentMode,
      requestedAmount: requestedAmountVal,
      customIntro: customIntroText,
      customSpecialRequest,
      displayOverrides: buildCurrentOverridesPayload(),
      includeQr: isQrExact,
      qrSvgHtml: isQrExact ? (verifiedQr.svgHtml || '') : '',
      qrPayload: isQrExact ? (verifiedQr.qrPayload || '') : '',
      showAllItems,
      hydratedHotelMetaByItemId
    });
    lastBuiltPreview = built;
    htmlPreviewBox.innerHTML = built.bodyHtml;
    if (!subjectManuallyEdited) {
      subjInp.value = built.subject;
    }
    syncQuickActionButtons();
  }

  function seedEditorFieldsFromCurrentState() {
    const baseBuilt = buildCustomerChotHtmlPreview({
      order,
      item: activeItem,
      items,
      mode: currentMode,
      requestedAmount: requestedAmountVal,
      showAllItems,
      hydratedHotelMetaByItemId
    });
    const cm = baseBuilt.cardModel || {};
    if (!editedOverrideKeys.has('guestRepName')) edGuestInp.value = baseBuilt.guestName || '';
    if (!editedOverrideKeys.has('supplierName')) edSupplierInp.value = baseBuilt.supplierName || '';
    if (!editedOverrideKeys.has('hotelAddress')) edHotelAddressInp.value = cm.hotelAddress || '';
    if (!editedOverrideKeys.has('hotelPublicPhone')) edHotelPhoneInp.value = cm.hotelPublicPhone || '';
    if (!editedOverrideKeys.has('code')) edCodeInp.value = baseBuilt.code || '';
    if (!editedOverrideKeys.has('stayDatesText')) edStayDatesInp.value = cm.defaultStayDatesText || '';
    if (!editedOverrideKeys.has('checkInTime')) edCheckInTimeInp.value = cm.checkInTime || '';
    if (!editedOverrideKeys.has('checkOutTime')) edCheckOutTimeInp.value = cm.checkOutTime || '';
    if (!editedOverrideKeys.has('roomInfoText')) edRoomInfoInp.value = cm.defaultCombinedRoomInfo || '';
    if (!editedOverrideKeys.has('guestCountText')) edGuestCountInp.value = formatChotPaxSummary(activeItem) || '';
    if (!editedOverrideKeys.has('entitlementsText')) {
      edEntitlementsInp.value = String(
        activeItem.entitlements
        || activeItem.inclusions
        || activeItem.mealPlan
        || (activeItem.breakfastIncluded === true ? 'Ăn sáng' : '')
        || ''
      ).trim();
    }
    if (!editedOverrideKeys.has('specialRequestText')) {
      edSpecialReqInp.value = cm.specialRequestText || DEFAULT_SPECIAL_REQUEST_DISCLAIMER;
    }
    if (!editedOverrideKeys.has('greeting')) edGreetingInp.value = cm.greetingLine || '';
    if (!editedOverrideKeys.has('customIntro')) introTa.value = customIntroText || cm.introText || '';
    if (!editedOverrideKeys.has('footerNote')) edFooterNoteTa.value = '';
    if (!editedOverrideKeys.has('closingWish')) edClosingWishInp.value = cm.closingWish || '';
    if (!editedOverrideKeys.has('paymentAmountVnd')) {
      edPayAmtInp.value = requestedAmountVal > 0 ? formatVndNumberDots(requestedAmountVal) : '0';
    }
    if (!editedOverrideKeys.has('transferContent')) edTransferContentInp.value = orderCode;
  }

  function hydrateHotelMetadataFromRecords(suppliersList = [], vaultHotelsList = []) {
    const sups = Array.isArray(suppliersList) ? suppliersList : [];
    const vaults = Array.isArray(vaultHotelsList) ? vaultHotelsList : [];
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    let changed = false;
    const targets = items.length ? items : [activeItem];
    for (const it of targets) {
      const iid = String(it?.itemId || it?.id || '').trim();
      if (!iid) continue;
      const supCode = String(it?.supplierCode || '').trim().toUpperCase();
      const supNameNorm = norm(it?.supplierName || it?.title || '');
      const matchedSup = sups.find((s) =>
        (supCode && String(s?.supplierCode || s?.code || '').trim().toUpperCase() === supCode)
        || (supNameNorm && norm(s?.name || s?.supplierName) === supNameNorm)
      ) || null;
      const catId = String(matchedSup?.catalogHotelId || matchedSup?.facilityId || it?.catalogHotelId || it?.facilityId || '').trim();
      const matchedVault = vaults.find((h) =>
        (catId && String(h?.id || '').trim() === catId)
        || (supNameNorm && norm(h?.hotelName || h?.name) === supNameNorm)
      ) || null;
      if (!matchedSup && !matchedVault) continue;
      const nextMeta = {
        address: String(matchedVault?.address || matchedSup?.address || '').trim(),
        publicHotelPhone: String(matchedSup?.publicHotelPhone || matchedSup?.hotelPublicPhone || matchedVault?.hotline || '').trim(),
        region: String(matchedSup?.region || matchedSup?.area || matchedVault?.province || '').trim(),
        checkInTime: String(matchedSup?.checkInTime || matchedVault?.checkInTime || '').trim(),
        checkOutTime: String(matchedSup?.checkOutTime || matchedVault?.checkOutTime || '').trim(),
        supplier: matchedSup
      };
      hydratedHotelMetaByItemId.set(iid, nextMeta);
      changed = true;
    }
    if (changed && !closed) {
      seedEditorFieldsFromCurrentState();
      refreshPreviewOnly();
    }
  }

  function hydrateAll({ resetAmount = false } = {}) {
    const fin = computeFinancials();
    const supName = String(activeItem.supplierName || activeItem.title || order.primaryServiceName || '').trim();
    subEl.textContent = [orderCode, supName].filter(Boolean).join(' · ');

    if (fin.hasCode) {
      codePill.textContent = fin.code;
      codePill.hidden = false;
      mobCodeVal.textContent = fin.code;
      mobileCodeBar.hidden = false;
    } else {
      codePill.hidden = true;
      mobileCodeBar.hidden = true;
    }
    // M21: ALWAYS show both compact scenario buttons even when order/item has no CODE yet!
    modeRow.hidden = false;
    if (currentMode !== 'confirm' && currentMode !== 'confirm_payment') {
      currentMode = 'confirm';
    }

    if (resetAmount || (!requestedAmountVal && fin.remainingReceivable > 0)) {
      requestedAmountVal = fin.remainingReceivable;
      const formattedAmt = requestedAmountVal > 0 ? formatVndNumberDots(requestedAmountVal) : '0';
      reqAmtInput.value = formattedAmt;
      if (!editedOverrideKeys.has('paymentAmountVnd')) {
        edPayAmtInp.value = formattedAmt;
      }
    }

    modeConfirmBtn.classList.toggle('is-active', currentMode === 'confirm');
    modeConfirmBtn.setAttribute('aria-pressed', currentMode === 'confirm' ? 'true' : 'false');
    modePayBtn.classList.toggle('is-active', currentMode === 'confirm_payment');
    modePayBtn.setAttribute('aria-pressed', currentMode === 'confirm_payment' ? 'true' : 'false');

    const isPay = currentMode === 'confirm_payment';
    paySummaryBar.hidden = !isPay;
    if (isPay) {
      sumTotalCell.valEl.textContent = formatVndDot(fin.totalReceivable);
      sumReceivedCell.valEl.textContent = formatVndDot(fin.actualReceived);
      sumRemainCell.valEl.textContent = formatVndDot(fin.remainingReceivable);
    }

    if (!toInp.value) {
      toInp.value = String(order.customerEmail || order.ctvEmail || '').trim().toLowerCase();
    }

    seedEditorFieldsFromCurrentState();
    renderQrBar();
    refreshPreviewOnly();
  }

  // Hydrate supplier/vault hotel metadata non-destructively (address, verified public phone, region)
  const initialSuppliers = opts.suppliers || ctx?.suppliers || ctx?.bootstrap?.suppliers || [];
  const initialVaultHotels = opts.vaultHotels || ctx?.vaultHotels || ctx?.catalogHotels || [];
  if (initialSuppliers.length || initialVaultHotels.length) {
    hydrateHotelMetadataFromRecords(initialSuppliers, initialVaultHotels);
  } else if (typeof ctx?.client?.listSuppliers === 'function') {
    const needsMeta = (items.length ? items : [activeItem]).some((it) =>
      !it?.hotelAddress && !it?.hotelPublicPhone && !it?.hotelRegion && !it?.region
    );
    if (needsMeta) {
      Promise.resolve(ctx.client.listSuppliers({ limit: 500 })).then((res) => {
        if (!closed && Array.isArray(res?.suppliers) && res.suppliers.length) {
          hydrateHotelMetadataFromRecords(res.suppliers, initialVaultHotels);
        }
      }).catch(() => {});
    }
  }

  modeConfirmBtn.addEventListener('click', () => {
    if (currentMode === 'confirm') return;
    currentMode = 'confirm';
    subjectManuallyEdited = false;
    hydrateAll();
  });
  modePayBtn.addEventListener('click', () => {
    if (currentMode === 'confirm_payment') return;
    currentMode = 'confirm_payment';
    subjectManuallyEdited = false;
    hydrateAll();
  });

  // Editing Yêu cầu thanh toán IMMEDIATELY invalidates old QR & syncs with editor!
  reqAmtInput.addEventListener('input', () => {
    applyPaymentAmountChange(reqAmtInput.value, 'summary');
  });

  sendBtn.addEventListener('click', async () => {
    if (isReadOnly || isCtvSession || isSending) return;
    commitCustomCc();
    showFeedback('', '');
    const to = toInp.value.trim().toLowerCase();
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
      showFeedback('error', 'Vui lòng nhập email khách hàng (TO) hợp lệ.');
      toInp.focus();
      return;
    }
    const subject = subjInp.value.trim();
    if (!subject) {
      showFeedback('error', 'Tiêu đề email không được để trống.');
      subjInp.focus();
      return;
    }
    const isPayMode = Boolean(currentMode === 'confirm_payment');
    if (isPayMode && requestedAmountVal <= 0) {
      showFeedback('error', 'Vui lòng nhập số tiền Yêu cầu thanh toán lớn hơn 0.');
      reqAmtInput.focus();
      return;
    }
    const effectiveTransferContent = getEffectiveTransferContent();
    if (
      qrAttached
      && (
        !verifiedQr
        || Number(verifiedQr.amount) !== Math.round(Number(requestedAmountVal) || 0)
        || String(verifiedQr.transferContent || orderCode).trim().toUpperCase() !== effectiveTransferContent.toUpperCase()
      )
    ) {
      showFeedback('error', 'Mã QR chưa khớp số tiền hoặc nội dung chuyển khoản hiện tại. Vui lòng tạo lại QR trước khi gửi.');
      return;
    }
    if (attachPicker.getError()) {
      showFeedback('error', attachPicker.getError());
      return;
    }

    const selectedInternalCc = INTERNAL_CC_OPTIONS
      .map((o) => o.email)
      .filter((addr) => selectedInternalCcSet.has(addr));
    const cc = Array.from(new Set([...selectedInternalCc, ...customExtraCcList])).filter((addr) => addr !== to);
    const includeQrToSend = Boolean(
      isPayMode
      && qrAttached
      && verifiedQr
      && Number(verifiedQr.amount) === Math.round(Number(requestedAmountVal) || 0)
      && String(verifiedQr.transferContent || orderCode).trim().toUpperCase() === effectiveTransferContent.toUpperCase()
    );
    const attachments = attachPicker.getAttachments();
    const overridesPayload = buildCurrentOverridesPayload();

    isSending = true;
    sendBtn.disabled = true;
    sendBtn.textContent = 'Đang gửi...';
    try {
      const payload = {
        orderCode,
        itemId: activeItemId,
        to,
        cc,
        selectedInternalCc,
        subject,
        bodyText: lastBuiltPreview?.bodyText || '',
        bodyHtml: lastBuiltPreview?.bodyHtml || '',
        templateMode: lastBuiltPreview?.effectiveMode || currentMode,
        includePayment: isPayMode,
        transferContent: effectiveTransferContent,
        ...(customIntroText ? { editableIntro: customIntroText } : {}),
        ...(overridesPayload.footerNote ? { footerNote: overridesPayload.footerNote, customNote: overridesPayload.footerNote } : {}),
        ...(Object.keys(overridesPayload).length ? { displayOverrides: overridesPayload } : {}),
        ...(isPayMode ? { requestedAmount: Math.round(requestedAmountVal) } : {}),
        includeQr: includeQrToSend,
        ...(includeQrToSend ? {
          qrAmount: verifiedQr.amount,
          paymentIntentId: verifiedQr.paymentIntentId || '',
          qrMeta: {
            amount: verifiedQr.amount,
            orderCode,
            transferContent: verifiedQr.transferContent || effectiveTransferContent
          }
        } : {}),
        ...(attachments.length ? { attachments } : {})
      };
      if (typeof ctx.client?.sendCustomerEmail === 'function') {
        await ctx.client.sendCustomerEmail(payload);
      } else if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-email', {
          method: 'POST',
          body: { action: 'send_customer_email', ...payload }
        });
      } else {
        throw new Error('OpsClient chưa hỗ trợ gửi email khách hàng.');
      }
      if (closed) return;
      ctx.onToast?.(`Đã gửi email cho khách (${to}).`, 'success');
      if (typeof opts.onSent === 'function') opts.onSent({ orderCode, itemId: activeItemId, to, templateMode: payload.templateMode });
      close();
    } catch (err) {
      if (!closed) {
        showFeedback('error', err?.message || 'Gửi email cho khách thất bại.');
      }
    } finally {
      isSending = false;
      if (!closed) {
        sendBtn.disabled = isReadOnly || isCtvSession;
        sendBtn.textContent = 'Gửi email';
      }
    }
  });

  hydrateAll({ resetAmount: true });

  // Async hydrate if opened from Order List with partial order object
  (async () => {
    try {
      if ((!items.length || !activeItem?.roomLines) && orderCode && typeof ctx.client?.getOrderDetail === 'function') {
        const dRes = await ctx.client.getOrderDetail(orderCode).catch(() => null);
        if (closed) return;
        if (dRes?.order) order = { ...order, ...dRes.order };
        const fetchedItems = Array.isArray(dRes?.items)
          ? dRes.items.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
          : [];
        if (fetchedItems.length) {
          items = fetchedItems;
          activeItem = fetchedItems.find((it) => String(it.itemId || it.id || '') === activeItemId) || fetchedItems[0];
          activeItemId = String(activeItem.itemId || activeItem.id || '').trim();
        }
        if (!closed) hydrateAll({ resetAmount: true });
      }
    } catch (_) {
      // Keep initial state
    }
  })();

  return { close, el: backdrop };
}
