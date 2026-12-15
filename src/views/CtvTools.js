/* TimesTravelCTV v4.0 | Bộ công cụ bán hàng giữ chân CTV:
 * 1. Tạo Báo giá gửi khách (có ô "Giá bán cho khách của tôi" — ẩn tuyệt đối giá CTV & lãi) + Lưu báo giá
 * 2. Tạo bài đăng Facebook (4 mẫu content chuẩn hóa theo dữ liệu thật KS + ảnh đẹp + mở AI viết mới 0đ)
 * 3. Thưởng thêm sản phẩm đẩy bán ("Có thưởng thêm") & Tính mốc đêm phòng (Tạm tính vs Đã xác nhận, chống tách booking) */

import { formatPrice, publicText, viDate, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';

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

export function buildClientQuoteText({
  hotel,
  detail,
  roomName,
  fromDate,
  toDate,
  rooms = 1,
  adults = 2,
  children = 0,
  childAges = [],
  sellingTotal = 0,
  sellingPerNight = 0,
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

  const lines = [
    `BÁO GIÁ NGHỈ DƯỠNG · ${formatHotelTitleOnce(hotel?.hotelName, hotel?.stars)}`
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
  if (perNightShow > 0) lines.push(`Đơn giá: ${money(perNightShow)}/${unit}`);
  lines.push(`Tổng tiền trọn gói: ${total > 0 ? money(total) : 'Liên hệ kiểm quỹ & xác nhận'}`);

  const prog = (detail?.programs || []).find(p => p && ((p.includes?.length || 0) + (p.surcharges?.length || 0) + (p.conditions?.length || 0) > 0)) || detail?.programs?.[0];
  const incs = (prog?.includes || []).map(lineText).map(stripLeadingBullets).filter(Boolean).slice(0, 5);
  if (incs.length) {
    lines.push('', 'Giá đã bao gồm:');
    for (const s of incs) lines.push('- ' + s);
  }
  const surs = [...(prog?.children || []), ...(prog?.surcharges || [])].map(lineText).map(stripLeadingBullets).filter(Boolean).slice(0, 4);
  if (surs.length) {
    lines.push('', 'Chính sách trẻ em & phụ thu cần lưu ý:');
    for (const s of surs) lines.push('- ' + s);
  }
  const conds = (prog?.conditions || []).map(lineText).map(stripLeadingBullets).filter(Boolean).slice(0, 3);
  if (conds.length) {
    lines.push('', 'Điều kiện áp dụng:');
    for (const s of conds) lines.push('- ' + s);
  }
  lines.push('', CLOSING);
  return lines.join('\n');
}

export function openClientQuoteModal({ hotel, detail, initial = {}, onCopy, onSaveQuote, onAskSales }) {
  const dlg = document.getElementById('tt-quote-builder-modal');
  const body = document.getElementById('tt-quote-builder-body');
  const titleEl = document.getElementById('tt-quote-builder-title');
  if (!dlg || !body || !hotel) return;

  if (titleEl) titleEl.textContent = `Tạo báo giá gửi khách · ${hotel.hotelName}`;
  body.replaceChildren();

  const roomOptions = [];
  for (const p of (detail?.programs || [])) {
    for (const tbl of (p.prices || [])) {
      for (const r of (tbl.rows || [])) {
        const nums = (r.rates || []).map(x => x.amount).filter(a => Number.isSafeInteger(a) && a > 0);
        if (!nums.length) continue;
        const minAmt = Math.min(...nums);
        const isVilla = /\b(?:villa|biệt\s*thự|pool\s*villa)\b/i.test(r.room || '');
        roomOptions.push({ room: publicText(r.room), program: publicText(p.title), baseRate: minAmt, isVilla });
      }
    }
  }
  if (!roomOptions.length) {
    roomOptions.push({
      room: initial.roomName || 'Hạng phòng tiêu chuẩn',
      program: 'Bảng giá tham khảo',
      baseRate: Number.isSafeInteger(hotel.minPrice) ? hotel.minPrice : 0,
      isVilla: /\b(?:villa|biệt\s*thự)\b/i.test(hotel.hotelName || '')
    });
  }

  const todayIso = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const st = {
    roomIdx: Math.max(0, roomOptions.findIndex(r => r.room === initial.roomName)),
    fromDate: initial.fromDate || todayIso(1),
    toDate: initial.toDate || todayIso(3),
    rooms: Number(initial.rooms || 1),
    adults: Number(initial.adults || 2),
    children: Number(initial.children || 0),
    childAges: Array.isArray(initial.childAges) ? initial.childAges.join(', ') : '',
    markupPerNight: Number(initial.markupPerNight || 0),
    customClientTotal: initial.customClientTotal ? String(initial.customClientTotal) : ''
  };

  const grid = el('div', undefined, 'p4grid');

  const lRoom = el('label', 'Hạng phòng');
  const sRoom = el('select');
  roomOptions.forEach((ro, idx) => {
    const o = el('option', `${ro.room}${ro.baseRate ? ' (CTV: ' + money(ro.baseRate) + '/đêm)' : ''}`);
    o.value = String(idx);
    sRoom.append(o);
  });
  sRoom.value = String(st.roomIdx);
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

  const recalc = () => {
    const ro = roomOptions[st.roomIdx] || roomOptions[0];
    const nights = calcNights(st.fromDate, st.toDate);
    const ctvTotal = ro.baseRate > 0 ? ro.baseRate * st.rooms * nights : 0;
    const customNum = Number(st.customClientTotal || 0);
    const sellingPerNight = customNum > 0
      ? Math.round(customNum / (st.rooms * nights))
      : (ro.baseRate > 0 ? ro.baseRate + st.markupPerNight : 0);
    const sellingTotal = customNum > 0 ? Math.round(customNum) : sellingPerNight * st.rooms * nights;

    pillBtns.forEach(pb => pb.classList.toggle('active', !st.customClientTotal && Number(pb.dataset.val) === st.markupPerNight));
    ctvLine.textContent = ctvTotal > 0
      ? `Khu vực làm việc của CTV (ẩn khi gửi khách): Giá CTV ${money(ro.baseRate)}/đêm × ${st.rooms} phòng × ${nights} đêm = ${money(ctvTotal)} · Lãi dự kiến: ${money(Math.max(0, sellingTotal - ctvTotal))}`
      : 'Khách sạn chưa có giá số tự động — CTV có thể nhập trực tiếp tổng giá bán cho khách ở ô bên dưới.';

    const ages = st.childAges.split(/[,;\s]+/).map(x => Number(x)).filter(n => Number.isInteger(n) && n >= 0 && n <= 17);
    previewArea.value = buildClientQuoteText({
      hotel,
      detail,
      roomName: ro.room,
      fromDate: st.fromDate,
      toDate: st.toDate,
      rooms: st.rooms,
      adults: st.adults,
      children: st.children,
      childAges: ages,
      sellingTotal,
      sellingPerNight,
      isVilla: ro.isVilla
    });
  };

  sRoom.onchange = () => { st.roomIdx = Number(sRoom.value) || 0; recalc(); };
  iFrom.onchange = () => { st.fromDate = iFrom.value; recalc(); };
  iTo.onchange = () => { st.toDate = iTo.value; recalc(); };
  iRooms.oninput = () => { st.rooms = Math.max(1, Number(iRooms.value) || 1); recalc(); };
  iAdults.oninput = () => { st.adults = Math.max(1, Number(iAdults.value) || 1); recalc(); };
  iKids.oninput = () => { st.children = Math.max(0, Number(iKids.value) || 0); recalc(); };
  iAges.oninput = () => { st.childAges = iAges.value; recalc(); };
  iClientPrice.oninput = () => { st.customClientTotal = iClientPrice.value.trim(); recalc(); };

  const actions = el('div', undefined, 'p4controls');
  actions.append(
    btn('Sao chép báo giá gửi Zalo', async () => {
      await onCopy?.(previewArea.value);
      statLine.textContent = 'Đã sao chép báo giá gửi khách (đã ẩn giá CTV). Dán thẳng vào Zalo khách nhé.';
    }, 'action p4primary'),
    btn('Lưu báo giá', () => {
      const ro = roomOptions[st.roomIdx] || roomOptions[0];
      const nights = calcNights(st.fromDate, st.toDate);
      const customNum = Number(st.customClientTotal || 0);
      const sellingTotal = customNum > 0 ? Math.round(customNum) : (ro.baseRate > 0 ? (ro.baseRate + st.markupPerNight) * st.rooms * nights : 0);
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
      if (dlg.open) dlg.close();
      onAskSales?.(hotel);
    }, 'action soft')
  );

  body.append(grid, priceBox, previewLabel, actions, statLine);
  recalc();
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
  const name = hotel?.hotelName || 'Khách sạn nghỉ dưỡng';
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
