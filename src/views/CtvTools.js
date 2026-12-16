/* TimesTravelCTV v4.0 | Bộ công cụ bán hàng giữ chân CTV:
 * 1. Tạo Báo giá gửi khách (có ô "Giá bán cho khách của tôi" — ẩn tuyệt đối giá CTV & lãi) + Lưu báo giá
 * 2. Tạo bài đăng Facebook (4 mẫu content chuẩn hóa theo dữ liệu thật KS + ảnh đẹp + mở AI viết mới 0đ)
 * 3. Thưởng thêm sản phẩm đẩy bán ("Có thưởng thêm") & Tính mốc đêm phòng (Tạm tính vs Đã xác nhận, chống tách booking) */

import { formatPrice, publicText, viDate, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { resolveRoomRatesForStay, isNonRoomProgram, isNonRoomRowName } from '../PricingEngine.js';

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
  // Block real internal/wholesale lines ("giá net nội bộ", "giá vốn", "hoa hồng", emails, spreadsheet links)
  if (/(?:giá\s*(?:vốn|nhập|net\s*nội\s*bộ)|nội\s*bộ|hoa\s*hồng|chứng\s*từ|\/spreadsheets\/|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(t)) return '';
  // Scrub hotel tax-inclusive jargon "VNĐ net/trẻ/đêm" -> "VNĐ/trẻ/đêm" so child surcharge amounts are never censored!
  return t.replace(/(\b(?:vnđ|vnd|đ))\s+net(?=\s*\/|\b)/giu, '$1').replace(/\s{2,}/g, ' ').trim();
};

function extractPoliciesForQuote(detail, preferredProgramTitle = '') {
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

export function buildClientQuoteText({
  hotel,
  detail,
  roomName,
  programTitle = '',
  fromDate,
  toDate,
  rooms = 1,
  adults = 2,
  children = 0,
  childAges = [],
  sellingTotal = 0,
  sellingPerNight = 0,
  nightBreakdown = null,
  rateStatus = 'EXACT',
  isVilla = false
}) {
  const nights = calcNights(fromDate, toDate);
  const unit = isVilla ? 'villa/đêm' : 'phòng/đêm';
  const total = Number.isSafeInteger(sellingTotal) && sellingTotal > 0
    ? sellingTotal
    : (Number.isSafeInteger(sellingPerNight) && sellingPerNight > 0 ? sellingPerNight * rooms * nights : 0);
  const perNightShow = Number.isSafeInteger(sellingPerNight) && sellingPerNight > 0
    ? sellingPerNight
    : (total > 0 ? Math.round(total / (rooms * nights)) : 0);

  const displayHotelName = hotel?.fullHotelName || hotel?.hotelName;
  const lines = [
    `BÁO GIÁ NGHỈ DƯỠNG · ${formatHotelTitleOnce(displayHotelName, hotel?.stars)}`
  ];
  if (hotel?.province || detail?.address) {
    lines.push(`Địa chỉ: ${[detail?.address || hotel?.address, hotel?.province].filter(Boolean).join(' · ')}`);
  }
  lines.push('');
  const cleanRoom = cleanRoomNameForQuote(roomName);
  if (cleanRoom) lines.push(`Hạng phòng: ${cleanRoom}`);
  lines.push(`Ngày ở: ${viDate(fromDate)} – ${viDate(toDate)} (${nights} đêm)`);
  const ageStr = childAges.length ? ` (tuổi: ${childAges.join(', ')})` : '';
  lines.push(`Số lượng: ${rooms} ${isVilla ? 'villa' : 'phòng'} · ${adults} người lớn${children > 0 ? ` · ${children} trẻ em${ageStr}` : ''}`);

  const hasMultiTier = Array.isArray(nightBreakdown) && nightBreakdown.length > 1;
  if (hasMultiTier && total > 0) {
    lines.push('Chi tiết đơn giá theo ngày:');
    for (const seg of nightBreakdown) {
      const rangeStr = seg.from === seg.to ? viDate(seg.from) : `${viDate(seg.from)} – ${viDate(seg.to)}`;
      const lblStr = seg.label ? ` · ${seg.label}` : '';
      lines.push(`- ${rangeStr} (${seg.nights} đêm${lblStr}): ${money(seg.sellingPerNight)}/${unit}`);
    }
    lines.push(`Tổng tiền trọn gói: ${money(total)}`);
  } else if (perNightShow > 0 && total > 0) {
    lines.push(`Đơn giá: ${money(perNightShow)}/${unit}`);
    lines.push(`Tổng tiền trọn gói: ${money(total)}`);
  } else if (rateStatus === 'NO_RATE_FOR_DATES' || rateStatus === 'PARTIAL') {
    lines.push('Tổng tiền trọn gói: Liên hệ kiểm quỹ & xác nhận theo giai đoạn chọn');
  } else {
    lines.push(`Tổng tiền trọn gói: ${total > 0 ? money(total) : 'Liên hệ kiểm quỹ & xác nhận'}`);
  }

  const pol = extractPoliciesForQuote(detail, programTitle);
  if (pol.includes.length) {
    lines.push('', 'Giá đã bao gồm:');
    for (const s of pol.includes) lines.push('- ' + s);
  }
  if (pol.childrenAndSurcharges.length) {
    lines.push('', 'Chính sách trẻ em & phụ thu cần lưu ý:');
    for (const s of pol.childrenAndSurcharges) lines.push('- ' + s);
  }
  if (pol.conditions.length) {
    lines.push('', 'Điều kiện áp dụng:');
    for (const s of pol.conditions) lines.push('- ' + s);
  }
  lines.push('', CLOSING);
  return lines.join('\n');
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

  const roomOptions = [];
  const roomNameCounts = new Map();
  for (const p of (detail?.programs || [])) {
    if (!p || p.expired === true || isNonRoomProgram(p)) continue;
    for (const tbl of (p.prices || [])) {
      for (const r of (tbl.rows || [])) {
        if (isNonRoomRowName(r?.room)) continue;
        const validRates = (r.rates || []).filter(x => x && Number.isSafeInteger(x.amount) && x.amount >= 250000);
        if (!validRates.length) continue;
        const rn = publicText(r.room);
        const progTitle = publicText(p.title);
        const isVilla = /\b(?:villa|biệt\s*thự|pool\s*villa)\b/i.test(rn);
        roomNameCounts.set(rn, (roomNameCounts.get(rn) || 0) + 1);
        roomOptions.push({
          room: rn,
          program: progTitle,
          rates: r.rates || [],
          isVilla
        });
      }
    }
  }
  if (!roomOptions.length) {
    roomOptions.push({
      room: initial.roomName || 'Hạng phòng tiêu chuẩn',
      program: 'Bảng giá tham khảo',
      rates: [],
      isVilla: /\b(?:villa|biệt\s*thự)\b/i.test(hotel.hotelName || '')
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
    childAges: Array.isArray(initial.childAges) ? initial.childAges.join(', ') : '',
    markupPerNight: Number(initial.markupPerNight || 0),
    customClientTotal: initial.customClientTotal ? String(initial.customClientTotal) : ''
  };

  // Pick initial room: match initial.roomName if given, else prefer first room with an EXACT price on selected dates
  if (initial.roomName) {
    const exactNamed = roomOptions.findIndex(r => r.room === initial.roomName);
    if (exactNamed >= 0) st.roomIdx = exactNamed;
  } else {
    const firstPriced = roomOptions.findIndex(r => resolveRoomRatesForStay(r.rates, st.fromDate, st.toDate, { programTitle: r.program, stayPeriod: detail?.stayPeriod, isVilla: r.isVilla }).status === 'EXACT');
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
      const res = resolveRoomRatesForStay(ro.rates, st.fromDate, st.toDate, { programTitle: ro.program, stayPeriod: detail?.stayPeriod, isVilla: ro.isVilla });
      const progTag = (roomNameCounts.get(ro.room) || 0) > 1 && ro.program ? ` [${ro.program.slice(0, 24)}]` : '';
      let priceHint = ' (Chưa có giá ngày chọn)';
      if (res.status === 'EXACT') {
        priceHint = res.isUniformRate
          ? ` (CTV: ${money(res.minNightRate)}/đêm)`
          : ` (CTV: ${money(res.minNightRate)}–${money(res.maxNightRate)}/đêm)`;
      } else if (res.status === 'PARTIAL') {
        priceHint = ` (Thiếu giá ${res.missingDates.length}/${res.totalNights} đêm)`;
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

  // Private CTV workspace pricing bar (never shown in customer copy)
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

  const lClient = el('label', 'Giá bán cho khách của tôi (VNĐ — tổng cả chuyến, bản gửi khách CHỈ hiện giá này)');
  const iClientPrice = el('input');
  iClientPrice.type = 'number'; iClientPrice.min = '0'; iClientPrice.step = '10000';
  iClientPrice.placeholder = 'Để trống để tự tính theo giá CTV + lãi cộng thêm';
  iClientPrice.value = st.customClientTotal;
  lClient.append(iClientPrice);
  priceBox.append(ctvLine, quickRow, lClient);

  const previewLabel = el('label', 'Nội dung báo giá gửi khách (có thể chỉnh sửa trước khi sao chép)');
  const previewArea = el('textarea');
  previewArea.rows = 11;
  previewLabel.append(previewArea);

  const statLine = el('p', '', 'p4note');
  statLine.setAttribute('role', 'status');

  const recalc = (refreshDropdown = false) => {
    if (refreshDropdown) syncRoomDropdownLabels();
    const ro = roomOptions[st.roomIdx] || roomOptions[0];
    const nights = calcNights(st.fromDate, st.toDate);
    const stayEval = resolveRoomRatesForStay(ro.rates, st.fromDate, st.toDate, {
      programTitle: ro.program,
      stayPeriod: detail?.stayPeriod,
      isVilla: ro.isVilla
    });
    const hasExactRate = stayEval.status === 'EXACT' && stayEval.baseTotalPerRoom > 0;
    const ctvTotal = hasExactRate ? stayEval.baseTotalPerRoom * st.rooms : 0;
    const customNum = Number(st.customClientTotal || 0);

    const nightBreakdown = (hasExactRate && !stayEval.isUniformRate && customNum <= 0)
      ? stayEval.segments.map(seg => ({
          ...seg,
          sellingPerNight: seg.amount + st.markupPerNight
        }))
      : null;

    const sellingTotal = customNum > 0
      ? Math.round(customNum)
      : (hasExactRate ? (stayEval.baseTotalPerRoom + st.markupPerNight * nights) * st.rooms : 0);
    const sellingPerNight = customNum > 0
      ? Math.round(customNum / (st.rooms * nights))
      : (hasExactRate && stayEval.isUniformRate ? stayEval.minNightRate + st.markupPerNight : 0);

    pillBtns.forEach(pb => pb.classList.toggle('active', !st.customClientTotal && Number(pb.dataset.val) === st.markupPerNight));
    const unitShort = ro.isVilla ? 'villa' : 'phòng';
    if (hasExactRate) {
      if (stayEval.isUniformRate) {
        const tierTag = stayEval.segments[0]?.label ? ` (${stayEval.segments[0].label})` : '';
        ctvLine.textContent = `Khu vực làm việc của CTV (ẩn khi gửi khách): Giá CTV ${money(stayEval.minNightRate)}/đêm${tierTag} × ${st.rooms} ${unitShort} × ${nights} đêm = ${money(ctvTotal)} · Lãi dự kiến: ${money(Math.max(0, sellingTotal - ctvTotal))}`;
      } else {
        const segDesc = stayEval.segments.map(s => `${s.nights} đêm × ${money(s.amount)}`).join(' + ');
        ctvLine.textContent = `Khu vực làm việc của CTV (ẩn khi gửi khách): Giá CTV theo từng đêm (${segDesc}) × ${st.rooms} ${unitShort} = ${money(ctvTotal)} · Lãi dự kiến: ${money(Math.max(0, sellingTotal - ctvTotal))}`;
      }
    } else if (stayEval.status === 'PARTIAL') {
      const missTxt = stayEval.missingDates.slice(0, 4).map(viDate).join(', ');
      ctvLine.textContent = `Kỳ nghỉ có ${stayEval.missingDates.length}/${nights} đêm chưa có giá trên bảng (${missTxt}). Vui lòng hỏi phòng Sales hoặc tự nhập tổng giá bán cho khách ở ô bên dưới.`;
    } else {
      ctvLine.textContent = `Chưa có giá áp dụng cho giai đoạn ${viDate(st.fromDate)} – ${viDate(st.toDate)} trên bảng giá hiện tại. Vui lòng hỏi phòng Sales hoặc tự nhập tổng giá bán cho khách ở ô bên dưới.`;
    }

    const ages = st.childAges.split(/[,;\s]+/).map(x => Number(x)).filter(n => Number.isInteger(n) && n >= 0 && n <= 17);
    const extraIdxs = [...st.selectedIndices].filter(i => i !== st.roomIdx && roomOptions[i]);
    let textOut = buildClientQuoteText({
      hotel,
      detail,
      roomName: ro.room,
      programTitle: ro.program,
      fromDate: st.fromDate,
      toDate: st.toDate,
      rooms: st.rooms,
      adults: st.adults,
      children: st.children,
      childAges: ages,
      sellingTotal,
      sellingPerNight,
      nightBreakdown,
      rateStatus: stayEval.status,
      isVilla: ro.isVilla
    });
    if (extraIdxs.length) {
      const compLines = ['', 'Các hạng phòng lựa chọn thêm cùng kỳ nghỉ:'];
      for (const ei of extraIdxs) {
        const ero = roomOptions[ei];
        const eRes = resolveRoomRatesForStay(ero.rates, st.fromDate, st.toDate, { programTitle: ero.program, stayPeriod: detail?.stayPeriod, isVilla: ero.isVilla });
        if (eRes.status === 'EXACT' && eRes.baseTotalPerRoom > 0) {
          const eTotal = (eRes.baseTotalPerRoom + st.markupPerNight * nights) * st.rooms;
          const eUnit = ero.isVilla ? 'villa/đêm' : 'phòng/đêm';
          const eNightStr = eRes.isUniformRate ? `${money(eRes.minNightRate + st.markupPerNight)}/${eUnit}` : `${money(eRes.minNightRate + st.markupPerNight)}–${money(eRes.maxNightRate + st.markupPerNight)}/${eUnit}`;
          compLines.push(`- ${cleanRoomNameForQuote(ero.room)}: ${eNightStr} · Tổng ${money(eTotal)}`);
        }
      }
      if (compLines.length > 2) {
        const splitIdx = textOut.indexOf('\n\nGiá đã bao gồm:');
        if (splitIdx > 0) {
          textOut = textOut.slice(0, splitIdx) + '\n' + compLines.join('\n') + textOut.slice(splitIdx);
        } else {
          textOut += '\n' + compLines.join('\n');
        }
      }
    }
    previewArea.value = textOut;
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
  iAges.oninput = () => { st.childAges = iAges.value; recalc(false); };
  iClientPrice.oninput = () => { st.customClientTotal = iClientPrice.value.trim(); recalc(false); };

  const actions = el('div', undefined, 'p4controls');
  actions.append(
    btn('Sao chép báo giá gửi Zalo', async () => {
      await onCopy?.(previewArea.value);
      statLine.textContent = 'Đã sao chép báo giá gửi khách (đã ẩn giá CTV). Dán thẳng vào Zalo khách nhé.';
    }, 'action p4primary'),
    btn('Lưu báo giá', () => {
      const ro = roomOptions[st.roomIdx] || roomOptions[0];
      const nights = calcNights(st.fromDate, st.toDate);
      const stayEval = resolveRoomRatesForStay(ro.rates, st.fromDate, st.toDate, {
        programTitle: ro.program,
        stayPeriod: detail?.stayPeriod,
        isVilla: ro.isVilla
      });
      const customNum = Number(st.customClientTotal || 0);
      const sellingTotal = customNum > 0
        ? Math.round(customNum)
        : (stayEval.status === 'EXACT' ? (stayEval.baseTotalPerRoom + st.markupPerNight * nights) * st.rooms : 0);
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

  body.append(progChipBar, grid, multiRoomWrap, priceBox, previewLabel, actions, statLine);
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
