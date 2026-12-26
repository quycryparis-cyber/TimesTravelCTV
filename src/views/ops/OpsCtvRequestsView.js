/**
 * Times Travel CTV v6.9.4 — OpsCtvRequestsView (src/views/ops/OpsCtvRequestsView.js)
 * Lazy-loaded CTV Requests module (T23-M06 + [6.1]) faithfully implementing approved mockups img_13..img_20:
 *  - 3 KPI summary cards: Can xu ly, Chua tiep nhan, Qua 30 phut
 *  - 4 non-overlapping type tabs: Tat ca, Hoi gia / Booking, Thong tin gap, Gop y & ho tro
 *  - Merged zero-duplicate filter bar: unified search + 1 status dropdown + 1 role-gated assignee dropdown
 *  - Inline quick actions right on each row:
 *      * Unclaimed (all 3 types): "Nhan & phan hoi" (atomic claim; 409 ALREADY_CLAIMED_BY_SALES shows Sales name toast & refreshes)
 *      * Claimed booking_inquiry: "Con phong" | "Het phong" | "Co thay doi" | "Phan hoi" -> opens inline composer in row
 *      * Claimed urgent_support / feedback_support: "Phan hoi ngay" -> opens inline composer in row
 *      * Always "Mo chi tiet >" opening 2-col Desktop / vertical Mobile Detail view
 *  - Yellow "Ghi chu noi bo · CTV khong thay" box + "Them ghi chu +" (never sent to CTV)
 *  - Urgent support & feedback/support NEVER render "Tao booking" and explicitly state "Khong sinh booking."
 *  - 0 Unicode Emoji, 0 External CDN.
 */

import {
  SALES_OFFER_HELP_TEXT_MUC_E,
  LOYALTY_RULES_LINK_LABEL
} from '../../FirestoreCatalog.js';

export const CTV_REQUEST_TYPES = Object.freeze({
  BOOKING_INQUIRY: 'booking_inquiry',
  URGENT_SUPPORT: 'urgent_support',
  FEEDBACK_SUPPORT: 'feedback_support'
});

export const CTV_WEB_ONLY_VOUCHER_HELP_TEXT = SALES_OFFER_HELP_TEXT_MUC_E;

export const CTV_REQUEST_TYPE_LABELS = Object.freeze({
  booking_inquiry: 'Hỏi giá / Booking',
  urgent_support: 'Thông tin gấp',
  feedback_support: 'Góp ý & hỗ trợ'
});

export const CTV_QUICK_REPLY_TEMPLATES = Object.freeze({
  booking_inquiry: Object.freeze([
    Object.freeze({
      key: 'available',
      outcome: 'available',
      label: 'Còn phòng',
      buildText: (req) => {
        const room = req?.roomsSummary || req?.roomName || 'hạng phòng yêu cầu';
        const dates = formatCompactDateRange(req?.checkIn, req?.checkOut);
        return `Dạ, hạng ${room}${dates ? ` ngày ${dates}` : ''} hiện còn phòng. Giá theo báo giá đã gửi, phòng chưa được giữ. Anh/chị xác nhận giúp em để em tiến hành đặt dịch vụ ạ.`;
      }
    }),
    Object.freeze({
      key: 'sold_out',
      outcome: 'sold_out',
      label: 'Hết phòng',
      buildText: (req) => {
        const room = req?.roomsSummary || req?.roomName || 'hạng phòng yêu cầu';
        const dates = formatCompactDateRange(req?.checkIn, req?.checkOut);
        return `Dạ, hạng ${room}${dates ? ` ngày ${dates}` : ''} hiện đã hết quỹ phòng. Em xin phép đề xuất hạng phòng hoặc khách sạn tương đương để anh/chị tham khảo ạ.`;
      }
    }),
    Object.freeze({
      key: 'changed',
      outcome: 'changed',
      label: 'Có thay đổi',
      buildText: (req) => {
        const room = req?.roomsSummary || req?.roomName || 'hạng phòng yêu cầu';
        const dates = formatCompactDateRange(req?.checkIn, req?.checkOut);
        return `Dạ, hạng ${room}${dates ? ` ngày ${dates}` : ''} hiện có điều chỉnh nhỏ về giá/điều kiện nhận phòng. Em gửi thông tin cập nhật mới nhất để anh/chị xác nhận trước khi chốt nhé ạ.`;
      }
    }),
    Object.freeze({
      key: 'waiting_confirm',
      outcome: 'custom',
      label: 'Chờ khách chốt',
      buildText: () => 'Dạ, em đã kiểm tra và gửi thông tin chi tiết. Anh/chị trao đổi với khách rồi nhắn em chốt dịch vụ sớm để giữ quỹ phòng tốt nhất ạ.'
    }),
    Object.freeze({
      key: 'custom',
      outcome: 'custom',
      label: 'Tùy chỉnh',
      buildText: () => ''
    })
  ]),
  urgent_support: Object.freeze([
    Object.freeze({
      key: 'urgent_received',
      outcome: 'custom',
      label: 'Đã tiếp nhận · Đang hỗ trợ',
      buildText: () => 'Dạ, Times đã tiếp nhận thông tin gấp. Em đang kiểm tra với bộ phận phụ trách và sẽ phản hồi ngay khi có thông tin chính xác ạ.'
    }),
    Object.freeze({
      key: 'urgent_need_info',
      outcome: 'custom',
      label: 'Cần thêm thông tin',
      buildText: () => 'Dạ, để hỗ trợ gấp nhanh nhất, anh/chị vui lòng gửi giúp em mã đơn hoặc tên khách đại diện và khung giờ dự kiến đến khách sạn ạ.'
    }),
    Object.freeze({
      key: 'urgent_resolved',
      outcome: 'custom',
      label: 'Đã xử lý',
      buildText: () => 'Dạ, Times đã phối hợp với khách sạn/bộ phận liên quan và hoàn tất hỗ trợ yêu cầu gấp này cho khách rồi ạ.'
    })
  ]),
  feedback_support: Object.freeze([
    Object.freeze({
      key: 'feedback_received',
      outcome: 'custom',
      label: 'Đã tiếp nhận · Chờ cập nhật',
      buildText: () => 'Dạ, Times cảm ơn anh/chị đã gửi yêu cầu. Bộ phận phụ trách đang kiểm tra và sẽ thông báo khi có thông tin mới ạ.'
    }),
    Object.freeze({
      key: 'feedback_thanks',
      outcome: 'custom',
      label: 'Cảm ơn góp ý',
      buildText: () => 'Dạ, Times chân thành cảm ơn góp ý của anh/chị. Đội ngũ đã ghi nhận để cải thiện tốt hơn ạ.'
    }),
    Object.freeze({
      key: 'feedback_checking',
      outcome: 'custom',
      label: 'Đang kiểm tra',
      buildText: () => 'Dạ, Phòng Sản phẩm đang kiểm tra nguồn giá và điều kiện áp dụng, sẽ cập nhật sớm nhất cho anh/chị ạ.'
    }),
    Object.freeze({
      key: 'feedback_updated',
      outcome: 'custom',
      label: 'Đã cập nhật',
      buildText: () => 'Dạ, Times đã hoàn tất cập nhật thông tin lên hệ thống. Anh/chị tải lại trang để xem dữ liệu mới nhất nhé ạ.'
    }),
    Object.freeze({
      key: 'feedback_need_more',
      outcome: 'custom',
      label: 'Cần bổ sung',
      buildText: () => 'Dạ, anh/chị vui lòng bổ sung thêm tên sản phẩm hoặc khoảng thời gian dự kiến để Times hỗ trợ chính xác hơn ạ.'
    })
  ])
});

const STYLE_ID = 'tt-ctv-req-v694-style';

