/* TimesTravelCTV v4.0 | Bộ công cụ bán hàng giữ chân CTV:
 * 1. Tạo Báo giá gửi khách (có ô "Giá bán cho khách của tôi" — ẩn tuyệt đối giá CTV & lãi) + Lưu báo giá
 * 2. Tạo bài đăng Facebook (4 mẫu content chuẩn hóa theo dữ liệu thật KS + ảnh đẹp + mở AI viết mới 0đ)
 * 3. Thưởng thêm sản phẩm đẩy bán ("Có thưởng thêm") & Tính mốc đêm phòng (Tạm tính vs Đã xác nhận, chống tách booking) */

import { formatPrice, publicText, viDate, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import {
  resolveRoomRatesForStay,
  buildPublicQuoteViewModel,
  isNonRoomProgram,
  isNonRoomRowName
} from '../PricingEngine.js';
import { loadModernScreenshot, loadPdfLib } from '../utils/lazyVendor.js';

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
const money = n => Number.isSafeInteger(n) ? new Intl.NumberFormat('vi-VN').format(n) + ' đ' : 'Liên hệ';
const lineText = x => publicText(typeof x === 'string' ? x : x?.text);

export function calcNights(fromIso, toIso) {
  if (!fromIso || !toIso) return 1;
  const a = Date.parse(fromIso + 'T00:00:00Z');
  const b = Date.parse(toIso + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 1;
  return Math.min(30, Math.max(1, Math.round((b - a) / 86400000)));
}

/**
 * Build customer-facing Zalo quote text.
 * SECURITY/BUSINESS RULE: NEVER exposes CTV base price or markup; shows ONLY final customer selling price!
 */
const stripLeadingBullets = (s) => String(s || '')
  .replace(/^(?:\s*(?:[\u2022\u25AA\u25AB\u25CF\u25E6\u25C6\u25C7\u25A0\u25A1\u2713\u2714\u27A4\u27A2\u25B8\u25BA*]+|[-–—]+)\s*)+/g, '')
  .trim();

export function formatHotelTitleOnce(hotelName, stars) {
  const name = String(hotelName || 'Khách sạn').trim();
  if (!stars) return name;
  // Never duplicate star rating if name already contains "5*", "5 sao", or "★"
  if (/(?:\b[1-5]\s*(?:\*|sao|star)|\u2605)/i.test(name)) return name;
  return `${name} ${stars} sao`;
}

export function cleanRoomNameForQuote(rawRoom) {
  const s = String(rawRoom || '').trim();
  if (!s) return '';
  return s.replace(/\(([^()]*)\)/g, (_, inner) => {
    const areaMatch = String(inner).match(/(\d+(?:[.,]\d+)?(?:\s*[-–—]\s*\d+(?:[.,]\d+)?)?\s*(?:m²|m2|sqm))/i);
    if (areaMatch) {
      return `(${areaMatch[1].replace(/\bm2\b/i, 'm²').replace(/\s+/g, ' ').trim()})`;
    }
    // Strip internal room inventory notes (e.g. "159 phòng; 102 TWN/57 DBL") when no area exists
    if (/(?:\b\d+\s*(?:phòng|p\b|rms?|twn|dbl|king|twin|giường|căn)\b|\/)/i.test(inner)) {
      return '';
    }
    return `(${inner.trim()})`;
  }).replace(/\s{2,}/g, ' ').trim();
}

const scrubCustomerNetWord = (s) => {
  const t = String(s || '').trim();
  if (!t) return '';
  // First normalize legitimate tax-inclusive jargon "VNĐ net/trẻ/đêm" -> "VNĐ/trẻ/đêm" so child surcharge amounts are preserved
  const normalized = t.replace(/(\b(?:vnđ|vnd|đ))\s+net(?=\s*\/|\b)/giu, '$1').replace(/\s{2,}/g, ' ').trim();
  // Then strictly block ANY remaining internal/wholesale/CTV/profit/email/link lines from reaching Zalo copy or PDF
  if (/(?:\bnett?\b|\bctv\b|giá\s*(?:vốn|nhập|ctv|đại\s*lý|ta|sỉ|gốc)|lãi\s*(?:ctv|dự\s*kiến)|nội\s*bộ|hoa\s*hồng|chứng\s*từ|\/spreadsheets\/|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(normalized)) {
    return '';
  }
  return normalized;
};

export function extractPoliciesForQuote(detail, preferredProgramTitle = '') {
  const blocks = detail?.sheetMirror?.mv === 2
    ? (Array.isArray(detail.sheetMirror.blocks) ? detail.sheetMirror.blocks : [])
    : (Array.isArray(detail?.sheetMirror) ? detail.sheetMirror : []);

  const mirrorInc = [], mirrorChildSur = [], mirrorCond = [];
  if (blocks.length) {
    let curBucket = '';
    for (const blk of blocks) {
      if (!blk) continue;
      if (blk.type === 'section_header') {
        const h = String(blk.text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase();
        if (/\b(?:GIA BAO GOM|GIA PHONG BAO GOM|QUYEN LOI BAO GOM|INCLUSIONS)\b/.test(h)) curBucket = 'inc';
        else if (/\b(?:CHINH SACH TRE EM|TRE EM|PHU THU|GIUONG PHU|EXTRA BED|TIEC TOI|GALA)\b/.test(h)) curBucket = 'child';
        else if (/\b(?:DIEU KIEN|DIEU KHOAN|NHAN PHONG|TRA PHONG|THONG TIN LUU TRU|HUY PHONG|LUU Y)\b/.test(h)) curBucket = 'cond';
        else curBucket = '';
      } else if (blk.type === 'program_banner') {
        curBucket = '';
      } else if (blk.type === 'text_block' && curBucket && Array.isArray(blk.lines)) {
        const target = curBucket === 'inc' ? mirrorInc : (curBucket === 'child' ? mirrorChildSur : mirrorCond);
        for (const ln of blk.lines) {
          const parts = String(ln?.t || '').split(/\r?\n/);
          for (const raw of parts) {
            const cleaned = stripLeadingBullets(scrubCustomerNetWord(raw));
            if (cleaned) target.push(cleaned);
          }
        }
      }
    }
  }

  const progs = Array.isArray(detail?.programs) ? detail.programs : [];
  const prog = (preferredProgramTitle && progs.find(p => p && publicText(p.title) === preferredProgramTitle))
    || progs.find(p => p && ((p.includes?.length || 0) + (p.surcharges?.length || 0) + (p.children?.length || 0) + (p.conditions?.length || 0) > 0))
    || progs[0];

  const dedupe = (arr, limit) => {
    const out = [];
    const seen = new Set();
    for (const s of arr) {
      const k = s.toLowerCase();
      if (!s || seen.has(k)) continue;
      seen.add(k);
      out.push(s);
      if (out.length >= limit) break;
    }
    // Never leave a dangling heading ending in ":" as the last line!
    while (out.length && out[out.length - 1].endsWith(':')) out.pop();
    return out;
  };

  const progInc = (prog?.includes || []).map(lineText).map(stripLeadingBullets).filter(Boolean);
  const progChildSur = [...(prog?.children || []), ...(prog?.surcharges || [])].map(lineText).map(stripLeadingBullets).filter(Boolean);
  const progCond = (prog?.conditions || []).map(lineText).map(stripLeadingBullets).filter(Boolean);

  return {
    includes: dedupe(mirrorInc.length ? mirrorInc : progInc, 8),
    childrenAndSurcharges: dedupe(mirrorChildSur.length ? mirrorChildSur : progChildSur, 18),
    conditions: dedupe(mirrorCond.length ? mirrorCond : progCond, 6)
  };
}

function resolveProgramAndRowMeta(detail, programTitle = '', roomName = '') {
  const progs = Array.isArray(detail?.programs) ? detail.programs : [];
  const prog = (programTitle && progs.find(p => p && publicText(p.title) === programTitle))
    || progs.find(p => p && p.expired !== true && !isNonRoomProgram(p))
    || progs[0]
    || null;
  let row = null;
  if (prog && roomName) {
    for (const tbl of (prog.prices || [])) {
      const hit = (tbl?.rows || []).find(r => r && publicText(r.room) === roomName);
      if (hit) { row = hit; break; }
    }
  }
  return {
    prog,
    row,
    structuredChildBands: row?.childFee?.bands ?? row?.childRules ?? prog?.childFee?.bands ?? prog?.childRules ?? null,
    defaultChildUnit: row?.childFee?.unit ?? prog?.childFee?.unit ?? 'VND/child/night',
    programKind: prog?.kind || '',
    expired: prog?.expired === true
  };
}

function formatGuestSummaryLine(vm) {
  let kidPart = '';
  if (vm.declaredChildren > 0) {
    if (vm.childAges.length === vm.declaredChildren && vm.childAges.length > 0) {
      kidPart = ` · ${vm.declaredChildren} trẻ em (tuổi: ${vm.childAges.join(', ')})`;
    } else if (vm.childAges.length > 0) {
      kidPart = ` · ${vm.declaredChildren} trẻ em (đã nhập tuổi: ${vm.childAges.join(', ')}, chưa đủ tuổi các bé)`;
    } else {
      kidPart = ` · ${vm.declaredChildren} trẻ em (chưa nhập tuổi)`;
    }
  }
  return `${vm.rooms} ${vm.unitNoun} · ${vm.adults} người lớn${kidPart}`;
}

export function formatPublicPricingLines(vm) {
  const lines = Array.isArray(vm?.pricingLines) ? [...vm.pricingLines] : [];
  if (!vm?.showRoomTotal && (vm?.rateStatus === 'NO_RATE_FOR_DATES' || vm?.rateStatus === 'PARTIAL')) {
    if (!lines.some(l => l.includes('Liên hệ kiểm quỹ & xác nhận theo giai đoạn chọn'))) {
      lines.push('Liên hệ kiểm quỹ & xác nhận theo giai đoạn chọn');
    }
  }
  return lines;
}

function formatExtraRoomLine(extra) {
  const vm = extra?.vm;
  if (!vm || !vm.showRoomTotal) return '';
  const name = cleanRoomNameForQuote(vm.roomName) || vm.roomName;
  const nightStr = extra.nightRateLabel || (vm.roomPerNight > 0 ? `${money(vm.roomPerNight)}/${vm.unit}` : '');
  let totalStr = '';
  if (vm.childSurchargeStatus === 'CONFIRMED') {
    const childStr = vm.childSurchargeAllFree ? '0 đ (Miễn phí theo chính sách)' : money(vm.childSurchargeTotal);
    totalStr = `Tiền phòng ${money(vm.roomTotal)} · Phụ thu trẻ em ${childStr} · Tổng ${money(vm.grandTotal)}`;
  } else if (vm.childSurchargeStatus === 'UNCONFIRMED') {
    totalStr = `Tiền phòng ${money(vm.roomTotal)} (Chưa gồm phụ thu trẻ em, nếu có)`;
  } else {
    totalStr = `Tổng ${money(vm.grandTotal)}`;
  }
  const salesStr = vm.needsSalesAllotmentCheck ? ' · Liên hệ Sales kiểm quỹ' : '';
  return `- ${name}: ${nightStr ? `${nightStr} · ` : ''}${totalStr}${salesStr}`;
}

export function buildClientQuoteModel({
  hotel,
  detail,
  roomName,
  programTitle = '',
  programKind = '',
  expired = undefined,
  fromDate,
  toDate,
  rooms = 1,
  adults = 2,
  children = 0,
  declaredChildren = undefined,
  childAges = [],
  rawChildAges = undefined,
  sellingTotal = 0,
  sellingPerNight = 0,
  roomTotal = undefined,
  roomPerNight = undefined,
  customClientTotal = 0,
  nightBreakdown = null,
  rateStatus = 'EXACT',
  isVilla = false,
  structuredChildBands = undefined,
  defaultChildUnit = undefined,
  childPolicyLines = undefined,
  allowChildTextParser = true,
  needsSalesAllotmentCheck = null,
  missingDates = [],
  conflictDates = []
}) {
  const nights = calcNights(fromDate, toDate);
  const policies = extractPoliciesForQuote(detail, programTitle);
  const meta = resolveProgramAndRowMeta(detail, programTitle, roomName);
  const effectiveExpired = expired !== undefined ? Boolean(expired) : meta.expired;
  const effectiveRateStatus = effectiveExpired ? 'EXPIRED_PROGRAM' : String(rateStatus || 'EXACT');
  const effectiveCustomTotal = (effectiveExpired || effectiveRateStatus === 'CONFLICT')
    ? 0
    : (Number.isSafeInteger(customClientTotal) && customClientTotal > 0 ? customClientTotal : 0);

  const safeRooms = Math.max(1, Number.isSafeInteger(Number(rooms)) ? Number(rooms) : 1);
  const baseRoomTotal = Number.isSafeInteger(roomTotal) && roomTotal > 0
    ? roomTotal
    : (Number.isSafeInteger(sellingTotal) && sellingTotal > 0
      ? sellingTotal
      : (Number.isSafeInteger(sellingPerNight) && sellingPerNight > 0 ? sellingPerNight * safeRooms * nights : 0));
  const baseRoomPerNight = Number.isSafeInteger(roomPerNight) && roomPerNight > 0
    ? roomPerNight
    : (Number.isSafeInteger(sellingPerNight) && sellingPerNight > 0 ? sellingPerNight : 0);

  const enrichedBreakdown = Array.isArray(nightBreakdown)
    ? nightBreakdown.map(seg => ({
        ...seg,
        rangeDisplay: seg.rangeDisplay || (seg.from === seg.to ? viDate(seg.from) : `${viDate(seg.from)} – ${viDate(seg.to)}`)
      }))
    : null;

  const rawAgesInput = rawChildAges !== undefined ? rawChildAges : childAges;
  const declaredKids = declaredChildren !== undefined ? declaredChildren : children;
  const resolvedBands = structuredChildBands !== undefined ? structuredChildBands : meta.structuredChildBands;
  const resolvedChildUnit = defaultChildUnit || meta.defaultChildUnit || 'VND/child/night';
  const resolvedPolicyLines = Array.isArray(childPolicyLines) ? childPolicyLines : policies.childrenAndSurcharges;

  const vm = buildPublicQuoteViewModel({
    hotelName: hotel?.fullHotelName || hotel?.hotelName || '',
    stars: hotel?.stars ?? null,
    address: detail?.address || hotel?.address || '',
    province: hotel?.province || '',
    roomName: cleanRoomNameForQuote(roomName) || roomName || '',
    programTitle,
    programKind: programKind || meta.programKind || '',
    fromDate,
    toDate,
    nights,
    rooms: safeRooms,
    adults,
    declaredChildren: declaredKids,
    rawChildAges: rawAgesInput,
    rateStatus: effectiveRateStatus,
    roomTotal: baseRoomTotal,
    roomPerNight: baseRoomPerNight,
    nightBreakdown: enrichedBreakdown,
    isVilla: Boolean(isVilla),
    customClientTotal: effectiveCustomTotal,
    structuredChildBands: resolvedBands,
    defaultChildUnit: resolvedChildUnit,
    childPolicyLines: resolvedPolicyLines,
    allowChildTextParser,
    needsSalesAllotmentCheck,
    missingDates,
    conflictDates
  });

  return { vm, policies };
}

export function renderClientQuoteText({ vm, policies, extraRoomModels = [], closing = CLOSING }) {
  const lines = [
    `BÁO GIÁ NGHỈ DƯỠNG · ${formatHotelTitleOnce(vm?.hotelName, vm?.stars)}`
  ];
  const loc = [vm?.address, vm?.province].filter(Boolean).join(' · ');
  if (loc) lines.push(`Địa chỉ: ${loc}`);
  lines.push('');

  const cleanRoom = cleanRoomNameForQuote(vm?.roomName);
  if (cleanRoom) lines.push(`Hạng phòng: ${cleanRoom}`);
  lines.push(`Ngày ở: ${viDate(vm?.fromDate)} – ${viDate(vm?.toDate)} (${vm?.nights || 1} đêm)`);
  lines.push(`Số lượng: ${formatGuestSummaryLine(vm)}`);

  for (const pl of formatPublicPricingLines(vm)) {
    lines.push(pl);
  }

  const extraLines = (Array.isArray(extraRoomModels) ? extraRoomModels : [])
    .map(formatExtraRoomLine)
    .filter(Boolean);
  if (extraLines.length) {
    lines.push('', 'Các hạng phòng lựa chọn thêm cùng kỳ nghỉ:', ...extraLines);
  }

  const pol = policies || { includes: [], childrenAndSurcharges: [], conditions: [] };
  if (pol.includes?.length) {
    lines.push('', 'Giá đã bao gồm:');
    for (const s of pol.includes) lines.push('- ' + s);
  }
  if (pol.childrenAndSurcharges?.length) {
    lines.push('', 'Chính sách trẻ em & phụ thu cần lưu ý:');
    for (const s of pol.childrenAndSurcharges) lines.push('- ' + s);
  }
  if (pol.conditions?.length) {
    lines.push('', 'Điều kiện áp dụng:');
    for (const s of pol.conditions) lines.push('- ' + s);
  }
  lines.push('', closing || CLOSING);
  return lines.join('\n');
}

export function buildClientQuoteText(opts = {}) {
  const { vm, policies } = buildClientQuoteModel(opts);
  return renderClientQuoteText({
    vm,
    policies,
    extraRoomModels: Array.isArray(opts.extraRoomModels) ? opts.extraRoomModels : []
  });
}

function slugifyQuoteFilename(hotelName, fromDate) {
  const base = String(hotelName || 'bao-gia')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'bao-gia';
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(String(fromDate || '')) ? `-${fromDate}` : '';
  return `bao-gia-${base}${datePart}.pdf`;
}

function dataUrlToBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  const s = String(input || '');
  const commaIdx = s.indexOf(',');
  const b64 = commaIdx >= 0 ? s.slice(commaIdx + 1) : s;
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof globalThis.Buffer !== 'undefined') {
    return new Uint8Array(globalThis.Buffer.from(b64, 'base64'));
  }
  throw new Error('Base64 decoder unavailable');
}

function classifyPricingLineKind(line) {
  if (/^Tổng tiền/i.test(line)) return 'tt-qp-line tt-qp-total';
  if (/^Tiền phòng:/i.test(line)) return 'tt-qp-line tt-qp-room-total';
  if (/^Phụ thu trẻ em:/i.test(line)) return 'tt-qp-line tt-qp-child';
  if (/^Chưa gồm phụ thu trẻ em/i.test(line)) return 'tt-qp-line tt-qp-warn';
  if (/^Liên hệ Sales kiểm quỹ/i.test(line)) return 'tt-qp-line tt-qp-sales-check';
  if (/^(?:Dữ liệu giá có mâu thuẫn|Chương trình đã hết hiệu lực|Thiếu giá|Chưa có giá|Liên hệ kiểm quỹ)/i.test(line)) {
    return 'tt-qp-line tt-qp-alert';
  }
  return 'tt-qp-line';
}

export function buildClientQuotePdfNode({
  vm,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  extraRoomModels = [],
  closing = CLOSING,
  doc = globalThis.document
}) {
  const mk = (tag, text, cls) => {
    const n = doc.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };

  const sheet = mk('section', undefined, 'tt-quote-pdf-sheet');
  sheet.setAttribute('data-tt-quote-pdf', '1');

  const header = mk('header', undefined, 'tt-quote-pdf-header');
  header.append(
    mk('div', 'BÁO GIÁ NGHỈ DƯỠNG', 'tt-quote-pdf-kicker'),
    mk('h1', formatHotelTitleOnce(vm?.hotelName, vm?.stars), 'tt-quote-pdf-title')
  );
  const loc = [vm?.address, vm?.province].filter(Boolean).join(' · ');
  if (loc) header.append(mk('p', `Địa chỉ: ${loc}`, 'tt-quote-pdf-loc'));
  sheet.append(header);

  const metaGrid = mk('div', undefined, 'tt-quote-pdf-meta');
  const addMeta = (label, value) => {
    if (!value) return;
    const row = mk('div', undefined, 'tt-quote-pdf-meta-item');
    row.append(mk('span', label, 'tt-quote-pdf-meta-lbl'), mk('strong', value, 'tt-quote-pdf-meta-val'));
    metaGrid.append(row);
  };
  addMeta('Hạng phòng', cleanRoomNameForQuote(vm?.roomName));
  addMeta('Ngày ở', `${viDate(vm?.fromDate)} – ${viDate(vm?.toDate)} (${vm?.nights || 1} đêm)`);
  addMeta('Số lượng', formatGuestSummaryLine(vm));
  sheet.append(metaGrid);

  const pricingBox = mk('div', undefined, 'tt-quote-pdf-pricing');
  pricingBox.append(mk('h2', 'Chi tiết giá báo khách', 'tt-quote-pdf-sec-title'));
  for (const line of formatPublicPricingLines(vm)) {
    pricingBox.append(mk('p', line, classifyPricingLineKind(line)));
  }
  sheet.append(pricingBox);

  const extraLines = (Array.isArray(extraRoomModels) ? extraRoomModels : [])
    .map(formatExtraRoomLine)
    .filter(Boolean);
  if (extraLines.length) {
    const extraBox = mk('div', undefined, 'tt-quote-pdf-section');
    extraBox.append(mk('h2', 'Các hạng phòng lựa chọn thêm cùng kỳ nghỉ', 'tt-quote-pdf-sec-title'));
    const ul = mk('ul', undefined, 'tt-quote-pdf-list');
    for (const ln of extraLines) ul.append(mk('li', ln.replace(/^-\s*/, '')));
    extraBox.append(ul);
    sheet.append(extraBox);
  }

  const addPolicySection = (title, items) => {
    if (!Array.isArray(items) || !items.length) return;
    const sec = mk('div', undefined, 'tt-quote-pdf-section');
    sec.append(mk('h2', title, 'tt-quote-pdf-sec-title'));
    const ul = mk('ul', undefined, 'tt-quote-pdf-list');
    for (const s of items) ul.append(mk('li', s));
    sec.append(ul);
    sheet.append(sec);
  };
  addPolicySection('Giá đã bao gồm', policies?.includes);
  addPolicySection('Chính sách trẻ em & phụ thu cần lưu ý', policies?.childrenAndSurcharges);
  addPolicySection('Điều kiện áp dụng', policies?.conditions);

  const footer = mk('footer', undefined, 'tt-quote-pdf-footer');
  footer.append(
    mk('p', closing || CLOSING, 'tt-quote-pdf-closing'),
    mk('p', 'times travel. · DU LỊCH NÂNG TẦM TRẢI NGHIỆM', 'tt-quote-pdf-brand')
  );
  sheet.append(footer);
  return sheet;
}

export async function exportClientQuotePdf({
  vm,
  policies = { includes: [], childrenAndSurcharges: [], conditions: [] },
  extraRoomModels = [],
  closing = CLOSING,
  filename = '',
  onStatus
} = {}) {
  const doc = globalThis.document;
  if (!doc || !doc.body) {
    throw new Error('DOM unavailable for PDF export');
  }
  const outName = filename || slugifyQuoteFilename(vm?.hotelName, vm?.fromDate);
  const sheet = buildClientQuotePdfNode({ vm, policies, extraRoomModels, closing, doc });
  const sheetText = sheet.textContent || '';

  // Mount outside any <dialog> modal so dialog scroll/overflow never clips the capture
  const stage = doc.createElement('div');
  stage.className = 'tt-quote-pdf-stage';
  stage.setAttribute('aria-hidden', 'true');
  stage.append(sheet);
  doc.body.append(stage);

  try {
    onStatus?.('Đang tạo file PDF báo giá...');
    const screenshotLib = await loadModernScreenshot();
    const pdfLib = await loadPdfLib();

    const veFilter = (node) => !(node?.hasAttribute?.('data-tt-ve-chrome') || node?.hasAttribute?.('data-tt-ve-ghost'));
    let pngBytes = null;
    if (typeof screenshotLib?.domToPng === 'function') {
      const dataUrl = await screenshotLib.domToPng(sheet, { scale: 2, backgroundColor: '#ffffff', filter: veFilter });
      pngBytes = dataUrlToBytes(dataUrl);
    } else if (typeof screenshotLib?.domToBlob === 'function') {
      const blob = await screenshotLib.domToBlob(sheet, { scale: 2, backgroundColor: '#ffffff', filter: veFilter });
      pngBytes = new Uint8Array(await blob.arrayBuffer());
    }
    if (!pngBytes || !pngBytes.length) {
      throw new Error('Unable to capture quote screenshot');
    }

    const pdfDoc = await pdfLib.PDFDocument.create();
    const pngImg = await pdfDoc.embedPng(pngBytes);
    const pageW = 595.28;
    const minPageH = 841.89;
    const margin = 24;
    const contentW = pageW - margin * 2;
    const scale = pngImg.width > 0 ? contentW / pngImg.width : 1;
    const drawH = pngImg.height > 0 ? pngImg.height * scale : minPageH - margin * 2;
    const pageH = Math.max(minPageH, drawH + margin * 2);

    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(pngImg, {
      x: margin,
      y: pageH - margin - drawH,
      width: contentW,
      height: drawH
    });

    const pdfBytes = await pdfDoc.save();
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    const nav = globalThis.navigator;
    let delivered = false;
    if (typeof File === 'function' && nav?.share && nav?.canShare) {
      try {
        const file = new File([blob], outName, { type: 'application/pdf' });
        if (nav.canShare({ files: [file] })) {
          await nav.share({ files: [file], title: `Báo giá ${vm?.hotelName || 'nghỉ dưỡng'}` });
          delivered = true;
        }
      } catch (_) {}
    }
    if (!delivered && typeof URL?.createObjectURL === 'function') {
      const blobUrl = URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = blobUrl;
      a.download = outName;
      doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => {
        try { URL.revokeObjectURL(blobUrl); } catch (_) {}
      }, 5000);
    }
    onStatus?.('Đã xuất file PDF báo giá gửi khách (đã ẩn giá CTV và lãi).');
    return { ok: true, mode: 'pdf', bytes: pdfBytes, filename: outName, sheetText };
  } catch (err) {
    // Fallback to browser native print if screenshot/pdf-lib unavailable
    const win = globalThis.window;
    if (win && typeof win.print === 'function') {
      const printHost = doc.createElement('div');
      printHost.className = 'tt-quote-print-host';
      printHost.setAttribute('data-tt-quote-print', '1');
      printHost.append(buildClientQuotePdfNode({ vm, policies, extraRoomModels, closing, doc }));
      doc.body.append(printHost);
      doc.body.classList?.add('tt-printing-quote');
      const cleanup = () => {
        printHost.remove();
        doc.body.classList?.remove('tt-printing-quote');
      };
      if (typeof win.addEventListener === 'function') {
        win.addEventListener('afterprint', cleanup, { once: true });
      }
      try {
        win.print();
      } finally {
        setTimeout(cleanup, 1200);
      }
      onStatus?.('Đã mở chế độ in / lưu PDF của trình duyệt (đã ẩn giá CTV và lãi).');
      return { ok: true, mode: 'print', filename: outName, sheetText };
    }
    onStatus?.('Không thể xuất PDF trên thiết bị này. Vui lòng dùng nút Sao chép báo giá gửi Zalo.');
    return { ok: false, mode: 'unavailable', error: err, filename: outName, sheetText };
  } finally {
    stage.remove();
  }
}

function todayVnIso(offsetDays = 0) {
  const vnNow = new Date(Date.now() + (7 * 3600000) + (offsetDays * 86400000));
  return vnNow.toISOString().slice(0, 10);
}

export function openClientQuoteModal({ hotel, detail, initial = {}, onCopy, onSaveQuote, onAskSales }) {
  const dlg = document.getElementById('tt-quote-builder-modal');
  const body = document.getElementById('tt-quote-builder-body');
  const titleEl = document.getElementById('tt-quote-builder-title');
  if (!dlg || !body || !hotel) return;

  if (titleEl) titleEl.textContent = `Tra theo kỳ nghỉ & Tạo báo giá · ${hotel.fullHotelName || hotel.hotelName}`;
  body.replaceChildren();

  const collectRoomOptions = (includeExpired) => {
    const out = [];
    for (const p of (detail?.programs || [])) {
      if (!p || isNonRoomProgram(p)) continue;
      if (!includeExpired && p.expired === true) continue;
      if (includeExpired && p.expired !== true) continue;
      for (const tbl of (p.prices || [])) {
        for (const r of (tbl.rows || [])) {
          if (isNonRoomRowName(r?.room)) continue;
          const validRates = (r.rates || []).filter(x => x && Number.isSafeInteger(x.amount) && x.amount >= 250000);
          if (!validRates.length) continue;
          const rn = publicText(r.room);
          const progTitle = publicText(p.title);
          const isVilla = /\b(?:villa|biệt\s*thự|pool\s*villa)\b/i.test(rn);
          out.push({
            room: rn,
            program: progTitle,
            programKind: p.kind || '',
            expired: p.expired === true,
            rates: r.rates || [],
            isVilla,
            childFee: r.childFee || null,
            childRules: r.childRules || null,
            prog: p,
            structuredChildBands: r.childFee?.bands ?? r.childRules ?? p.childFee?.bands ?? p.childRules ?? null,
            defaultChildUnit: r.childFee?.unit ?? p.childFee?.unit ?? 'VND/child/night'
          });
        }
      }
    }
    return out;
  };

  const activeRooms = collectRoomOptions(false);
  const roomOptions = activeRooms.length ? activeRooms : collectRoomOptions(true);
  const roomNameCounts = new Map();
  for (const ro of roomOptions) {
    roomNameCounts.set(ro.room, (roomNameCounts.get(ro.room) || 0) + 1);
  }
  if (!roomOptions.length) {
    roomOptions.push({
      room: initial.roomName || 'Hạng phòng tiêu chuẩn',
      program: 'Bảng giá tham khảo',
      programKind: '',
      expired: false,
      rates: [],
      isVilla: /\b(?:villa|biệt\s*thự)\b/i.test(hotel.hotelName || ''),
      childFee: null,
      childRules: null,
      prog: null,
      structuredChildBands: null,
      defaultChildUnit: 'VND/child/night'
    });
  }

  const st = {
    roomIdx: 0,
    programFilter: 'ALL',
    selectedIndices: new Set(),
    fromDate: initial.fromDate || todayVnIso(0),
    toDate: initial.toDate || todayVnIso(2),
    rooms: Number(initial.rooms || 1),
    adults: Number(initial.adults || 2),
    children: Number(initial.children || 0),
    childAges: Array.isArray(initial.childAges)
      ? initial.childAges.join(', ')
      : (typeof initial.childAges === 'string' ? initial.childAges : ''),
    markupPerNight: Number(initial.markupPerNight || 0),
    customClientTotal: initial.customClientTotal ? String(initial.customClientTotal) : ''
  };

  const evalRoStay = (ro) => resolveRoomRatesForStay(ro.rates, st.fromDate, st.toDate, {
    programTitle: ro.program,
    programKind: ro.programKind,
    expired: ro.expired,
    stayPeriod: detail?.stayPeriod,
    isVilla: ro.isVilla
  });

  // Pick initial room: match initial.roomName if given, else prefer first room with an EXACT price on selected dates
  if (initial.roomName) {
    const exactNamed = roomOptions.findIndex(r => r.room === initial.roomName);
    if (exactNamed >= 0) st.roomIdx = exactNamed;
  } else {
    const firstPriced = roomOptions.findIndex(r => evalRoStay(r).status === 'EXACT');
    if (firstPriced >= 0) st.roomIdx = firstPriced;
  }

  // Program filter chips (when hotel has 2+ active programs)
  const uniquePrograms = [...new Set(roomOptions.map(r => r.program).filter(Boolean))];
  const progChipBar = el('div', undefined, 'tt-qb-prog-chips');
  const drawProgChips = () => {
    progChipBar.replaceChildren();
    if (uniquePrograms.length < 2) { progChipBar.hidden = true; return; }
    progChipBar.hidden = false;
    const allChip = btn(`Tất cả (${roomOptions.length})`, () => { st.programFilter = 'ALL'; drawProgChips(); recalc(true); }, st.programFilter === 'ALL' ? 'tt-mpill active' : 'tt-mpill');
    progChipBar.append(allChip);
    for (const pName of uniquePrograms) {
      const shortP = pName.length > 28 ? pName.slice(0, 28).trim() + '…' : pName;
      const c = btn(shortP, () => { st.programFilter = pName; drawProgChips(); recalc(true); }, st.programFilter === pName ? 'tt-mpill active' : 'tt-mpill');
      c.title = pName;
      progChipBar.append(c);
    }
  };
  drawProgChips();

  const grid = el('div', undefined, 'p4grid');

  const lRoom = el('label', 'Hạng phòng chính');
  const sRoom = el('select');
  const multiRoomWrap = el('div', undefined, 'tt-qb-multi-wrap');
  const syncRoomDropdownLabels = () => {
    const filtered = roomOptions
      .map((ro, idx) => ({ ro, idx }))
      .filter(({ ro }) => st.programFilter === 'ALL' || ro.program === st.programFilter);
    if (filtered.length && !filtered.some(x => x.idx === st.roomIdx)) {
      st.roomIdx = filtered[0].idx;
    }
    const curVal = String(st.roomIdx);
    sRoom.replaceChildren();
    multiRoomWrap.replaceChildren();
    const mHead = el('p', 'Chọn thêm hạng phòng khác (tùy chọn — gộp vào cùng 1 tin nhắn Zalo):', 'p4note');
    const mList = el('div', undefined, 'tt-qb-multi-list');
    filtered.forEach(({ ro, idx }) => {
      const res = evalRoStay(ro);
      const progTag = (roomNameCounts.get(ro.room) || 0) > 1 && ro.program ? ` [${ro.program.slice(0, 24)}]` : '';
      let priceHint = ' (Chưa có giá ngày chọn)';
      if (res.status === 'EXACT') {
        priceHint = res.isUniformRate
          ? ` (CTV: ${money(res.minNightRate)}/đêm)`
          : ` (CTV: ${money(res.minNightRate)}–${money(res.maxNightRate)}/đêm)`;
      } else if (res.status === 'PARTIAL') {
        priceHint = ` (Thiếu giá ${res.missingDates.length}/${res.totalNights} đêm)`;
      } else if (res.status === 'CONFLICT') {
        priceHint = ' (Mâu thuẫn giá — liên hệ Sales)';
      } else if (res.status === 'EXPIRED_PROGRAM') {
        priceHint = ' (Chương trình hết hiệu lực)';
      }
      const o = el('option', `${ro.room}${progTag}${priceHint}`);
      o.value = String(idx);
      sRoom.append(o);

      if (filtered.length > 1 && res.status === 'EXACT') {
        const lbl = el('label', undefined, 'tt-qb-multi-chip');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = st.selectedIndices.has(idx);
        cb.onchange = () => {
          if (cb.checked) st.selectedIndices.add(idx);
          else st.selectedIndices.delete(idx);
          recalc(false);
        };
        lbl.append(cb, el('span', `${cleanRoomNameForQuote(ro.room)}${progTag} · ${money(res.minNightRate + st.markupPerNight)}/đêm`));
        mList.append(lbl);
      }
    });
    if (mList.childElementCount > 1) {
      multiRoomWrap.hidden = false;
      multiRoomWrap.append(mHead, mList);
    } else {
      multiRoomWrap.hidden = true;
    }
    sRoom.value = curVal;
  };
  lRoom.append(sRoom);

  const lFrom = el('label', 'Ngày nhận phòng');
  const iFrom = el('input'); iFrom.type = 'date'; iFrom.value = st.fromDate;
  lFrom.append(iFrom);

  const lTo = el('label', 'Ngày trả phòng');
  const iTo = el('input'); iTo.type = 'date'; iTo.value = st.toDate;
  lTo.append(iTo);

  const lRooms = el('label', 'Số phòng / villa');
  const iRooms = el('input'); iRooms.type = 'number'; iRooms.min = '1'; iRooms.max = '20'; iRooms.value = String(st.rooms);
  lRooms.append(iRooms);

  const lAdults = el('label', 'Người lớn');
  const iAdults = el('input'); iAdults.type = 'number'; iAdults.min = '1'; iAdults.max = '40'; iAdults.value = String(st.adults);
  lAdults.append(iAdults);

  const lKids = el('label', 'Trẻ em');
  const iKids = el('input'); iKids.type = 'number'; iKids.min = '0'; iKids.max = '20'; iKids.value = String(st.children);
  lKids.append(iKids);

  const lAges = el('label', 'Tuổi các bé (VD: 4, 8)');
  const iAges = el('input'); iAges.placeholder = 'Bỏ trống nếu không có trẻ em'; iAges.value = st.childAges;
  lAges.append(iAges);

  grid.append(lRoom, lFrom, lTo, lRooms, lAdults, lKids, lAges);

  // Private CTV workspace pricing bar (never shown in customer copy or PDF)
  const priceBox = el('div', undefined, 'tt-ctv-private-price');
  const ctvLine = el('p', '', 'tt-ctv-cost-line');
  const quickRow = el('div', undefined, 'tt-markup-row');
  quickRow.append(el('strong', 'Cộng lãi nhanh:', 'tt-markup-lbl'));
  const pillBtns = [];
  for (const [val, lbl] of [[0, 'Gốc'], [100000, '+100k'], [200000, '+200k'], [300000, '+300k'], [500000, '+500k']]) {
    const pb = btn(lbl, () => {
      st.markupPerNight = val;
      st.customClientTotal = '';
      iClientPrice.value = '';
      recalc();
    }, 'tt-mpill');
    pb.dataset.val = String(val);
    pillBtns.push(pb);
    quickRow.append(pb);
  }

  const lClient = el('label', 'Giá bán cho khách của tôi (VNĐ — tổng tiền phòng cả chuyến, bản gửi khách CHỈ hiện giá này)');
  const iClientPrice = el('input');
  iClientPrice.type = 'number'; iClientPrice.min = '0'; iClientPrice.step = '10000';
  iClientPrice.placeholder = 'Để trống để tự tính theo giá CTV + lãi cộng thêm';
  iClientPrice.value = st.customClientTotal;
  lClient.append(iClientPrice);
  priceBox.append(ctvLine, quickRow, lClient);

  // Public customer-facing screen summary (identical source of truth with Zalo copy and PDF)
  const publicSummaryBox = el('section', undefined, 'tt-quote-public-summary');
  publicSummaryBox.setAttribute('data-tt-quote-public-summary', '1');

  const previewLabel = el('label', 'Nội dung báo giá gửi khách (có thể chỉnh sửa trước khi sao chép)');
  const previewArea = el('textarea');
  previewArea.rows = 11;
  previewLabel.append(previewArea);

  const statLine = el('p', '', 'p4note');
  statLine.setAttribute('role', 'status');

  let currentQuoteState = null;

  const renderPublicSummaryBox = ({ vm, extraRoomModels }) => {
    publicSummaryBox.replaceChildren();
    publicSummaryBox.append(
      el('div', 'Tóm tắt báo giá gửi khách (đã ẩn giá CTV)', 'tt-qp-heading'),
      el('p', `${cleanRoomNameForQuote(vm.roomName) || vm.roomName} · ${viDate(vm.fromDate)} – ${viDate(vm.toDate)} (${vm.nights} đêm) · ${formatGuestSummaryLine(vm)}`, 'tt-qp-meta')
    );
    const listWrap = el('div', undefined, 'tt-qp-lines');
    for (const ln of formatPublicPricingLines(vm)) {
      listWrap.append(el('p', ln, classifyPricingLineKind(ln)));
    }
    const extraLines = (extraRoomModels || []).map(formatExtraRoomLine).filter(Boolean);
    if (extraLines.length) {
      const extraWrap = el('div', undefined, 'tt-qp-extras');
      extraWrap.append(el('p', 'Các hạng phòng lựa chọn thêm:', 'tt-qp-extra-head'));
      for (const eln of extraLines) {
        extraWrap.append(el('p', eln, 'tt-qp-line'));
      }
      listWrap.append(extraWrap);
    }
    publicSummaryBox.append(listWrap);
  };

  const recalc = (refreshDropdown = false) => {
    if (refreshDropdown) syncRoomDropdownLabels();
    const ro = roomOptions[st.roomIdx] || roomOptions[0];
    const nights = calcNights(st.fromDate, st.toDate);
    const stayEval = evalRoStay(ro);
    const hasExactRate = stayEval.status === 'EXACT' && stayEval.baseTotalPerRoom > 0;
    const ctvTotal = hasExactRate ? stayEval.baseTotalPerRoom * st.rooms : 0;
    const rawCustom = Number(st.customClientTotal || 0);
    const customNum = Number.isFinite(rawCustom) && rawCustom > 0 ? Math.round(rawCustom) : 0;

    const nightBreakdown = (hasExactRate && !stayEval.isUniformRate && customNum <= 0)
      ? stayEval.segments.map(seg => ({
          ...seg,
          rangeDisplay: seg.from === seg.to ? viDate(seg.from) : `${viDate(seg.from)} – ${viDate(seg.to)}`,
          sellingPerNight: seg.amount + st.markupPerNight
        }))
      : null;

    const computedRoomTotal = hasExactRate ? (stayEval.baseTotalPerRoom + st.markupPerNight * nights) * st.rooms : 0;
    const computedRoomPerNight = hasExactRate && stayEval.isUniformRate ? stayEval.minNightRate + st.markupPerNight : 0;
    const policies = extractPoliciesForQuote(detail, ro.program);
    const structuredBands = ro.childFee?.bands ?? ro.childRules ?? ro.prog?.childFee?.bands ?? ro.prog?.childRules ?? null;
    const defaultChildUnit = ro.childFee?.unit ?? ro.prog?.childFee?.unit ?? 'VND/child/night';

    const mainModel = buildClientQuoteModel({
      hotel,
      detail,
      roomName: ro.room,
      programTitle: ro.program,
      programKind: ro.programKind,
      expired: ro.expired,
      fromDate: st.fromDate,
      toDate: st.toDate,
      rooms: st.rooms,
      adults: st.adults,
      declaredChildren: st.children,
      rawChildAges: st.childAges,
      roomTotal: computedRoomTotal,
      roomPerNight: computedRoomPerNight,
      customClientTotal: customNum,
      nightBreakdown,
      rateStatus: stayEval.status,
      isVilla: ro.isVilla,
      structuredChildBands: structuredBands,
      defaultChildUnit,
      childPolicyLines: policies.childrenAndSurcharges,
      needsSalesAllotmentCheck: stayEval.needsSalesAllotmentCheck,
      missingDates: stayEval.missingDates,
      conflictDates: stayEval.conflictDates
    });

    const vm = mainModel.vm;
    const displayRoomSelling = vm.showRoomTotal ? vm.roomTotal : 0;

    pillBtns.forEach(pb => pb.classList.toggle('active', !st.customClientTotal && Number(pb.dataset.val) === st.markupPerNight));
    const unitShort = ro.isVilla ? 'villa' : 'phòng';
    if (hasExactRate) {
      const profit = Math.max(0, displayRoomSelling - ctvTotal);
      if (stayEval.isUniformRate) {
        const tierTag = stayEval.segments[0]?.label ? ` (${stayEval.segments[0].label})` : '';
        ctvLine.textContent = `Khu vực làm việc của CTV (ẩn khi gửi khách): Giá CTV ${money(stayEval.minNightRate)}/đêm${tierTag} × ${st.rooms} ${unitShort} × ${nights} đêm = ${money(ctvTotal)} · Lãi dự kiến: ${money(profit)}`;
      } else {
        const segDesc = stayEval.segments.map(s => `${s.nights} đêm × ${money(s.amount)}`).join(' + ');
        ctvLine.textContent = `Khu vực làm việc của CTV (ẩn khi gửi khách): Giá CTV theo từng đêm (${segDesc}) × ${st.rooms} ${unitShort} = ${money(ctvTotal)} · Lãi dự kiến: ${money(profit)}`;
      }
    } else if (stayEval.status === 'CONFLICT') {
      const confTxt = stayEval.conflictDates.slice(0, 4).map(viDate).join(', ');
      ctvLine.textContent = `Dữ liệu giá bị trùng/mâu thuẫn ở ngày ${confTxt || 'chọn'}. Không thể tự cộng tổng — vui lòng hỏi phòng Sales kiểm tra.`;
    } else if (stayEval.status === 'EXPIRED_PROGRAM') {
      ctvLine.textContent = 'Chương trình đã hết hiệu lực. Không thể tự cộng tổng — vui lòng hỏi phòng Sales kiểm tra bảng giá mới.';
    } else if (stayEval.status === 'PARTIAL') {
      const missTxt = stayEval.missingDates.slice(0, 4).map(viDate).join(', ');
      ctvLine.textContent = `Kỳ nghỉ có ${stayEval.missingDates.length}/${nights} đêm chưa có giá trên bảng (${missTxt}). Vui lòng hỏi phòng Sales hoặc tự nhập tổng giá bán cho khách ở ô bên dưới.`;
    } else {
      ctvLine.textContent = `Chưa có giá áp dụng cho giai đoạn ${viDate(st.fromDate)} – ${viDate(st.toDate)} trên bảng giá hiện tại. Vui lòng hỏi phòng Sales hoặc tự nhập tổng giá bán cho khách ở ô bên dưới.`;
    }

    const extraIdxs = [...st.selectedIndices].filter(i => i !== st.roomIdx && roomOptions[i]);
    const extraRoomModels = [];
    for (const ei of extraIdxs) {
      const ero = roomOptions[ei];
      const eRes = evalRoStay(ero);
      if (eRes.status === 'EXACT' && eRes.baseTotalPerRoom > 0) {
        const ePol = extractPoliciesForQuote(detail, ero.program);
        const eBands = ero.childFee?.bands ?? ero.childRules ?? ero.prog?.childFee?.bands ?? ero.prog?.childRules ?? null;
        const eUnit = ero.isVilla ? 'villa/đêm' : 'phòng/đêm';
        const eNightLabel = eRes.isUniformRate
          ? `${money(eRes.minNightRate + st.markupPerNight)}/${eUnit}`
          : `${money(eRes.minNightRate + st.markupPerNight)}–${money(eRes.maxNightRate + st.markupPerNight)}/${eUnit}`;
        const eModel = buildClientQuoteModel({
          hotel,
          detail,
          roomName: ero.room,
          programTitle: ero.program,
          programKind: ero.programKind,
          expired: ero.expired,
          fromDate: st.fromDate,
          toDate: st.toDate,
          rooms: st.rooms,
          adults: st.adults,
          declaredChildren: st.children,
          rawChildAges: st.childAges,
          roomTotal: (eRes.baseTotalPerRoom + st.markupPerNight * nights) * st.rooms,
          roomPerNight: eRes.isUniformRate ? eRes.minNightRate + st.markupPerNight : 0,
          rateStatus: eRes.status,
          isVilla: ero.isVilla,
          structuredChildBands: eBands,
          defaultChildUnit: ero.childFee?.unit ?? ero.prog?.childFee?.unit ?? 'VND/child/night',
          childPolicyLines: ePol.childrenAndSurcharges,
          needsSalesAllotmentCheck: eRes.needsSalesAllotmentCheck
        });
        extraRoomModels.push({ vm: eModel.vm, nightRateLabel: eNightLabel });
      }
    }

    currentQuoteState = {
      ro,
      stayEval,
      vm: mainModel.vm,
      policies: mainModel.policies,
      extraRoomModels
    };

    renderPublicSummaryBox(currentQuoteState);
    previewArea.value = renderClientQuoteText({
      vm: mainModel.vm,
      policies: mainModel.policies,
      extraRoomModels
    });
  };

  sRoom.onchange = () => { st.roomIdx = Number(sRoom.value) || 0; recalc(false); };
  iFrom.onchange = () => {
    st.fromDate = iFrom.value;
    if (st.fromDate && st.toDate && st.toDate <= st.fromDate) {
      const nextDay = new Date(Date.parse(st.fromDate + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
      st.toDate = nextDay;
      iTo.value = nextDay;
    }
    recalc(true);
  };
  iTo.onchange = () => { st.toDate = iTo.value; recalc(true); };
  iRooms.oninput = () => { st.rooms = Math.max(1, Number(iRooms.value) || 1); recalc(false); };
  iAdults.oninput = () => { st.adults = Math.max(1, Number(iAdults.value) || 1); recalc(false); };
  iKids.oninput = () => { st.children = Math.max(0, Number(iKids.value) || 0); recalc(false); };
  iKids.onchange = iKids.oninput;
  iAges.oninput = () => { st.childAges = iAges.value; recalc(false); };
  iAges.onchange = iAges.oninput;
  iClientPrice.oninput = () => { st.customClientTotal = iClientPrice.value.trim(); recalc(false); };

  const pdfBtn = btn('Xuất PDF báo giá', async () => {
    if (!currentQuoteState?.vm) return;
    pdfBtn.disabled = true;
    try {
      await exportClientQuotePdf({
        vm: currentQuoteState.vm,
        policies: currentQuoteState.policies,
        extraRoomModels: currentQuoteState.extraRoomModels,
        onStatus: (msg) => { statLine.textContent = msg; }
      });
    } finally {
      pdfBtn.disabled = false;
    }
  }, 'action soft');
  pdfBtn.setAttribute('data-tt-export-quote-pdf', '1');

  const actions = el('div', undefined, 'p4controls');
  actions.append(
    btn('Sao chép báo giá gửi Zalo', async () => {
      await onCopy?.(previewArea.value);
      statLine.textContent = 'Đã sao chép báo giá gửi khách (đã ẩn giá CTV). Dán thẳng vào Zalo khách nhé.';
    }, 'action p4primary'),
    pdfBtn,
    btn('Lưu báo giá', () => {
      const ro = currentQuoteState?.ro || roomOptions[st.roomIdx] || roomOptions[0];
      const vm = currentQuoteState?.vm;
      const customNum = Number(st.customClientTotal || 0);
      const sellingTotal = vm?.showGrandTotal
        ? vm.grandTotal
        : (vm?.showRoomTotal ? vm.roomTotal : 0);
      onSaveQuote?.({
        id: 'q-' + Date.now(),
        hotelId: hotel.id,
        hotelName: hotel.hotelName,
        province: hotel.province || '',
        roomName: ro.room,
        fromDate: st.fromDate,
        toDate: st.toDate,
        rooms: st.rooms,
        adults: st.adults,
        children: st.children,
        childAges: st.childAges,
        markupPerNight: st.markupPerNight,
        customClientTotal: customNum || 0,
        sellingTotal,
        rateStatus: vm?.rateStatus || 'NO_RATE_FOR_DATES',
        childSurchargeStatus: vm?.childSurchargeStatus || 'NONE',
        quoteText: previewArea.value,
        savedAt: new Date().toISOString()
      });
      statLine.textContent = 'Đã lưu vào mục "Báo giá đã lưu" trong Góc CTV.';
    }, 'action soft'),
    btn('Hỏi phòng Sales', () => {
      const ro = roomOptions[st.roomIdx] || roomOptions[0];
      if (dlg.open) dlg.close();
      onAskSales?.({
        ...hotel,
        hotelName: hotel.fullHotelName || hotel.hotelName,
        prefillStay: { fromDate: st.fromDate, toDate: st.toDate, rooms: st.rooms, adults: st.adults, children: st.children, roomName: ro?.room || '' }
      });
    }, 'action soft')
  );

  body.append(progChipBar, grid, multiRoomWrap, priceBox, publicSummaryBox, previewLabel, actions, statLine);
  syncRoomDropdownLabels();
  recalc(false);
  if (!dlg.open) dlg.showModal();
}

/* ===== 2. FACEBOOK POST GENERATOR (4 Ready-to-Post Templates + Album Selector) ===== */
export const FB_TEMPLATES = Object.freeze([
  { id: 'luxury', label: 'Nghỉ dưỡng sang trọng' },
  { id: 'family', label: 'Gia đình & Trẻ em' },
  { id: 'deal', label: 'Săn deal cuối tuần' },
  { id: 'short', label: 'Ngắn gọn chèn giá' }
]);

export function buildFbPostText({ hotel, detail, templateId = 'luxury', markup = 0, ctvSignature = '' }) {
  const name = hotel?.fullHotelName || hotel?.hotelName || 'Khách sạn nghỉ dưỡng';
  const place = hotel?.province || hotel?.area || 'Việt Nam';
  const stars = hotel?.stars ? `${hotel.stars} sao` : 'cao cấp';
  const isVilla = /\b(?:villa|biệt\s*thự)\b/i.test(name);
  const unit = isVilla ? 'villa/đêm' : 'phòng/đêm';
  const minP = Number.isSafeInteger(hotel?.minPrice) ? hotel.minPrice + markup : null;
  const priceLine = minP ? `chỉ từ ${money(minP)}/${unit}` : 'giá ưu đãi cực tốt theo ngày';

  const prog = (detail?.programs || []).find(p => p && (p.includes?.length || p.prices?.length)) || detail?.programs?.[0];
  const incs = (prog?.includes || []).map(lineText).filter(Boolean).slice(0, 4);
  const childNotes = (prog?.children || []).map(lineText).filter(Boolean).slice(0, 2);
  const rooms = (prog?.prices?.[0]?.rows || []).slice(0, 3).map(r => {
    const nums = (r.rates || []).map(x => x.amount).filter(a => Number.isSafeInteger(a) && a > 0);
    const p = nums.length ? money(Math.min(...nums) + markup) : 'Liên hệ';
    return `- ${publicText(r.room)}: từ ${p}/${isVilla ? 'villa/đêm' : 'phòng/đêm'}`;
  });
  const sign = ctvSignature ? `\n${ctvSignature}` : '\nNhắn tin hoặc để lại bình luận để em giữ phòng đẹp và báo giá chi tiết theo ngày nhé.';

  if (templateId === 'family') {
    return [
      `GỢI Ý NGHỈ DƯỠNG GIA ĐÌNH TẠI ${place.toUpperCase()}: ${name}`,
      `Không gian ${stars} rộng rãi, phù hợp cho gia đình có trẻ nhỏ muốn đổi gió cuối tuần.`,
      '',
      `Mức giá tham khảo ${priceLine}.`,
      incs.length ? '\nQuyền lợi bao gồm:\n' + incs.map(x => '- ' + x).join('\n') : '',
      childNotes.length ? '\nLưu ý cho bé:\n' + childNotes.map(x => '- ' + x).join('\n') : '',
      sign
    ].filter(Boolean).join('\n');
  }
  if (templateId === 'deal') {
    return [
      `DEAL HOT ${place.toUpperCase()} · ${name} (${priceLine.toUpperCase()})`,
      '',
      rooms.length ? 'Một số hạng phòng đang có giá đẹp:\n' + rooms.join('\n') : `Giá đặt sớm ${priceLine}.`,
      incs.length ? '\nĐã bao gồm:\n' + incs.slice(0, 3).map(x => '- ' + x).join('\n') : '',
      '',
      'Quỹ phòng đẹp cuối tuần có hạn, anh/chị nhắn sớm ngày đi để em kiểm quỹ và chốt giữ phòng ngay ạ.',
      sign
    ].filter(Boolean).join('\n');
  }
  if (templateId === 'short') {
    return [
      `${name} · ${place}`,
      `Giá đẹp ${priceLine}.`,
      incs.length ? `Bao gồm: ${incs.slice(0, 2).join('; ')}.` : '',
      sign
    ].filter(Boolean).join('\n');
  }
  // Default: luxury Quiet Luxury review style
  return [
    `${name} — Điểm dừng chân tinh tế tại ${place}`,
    `Nếu anh/chị đang tìm một kỳ nghỉ ${stars} trọn vẹn, riêng tư và dịch vụ chuẩn chỉnh tại ${place}, ${name} là lựa chọn rất đáng trải nghiệm trong mùa này.`,
    '',
    `Giá ưu đãi ${priceLine}.`,
    incs.length ? '\nTrải nghiệm đã bao gồm:\n' + incs.map(x => '- ' + x).join('\n') : '',
    rooms.length ? '\nHạng phòng nổi bật:\n' + rooms.join('\n') : '',
    sign
  ].filter(Boolean).join('\n');
}

export function openFbPostModal({ hotel, detail, photos = [], markup = 0, onCopy }) {
  const dlg = document.getElementById('tt-fb-post-modal');
  const body = document.getElementById('tt-fb-post-body');
  const titleEl = document.getElementById('tt-fb-post-title');
  if (!dlg || !body || !hotel) return;

  if (titleEl) titleEl.textContent = `Tạo bài đăng Facebook · ${hotel.hotelName}`;
  body.replaceChildren();

  let activeTpl = 'luxury';
  let curMarkup = markup || 0;
  let signature = '';
  try { signature = localStorage.getItem('tt_ctv_fb_signature') || ''; } catch (_) {}

  const tplBar = el('div', undefined, 'p4controls');
  const tplBtns = [];
  const ta = el('textarea'); ta.rows = 11;
  const stat = el('p', '', 'p4note'); stat.setAttribute('role', 'status');

  const refreshPost = () => {
    tplBtns.forEach(b => b.className = b.dataset.id === activeTpl ? 'action p4primary' : 'action soft');
    ta.value = buildFbPostText({ hotel, detail, templateId: activeTpl, markup: curMarkup, ctvSignature: signature });
  };

  for (const t of FB_TEMPLATES) {
    const b = btn(t.label, () => { activeTpl = t.id; refreshPost(); }, 'action soft');
    b.dataset.id = t.id;
    tplBtns.push(b);
    tplBar.append(b);
  }

  const sigLabel = el('label', 'Chữ ký / SĐT liên hệ của bạn ở cuối bài (tự nhớ cho lần sau)');
  const sigInput = el('input');
  sigInput.placeholder = 'VD: Inbox hoặc gọi Zalo 09xx.xxx.xxx để em giữ phòng đẹp nhé!';
  sigInput.value = signature;
  sigInput.oninput = () => {
    signature = sigInput.value;
    try { localStorage.setItem('tt_ctv_fb_signature', signature); } catch (_) {}
    refreshPost();
  };
  sigLabel.append(sigInput);

  const postLabel = el('label', 'Nội dung bài đăng Facebook');
  postLabel.append(ta);

  // Photo strip for FB post attachment
  const photoWrap = el('div', undefined, 'tt-fb-photos');
  const cleanPhotos = (photos || []).map(p => ({ url: normalizeMediaUrl(p.url || p), thumb: normalizeMediaUrl(p.thumb || p.url || p), name: p.name || hotel.hotelName })).filter(p => p.url).slice(0, 6);
  if (cleanPhotos.length) {
    photoWrap.append(el('p', `Ảnh đính kèm gợi ý (${cleanPhotos.length} ảnh — bấm ảnh để mở bản nét cao lưu về máy đăng FB):`, 'p4note'));
    const grid = el('div', undefined, 'tt-fb-photo-grid');
    for (const ph of cleanPhotos) {
      const a = el('a', undefined, 'tt-fb-photo-tile');
      a.href = ph.url; a.target = '_blank'; a.rel = 'noopener';
      const im = el('img'); im.src = ph.thumb || ph.url; im.alt = ph.name; im.loading = 'lazy';
      a.append(im);
      grid.append(a);
    }
    photoWrap.append(grid);
  }

  const acts = el('div', undefined, 'p4controls');
  acts.append(
    btn('Sao chép bài đăng Facebook', async () => {
      await onCopy?.(ta.value);
      stat.textContent = 'Đã sao chép bài đăng Facebook. Dán lên Facebook kèm ảnh phía trên nhé.';
    }, 'action p4primary'),
    btn('Mở AI viết biến thể mới (0đ)', async () => {
      const aiPrompt = `Hãy viết lại bài đăng Facebook bán phòng khách sạn dưới đây theo phong cách tự nhiên, tinh tế, dễ chốt đơn hơn (giữ nguyên đúng số giá và thông tin, không bịa thêm quyền lợi):\n\n${ta.value}`;
      await onCopy?.(aiPrompt);
      stat.textContent = 'Đã sao chép câu lệnh! Mở Gemini rồi dán (Ctrl+V) để nhận bài mới.';
      window.open('https://gemini.google.com/app', '_blank', 'noopener');
    }, 'action soft')
  );

  body.append(tplBar, sigLabel, postLabel, photoWrap, acts, stat);
  refreshPost();
  if (!dlg.open) dlg.showModal();
}

/* ===== 3. INCENTIVES (Product Push Bonus & Room-Night Milestone Tracking) ===== */
export function matchingProductBonuses(incentives, hotelId) {
  const list = Array.isArray(incentives?.pushBonuses) ? incentives.pushBonuses : [];
  return list.filter(b => b && b.active !== false && (!b.hotelId || b.hotelId === hotelId));
}

/**
 * Compute CTV milestone progress strictly per account UID from verified room-nights.
 * Prevents split-booking gaming because nights are aggregated across all eligible bookings of the CTV.
 */
export function computeMilestoneProgress(incentives, bookings = [], ctvUid = '') {
  const prog = incentives?.milestone || null;
  const tiers = Array.isArray(prog?.tiers) && prog.tiers.length
    ? [...prog.tiers].sort((a, b) => Number(a.nights || 0) - Number(b.nights || 0))
    : [{ nights: 10, reward: 'Quyền lợi mốc 10 đêm phòng' }, { nights: 20, reward: 'Quyền lợi mốc 20 đêm phòng' }];

  let confirmedNights = 0;
  let pendingNights = 0;
  for (const b of (Array.isArray(bookings) ? bookings : [])) {
    if (!b) continue;
    if (ctvUid && b.ctvUid && b.ctvUid !== ctvUid) continue;
    const status = String(b.status || '').toUpperCase();
    if (status === 'CANCELLED' || status === 'REJECTED') continue;
    const nights = Math.max(0, Number(b.eligibleRoomNights ?? (Number(b.rooms || 1) * Number(b.nights || 1))) || 0);
    if (status === 'COMPLETED' || status === 'CHECKED_OUT' || b.milestoneConfirmed === true) {
      confirmedNights += nights;
    } else if (status === 'CONFIRMED' || status === 'BOOKED' || status === 'PENDING' || status === 'NEW') {
      pendingNights += nights;
    }
  }

  const nextTier = tiers.find(t => confirmedNights < Number(t.nights || 0)) || tiers[tiers.length - 1];
  const target = Number(nextTier?.nights || 10);
  const remaining = Math.max(0, target - confirmedNights);
  const pct = target > 0 ? Math.min(100, Math.round((confirmedNights / target) * 100)) : 0;
  const statusText = remaining > 0
    ? `Đã hoàn thành ${confirmedNights}/${target} đêm phòng. Còn ${remaining} đêm để đạt mốc.`
    : `Đã vượt mốc cao nhất (${confirmedNights}/${target} đêm phòng).`;

  return {
    title: prog?.title || 'Chương trình thưởng mốc đêm phòng Times Travel',
    period: prog?.period || '',
    tiers,
    confirmedNights,
    pendingNights,
    target,
    remaining,
    pct,
    nextTier,
    statusText
  };
}

export function openIncentiveDetailModal(hotel, bonuses = []) {
  const dlg = document.getElementById('tt-incentive-modal');
  const body = document.getElementById('tt-incentive-body');
  const titleEl = document.getElementById('tt-incentive-title');
  if (!dlg || !body) return;
  if (titleEl) titleEl.textContent = `Chương trình thưởng thêm · ${hotel?.hotelName || 'Times Travel'}`;
  body.replaceChildren();
  if (!bonuses.length) {
    body.append(el('p', 'Hiện chưa có đợt thưởng thêm cho sản phẩm này.', 'p4note'));
  } else {
    for (const b of bonuses) {
      const card = el('article', undefined, 'p4block tt-inc-card');
      card.append(el('h3', b.title || 'Chương trình đẩy bán đặc biệt'));
      if (b.reward) card.append(el('p', 'Quyền lợi CTV: ' + b.reward, 'tt-inc-reward'));
      if (b.roomScope) card.append(el('p', 'Hạng phòng áp dụng: ' + b.roomScope));
      if (b.stayDates) card.append(el('p', 'Ngày ở đẩy bán: ' + b.stayDates));
      if (b.minNights) card.append(el('p', 'Số đêm áp dụng: tối thiểu ' + b.minNights + ' đêm phòng'));
      if (b.conditions) card.append(el('p', 'Điều kiện: ' + b.conditions, 'p4note'));
      body.append(card);
    }
  }
  if (!dlg.open) dlg.showModal();
}