function normalizeFold(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatVndCompact(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  if (n <= 0) return '0đ';
  return `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

function isWebChannelValue(rawChannel, rawSourceChannel) {
  const explicit = String(rawSourceChannel || rawChannel || '').trim().toLowerCase();
  if (!explicit) return true;
  if (explicit === 'web' || explicit === 'ctv_web' || explicit === 'portal_web') return true;
  if (explicit === 'zalo' || explicit === 'outside_web' || explicit === 'offline' || explicit === 'manual') return false;
  return explicit.includes('web') && !explicit.includes('ngoai') && !explicit.includes('ngoài') && !explicit.includes('outside');
}

function formatCompactDateRange(checkIn, checkOut) {
  const a = String(checkIn || '').trim().slice(0, 10);
  const b = String(checkOut || '').trim().slice(0, 10);
  if (!a) return '';
  const pa = a.split('-');
  const pb = b ? b.split('-') : [];
  if (pa.length === 3 && pb.length === 3) {
    if (pa[0] === pb[0] && pa[1] === pb[1]) {
      return `${pa[2]}-${pb[2]}/${pa[1]}/${pa[0]}`;
    }
    return `${pa[2]}/${pa[1]} - ${pb[2]}/${pb[1]}/${pb[0]}`;
  }
  if (pa.length === 3) return `${pa[2]}/${pa[1]}/${pa[0]}`;
  return a;
}

function formatShortTime(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return s.slice(11, 16) || '';
  const dt = new Date(ms + 7 * 3600_000);
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mm = String(dt.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatAgeLabel(req, nowMs = Date.now()) {
  if (req.isOverdue30m) return 'Quá 30 phút';
  if (req.isResolved) return 'Đã hoàn tất';
  if (Array.isArray(req.publicReplies) && req.publicReplies.length > 0) return 'Đã phản hồi';
  const createdMs = Date.parse(String(req.createdAt || ''));
  if (!Number.isFinite(createdMs)) return '';
  const mins = Math.max(1, Math.floor((nowMs - createdMs) / 60_000));
  if (mins < 60) return `${mins} phút`;
  const hrs = Math.floor(mins / 60);
  return hrs < 24 ? `${hrs} giờ` : `${Math.floor(hrs / 24)} ngày`;
}

/**
 * Canonical 3-type classifier guaranteeing every request belongs to EXACTLY ONE bucket
 * (0 double-counting across booking_inquiry / urgent_support / feedback_support).
 */
export function classifyCtvRequestType(raw = {}) {
  const explicit = String(raw.requestType || raw.type || '').trim().toLowerCase();
  if (explicit === 'urgent_support' || explicit === 'urgent') {
    return CTV_REQUEST_TYPES.URGENT_SUPPORT;
  }
  if (explicit === 'feedback_support' || explicit === 'support_feedback') {
    return CTV_REQUEST_TYPES.FEEDBACK_SUPPORT;
  }
  if (explicit === 'booking_inquiry' || explicit === 'quote_booking' || explicit === 'booking_request' || explicit === 'room_inquiry') {
    return CTV_REQUEST_TYPES.BOOKING_INQUIRY;
  }
  const reqCode = String(raw.requestCode || raw.unifiedCode || raw.code || raw.requestId || raw.id || '').trim().toUpperCase();
  const catRaw = String(raw.requestCategory || raw.category || '').trim().toLowerCase();
  const isSupport = raw.isSupportFeedback === true
    || raw.requestKind === 'SUPPORT_FEEDBACK'
    || catRaw === 'support'
    || catRaw === 'support_feedback'
    || /^TT-/i.test(reqCode);
  if (isSupport) {
    const prio = String(raw.priority || raw.urgency || '').trim().toLowerCase();
    const tid = String(raw.typeId || raw.topic || raw.supportType || '').trim().toLowerCase();
    if (prio === 'urgent' || prio === 'high' || /(?:urgent|checkin|emergency|gap)/i.test(tid)) {
      return CTV_REQUEST_TYPES.URGENT_SUPPORT;
    }
    return CTV_REQUEST_TYPES.FEEDBACK_SUPPORT;
  }
  return CTV_REQUEST_TYPES.BOOKING_INQUIRY;
}

export function normalizeCtvRequestItem(raw = {}) {
  const reqId = String(raw.requestId || raw.id || '').trim();
  const reqCode = String(raw.requestCode || raw.unifiedCode || raw.code || '').trim().toUpperCase();
  const legacyId = String(raw.legacyId || raw.legacyRequestId || raw.legacyCode || '').trim();
  const requestType = classifyCtvRequestType(raw);
  const isSupportFeedback = requestType !== CTV_REQUEST_TYPES.BOOKING_INQUIRY;
  const kindRaw = String(raw.requestKind || raw.intent || '').trim().toUpperCase();
  const requestKind = isSupportFeedback
    ? 'SUPPORT_FEEDBACK'
    : (kindRaw === 'ROOM_INQUIRY' ? 'ROOM_INQUIRY' : 'CONFIRM_BOOKING');
  const linkedOrderCode = String(raw.linkedOrderCode || raw.linkedOpsOrderCode || '').trim().toUpperCase();
  const relatedOrderCode = String(raw.relatedOrderCode || raw.orderCode || linkedOrderCode || '').trim().toUpperCase();
  const claimedByEmail = String(raw.claimedByEmail || raw.claimedBySalesEmail || '').trim().toLowerCase();
  const claimedByName = String(raw.claimedByName || raw.claimedBySalesName || '').trim();
  const assignedOwnerEmail = String(raw.assignedOwnerEmail || raw.ownerEmail || '').trim().toLowerCase();
  const assignedSalesEmail = String(raw.assignedSalesEmail || raw.salesEmail || assignedOwnerEmail || '').trim().toLowerCase();
  const assignedSalesName = String(raw.assignedSalesName || raw.ownerLabel || '').trim();
  const supportStatus = String(raw.supportStatus || raw.ticketStatus || '').trim().toLowerCase();
  const statusText = String(
    raw.statusLabel
    || raw.status
    || (isSupportFeedback ? 'Mới nhận' : (requestKind === 'ROOM_INQUIRY' ? 'Chờ kiểm phòng' : 'Mới nhận'))
  ).trim();
  const createdAt = String(raw.createdAt || '').trim();
  const isResolved = Boolean(
    raw.isResolved === true
    || raw.markedDone === true
    || supportStatus === 'resolved'
    || /hoàn tất|hoàn thành|đã xử lý|resolved|done|closed/i.test(statusText)
  );
  const isClaimed = Boolean(claimedByEmail || linkedOrderCode || isResolved);
  const isUnassigned = Boolean(!claimedByEmail && !assignedSalesEmail && !assignedOwnerEmail && !raw.ownerTeam);
  const explicitOverdue = raw.isOverdue30m !== undefined
    ? Boolean(raw.isOverdue30m)
    : (raw.overdue30m !== undefined ? Boolean(raw.overdue30m) : null);
  let isOverdue30m = explicitOverdue !== null
    ? explicitOverdue
    : Boolean(raw.slaOverdue === true || Number(raw.overdueMinutes) >= 30);
  if (explicitOverdue === null && !isOverdue30m && createdAt && !linkedOrderCode && !claimedByEmail && !isResolved) {
    const createdMs = Date.parse(createdAt);
    if (Number.isFinite(createdMs) && (Date.now() - createdMs) >= 30 * 60_000) {
      isOverdue30m = true;
    }
  }
  const roomsCount = Math.max(1, Number(raw.roomsCount || raw.rooms || 1) || 1);
  const adults = Math.max(0, Number(raw.adults ?? 0) || 0);
  const children = Math.max(0, Number(raw.children ?? 0) || 0);
  const paxSummary = String(raw.paxSummary || '').trim() || (
    adults > 0 ? `${adults} NL${children > 0 ? ` · ${children} TE` : ''}` : ''
  );

  const rawChannel = String(raw.channel || raw.sourceChannel || 'Web').trim();
  const isWebChannel = isWebChannelValue(raw.channel, raw.sourceChannel);
  const appliedVoucherCode = String(
    raw.appliedVoucherCode || raw.ctvAppliedVoucherCode || raw.voucherCode || ''
  ).trim().toUpperCase();
  const appliedVoucherTitle = String(raw.appliedVoucherTitle || raw.voucherTitle || '').trim();
  const appliedVoucherValueVnd = Math.max(
    0,
    Math.round(Number(raw.appliedVoucherValueVnd ?? raw.voucherDiscountVnd ?? 0) || 0)
  );
  const appliedVoucherSourceType = String(
    raw.appliedVoucherSourceType || raw.voucherSourceType || ''
  ).trim().toUpperCase();
  const directRedeemPoints = Math.max(0, Math.round(Number(raw.directRedeemPoints || 0) || 0));
  const directRedeemValueVnd = Math.max(
    0,
    Math.round(Number(raw.directRedeemValueVnd ?? (directRedeemPoints * 1000)) || 0)
  );

  return {
    ...raw,
    requestId: reqId,
    requestCode: reqCode || reqId,
    legacyId,
    codeKind: isSupportFeedback ? 'TT' : 'YC',
    requestType,
    isSupportFeedback,
    requestCategory: isSupportFeedback ? 'SUPPORT' : 'BOOKING',
    requestKind,
    priority: String(raw.priority || (requestType === CTV_REQUEST_TYPES.URGENT_SUPPORT ? 'urgent' : 'normal')).trim().toLowerCase(),
    channel: rawChannel,
    isWebChannel,
    appliedVoucherCode,
    appliedVoucherTitle,
    appliedVoucherValueVnd,
    appliedVoucherSourceType,
    directRedeemPoints,
    directRedeemValueVnd,
    status: statusText,
    supportStatus,
    isResolved,
    isClaimed,
    isUnassigned,
    isActionable: !isResolved && !linkedOrderCode,
    isOverdue30m,
    supportTypeLabel: String(raw.supportTypeLabel || raw.typeLabel || raw.topicLabel || raw.subject || raw.title || '').trim(),
    ownerTeam: String(raw.ownerTeam || '').trim(),
    ownerLabel: String(raw.ownerLabel || '').trim(),
    assignedOwnerEmail,
    assignedSalesEmail,
    assignedSalesName,
    claimedByEmail,
    claimedBySalesEmail: claimedByEmail,
    claimedByName,
    claimedBySalesName: claimedByName,
    claimedAt: String(raw.claimedAt || '').trim(),
    slaMinutes: Number(raw.slaMinutes) || 0,
    slaDueAt: String(raw.slaDueAt || '').trim(),
    publicReplies: Array.isArray(raw.publicReplies) ? raw.publicReplies : [],
    internalNotes: Array.isArray(raw.internalNotes) ? raw.internalNotes : [],
    quoteCode: String(raw.quoteCode || raw.sourceQuoteCode || '').trim().toUpperCase(),
    linkedOrderCode,
    linkedOpsOrderCode: linkedOrderCode,
    relatedOrderCode,
    hotelName: String(
      raw.title
      || raw.hotelName
      || raw.productName
      || raw.serviceName
      || raw.subject
      || (isSupportFeedback ? 'Góp ý & hỗ trợ' : 'Yêu cầu dịch vụ')
    ).trim(),
    guestRepName: String(raw.guestRepName || raw.guestName || raw.customerName || '').trim(),
    ctvName: String(raw.ctvName || raw.senderName || raw.userName || '').trim(),
    ctvProfileCode: String(raw.ctvProfileCode || raw.profileCode || '').trim(),
    checkIn: String(raw.checkIn || raw.fromDate || '').slice(0, 10),
    checkOut: String(raw.checkOut || raw.toDate || '').slice(0, 10),
    roomsCount,
    adults,
    children,
    roomsSummary: String(raw.roomsSummary || raw.roomSummary || raw.roomName || '').trim(),
    paxSummary,
    note: String(raw.note || raw.notes || raw.message || raw.summary || raw.content || raw.customerNote || '').trim(),
    availabilityOutcome: String(raw.availabilityOutcome || '').trim().toLowerCase(),
    inquiryResult: String(raw.inquiryResult || '').trim().toUpperCase(),
    inquiryResponseNote: String(raw.inquiryResponseNote || raw.responseNote || '').trim(),
    createdAt
  };
}

/**
 * Computes exact non-overlapping type counts & KPI counts.
 * Invariant: booking_inquiry + urgent_support + feedback_support === all.
 */
export function computeCtvRequestTypeCounts(items = [], serverCounts = null) {
  const list = Array.isArray(items) ? items : [];
  let bookingCount = 0;
  let urgentCount = 0;
  let feedbackCount = 0;
  let actionableLocal = 0;
  let unassignedLocal = 0;
  let overdueLocal = 0;

  for (const raw of list) {
    const item = raw?.requestType ? raw : normalizeCtvRequestItem(raw);
    if (item.requestType === CTV_REQUEST_TYPES.URGENT_SUPPORT) urgentCount += 1;
    else if (item.requestType === CTV_REQUEST_TYPES.FEEDBACK_SUPPORT) feedbackCount += 1;
    else bookingCount += 1;

    if (item.isActionable) actionableLocal += 1;
    if (item.isActionable && !item.isClaimed && !item.assignedSalesEmail) unassignedLocal += 1;
    if (item.isOverdue30m) overdueLocal += 1;
  }

  const all = bookingCount + urgentCount + feedbackCount;
  const sc = serverCounts && typeof serverCounts === 'object' ? serverCounts : null;
  return {
    all,
    booking_inquiry: bookingCount,
    urgent_support: urgentCount,
    feedback_support: feedbackCount,
    actionableCount: Number.isFinite(Number(sc?.actionableCount)) ? Math.max(0, Number(sc.actionableCount)) : actionableLocal,
    unassignedCount: Number.isFinite(Number(sc?.unassignedCount)) ? Math.max(0, Number(sc.unassignedCount)) : unassignedLocal,
    overdue30mCount: Number.isFinite(Number(sc?.overdue30mCount)) ? Math.max(0, Number(sc.overdue30mCount)) : overdueLocal,
    totalCount: Number.isFinite(Number(sc?.totalCount)) ? Math.max(0, Number(sc.totalCount)) : all
  };
}

function getAssigneeDisplay(req) {
  if (req.claimedByName) return req.claimedByName;
  if (req.assignedSalesName) return req.assignedSalesName;
  if (req.ownerLabel) return req.ownerLabel;
  if (req.ownerTeam === 'product') return 'Phòng Sản phẩm';
  if (req.claimedByEmail) return req.claimedByEmail;
  if (req.assignedSalesEmail) return req.assignedSalesEmail;
  return 'Chưa phân công';
}

function getStatusPillMeta(req) {
  const st = String(req.status || '').trim();
  if (req.isResolved || /hoàn tất|hoàn thành|đã xử lý|resolved|done/i.test(st)) {
    return { label: 'Hoàn tất', cls: 'is-done' };
  }
  if (/chờ khách chốt|chờ ctv/i.test(st) || req.availabilityOutcome === 'available' || req.inquiryResult === 'CON_PHONG') {
    return { label: 'Chờ khách chốt', cls: 'is-waiting' };
  }
  if (!req.isClaimed && !req.claimedByEmail && (!req.assignedSalesEmail || /mới nhận|new|chưa tiếp nhận|chờ kiểm phòng/i.test(st))) {
    return {
      label: 'Chưa tiếp nhận',
      cls: req.requestType === CTV_REQUEST_TYPES.URGENT_SUPPORT ? 'is-urgent-new' : 'is-unclaimed'
    };
  }
  return { label: st && !/^NEW$/i.test(st) ? st : 'Đang xử lý', cls: 'is-progress' };
}

function getTypePillMeta(type) {
  if (type === CTV_REQUEST_TYPES.URGENT_SUPPORT) {
    return { label: CTV_REQUEST_TYPE_LABELS.urgent_support, cls: 'is-urgent' };
  }
  if (type === CTV_REQUEST_TYPES.FEEDBACK_SUPPORT) {
    return { label: CTV_REQUEST_TYPE_LABELS.feedback_support, cls: 'is-feedback' };
  }
  return { label: CTV_REQUEST_TYPE_LABELS.booking_inquiry, cls: 'is-booking' };
}

function ensureCtvRequestsStyles(doc) {
  if (!doc || !doc.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.tt-ctvr-root { display: flex; flex-direction: column; gap: 14px; color: #111827; font-family: 'Be Vietnam Pro', system-ui, -apple-system, sans-serif; }
.tt-ctvr-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.tt-ctvr-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.tt-ctvr-kpi { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 16px; background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 14px; cursor: pointer; text-align: left; transition: border-color .15s, box-shadow .15s; color: #111827; }
.tt-ctvr-kpi:hover { border-color: #CBD5E1; box-shadow: 0 2px 8px rgba(15,23,42,.04); }
.tt-ctvr-kpi.is-active, .tt-ctvr-kpi.tt-ol-btn-primary { background: #FFFFFF; color: #111827; border-color: #9F1239; box-shadow: 0 0 0 1px rgba(159,18,57,.18); }
.tt-ctvr-kpi-copy { display: flex; flex-direction: column; gap: 3px; }
.tt-ctvr-kpi-title { font-size: 13px; font-weight: 700; color: #374151; }
.tt-ctvr-kpi-sub { font-size: 12px; color: #6B7280; }
.tt-ctvr-kpi-val { font-size: 26px; font-weight: 800; line-height: 1; color: #111827; }
.tt-ctvr-kpi.is-overdue .tt-ctvr-kpi-val { color: #B91C1C; }
.tt-ctvr-surface { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 16px; overflow: hidden; }
.tt-ctvr-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 16px; border-bottom: 1px solid #E5E7EB; background: #FFFFFF; }
.tt-ctvr-tab { position: relative; padding: 13px 12px; background: transparent; border: 0; border-bottom: 2px solid transparent; font-size: 13.5px; font-weight: 600; color: #4B5563; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.tt-ctvr-tab:hover { color: #111827; }
.tt-ctvr-tab.is-active { color: #9F1239; border-bottom-color: #9F1239; font-weight: 700; }
.tt-ctvr-tab-count { font-size: 12px; font-weight: 700; opacity: 0.85; }
.tt-ctvr-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid #F1F5F9; background: #FFFFFF; }
.tt-ctvr-search { flex: 1 1 240px; min-width: 180px; height: 38px; padding: 0 12px; border: 1px solid #E5E7EB; border-radius: 10px; font-size: 13.5px; color: #111827; background: #FFFFFF; }
.tt-ctvr-select { height: 38px; padding: 0 28px 0 12px; border: 1px solid #E5E7EB; border-radius: 10px; font-size: 13.5px; font-weight: 600; color: #1F2937; background: #FFFFFF; cursor: pointer; }
.tt-ctvr-head-row { display: grid; grid-template-columns: 160px minmax(0, 1fr) 140px 140px 104px; gap: 12px; padding: 10px 16px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #6B7280; border-bottom: 1px solid #F1F5F9; background: #FAFAFB; }
.tt-ctvr-list { display: flex; flex-direction: column; }
.tt-ctvr-row { display: grid; grid-template-columns: 160px minmax(0, 1fr) 140px 140px 104px; gap: 12px; align-items: start; padding: 14px 16px; border-bottom: 1px solid #F1F5F9; background: #FFFFFF; }
.tt-ctvr-row:last-child { border-bottom: 0; }
.tt-ctvr-col-code { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.tt-ctvr-type-pill { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; line-height: 1.3; }
.tt-ctvr-type-pill.is-booking { background: #EFF6FF; color: #1D4ED8; }
.tt-ctvr-type-pill.is-urgent { background: #FEF2F2; color: #B91C1C; }
.tt-ctvr-type-pill.is-feedback { background: #F3E8FF; color: #6B21A8; }
.tt-ctvr-code-text { font-size: 13px; font-weight: 800; color: #9F1239; letter-spacing: 0.01em; }
.tt-ctvr-col-main { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.tt-ctvr-row-title { margin: 0; font-size: 14.5px; font-weight: 700; color: #111827; line-height: 1.35; }
.tt-ctvr-row-sub { font-size: 13px; color: #6B7280; line-height: 1.4; }
.tt-ctvr-quick-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
.tt-ctvr-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 34px; padding: 6px 13px; border-radius: 10px; border: 1px solid #E5E7EB; background: #FFFFFF; color: #1F2937; font-size: 13px; font-weight: 600; cursor: pointer; transition: background .12s, border-color .12s; }
.tt-ctvr-btn:hover:not(:disabled) { background: #F9FAFB; border-color: #CBD5E1; }
.tt-ctvr-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.tt-ctvr-btn-primary { background: #9F1239; border-color: #9F1239; color: #FFFFFF; }
.tt-ctvr-btn-primary:hover:not(:disabled) { background: #881337; border-color: #881337; }
.tt-ctvr-btn-soft { background: #FFF1F2; border-color: #FECDD3; color: #9F1239; }
.tt-ctvr-btn-link { background: transparent; border: 0; padding: 4px 2px; color: #9F1239; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.tt-ctvr-col-owner { font-size: 13.5px; font-weight: 700; color: #1F2937; padding-top: 2px; }
.tt-ctvr-col-status { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
.tt-ctvr-status-pill { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.tt-ctvr-status-pill.is-unclaimed { background: #FEF3C7; color: #92400E; }
.tt-ctvr-status-pill.is-urgent-new { background: #FEE2E2; color: #B91C1C; }
.tt-ctvr-status-pill.is-waiting { background: #DCFCE7; color: #166534; }
.tt-ctvr-status-pill.is-progress { background: #E0F2FE; color: #075985; }
.tt-ctvr-status-pill.is-done { background: #F3F4F6; color: #374151; }
.tt-ctvr-age { font-size: 12px; color: #6B7280; }
.tt-ctvr-age.is-overdue { color: #B91C1C; font-weight: 700; }
.tt-ctvr-col-detail { display: flex; justify-content: flex-end; align-items: flex-start; padding-top: 2px; }
.tt-ctvr-inline-composer { margin-top: 8px; padding: 12px; border: 1px solid #E5E7EB; border-radius: 12px; background: #F9FAFB; display: flex; flex-direction: column; gap: 10px; }
.tt-ctvr-textarea { width: 100%; min-height: 76px; padding: 10px 12px; border: 1px solid #D1D5DB; border-radius: 10px; font-size: 13.5px; line-height: 1.5; color: #111827; background: #FFFFFF; resize: vertical; box-sizing: border-box; font-family: inherit; }
.tt-ctvr-internal-box { padding: 12px 14px; background: #FEF9E7; border: 1px solid #F6E09E; border-radius: 12px; display: flex; flex-direction: column; gap: 8px; }
.tt-ctvr-internal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.tt-ctvr-internal-title { font-size: 13px; font-weight: 700; color: #92400E; }
.tt-ctvr-internal-list { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #4B5563; }
.tt-ctvr-foot { display: flex; align-items: center; justify-content: space-between; padding: 11px 16px; border-top: 1px solid #F1F5F9; font-size: 12.5px; color: #6B7280; background: #FAFAFB; }
.tt-ctvr-detail-wrap { display: flex; flex-direction: column; gap: 14px; }
.tt-ctvr-detail-header { display: flex; flex-direction: column; gap: 6px; }
.tt-ctvr-detail-eyebrow { font-size: 13px; font-weight: 700; color: #9F1239; }
.tt-ctvr-detail-title { margin: 0; font-size: 24px; font-weight: 800; color: #111827; }
.tt-ctvr-detail-grid { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: start; }
.tt-ctvr-detail-main, .tt-ctvr-detail-side { display: flex; flex-direction: column; gap: 14px; }
.tt-ctvr-panel { background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 16px; padding: 18px; display: flex; flex-direction: column; gap: 14px; }
.tt-ctvr-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.tt-ctvr-panel-title { margin: 0; font-size: 16px; font-weight: 800; color: #111827; }
.tt-ctvr-info-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 16px; }
.tt-ctvr-info-cell { display: flex; flex-direction: column; gap: 3px; }
.tt-ctvr-info-lbl { font-size: 12px; color: #6B7280; }
.tt-ctvr-info-val { font-size: 14px; font-weight: 700; color: #111827; }
.tt-ctvr-note-callout { padding: 12px 14px; background: #F8FAFC; border: 1px solid #E5E7EB; border-radius: 10px; display: flex; flex-direction: column; gap: 4px; }
.tt-ctvr-note-callout-lbl { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; color: #6B7280; text-transform: uppercase; }
.tt-ctvr-chat { display: flex; flex-direction: column; gap: 10px; }
.tt-ctvr-bubble { max-width: 88%; padding: 10px 14px; border-radius: 12px; font-size: 13.5px; line-height: 1.5; }
.tt-ctvr-bubble.is-ctv { align-self: flex-start; background: #F3F4F6; color: #111827; }
.tt-ctvr-bubble.is-staff { align-self: flex-end; background: #ECFDF5; color: #064E3B; border: 1px solid #D1FAE5; }
.tt-ctvr-bubble-head { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; font-weight: 700; margin-bottom: 4px; }
.tt-ctvr-timeline { display: flex; flex-direction: column; gap: 10px; padding-left: 4px; }
.tt-ctvr-tl-item { display: flex; align-items: center; gap: 10px; font-size: 13.5px; color: #4B5563; }
.tt-ctvr-tl-dot { width: 8px; height: 8px; border-radius: 50%; background: #94A3B8; flex-shrink: 0; }
.tt-ctvr-tl-item.is-current .tt-ctvr-tl-dot { background: #9F1239; }
.tt-ctvr-tl-item.is-current { color: #111827; font-weight: 700; }
.tt-ctvr-helper { font-size: 12.5px; color: #6B7280; line-height: 1.45; }
.tt-ctvr-voucher-ro-wrap { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.tt-ctvr-voucher-ro { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 4px 10px; border-radius: 999px; background: #ECFDF5; border: 1px solid #A7F3D0; color: #065F46; font-size: 12px; font-weight: 700; width: fit-content; }
.tt-ctvr-voucher-ro.is-outside { background: #F3F4F6; border-color: #E5E7EB; color: #4B5563; font-weight: 600; }
.tt-ctvr-help-btn { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 999px; border: 1px solid #94A3B8; background: #FFFFFF; color: #1E293B; font-size: 11px; font-weight: 800; cursor: pointer; padding: 0; line-height: 1; }
.tt-ctvr-help-pop { padding: 8px 10px; border-radius: 8px; border: 1px solid #CBD5E1; background: #FFFDF9; color: #334155; font-size: 12px; line-height: 1.45; max-width: 420px; }
.tt-ctvr-help-pop[hidden] { display: none; }
.tt-ctvr-empty { padding: 28px 18px; text-align: center; color: #6B7280; }
@media (max-width: 860px) {
  .tt-ctvr-kpis { gap: 8px; }
  .tt-ctvr-kpi { flex-direction: column; align-items: flex-start; padding: 10px 12px; }
  .tt-ctvr-kpi-sub { display: none; }
  .tt-ctvr-head-row { display: none; }
  .tt-ctvr-row { grid-template-columns: 1fr; gap: 8px; }
  .tt-ctvr-col-detail { justify-content: flex-start; }
  .tt-ctvr-detail-grid { grid-template-columns: 1fr; }
  .tt-ctvr-info-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
  doc.head.appendChild(style);
}

/**
 * Mounts the v6.9.4 CTV Requests List + Detail workspace inside `hostEl`.
 * Works both standalone (direct tests/routes) and delegated from OpsOrderListView.js.
 */
export function renderOpsCtvRequestsView(hostEl, options = {}) {
  const doc = options.doc || hostEl?.ownerDocument || document;
  ensureCtvRequestsStyles(doc);

  let destroyed = false;
  const busyReqIds = new Set();
  const replyingReqIds = new Set();
  const convertingReqIds = new Set();

  let props = {
    client: options.client || null,
    actor: options.actor || {},
    roleFlags: options.roleFlags || {},
    staffList: Array.isArray(options.staffList) ? options.staffList : [],
    requests: Array.isArray(options.requests) ? options.requests.map(normalizeCtvRequestItem) : [],
    counts: options.counts || null,
    loading: Boolean(options.loading),
    error: String(options.error || ''),
    statusFilter: String(options.statusFilter || 'actionable'),
    typeFilter: String(options.typeFilter || 'all'),
    assigneeFilter: String(options.assigneeFilter || 'all'),
    searchQuery: String(options.searchQuery || ''),
    nowMs: Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now(),
    onToast: options.onToast || (() => {}),
    onOpenOrderDetail: options.onOpenOrderDetail || null,
    onOpenEmailPreview: options.onOpenEmailPreview || null,
    onCtvRequestConverted: options.onCtvRequestConverted || null,
    onReload: options.onReload || null,
    onSyncCounts: options.onSyncCounts || null,
    onSearchChange: options.onSearchChange || null,
    onStatusFilterChange: options.onStatusFilterChange || null,
    onCategoryFilterChange: options.onCategoryFilterChange || null
  };

  let viewMode = options.initialRequestId ? 'detail' : 'list';
  let activeDetailId = String(options.initialRequestId || '').trim();
  let openInlineId = '';
  let inlineDraftOutcome = '';
  let inlineDraftPublic = '';
  let inlineDraftInternal = '';
  let inlineDraftMarkDone = false;
  let inlineErrorMsg = '';
  let detailShowAddInternal = false;
  let detailSelectedTemplateKey = '';
  let detailDraftPublic = '';
  let detailDraftInternal = '';

  function isSalesOnlyActor() {
    if (props.roleFlags?.isSalesOnly === true) return true;
    const a = props.actor || {};
    if (a.isSuperAdmin || a.isManager || a.isFounderViewer || a.isOperator || a.canViewAllBranches) return false;
    return Boolean(a.isSales || String(a.staffRole || a.role || '').toLowerCase() === 'sales');
  }

  function isReadOnly() {
    return Boolean(props.roleFlags?.isPersonaReadOnly || props.actor?.isPersonaReadOnly);
  }

  function canSalesAccessLinkedOrder(req) {
    if (!isSalesOnlyActor()) return true;
    const myEmail = String(props.actor?.email || '').trim().toLowerCase();
    if (!myEmail) return false;
    const owner = String(req?.claimedByEmail || req?.assignedSalesEmail || '').trim().toLowerCase();
    return Boolean(owner && owner === myEmail);
  }

  const root = el(doc, 'div', 'tt-ctvr-root');
  root.setAttribute('data-ops-ctv-requests-view', 'v6.9.4');
  hostEl.innerHTML = '';
  hostEl.appendChild(root);

  // Persistent list shell (so searchInput never loses focus or DOM identity while typing!)
  const listShell = el(doc, 'div', 'tt-ctvr-list-shell');
  const kpiWrap = el(doc, 'div', 'tt-ctvr-kpis');
  kpiWrap.setAttribute('data-ctv-kpi-grid', '1');

  const surface = el(doc, 'div', 'tt-ctvr-surface');
  const tabsWrap = el(doc, 'div', 'tt-ctvr-tabs');
  tabsWrap.setAttribute('role', 'tablist');
  tabsWrap.setAttribute('data-ctv-type-tabs', '1');

  const filterBar = el(doc, 'div', 'tt-ctvr-filters');
  filterBar.setAttribute('data-ctv-filter-bar', '1');

  const searchInp = doc.createElement('input');
  searchInp.type = 'search';
  searchInp.className = 'tt-ctvr-search';
  searchInp.setAttribute('data-ctv-unified-search', '1');
  searchInp.placeholder = 'Tìm mã, tên CTV, khách sạn...';
  searchInp.setAttribute('aria-label', 'Tìm mã YC000001, TT-XXXXXX, tên CTV hoặc khách sạn');
  searchInp.value = props.searchQuery;
  searchInp.addEventListener('input', () => {
    props.searchQuery = searchInp.value;
    props.onSearchChange?.(props.searchQuery);
    renderListContentOnly();
  });

  const statusSel = doc.createElement('select');
  statusSel.className = 'tt-ctvr-select';
  statusSel.setAttribute('data-ctv-status-select', '1');
  statusSel.setAttribute('aria-label', 'Lọc theo trạng thái');
  for (const opt of [
    { value: 'actionable', label: 'Cần xử lý' },
    { value: 'unassigned', label: 'Chưa tiếp nhận' },
    { value: 'overdue_30m', label: 'Quá 30 phút' },
    { value: 'in_progress', label: 'Đang xử lý' },
    { value: 'waiting_confirm', label: 'Chờ khách chốt' },
    { value: 'done', label: 'Hoàn tất' },
    { value: 'all', label: 'Tất cả trạng thái' }
  ]) {
    const o = doc.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    statusSel.appendChild(o);
  }
  statusSel.value = props.statusFilter || 'actionable';
  statusSel.addEventListener('change', () => {
    props.statusFilter = statusSel.value;
    props.onStatusFilterChange?.(props.statusFilter);
    renderKpisAndControls();
    renderListContentOnly();
    if (typeof props.onReload === 'function') {
      props.onReload({ statusFilter: props.statusFilter });
    }
  });

  const assigneeSel = doc.createElement('select');
  assigneeSel.className = 'tt-ctvr-select';
  assigneeSel.setAttribute('data-ctv-assignee-select', '1');
  assigneeSel.setAttribute('aria-label', 'Lọc theo người phụ trách');
  assigneeSel.addEventListener('change', () => {
    props.assigneeFilter = assigneeSel.value || 'all';
    renderListContentOnly();
  });

  filterBar.append(searchInp, statusSel, assigneeSel);

  const headRow = el(doc, 'div', 'tt-ctvr-head-row');
  headRow.append(
    el(doc, 'span', '', 'LOẠI / MÃ YÊU CẦU'),
    el(doc, 'span', '', 'NỘI DUNG'),
    el(doc, 'span', '', 'PHỤ TRÁCH'),
    el(doc, 'span', '', 'TRẠNG THÁI'),
    el(doc, 'span', '', '')
  );

  const listBody = el(doc, 'div', 'tt-ctvr-list');
  listBody.setAttribute('data-ctv-requests-list', 'true');

  const footBar = el(doc, 'div', 'tt-ctvr-foot');
  surface.append(tabsWrap, filterBar, headRow, listBody, footBar);
  listShell.append(kpiWrap, surface);

  const detailShell = el(doc, 'div', 'tt-ctvr-detail-wrap');
  detailShell.hidden = true;

  root.append(listShell, detailShell);

  async function reloadAfterMutation() {
    if (typeof props.onReload === 'function') {
      await props.onReload({ silent: true });
      return;
    }
    if (props.client && typeof props.client.listUnifiedCtvRequests === 'function') {
      try {
        const res = await props.client.listUnifiedCtvRequests({
          statusFilter: props.statusFilter,
          search: props.searchQuery,
          limit: 200
        });
        if (destroyed) return;
        const rawArr = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.requests) ? res.requests : []);
        props.requests = rawArr.map(normalizeCtvRequestItem);
        props.counts = res?.counts || null;
        props.onSyncCounts?.(res, props.requests);
      } catch (_) {}
    }
  }

  async function handleAtomicClaim(req, { openComposer = true } = {}) {
    if (!req?.requestId || !props.client || isReadOnly() || busyReqIds.has(req.requestId)) return;
    const useClaimUnified = typeof props.client.claimCtvRequest === 'function';
    const useClaimSupport = req.isSupportFeedback && typeof props.client.claimSupportTicket === 'function';
    if (!useClaimUnified && !useClaimSupport) return;

    busyReqIds.add(req.requestId);
    renderCurrentMode();
    try {
      const res = useClaimUnified
        ? await props.client.claimCtvRequest({ requestId: req.requestId, claimOnly: true })
        : await props.client.claimSupportTicket(req.requestId, {});
      if (destroyed) return;
      const claimerEmail = String(
        res?.claimedByEmail || res?.claimedBySalesEmail || res?.assignedSalesEmail || props.actor?.email || ''
      ).trim().toLowerCase();
      const claimerName = String(
        res?.claimedByName || res?.assignedSalesName || props.actor?.name || claimerEmail
      ).trim();
      req.claimedByEmail = claimerEmail;
      req.claimedBySalesEmail = claimerEmail;
      req.claimedByName = claimerName;
      req.claimedBySalesName = claimerName;
      req.assignedSalesEmail = claimerEmail;
      req.assignedSalesName = claimerName;
      req.isClaimed = true;
      req.isUnassigned = false;
      req.isOverdue30m = false;
      req.status = String(res?.statusLabel || res?.status || 'Đang xử lý').trim();
      if (openComposer && viewMode === 'list') {
        openInlineComposerFor(req, req.requestType === CTV_REQUEST_TYPES.BOOKING_INQUIRY ? 'custom' : 'default');
      }
      busyReqIds.delete(req.requestId);
      renderCurrentMode();
      props.onToast?.(`Đã tiếp nhận yêu cầu ${req.requestCode || req.requestId}.`, 'success');
      await reloadAfterMutation();
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.error || '');
      if (err?.status === 409 || errCode === 'ALREADY_CLAIMED_BY_SALES') {
        const byName = String(
          err?.payload?.claimedByName
          || err?.payload?.claimedByEmail
          || err?.payload?.claimedBySalesEmail
          || 'Sales khác'
        ).trim();
        const byEmail = String(
          err?.payload?.claimedByEmail
          || err?.payload?.claimedBySalesEmail
          || ''
        ).trim().toLowerCase();
        req.claimedByName = byName;
        req.claimedBySalesName = byName;
        if (byEmail) {
          req.claimedByEmail = byEmail;
          req.claimedBySalesEmail = byEmail;
          req.assignedSalesEmail = byEmail;
          req.assignedSalesName = byName;
        }
        req.isClaimed = true;
        req.isUnassigned = false;
        props.onToast?.(
          err?.payload?.message || `Yêu cầu đã được ${byName} tiếp nhận.`,
          'warn'
        );
        await reloadAfterMutation();
      } else {
        props.onToast?.(err?.message || 'Không thể tiếp nhận yêu cầu CTV.', 'error');
      }
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCurrentMode();
    }
  }

  async function handleSendReply(req, { publicReply = '', internalNote = '', markDone = false, availabilityOutcome = '', replyTemplateKey = '' } = {}) {
    if (!req?.requestId || !props.client || isReadOnly() || replyingReqIds.has(req.requestId)) return false;
    const pub = String(publicReply || '').trim();
    const priv = String(internalNote || '').trim();
    if (!pub && !priv && !markDone) {
      inlineErrorMsg = 'Vui lòng nhập Phản hồi gửi CTV hoặc Ghi chú nội bộ (hoặc chọn Đánh dấu hoàn tất).';
      renderCurrentMode();
      return false;
    }

    replyingReqIds.add(req.requestId);
    inlineErrorMsg = '';
    renderCurrentMode();
    try {
      let res = null;
      if (typeof props.client.respondCtvRequest === 'function') {
        const payload = {
          requestId: req.requestId,
          publicReply: pub,
          internalNote: priv,
          markDone: Boolean(markDone)
        };
        if (availabilityOutcome && availabilityOutcome !== 'custom') {
          payload.availabilityOutcome = availabilityOutcome;
        }
        if (replyTemplateKey) {
          payload.replyTemplateKey = replyTemplateKey;
        }
        res = await props.client.respondCtvRequest(payload);
      } else if (req.isSupportFeedback && typeof props.client.respondSupportTicket === 'function') {
        res = await props.client.respondSupportTicket(req.requestId, { publicReply: pub, replyText: pub, internalNote: priv });
        if (markDone && typeof props.client.resolveSupportTicket === 'function') {
          await props.client.resolveSupportTicket(req.requestId, { note: priv || pub });
        }
      } else if (availabilityOutcome && typeof props.client.respondCtvInquiry === 'function') {
        const codeMap = { available: 'CON_PHONG', sold_out: 'HET_PHONG', changed: 'CO_THAY_DOI' };
        res = await props.client.respondCtvInquiry(req.requestId, {
          result: codeMap[availabilityOutcome] || 'CON_PHONG',
          note: pub || priv
        });
      } else {
        throw new Error('Chưa kết nối API phản hồi yêu cầu CTV.');
      }
      if (destroyed) return false;
      const nowIso = new Date().toISOString();
      if (pub) {
        req.publicReplies = [...(req.publicReplies || []), {
          body: pub,
          text: pub,
          authorName: props.actor?.name || props.actor?.email || 'Sales',
          createdAt: nowIso
        }];
      }
      if (priv) {
        req.internalNotes = [...(req.internalNotes || []), {
          body: priv,
          text: priv,
          authorName: props.actor?.name || props.actor?.email || 'Sales',
          createdAt: nowIso
        }];
      }
      if (availabilityOutcome) req.availabilityOutcome = availabilityOutcome;
      if (markDone) {
        req.isResolved = true;
        req.isActionable = false;
      }
      req.status = String(res?.status || (markDone ? 'Hoàn tất' : (availabilityOutcome === 'available' ? 'Chờ khách chốt' : 'Đã phản hồi'))).trim();
      openInlineId = '';
      inlineDraftPublic = '';
      inlineDraftInternal = '';
      inlineDraftMarkDone = false;
      inlineDraftOutcome = '';
      replyingReqIds.delete(req.requestId);
      renderCurrentMode();
      props.onToast?.(
        pub
          ? `Đã gửi phản hồi tới CTV cho ${req.requestCode || req.requestId}.`
          : (markDone ? `Đã hoàn tất yêu cầu ${req.requestCode || req.requestId}.` : `Đã lưu ghi chú nội bộ cho ${req.requestCode || req.requestId}.`),
        'success'
      );
      await reloadAfterMutation();
      return true;
    } catch (err) {
      if (!destroyed) {
        inlineErrorMsg = err?.message || 'Không thể gửi phản hồi yêu cầu CTV.';
        props.onToast?.(inlineErrorMsg, 'error');
      }
      return false;
    } finally {
      replyingReqIds.delete(req.requestId);
      if (!destroyed) renderCurrentMode();
    }
  }

  async function handleConvertToBooking(req) {
    if (!req?.requestId || !props.client || isReadOnly()) return;
    if (req.requestType !== CTV_REQUEST_TYPES.BOOKING_INQUIRY) {
      props.onToast?.('Yêu cầu Thông tin gấp / Góp ý & hỗ trợ không sinh Booking.', 'warn');
      return;
    }
    if (req.linkedOrderCode || convertingReqIds.has(req.requestId) || busyReqIds.has(req.requestId)) return;
    const useNew = typeof props.client.convertCtvRequestToBooking === 'function';
    const useOld = typeof props.client.convertCtvRequest === 'function';
    if (!useNew && !useOld) {
      props.onToast?.('Chưa kết nối API Tạo booking từ yêu cầu CTV.', 'error');
      return;
    }
    convertingReqIds.add(req.requestId);
    renderCurrentMode();
    try {
      const res = useNew
        ? await props.client.convertCtvRequestToBooking({ requestId: req.requestId })
        : await props.client.convertCtvRequest(req.requestId, {});
      if (destroyed) return;
      const orderCode = String(res?.linkedOrderCode || res?.orderCode || res?.order?.orderCode || '').trim().toUpperCase();
      if (!orderCode) {
        throw new Error(res?.message || 'Máy chủ không trả về mã đơn booking sau khi tạo.');
      }
      req.linkedOrderCode = orderCode;
      req.linkedOpsOrderCode = orderCode;
      req.status = String(res?.status || `Đã tạo booking ${orderCode}`).trim();
      req.isOverdue30m = false;
      props.onToast?.(`Đã tạo booking ${orderCode} từ yêu cầu ${req.requestCode || req.requestId}.`, 'success');
      props.onCtvRequestConverted?.({ requestId: req.requestId, orderCode, response: res });
      await reloadAfterMutation();
    } catch (err) {
      if (destroyed) return;
      const linked = String(err?.payload?.linkedOrderCode || err?.payload?.linkedOpsOrderCode || '').trim().toUpperCase();
      if (linked) {
        req.linkedOrderCode = linked;
        req.linkedOpsOrderCode = linked;
      }
      props.onToast?.(err?.message || 'Không thể tạo booking từ yêu cầu CTV.', 'error');
    } finally {
      convertingReqIds.delete(req.requestId);
      if (!destroyed) renderCurrentMode();
    }
  }

  async function handleUpdateMeta(req, metaPatch = {}) {
    if (!req?.requestId || !props.client || isReadOnly() || busyReqIds.has(req.requestId)) return false;
    const payload = { requestId: req.requestId, ...metaPatch };
    const prevSnapshot = {
      assignedSalesEmail: req.assignedSalesEmail,
      assignedSalesName: req.assignedSalesName,
      claimedByEmail: req.claimedByEmail,
      claimedByName: req.claimedByName,
      status: req.status,
      isResolved: req.isResolved,
      isActionable: req.isActionable
    };
    busyReqIds.add(req.requestId);
    renderCurrentMode();
    try {
      let res = null;
      if (typeof props.client.updateCtvRequestMeta === 'function') {
        res = await props.client.updateCtvRequestMeta(payload);
      } else if (typeof props.client._request === 'function') {
        res = await props.client._request('/api/ops-orders', {
          method: 'POST',
          body: { action: 'update_ctv_request_meta', ...payload }
        });
      } else {
        throw new Error('Chưa kết nối API cập nhật trạng thái/phân công yêu cầu CTV.');
      }
      if (destroyed) return false;
      if (metaPatch.assignedSalesEmail !== undefined) {
        const nextEmail = String(res?.assignedSalesEmail ?? metaPatch.assignedSalesEmail ?? '').trim().toLowerCase();
        const nextName = String(res?.assignedSalesName ?? metaPatch.assignedSalesName ?? (nextEmail || 'Chưa phân công')).trim();
        req.assignedSalesEmail = nextEmail;
        req.assignedSalesName = nextName;
        req.isUnassigned = !nextEmail && !req.claimedByEmail;
      }
      if (metaPatch.status !== undefined) {
        const nextSt = String(res?.status || metaPatch.status || req.status).trim();
        req.status = nextSt;
        const done = /hoàn tất|hoàn thành|đã xử lý|resolved|done/i.test(nextSt);
        req.isResolved = done;
        req.isActionable = !done;
      }
      busyReqIds.delete(req.requestId);
      renderCurrentMode();
      props.onToast?.(`Đã cập nhật yêu cầu ${req.requestCode || req.requestId}.`, 'success');
      await reloadAfterMutation();
      return true;
    } catch (err) {
      Object.assign(req, prevSnapshot);
      if (!destroyed) {
        props.onToast?.(err?.message || 'Không thể cập nhật yêu cầu CTV.', 'error');
      }
      return false;
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCurrentMode();
    }
  }

  function openInlineComposerFor(req, presetKey) {
    openInlineId = req.requestId;
    inlineErrorMsg = '';
    inlineDraftInternal = '';
    inlineDraftMarkDone = false;
    const templates = CTV_QUICK_REPLY_TEMPLATES[req.requestType] || CTV_QUICK_REPLY_TEMPLATES.booking_inquiry;
    if (presetKey === 'available' || presetKey === 'sold_out' || presetKey === 'changed') {
      const tpl = templates.find((t) => t.key === presetKey);
      inlineDraftOutcome = presetKey;
      inlineDraftPublic = tpl ? tpl.buildText(req) : '';
    } else if (presetKey === 'default') {
      const tpl = templates[0];
      inlineDraftOutcome = '';
      inlineDraftPublic = tpl ? tpl.buildText(req) : '';
    } else {
      inlineDraftOutcome = '';
      inlineDraftPublic = '';
    }
  }

  function openDetail(requestId) {
    activeDetailId = String(requestId || '').trim();
    viewMode = 'detail';
    detailShowAddInternal = false;
    detailDraftInternal = '';
    const req = props.requests.find((r) => r.requestId === activeDetailId);
    if (req) {
      const templates = CTV_QUICK_REPLY_TEMPLATES[req.requestType] || CTV_QUICK_REPLY_TEMPLATES.booking_inquiry;
      detailSelectedTemplateKey = templates[0]?.key || '';
      detailDraftPublic = templates[0] ? templates[0].buildText(req) : '';
    }
    renderCurrentMode();
  }

  function backToList() {
    viewMode = 'list';
    activeDetailId = '';
    renderCurrentMode();
  }

  function populateAssigneeSelect() {
    const salesOnly = isSalesOnlyActor();
    assigneeSel.innerHTML = '';
    if (salesOnly) {
      const optSelf = doc.createElement('option');
      optSelf.value = String(props.actor?.email || 'self').toLowerCase();
      optSelf.textContent = props.actor?.name || 'Của tôi';
      assigneeSel.appendChild(optSelf);
      assigneeSel.disabled = true;
      assigneeSel.hidden = true;
      assigneeSel.setAttribute('data-sales-locked', '1');
      return;
    }
    assigneeSel.disabled = false;
    assigneeSel.hidden = false;
    assigneeSel.removeAttribute('data-sales-locked');

    const baseOpts = [
      { value: 'all', label: 'Tất cả người phụ trách' },
      { value: 'unassigned', label: 'Chưa phân công' },
      { value: 'product', label: 'Phòng Sản phẩm' }
    ];
    const seen = new Set(baseOpts.map((o) => o.value));
    for (const r of props.requests) {
      const email = String(r.claimedByEmail || r.assignedSalesEmail || '').trim().toLowerCase();
      if (email && !seen.has(email)) {
        seen.add(email);
        baseOpts.push({ value: email, label: getAssigneeDisplay(r) });
      }
    }
    for (const opt of baseOpts) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      assigneeSel.appendChild(o);
    }
    assigneeSel.value = seen.has(props.assigneeFilter) ? props.assigneeFilter : 'all';
  }

  function renderKpisAndControls() {
    const c = computeCtvRequestTypeCounts(props.requests, props.counts);

    // 3 KPI cards
    kpiWrap.innerHTML = '';
    const kpiDefs = [
      { key: 'actionable', title: 'Cần xử lý', sub: 'Chưa xong việc', value: c.actionableCount, extraCls: '' },
      { key: 'unassigned', title: 'Chưa tiếp nhận', sub: 'Cần phân công', value: c.unassignedCount, extraCls: '' },
      { key: 'overdue_30m', title: 'Quá 30 phút', sub: 'Ưu tiên xử lý', value: c.overdue30mCount, extraCls: 'is-overdue' }
    ];
    for (const k of kpiDefs) {
      const active = props.statusFilter === k.key;
      const btn = el(
        doc,
        'button',
        `tt-ctvr-kpi${k.extraCls ? ` ${k.extraCls}` : ''}${active ? ' is-active tt-ol-btn-primary' : ''}`
      );
      btn.type = 'button';
      btn.setAttribute('data-ctv-kpi', k.key);
      btn.setAttribute('data-ctv-req-filter', k.key);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');

      const copy = el(doc, 'span', 'tt-ctvr-kpi-copy');
      const titleSpan = el(doc, 'span', 'tt-ctvr-kpi-title', k.title);
      titleSpan.appendChild(el(doc, 'span', 'tt-ctvr-sr-only', ` (${k.value})`));
      copy.append(titleSpan, el(doc, 'span', 'tt-ctvr-kpi-sub', k.sub));
      btn.append(copy, el(doc, 'strong', 'tt-ctvr-kpi-val', String(k.value)));

      btn.addEventListener('click', () => {
        if (props.statusFilter === k.key) return;
        props.statusFilter = k.key;
        statusSel.value = k.key;
        props.onStatusFilterChange?.(k.key);
        renderKpisAndControls();
        renderListContentOnly();
        if (typeof props.onReload === 'function') {
          props.onReload({ statusFilter: k.key });
        }
      });
      kpiWrap.appendChild(btn);
    }

    // 4 Type tabs (non-overlapping counts)
    tabsWrap.innerHTML = '';
    const typeTabDefs = [
      { key: 'all', label: 'Tất cả', count: c.all },
      { key: CTV_REQUEST_TYPES.BOOKING_INQUIRY, label: 'Hỏi giá / Booking', count: c.booking_inquiry },
      { key: CTV_REQUEST_TYPES.URGENT_SUPPORT, label: 'Thông tin gấp', count: c.urgent_support },
      { key: CTV_REQUEST_TYPES.FEEDBACK_SUPPORT, label: 'Góp ý & hỗ trợ', count: c.feedback_support }
    ];
    for (const tab of typeTabDefs) {
      const active = props.typeFilter === tab.key;
      const tBtn = el(doc, 'button', `tt-ctvr-tab${active ? ' is-active' : ''}`);
      tBtn.type = 'button';
      tBtn.setAttribute('role', 'tab');
      tBtn.setAttribute('data-ctv-type-tab', tab.key);
      tBtn.setAttribute('data-ctv-type-count', String(tab.count));
      tBtn.setAttribute('aria-selected', active ? 'true' : 'false');
      tBtn.append(
        el(doc, 'span', '', tab.label),
        el(doc, 'span', 'tt-ctvr-tab-count', String(tab.count))
      );
      tBtn.addEventListener('click', () => {
        if (props.typeFilter === tab.key) return;
        props.typeFilter = tab.key;
        const legacyCat = tab.key === 'all'
          ? 'all'
          : (tab.key === CTV_REQUEST_TYPES.BOOKING_INQUIRY ? 'booking' : 'support_feedback');
        props.onCategoryFilterChange?.(legacyCat);
        renderKpisAndControls();
        renderListContentOnly();
      });
      tabsWrap.appendChild(tBtn);
    }

    if (searchInp.value !== props.searchQuery) {
      searchInp.value = props.searchQuery;
    }
    statusSel.value = props.statusFilter || 'actionable';
    populateAssigneeSelect();
  }

  function getFilteredRequests() {
    const qFold = normalizeFold(props.searchQuery);
    return props.requests.filter((r) => {
      if (props.typeFilter !== 'all' && r.requestType !== props.typeFilter) return false;
      if (props.statusFilter === 'unassigned' && (r.isClaimed || r.assignedSalesEmail)) return false;
      if (props.statusFilter === 'overdue_30m' && !r.isOverdue30m) return false;
      if (props.statusFilter === 'in_progress' && (r.isResolved || !r.isClaimed)) return false;
      if (props.statusFilter === 'waiting_confirm' && !/chờ khách chốt|chờ ctv/i.test(String(r.status || ''))) return false;
      if (props.statusFilter === 'done' && !r.isResolved) return false;

      if (!isSalesOnlyActor() && props.assigneeFilter && props.assigneeFilter !== 'all') {
        if (props.assigneeFilter === 'unassigned') {
          if (r.isClaimed || r.assignedSalesEmail || r.ownerTeam) return false;
        } else if (props.assigneeFilter === 'product') {
          if (String(r.ownerTeam || '').toLowerCase() !== 'product') return false;
        } else {
          const owner = String(r.claimedByEmail || r.assignedSalesEmail || '').toLowerCase();
          if (owner !== props.assigneeFilter) return false;
        }
      }

      if (!qFold) return true;
      const hay = normalizeFold([
        r.requestId,
        r.requestCode,
        r.legacyId,
        r.quoteCode,
        r.linkedOrderCode,
        r.relatedOrderCode,
        r.hotelName,
        r.supportTypeLabel,
        r.ctvName,
        r.ctvProfileCode,
        r.guestRepName,
        r.roomsSummary,
        r.note,
        r.status,
        getAssigneeDisplay(r)
      ].join(' '));
      return hay.includes(qFold);
    });
  }

  function buildInlineComposer(req) {
    const box = el(doc, 'div', 'tt-ctvr-inline-composer');
    box.setAttribute('data-ctv-inline-composer', req.requestId);
    box.setAttribute('data-ctv-reply-modal', req.requestId);

    if (inlineErrorMsg) {
      const err = el(doc, 'div', '', inlineErrorMsg);
      err.setAttribute('data-ctv-reply-error', '1');
      err.style.color = '#B91C1C';
      err.style.fontSize = '12.5px';
      err.style.fontWeight = '600';
      box.appendChild(err);
    }

    const pubLabel = el(doc, 'label', '', '');
    pubLabel.style.display = 'flex';
    pubLabel.style.flexDirection = 'column';
    pubLabel.style.gap = '4px';
    pubLabel.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Phản hồi gửi CTV (có thể sửa trước khi gửi)'));
    const pubTa = doc.createElement('textarea');
    pubTa.className = 'tt-ctvr-textarea';
    pubTa.setAttribute('data-field', 'publicReply');
    pubTa.placeholder = 'Nhập nội dung phản hồi hiển thị trực tiếp cho CTV...';
    pubTa.value = inlineDraftPublic;
    pubTa.addEventListener('input', () => { inlineDraftPublic = pubTa.value; });
    pubLabel.appendChild(pubTa);
    box.appendChild(pubLabel);

    const intWrap = el(doc, 'div', 'tt-ctvr-internal-box');
    intWrap.appendChild(el(doc, 'span', 'tt-ctvr-internal-title', 'Ghi chú nội bộ · CTV không thấy'));
    const intTa = doc.createElement('textarea');
    intTa.className = 'tt-ctvr-textarea';
    intTa.style.minHeight = '52px';
    intTa.setAttribute('data-field', 'internalNote');
    intTa.placeholder = 'Lưu ý nội bộ cho Sales / Quản lý (CTV tuyệt đối không thấy)...';
    intTa.value = inlineDraftInternal;
    intTa.addEventListener('input', () => { inlineDraftInternal = intTa.value; });
    intWrap.appendChild(intTa);
    box.appendChild(intWrap);

    const foot = el(doc, 'div');
    foot.style.display = 'flex';
    foot.style.flexWrap = 'wrap';
    foot.style.alignItems = 'center';
    foot.style.justifyContent = 'space-between';
    foot.style.gap = '8px';

    const doneLbl = el(doc, 'label');
    doneLbl.style.display = 'inline-flex';
    doneLbl.style.alignItems = 'center';
    doneLbl.style.gap = '6px';
    doneLbl.style.fontSize = '13px';
    const doneCb = doc.createElement('input');
    doneCb.type = 'checkbox';
    doneCb.setAttribute('data-field', 'markDone');
    doneCb.checked = inlineDraftMarkDone;
    doneCb.addEventListener('change', () => { inlineDraftMarkDone = Boolean(doneCb.checked); });
    doneLbl.append(doneCb, el(doc, 'span', '', 'Đánh dấu hoàn tất'));

    const btns = el(doc, 'div');
    btns.style.display = 'inline-flex';
    btns.style.gap = '8px';

    const cancelBtn = el(doc, 'button', 'tt-ctvr-btn', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.setAttribute('data-action', 'close-ctv-reply-modal');
    cancelBtn.addEventListener('click', () => {
      openInlineId = '';
      inlineErrorMsg = '';
      renderListContentOnly();
    });

    const isReplying = replyingReqIds.has(req.requestId);
    const sendBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', isReplying ? 'Đang gửi...' : 'Gửi phản hồi CTV');
    sendBtn.type = 'button';
    sendBtn.disabled = isReplying;
    sendBtn.setAttribute('data-action', 'submit-ctv-reply');
    sendBtn.addEventListener('click', () => {
      handleSendReply(req, {
        publicReply: pubTa.value,
        internalNote: intTa.value,
        markDone: Boolean(doneCb.checked),
        availabilityOutcome: inlineDraftOutcome
      });
    });

    btns.append(cancelBtn, sendBtn);
    foot.append(doneLbl, btns);
    box.appendChild(foot);
    return box;
  }

  function buildReadOnlyVoucherBadge(req, { showOutsideNote = false, showEmptyWebNote = false } = {}) {
    if (!req || req.requestType !== CTV_REQUEST_TYPES.BOOKING_INQUIRY) return null;
    const hasWebVoucher = req.isWebChannel && (Boolean(req.appliedVoucherCode) || req.directRedeemPoints > 0);
    if (!hasWebVoucher && (!showOutsideNote || req.isWebChannel) && !(showEmptyWebNote && req.isWebChannel)) return null;

    const wrap = el(doc, 'div', 'tt-ctvr-voucher-ro-wrap');
    const pill = el(doc, 'span', hasWebVoucher ? 'tt-ctvr-voucher-ro' : 'tt-ctvr-voucher-ro is-outside');
    if (hasWebVoucher) {
      pill.setAttribute('data-ctv-voucher-readonly', '1');
      if (req.appliedVoucherCode) {
        pill.setAttribute('data-ctv-applied-voucher', req.appliedVoucherCode);
      }
      const labelTxt = req.appliedVoucherCode
        ? `Mã voucher CTV đã áp: ${req.appliedVoucherCode}${req.appliedVoucherValueVnd > 0 ? ` (-${formatVndCompact(req.appliedVoucherValueVnd)})` : ''}`
        : `Mã voucher CTV đã áp: Đổi ${req.directRedeemPoints} điểm${req.directRedeemValueVnd > 0 ? ` (-${formatVndCompact(req.directRedeemValueVnd)})` : ''}`;
      pill.appendChild(el(doc, 'span', '', labelTxt));
    } else if (!req.isWebChannel) {
      pill.setAttribute('data-ctv-voucher-outside-note', '1');
      pill.appendChild(el(doc, 'span', '', 'Đơn đặt ngoài Web / Zalo: không áp dụng ưu đãi & đổi điểm.'));
    } else {
      pill.setAttribute('data-ctv-voucher-empty-note', '1');
      pill.appendChild(el(doc, 'span', '', 'Ưu đãi CTV (chỉ đọc): CTV không chọn ưu đãi cho yêu cầu này.'));
    }

    const helpBtn = el(doc, 'button', 'tt-ctvr-help-btn', '?');
    helpBtn.type = 'button';
    helpBtn.setAttribute('data-ctv-voucher-help-btn', '1');
    helpBtn.setAttribute('aria-label', 'Quy định ưu đãi và đổi điểm Web-only');
    helpBtn.setAttribute('aria-expanded', 'false');

    const pop = el(doc, 'div', 'tt-ctvr-help-pop');
    pop.setAttribute('data-ctv-voucher-help-popover', '1');
    pop.setAttribute('role', 'region');
    pop.hidden = true;

    const copyP = el(doc, 'div', '', CTV_WEB_ONLY_VOUCHER_HELP_TEXT);
    copyP.setAttribute('data-offer-help-copy', '1');
    const rulesDetail = el(
      doc,
      'div',
      '',
      'Quy chế điểm & hạng: Đơn Web tích 5–7 điểm/đêm theo hạng, ngoài Web 1 điểm/đêm; 1 điểm = 1.000đ. Tối đa 1 voucher/đơn, không cộng dồn, không hoàn tiền mặt.'
    );
    rulesDetail.setAttribute('data-loyalty-rules-inline-detail', '1');
    rulesDetail.hidden = true;
    rulesDetail.style.cssText = 'margin-top:6px;padding-top:6px;border-top:1px dashed #CBD5E1;color:#475569';
    const rulesLink = el(doc, 'button', 'tt-ctvr-btn-link', LOYALTY_RULES_LINK_LABEL);
    rulesLink.type = 'button';
    rulesLink.setAttribute('data-loyalty-rules-link', '1');
    rulesLink.style.cssText = 'margin-top:4px;font-size:12px;text-decoration:underline;display:inline-block';
    rulesLink.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (typeof options.onOpenLoyaltyRules === 'function') {
        options.onOpenLoyaltyRules();
        return;
      }
      rulesDetail.hidden = !rulesDetail.hidden;
    });
    pop.append(copyP, rulesLink, rulesDetail);

    helpBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nextOpen = pop.hidden;
      pop.hidden = !nextOpen;
      helpBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });

    pill.appendChild(helpBtn);
    wrap.append(pill, pop);
    return wrap;
  }

  function renderListContentOnly() {
    listBody.innerHTML = '';

    if (props.loading && props.requests.length === 0) {
      listBody.appendChild(el(doc, 'div', 'tt-ctvr-empty', 'Đang tải danh sách Yêu cầu CTV...'));
      footBar.innerHTML = '';
      return;
    }
    if (props.error) {
      const box = el(doc, 'div', 'tt-ctvr-empty');
      box.appendChild(el(doc, 'div', '', props.error));
      const retry = el(doc, 'button', 'tt-ctvr-btn', 'Thử lại');
      retry.type = 'button';
      retry.style.marginTop = '8px';
      retry.addEventListener('click', () => props.onReload?.({}));
      box.appendChild(retry);
      listBody.appendChild(box);
      footBar.innerHTML = '';
      return;
    }

    const filtered = getFilteredRequests();
    if (filtered.length === 0) {
      listBody.appendChild(el(doc, 'div', 'tt-ctvr-empty', 'Chưa có yêu cầu CTV nào khớp bộ lọc hiện tại.'));
      footBar.innerHTML = '';
      footBar.append(el(doc, 'span', '', 'Hiển thị 0 yêu cầu'), el(doc, 'span', '', 'Trang 1 / 1'));
      return;
    }

    for (const req of filtered) {
      const row = el(doc, 'article', 'tt-ctvr-row');
      row.setAttribute('data-ctv-request-id', req.requestId);
      row.setAttribute('data-ctv-request-type', req.requestType);
      row.setAttribute('data-ctv-request-kind', req.requestKind);
      row.setAttribute('data-ctv-code-kind', req.codeKind);
      if (req.requestCode) row.setAttribute('data-ctv-request-code', req.requestCode);
      if (req.isSupportFeedback) row.setAttribute('data-support-ticket', req.requestCode || req.requestId);

      // Col 1: Type pill + Code
      const colCode = el(doc, 'div', 'tt-ctvr-col-code');
      const typeMeta = getTypePillMeta(req.requestType);
      const typePill = el(doc, 'span', `tt-ctvr-type-pill ${typeMeta.cls}`, typeMeta.label);
      typePill.setAttribute('data-ctv-type-badge', req.requestType);
      colCode.appendChild(typePill);

      // Preserve v6.8.37 code-kind accessibility/test hook without duplicating visible pills
      const legacyKindHook = el(
        doc,
        'span',
        'tt-ctvr-sr-only',
        req.codeKind === 'TT' ? 'TT · Góp ý/Hỗ trợ' : 'YC · Hỏi giá/Booking'
      );
      legacyKindHook.setAttribute('data-ctv-kind-badge', req.codeKind);
      colCode.appendChild(legacyKindHook);

      const codeEl = el(doc, 'span', 'tt-ctvr-code-text', req.requestCode || req.requestId);
      codeEl.setAttribute('data-ctv-display-code', req.requestCode || req.requestId);
      colCode.appendChild(codeEl);

      // Col 2: Content + inline quick action buttons + optional inline composer
      const colMain = el(doc, 'div', 'tt-ctvr-col-main');
      const titleText = req.isSupportFeedback
        ? (req.supportTypeLabel || req.hotelName)
        : [req.hotelName, req.roomsSummary].filter(Boolean).join(' · ');
      colMain.appendChild(el(doc, 'h3', 'tt-ctvr-row-title', titleText));

      const subParts = [];
      if (req.ctvName) subParts.push(req.ctvName);
      if (!req.isSupportFeedback) {
        const dt = formatCompactDateRange(req.checkIn, req.checkOut);
        if (dt) subParts.push(dt);
        if (req.paxSummary) subParts.push(req.paxSummary);
      } else {
        if (req.relatedOrderCode) subParts.push(`Đơn ${req.relatedOrderCode}`);
        else if (req.note) subParts.push(req.note.slice(0, 80));
      }
      if (subParts.length > 0) {
        colMain.appendChild(el(doc, 'div', 'tt-ctvr-row-sub', subParts.join(' · ')));
      }

      const roVoucherBadge = buildReadOnlyVoucherBadge(req, { showOutsideNote: false });
      if (roVoucherBadge) {
        colMain.appendChild(roVoucherBadge);
      }

      if (!isReadOnly()) {
        const quickBar = el(doc, 'div', 'tt-ctvr-quick-bar');
        const isBusy = busyReqIds.has(req.requestId);
        const isConverting = convertingReqIds.has(req.requestId);

        if (!req.isClaimed && !req.isResolved) {
          // Unclaimed (all 3 types): primary "Nhan & phan hoi"
          const claimBtn = el(
            doc,
            'button',
            'tt-ctvr-btn tt-ctvr-btn-primary',
            isBusy ? 'Đang tiếp nhận...' : 'Nhận & phản hồi'
          );
          claimBtn.type = 'button';
          claimBtn.disabled = isBusy;
          claimBtn.setAttribute('data-action', 'claim-ctv-request');
          claimBtn.setAttribute('data-request-id', req.requestId);
          claimBtn.addEventListener('click', () => handleAtomicClaim(req, { openComposer: true }));
          quickBar.appendChild(claimBtn);
        } else if (req.requestType === CTV_REQUEST_TYPES.BOOKING_INQUIRY) {
          // Claimed Booking/Inquiry: 4 inline quick buttons ("Con phong" | "Het phong" | "Co thay doi" | "Phan hoi")
          for (const preset of [
            { key: 'available', label: 'Còn phòng' },
            { key: 'sold_out', label: 'Hết phòng' },
            { key: 'changed', label: 'Có thay đổi' }
          ]) {
            const pBtn = el(doc, 'button', 'tt-ctvr-btn', preset.label);
            pBtn.type = 'button';
            pBtn.disabled = isBusy;
            pBtn.setAttribute('data-quick-outcome', preset.key);
            pBtn.setAttribute('data-request-id', req.requestId);
            pBtn.addEventListener('click', () => {
              openInlineComposerFor(req, preset.key);
              renderListContentOnly();
            });
            quickBar.appendChild(pBtn);
          }

          const replyBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', 'Phản hồi');
          replyBtn.type = 'button';
          replyBtn.disabled = isBusy;
          replyBtn.setAttribute('data-action', 'open-ctv-reply-modal');
          replyBtn.setAttribute('data-quick-outcome', 'custom');
          replyBtn.setAttribute('data-request-id', req.requestId);
          replyBtn.addEventListener('click', () => {
            openInlineComposerFor(req, 'custom');
            renderListContentOnly();
          });
          quickBar.appendChild(replyBtn);

          // Compact Tao booking button (ONLY for booking_inquiry — NEVER for urgent_support or feedback_support)
          const bookBtn = el(
            doc,
            'button',
            'tt-ctvr-btn tt-ctvr-btn-soft',
            req.linkedOrderCode
              ? `Đã tạo ${req.linkedOrderCode}`
              : (isConverting ? 'Đang tạo booking...' : 'Tạo booking')
          );
          bookBtn.type = 'button';
          bookBtn.disabled = Boolean(req.linkedOrderCode) || isConverting || isBusy;
          bookBtn.setAttribute('data-action', 'convert-ctv-to-booking');
          bookBtn.setAttribute('data-request-id', req.requestId);
          if (req.linkedOrderCode) bookBtn.setAttribute('data-booking-linked', req.linkedOrderCode);
          bookBtn.addEventListener('click', () => handleConvertToBooking(req));
          quickBar.appendChild(bookBtn);
        } else if (!req.isResolved) {
          // Claimed Urgent Support or Feedback & Support: "Phan hoi ngay" (NO Tao booking!)
          const replyNowBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', 'Phản hồi ngay');
          replyNowBtn.type = 'button';
          replyNowBtn.disabled = isBusy;
          replyNowBtn.setAttribute('data-action', 'open-ctv-reply-modal');
          replyNowBtn.setAttribute('data-quick-reply', 'support');
          replyNowBtn.setAttribute('data-request-id', req.requestId);
          replyNowBtn.addEventListener('click', () => {
            openInlineComposerFor(req, 'default');
            renderListContentOnly();
          });
          quickBar.appendChild(replyNowBtn);
        }

        if (quickBar.childNodes.length > 0) {
          colMain.appendChild(quickBar);
        }
      }

      if (openInlineId === req.requestId) {
        colMain.appendChild(buildInlineComposer(req));
      }

      // Col 3: Owner / Assignee
      const colOwner = el(doc, 'div', 'tt-ctvr-col-owner', getAssigneeDisplay(req));
      colOwner.setAttribute('data-ctv-row-owner', req.requestId);

      // Col 4: Status + Age / Overdue 30m
      const colStatus = el(doc, 'div', 'tt-ctvr-col-status');
      const stMeta = getStatusPillMeta(req);
      colStatus.appendChild(el(doc, 'span', `tt-ctvr-status-pill ${stMeta.cls}`, stMeta.label));
      const ageTxt = formatAgeLabel(req, props.nowMs);
      if (ageTxt) {
        const ageEl = el(doc, 'span', `tt-ctvr-age${req.isOverdue30m ? ' is-overdue' : ''}`, ageTxt);
        if (req.isOverdue30m) ageEl.setAttribute('data-ctv-overdue-30m', '1');
        colStatus.appendChild(ageEl);
      }

      // Col 5: Mo chi tiet >
      const colDetail = el(doc, 'div', 'tt-ctvr-col-detail');
      const detailBtn = el(doc, 'button', 'tt-ctvr-btn-link', 'Mở chi tiết ›');
      detailBtn.type = 'button';
      detailBtn.setAttribute('data-action', 'open-ctv-request-detail');
      detailBtn.setAttribute('data-request-id', req.requestId);
      detailBtn.addEventListener('click', () => openDetail(req.requestId));
      colDetail.appendChild(detailBtn);

      row.append(colCode, colMain, colOwner, colStatus, colDetail);
      listBody.appendChild(row);
    }

    footBar.innerHTML = '';
    footBar.append(
      el(doc, 'span', '', `Hiển thị ${filtered.length} yêu cầu`),
      el(doc, 'span', '', 'Trang 1 / 1')
    );
  }

  function renderDetailView() {
    detailShell.innerHTML = '';
    const req = props.requests.find((r) => r.requestId === activeDetailId || r.requestCode === activeDetailId);
    if (!req) {
      const backBtn = el(doc, 'button', 'tt-ctvr-btn-link', '‹ Quay lại Yêu cầu CTV');
      backBtn.type = 'button';
      backBtn.setAttribute('data-action', 'back-to-ctv-list');
      backBtn.addEventListener('click', backToList);
      detailShell.append(backBtn, el(doc, 'div', 'tt-ctvr-empty', 'Không tìm thấy chi tiết yêu cầu này.'));
      return;
    }

    const typeMeta = getTypePillMeta(req.requestType);
    const stMeta = getStatusPillMeta(req);
    const isBookingType = req.requestType === CTV_REQUEST_TYPES.BOOKING_INQUIRY;
    const isBusy = busyReqIds.has(req.requestId);
    const isReplying = replyingReqIds.has(req.requestId);
    const isConverting = convertingReqIds.has(req.requestId);

    // Header
    const head = el(doc, 'div', 'tt-ctvr-detail-header');
    const backBtn = el(doc, 'button', 'tt-ctvr-btn-link', '‹ Quay lại Yêu cầu CTV');
    backBtn.type = 'button';
    backBtn.style.alignSelf = 'flex-start';
    backBtn.setAttribute('data-action', 'back-to-ctv-list');
    backBtn.addEventListener('click', backToList);
    head.appendChild(backBtn);
    head.appendChild(el(doc, 'div', 'tt-ctvr-detail-eyebrow', `${req.requestCode || req.requestId} · ${typeMeta.label}`));
    head.appendChild(el(doc, 'h2', 'tt-ctvr-detail-title', req.isSupportFeedback ? (req.supportTypeLabel || req.hotelName) : req.hotelName));
    const stRow = el(doc, 'div');
    stRow.appendChild(el(doc, 'span', `tt-ctvr-status-pill ${stMeta.cls}`, stMeta.label));
    head.appendChild(stRow);
    detailShell.appendChild(head);

    // 2-Column grid
    const grid = el(doc, 'div', 'tt-ctvr-detail-grid');
    grid.setAttribute('data-ctv-detail-view', req.requestId);
    grid.setAttribute('data-ctv-detail-type', req.requestType);
    const leftCol = el(doc, 'div', 'tt-ctvr-detail-main');
    const rightCol = el(doc, 'div', 'tt-ctvr-detail-side');

    // Left Card 1: Thong tin yeu cau
    const infoPanel = el(doc, 'section', 'tt-ctvr-panel');
    const infoHead = el(doc, 'div', 'tt-ctvr-panel-head');
    infoHead.append(
      el(doc, 'h3', 'tt-ctvr-panel-title', 'Thông tin yêu cầu'),
      el(doc, 'span', `tt-ctvr-type-pill ${typeMeta.cls}`, typeMeta.label)
    );
    infoPanel.appendChild(infoHead);

    const infoGrid = el(doc, 'div', 'tt-ctvr-info-grid');
    const infoCells = isBookingType
      ? [
          { lbl: 'CTV / Đại lý', val: req.ctvName || 'Chưa rõ' },
          { lbl: 'Khách lưu trú', val: req.guestRepName || 'Chưa nhập' },
          { lbl: 'Nhận - trả phòng', val: formatCompactDateRange(req.checkIn, req.checkOut) || 'Chưa rõ' },
          { lbl: 'Hạng phòng', val: req.roomsSummary || 'Chưa rõ' },
          { lbl: 'Số phòng / Khách', val: [`${req.roomsCount} phòng`, req.paxSummary].filter(Boolean).join(' · ') },
          { lbl: 'Mã báo giá', val: req.quoteCode || 'Chưa có' }
        ]
      : (req.requestType === CTV_REQUEST_TYPES.URGENT_SUPPORT
        ? [
            { lbl: 'CTV / Đại lý', val: req.ctvName || 'Chưa rõ' },
            { lbl: 'Dịch vụ', val: req.hotelName || 'Booking khách sạn' },
            { lbl: 'Mã đơn liên quan', val: req.relatedOrderCode || 'Không có' },
            { lbl: 'Thời điểm nhận', val: formatShortTime(req.createdAt) || 'Hôm nay' },
            { lbl: 'Ưu tiên', val: 'Gấp' },
            { lbl: 'Kênh', val: req.channel || 'Web' }
          ]
        : [
            { lbl: 'CTV / Đại lý', val: req.ctvName || 'Chưa rõ' },
            { lbl: 'Nhóm góp ý', val: req.supportTypeLabel || 'Góp ý & hỗ trợ' },
            { lbl: 'Sản phẩm', val: req.hotelName || 'Chưa rõ' },
            { lbl: 'Thời điểm nhận', val: formatShortTime(req.createdAt) || 'Hôm nay' },
            { lbl: 'Phụ trách', val: getAssigneeDisplay(req) },
            { lbl: 'Mã đơn liên quan', val: req.relatedOrderCode || 'Không có' }
          ]);
    for (const cell of infoCells) {
      const cDiv = el(doc, 'div', 'tt-ctvr-info-cell');
      cDiv.append(el(doc, 'span', 'tt-ctvr-info-lbl', cell.lbl), el(doc, 'span', 'tt-ctvr-info-val', cell.val));
      infoGrid.appendChild(cDiv);
    }
    infoPanel.appendChild(infoGrid);

    const detailRoVoucher = buildReadOnlyVoucherBadge(req, { showOutsideNote: true, showEmptyWebNote: true });
    if (detailRoVoucher) {
      infoPanel.appendChild(detailRoVoucher);
    }

    const callout = el(doc, 'div', 'tt-ctvr-note-callout');
    callout.append(
      el(doc, 'span', 'tt-ctvr-note-callout-lbl', 'NỘI DUNG CTV GỬI'),
      el(doc, 'div', '', req.note || 'Chưa có mô tả chi tiết.')
    );
    infoPanel.appendChild(callout);
    leftCol.appendChild(infoPanel);

    // Left Card 2: Trao doi voi CTV + Mau tra loi nhanh + Ghi chu noi bo mau vang
    const chatPanel = el(doc, 'section', 'tt-ctvr-panel');
    const chatHead = el(doc, 'div', 'tt-ctvr-panel-head');
    chatHead.append(
      el(doc, 'h3', 'tt-ctvr-panel-title', 'Trao đổi với CTV'),
      el(doc, 'span', 'tt-ctvr-info-lbl', 'Lịch sử hai chiều')
    );
    chatPanel.appendChild(chatHead);

    const chatList = el(doc, 'div', 'tt-ctvr-chat');
    if (req.note) {
      const ctvBbl = el(doc, 'div', 'tt-ctvr-bubble is-ctv');
      const bHead = el(doc, 'div', 'tt-ctvr-bubble-head');
      bHead.append(el(doc, 'span', '', req.ctvName || 'CTV'), el(doc, 'span', '', formatShortTime(req.createdAt)));
      ctvBbl.append(bHead, el(doc, 'div', '', req.note));
      chatList.appendChild(ctvBbl);
    }
    for (const rep of req.publicReplies) {
      const bodyTxt = typeof rep === 'string' ? rep : String(rep?.body || rep?.text || '');
      if (!bodyTxt) continue;
      const stBbl = el(doc, 'div', 'tt-ctvr-bubble is-staff');
      const bHead = el(doc, 'div', 'tt-ctvr-bubble-head');
      bHead.append(
        el(doc, 'span', '', rep?.authorName || getAssigneeDisplay(req)),
        el(doc, 'span', '', formatShortTime(rep?.createdAt))
      );
      stBbl.append(bHead, el(doc, 'div', '', bodyTxt));
      chatList.appendChild(stBbl);
    }
    chatPanel.appendChild(chatList);

    if (!isReadOnly()) {
      const templates = CTV_QUICK_REPLY_TEMPLATES[req.requestType] || CTV_QUICK_REPLY_TEMPLATES.booking_inquiry;
      const tplRow = el(doc, 'div');
      tplRow.style.display = 'flex';
      tplRow.style.alignItems = 'center';
      tplRow.style.gap = '10px';
      tplRow.style.flexWrap = 'wrap';
      tplRow.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Mẫu trả lời nhanh'));

      const tplSel = doc.createElement('select');
      tplSel.className = 'tt-ctvr-select';
      tplSel.style.flex = '1 1 220px';
      tplSel.setAttribute('data-field', 'detailReplyTemplate');
      for (const tpl of templates) {
        const o = doc.createElement('option');
        o.value = tpl.key;
        o.textContent = tpl.label;
        tplSel.appendChild(o);
      }
      if (detailSelectedTemplateKey) tplSel.value = detailSelectedTemplateKey;
      tplRow.appendChild(tplSel);
      chatPanel.appendChild(tplRow);

      const pubTa = doc.createElement('textarea');
      pubTa.className = 'tt-ctvr-textarea';
      pubTa.setAttribute('data-field', 'detailPublicReply');
      pubTa.value = detailDraftPublic;
      pubTa.placeholder = 'Nhập phản hồi gửi tới CTV...';
      pubTa.addEventListener('input', () => { detailDraftPublic = pubTa.value; });

      tplSel.addEventListener('change', () => {
        detailSelectedTemplateKey = tplSel.value;
        const picked = templates.find((t) => t.key === detailSelectedTemplateKey);
        detailDraftPublic = picked ? picked.buildText(req) : '';
        pubTa.value = detailDraftPublic;
      });
      chatPanel.appendChild(pubTa);

      const sendRow = el(doc, 'div');
      sendRow.style.display = 'flex';
      sendRow.style.alignItems = 'center';
      sendRow.style.justifyContent = 'space-between';
      sendRow.style.gap = '10px';
      sendRow.appendChild(el(doc, 'span', 'tt-ctvr-helper', 'Có thể sửa trước khi gửi.'));
      const sendPubBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', isReplying ? 'Đang gửi...' : 'Gửi phản hồi CTV');
      sendPubBtn.type = 'button';
      sendPubBtn.disabled = isReplying;
      sendPubBtn.setAttribute('data-action', 'detail-send-public-reply');
      sendPubBtn.addEventListener('click', async () => {
        const picked = templates.find((t) => t.key === tplSel.value);
        const ok = await handleSendReply(req, {
          publicReply: pubTa.value,
          internalNote: '',
          markDone: false,
          availabilityOutcome: picked?.outcome || '',
          replyTemplateKey: picked?.key || ''
        });
        if (ok) detailDraftPublic = '';
      });
      sendRow.appendChild(sendPubBtn);
      chatPanel.appendChild(sendRow);
    }

    // Yellow Internal Notes Box ("Ghi chu noi bo · CTV khong thay" + "Them ghi chu +")
    const intBox = el(doc, 'div', 'tt-ctvr-internal-box');
    intBox.setAttribute('data-ctv-internal-notes-box', '1');
    const intHead = el(doc, 'div', 'tt-ctvr-internal-head');
    intHead.appendChild(el(doc, 'span', 'tt-ctvr-internal-title', 'Ghi chú nội bộ · CTV không thấy'));
    if (!isReadOnly()) {
      const addIntBtn = el(doc, 'button', 'tt-ctvr-btn-link', 'Thêm ghi chú +');
      addIntBtn.type = 'button';
      addIntBtn.style.color = '#92400E';
      addIntBtn.setAttribute('data-action', 'toggle-add-internal-note');
      addIntBtn.addEventListener('click', () => {
        detailShowAddInternal = !detailShowAddInternal;
        renderDetailView();
      });
      intHead.appendChild(addIntBtn);
    }
    intBox.appendChild(intHead);

    const intList = el(doc, 'div', 'tt-ctvr-internal-list');
    if (req.internalNotes.length === 0) {
      intList.appendChild(el(doc, 'div', '', 'Chưa có ghi chú nội bộ. Ghi người xử lý hoặc lưu ý NCC nếu cần.'));
    } else {
      for (const note of req.internalNotes) {
        const txt = typeof note === 'string' ? note : String(note?.body || note?.text || '');
        if (!txt) continue;
        intList.appendChild(el(doc, 'div', '', txt));
      }
    }
    intBox.appendChild(intList);

    if (detailShowAddInternal && !isReadOnly()) {
      const intTa = doc.createElement('textarea');
      intTa.className = 'tt-ctvr-textarea';
      intTa.style.minHeight = '58px';
      intTa.setAttribute('data-field', 'detailInternalNote');
      intTa.placeholder = 'Nhập ghi chú nội bộ (chỉ nhân sự nội bộ thấy)...';
      intTa.value = detailDraftInternal;
      intTa.addEventListener('input', () => { detailDraftInternal = intTa.value; });

      const saveIntBtn = el(doc, 'button', 'tt-ctvr-btn', isReplying ? 'Đang lưu...' : 'Lưu ghi chú nội bộ');
      saveIntBtn.type = 'button';
      saveIntBtn.style.alignSelf = 'flex-end';
      saveIntBtn.disabled = isReplying;
      saveIntBtn.setAttribute('data-action', 'detail-save-internal-note');
      saveIntBtn.addEventListener('click', async () => {
        const ok = await handleSendReply(req, { publicReply: '', internalNote: intTa.value, markDone: false });
        if (ok) {
          detailDraftInternal = '';
          detailShowAddInternal = false;
        }
      });
      intBox.append(intTa, saveIntBtn);
    }
    chatPanel.appendChild(intBox);
    leftCol.appendChild(chatPanel);

    // Right Card 1: Xu ly yeu cau
    const sidePanel = el(doc, 'section', 'tt-ctvr-panel');
    sidePanel.setAttribute('data-ctv-detail-sidebar', '1');
    sidePanel.appendChild(el(doc, 'h3', 'tt-ctvr-panel-title', 'Xử lý yêu cầu'));

    const ownerLbl = el(doc, 'label', 'tt-ctvr-info-cell');
    ownerLbl.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Người phụ trách'));
    const sideOwnerSel = doc.createElement('select');
    sideOwnerSel.className = 'tt-ctvr-select';
    sideOwnerSel.setAttribute('data-field', 'detailAssignee');
    const curOwnerEmail = String(req.claimedByEmail || req.assignedSalesEmail || '').trim().toLowerCase();
    const curOwnerLabel = getAssigneeDisplay(req);
    const ownerOpts = [];
    const seenOwners = new Set();
    const pushOwnerOpt = (email, label) => {
      const norm = String(email || '').trim().toLowerCase();
      if (seenOwners.has(norm)) return;
      seenOwners.add(norm);
      ownerOpts.push({ value: norm, label: String(label || norm || 'Chưa phân công').trim() });
    };
    pushOwnerOpt(curOwnerEmail, curOwnerLabel);
    if (!isSalesOnlyActor()) {
      pushOwnerOpt('', 'Chưa phân công');
      const actorEmail = String(props.actor?.email || '').trim().toLowerCase();
      if (actorEmail) pushOwnerOpt(actorEmail, props.actor?.name || actorEmail);
      for (const s of (Array.isArray(props.staffList) ? props.staffList : [])) {
        const sEmail = String(s?.email || '').trim().toLowerCase();
        if (sEmail) pushOwnerOpt(sEmail, s?.name || sEmail);
      }
      for (const r of props.requests) {
        const rEmail = String(r.claimedByEmail || r.assignedSalesEmail || '').trim().toLowerCase();
        if (rEmail) pushOwnerOpt(rEmail, getAssigneeDisplay(r));
      }
    }
    for (const opt of ownerOpts) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      sideOwnerSel.appendChild(o);
    }
    sideOwnerSel.value = curOwnerEmail;
    sideOwnerSel.disabled = isSalesOnlyActor() || isReadOnly() || isBusy || isReplying;
    sideOwnerSel.addEventListener('change', () => {
      if (isSalesOnlyActor() || isReadOnly()) return;
      const nextEmail = String(sideOwnerSel.value || '').trim().toLowerCase();
      const selOpt = sideOwnerSel.options[sideOwnerSel.selectedIndex];
      const nextName = selOpt ? String(selOpt.textContent || '').trim() : '';
      handleUpdateMeta(req, {
        assignedSalesEmail: nextEmail,
        assignedSalesName: nextEmail ? nextName : 'Chưa phân công'
      });
    });
    ownerLbl.appendChild(sideOwnerSel);
    sidePanel.appendChild(ownerLbl);

    const statusLbl = el(doc, 'label', 'tt-ctvr-info-cell');
    statusLbl.appendChild(el(doc, 'span', 'tt-ctvr-info-lbl', 'Trạng thái'));
    const sideStatusSel = doc.createElement('select');
    sideStatusSel.className = 'tt-ctvr-select';
    sideStatusSel.setAttribute('data-field', 'detailStatus');
    for (const s of ['Chưa tiếp nhận', 'Đang xử lý', 'Chờ khách chốt', 'Hoàn tất']) {
      const o = doc.createElement('option');
      o.value = s;
      o.textContent = s;
      sideStatusSel.appendChild(o);
    }
    sideStatusSel.value = stMeta.label;
    sideStatusSel.disabled = isReadOnly() || isBusy || isReplying;
    sideStatusSel.addEventListener('change', () => {
      if (isReadOnly()) return;
      const nextStatus = String(sideStatusSel.value || '').trim();
      if (!nextStatus) return;
      handleUpdateMeta(req, { status: nextStatus });
    });
    statusLbl.appendChild(sideStatusSel);
    sidePanel.appendChild(statusLbl);

    const notifInfo = el(doc, 'div', 'tt-ctvr-panel-head');
    notifInfo.append(el(doc, 'span', 'tt-ctvr-info-lbl', 'Thông báo CTV'), el(doc, 'strong', '', 'Khi gửi phản hồi'));
    sidePanel.appendChild(notifInfo);

    if (isBookingType) {
      if (!req.isClaimed && !isReadOnly()) {
        const claimSideBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', isBusy ? 'Đang tiếp nhận...' : 'Tiếp nhận');
        claimSideBtn.type = 'button';
        claimSideBtn.disabled = isBusy;
        claimSideBtn.setAttribute('data-action', 'detail-claim-request');
        claimSideBtn.addEventListener('click', () => handleAtomicClaim(req, { openComposer: false }));
        sidePanel.appendChild(claimSideBtn);
      }
      const bookSideBtn = el(
        doc,
        'button',
        `tt-ctvr-btn${req.linkedOrderCode ? '' : ' tt-ctvr-btn-soft'}`,
        req.linkedOrderCode ? `Đã tạo ${req.linkedOrderCode}` : (isConverting ? 'Đang tạo booking...' : 'Tạo booking')
      );
      bookSideBtn.type = 'button';
      bookSideBtn.disabled = Boolean(req.linkedOrderCode) || isConverting || isBusy || isReadOnly();
      bookSideBtn.setAttribute('data-action', 'convert-ctv-to-booking');
      bookSideBtn.setAttribute('data-request-id', req.requestId);
      if (req.linkedOrderCode) bookSideBtn.setAttribute('data-booking-linked', req.linkedOrderCode);
      bookSideBtn.addEventListener('click', () => handleConvertToBooking(req));
      sidePanel.appendChild(bookSideBtn);
      sidePanel.appendChild(el(doc, 'div', 'tt-ctvr-helper', 'Chỉ mở khi CTV đã chốt. Không tự sinh đơn khi hỏi giá.'));

      if (req.linkedOrderCode && canSalesAccessLinkedOrder(req) && typeof props.onOpenOrderDetail === 'function') {
        const openOrdBtn = el(doc, 'button', 'tt-ctvr-btn', `Mở đơn ${req.linkedOrderCode}`);
        openOrdBtn.type = 'button';
        openOrdBtn.addEventListener('click', () => props.onOpenOrderDetail(req.linkedOrderCode));
        sidePanel.appendChild(openOrdBtn);
      }
    } else {
      // Urgent Support & Feedback/Support: NEVER render Tao booking! Only Tiep nhan / Hoan tat yeu cau + "Khong sinh booking."
      if (!req.isClaimed && !req.isResolved) {
        const claimBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', isBusy ? 'Đang tiếp nhận...' : 'Tiếp nhận');
        claimBtn.type = 'button';
        claimBtn.disabled = isBusy || isReadOnly();
        claimBtn.setAttribute('data-action', 'detail-claim-request');
        claimBtn.addEventListener('click', () => handleAtomicClaim(req, { openComposer: false }));
        sidePanel.appendChild(claimBtn);
        sidePanel.appendChild(el(doc, 'div', 'tt-ctvr-helper', 'Tiếp nhận trước; sau đó chuyển sang gửi phản hồi hoặc hoàn tất. Không sinh booking.'));
      } else if (!req.isResolved) {
        const resolveBtn = el(doc, 'button', 'tt-ctvr-btn tt-ctvr-btn-primary', isBusy ? 'Đang hoàn tất...' : 'Hoàn tất yêu cầu');
        resolveBtn.type = 'button';
        resolveBtn.disabled = isBusy || isReadOnly();
        resolveBtn.setAttribute('data-action', 'detail-resolve-request');
        resolveBtn.addEventListener('click', () => handleSendReply(req, { publicReply: '', internalNote: '', markDone: true }));
        sidePanel.appendChild(resolveBtn);
        sidePanel.appendChild(el(doc, 'div', 'tt-ctvr-helper', 'Đóng sau khi đã xử lý và phản hồi CTV. Không sinh booking.'));
      } else {
        sidePanel.appendChild(el(doc, 'span', 'tt-ctvr-status-pill is-done', 'Đã hoàn tất yêu cầu'));
        sidePanel.appendChild(el(doc, 'div', 'tt-ctvr-helper', 'Yêu cầu hỗ trợ đã đóng. Không sinh booking.'));
      }
    }
    rightCol.appendChild(sidePanel);

    // Right Card 2: Lich su xu ly
    const tlPanel = el(doc, 'section', 'tt-ctvr-panel');
    tlPanel.setAttribute('data-ctv-detail-timeline', '1');
    tlPanel.appendChild(el(doc, 'h3', 'tt-ctvr-panel-title', 'Lịch sử xử lý'));
    const tl = el(doc, 'div', 'tt-ctvr-timeline');
    const steps = [
      { label: 'Nhận yêu cầu', current: !req.isClaimed && !req.isResolved },
      ...(req.isClaimed ? [{ label: 'Đã tiếp nhận', current: req.publicReplies.length === 0 && !req.isResolved }] : [{ label: 'Chờ tiếp nhận', current: true }]),
      ...(req.publicReplies.length > 0 ? [{ label: isBookingType ? 'Đã kiểm phòng' : 'Đã phản hồi CTV', current: false }] : []),
      ...(req.linkedOrderCode ? [{ label: `Đã tạo booking ${req.linkedOrderCode}`, current: true }] : []),
      ...(req.isResolved ? [{ label: 'Đã hoàn tất yêu cầu', current: true }] : (req.publicReplies.length > 0 ? [{ label: isBookingType ? 'Chờ CTV xác nhận' : 'Đang xử lý', current: true }] : []))
    ];
    for (const st of steps) {
      const item = el(doc, 'div', `tt-ctvr-tl-item${st.current ? ' is-current' : ''}`);
      item.append(el(doc, 'span', 'tt-ctvr-tl-dot'), el(doc, 'span', '', st.label));
      tl.appendChild(item);
    }
    tlPanel.appendChild(tl);
    rightCol.appendChild(tlPanel);

    grid.append(leftCol, rightCol);
    detailShell.appendChild(grid);
  }

  function renderCurrentMode() {
    if (destroyed) return;
    if (viewMode === 'detail' && activeDetailId) {
      listShell.hidden = true;
      detailShell.hidden = false;
      renderDetailView();
    } else {
      detailShell.hidden = true;
      listShell.hidden = false;
      renderKpisAndControls();
      renderListContentOnly();
    }
  }

  renderCurrentMode();

  return {
    update(nextOpts = {}) {
      if (destroyed) return;
      if (Array.isArray(nextOpts.requests)) {
        props.requests = nextOpts.requests.map(normalizeCtvRequestItem);
      }
      if (nextOpts.counts !== undefined) props.counts = nextOpts.counts;
      if (nextOpts.loading !== undefined) props.loading = Boolean(nextOpts.loading);
      if (nextOpts.error !== undefined) props.error = String(nextOpts.error || '');
      if (nextOpts.statusFilter !== undefined) props.statusFilter = String(nextOpts.statusFilter || 'actionable');
      if (nextOpts.searchQuery !== undefined) props.searchQuery = String(nextOpts.searchQuery || '');
      if (nextOpts.nowMs !== undefined && Number.isFinite(Number(nextOpts.nowMs))) props.nowMs = Number(nextOpts.nowMs);
      renderCurrentMode();
    },
    openDetail,
    backToList,
    destroy() {
      destroyed = true;
      hostEl.innerHTML = '';
    }
  };
}
